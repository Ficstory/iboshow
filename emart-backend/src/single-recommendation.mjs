const pairingSource = 'https://www.dececco.com/kr_kr/product/linguine-n-7/';
const pairings = new Map([
  ['app-sku-2087686028540', { name: '나폴리탄스파게티소스 260g', unit: '260g', label: '노브랜드 나폴리탄 스파게티 소스', types: ['나폴리탄', '토마토'],
    reason: '납작한 링귀니 면에 토마토소스가 고루 묻어 한입마다 소스 맛을 느낄 수 있어요.', source: 'https://emart.ssg.com/item/itemView.ssg?itemId=1000700536166' }],
  ['app-sku-2087686086762', { name: '아라비아따파스타소스', unit: '390g', label: '노브랜드 아라비아따 파스타 소스', types: ['아라비아따'],
    reason: '납작한 링귀니에 매콤한 아라비아따 소스가 고루 묻어요.', source: 'https://emart.ssg.com/item/itemView.ssg?itemId=1000773584874' }],
]);
const requestedTypes = ['아라비아따', '나폴리탄', '치즈토마토', '바질페스토', '크림', '로제', '미트', '토마토'];
const plural = /여러|다양|목록|리스트|후보|비교|둘|두\s*(?:개|가지|종)|세\s*(?:개|가지|종)|네\s*(?:개|가지|종)|몇|(?:[2-9]|[1-9]\d+)\s*(?:개|가지|종)/u;
const detail = /이유|근거|기준|왜|차이|동률|우열|우선|더\s*(?:좋|낫|나아|나은|어울)|맛|향|맵|매운|순한|달|짠|짜지|담백|진한|꾸덕|성분|원료|함유|알레르|안전|주의|유통|보관|임산|임신|아기|아이|어린이|환자|당뇨|건강|다이어트|저당|저염|무첨가|비건|채식|칼로리|영양|단백질|나트륨|당류|가격|저렴|할인|쿠폰|가성비|조건|목적|용도|용량|규격|중량|인분|대용량|소용량|묶음|크기|사이즈|얼마|\d|메모|담아|추가|삭제|빼줘|그중|이중|그럼|그러면|아까|방금|다른|대신|그거|이거|그것|이것|파티|캠핑|선물|손님/u;
const protectedAnswer = /[?？]|알레르|나트륨|당뇨|임산|임신|주의|위험|함유|원재료|글루텐|유제품|피해야|피하는|피하세요|피해\s*주세요|섭취\s*제한|들어\s*있|드시지\s*마|먹지\s*마|섭취.{0,8}(?:제한|금지)|교차\s*오염|제조\s*시설|(?:할까요|드릴까요|볼까요|원하세요|고르실래요|(?:알려|말씀해|선택해|골라)\s*주세요)[.!。]?\s*$/u;
const actionTypes = new Set(['memo_offer', 'memo_action', 'memo_offer_cleared', 'barcode_request', 'barcode_not_found']);
const purpose = /(?:먹|만들|요리|쓰|사용|쓸).{0,8}(?:려고|려는데|거라|위해)/u;
function ordinaryPairing(question) {
  let remainder = question.replace(/(?:한\s*(?:개|가지|종류|종)|하나|1\s*개)(?:만)?/gu, '');
  for (const type of requestedTypes) remainder = remainder.replaceAll(type, '');
  remainder = remainder.replace(/(?:이거|그거|이것|그것)(?:랑|와|과|하고)|링귀니(?:랑|와|과|하고|에)?|(?:잘\s*)?어울리는|곁들일|곁들이는|함께|같이|파스타|소스|추천(?:해)?(?:줘|주세요|줄래요|줄래)?|좀|부탁(?:해요|드려요)?/gu, '');
  return /^[\s,.!?。！？]*$/u.test(remainder);
}

