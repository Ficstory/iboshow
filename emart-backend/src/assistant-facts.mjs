import { readFileSync } from 'node:fs';
import { officialAppObservations } from './official-app-catalog.mjs';
import { matchesOfficialDetailIdentifier, officialDetailItems, withOfficialDetailCatalog } from './official-detail-catalog.mjs';
import { catalogMeatModifierPattern, catalogPreparedScope, catalogQueryPredicate, isCatalogMeatQuery, normalizeText } from './catalog.mjs';
import { readFieldCatalog } from './field-catalog.mjs';
import { withCustomerCatalog } from './customer-catalog.mjs';
import { createProductReviews } from './product-reviews.mjs';
import { productReviewAnswer } from './review-answer.mjs';
import { createPersonalization, companionShoppingRequest, recommendationIntent, recommendationTargetQuery as targetQuery, SHOPPING_CONTEXT_TOOL } from './personalization.mjs';
import { catalogProductKind } from './product-kind.mjs';
import { withCommonSearch, resolveCatalogSearchIntent } from './common-search-service.mjs';

const productReviews = createProductReviews();

const dataset = JSON.parse(readFileSync(new URL('../data/runtime/product-facts.json', import.meta.url), 'utf8'));
for (const record of dataset.products) {
  record.unknown_fields = [...new Set([...(record.unknown_fields || []), '매장 진열 위치'])];
}
const references = JSON.parse(readFileSync(new URL('../data/runtime/product-references.json', import.meta.url), 'utf8'));
const refs = new Map(references.products.map(ref => [ref.product_id, ref]));
for (const item of officialDetailItems) {
  if (!refs.has(item.id)) refs.set(item.id, { product_id: item.id, canonical_name: item.name,
    brand: item.brand, unit: item.unit, category: item.category });
}
const fieldCatalog = readFieldCatalog();
for (const item of fieldCatalog?.items || []) {
  const e = fieldCatalog.evidence[item.id];
  refs.set(item.id, { product_id: item.id, canonical_name: item.name, brand: item.brand, unit: item.unit, category: item.category, aliases: item.aliases || [] });
  dataset.products.push({ product_id: item.id, identity: { name: item.name, brand: item.brand, unit: item.unit },
    sources: [{ id: 'listing', label: 'SSG 공개 상품 목록', url: e.source_url, checked_on: e.checked_on }, ...(e.inner_pack ? [{ id: 'inner_pack', label: '소포장 구성 확인', url: e.inner_pack.source_url, checked_on: e.checked_on }] : [])],
    facts: [ ...(e.inner_pack ? [{ key: 'inner_pack', label: '소포장 구성', value: e.inner_pack.description + ' 소포장만으로 판매 묶음 규격은 확정할 수 없습니다.', source_id: 'inner_pack' }] : []), { key: 'listing_name', label: '목록 상품명', value: item.name, source_id: 'listing' },
      ...(item.unit ? [{ key: 'pack_size', label: '목록 규격', value: item.unit, source_id: 'listing' }] : []),
      ...(Number.isSafeInteger(e.observed_price) ? [{ key: 'online_snapshot_price', label: `온라인 가격 · ${e.checked_on}`, value: `${e.observed_price.toLocaleString('ko-KR')}원 (매장 가격 아님)`, source_id: 'listing' }] : []) ],
    unknown_fields: ['원재료', '알레르기', '영양성분', '매장 취급 여부', '실제 가격·재고·진열 위치', ...(!item.brand ? ['브랜드'] : []), ...(!item.unit ? ['규격'] : [])] });
}
for (const row of officialAppObservations) {
  refs.set(row.product_id, { product_id: row.product_id, canonical_name: row.name, brand: row.brand, unit: row.unit, category: row.category, aliases: [...row.aliases, row.barcode] });
  dataset.products.push({ product_id: row.product_id, identity: { name: row.name, brand: row.brand, unit: row.unit },
    sources: [{ id: 'official_app', ...row.source, checked_on: row.checked_on }],
    facts: [{ key: 'listing_name', label: '공식 앱 상품명', value: row.name, source_id: 'official_app' },
      { key: 'pack_size', label: '등록 규격', value: row.unit, source_id: 'official_app' },
      { key: 'barcode', label: '공식 앱 숫자 조회 성공', value: row.barcode + ' · ' + row.source.code_origin, source_id: 'official_app' }],
    unknown_fields: row.unknown_fields, official_app_observation: row });
}
// Enrich exact catalog identities with reviewed public detail facts. Listing
// records must not overwrite this evidence or turn a missing label into absence.
const preparedDetails = JSON.parse(readFileSync(new URL('../data/runtime/verified-prepared-details.json', import.meta.url), 'utf8'));
for (const detail of preparedDetails.products) {
  const record = dataset.products.findLast(row => row.product_id === detail.product_id);
  if (!record || ['name', 'brand', 'unit'].some(key => record.identity[key] !== detail.identity[key])) continue;
  const keys = new Set(detail.facts.map(fact => fact.key));
  Object.assign(record, { sources: [...record.sources, ...detail.sources],
    facts: [...record.facts.filter(fact => !keys.has(fact.key)), ...detail.facts],
    verified_food_type: detail.verified_food_type, ingredient_observations: detail.ingredient_observations,
    unknown_fields: [...detail.unknown_fields] });
}
const notice = '';
// Official captures must enter the same evidence index as older SSG listings.
// Previously they were visible in product cards but absent from recommendation
// evidence and the source-backed candidate pool.
for (const item of officialDetailItems) {
  const observed = item.official_detail_observation;
  let record = dataset.products.findLast(row => row.product_id === item.id);
  if (record && ['name', 'brand', 'unit'].some(key => record.identity[key] !== item[key])) continue;
  if (!record) {
    record = { product_id: item.id, identity: { name: item.name, brand: item.brand, unit: item.unit }, sources: [], facts: [],
      unknown_fields: ['원재료', '알레르기', '영양성분', '현재 매장 가격·재고·행사', '매장 진열 위치'] };
    dataset.products.push(record);
  }
  record.sources.push({ id: 'official_detail', label: '이마트 공식 앱 공개 공유 상세', url: observed.source_url, checked_on: observed.checked_on });
  record.facts.push({ key: 'official_listing_name', label: '공식 앱 상품명', value: observed.observed_name, source_id: 'official_detail' });
  if (item.unit) record.facts.push({ key: 'official_pack_size', label: '공식 앱 규격', value: item.unit, source_id: 'official_detail' });
  if (observed.detail_summary) record.facts.push({ key: 'official_detail_summary', label: '공식 공유 화면 표시', value: observed.detail_summary, source_id: 'official_detail' });
}
// A recipe pairing is not evidence of the packaged product's preparation.
// Keep verified cooking facts available, but explicitly mark the missing field.
for (const record of dataset.products) {
  if (!record.facts.some(fact => fact.key === 'cooking')) {
    record.unknown_fields = [...new Set([...(record.unknown_fields ?? []), '해당 상품의 조리 방법·시간·간편성'])];
  }
}
// Public imports and the legacy catalog use different aisle labels. A verified
// product-kind match takes priority over those labels; never equate all drinks
// and snacks just because the legacy aisle happened to combine them.
function recommendationKind(id) {
  const ref = refs.get(id);
  const types = (evidence.get(id)?.facts || []).filter(fact => fact.key === 'product_type').map(fact => fact.value);
  const text = normalizeText([ref?.canonical_name || '', ...(ref?.aliases || []), ...types].join(' '));
  return /감자칩|포카칩|포테토칩|potatochips?/.test(text) ? { key: 'potato_chips', label: '감자칩' } : null;
}
const idPattern = /^[A-Za-z0-9_-]{1,80}$/;
const money = value => `${value.toLocaleString('ko-KR')}원`;

