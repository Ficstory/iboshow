import { readFileSync } from 'node:fs';
import { page, ApiError } from './catalog.mjs';
import { relatedCatalogHas, relatedCatalogItems } from './related-catalog.mjs';
import { observedProduct } from './source-backed-catalog.mjs';

const references = new Map(JSON.parse(readFileSync(new URL('../data/runtime/product-references.json', import.meta.url), 'utf8'))
  .products.map(item => [item.product_id, item]));
const capturedPrices = new Map(JSON.parse(readFileSync(new URL('../data/runtime/catalog.json', import.meta.url), 'utf8'))
  .products.filter(item => item.price_capture?.kind === 'recorded_emart_app').map(item => [item.id, item]));
const wrapped = Symbol('customerCatalog');

// Keep the historical seed and provenance intact. Only source-backed legacy
// identities may reach customers; newer database and public snapshot IDs survive.
export function customerProduct(item, storeId) {
  // No verified store-location source or capability contract exists yet.
  // Suppress old seed/database values for every source, including cached imports.
  if (!/^demo-/.test(item.id)) return { ...item, location: '' };
  const ref = references.get(item.id);
  if (!ref || ![ref.canonical_name, `[시연] ${ref.canonical_name}`].includes(item.name)
      || item.brand !== ref.brand || item.unit !== ref.unit) return null;
  const captured = capturedPrices.get(item.id);
  const price = item.is_demo === true && captured?.name === ref.canonical_name
    && captured.brand === item.brand && captured.unit === item.unit
    && ['price', 'original'].every(key => Number.isSafeInteger(item[key]) && item[key] >= 0)
    ? captured.stores.find(store => store.store_id === storeId) : null;
  return { ...item, name: ref.canonical_name, location: '',
    ...(price ? { price: price.price, original: price.original, price_capture: { ...captured.price_capture } } : {}) };
}

export function withCustomerCatalog(base) {
  if (base[wrapped]) return base;
  if (base.data_policy === 'verified_prices_demo_stock') return { ...base, [wrapped]: true,
    async products(options) {
      const result = await base.products(options);
      return { ...result, items: result.items.map(item => observedProduct(item, options.store_id)) };
    },
  };
  return {
    [wrapped]: true, source: base.source, stores: () => base.stores(),
    async products(options) {
      if (options.id) {
        if (relatedCatalogHas(options.id)) {
          const items = relatedCatalogItems(options);
          return page(items.slice(options.offset, options.offset + options.limit), items.length, options, base.source);
        }
        const result = await base.products(options);
        const items = result.items.map(item => customerProduct(item, options.store_id)).filter(Boolean);
        return page(items, items.length, options, base.source);
      }
      // Filter before pagination so excluded fixtures cannot create empty pages
      // or inconsistent totals. Preserve the adapter's selected-store ordering.
      const items = [];
      let offset = 0, total;
      do {
        const result = await base.products({ ...options, offset, limit: 100 });
        if (!Number.isSafeInteger(result.total) || result.total < 0 || result.total > 100000
            || (total !== undefined && total !== result.total) || !Array.isArray(result.items)
            || result.items.length > 100 || result.items.length !== Math.min(100, Math.max(0, result.total - offset))) {
          throw new ApiError(502, 'UPSTREAM_INVALID_RESPONSE', '상품 목록 형식이 올바르지 않습니다.');
        }
        total = result.total;
        items.push(...result.items.map(item => customerProduct(item, options.store_id)).filter(Boolean));
        offset += result.items.length;
      } while (offset < total);
      const existing = new Set(items.map(item => item.id));
      items.push(...relatedCatalogItems(options).filter(item => !existing.has(item.id)));
      if (options.sort === 'price_asc') items.sort((a, b) => a.price - b.price || a.id.localeCompare(b.id));
      if (options.sort === 'price_desc') items.sort((a, b) => b.price - a.price || a.id.localeCompare(b.id));
      return page(items.slice(options.offset, options.offset + options.limit), items.length, options, base.source);
    },
  };
}
