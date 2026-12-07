// Product identity for retrieval, not ingredient, nutrition or preference facts.
// Narrow product names take precedence over ingredients and mixed aisle labels.
const rules = [
  ['detergent', '세제', /세탁세제|주방세제|세제/u],
  ['tissue', '화장지', /화장지|롤티슈/u],
  ['wet_wipes', '물티슈', /물티슈/u],
  ['shampoo', '샴푸', /샴푸/u],
  ['diffuser', '디퓨저', /디퓨저|방향제/u],
  ['chips', '감자칩', /감자칩|포카칩|포테토칩|고구마칩|또띠아칩|나쵸|나초/u],
  ['cookie', '쿠키', /쿠키|크래커|비스킷/u],
  ['chocolate', '초콜릿', /초콜릿|초콜렛|초코/u],
  ['jam', '잼', /잼|쨈|누텔라|스프레드|땅콩버터/u],
  ['dip', '살사소스', /살사.*소스/u],
  ['pasta_sauce', '파스타소스', /(?:파스타|스파게티|토마토|로제).*소스/u],
  ['steak_sauce', '스테이크소스', /스테이크.*소스/u],
  ['dressing', '드레싱', /드레싱/u],
  ['cheese', '치즈', /치즈|모짜렐라/u],
  ['butter', '버터', /버터/u],
  ['ice_cream', '아이스크림', /아이스크림|빙과|아이스바/u],
  ['bread', '빵', /식빵|베이글|바게트|크루아상|모닝빵/u],
  ['cereal', '시리얼', /시리얼|그래놀라|콘푸로스트|콘플레이크/u],
  ['ramen', '라면', /라면|신라면|너구리|짜파게티|진짬뽕|불닭볶음면/u],
  ['stew', '찌개', /찌개|전골|밀푀유나베/u],
  ['fried_rice', '볶음밥', /볶음밥|비빔밥|컵반/u],
  ['main_side', '돈까스', /돈[까가]스|떡갈비|함박|미트볼|치킨너겟/u],
  ['yogurt', '요거트', /요거트|요구르트|요플레|짜요짜요|그릭/u],
  ['coffee', '커피', /커피|카페라떼|카푸치노/u],
  ['soy_milk', '두유', /두유/u],
  ['milk', '우유', /우유|굿밀크|멸균밀크/u],
  ['soybean_paste', '된장', /된장/u],
  ['ssamjang', '쌈장', /쌈장/u],
  ['gochujang', '고추장', /고추장/u],
  ['soy_sauce', '간장', /간장/u],
  ['pasta', '파스타', /링귀니|스파게티|펜네|푸실리|페투치네|파스타/u],
  ['tofu', '두부', /두부/u],
  ['egg', '계란', /계란|달걀|유정란/u],
];
const freshRules = [
  ['shrimp', '새우', /새우/u], ['mushroom', '버섯', /양송이|버섯/u],
  ['pepper', '파프리카', /파프리카/u], ['salad', '샐러드', /샐러드|양상추/u],
  ['fruit', '과일', /바나나|블루베리|딸기|사과|감귤|오렌지|아보카도/u],
];
const processed = /과자|쿠키|초콜릿|초코|캔디|젤리|음료|주스|쥬스|청|시럽|맛|칩|크래커|스낵|케이크|파이|만두|육포|소시지|햄|가슴살볼|가슴살꼬치|가슴살한입큐브|가슴살스테이크|가슴살찹스테이크|훈제|그릴드|데리야끼|제육볶음/u;

export function catalogProductKind(item) {
  const originalName = (item?.name ?? '').normalize('NFC').replace(/\s/gu, '');
  const brand = (item?.brand ?? '').normalize('NFC').replace(/\s/gu, '');
  const remainder = brand && originalName.startsWith(brand) ? originalName.slice(brand.length) : originalName;
  // A manufacturer called 서울우유 also makes cheese/yogurt. Its name is not
  // the product type. Preserve names consisting only of that brand + pack size.
  const unit = (item?.unit ?? '').normalize('NFC').replace(/\s/gu, '');
  const name = remainder && remainder !== unit && !/^(?:\d|[.,x*×()/]|kg|mg|ml|g|l|입|개|팩|봉)+$/iu.test(remainder) ? remainder : originalName;
  const category = item?.category ?? '';
  if (!name) return null;
  if (/^(?:정육(?:[\/·]계란(?:류)?)?|축산(?:물)?|육류)$/u.test(category)
    && !/계란|달걀|란\d|국밥|곰탕|찌개|만두|돈[까가]스/u.test(name) && !processed.test(name)) {
    if (/한우|소고기|쇠고기|우삼겹|차돌|립아이|척아이롤/u.test(name)) return { key: 'beef', label: '소고기' };
    if (/돼지|한돈|청정돈|돈(?:목|앞|뒷)|삼겹살|항정/u.test(name)) return { key: 'pork', label: '돼지고기' };
    if (/닭|영계/u.test(name)) return { key: 'chicken', label: '닭고기' };
    if (/안심|등심|스테이크/u.test(name)) return { key: 'steak', label: '스테이크' };
  }
  const row = rules.find(([, , pattern]) => pattern.test(name));
  if (row) return { key: row[0], label: row[1] };
  if (/주방|생활|가전|세제|위생|반려/u.test(category)) return null;
  if (/주류|와인/u.test(category) && !/수산|명란|식초|소스|잔|오프너/u.test(name)
    && /와인|카베르네|샤르도네|메를로|소비뇽|피노누아|쉬라즈/u.test(name)) return { key: 'wine', label: '와인' };
  if (!processed.test(name)) {
    const fresh = freshRules.find(([, , pattern]) => pattern.test(name));
    if (fresh) return { key: fresh[0], label: fresh[1] };
  }
  return null;
}

// These generic requests must match the product type rather than a brand,
// ingredient or an aisle such as 우유/유제품. Named requests still match names.
const queryKinds = new Map([
  ['우유', ['milk']], ['와인', ['wine']], ['된장', ['soybean_paste']], ['쌈장', ['ssamjang']],
  ['고추장', ['gochujang']], ['간장', ['soy_sauce']], ['세제', ['detergent']],
  ['화장지', ['tissue']], ['물티슈', ['wet_wipes']], ['샴푸', ['shampoo']],
  ['딸기잼', ['jam']], ['잼', ['jam']], ['파스타소스', ['pasta_sauce']],
]);
export function matchesProductTypeQuery(item, term) {
  const keys = queryKinds.get(term);
  return !keys || keys.includes(catalogProductKind(item)?.key);
}
export const hasProductTypeQuery = query => query.normalize('NFC').toLowerCase().trim().split(/\s+/u).some(term => queryKinds.has(term));
