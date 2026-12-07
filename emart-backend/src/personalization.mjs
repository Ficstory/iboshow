import { readFileSync } from 'node:fs';
import { catalogPreparedCategory, catalogPreparedScope, catalogQueryPredicate, normalizeText } from './catalog.mjs';
import { officialDetailRelations } from './official-detail-catalog.mjs';
import { suggestedRelationship, contextSearchTerms, productUse } from './product-context.mjs';
import { cleanSearchRequest, stripRecommendationCount } from './search-intent.mjs';

const idPattern = /^[A-Za-z0-9_-]{1,80}$/u;
const kinds = new Set(['similar', 'bought_together', 'pairs_with', 'app_suggested']);
const plain = value => !!value && Object.getPrototypeOf(value) === Object.prototype;
const validId = value => typeof value === 'string' && value.trim() === value && idPattern.test(value);

export const SHOPPING_CONTEXT_TOOL = {
  name: 'get_shopping_context',
  description: '현재 앱의 쇼핑메모에 담긴 등록 상품과 수량을 확인한다. 메모나 고객을 변경하지 않는다.',
  parameters: { type: 'OBJECT', properties: {} },
};

export function normalizeShoppingMemo(value) {
  if (!Array.isArray(value) || value.length > 50) throw new TypeError('Invalid shopping memo');
  const seen = new Set();
  return Array.from(value, item => {
    if (!plain(item) || Object.keys(item).length !== 2 || !Object.hasOwn(item, 'product_id') || !Object.hasOwn(item, 'quantity')
      || !validId(item.product_id) || seen.has(item.product_id)
      || !Number.isSafeInteger(item.quantity) || item.quantity < 1 || item.quantity > 99) throw new TypeError('Invalid shopping memo item');
    seen.add(item.product_id);
    return { product_id: item.product_id, quantity: item.quantity };
  });
}

// A future shopping request asks for registered related products. It is not a
// claim that the products pair well, nor a new catalog query named "같이 살".
export function companionShoppingRequest(question) {
  if (typeof question !== 'string' || question.length > 500) return null;
  const raw = question.normalize('NFKC').trim();
  if (/[.!?。]\s+\S/u.test(raw)) return null;
  const match = /^(.*?)\s*(?:함께|같이)\s*(?:살|구매할)(?=\s|$|만한)(?:\s*만한)?\s*(.*)$/u.exec(raw);
  if (!match) return null;
  const subject = match[1].trim().replace(/(?:이랑|하고|랑|와|과|에)$/u, '').trim();
  const target = stripRecommendationCount(cleanSearchRequest(match[2]));
  return {
    anchorQuery: !subject || /^(?:이|그)\s*(?:거|것|상품|제품)$/u.test(subject) ? '' : subject,
    targetQuery: /^(?:거|것|상품|제품|음식|뭐|뭘|어떤\s*(?:상품|제품))?$/u.test(target) ? '' : target,
  };
}

export function recommendationIntent(question) {
  if (typeof question !== 'string') return null;
  if (companionShoppingRequest(question)) return 'bought_together';
  if (/(?:함께|같이)\s*(?:산|구매한)|동시\s*구매/u.test(question)) return 'bought_together';
  if (/어울리|어울릴|궁합|곁들|(?:함께|같이)\s*(?:먹|마시|마실|쓸|쓰|요리)/u.test(question)) return 'pairs_with';
  if (/앱\s*추천|추천\s*목록/u.test(question)) return 'app_suggested';
  if (/비슷|유사|대안|대체|말고|대신|다른/u.test(question)) return 'similar';
  return null;
}

