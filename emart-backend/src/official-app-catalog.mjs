import { readFileSync } from 'node:fs';
import { normalizeText, page } from './catalog.mjs';

export const officialAppObservations = JSON.parse(readFileSync(new URL('../data/runtime/official-app-observations.json', import.meta.url), 'utf8')).observations;
const wrapped = Symbol('officialAppCatalog');
const byId = new Map(officialAppObservations.map(row => [row.product_id, row]));
if (byId.size !== officialAppObservations.length || officialAppObservations.some(row =>
  row.product_id !== `emart-barcode-${row.barcode}` || !/^\d{8,14}$/.test(row.barcode)
  || row.store_id !== 'store-001' || row.checked_on !== '2026-11-06'
  || !Number.isSafeInteger(row.price.regular) || row.price.regular <= 0)) throw new Error('Invalid official app observations');

function catalogItem(row, storeId) {
  const observedStore = row.store_id === storeId;
  return {
    id: row.product_id, name: row.name, brand: row.brand, category: row.category, unit: row.unit,
    price: observedStore ? row.price.regular : 0, original: 0,
    image_asset: null, image_url: null, location: '', stock: [0, 0, 0], flyer: false, is_demo: true,
    barcode: row.barcode, barcode_observation: structuredClone(row),
    price_status: observedStore ? 'historical_store_observation' : 'unverified',
    stock_status: 'unverified', promotion_status: 'unverified',
  };
}

// This is an explicit, dated user-observed source, independent of database
// availability. Unknown stock retains legacy numeric compatibility but is never
// interpreted as sold out by the assistant or available_only filtering.
export function withOfficialAppCatalog(base) {
  if (base[wrapped] || base.data_policy === 'verified_prices_demo_stock') return base;
  return {
    ...base, [wrapped]: true,
    async products(options) {
      if (options.id && byId.has(options.id)) {
        const items = options.available_only || options.flyer_only ? [] : [catalogItem(byId.get(options.id), options.store_id)];
        return page(items.slice(options.offset, options.offset + options.limit), items.length, options, base.source);
      }
      if (options.id) return base.products(options);
      const q = normalizeText(options.q);
      const numeric = /^\d{8,14}$/.test(q);
      const extra = options.available_only || options.flyer_only ? [] : officialAppObservations.filter(row => numeric
        ? row.barcode === q
        : options.q.trim().split(/\s+/u).filter(Boolean).map(normalizeText).every(token =>
          normalizeText([row.name, row.brand, row.unit, row.category, ...row.aliases].join(' ')).includes(token)));
      // Numeric identity is an exact barcode match, never a partial name match.
      if (numeric && extra.length) return page(extra.map(row => catalogItem(row, options.store_id)).slice(options.offset, options.offset + options.limit), extra.length, options, base.source);
      if (numeric) return base.products(options);
      const result = await base.products({ ...options, offset: 0, limit: 100000 });
      const items = [...result.items.filter(item => !byId.has(item.id)), ...extra.map(row => catalogItem(row, options.store_id))];
      if (options.sort === 'price_asc') items.sort((a, b) => a.price - b.price || a.id.localeCompare(b.id));
      if (options.sort === 'price_desc') items.sort((a, b) => b.price - a.price || a.id.localeCompare(b.id));
      return page(items.slice(options.offset, options.offset + options.limit), items.length, options, base.source);
    },
  };
}
