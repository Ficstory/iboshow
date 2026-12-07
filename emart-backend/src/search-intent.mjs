// Query intent is separate from package recognition and product facts. It never
// uses a model-generated shortened query to override explicit customer text.
const compact = value => String(value ?? '').normalize('NFKC').toLowerCase().replace(/[\s\p{P}]/gu, '');
const requestEnd = /\s*(?:(?:좀|한번|한\s*번)\s*)?(?:찾아\s*(?:줘|주세요|줄래|줄래요|볼래|볼까요)?|검색\s*(?:해\s*(?:줘|주세요|줄래|줄래요)|해)?|추천\s*(?:해\s*(?:줘|주세요|줄래|줄래요)|해|부탁해)?|보여\s*(?:줘|주세요|줄래|줄래요)?|알려\s*(?:줘|주세요|줄래)?|있(?:어|어요|나요|을까|습니까)|뭐\s*있(?:어|어요|나요))\s*[.!?？。！]*$/u;
const requestAnywhere = /찾아|검색|추천|보여|뭐\s*있/u;
const factual = /왜|이유|근거|후기|리뷰|영양|성분|알레르기|가격|얼마|재고|위치|어디|차이|비교|담아|넣어|메모|장바구니|설명|알려|들어\s*있|맛있|써\s*있|뭐야|뭐예요|어떻게|조리|요리법|전에\s*산|구매\s*내역|어떤\s*(?:상품|제품|향|맛|규격)/u;
const relation = /(?:이랑|랑|와|과|하고|에)\s*(?:잘\s*)?(?:같이\s*먹을|함께\s*먹을|함께\s*먹기\s*좋은|곁들일|곁들이기\s*좋은|어울리는|같이\s*쓸|함께\s*쓸)\s*/u;
// A stated cooking purpose is context, not a requirement that every target's
// registered name contain the whole sentence. Require both the purpose ending
// and an explicit pairing marker; never strip arbitrary prose or target terms.
const preparationRelation = /\s*(?:하려는데|하려고(?:\s*하는데)?|할\s*건데|만들려는데|만들려고(?:\s*하는데)?|만들\s*건데|먹으려는데|먹으려고|먹을\s*건데|끓이려는데|볶으려는데|구우려는데)\s*[,，]?\s*(?:잘\s*)?(?:어울리는|어울릴|궁합(?:이)?\s*좋은|곁들일|곁들이기\s*좋은|같이\s*쓸|함께\s*쓸)\s*/u;
const recommendationCount = /\s+(?:(?:딱|단)\s*)?(하나|한\s*개|한\s*가지|두\s*개|세\s*개)만?$/u;
const countValue = count => /^두/u.test(count[1]) ? 2 : /^세/u.test(count[1]) ? 3 : 1;
const unitExpression = /\d+(?:[.,]\d+)?(?:\s*[~～-]\s*\d+(?:[.,]\d+)?)?\s*(?:kg|mg|ml|g|l|킬로그램|그램|밀리리터|리터)(?:\s*(?:내외|이상|이하|미만|초과))?(?:\s*[x×*]\s*\d+\s*(?:개|입|팩|봉|병)?)?/giu;
const packExpression = /\d+(?:\s*[~～-]\s*\d+)?\s*(?:개입|롤|입|개|팩|봉|병|매|구|캔)(?:\s*(?:내외|이상|이하|미만|초과))?/gu;
const groupedPack = /\s*[x×*]\s*\d+\s*(?:개|입|팩|봉|병)?$/iu;
// The subject is stored memo content, not a catalog name. Match the complete
// subject grammar so 상품 names such as 햇살담은 간장 and 메모지 stay searchable.
const memoReadSubject = /^(?:현재|지금|방금|아까|내가|제가|내|제|앞서|이전에){0,4}(?:(?:(?:쇼핑)?메모|장바구니)(?:$|(?:에|의)?(?:담긴|담은|담아둔|들어있는|있는|내용|목록|내역|상품|제품|수량)|(?:를|을)?(?:보여|확인|조회|알려))|(?:담은|담긴|담았던|담아둔|추가한|저장한)(?:상품|제품|물건|것|거|목록|내역))/u;
export function isMemoReadQuestion(text) {
  const raw = String(text ?? '').normalize('NFKC').trim();
  return !!raw && raw.length <= 500 && !/[.!?。]\s+\S/u.test(raw)
    && !relation.test(raw) && memoReadSubject.test(compact(raw));
}