export function recommendationTargetQuery(question, brands = []) {
  const companion = companionShoppingRequest(question);
  if (companion) return companion.targetQuery;
  const relation = recommendationIntent(question);
  if (!relation || relation === 'similar') return '';
  // Consume complete relationship wording, never strip a syllable from the
  // remaining product text (e.g. the initial '일' in 일동후디스).
  const marker = /(?:어울리는|어울릴|어울리기\s*좋은|궁합(?:이)?\s*좋은|곁들이기\s*좋은|곁들일|곁들이는|(?:함께|같이)\s*(?:구매한|산|먹기\s*좋은|먹을|마시기\s*좋은|마실|쓰기\s*좋은|쓸|요리하기\s*좋은|요리할|살)|동시\s*구매(?:한)?)/u.exec(question);
  if (!marker) return '';
  const tail = question.slice(marker.index + marker[0].length);
  // Deictic pairings remain owned by the selected-product flow. Preserve the
  // entire explicit target for the shared engine, including unfamiliar brands,
  // food-type synonyms, pack sizes and flavors; do not reduce it to a category.
  const target = stripRecommendationCount(cleanSearchRequest(tail));
  return target && !/^(?:거|것|상품|제품|음식|뭐|뭘|어떤\s*(?:상품|제품))$/u.test(target) ? target : '';
}

let packagedRelations;
function indexRelations(input) {
  const data = input ?? (packagedRelations ??= JSON.parse(readFileSync(new URL('../data/runtime/product-relations.json', import.meta.url), 'utf8')));
  if (data.schema_version !== 1 || !([true, false].includes(data.is_demo)) || typeof data.dataset_version !== 'string' || !data.dataset_version.trim()
    || !Array.isArray(data.relations) || data.relations.length > 2000) throw new TypeError('Invalid product relations dataset');
  const byProduct = new Map();
  const seen = new Set();
  // The current official detail supersedes the same directional UI observation
  // in the older recording. The fixture and curated relationships stay intact.
  const keyOf = edge => JSON.stringify([edge.from_product_id, edge.to_product_id, edge.kind]);
  const currentKeys = new Set(input === undefined ? officialDetailRelations.map(keyOf) : []);
  const relations = input === undefined ? [...data.relations.filter(edge => !currentKeys.has(keyOf(edge))), ...officialDetailRelations] : data.relations;
  for (const edge of relations) {
    if (!plain(edge) || !validId(edge.from_product_id) || !validId(edge.to_product_id) || edge.from_product_id === edge.to_product_id
      || !kinds.has(edge.kind) || typeof edge.reason !== 'string' || !edge.reason.trim() || edge.reason.length > 500
      || !plain(edge.source) || !['recorded_app', 'curated_demo', 'official_app_shared'].includes(edge.source.kind)) throw new TypeError('Invalid product relation');
    const key = keyOf(edge);
    if (seen.has(key)) throw new TypeError('Duplicate product relation');
    seen.add(key);
    const source = { kind: edge.source.kind };
    for (const field of ['file', 'recorded_on', 'checked_on', 'url', 'section', 'basis']) {
      if (typeof edge.source[field] === 'string' && edge.source[field].length <= 300) source[field] = edge.source[field];
    }
    for (const field of ['recorded_at_seconds', 'rank']) {
      if (Number.isFinite(edge.source[field]) && edge.source[field] >= 0) source[field] = edge.source[field];
    }
    const list = byProduct.get(edge.from_product_id) ?? [];
    list.push({ product_id: edge.to_product_id, kind: edge.kind, reason: edge.reason, source });
    byProduct.set(edge.from_product_id, list);
  }
  return { byProduct, datasetVersion: data.dataset_version };
}

const defaultIndex = () => packagedIndex ??= indexRelations();
let packagedIndex;
const aggregateCache = new WeakMap();
const synthetic = value => value?.is_demo === true && value.data_source === 'synthetic_receipts';
function syntheticPopularity(history) {
  if (!history) return null;
  if (aggregateCache.has(history)) return aggregateCache.get(history);
  const customers = history.customers();
  if (!synthetic(customers)) return null;
  const counts = new Map();
  for (const customer of customers.items) {
    const summary = history.summary(customer.id);
    if (!synthetic(summary)) return null;
    for (const item of summary.products) counts.set(item.product_id, (counts.get(item.product_id) || 0) + item.purchase_count);
  }
  const aggregate = { counts, customerCount: customers.items.length, datasetVersion: customers.dataset_version };
  aggregateCache.set(history, aggregate);
  return aggregate;
}