// The captured UI calls a maximum discount a "selling price" as well. That
// source wording must not expose a conditional amount as an ordinary price in
// AI tool responses. Keep the source/UI intact and project only this boundary.
function assistantOfficialObservation(observed) {
  const price = observed.price;
  if (!price?.maximum_discount) return observed;
  const { card_text, ...rest } = price;
  const conditions = [...(observed.benefits ?? [])];
  return { ...observed, price: { ...rest, selling: null, unit_price: null,
    conditional_maximum_discount: { amount: price.selling, currency: 'KRW', conditional: true,
      observed_conditions: conditions, eligibility_status: 'unverified',
      unit_price: price.unit_price,
      display_text: `${price.checked_on} ${price.store_name || '점포 미확인'} 관측 조건부 최대할인가 ${money(price.selling)} (${conditions.join(' · ') || '상세 할인 조건 미확보'}; 현재 적용 미확인)`,
      interpretation: '이 금액을 말할 때는 반드시 조건부 최대할인가와 관측 할인 조건을 함께 말하세요. 일반 판매가·현재 결제가·자동 합계로 사용하지 마세요.' } } };
}
const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const only = (value, allowed) => plain(value) && Object.keys(value).every(key => allowed.includes(key));
const failure = (code, message) => ({ response: { error: code, message } });
function validSource(source) {
  if (!source || typeof source.id !== 'string' || !source.id || typeof source.label !== 'string' || !source.label.trim()
      || typeof source.checked_on !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(source.checked_on)) return false;
  if (source.id === 'official_app' && typeof source.evidence_path === 'string'
      && source.evidence_path.startsWith('../docs/verification/2026-11-06_이마트공식앱_현장사진조회/')
      && source.checked_on === '2026-11-06' && source.label === '이마트 공식 앱 연제점 조회')
    return source.url === null || /^https:\/\/emart\.kr\/[A-Za-z0-9]+$/.test(source.url);
  try {
    const url = new URL(source.url);
    return url.protocol === 'https:' && !url.username && !url.password
      && (['www.ssg.com', 'emart.ssg.com', 'www.orionworld.com', 'lottemartzetta.com'].includes(url.hostname)
        || (url.origin === 'https://eapp.emart.com' && url.pathname === '/webapp/product/view' && /^\d{8,14}$/u.test(url.searchParams.get('sku_code') ?? '')));
  } catch { return false; }
}
const evidence = new Map(dataset.products.flatMap(record => {
  const ref = refs.get(record.product_id);
  if (!ref || record.identity?.name !== ref.canonical_name || record.identity?.brand !== ref.brand || record.identity?.unit !== ref.unit
      || !Array.isArray(record.sources) || !record.sources.length || record.sources.some(source => !validSource(source))
      || new Set(record.sources.map(source => source.id)).size !== record.sources.length || !Array.isArray(record.facts)) return [];
  const sources = new Map(record.sources.map(source => [source.id, source]));
  if (record.facts.some(fact => !fact || typeof fact.key !== 'string' || typeof fact.label !== 'string'
      || typeof fact.value !== 'string' || !fact.value.trim() || !sources.has(fact.source_id))) return [];
  return [[record.product_id, { ...record, sourcesById: sources }]];
}));
function identityMatches(item, record) {
  const ref = refs.get(record.product_id);
  return item?.id === record.product_id && [ref.canonical_name, `[시연] ${ref.canonical_name}`].includes(item.name)
    && item.brand === ref.brand && item.unit === ref.unit && item.is_demo === true
    && ['price', 'original'].every(key => item[key] === null || Number.isSafeInteger(item[key]) && item[key] >= 0)
    && Array.isArray(item.stock) && item.stock.length === 3 && item.stock.every(n => Number.isSafeInteger(n) && n >= 0)
    && typeof item.category === 'string' && typeof item.location === 'string' && typeof item.flyer === 'boolean';
}
function sourcesFor(record, facts = record?.facts ?? []) {
  return [...new Set(facts.map(fact => fact.source_id))].map(id => record.sourcesById.get(id))
    .map(({ label, url, checked_on, evidence_path }) => ({ label, ...(url ? { url } : {}), checked_on, ...(evidence_path ? { evidence_path } : {}) }));
}
// Named families are grounded in catalog names/aliases. Broad shopping terms
// remain category requests; prefer the longest matching identity phrase.
const catalogBrands = [...new Set([...refs.values()].map(ref => ref.brand).filter(brand => brand && normalizeText(brand).length >= 2))]
  .sort((a, b) => b.length - a.length);
