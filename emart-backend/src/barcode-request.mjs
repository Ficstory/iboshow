export const BARCODE_MESSAGE = '정확한 상품을 확인할 수 있도록 상품 포장(묶음 상품은 겉포장)의 바코드를 카메라에 보여 주세요.';
export const BARCODE_NOT_FOUND_MESSAGE = '이 바코드 번호로 등록 상품을 찾지 못했어요. 현재 등록 목록에서 조회되지 않는 상품입니다.';
export const BARCODE_LOOKUP_FAILED_MESSAGE = '상품 정보를 불러오지 못했어요. 잠시 후 같은 번호로 다시 조회할 수 있어요.';
export const barcodeRequestTool = {
  name: 'request_barcode', description: '질문에 필요한 상품·규격을 확인할 수 없을 때 포장 바코드를 요청한다. 카메라에서 포장 이름과 일치하는 상품명을 안내하거나, 추천·비교·검색 목록을 조회하거나, 식별된 상품의 누락 정보를 설명할 때는 사용하지 않는다.',
  parameters: { type: 'OBJECT', properties: { reason: { type: 'STRING', enum: ['not_identified', 'ambiguous'] } }, required: ['reason'] },
};
export function isSingleProductQuestion(question) {
  if (typeof question !== 'string' || !question.trim()) return false;
  if (/추천|비교|대안|말고|대신|여러|목록|종류|뭐\s*있|어떤\s*상품(?:들|이?\s*있)|(?:어떤|무슨)\s*(?:향|맛)(?:이|가|들)?\s*있|찾아\s*줘|검색해|구매내역|샀|구매했/.test(question)) return false;
  return /이거|이것|이\s*(상품|제품)|어떤\s*(상품|제품)(?:이야|인가|인지)|뭐야|뭔|무엇|알려|설명|할인|재고|얼마|가격|규격|용량|무게|향|맛|묶음|(?:몇|\d+)\s*(입|개|매|장|상자|박스|캔|병|봉|팩)|성분|원료|알레르|영양|칼로리|당류|나트륨|어떻게|사용법|보관|먹어|먹을|바코드/.test(question);
}

export function isProductDescriptionQuestion(question) {
  return isSingleProductQuestion(question)
    && !/가격|얼마|비용|할인|행사|혜택|쿠폰|재고|품절|진열|위치|규격|용량|무게|몇|묶음|입수|향|맛|성분|원료|알레르|영양|열량|칼로리|당류|나트륨|함량|포함|들어|기한|후기|리뷰|평점|사용|보관|먹어|먹을|안전|바코드/u.test(question);
}

export function isRetailBarcode(code) {
  if (typeof code !== 'string' || code.trim() !== code || !/^(?:\d{8}|\d{12,14})$/u.test(code) || /^0+$/u.test(code)) return false;
  const sum = Array.from(code).reverse().reduce((total, digit, index) => total + Number(digit) * (index % 2 ? 3 : 1), 0);
  return sum % 10 === 0;
}

// Compare only explicit identity options. An unanswered question such as
// "무슨 향이야?" is not itself a conflicting option or evidence of a flavor.
export function identityOptionMismatch(question, item) {
  const normalize = value => value.normalize('NFC').replace(/\s/gu, '').toLowerCase();
  const identity = normalize([item?.name || '', item?.unit || ''].join(' '));
  const unknown = new Set(['무슨', '어떤', '어느', '이', '그', '이거', '이것', '이건', '그거', '그것', '상품', '제품', '향', '맛']);
  const options = [...question.matchAll(/([\p{L}\d]+)\s*(?:향|맛)/gu)]
    .map(match => normalize(match[1])).filter(value => !unknown.has(value));
  if (options.some(option => !identity.includes(option))) return true;
  const bundles = [...question.matchAll(/\d+\s*\+\s*\d+/gu)].map(match => normalize(match[0]));
  if (bundles.some(bundle => !identity.includes(bundle))) return true;
  const countPattern = /(\d+)\s*(상자|박스|입|캔|병|개|매|장|봉|팩)/gu;
  const dimension = unit => ['매', '장'].includes(unit) ? 'sheets'
    : ['상자', '박스', '입', '캔', '병', '봉', '팩'].includes(unit) ? 'sales_units' : 'unspecified';
  const knownCounts = [...identity.matchAll(countPattern)].map(([, quantity, unit]) => ({
    quantity: Number(quantity), unit, dimension: dimension(unit),
  }));
  return [...question.matchAll(countPattern)].some(match => {
    const [, quantity, unit] = match;
    // Generic "개" does not establish whether the number counts sheets,
    // inner pieces or retail packs. Only an explicit bundle phrase supplies
    // the retail-pack dimension; otherwise require the same source unit.
    const explicitBundle = unit === '개' && /^\s*(?:짜리\s*)?묶음/u.test(question.slice(match.index + match[0].length));
    const requestedDimension = explicitBundle ? 'sales_units' : dimension(unit);
    return !knownCounts.some(known => known.quantity === Number(quantity)
      && (requestedDimension === 'unspecified' ? known.unit === unit : known.dimension === requestedDimension));
  });
}
export function barcodeRequestEvent(question, reason = 'not_identified') {
  return { type: 'barcode_request', reason, question: question || '', message: BARCODE_MESSAGE };
}