function officialIdentity(item) {
  const source = item?.official_detail_observation;
  try {
    const url = new URL(source?.source_url);
    return typeof item.id === 'string' && item.id.startsWith('app-sku-') && source.observed_name === item.name
      && url.origin === 'https://eapp.emart.com' && !url.username && !url.password && !url.port
      && url.pathname === '/webapp/product/view' && url.searchParams.getAll('sku_code').length === 1
      && url.searchParams.get('sku_code') === item.id.slice('app-sku-'.length);
  } catch { return false; }
}
function selectedSearch(search, id) {
  return { ...search, displayed_ids: id ? [id] : [], ...(Array.isArray(search.matches)
    ? { matches: search.matches.filter(row => id && (row.id ?? row.product_id) === id) } : {}) };
}
function pairing(item) {
  const fact = pairings.get(item.id);
  return fact?.name === item.name && fact.unit === item.unit && officialIdentity(item) ? fact : null;
}
const matchesType = (item, requested) => !requested || pairing(item)?.types.includes(requested) || item.name.replace(/\s+/gu, '').includes(requested);

/** Ordinary singular pairing only; no taste, ingredient, preference or superiority claims. */
export function normalizeSingleRecommendation(answer, question, events) {
  const unchanged = { answer, events };
  if (typeof question !== 'string' || typeof answer !== 'string' || !Array.isArray(events)) return unchanged;
  const request = question.normalize('NFKC')
    .replace(/링귀니로\s*파스타\s*(?:하려는데|할\s*건데)/gu, '링귀니')
    .replace(/어떤\s*소스가\s*어울릴까(?:요)?/gu, '소스 추천해줘');
  const query = request.replace(/(?:한\s*개|하나|1\s*개)(?:만)?/gu, '')
    .replace(/(?:이거|그거|이것|그것)(?:랑|와|과|하고)\s*(?:잘\s*)?어울리는/gu, '');
  if (!/링귀니/u.test(query) || !/소스/u.test(query) || !/추천/u.test(query) || plural.test(question)
    || !ordinaryPairing(request) || detail.test(query) || purpose.test(query) || protectedAnswer.test(answer) || events.some(event => actionTypes.has(event.type))) return unchanged;
  const panelIndex = events.findLastIndex(event => event.type === 'panel');
  const panel = events[panelIndex];
  if (!['recommendations', 'recommendation'].includes(panel?.kind) || !Array.isArray(panel.items)) return unchanged;
  const requested = requestedTypes.find(type => question.replace(/\s+/gu, '').includes(type));
  const item = panel.items.find(candidate => officialIdentity(candidate) && matchesType(candidate, requested)
    && /(?:스파게티|파스타)소스/u.test(candidate.name.replace(/\s+/gu, '')));
  if (!item) {
    if (!requested || panel.items.some(candidate => matchesType(candidate, requested))) return unchanged;
    const message = `요청하신 ${requested} 소스로 확인되는 상품이 없어요.`;
    return { answer: message, events: events.map((event, index) => {
      if (index === panelIndex) return { ...event, items: [], ...(Object.hasOwn(event, 'products') ? { products: [] } : {}),
        text: message, recommendation_reason: null, ...(event.search ? { search: selectedSearch(event.search, null) } : {}) };
      if (event.type === 'products') return { ...event, items: [], ...(event.search ? { search: selectedSearch(event.search, null) } : {}) };
      if (event.type === 'memo_candidates') return { ...event, product_ids: [] };
      return event;
    }) };
  }
  const fact = pairing(item);
  const label = fact?.label ?? item.name.trim().replace(/\s*\(?\s*\d+(?:[.,]\d+)*\s*(?:kg|g|ml|l)\s*\)?$/iu, '').trim();
  const use = /스파게티/u.test(item.name) ? '스파게티용' : '파스타용';
  const text = fact?.reason ?? `${use} 소스를 링귀니 면에 고루 버무려 먹을 수 있어요.`;
  const reason = { product_id: item.id, text, basis: 'verified_sauce_and_pasta_pairing',
    sources: [item.official_detail_observation.source_url, fact?.source, pairingSource].filter(Boolean) };
  const ids = new Set(panel.items.map(row => row.id));
  const narrowed = events.map((event, index) => {
    if (index === panelIndex) return { ...event, items: [item], ...(Object.hasOwn(event, 'products') ? { products: [item] } : {}),
      text, recommendation_reason: reason, ...(event.search ? { search: selectedSearch(event.search, item.id) } : {}) };
    if (event.type === 'products' && event.items?.some(row => ids.has(row.id))) return { ...event, items: [item],
      ...(event.search ? { search: selectedSearch(event.search, item.id) } : {}) };
    if (event.type === 'memo_candidates') return { ...event, product_ids: [item.id] };
    return event;
  });
  return { answer: `${label} 추천해요. ${text}`, events: narrowed };
}