export const recommendationTargetQuery = text => {
  const companion = companionShoppingRequest(text);
  if (companion) return companion.targetQuery;
  const intent = resolveCatalogSearchIntent(text);
  return intent?.relationship === 'pairs_with' ? intent.query : targetQuery(text, catalogBrands);
};
const genericTerms = new Set(['감자칩', '과자', '간식', '우유', '고기', '와인', '음료', '밀키트', '간편식', '가공식품', '재료', '오리지널', '오리지날', '어니언', '사워크림', '소금', '후숙', '노브랜드', '오리온']);
const familyTerms = [...new Set([...refs.values()].flatMap(ref => [
  ...(ref.aliases || []), ...ref.canonical_name.replace(/\[[^\]]*\]/gu, '').split(/\s+/u)
]).map(normalizeText).filter(term => term.length >= 2 && !genericTerms.has(term) && !/[0-9]|[&·]/u.test(term)))].sort((a, b) => b.length - a.length);
const meatRequest = new RegExp(String.raw`(?:^|[^\p{L}\p{N}])(?:(5k\s*프라이스)\s*)?((?:(?:${catalogMeatModifierPattern})\s*)*)(?:(돼지고기|돼지)(?=\s*(?:삼겹살|목살|목심))\s*)?(돼지고기|소고기|쇠고기|닭고기|삼겹살|돈목살|돈목심|목살|목심|정육|고기)(?:\s*(국거리|구이용|수육용|불고기용|볶음탕용|백숙용|스테이크용))?(?=$|[^\p{L}\p{N}]|(?:을|를|은|는|이|가|도|로|랑|이랑|과|와)(?=$|[^\p{L}\p{N}])|추천|찾아|검색|보여|알려)`, 'iu');
export function questionScope(text) {
  if (typeof text !== 'string') return null;
  // In a pairing request the identity precedes the relationship, e.g.
  // "스테이크에 어울리는 소스". Catalog marketing words must not become a SKU.
  const relation = recommendationIntent(text);
  const anchorText = relation && relation !== 'similar'
    ? text.split(/어울리|궁합|곁들|(?:함께|같이)\s*(?:산|구매한|먹|마시|쓸|쓰|요리|살)|동시\s*구매/u)[0] : text;
  const normalized = normalizeText(anchorText);
  const prepared = catalogPreparedScope(anchorText, catalogBrands);
  if (!prepared && /말고|대신|대안|비교|다른/.test(normalized)) return null;
  const meat = !prepared && meatRequest.exec(anchorText);
  if (meat) {
    const [, brand, modifiers, ...qualifiers] = meat;
    const q = [brand && '5K프라이스', ...(modifiers.match(new RegExp(catalogMeatModifierPattern, 'gu')) ?? []), ...qualifiers].filter(Boolean).join(' ');
    const nextWord = anchorText.slice(meat.index + meat[0].length).trim().split(/\s+/u)[0];
    if (isCatalogMeatQuery([q, nextWord].join(' '))) return { kind: 'category', category: '정육', q };
  }
  const brand = prepared?.brand ?? catalogBrands.find(value => normalized.includes(normalizeText(value)));
  const lookupText = brand ? normalized.replaceAll(normalizeText(brand), '') : normalized;
  const identityText = [...genericTerms].sort((a, b) => b.length - a.length).reduce((value, term) => value.replaceAll(term, ''), lookupText);
  const q = familyTerms.find(term => identityText.includes(term));
  if (prepared) return q ? { ...prepared, q: `${prepared.q} ${q}` } : prepared;
  if (q) return { q: [brand, q].filter(Boolean).join(' '), kind: 'lookup', ...(brand ? { brand } : {}) };
  const category = ['감자칩', '과자', '간식', '우유', '와인', '음료'].find(term => lookupText.includes(term));
  return brand && category ? { kind: 'category', category, brand, q: `${brand} ${category}` } : null;
}
export function recommendationQuery(text) {
  if (typeof text !== 'string' || !/추천/.test(text) || /비교|같은\s*종류/.test(text) || recommendationIntent(text)) return null;
  // Keep the user's complete named constraints, including brand/flavor, even
  // when a model tool call shortens the query to a generic category.
  const before = text.normalize('NFC').split('추천')[0].trim()
    .replace(/^(?:그럼|그러면|지금|오늘)\s+/u, '').replace(/\s*좀$/u, '').replace(/(?:을|를|도)$/u, '').trim();
  if (before && before.length <= 100 && !/^(?:이거|이것|그거|이\s*(?:상품|제품))$/u.test(before)) return before;
  return null;
}

