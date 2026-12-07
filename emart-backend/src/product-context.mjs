import { catalogProductKind } from './product-kind.mjs';
// Name-derived food uses are suggestions, never ingredient/recipe/health facts.
// Rules operate on any catalog identity; no scenario IDs or scripted answers.
const types = [
  ['dip', /살사.*소스|살사소스/u, '딥 소스'],
  ['pasta_sauce', /(?:파스타|스파게티|토마토|로제).*소스/u, '파스타 소스'],
  ['steak_sauce', /스테이크.*소스/u, '스테이크 소스'],
  ['dressing', /드레싱/u, '드레싱'],
  ['stew', /찌개|전골|밀푀유나베/u, '찌개·전골'],
  ['fried_rice', /볶음밥/u, '볶음밥'],
  ['main_side', /돈[까가]스|떡갈비|함박|미트볼|치킨너겟/u, '간편식 반찬'],
  ['bread', /식빵|베이글|바게트|크루아상|모닝빵/u, '빵'],
  ['cereal', /시리얼|그래놀라|콘푸로스트|콘플레이크/u, '시리얼'],
  ['yogurt', /요거트|요구르트|요플레/u, '요거트'],
  ['chips', /감자칩|고구마칩|또띠아칩|나쵸|나초/u, '칩 간식'],
  ['pasta', /링귀니|스파게티|펜네|푸실리|페투치네/u, '파스타 면'],
  ['tofu', /두부/u, '두부'],
  ['shrimp', /새우(?:살|\s|\d|$)/u, '새우'],
  ['mushroom', /양송이|버섯/u, '버섯'],
  ['pepper', /파프리카/u, '파프리카'],
  ['salad', /샐러드|양상추/u, '샐러드 채소'],
  ['milk', /우유/u, '우유'],
  ['fruit', /바나나|블루베리|딸기/u, '과일'],
  ['egg', /계란|달걀/u, '달걀'],
  ['steak', /스테이크|안심|등심/u, '스테이크용 고기'],
];
export function productUse(item) {
  if (!item || /주방|생활|가전|세제|위생|반려/u.test(item.category ?? '')
    || /세제|샴푸|바디워시|치약|방향제|향료|맛\s*(?:우유|과자)|우유맛|딸기맛|새우깡/u.test(item.name ?? '')) return null;
  const kind = catalogProductKind(item);
  if (!kind || ['detergent', 'tissue', 'wet_wipes', 'shampoo', 'diffuser'].includes(kind.key)) return null;
  const row = types.find(([key]) => key === kind.key);
  return row ? { key: row[0], label: row[2] } : kind;
}
const pairs = [
  ['jam', 'bread', '빵에 잼을 곁들이는 조합을 제안할 수 있어요.'],
  ['pasta_sauce', 'pasta', '파스타 면에 소스를 곁들이는 조합으로 제안할 수 있어요.'],
  ['pasta_sauce', 'shrimp', '새우를 곁들인 파스타 조합을 생각해 볼 수 있어요.'],
  ['pasta_sauce', 'mushroom', '버섯을 더하는 파스타 조합을 생각해 볼 수 있어요.'],
  ['pasta', 'shrimp', '새우를 곁들인 파스타 조합을 생각해 볼 수 있어요.'],
  ['stew', 'tofu', '찌개·전골에 두부를 더해 먹는 조합 제안이에요.'],
  ['stew', 'mushroom', '찌개·전골에 버섯을 더해 먹는 조합 제안이에요.'],
  ['main_side', 'pepper', '파프리카를 곁들이는 한 끼 구성을 제안할 수 있어요.'],
  ['main_side', 'salad', '샐러드를 곁들이는 한 끼 구성을 제안할 수 있어요.'],
  ['milk', 'cereal', '우유에 시리얼을 곁들이는 아침 식사 조합을 제안할 수 있어요.'],
  ['yogurt', 'cereal', '요거트에 시리얼을 곁들이는 조합을 제안할 수 있어요.'],
  ['yogurt', 'fruit', '요거트에 과일을 곁들이는 조합을 제안할 수 있어요.'],
  ['bread', 'egg', '빵과 달걀로 아침 식사 구성을 생각해 볼 수 있어요.'],
  ['chips', 'dip', '칩을 살사소스에 찍어 먹는 조합을 제안할 수 있어요.'],
  ['steak', 'steak_sauce', '고기에 스테이크 소스를 곁들이는 조합을 제안할 수 있어요.'],
  ['salad', 'dressing', '샐러드에 드레싱을 곁들이는 조합을 제안할 수 있어요.'],
];
export function suggestedRelationship(from, to) {
  if (from?.id === to?.id) return null;
  const a = productUse(from), b = productUse(to);
  if (!a || !b) return null;
  const pair = pairs.find(([x, y]) => (a.key === x && b.key === y) || (a.key === y && b.key === x));
  const kind = a.key === b.key ? 'similar' : pair ? 'pairs_with' : null;
  if (!kind) return null;
  return { product_id: to.id, kind,
    reason: kind === 'similar' ? `${a.label} 용도로 함께 비교할 수 있어요.` : pair[2],
    source: { kind: 'culinary_suggestion', basis: 'catalog_name_food_use_v1', inferred: true } };
}
export function contextSearchTerms(item, kind) {
  const use = productUse(item);
  if (!use) return [];
  if (kind === 'similar') return [catalogProductKind(item)?.label ?? use.label];
  if (kind !== 'pairs_with') return [];
  const keys = pairs.filter(([a, b]) => a === use.key || b === use.key).map(([a, b]) => a === use.key ? b : a);
  const queries = { pasta: '링귀니', pasta_sauce: '파스타소스', shrimp: '새우살', mushroom: '양송이', stew: '찌개', tofu: '두부',
    main_side: '돈까스', pepper: '파프리카', salad: '샐러드', milk: '우유', cereal: '그래놀라', yogurt: '요거트', fruit: '바나나',
    bread: '식빵', jam: '잼', egg: '계란', chips: '감자칩', dip: '살사소스', steak: '스테이크', steak_sauce: '스테이크소스', dressing: '드레싱' };
  return keys.slice(0, 3).map(key => queries[key]).filter(Boolean);
}