function mergeRestrictions(previous, replacement) {
  const merge = (left, right) => compact(left).includes(compact(right)) ? left
    : compact(right).includes(compact(left)) ? right : `${left} ${right}`.trim();
  // A brand-only replacement must leave source ranges/qualifiers verbatim.
  if (!replacement.match(unitExpression) && !replacement.match(packExpression)) return merge(previous, replacement);
  const split = text => {
    const units = text.match(unitExpression) ?? [];
    const rest = text.replace(unitExpression, ' ');
    return { units, packs: rest.match(packExpression) ?? [],
      words: rest.replace(packExpression, ' ').replace(/\(\s*\)|\[\s*\]/gu, ' ').replace(/\s+/gu, ' ').trim() };
  };
  const old = split(previous), next = split(replacement);
  const explicitPack = next.packs.length || next.units.some(unit => groupedPack.test(unit));
  let units = next.units.length ? next.units.map((unit, index) => {
    const inheritedPack = explicitPack ? '' : old.units[index]?.match(groupedPack)?.[0];
    return unit + (inheritedPack ?? '');
  }) : old.units;
  if (next.packs.length) units = units.map(unit => unit.replace(groupedPack, ''));
  const packs = explicitPack ? next.packs : old.packs;
  const words = merge(old.words, next.words);
  return [words, ...units, ...packs].filter(Boolean).join(' ');
}

const genericSubjects = new Set(['상품', '제품', '음식', '거', '것', '뭐', '뭘']);
export function cleanSearchRequest(text, knownTerms = genericSubjects) {
  let value = String(text ?? '').normalize('NFKC').trim();
  value = value.replace(/^\s*(?:혹시|저기|그러면|그럼|아니(?:야|요)?)(?:\s*[,，]\s*|\s+)/u, '');
  const hadRequest = requestEnd.test(value);
  value = value.replace(requestEnd, '').trim();
  // Only strip object/topic particles immediately before a request ending.
  // Never remove arbitrary catalog words or unfamiliar brands.
  if (hadRequest) {
    value = value.replace(/\s+이마트(?:에|에서)\s*$/u, '').trim();
    const candidate = value.replace(/(?:을|를|은|는|도)(?:\s+좀)?$/u, '').trim();
    const normalized = compact(candidate);
    const syllable = candidate.codePointAt(candidate.length - 1) - 0xac00;
    const hangul = syllable >= 0 && syllable <= 0xd7a3 - 0xac00;
    const objectParticle = hangul && (syllable % 28 === 0
      ? /를(?:\s+좀)?$/u.test(value) : /을(?:\s+좀)?$/u.test(value));
    // A word ending is not automatically a particle (포도, 톱니과도).
    // Require catalog evidence, a quantity, separated grammar, or phonologically
    // valid 을/를 (쌀을, 무를). Vowel-final 가 + 을 remains the noun 가을.
    const supported = objectParticle || [...knownTerms].some(term => normalized.endsWith(term))
      || /\d\s*(?:kg|mg|ml|g|l|킬로그램|그램|밀리리터|리터|개입|롤|입|개|팩|봉|병|매|구|캔)$/iu.test(candidate)
      || /\s+(?:을|를|은|는|도)(?:\s+좀)?$/u.test(value);
    if (!knownTerms.has(compact(value)) && candidate !== value && supported) value = candidate;
  }
  return value.replace(/[.!?？。！]+$/u, '').trim();
}

// Selected/deictic pairings keep their existing anchor flow, but share the same
// explicit display-count grammar as a new catalog recommendation.
export function recommendationResultLimit(text) {
  const count = recommendationCount.exec(cleanSearchRequest(text));
  return count ? countValue(count) : null;
}

export function stripRecommendationCount(text) {
  return String(text ?? '').replace(recommendationCount, '').trim();
}