const baseProperties = { product_id: { type: 'STRING', description: '조회한 출처 확인 상품 ID. 생략하면 현재 선택 상품.' } };
export const assistantFactDeclarations = [
  { name: 'get_product_info', description: '현재 상품의 출처로 확인한 사실과 미확인 항목을 조회한다. 원재료·알레르기·영양을 추측하지 않는다.' },
  { name: 'get_promotions', description: '행사 확인 상태를 조회한다. 현재 실제 행사 근거는 없으므로 행사 없음·할인 0원으로 단정하지 않는다.' },
  { name: 'recommend_products', description: '현재 상품의 유사 상품, 촬영 화면에서 확인한 함께 구매한 상품, 또는 같이 쓸 조합을 최대 3개 조회한다. 관련 있을 때 현재 메모와 선택 고객의 가상 구매기록을 추천 근거에 반영한다.' },
  { name: 'get_product_reviews', description: '상품의 실제 공개 구매후기를 요약·원별점·작성일·출처와 함께 조회한다. 개별 의견을 전체 평가나 성분·건강 사실로 단정하지 않는다.' },
  { name: 'calculate_total', description: '등록된 가격에 수량(1~20 정수)을 곱한다. 할인 조건은 별도로 확인한다.' },
].map(declaration => ({ ...declaration, parameters: { type: 'OBJECT', properties: {
  ...baseProperties,
  ...(declaration.name === 'recommend_products' ? {
    q: { type: 'STRING', description: '요청한 상품 종류. 현재 상품의 관계 추천이면 연결 상품 중 이 종류로 제한한다. 별도 새 카테고리 요청이면 새로 검색한다. 특정 상품명 조회는 search_products를 사용한다.' },
    kind: { type: 'STRING', enum: ['similar', 'bought_together', 'pairs_with', 'app_suggested'],
      description: '현재 상품과의 관계. 대안은 similar, 함께 산 상품은 bought_together, 곁들이는 조합은 pairs_with, 앱 추천 목록은 app_suggested.' },
  } : {}),
  ...(declaration.name === 'calculate_total' ? { quantity: { type: 'INTEGER', minimum: 1, maximum: 20, description: '수량 1~20. 가격이나 할인액은 입력하지 않는다.' } } : {}),
}, ...(declaration.name === 'calculate_total' ? { required: ['quantity'] } : {}) } }));

