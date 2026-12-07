import { readFileSync } from 'node:fs';
import { ApiError } from './catalog.mjs';
import { productUse } from './product-context.mjs';

const money = value => Number.isSafeInteger(value) && value >= 0;
const text = value => typeof value === 'string' && value.trim().length > 0;
const sum = (items, key) => items.reduce((n, item) => n + item[key], 0);
const check = (valid, message) => { if (!valid) throw new TypeError(`Invalid demo receipts: ${message}`); };
const normalize = value => value.normalize('NFC').replace(/\s+/gu, '').toLowerCase();
const matches = (line, query) => {
  const term = normalize(query);
  if (!term) return true;
  if (term === '반찬') return productUse({ name: line.product_name, category: line.category })?.key === 'main_side';
  // A shared legacy aisle is not a product kind. Include the named potato-chip
  // families without pulling unrelated drinks/snacks into this query.
  if (['감자칩', 'potatochip', 'potatochips'].includes(term))
    return /감자칩|포카칩|포테토칩|potatochips?/.test(normalize(line.product_name));
  const value = normalize([line.product_name, line.brand, line.category, line.unit].join(' '));
  return query.trim().split(/\s+/u).every(token => value.includes(normalize(token)));
};

export const PURCHASE_HISTORY_TOOL = {
  name: 'get_purchase_history',
  description: '현재 세션에서 선택한 고객의 저장된 구매내역을 상품명·키워드 또는 분류로 조회한다. 이전에 산 상품, 최근 구매, 반복 구매 질문에 사용한다. 고객 변경이나 현재 상품 검색이 아니다.',
  parameters: { type: 'OBJECT', properties: {
    q: { type: 'STRING', description: '상품명·브랜드·키워드(예: 감자칩), 최대100자. 생략하면 최근 구매 상품.' },
    category: { type: 'STRING', description: '구매내역의 분류 또는 상품 종류(예: 간식·감자칩), 최대100자.' },
  } },
};
export const PURCHASE_HISTORY_INSTRUCTION = `사용자가 '내가 전에 산', '지난번 구매', '자주 산' 등 구매 이력 자체를 물으면 get_purchase_history로 조회한다. 현재 상품 설명·추천과 구매 이력을 함께 묻는 경우는 먼저 get_product_info의 personalization_context에 포함된 구매 근거를 활용한다. 그 근거만으로 답할 수 있으면 중복 검색하지 않는다. 고객은 앱이 연결 시작 때 선택한 값으로 고정되며 사용자나 도구 인자로 다른 고객을 선택할 수 없다. 고객 미선택이면 앱에서 고객을 선택하도록 안내한다. 구매 검색이 비었으면 해당 검색어와 일치한 내역이 없다는 뜻이지 구매 이력 전체가 없다는 뜻이 아니다. personalization_context에 이미 확인된 이전 구매가 있으면 '내역을 찾지 못했다'고 모순되게 말하지 않는다. 누락된 이력이나 상품을 추측하지 않는다.
결과는 가상 고객의 저장된 구매 시나리오다. 상품명·규격·날짜·수량·가격은 반환된 구매 당시 스냅샷만 사용한다. 과거 구매단가·할인 후 지불액을 현재 가격·현재 행사로 말하지 않는다. 여러 상품이 맞으면 최근 구매 후보를 짧게 제시하고 어느 상품인지 확인한다. 반복구매 횟수는 관측 범위의 집계일 뿐 취향·최애나 건강·가구 특성의 확정 근거가 아니다. truncated 결과를 전체 구매 이력으로 일반화하지 않는다. 구매 조회만을 위해 현재 상품을 선택하거나 상품 패널 도구를 호출하지 않는다.`;

