import { readFileSync } from 'node:fs';
import { ApiError, catalogQueryPredicate, normalizeText, page } from './catalog.mjs';

const dataset = JSON.parse(readFileSync(new URL('../data/runtime/runtime-catalog.json', import.meta.url), 'utf8'));
const policy = 'verified_prices_demo_stock';
if (dataset.data_policy !== policy || dataset.is_demo !== true || !Array.isArray(dataset.items)
  || new Set(dataset.items.map(item => item.id)).size !== dataset.items.length
  || dataset.items.some(item => item.data_policy !== policy || item.is_demo !== true || (!item.identity_sources?.length && item.identity_status !== 'curated_demo')
    || item.price !== null || item.original !== null || item.stock?.length !== 3 || item.stock.some(value => !Number.isSafeInteger(value) || value < 0)))
  throw new Error('Invalid source-backed catalog');

export const sourceBackedItems = dataset.items;
function preferredObservation(item, storeId) {
  const observations = item.price_observations ?? [];
  // A conditional maximum discount is not a generally payable unit price.
  // Prefer the requested store, then preserve an explicitly dated observation.
  const usable = observations.filter(row => Number.isSafeInteger(row.amount) && row.amount > 0
    && /^\d{4}-\d{2}-\d{2}$/u.test(row.checked_on ?? '') && !row.conditional
    && (row.source_url || row.evidence_file || row.evidence_path));
  usable.sort((a, b) => Number(b.store_id === storeId) - Number(a.store_id === storeId)
    || b.checked_on.localeCompare(a.checked_on));
  return usable[0];
}
export function observedProduct(item, storeId) {
  const observed = preferredObservation(item, storeId);
  return { ...structuredClone(item), price: observed?.amount ?? null, original: null, location: '',
    price_status: observed ? 'historical_observation' : 'unverified', stock_status: item.stock_status ?? 'synthetic_demo', promotion_status: 'unverified',
    price_observation: observed ? { ...observed, scope: 'historical_observation' } : null };
}

export function createSourceBackedAdapter() {
  const items = sourceBackedItems;
  return {
    source: 'source_backed_catalog', data_policy: policy,
    async stores() { return structuredClone(dataset.stores); },
    async products(options) {
      if (!dataset.stores.some(store => store.id === options.store_id)) throw new ApiError(400, 'INVALID_STORE', '지원하지 않는 점포입니다.');
      const numeric = /^\d{8,14}$/u.test(normalizeText(options.q ?? ''));
      const code = normalizeText(options.q ?? '');
      const matches = catalogQueryPredicate(options.q ?? '');
      const stockIndex = dataset.stores.findIndex(store => store.id === options.store_id);
      // User explicitly retained the simulated stock. Its origin remains visible.
      let selected = items.filter(item => (!options.available_only || item.stock[stockIndex] > 0)
        && (!options.flyer_only || item.flyer) && (options.id ? item.id === options.id
          : numeric ? item.barcode === code || item.official_detail_observation?.sku_code === code : matches(item)));
      if (numeric && !options.id && selected.some(item => item.barcode === code)) selected = selected.filter(item => item.barcode === code);
      if (['price_asc', 'price_desc'].includes(options.sort)) {
        const direction = options.sort === 'price_asc' ? 1 : -1;
        const prices = new Map(selected.map(item => [item.id, preferredObservation(item, options.store_id)?.amount ?? null]));
        selected.sort((a, b) => Number(prices.get(a.id) === null) - Number(prices.get(b.id) === null)
          || direction * ((prices.get(a.id) ?? 0) - (prices.get(b.id) ?? 0)) || a.id.localeCompare(b.id));
      }
      // Pagination must precede copying the potentially large official-detail
      // payload. Loading 16 index pages must copy 1525 items, not 16 × 1525.
      const visible = selected.slice(options.offset, options.offset + options.limit).map(item => {
        const current = observedProduct(item, options.store_id);
        if (numeric && !options.id && item.official_detail_observation?.sku_code === code) {
          const verified = item.official_detail_observation.package_barcode?.code === code;
          current.identifier_match = { kind: verified ? 'verified_package_barcode' : 'official_app_sku', value: code, physical_barcode_verified: verified };
        }
        return current;
      });
      return { ...page(visible, selected.length, options, this.source),
        is_demo: true, data_policy: policy, current_stock_status: 'synthetic_demo', current_promotions_status: 'unverified',
        price_sort_scope: 'dated_observations_may_differ_by_store',
        stock_interpretation: '합성 재고로 필터링한 시연 결과이며 실제 매장 재고가 아닙니다.' };
    },
  };
}