const matchingSnapshot = (item, purchase) => purchase?.product_name === item.name && purchase.brand === item.brand && purchase.unit === item.unit;
const purchaseEvidence = purchase => ({ data_source: 'synthetic_receipts', is_demo: true,
  interpretation: '가상 구매기록입니다. 답변에서 구매 이력을 언급할 때 반드시 가상 기록이라고 밝히세요. 사용자의 실제 구매·현재 보유·확정 취향으로 표현하지 마세요.',
  purchase_count: purchase.purchase_count,
  last_purchased_at: purchase.last_purchased_at, quantity_total: purchase.quantity_total });
const evidenceOf = ({ kind, reason, source }) => ({ kind, reason, source: { ...source } });
const identityKey = item => [item.name, item.brand, item.unit].join('|').normalize('NFC').replace(/\s/gu, '').toLowerCase();
const bounded = async (values, resolve) => {
  const results = [];
  for (let index = 0; index < values.length; index += 6) {
    results.push(...await Promise.all(values.slice(index, index + 6).map(resolve)));
  }
  return results;
};

export function createPersonalization({ purchaseHistory, customerId, lookupCandidate, identityOf, dataset, searchCandidates, evidenceFor = () => null }) {
  const { byProduct, datasetVersion } = dataset === undefined ? defaultIndex() : indexRelations(dataset);
  const summary = customerId && purchaseHistory?.summary(customerId);
  const purchases = new Map(synthetic(summary) ? summary.products.map(item => [item.product_id, item]) : []);
  const links = id => byProduct.get(id) ?? [];
  const lookup = async id => {
    try { return await lookupCandidate(id); }
    catch { return null; }
  };
  const isPair = edge => ['pairs_with', 'bought_together'].includes(edge.kind);
  let priorItems;
  async function contextTargets(memo) {
    priorItems ??= bounded([...purchases.keys()].slice(0, 100), lookup);
    return [...await priorItems, ...await bounded(memo.map(row => row.product_id), lookup)].filter(Boolean);
  }
  async function contextualLinks(item, memo, targets) {
    if (!item) return [];
    targets ??= await contextTargets(memo);
    const edges = [...links(item.id)];
    for (const target of targets) {
      const inferred = suggestedRelationship(item, target);
      if (inferred && !edges.some(edge => edge.kind === inferred.kind && edge.product_id === target.id)) edges.push(inferred);
    }
    return edges;
  }

  async function memoContext(memo) {
    const resolved = (await bounded(memo, async entry => {
      const item = await lookup(entry.product_id);
      return item && { item: identityOf(item), quantity: entry.quantity };
    })).filter(Boolean);
    return { data_source: 'current_shopping_memo', item_count: resolved.length,
      quantity_total: resolved.reduce((total, item) => total + item.quantity, 0),
      unavailable_count: memo.length - resolved.length, items: resolved.slice(0, 15), truncated: resolved.length > 15 };
  }

  async function describe(item, memo) {
    const edges = await contextualLinks(item, memo);
    const own = purchases.get(item.id);
    const noted = new Map(memo.map(entry => [entry.product_id, entry.quantity]));
    const directlyRelated = [...new Set([...Array.from(kinds, kind => edges.find(edge => edge.kind === kind)).filter(Boolean), ...edges])].slice(0, 8);
    const similarHistory = edges.filter(edge => edge.kind === 'similar' && purchases.has(edge.product_id)).slice(0, 3);
    const pairedHistory = edges.filter(edge => edge.kind === 'pairs_with' && purchases.has(edge.product_id)).slice(0, 3);
    const relevantMemo = edges.filter(edge => ['similar', 'pairs_with'].includes(edge.kind) && noted.has(edge.product_id))
      .sort((a, b) => Number(b.kind === 'pairs_with') - Number(a.kind === 'pairs_with')).slice(0, 4);
    const ids = [...new Set([...directlyRelated, ...similarHistory, ...pairedHistory, ...relevantMemo].map(edge => edge.product_id))];
    const items = new Map(await bounded(ids, async id => [id, await lookup(id)]));
    const matchedPurchases = history => history.flatMap(edge => {
      const target = items.get(edge.product_id), purchase = purchases.get(edge.product_id);
      return target && matchingSnapshot(target, purchase) ? [{ item: identityOf(target), purchase: purchaseEvidence(purchase), relationship: evidenceOf(edge) }] : [];
    }).slice(0, 2);
    const similarPurchases = matchedPurchases(similarHistory), pairedPurchases = matchedPurchases(pairedHistory);
    const memoMatches = new Map();
    for (const edge of relevantMemo) {
      const target = items.get(edge.product_id);
      if (target && !memoMatches.has(target.id)) memoMatches.set(target.id, {
        item: identityOf(target), quantity: noted.get(target.id), relationship: evidenceOf(edge),
      });
    }
    const relatedProducts = directlyRelated.flatMap(edge => {
      const target = items.get(edge.product_id);
      return target ? [{ item: identityOf(target), relationship: evidenceOf(edge) }] : [];
    }).slice(0, 3);
    const previousPurchase = matchingSnapshot(item, own) ? purchaseEvidence(own) : null;
    return { dataset_version: datasetVersion,
      product_use: productUse(item),
      ...(noted.has(item.id) ? { item_in_memo: { quantity: noted.get(item.id) } } : {}),
      ...(previousPurchase ? { previous_purchase: previousPurchase } : {}),
      similar_purchases: similarPurchases, paired_purchases: pairedPurchases, memo_matches: [...memoMatches.values()].slice(0, 2), related_products: relatedProducts,
      interpretation: '일반 추천은 용량을 생략한 상품 이름으로 안내하고, 규격을 물었거나 선택 조건에 포함한 경우에만 규격을 설명하세요. 이어서 관련 메모, 이전 유사 구매, 남아 있을 때의 재료 활용 순으로 사용자의 질문에 가장 가까운 근거 한 가지만 말하세요. culinary_suggestion은 상품명에서 추론한 용도·조합 제안이지 실제 거래·성분·조리법 근거가 아닙니다. 이전 구매를 언급하면 반드시 가상 구매기록이라고 밝히며, 사용자의 실제 구매·현재 보유·확정 취향으로 표현하지 않습니다. NEW 표기만으로 신제품 출시일을 단정하지 않습니다.' };
  }

  async function recommend({ anchor, kind, memo, question, fallbackItems, filterQuery = '' }) {
    // Relationships and purchase history may rank eligible products, but must
    // never widen the user's explicit search constraints. Resolve the complete
    // shared-search candidate set before adding any relationship candidates.
    const matchingIds = filterQuery.trim() && searchCandidates
      ? new Set((await searchCandidates(filterQuery)).map(item => item.id)) : null;
    const matchesQuery = matchingIds
      ? item => matchingIds.has(item.id) : catalogQueryPredicate(filterQuery);
    const noted = new Map(memo.map(entry => [entry.product_id, entry.quantity]));
    const targets = await contextTargets(memo);
    const contextual = await contextualLinks(anchor, memo, targets);
    // Only supplement missing semantic links. App co-purchase lists retain
    // their observed meaning; they are never converted to recipe pairings.
    if (anchor && searchCandidates && !(kind === 'similar' && fallbackItems.length)
      && !links(anchor.id).some(edge => edge.kind === kind)) {
      const terms = contextSearchTerms(anchor, kind);
      const queries = catalogPreparedCategory(filterQuery) ? terms.map(term => `${filterQuery} ${term}`) : terms;
      const found = (await bounded(queries, searchCandidates)).flat();
      for (const item of found) {
        const edge = suggestedRelationship(anchor, item);
        if (edge?.kind === kind && !contextual.some(row => row.kind === kind && row.product_id === item.id)) contextual.push(edge);
      }
    }
    const matching = contextual.filter(edge => edge.kind === kind);
    const edges = matching.filter(edge => !noted.has(edge.product_id));
    const notedPairs = matching.filter(edge => isPair(edge) && noted.has(edge.product_id));
    const registered = (await bounded(edges, async edge => {
      const item = await lookup(edge.product_id);
      return item && { item, relationship: evidenceOf(edge) };
    })).filter(Boolean);
    const used = new Set(registered.map(entry => entry.item.id));
    const candidates = [...registered, ...fallbackItems.filter(item => !used.has(item.id)).map(item => ({ item }))]
      .filter(entry => entry.item.id !== anchor?.id && !noted.has(entry.item.id) && matchesQuery(entry.item));
    const memoCandidates = new Map(await bounded(candidates, async ({ item }) => [item.id,
      (await contextualLinks(item, memo, targets)).filter(edge => edge.kind === 'pairs_with' && noted.has(edge.product_id)).slice(0, 3)]));
    const memoIds = [...new Set([...memoCandidates.values()].flat().concat(notedPairs).map(edge => edge.product_id))];
    const memoItems = new Map(await bounded(memoIds, async id => [id, await lookup(id)]));
    const alreadyInMemo = notedPairs.flatMap(edge => {
      const item = memoItems.get(edge.product_id);
      return item && matchesQuery(item) ? [{ item: identityOf(item), quantity: noted.get(item.id), relationship: evidenceOf(edge) }] : [];
    }).slice(0, 3);
    const popularity = /인기|많이\s*(?:산|구매|팔)|구매\s*(?:횟수|빈도)/u.test(question) ? syntheticPopularity(purchaseHistory) : null;
    const wantsMealKit = catalogPreparedCategory(filterQuery) === '밀키트';
    const eligible = new Set(anchor ? [identityKey(anchor)] : []);
    const ranked = candidates.map((entry, index) => {
      const memoEdge = memoCandidates.get(entry.item.id).find(edge => memoItems.get(edge.product_id));
      const previous = purchases.get(entry.item.id);
      const purchase = matchingSnapshot(entry.item, previous) ? purchaseEvidence(previous) : null;
      const detail = evidenceFor(entry.item);
      const foodType = detail?.verified_food_type ?? 'unverified';
      const typeFit = wantsMealKit ? ({ meal_kit: 2, unverified: 1, ready_meal: 0 }[foodType] ?? 1) : 0;
      return { ...entry, index, purchase, foodType, typeFit, sourceBacked: !!detail?.facts.length, memoMatch: memoEdge ? { item: identityOf(memoItems.get(memoEdge.product_id)),
        quantity: noted.get(memoEdge.product_id), relationship: evidenceOf(memoEdge) } : null,
      count: popularity?.counts.get(entry.item.id) ?? 0 };
    }).sort((a, b) => b.typeFit - a.typeFit || Number(!!b.relationship) - Number(!!a.relationship)
      || (popularity ? b.count - a.count : 0)
      || Number(!!b.memoMatch) - Number(!!a.memoMatch)
      || (b.purchase?.purchase_count ?? 0) - (a.purchase?.purchase_count ?? 0)
      || (!a.relationship && !b.relationship ? Number(b.sourceBacked) - Number(a.sourceBacked) : 0)
      || (a.relationship?.source.rank ?? Infinity) - (b.relationship?.source.rank ?? Infinity)
      || a.index - b.index);
    const selected = ranked.filter(({ item }) => {
      const key = identityKey(item);
      if (eligible.has(key)) return false;
      eligible.add(key);
      return true;
    }).slice(0, 3);
    // Keep the actual selection factors with the answer. Stable catalog/app
    // order breaks display ties only; it is not evidence that a product is better.
    const factorKey = entry => JSON.stringify([entry.typeFit, !!entry.relationship,
      popularity ? entry.count : 0, !!entry.memoMatch, entry.purchase?.purchase_count ?? 0, entry.relationship ? null : entry.sourceBacked]);
    const topIsTied = selected.length > 1 && factorKey(selected[0]) === factorKey(selected[1]);
    const ranking = {
      basis_order: ['requested_product_type', 'product_relationship', ...(popularity ? ['synthetic_purchase_count'] : []),
        'current_memo_pairing', 'previous_purchase_familiarity', 'source_backed_identity'],
      candidate_count: candidates.length, query: filterQuery, top_is_tied: topIsTied,
      items: selected.map((entry, index) => ({ product_id: entry.item.id,
        requested_type_match: wantsMealKit ? entry.foodType : 'not_evaluated',
        relationship_basis: entry.relationship?.source.kind ?? null,
        memo_product_id: entry.memoMatch?.item.id ?? null,
        previous_purchase_count: entry.purchase?.purchase_count ?? 0,
        source_backed_identity: entry.sourceBacked,
        ...(popularity ? { synthetic_purchase_count: entry.count } : {}),
        reasons: index === 0 ? [
          ...(wantsMealKit && entry.foodType === 'meal_kit' ? ['공식 식품유형이 간편조리세트로 확인되어 밀키트 요청에 우선 부합합니다.'] : []),
          ...(wantsMealKit && entry.foodType === 'ready_meal' ? ['공식 식품유형은 즉석조리식품으로, 밀키트와 구분해 간편식 대안으로 제시합니다.'] : []),
          ...(entry.relationship ? [entry.relationship.reason] : []),
          ...(entry.memoMatch ? [`현재 메모의 ${entry.memoMatch.item.name}와 활용할 수 있는 조합입니다.`] : []),
          ...(entry.purchase ? [`선택 고객의 가상 구매기록에서 ${entry.purchase.purchase_count}회 구매한 상품이에요.`] : []),
        ].filter(Boolean).slice(0, 1) : [] })),
      explanation: topIsTied
        ? '일반 추천에서는 순위를 언급하지 마세요. 사용자가 우선순위나 추천 이유를 물으면 확인된 선택 근거가 같다는 점을 설명할 수 있습니다.'
        : '표시할 상품의 reasons에서 이유 한 가지만 말하세요. 공식 상품 사실, 조합 제안, 가상 구매기록의 출처를 구분하세요.',
      scope: '현재 조회한 등록 후보 사이의 조건 적합성 비교입니다. 전체 매장 상품의 최상위·맛·품질·판매순위 평가는 아닙니다.',
    };
    const details = selected.flatMap(({ item, relationship, purchase, memoMatch }) => relationship || purchase || memoMatch
      ? [{ product_id: item.id, ...(relationship ? { relationship } : {}), ...(purchase ? { previous_purchase: purchase } : {}),
        ...(memoMatch ? { memo_match: memoMatch } : {}) }] : []);
    return { items: selected.map(({ item }) => item), applied: alreadyInMemo.length > 0 || selected.some(entry => entry.purchase || entry.memoMatch),
      context: selected.length || alreadyInMemo.length ? {
        dataset_version: datasetVersion, items: details, ranking,
        ...(alreadyInMemo.length ? { already_in_memo: alreadyInMemo } : {}),
        ...(popularity && selected.length > 1 ? { popularity_comparison: {
          data_source: 'synthetic_receipts', dataset_version: popularity.datasetVersion, customer_count: popularity.customerCount,
          items: selected.map(({ item, count }) => ({ product_id: item.id, purchase_count: count })),
          scope: '표시된 후보 사이의 전체 가상 고객 합성 영수증 구매 횟수 비교입니다.' } } : {}),
      } : null };
  }
  return { memoContext, describe, recommend, hasRelationship: (id, kind) => links(id).some(edge => edge.kind === kind) };
}