// Purchase-time snapshots are intentionally independent from today's catalog price.
// This store contains synthetic fixtures only; the shared demo token is not a
// customer identity or an authorization mechanism for real purchase records.
export function createPurchaseHistory(input) {
  const data = structuredClone(input ?? JSON.parse(readFileSync(new URL('../data/runtime/customer-receipts.json', import.meta.url), 'utf8')));
  check(data.schema_version === 1 && data.is_demo === true && text(data.notice), 'metadata');
  check(Array.isArray(data.customers) && data.customers.length > 0 && Array.isArray(data.receipts), 'collections');
  const customers = new Map();
  for (const c of data.customers) {
    check(/^customer-demo-\d{3}$/.test(c.id) && text(c.display_name) && text(c.description) && !customers.has(c.id), 'customer');
    customers.set(c.id, c);
  }
  check(customers.has(data.default_customer_id), 'default customer');
  const receipts = new Map();
  for (const r of data.receipts) {
    check(/^receipt-demo-[A-Za-z0-9-]+$/.test(r.id) && !receipts.has(r.id) && customers.has(r.customer_id), 'receipt identity');
    check(r.is_demo === true && r.source === 'synthetic_catalog' && r.status === 'completed' && r.currency === 'KRW', 'receipt source');
    check(typeof r.purchased_at === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+09:00$/.test(r.purchased_at)
      && Number.isFinite(Date.parse(r.purchased_at)) && /^store-00[1-3]$/.test(r.store_id) && text(r.store_name), 'receipt date/store');
    check(Array.isArray(r.items) && r.items.length > 0 && r.items.length <= 100, 'receipt items');
    const ids = new Set();
    for (const [index, item] of r.items.entries()) {
      check(item.line_number === index + 1 && /^[A-Za-z0-9_-]{1,80}$/.test(item.product_id) && !ids.has(item.product_id), 'line identity');
      ids.add(item.product_id);
      check(text(item.product_name) && text(item.category) && typeof item.brand === 'string' && typeof item.unit === 'string', 'line snapshot');
      check(Number.isSafeInteger(item.quantity) && item.quantity > 0 && item.quantity <= 99, 'quantity');
      check(['unit_price', 'gross_amount', 'discount_amount', 'net_amount'].every(key => money(item[key]))
        && item.gross_amount === item.quantity * item.unit_price && item.discount_amount <= item.gross_amount
        && item.net_amount === item.gross_amount - item.discount_amount, 'line amounts');
    }
    check(['subtotal_amount', 'discount_amount', 'total_amount', 'quantity_total', 'item_count'].every(key => money(r[key]))
      && r.subtotal_amount === sum(r.items, 'gross_amount') && r.discount_amount === sum(r.items, 'discount_amount')
      && r.total_amount === sum(r.items, 'net_amount') && r.total_amount === r.subtotal_amount - r.discount_amount
      && r.item_count === r.items.length && r.quantity_total === sum(r.items, 'quantity'), 'receipt totals');
    receipts.set(r.id, r);
  }
  const meta = { data_source: 'synthetic_receipts', is_demo: true, dataset_version: data.dataset_version, notice: data.notice };
  const customer = id => {
    if (!customers.has(id)) throw new ApiError(404, 'CUSTOMER_NOT_FOUND', '시연 고객을 찾을 수 없습니다.');
    return customers.get(id);
  };
  const history = id => {
    customer(id);
    return [...receipts.values()].filter(r => r.customer_id === id)
      .sort((a, b) => b.purchased_at.localeCompare(a.purchased_at) || a.id.localeCompare(b.id));
  };
  return {
    resolveCustomerId(id) {
      if (id === null || id === undefined) return null;
      if (typeof id !== 'string' || !/^customer-demo-\d{3}$/.test(id))
        throw new ApiError(400, 'INVALID_PARAMETER', '시연 고객 선택을 확인해 주세요.');
      customer(id);
      return id;
    },
    search(customerId, args = {}) {
      if (!args || typeof args !== 'object' || Array.isArray(args)
        || Object.keys(args).some(key => !['q', 'category'].includes(key))
        || ['q', 'category'].some(key => args[key] !== undefined && (typeof args[key] !== 'string' || args[key].length > 100)))
        throw new ApiError(400, 'INVALID_PARAMETER', '구매내역 검색 조건을 확인해 주세요.');
      // Deliberately never use the fixture's default customer for old clients.
      if (customerId === null || customerId === undefined) return { ...meta, status: 'customer_not_selected', items: [],
        message: '구매내역을 보려면 앱에서 고객을 선택한 뒤 대화를 다시 시작해 주세요.' };
      const all = history(customerId), products = new Map();
      for (const receipt of all) for (const line of receipt.items) {
        if (!matches(line, args.q || '') || !matches(line, args.category || '')) continue;
        const product = products.get(line.product_id) ?? { product_id: line.product_id, product_name: line.product_name,
          brand: line.brand, category: line.category, unit: line.unit, purchase_count: 0, quantity_total: 0, total_spent: 0,
          last_purchased_at: receipt.purchased_at, purchases: [] };
        product.purchase_count++; product.quantity_total += line.quantity; product.total_spent += line.net_amount;
        if (product.purchases.length < 3) product.purchases.push({ purchased_at: receipt.purchased_at,
          product_name: line.product_name, unit: line.unit, quantity: line.quantity, unit_price: line.unit_price,
          discount_amount: line.discount_amount, net_amount: line.net_amount, currency: receipt.currency });
        products.set(line.product_id, product);
      }
      const items = [...products.values()].sort((a, b) => b.last_purchased_at.localeCompare(a.last_purchased_at) || a.product_id.localeCompare(b.product_id));
      return structuredClone({ ...meta, status: items.length ? 'matched' : 'no_match',
        query: { q: args.q || '', category: args.category || '' },
        scope: { receipt_count: all.length, first_purchased_at: all.at(-1)?.purchased_at ?? null, last_purchased_at: all[0]?.purchased_at ?? null },
        total_products: items.length, ambiguous: items.length > 1, truncated: items.length > 5,
        items: items.slice(0, 5).map(item => ({ ...item, purchases_truncated: item.purchase_count > item.purchases.length })),
        price_context: '구매 당시 합성 단가·할인·지불액이며 현재 가격·행사와 다릅니다.',
        interpretation: '이 저장 범위의 구매 횟수·수량 집계이며 취향이나 최애를 확정하지 않습니다.',
      });
    },
    customers() { return structuredClone({ ...meta, default_customer_id: data.default_customer_id, items: [...customers.values()] }); },
    list(customerId, { limit = 20, offset = 0 } = {}) {
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100 || !Number.isSafeInteger(offset) || offset < 0 || offset > 100000)
        throw new ApiError(400, 'INVALID_PARAMETER', '영수증 조회 범위를 확인해 주세요.');
      const items = history(customerId);
      return structuredClone({ ...meta, customer: customer(customerId), items: items.slice(offset, offset + limit), total: items.length,
        limit, offset, next_offset: offset + limit < items.length ? offset + limit : null });
    },
    receipt(customerId, receiptId) {
      customer(customerId);
      const item = receipts.get(receiptId);
      if (!item || item.customer_id !== customerId) throw new ApiError(404, 'RECEIPT_NOT_FOUND', '해당 고객의 영수증을 찾을 수 없습니다.');
      return structuredClone({ ...meta, customer: customer(customerId), item });
    },
    summary(customerId) {
      const items = history(customerId), products = new Map(), categories = new Map(), brands = new Map();
      for (const receipt of items) {
        for (const line of receipt.items) {
          const p = products.get(line.product_id) ?? { product_id: line.product_id, product_name: line.product_name,
            brand: line.brand, category: line.category, unit: line.unit, purchase_count: 0, quantity_total: 0,
            total_spent: 0, last_purchased_at: receipt.purchased_at, last_unit_price: line.unit_price };
          p.purchase_count++; p.quantity_total += line.quantity; p.total_spent += line.net_amount;
          products.set(line.product_id, p);
          for (const [map, key] of [[categories, line.category], [brands, line.brand]]) {
            if (!key) continue;
            const stat = map.get(key) ?? { name: key, receipts: new Set(), quantity_total: 0, total_spent: 0 };
            stat.receipts.add(receipt.id); stat.quantity_total += line.quantity; stat.total_spent += line.net_amount;
            map.set(key, stat);
          }
        }
      }
      const rank = (a, b) => b.purchase_count - a.purchase_count || b.quantity_total - a.quantity_total || a.name.localeCompare(b.name, 'ko');
      const stats = map => [...map.values()].map(({ receipts, ...s }) => ({ ...s, purchase_count: receipts.size })).sort(rank);
      const productList = [...products.values()].sort((a, b) => b.purchase_count - a.purchase_count || b.quantity_total - a.quantity_total || a.product_id.localeCompare(b.product_id));
      return structuredClone({ ...meta, customer: customer(customerId), receipt_count: items.length, quantity_total: sum(items, 'quantity_total'),
        total_spent: sum(items, 'total_amount'), total_discount: sum(items, 'discount_amount'),
        first_purchased_at: items.at(-1)?.purchased_at ?? null, last_purchased_at: items[0]?.purchased_at ?? null,
        products: productList, repeat_products: productList.filter(p => p.purchase_count > 1), categories: stats(categories), brands: stats(brands),
        interpretation: '구매 빈도·수량·최근 구매·지출의 집계입니다. 선호·가구 특성·건강 상태를 확정하지 않으며 현재 장보기 조건을 우선해야 합니다.' });
    },
  };
}