export function createSearchIntentResolver({ brands = [], terms = [], rules = {} } = {}) {
  const knownBrands = [...new Set([...brands, ...(rules.brands ?? []).flatMap(group => group.terms)].filter(Boolean))].sort((a, b) => b.length - a.length);
  const ruleTerms = Object.values(rules).flatMap(value => Array.isArray(value) ? value.flatMap(group => group.terms ?? []) : []);
  const knownTerms = new Set([...terms, ...ruleTerms, ...knownBrands].map(compact).filter(value => value.length >= 2));
  const registeredTerms = new Set(terms.map(compact).filter(Boolean));
  // Standalone words inside registered labels are evidence for grammar too:
  // 포도를 in a request must retain the 포도 in 델몬트 포도 400ml.
  const grammarTerms = new Set([...genericSubjects, ...knownTerms, ...registeredTerms, ...ruleTerms.map(compact),
    ...terms.flatMap(term => String(term).normalize('NFKC').split(/[\s\p{P}]+/u).map(compact))].filter(Boolean));
  const clean = text => cleanSearchRequest(text, grammarTerms);
  const targetRequest = text => {
    const query = clean(text);
    const count = recommendationCount.exec(query);
    return count ? { query: query.slice(0, count.index).trim(),
      result_limit: countValue(count) } : { query };
  };
  const brandIn = text => knownBrands.find(brand => compact(text).includes(compact(brand))) ?? null;
  const brandKey = brand => (rules.brands ?? []).find(group => group.terms.some(term => compact(term) === compact(brand)))?.terms[0] ?? compact(brand);
  function removeBrand(query, brand) {
    if (!brand) return query;
    const pattern = [...brand].filter(char => !/\s/u.test(char)).map(char => char.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s*');
    return query.replace(new RegExp(pattern, 'giu'), ' ').replace(/\s+/gu, ' ').trim();
  }
  function result(raw, query, values = {}) {
    return { raw, query, target: query, context: null, brand: brandIn(query), mode: 'new', sort: 'recommended', exclude_ids: [], recommendation_mode: /추천/u.test(raw), ...values };
  }
  return function resolveSearchIntent(text, previous = null, { allowBare = false, previousIds = [] } = {}) {
    const raw = String(text ?? '').normalize('NFKC').trim();
    if (!raw || raw.length > 500 || /바코드|상품\s*번호/u.test(raw)) return null;
    // Multi-sentence requests may combine feedback, facts and search. Let the
    // existing assistant handle the full context instead of searching prose.
    if (/[.!?。]\s+\S/u.test(raw)) return null;
    const normalized = compact(raw);
    if (/^(?:다시|한번더|또)(?:보여|찾아|검색해)(?:줘|주세요|줄래|줄래요)[.!?]*$/u.test(normalized)) {
      return previous ? { ...previous, raw, mode: 'repeat', include_ids: [...previousIds] } : { raw, mode: 'clarify', reason: 'missing_previous_search' };
    }
    if (/^(?:그중에서|그중|거기서)?(?:더)?(?:작은|적은)(?:용량|사이즈)(?:(?:으로|로)?(?:(?:보여|찾아|검색해)(?:줘|주세요|줄래|줄래요))?)?$/u.test(normalized)) {
      return previous ? { ...previous, raw, sort: 'unit_asc', mode: 'refine', include_ids: [...previousIds] } : { raw, mode: 'clarify', reason: 'missing_previous_search' };
    }
    if (/^(?:그중|그중에서|그거말고|이거말고)?다른(?:상품|제품)(?:을|으로|으로보여줘|보여줘|찾아줘|추천해줘)?$/u.test(normalized)) {
      return previous ? { ...previous, raw, mode: 'alternative', include_ids: undefined, recommendation_mode: previous.recommendation_mode || /추천/u.test(raw), exclude_ids: [...new Set([...(previous.exclude_ids ?? []), ...previousIds])] }
        : null; // Existing camera/selected-product recommendation owns this case.
    }
    // Explicit brand replacement is a change operation, not an AND of the
    // rejected brand and its replacement. Consume complete grammar markers;
    // never trim the first syllables of a product or an unfamiliar brand.
    const replacement = /^(.*?)\s*(?:말고|대신)\s*(.+)$/u.exec(clean(raw));
    if (replacement) {
      const rejected = knownBrands.find(brand => compact(brand) === compact(replacement[1]));
      if (rejected) {
        let query = replacement[2].replace(/(?:으로|로)\s*(?:바꿔(?:서|줘|주세요)?|변경(?:해서|해줘|해주세요))$/u, '').trim();
        const bareBrand = knownBrands.find(brand => compact(brand) === compact(query.replace(/(?:으로|로)$/u, '')));
        if (bareBrand) query = bareBrand;
        const replacementBrand = brandIn(query);
        if (previous && brandKey(previous.brand) === brandKey(rejected)) {
          const retained = removeBrand(previous.query, previous.brand);
          const added = removeBrand(query, replacementBrand);
          // A specified new quantity replaces the previous quantity. All other
          // unmodified restrictions remain hard conditions, even on zero hits.
          query = [replacementBrand, mergeRestrictions(retained, added)].filter(Boolean).join(' ');
          return result(raw, query, { ...previous, raw, query, target: query,
            brand: replacementBrand, mode: 'refine', recommendation_mode: previous.recommendation_mode || /추천/u.test(raw),
            sort: 'recommended', include_ids: undefined, exclude_ids: [] });
        }
        if (bareBrand) return { raw, mode: 'clarify', reason: 'missing_product_type', brand: bareBrand };
        if (query) return result(raw, query);
      }
    }
    const correction = raw.replace(/^\s*(?:아니(?:야|요)?|그게\s*아니라)\s*[,，]?\s*/u, '').trim();
    const correctionValue = clean(correction).replace(/(?:으로|로)$/u, '').trim();
    const correctedBrand = knownBrands.find(brand => compact(brand) === compact(correctionValue));
    if (correctedBrand && (correction !== raw || /(?:으로|로)\s*[.!?]?$/u.test(raw))) {
      if (!previous) return { raw, mode: 'clarify', reason: 'missing_product_type', brand: correctedBrand };
      const query = [correctedBrand, removeBrand(previous.query, previous.brand)].filter(Boolean).join(' ');
      return result(raw, query, { ...previous, raw, query, target: query, brand: correctedBrand, mode: 'refine', sort: 'recommended', include_ids: undefined, exclude_ids: [] });
    }
    if (correction !== raw && /^(?:\d+(?:[.,]\d+)?\s*(?:kg|mg|ml|g|l|킬로그램|그램|밀리리터|리터))(?:\s*[x×*]\s*\d+(?:개|입|팩|봉|병)?)?$/iu.test(correctionValue)) {
      if (!previous) return { raw, mode: 'clarify', reason: 'missing_product_type' };
      const query = mergeRestrictions(previous.query, correctionValue);
      return { ...previous, raw, query, target: query, mode: 'refine', sort: 'recommended', include_ids: undefined, exclude_ids: [] };
    }
    // A complete registered name/alias can itself contain conversational words.
    // Preserve the entire catalog phrase before interpreting a pairing clause.
    const registeredQuery = registeredTerms.has(compact(raw)) ? raw : clean(raw);
    if (registeredTerms.has(compact(registeredQuery))) return result(raw, registeredQuery);
    const pairing = preparationRelation.exec(raw) ?? relation.exec(raw);
    if (pairing) {
      const { query: target, result_limit } = targetRequest(raw.slice(pairing.index + pairing[0].length));
      const context = raw.slice(0, pairing.index).trim();
      if (!context) return null;
      if (/^(?:이거|이것|그거|그것|이\s|그\s)/u.test(context) || /^(?:\d+(?:[.,]\d+)?\s*(?:g|kg|ml|l))$/iu.test(context)) return null;
      if (target && !/^(?:거|것|상품|제품|거뭐|뭐)$/u.test(compact(target)))
        return result(raw, target, { context, relationship: 'pairs_with', recommendation_mode: true,
          ...(result_limit ? { result_limit } : {}) });
      return null;
    }
    // A memo ingredient can still be pairing context above. Only a standalone
    // memo-content request belongs to get_shopping_context, including 보여/찾아.
    if (isMemoReadQuestion(raw)) return null;
    // A concrete new target replaces the old one. Bare deictic/fact questions
    // remain with the existing detail/recommendation/barcode flows.
    const hasRequest = requestAnywhere.test(raw) || requestEnd.test(raw);
    if (!hasRequest && !allowBare && ![...knownTerms].some(term => normalized.includes(term))) return null;
    if (factual.test(raw) && !/찾아|검색|보여/u.test(raw)) return null;
    const { query, result_limit } = /추천/u.test(raw) ? targetRequest(raw) : { query: clean(raw) };
    if (!query || /^(?:이거|그거|이것|그것|이\s*상품|그\s*상품|다른\s*상품|다시|뭐|뭘|등록\s*목록|상품\s*목록|상품\s*질문)$/u.test(query)) return null;
    if (/^(?:이거|이것|이\s*(?:상품|제품)|그거|그것)/u.test(query) || /^(?:다른|비슷한)\s*/u.test(query)) return null;
    if (/이거|이것|이\s*(?:상품|제품)/u.test(query) && factual.test(raw)) return null;
    return result(raw, query, result_limit ? { result_limit } : {});
  };
}

export function restoreSearchIntent(history, resolve) {
  let previous = null;
  for (const turn of history ?? []) {
    if (turn.role !== 'user') continue;
    const next = resolve(turn.text, previous);
    if (next && next.mode !== 'clarify') previous = next;
  }
  return previous;
}