/** Read-only source-backed view over the adapter. No model text is accepted as product facts. */
export function createAssistantFacts({ adapter, storeId, personalization: personalizationOptions }) {
  if (!adapter || typeof adapter.products !== 'function' || !/^store-00[1-3]$/.test(storeId)) throw new TypeError('Invalid assistant facts adapter or store');
  adapter = withOfficialDetailCatalog(withCustomerCatalog(adapter));
  if (typeof adapter.stores === 'function') adapter = withCommonSearch(adapter);
  const sharedSearch = typeof adapter.searchSnapshot === 'function';
  const options = { q: '', store_id: storeId, sort: 'recommended', available_only: false, flyer_only: false, offset: 0, limit: 1 };
  async function lookup(id) {
    if (typeof id !== 'string' || !idPattern.test(id) || !evidence.has(id)) return null;
    const result = await adapter.products({ ...options, id });
    const matches = Array.isArray(result?.items) ? result.items.filter(item => identityMatches(item, evidence.get(id))) : [];
    return result?.total === 1 && matches.length === 1 ? structuredClone(matches[0]) : null;
  }
  function validCandidate(item) {
    return item && typeof item.id === 'string' && idPattern.test(item.id) && item.is_demo === true
      && ['name', 'brand', 'unit', 'category', 'location'].every(k => typeof item[k] === 'string' && item[k].length <= 300)
      && item.name.trim() && ['price', 'original'].every(k => item[k] === null || Number.isSafeInteger(item[k]) && item[k] >= 0)
      && Array.isArray(item.stock) && item.stock.length === 3 && item.stock.every(n => Number.isSafeInteger(n) && n >= 0)
      && typeof item.flyer === 'boolean' && (!evidence.has(item.id) || identityMatches(item, evidence.get(item.id)));
  }
  async function lookupCandidate(id) {
    if (typeof id !== 'string' || !idPattern.test(id)) return null;
    if (evidence.has(id)) return lookup(id);
    const result = await adapter.products({ ...options, id });
    return result?.total === 1 && result.items?.length === 1 && result.items[0].id === id && validCandidate(result.items[0])
      ? structuredClone(result.items[0]) : null;
  }
  function evidenceFor(item) {
    const record = evidence.get(item?.id);
    if (!record || !identityMatches(item, record)) return null;
    return { product_id: item.id,
      facts: record.facts.map(fact => ({ ...fact, source: record.sourcesById.get(fact.source_id) })),
      ...(record.verified_food_type ? { verified_food_type: record.verified_food_type,
        ingredient_observations: record.ingredient_observations } : {}),
      unknown_fields: record.unknown_fields ?? [] };
  }
  const productEvidence = items => items.map(evidenceFor).filter(Boolean);
  const personalization = personalizationOptions && createPersonalization({ ...personalizationOptions, lookupCandidate, identityOf: catalogIdentity, searchCandidates: recommendationCandidates, evidenceFor });
  async function catalogSearch(q, limit = 5, requireComplete = false) {
    if (typeof q !== 'string' || !q.trim() || q.length > 100) return [];
    q = q.normalize('NFC').trim();
    const result = await adapter.products({ ...options, q, limit });
    if (!Array.isArray(result?.items) || result.items.length > limit || !Number.isSafeInteger(result.total) || result.total < result.items.length) throw new Error('invalid catalog response');
    if (requireComplete && result.total > result.items.length) throw new Error('Recommendation candidate pool exceeds retrieval bound');
    const numeric = /^\d{8,14}$/u.test(q);
    if (numeric && result.total !== result.items.length) return [];
    return result.items.filter(item => validCandidate(item) && (!numeric || item.barcode === q
      || matchesOfficialDetailIdentifier(item, q))).map(item => structuredClone(item));
  }
  async function recommendationCandidates(q) {
    // Rank the matching catalog before taking the three display cards. A
    // five-row search page is not a complete recommendation candidate pool.
    const items = await catalogSearch(q, 5000, true);
    return sharedSearch ? items : items.filter(catalogQueryPredicate(q));
  }
  function matchesScope(item, scope) {
    if (scope?.brand) return !!item && catalogQueryPredicate(scope.q)(item)
      && (normalizeText(item.brand ?? '') === normalizeText(scope.brand) || normalizeText(item.name).startsWith(normalizeText(scope.brand)));
    if (scope?.kind === 'category')
      return !!item && (!scope.brand || normalizeText(item.brand ?? '') === normalizeText(scope.brand)) && catalogQueryPredicate(scope.q)(item);
    const ref = refs.get(item?.id);
    return !scope || normalizeText([item?.name || '', ...(ref?.aliases || [])].join(' ')).includes(normalizeText(scope.q));
  }
  async function scopedSearch(scope) {
    const query = scope.q.normalize('NFC').trim();
    const items = (await catalogSearch(query)).filter(item => matchesScope(item, scope));
    const records = items.map(item => evidence.get(item.id)).filter(Boolean);
    return { response: { items: items.map(catalogIdentity), store_id: storeId, scope: scope.q, product_evidence: productEvidence(items),
      message: scope.category === '밀키트'
        ? '밀키트·간편식 분류의 검색 결과입니다. 식품유형과 구성은 각 product_evidence에서 확인된 내용만 사용하세요. 검색 순서는 우수성 순위가 아닙니다.'
        : '요청한 상품 범위의 등록 목록입니다. 실제 매장 취급·재고·행사는 미확인입니다.' }, items, query,
      panel: { type: 'panel', kind: 'product', title: '상품 정보', text: scope.q, query,
        rows: items.map(item => ({ label: item.name, value: item.unit })), items,
        sources: [...new Map(records.flatMap(record => sourcesFor(record)).map(source => [source.url, source])).values()], notice } };
  }
  async function firstMatches(ids, limit) {
    const items = [];
    for (const id of ids) { const item = await lookup(id); if (item) items.push(item); if (items.length >= limit) break; }
    return items;
  }
  async function search(q) {
    if (typeof q !== 'string' || q.length > 100) return [];
    const matchesQuery = catalogQueryPredicate(q);
    const ids = [...evidence.keys()].filter(id => {
      const ref = refs.get(id);
      return matchesQuery({ ...ref, name: ref.canonical_name });
    });
    return firstMatches(ids, 5);
  }
  async function productPanel(item) {
    const current = await lookupCandidate(typeof item === 'string' ? item : item?.id);
    if (!current) return null;
    const record = evidence.get(current.id);
    const official = current.official_detail_observation;
    if (official) {
      const price = official.price;
      const native = official.native_price;
      const rows = [{ label: '공식 앱 상품명', value: official.observed_name }];
      if (native) rows.push({ label: `${native.store_name} 앱 판매가 · ${native.checked_on}`, value: money(native.amount) });
      if (price?.regular) rows.push({ label: `${price.store_name} 정상가 · ${price.checked_on}`, value: money(price.regular) });
      if (price?.selling) rows.push({ label: `${price.store_name} ${price.maximum_discount ? '조건 충족 시 최대할인가' : '판매가'} · ${price.checked_on}`, value: money(price.selling) });
      for (const benefit of official.benefits) rows.push({ label: '공유 상세 관측 혜택', value: benefit });
      for (const fact of record?.facts ?? []) rows.push({ label: fact.label, value: fact.value });
      rows.push({ label: '현재 선택 점포', value: '실제 가격·재고·행사 적용 여부는 미확인입니다.' });
      rows.push({ label: '알레르기 확인', value: '원재료 함유 표시와 같은 제조시설 사용 경고는 서로 다른 정보입니다. 표시가 확보되지 않은 항목은 없음·안전으로 판단할 수 없습니다.' });
      return { type: 'panel', kind: 'product', title: '상품 정보와 출처', text: current.name,
        rows, items: [current], sources: [...new Map([...sourcesFor(record),
          { label: '이마트 공식 앱 공개 공유 상세', url: official.source_url, checked_on: official.checked_on }]
          .map(source => [source.url ?? source.evidence_path, source])).values()], notice };
    }
    if (!record) return { type: 'panel', kind: 'product', title: '상품 정보', text: current.name,
      rows: [{ label: '브랜드', value: current.brand }, { label: '규격', value: current.unit }], items: [current], sources: [], notice: '' };
    const rows = record.facts.map(fact => ({ label: fact.label, value: fact.value }));
    if (record.official_app_observation) {
      const row = record.official_app_observation;
      rows.push({ label: `${row.store_name} 공식 앱 가격 · ${row.checked_on}`, value: money(row.price.regular) });
      if (row.price.discounted !== null) rows.push({ label: '관측 할인 가격 · 현재 적용 미확인', value: money(row.price.discounted) });
      rows.push({ label: '조회 당시 조건', value: row.price.condition });
      rows.push({ label: '미확인 항목', value: row.unknown_fields.join(' · ') });
      return { type: 'panel', kind: 'product', title: '상품 정보와 출처', text: current.name, rows, items: [current], sources: sourcesFor(record), notice };
    }
    if (current.data_policy === 'verified_prices_demo_stock') {
      const observed = current.price_observation;
      rows.push({ label: observed ? `가격 · ${observed.store_name || '점포 미확인'} · ${observed.checked_on}` : '가격', value: observed ? money(observed.amount) : '미확인' });
    } else rows.push({ label: current.price_capture ? `이마트 앱 화면 가격 · ${current.price_capture.captured_on}` : '등록 가격 · 매장 가격 미확인', value: money(current.price) });
    if (record.unknown_fields?.length) rows.push({ label: '미확인 항목', value: record.unknown_fields.join(' · ') });
    rows.push({ label: '알레르기 확인', value: '원재료 함유 표시와 같은 제조시설 사용 경고는 서로 다른 정보입니다. 표시가 확보되지 않은 항목은 없음·안전으로 판단할 수 없습니다.' });
    return { type: 'panel', kind: 'product', title: '상품 정보와 출처', text: refs.get(current.id).canonical_name,
      rows, items: [current], sources: sourcesFor(record), notice };
  }
  const registeredPrice = item => ({ amount: item.price, currency: 'KRW', is_demo: true, scope: 'registered_demo_not_store_price',
    ...(item.price_capture ? { observation: item.price_capture } : {}) });
  function recommendationReason(ranked) {
    const row = ranked?.context?.ranking?.items.find(item => item.reasons.length);
    return row ? { product_id: row.product_id, text: row.reasons[0] } : null;
  }
  const recommendationSources = items => [...new Map(items.flatMap(item => sourcesFor(evidence.get(item.id)))
    .map(source => [source.url ?? source.evidence_path, source])).values()];
  async function call(name, args, activeProduct, { memo = [], question = '' } = {}) {
    if (name === SHOPPING_CONTEXT_TOOL.name) {
      if (!only(args, [])) return failure('invalid_arguments', '현재 앱에서 전달한 메모만 조회할 수 있습니다.');
      if (!personalization) return failure('shopping_memo_unavailable', '현재 앱의 쇼핑메모를 확인할 수 없습니다.');
      return { response: await personalization.memoContext(memo) };
    }
    if (!assistantFactDeclarations.some(declaration => declaration.name === name)) return failure('unknown_tool', '지원하지 않는 상품 조회 요청입니다.');
    const allowed = name === 'calculate_total' ? ['product_id', 'quantity'] : name === 'recommend_products' ? ['product_id', 'q', 'kind'] : ['product_id'];
    if (!only(args, allowed) || (Object.hasOwn(args, 'product_id') && (typeof args.product_id !== 'string' || !idPattern.test(args.product_id)))) {
      return failure('invalid_arguments', '조회 인자 형식을 확인해 주세요. 가격·할인·점포를 요청에서 바꿀 수 없습니다.');
    }
    if (name === 'calculate_total' && (!Number.isSafeInteger(args.quantity) || args.quantity < 1 || args.quantity > 20)) {
      return failure('invalid_quantity', '수량은 1~20의 정수로 입력해 주세요.');
    }
    if (name === 'recommend_products' && Object.hasOwn(args, 'kind') && !['similar', 'bought_together', 'pairs_with', 'app_suggested'].includes(args.kind))
      return failure('invalid_arguments', '추천할 상품 관계를 확인해 주세요.');
    const id = args.product_id ?? (typeof activeProduct === 'string' ? activeProduct : activeProduct?.id);
    const hasQuery = name === 'recommend_products' && Object.hasOwn(args, 'q');
    if (hasQuery && (typeof args.q !== 'string' || !args.q.trim() || args.q.length > 100))
      return failure('invalid_arguments', '검색어를 확인해 주세요.');
    const relatedQuery = hasQuery && personalization && id && (recommendationIntent(question) || args.kind);
    if (hasQuery && !relatedQuery) {
      const scope = sharedSearch ? null : questionScope(args.q);
      const candidates = await recommendationCandidates(args.q);
      const scoped = items => scope ? items.filter(item => matchesScope(item, scope)) : items;
      const ranked = personalization && await personalization.recommend({ anchor: null, kind: null, memo, question, filterQuery: args.q,
        fallbackItems: scoped(candidates) });
      const items = ranked?.items ?? scoped(candidates).slice(0, 3);
      const text = items.length ? '요청하신 종류의 상품을 찾았어요.' : '현재 등록 목록에서 해당 종류의 상품을 찾지 못했어요.';
      return { response: { items: items.map(catalogIdentity), reason: text, product_evidence: productEvidence(items), personalization: ranked?.applied ? 'applied' : 'not_applied',
        ...(ranked?.context ? { recommendation_context: ranked.context } : {}) }, items,
        panel: { type: 'panel', kind: 'recommendations', title: '추천 상품', text, recommendation_reason: recommendationReason(ranked), rows: [], items,
          sources: recommendationSources(items), notice } };
    }
    const item = await (['get_product_info', 'get_product_reviews', 'get_promotions', 'calculate_total'].includes(name) || (name === 'recommend_products' && personalization)
      ? lookupCandidate(id) : lookup(id));
    if (!item) return failure('product_unavailable', '출처와 정확한 상품명·브랜드·규격이 일치하는 상품을 먼저 확인해 주세요.');
    const record = evidence.get(item.id);
    if (name === 'calculate_total' && item.data_policy === 'verified_prices_demo_stock') {
      const price = item.price_observation;
      if (!price || !Number.isSafeInteger(price.amount) || price.amount <= 0 || price.conditional)
        return failure('price_unverified', '출처로 확인한 가격이 없어 합계를 계산할 수 없어요.');
      return { response: { product_id: item.id, quantity: args.quantity, observed_unit_price: price.amount,
        observed_total: price.amount * args.quantity, price_observation: price,
        observed_store_status: price.store_id || price.store_name ? 'recorded' : 'unknown',
        discount_status: 'unverified_not_applied', message: '출처·날짜가 있는 가격으로 계산한 참고 합계입니다. 현재 매장 결제 금액은 미확인입니다. '
          + (price.store_id || price.store_name ? '관측 점포는 price_observation에 명시된 값만 사용하세요.'
            : '관측 점포는 미확인입니다. 현재 선택 점포를 이 가격이 관측된 점포라고 말하지 마세요.') } };
    }
    const context = name === 'get_product_info' && personalization ? await personalization.describe(item, memo) : null;
    const relatedContext = { ...(context ? { personalization_context: context } : {}),
      ...(item.data_policy === 'verified_prices_demo_stock' ? {
        price_status: item.price_status, price_observation: item.price_observation ?? null,
        observed_store_status: item.price_observation?.store_id || item.price_observation?.store_name ? 'recorded' : 'unknown',
        price_interpretation: '출처와 날짜가 있는 관측값이며 현재 매장 가격은 미확인입니다. 일반 가격 안내와 참고 합계는 price_observation을 사용하세요. conditional_maximum_discount는 조건부 최대할인가이므로 조건을 생략하거나 일반 판매가로 안내하지 마세요. price_observation의 점포가 null이면 관측 점포는 미확인입니다. 현재 선택 점포를 관측 점포로 대신 넣거나 추정하지 마세요.',
      } : {}) };
    if (name === 'get_product_reviews') return productReviewAnswer(item, productReviews);
    const official = item.official_detail_observation;
    if (official) {
      const message = '은평점 공개 공유 화면과 연제점 앱에서 관측한 가격은 각각 표시된 점포·날짜에만 해당합니다. 선택 점포의 현재 가격·재고·행사 적용 여부는 미확인입니다.';
      if (name === 'get_product_info') return { response: { item: catalogIdentity(item), official_detail_observation: assistantOfficialObservation(official), ...relatedContext,
        preferred_price_observation: item.data_policy === 'verified_prices_demo_stock' ? item.price_observation
          : official.native_price?.store_id === storeId ? official.native_price : official.price,
        ...(item.data_policy !== 'verified_prices_demo_stock' && record && Number.isSafeInteger(item.demo_price) ? { registered_price: registeredPrice({ ...item, price: item.demo_price }) } : {}),
        facts: record?.facts.map(fact => ({ ...fact, source: record.sourcesById.get(fact.source_id) })) ?? [],
        unknown_fields: [...new Set(['현재 매장 가격', '실제 재고', '현재 행사 적용', '매장 진열 위치',
          ...(record?.unknown_fields ?? ['원재료', '알레르기', '영양성분'])])], message }, panel: await productPanel(item), items: [item] };
      if (name === 'get_promotions' && (official.benefits.length || official.price?.maximum_discount))
        return { response: { product_id: item.id, status: 'historical_observation_only',
        source_url: official.source_url, checked_on: official.checked_on, price: assistantOfficialObservation(official).price, benefits: official.benefits, message } };
      if (name === 'calculate_total' && !item.catalog_id_reused) return failure('price_unverified', '현재 선택 점포의 가격과 할인 적용 여부가 확인되지 않아 합계를 계산할 수 없어요.');
    }
    if (!record && ['get_promotions', 'calculate_total'].includes(name))
      return failure('product_unavailable', '출처와 정확한 상품명·브랜드·규격이 일치하는 상품을 먼저 확인해 주세요.');
    if (record?.official_app_observation && name === 'get_product_info') {
      const row = record.official_app_observation;
      return { response: { item: catalogIdentity(item), facts: record.facts.map(fact => ({ ...fact, source: record.sourcesById.get(fact.source_id) })),
        official_app_observation: structuredClone(row), unknown_fields: [...row.unknown_fields], ...relatedContext,
        message: `${row.checked_on} ${row.store_name} 이마트 공식 앱 조회 당시 값입니다. 현재 점포의 실시간 가격·재고·행사 적용 여부는 미확인이며 재고 숫자 0을 품절로 해석하지 마세요.` },
        panel: await productPanel(item), items: [item] };
    }
    if (record?.official_app_observation && name === 'get_promotions') {
      const row = record.official_app_observation;
      return { response: { product_id: item.id, status: 'historical_observation_only', checked_on: row.checked_on,
        observed_store_id: row.store_id, observed_store_name: row.store_name, regular_price: row.price.regular,
        observed_discounted_price: row.price.discounted, condition: row.price.condition,
        message: '조회 당시 표시 조건입니다. 현재 점포의 행사 적용 여부는 미확인입니다.' } };
    }
    if (record?.official_app_observation && name === 'calculate_total') {
      const row = record.official_app_observation;
      if (storeId !== row.store_id) return failure('price_unverified', '현재 점포의 가격이 확인되지 않아 합계를 계산할 수 없습니다.');
      return { response: { product_id: item.id, quantity: args.quantity, observed_unit_price: row.price.regular,
        observed_total: row.price.regular * args.quantity, checked_on: row.checked_on, observed_store_name: row.store_name,
        discount_status: 'unverified_not_applied', message: '연제점 공식 앱 조회 당시 정상가로 계산한 참고 합계입니다. 현재 가격·할인 적용은 미확인입니다.' } };
    }
    if (name === 'get_product_info') {
      const panel = await productPanel(item);
      if (!record) return { response: { item: catalogIdentity(item), facts: [], ...relatedContext,
        ...(item.data_policy !== 'verified_prices_demo_stock' && item.id.startsWith('ref-') && item.price_capture ? { registered_price: registeredPrice(item) } : {}),
        unknown_fields: ['원재료', '알레르기', '영양성분', '해당 상품의 조리 방법·시간·간편성', '현재 가격', '재고', '행사', '매장 진열 위치'],
        message: '등록 목록의 상품명·브랜드·규격입니다. 출처로 확인한 상세 사실은 없습니다. 용량 미확인은 실제 용량이 아닙니다.' }, panel, items: [item] };
      return { response: { item: catalogIdentity(item), ...(item.data_policy === 'verified_prices_demo_stock' ? { price_status: item.price_status, price_observation: item.price_observation ?? null } : { registered_price: registeredPrice(item) }), ...relatedContext,
        facts: record.facts.map(fact => ({ ...fact, source: record.sourcesById.get(fact.source_id) })),
        unknown_fields: [...(record.unknown_fields || [])], notice }, panel, items: [item] };
    }
    if (name === 'get_promotions') {
      const text = '현재 적용되는 행사 정보를 확인하지 못했어요. 매장 안내에서 행사 기간과 회원·결제 조건을 확인해 주세요.';
      return { response: { product_id: item.id, status: 'unverified', message: text, notice } };
    }
    if (name === 'recommend_products') {
      const companion = companionShoppingRequest(question);
      let mode = recommendationIntent(question) ?? args.kind
        ?? (personalization?.hasRelationship(item.id, 'app_suggested') ? 'app_suggested'
          : personalization?.hasRelationship(item.id, 'bought_together') ? 'bought_together' : 'similar');
      const kind = recommendationKind(item.id);
      const similarType = personalization && mode === 'similar' ? catalogProductKind(item) : null;
      const candidates = (mode !== 'similar' && personalization) || similarType ? [] : [...evidence.keys()].filter(id => id !== item.id && (kind
        ? recommendationKind(id)?.key === kind.key
        : (!refs.get(id).category || refs.get(id).category === item.category)));
      const fallbackItems = [];
      const identities = new Set([normalizeText([item.name, item.brand, item.unit].join('|'))]);
      for (const id of candidates) {
        const candidate = await lookup(id);
        if (!candidate || (!kind && candidate.category !== item.category)) continue;
        const identity = normalizeText([candidate.name, candidate.brand, candidate.unit].join('|'));
        if (identities.has(identity)) continue;
        identities.add(identity); fallbackItems.push(candidate);
        if (fallbackItems.length === (personalization ? 6 : 3)) break;
      }
      if (personalization && mode === 'similar') {
        const type = similarType;
        // Mixed import aisles (상품, 가공식품, 우유/유제품) cannot establish
        // similarity. Match an identifiable product type across all sources.
        if (type) {
          const all = await recommendationCandidates(type.label);
          fallbackItems.splice(0, fallbackItems.length, ...all.filter(candidate => candidate.id !== item.id
            && catalogProductKind(candidate)?.key === type.key));
        } else if (['상품', '가공식품', '신선식품', '우유/유제품', '음료·간식'].includes(item.category)) fallbackItems.length = 0;
      }
      const filterQuery = companion ? companion.targetQuery : recommendationTargetQuery(question) || (relatedQuery ? args.q : '');
      let ranked = personalization && await personalization.recommend({ anchor: item, kind: mode, memo, question, fallbackItems, filterQuery });
      // A generic shopping request can use the app's other registered list,
      // while retaining its actual meaning and the complete requested filter.
      if (companion && personalization && !ranked.items.length && !ranked.context?.already_in_memo?.length
        && personalization.hasRelationship(item.id, 'app_suggested')) {
        mode = 'app_suggested';
        ranked = await personalization.recommend({ anchor: item, kind: mode, memo, question, fallbackItems: [], filterQuery });
      }
      const items = ranked?.items ?? fallbackItems;
      const paired = !!personalization && mode !== 'similar';
      const relationTitles = { bought_together: '함께 구매한 상품', pairs_with: '함께 쓰기 좋은 상품', app_suggested: '이마트 앱 추천 상품' };
      const title = paired ? relationTitles[mode]
        : kind ? `다른 ${kind.label} 상품` : '같은 카테고리의 대안';
      const basis = paired ? { type: mode, label: title }
        : kind ? { type: 'product_type', label: kind.label } : { type: 'category', label: item.category };
      const memoNote = ranked?.context?.already_in_memo?.length
        ? mode === 'bought_together' ? '함께 구매한 상품 목록의 상품이 이미 쇼핑메모에 담겨 있어요.'
          : mode === 'app_suggested' ? '이마트 앱 추천 목록의 상품이 이미 쇼핑메모에 담겨 있어요.'
          : '이미 쇼핑메모에 담긴 상품을 곁들이면 잘 어울려요.'
        : '';
      const relationMessages = { bought_together: '앱에 표시된 함께 구매한 상품 목록에서 골랐어요.', pairs_with: '',
        app_suggested: '이마트 앱 추천에 표시된 상품을 확인했어요.' };
      const text = items.length ? (paired ? relationMessages[mode]
        : kind ? `비교해 볼 다른 ${kind.label} 상품을 찾았어요.` : '같은 카테고리에서 함께 살펴볼 상품이에요.')
        : memoNote || (paired ? '현재 등록된 목록에서 이 조합의 상품을 찾지 못했어요.' : '현재 등록된 목록에서 비교할 다른 상품을 찾지 못했어요.');
      const relationshipSources = (ranked?.context?.items ?? []).flatMap(row => {
        const source = row.relationship?.source;
        return source?.url ? [{ label: source.section || title, url: source.url, checked_on: source.checked_on || source.recorded_on }] : [];
      });
      const sources = [...new Map([...relationshipSources, ...recommendationSources(items)]
        .map(source => [source.url ?? source.evidence_path, source])).values()];
      const panel = { type: 'panel', kind: 'recommendations', title, text, recommendation_reason: recommendationReason(ranked),
        rows: [], items, sources, notice };
      return { response: { product_id: item.id, items: items.map(catalogIdentity), reason: text, message: text, selection_basis: basis, product_evidence: productEvidence(items),
        personalization: ranked?.applied ? 'applied' : 'not_applied',
        ...(ranked?.context ? { recommendation_context: ranked.context } : {}), notice }, panel, items };
    }
    const quantity = args.quantity;
    const unitPrice = item.demo_price ?? item.price;
    const total = unitPrice * quantity;
    if (!Number.isSafeInteger(total)) return failure('invalid_price', '가격 합계를 계산할 수 없습니다.');
    const text = `${quantity}개 합계는 ${money(total)}이에요. 할인 조건은 별도로 확인해 주세요.`;
    return { response: { product_id: item.id, quantity, demo_unit_price: unitPrice, demo_total: total,
      is_demo: true, discount_status: 'unverified_not_applied', message: text, notice } };
  }
  return { lookup, lookupCandidate, search, catalogSearch, scopedSearch, matchesScope, productPanel, call };
}

// Model search results carry identity only, never synthetic commerce numbers.
export function catalogIdentity(item) {
  const name = String(item.name ?? '').normalize('NFKC');
  const possiblyTruncated = /(?:\.{3}|…)\s*$/u.test(name)
    || [['(', ')'], ['[', ']']].some(([open, close]) => name.split(open).length > name.split(close).length);
  return { ...Object.fromEntries(['id', 'name', 'brand', 'unit', 'category'].map(key => [key, item[key]])),
    ...(possiblyTruncated ? { name_status: 'possibly_truncated',
      name_interpretation: '출처에 기록된 원문 이름입니다. 생략 표시나 닫히지 않은 괄호가 있어 전체 이름은 미확인입니다. 누락된 맛·재료·상품명을 추측해서 완성하지 마세요.' } : {}),
    ...(item.barcode ? { barcode: item.barcode } : {}),
    ...(item.identifier_match ? { identifier_match: item.identifier_match } : {}),
    ...(item.barcode || item.official_detail_observation ? { price_status: item.price_status, stock_status: item.stock_status } : {}) };
}
