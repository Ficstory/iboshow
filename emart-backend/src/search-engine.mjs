// Shared by the server and Android WebView. The caller supplies the approved
// catalog, registered search rules and, where needed, selected-store prices.
const registered = 'registered_text';
const derived = 'derived_from_registered_text';
const identifierPattern = /^\d{8,14}$/u;
const asciiWord = /^[a-z0-9]+$/u;
const compareText = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const fold = value => String(value ?? '').normalize('NFKC').toLowerCase();

export function normalizeSearchText(value) {
  return fold(value).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

const compact = value => normalizeSearchText(value).replace(/ /g, '');
const exactKey = value => fold(value)
  .replace(/(\d),(?=\d{3}(?:\D|$))/gu, '$1')
  .replace(/(\d)\s*([+~–-])\s*(?=\d|등급)/gu, (_, number, sign) => number + (sign === '–' || sign === '-' ? '~' : sign))
  .replace(/(\d\s*(?:kg|g|ml|l|롤|매|입|개))\s*[×*x]\s*(?=\d)/gu, '$1×')
  .replace(/[^\p{L}\p{N}]/gu, (sign, position, text) => {
    const previous = text[position - 1] ?? '', rest = text.slice(position + 1);
    if (sign === '×') return sign;
    if ((sign === '.' || sign === '~') && /\d/u.test(previous) && /^\d/u.test(rest)) return sign;
    if (sign === '+' && /[\da-z]/u.test(previous) && /^(?:\s*\d|등급)/u.test(rest)) return sign;
    return '';
  });

// A counted inner unit can be comparable to another counted inner unit, but
// neither is the same sale unit as an unbundled item of that amount.
const numberText = '(?:\\d{1,3}(?:,\\d{3})+|\\d+)(?:\\.\\d+)?';
const countUnit = '개입|티백|입|개|구|팩|봉|롤|매|병|캔|포|정|마리|토막|단|통|판|장|p';
const measuredUnit = 'kg|mg|ml|cl|g|l|m|킬로그램|밀리그램|밀리리터|센티리터|센티미터|미터|그램|리터';
const quantitySource = `(약\\s*)?(${numberText})(?:\\s*[~–-]\\s*(${numberText}))?\\s*(${measuredUnit}|${countUnit})(?![a-z])(?:\\s*(내외|이상|이하|미만|초과))?(?:\\s*([×*x])\\s*(\\d+)(?:\\s*(${countUnit}))?|\\s+(\\d+)\\s*(${countUnit}))?`;
const factors = {
  kg: ['mass', 1000], g: ['mass', 1], mg: ['mass', .001],
  l: ['volume', 1000], cl: ['volume', 10], ml: ['volume', 1],
  m: ['length', 1], 개입: ['pieces', 1], 입: ['pieces', 1], 개: ['pieces', 1], 구: ['pieces', 1], p: ['pieces', 1],
  킬로그램: ['mass', 1000], 그램: ['mass', 1], 밀리그램: ['mass', .001],
  리터: ['volume', 1000], 센티리터: ['volume', 10], 밀리리터: ['volume', 1],
  미터: ['length', 1], 센티미터: ['length', .01],
};
const numeric = value => Number(String(value).replace(/,/g, ''));
const rounded = value => Math.round(value * 1e6) / 1e6;

function quantities(value) {
  const text = fold(value);
  const rows = [];
  const regex = new RegExp(quantitySource, 'gu');
  let match;
  while ((match = regex.exec(text)) !== null) {
    const [, approximate, amount, max, unit, qualifier, multiplier, packCount, packUnit, adjacentCount, adjacentUnit] = match;
    // A unit suffix in an alphanumeric brand or model code is not a size.
    if (/[a-z0-9.]/u.test(text[match.index - 1] ?? '')) continue;
    const measure = factors[unit];
    const dimension = measure?.[0] ?? unit;
    const factor = measure?.[1] ?? 1;
    const groupUnit = packUnit ?? adjacentUnit;
    rows.push({
      dimension, amount: rounded(numeric(amount) * factor), max: max ? rounded(numeric(max) * factor) : null,
      count: packCount || adjacentCount ? numeric(packCount ?? adjacentCount) : null,
      count_dimension: groupUnit ? factors[groupUnit]?.[0] ?? groupUnit : null,
      basis: multiplier ? 'each' : adjacentCount ? 'unspecified' : 'total', qualifier: qualifier ?? (approximate ? '내외' : null),
      label: match[0].trim(), start: match.index, end: regex.lastIndex,
    });
  }
  return rows;
}

const measureKey = measure => [
  measure.dimension, measure.amount, measure.max, measure.basis, measure.count, measure.count_dimension, measure.qualifier,
].join('|');
const massOrVolume = row => ['mass', 'volume', 'length'].includes(row.dimension);

function saleSizes(item) {
  const name = quantities(item.name);
  const unit = quantities(item.unit);
  const observed = [...name, ...unit];
  const grouped = observed.filter(row => row.count !== null);
  const rows = observed.filter(row => {
    if (!massOrVolume(row) || row.count !== null) return true;
    // Some imports store just the inner amount in unit even though the name
    // explicitly says ×N. A separately stated outer total is still searchable.
    return !grouped.some(group => group.dimension === row.dimension && group.amount === row.amount && group.count > 1);
  });
  return [...new Map(rows.map(row => [measureKey(row), row])).values()];
}

function measureMatches(row, wanted) {
  if (!row || row.dimension !== wanted.dimension || row.amount !== wanted.amount
      || row.max !== wanted.max || row.qualifier !== wanted.qualifier) return false;
  if (wanted.count === null) return row.count === null || row.count === 1;
  return row.count === wanted.count && (wanted.basis === 'unspecified' || row.basis === wanted.basis)
    && (!wanted.count_dimension || !row.count_dimension || row.count_dimension === wanted.count_dimension);
}

const anyPattern = pattern => pattern ? new RegExp(pattern, 'u') : null;
const phrasePattern = value => new RegExp(`(?:^|[^a-z0-9])${value}(?:$|[^a-z0-9])`, 'u');
const sourcedRef = value => typeof value === 'string' && value.trim().length > 0;

function register(dictionary, value, token) {
  const key = compact(value);
  if (key && !dictionary.has(key)) dictionary.set(key, token);
}

function indexVersion(items, rules, stores) {
  // A stable content identifier, usable in WebView without a crypto API.
  let hash = 2166136261;
  const add = text => {
    for (let position = 0; position < text.length; position++)
      hash = Math.imul(hash ^ text.charCodeAt(position), 16777619);
  };
  add(JSON.stringify([rules, stores]));
  for (const { item } of items) {
    add(JSON.stringify([item.id, item.name, item.brand, item.unit, item.category, item.aliases,
      item.barcode, item.official_detail_observation, item.search_attributes,
      item.price, item.price_observations, item.stock, item.flyer, item.stores, item.store_id]));
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export function createSearchIndex(items, rules, options = {}) {
  if (!Array.isArray(items) || !Array.isArray(rules?.features) || typeof rules?.version !== 'string') {
    throw new TypeError('Expected approved catalog items and versioned search rules');
  }
  const features = rules.features.map(rule => ({
    ...rule, nameTest: anyPattern(rule.name_pattern), categoryTest: anyPattern(rule.category_pattern),
    excludes: anyPattern(rule.exclude_pattern),
    exactEvidence: new Map((rule.exact_evidence ?? []).map(row => [row.id, row])),
  }));
  const dictionary = new Map();
  for (const rule of features) {
    for (const term of rule.terms) register(dictionary, term, {
      kind: rule.kind, key: rule.key, rule, label: term,
    });
  }
  for (const { terms } of rules.spellings ?? []) {
    for (const term of terms) register(dictionary, term, { kind: 'spelling', key: compact(terms[0]), terms, label: term });
  }

  const brands = new Map();
  for (const { terms } of rules.brands ?? []) {
    const key = compact(terms[0]);
    for (const term of terms) brands.set(compact(term), { kind: 'brand', key, label: term });
  }
  for (const item of items) {
    const key = compact(item.brand);
    if (key && !brands.has(key)) brands.set(key, { kind: 'brand', key, label: item.brand });
    register(dictionary, item.category, { kind: 'category', key: compact(item.category), label: item.category });
  }
  for (const [key, brand] of brands) register(dictionary, key, brand);
  const brandPrefixes = [...brands.keys()].filter(key => key.length > 1).sort((a, b) => b.length - a.length || compareText(a, b));
  const entries = [];
  const byId = new Map();
  for (const item of items) {
    if (typeof item?.id !== 'string' || !item.id || typeof item.name !== 'string' || !compact(item.name) || byId.has(item.id)) {
      throw new TypeError('Catalog items need unique IDs and registered names');
    }
    const brand = compact(item.brand);
    const name = compact(item.name);
    const entry = {
      item, exactName: exactKey(item.name), name, nameText: normalizeSearchText(item.name),
      aliases: (Array.isArray(item.aliases) ? item.aliases : []).filter(alias => typeof alias === 'string' && compact(alias))
        .map(alias => ({ key: exactKey(alias), text: normalizeSearchText(alias), compact: compact(alias) })),
      brand: brands.get(brand)?.key ?? brand, brandSource: registered,
      category: compact(item.category), sizes: saleSizes(item), features: new Map(),
    };
    if (!brand) {
      const prefix = brandPrefixes.find(candidate => name.startsWith(candidate));
      if (prefix) {
        entry.brand = brands.get(prefix).key;
        entry.brandSource = derived;
      } else {
        const alias = entry.aliases.find(alias => brands.has(alias.compact));
        if (alias) entry.brand = brands.get(alias.compact).key;
      }
    }
    // Strip a registered manufacturer prefix from the identity check, while
    // retaining short registered names such as 서울우유 2.3L.
    const withoutBrand = brand && name.startsWith(brand) ? name.slice(brand.length) : name;
    const identity = /\p{Script=Hangul}|[a-z]{2,}/u.test(withoutBrand) && withoutBrand !== compact(item.unit)
      ? withoutBrand : name;
    const explicit = new Map((Array.isArray(item.search_attributes) ? item.search_attributes : [])
      .filter(row => typeof row?.key === 'string' && sourcedRef(row.evidence_ref))
      .map(row => [row.key, row.evidence_ref]));
    for (const rule of features) {
      const sourced = rule.exactEvidence.get(item.id);
      const evidence = explicit.get(rule.key) ?? (sourced && sourcedRef(sourced.evidence_ref)
        && ['name', 'brand', 'unit'].every(field => item[field] === sourced.identity?.[field]) ? sourced.evidence_ref : null);
      if (evidence) {
        entry.features.set(rule.key, { source: 'explicit_evidence', evidence_ref: evidence });
        continue;
      }
      const testedName = rule.use_full_name ? name : identity;
      if (rule.excludes?.test(testedName)) continue;
      const categoryMatches = rule.categoryTest?.test(entry.category);
      const nameMatches = rule.nameTest?.test(testedName);
      if (categoryMatches && rule.category_sufficient)
        entry.features.set(rule.key, { source: 'registered_category' });
      else if (nameMatches && (!rule.categoryTest || categoryMatches || rule.category_sufficient))
        entry.features.set(rule.key, { source: derived, rule: rule.key });
    }
    byId.set(item.id, entry);
    entries.push(entry);
  }
  entries.sort((a, b) => compareText(a.item.id, b.item.id));
  const stores = (options.stores ?? []).map(store => typeof store === 'string' ? store : store.id);
  const version = indexVersion(entries, rules, stores);
  return {
    entries, byId, dictionary, brandPrefixes, stores, priceForItem: options.priceForItem,
    ruleVersion: rules.version, dataVersion: options.dataVersion ?? version, indexVersion: version,
    tokensByInitial: tokenBuckets(dictionary),
  };
}

function tokenBuckets(dictionary) {
  const buckets = new Map();
  for (const term of dictionary.keys()) {
    const initial = term[0];
    if (!buckets.has(initial)) buckets.set(initial, []);
    buckets.get(initial).push(term);
  }
  for (const terms of buckets.values()) terms.sort((a, b) => b.length - a.length || compareText(a, b));
  return buckets;
}

function joinedTokens(index, word) {
  const matches = new Map([[word.length, []]]);
  for (let offset = word.length - 1; offset >= 0; offset--) {
    const options = index.tokensByInitial.get(word[offset]) ?? [];
    const term = options.find(key => word.startsWith(key, offset) && matches.has(offset + key.length));
    if (term) matches.set(offset, [index.dictionary.get(term), ...matches.get(offset + term.length)]);
  }
  return matches.get(0);
}

const rawToken = label => ({ kind: 'text', key: compact(label), label });
function wordsInQuery(index, text) {
  const words = normalizeSearchText(text).split(' ').filter(Boolean);
  const result = [];
  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    let span = Math.min(words.length - i, 5);
    for (; span > 1; span--) {
      const joined = words.slice(i, i + span).join('');
      const known = index.dictionary.get(joined);
      if (known) {
        result.push(known);
        i += span - 1;
        break;
      }
      const lastWordStart = joined.length - words[i + span - 1].length;
      const brand = index.brandPrefixes.find(key => key.length > lastWordStart
        && joined.startsWith(key) && index.dictionary.get(key)?.kind === 'brand');
      if (brand) {
        const tail = joined.slice(brand.length);
        result.push(index.dictionary.get(brand), ...(joinedTokens(index, tail) ?? [rawToken(tail)]));
        i += span - 1;
        break;
      }
    }
    if (span > 1) continue;
    const known = joinedTokens(index, word);
    if (known) {
      result.push(...known);
      continue;
    }
    // Preserve an otherwise unparsed suffix as an identity term after a
    // registered brand. Its presence is still required on every result.
    const prefix = index.brandPrefixes.find(brand => word.startsWith(brand) && word.length > brand.length
      && index.dictionary.get(brand)?.kind === 'brand');
    if (prefix) result.push(index.dictionary.get(prefix), rawToken(word.slice(prefix.length)));
    else result.push(rawToken(word));
  }
  return result;
}

function parseQuery(index, q) {
  const sizes = quantities(q);
  const text = fold(q).split('');
  for (const size of sizes) text.fill(' ', size.start, size.end);
  let terms = wordsInQuery(index, text.join(''));
  if (terms.some(term => term.rule?.named_dish)) {
    terms = terms.map(term => {
      if (term.rule?.literal_terms) return { ...term, kind: 'spelling', terms: term.rule.literal_terms };
      return term.rule?.literal_in_named_dish ? rawToken(term.label) : term;
    });
  }
  return terms.concat(sizes.map(size => ({ kind: 'quantity', key: measureKey(size), label: size.label, size })));
}

function textEvidence(entry, key) {
  if (!key) return null;
  if (asciiWord.test(key)) {
    const pattern = phrasePattern(key);
    if (pattern.test(entry.nameText) || entry.aliases.some(alias => pattern.test(alias.text))) return { source: registered };
  } else if (entry.name.includes(key) || entry.aliases.some(alias => alias.compact.includes(key))) {
    return { source: registered };
  }
  return null;
}

function tokenEvidence(entry, token) {
  if (token.kind === 'text') return textEvidence(entry, token.key);
  if (token.kind === 'spelling') {
    return token.terms.some(term => textEvidence(entry, compact(term))) ? { source: registered } : null;
  }
  if (token.kind === 'quantity') {
    return entry.sizes.some(row => measureMatches(row, token.size)) ? { source: registered } : null;
  }
  if (token.kind === 'category' && !token.rule) return entry.category === token.key ? { source: 'registered_category' } : null;
  if (token.kind === 'brand') return entry.brand === token.key ? { source: entry.brandSource } : null;
  return entry.features.get(token.key) ?? null;
}

function storeRow(item, storeId) {
  return (Array.isArray(item.stores) ? item.stores : []).find(store => store.store_id === storeId);
}

function available(index, item, storeId) {
  const position = index.stores.indexOf(storeId);
  const standardPosition = /^store-00([123])$/u.exec(storeId ?? '');
  const stockIndex = position >= 0 ? position : index.stores.length ? -1 : Number(standardPosition?.[1]) - 1;
  return (storeRow(item, storeId)?.quantity
    ?? (Array.isArray(item.stock) ? item.stock[stockIndex] : item.stock?.[storeId] ?? item.stock)
    ?? item.quantity) > 0;
}

function forStore(index, item, storeId) {
  return (!index.stores.length || index.stores.includes(storeId))
    && (!item.store_id || item.store_id === storeId)
    && (!Array.isArray(item.stores) || Boolean(storeRow(item, storeId)));
}

function matchIdentifier(entry, code) {
  const { item } = entry;
  const detail = item.official_detail_observation;
  if (item.barcode === code || detail?.package_barcode?.code === code) return 'verified_package_barcode';
  return detail?.sku_code === code ? 'official_app_sku' : null;
}

const matchTypes = ['exact_name', 'exact_alias', 'constraints', 'partial', 'browse'];
const matchOrder = (a, b) => matchTypes.indexOf(a.match_type) - matchTypes.indexOf(b.match_type)
  || compareText(a.entry.item.id, b.entry.item.id);

function matches(entries, tokens, exact, code) {
  const results = [];
  for (const entry of entries) {
    if (code) {
      const kind = matchIdentifier(entry, code);
      if (kind) results.push({ entry, match_type: kind, evidence: [{ kind: 'identifier', value: code, source: kind }] });
      continue;
    }
    if (exact && entry.exactName === exact) {
      results.push({ entry, match_type: 'exact_name', evidence: [{ kind: 'name', source: registered }] });
      continue;
    }
    const exactAlias = exact && entry.aliases.some(alias => alias.key === exact);
    const evidence = [];
    let complete = true;
    for (const token of tokens) {
      const match = tokenEvidence(entry, token);
      if (!match && !(exactAlias && ['text', 'spelling'].includes(token.kind))) {
        complete = false;
        break;
      }
      evidence.push({ kind: token.kind, value: token.label, ...match ?? { source: registered } });
    }
    if (!complete) continue;
    const type = exactAlias ? 'exact_alias'
      : !tokens.length ? 'browse' : tokens.every(token => token.kind === 'text') ? 'partial' : 'constraints';
    results.push({ entry, match_type: type, evidence });
  }
  if (code && results.some(row => row.match_type === 'verified_package_barcode'))
    return results.filter(row => row.match_type === 'verified_package_barcode');
  return results;
}

function storePrice(index, item, storeId) {
  const price = index.priceForItem
    ? index.priceForItem(item, storeId) : storeRow(item, storeId)?.price ?? item.price;
  return Number.isFinite(price) && price >= 0 ? price : null;
}

function comparisonSize(entry, requested) {
  const sizes = entry.sizes.filter(size => size.max === null && size.qualifier === null
    && (!requested || size.dimension === requested.dimension && size.basis === requested.basis));
  const measured = sizes.filter(massOrVolume);
  const candidates = measured.length ? measured : sizes;
  const unbundled = candidates.filter(size => size.basis === 'total');
  const comparable = unbundled.length ? unbundled : candidates;
  // Multiple non-equivalent quantities within the same basis are ambiguous.
  if (comparable.length !== 1 || comparable[0].basis === 'unspecified') return null;
  const size = comparable[0];
  const inner = sizes.find(row => row.dimension === size.dimension && row.basis === 'each'
    && row.count > 1 && rounded(row.amount * row.count) === size.amount);
  const pieceCount = sizes.find(row => row.dimension === 'pieces' && row.amount > 1);
  return size.basis === 'total' && massOrVolume(size) && (inner || pieceCount)
    ? { ...size, count: inner?.count ?? pieceCount.amount, count_dimension: inner?.count_dimension ?? 'pieces' }
    : size;
}

function sortByUnits(rows, tokens) {
  const requested = tokens.find(token => token.kind === 'quantity')?.size;
  const groups = new Map();
  rows.forEach((row, slot) => {
    const size = comparisonSize(row.entry, requested);
    if (!size) return;
    // Leave other dimensions, pack bases and relevance tiers in their slots.
    const key = [row.match_type, size.dimension, size.basis, size.count ?? 1, size.count_dimension].join('|');
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({ row, size, slot });
  });
  for (const group of groups.values()) {
    const sorted = [...group].sort((a, b) => a.size.amount - b.size.amount || matchOrder(a.row, b.row));
    group.forEach(({ slot }, i) => { rows[slot] = sorted[i].row; });
  }
}

function publicConstraint(token) {
  return { kind: token.kind, key: token.key, value: token.label };
}

function explainNoMatch(index, entries, tokens, filters, code, q, alternativesEnabled) {
  const predicates = [...tokens.map(token => ({
    constraint: publicConstraint(token), test: entry => Boolean(tokenEvidence(entry, token)),
  })), ...filters];
  if (code) predicates.unshift({ constraint: { kind: 'identifier', key: code, value: code }, test: entry => Boolean(matchIdentifier(entry, code)) });
  const unsatisfied = predicates.filter(({ test }) => !entries.some(test)).map(({ constraint }) => constraint);
  const alternatives = [];
  if (alternativesEnabled && !code) {
    const relaxable = new Set(['quantity', 'attribute', 'brand']);
    const filtered = entries.filter(entry => filters.every(({ test }) => test(entry)));
    for (const token of tokens) {
      const alternativeScope = token.rule?.alternative_scope
        ? index.dictionary.get(compact(token.rule.alternative_scope)) : null;
      const retained = tokens.filter(other => other !== token);
      if (!alternativeScope && (!relaxable.has(token.kind)
        || !retained.some(other => ['type', 'category', 'text', 'spelling', 'brand'].includes(other.kind)))) continue;
      const candidates = matches(filtered, alternativeScope ? [...retained, alternativeScope] : retained, '', '');
      if (candidates.length) alternatives.push({
        relaxed_constraints: [publicConstraint(token)], retained_constraints: [...retained.map(publicConstraint), ...filters.map(row => row.constraint)],
        ...(alternativeScope ? { added_constraints: [publicConstraint(alternativeScope)] } : {}),
        item_ids: candidates.sort(matchOrder).slice(0, 5).map(row => row.entry.item.id), total: candidates.length,
      });
      if (alternatives.length === 3) break;
    }
  }
  return {
    no_match: {
      reason: !entries.length ? 'empty_catalog_scope' : unsatisfied.length ? 'unsatisfied_constraints'
        : predicates.length > 1 ? 'constraint_combination' : 'no_match',
      unsatisfied_constraints: unsatisfied,
      combination: predicates.length > 1 && !unsatisfied.length,
      query: q,
    },
    alternatives,
  };
}

export function searchCatalog(index, options = {}) {
  const q = String(options.q ?? '').trim();
  const exact = options.id ? '' : exactKey(q);
  const code = !options.id && identifierPattern.test(fold(q)) ? fold(q) : '';
  const parsed = options.id || code ? [] : parseQuery(index, q);
  const tokens = [...new Map(parsed.map(token => [`${token.kind}:${token.key}`, token])).values()];
  if (q && !options.id && !code && !tokens.length) tokens.push(rawToken(q));
  const limit = Number.isSafeInteger(options.limit) && options.limit > 0 ? options.limit : 50;
  const offset = Number.isSafeInteger(options.offset) && options.offset >= 0 ? options.offset : 0;
  const included = Array.isArray(options.include_ids) ? new Set(options.include_ids) : null;
  const excluded = new Set(Array.isArray(options.exclude_ids) ? options.exclude_ids : []);
  const filters = [];
  const addFilter = (kind, value, test) => filters.push({ constraint: { kind, key: kind, value }, test });
  if (options.id) addFilter('id', options.id, entry => entry.item.id === options.id);
  if (options.store_id) addFilter('store', options.store_id, entry => forStore(index, entry.item, options.store_id));
  if (options.available_only) addFilter('availability', true, entry => available(index, entry.item, options.store_id));
  if (options.flyer_only) addFilter('flyer', true, entry => entry.item.flyer === true);
  const entries = (options.id ? [index.byId.get(options.id)].filter(Boolean) : index.entries)
    .filter(entry => (!included || included.has(entry.item.id)) && !excluded.has(entry.item.id));
  const rows = matches(entries.filter(entry => filters.every(({ test }) => test(entry))), tokens, exact, code);
  rows.sort(matchOrder);
  if (options.sort === 'price_asc' || options.sort === 'price_desc') {
    const direction = options.sort === 'price_asc' ? 1 : -1;
    const prices = new Map(rows.map(({ entry }) => [entry.item.id, storePrice(index, entry.item, options.store_id)]));
    rows.sort((a, b) => {
      const left = prices.get(a.entry.item.id), right = prices.get(b.entry.item.id);
      return Number(left === null) - Number(right === null) || direction * (left - right) || matchOrder(a, b);
    });
  }
  if (options.sort === 'unit_asc') sortByUnits(rows, tokens);
  const page = rows.slice(offset, offset + limit);
  return {
    items: page.map(row => row.entry.item), total: rows.length, limit, offset,
    next_offset: offset + page.length < rows.length ? offset + page.length : null,
    search: {
      query: q, match_type: rows[0]?.match_type ?? 'no_match',
      rule_version: index.ruleVersion, data_version: index.dataVersion, index_version: index.indexVersion,
      constraints: [...tokens.map(publicConstraint), ...filters.map(row => row.constraint),
        ...(code ? [{ kind: 'identifier', key: code, value: code }] : []),
        ...(included ? [{ kind: 'include_ids', key: 'include_ids', value: [...included].sort(compareText) }] : []),
        ...(excluded.size ? [{ kind: 'exclude_ids', key: 'exclude_ids', value: [...excluded].sort(compareText) }] : [])],
      matches: page.map(row => ({ id: row.entry.item.id, match_type: row.match_type, evidence: row.evidence })),
      ...(rows.length ? { no_match: null, alternatives: [] }
        : explainNoMatch(index, entries, tokens, filters, code, q, options.alternatives !== false && !options.id)),
    },
  };
}
