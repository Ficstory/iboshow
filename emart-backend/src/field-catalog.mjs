import { existsSync, readFileSync } from 'node:fs';
import { catalogQueryPredicate, page } from './catalog.mjs';
import { customerProduct, withCustomerCatalog } from './customer-catalog.mjs';

const path = new URL('../data/runtime/field-catalog.json', import.meta.url);
export function readFieldCatalog() {
  if (!existsSync(path)) return null;
  const data = JSON.parse(readFileSync(path, 'utf8'));
  if (!Array.isArray(data.items) || !data.items.length || data.items.length > 2000 || !data.evidence) throw new Error('Invalid field catalog');
  const ids = new Set();
  for (const item of data.items) {
    const e = data.evidence[item.id];
    if (!/^ssg-\d{1,24}$/.test(item.id) || ids.has(item.id) || !([true, false].includes(item.is_demo)) || !e
      || !['name', 'brand', 'unit', 'category'].every(k => typeof item[k] === 'string' && item[k] === e[k])
      || (item.aliases !== undefined && (!Array.isArray(item.aliases) || item.aliases.some(a => typeof a !== 'string' || !a.trim() || a.length > 100)))
      || !item.name || item.name.length > 200 || (item.price !== null && (!Number.isSafeInteger(item.price) || item.price < 0))
      || (item.original !== null && (!Number.isSafeInteger(item.original) || item.original < 0)) || typeof item.flyer !== 'boolean'
      || typeof item.location !== 'string' || !Array.isArray(item.stock) || item.stock.length !== 3
      || !item.stock.every(n => (n === null || Number.isSafeInteger(n) && n >= 0)) || !/^\d{4}-\d{2}-\d{2}$/.test(e.checked_on)) throw new Error('Invalid field catalog item');
    const source = new URL(e.source_url);
    if (source.protocol !== 'https:' || source.username || source.password || !['emart.ssg.com', 'www.ssg.com'].includes(source.hostname)) throw new Error('Invalid source');
    ids.add(item.id);
  }
  return data;
}

// Explicit additional snapshot source; an unavailable database never silently falls back.
export function withFieldCatalog(base, data = readFieldCatalog()) {
  if (base.data_policy === 'verified_prices_demo_stock') return withCustomerCatalog(base);
  if (!data) throw new Error('Field catalog is enabled but not packaged');
  base = withCustomerCatalog(base);
  function publicItem(item) {
    const capture = data.evidence[item.id]?.price_capture;
    return customerProduct(capture ? { ...item, price_capture: capture } : item);
  }
  return {
    ...base,
    source: `${base.source}+public_snapshot`, stores: () => base.stores(),
    async products(options) {
      if (options.id?.startsWith('ssg-')) {
        const items = data.items.filter(item => item.id === options.id).map(publicItem);
        return page(structuredClone(items), items.length, options, this.source);
      }
      if (options.id) return base.products(options);
      // The customer adapter bounds and loads upstream pages once before filtering.
      const original = await base.products({ ...options, offset: 0, limit: 100000 });
      const matchesQuery = catalogQueryPredicate(options.q);
      const index = /^store-00([123])$/.exec(options.store_id)?.[1];
      if (!index) throw new Error('Unknown store');
      const extra = data.items.filter(item => matchesQuery(item)
        && (!options.available_only || item.stock[Number(index)-1] > 0) && (!options.flyer_only || item.flyer));
      const items = [...original.items, ...extra.map(publicItem)];
      if (options.sort === 'price_asc') items.sort((a,b) => a.price-b.price || a.id.localeCompare(b.id));
      if (options.sort === 'price_desc') items.sort((a,b) => b.price-a.price || a.id.localeCompare(b.id));
      return page(structuredClone(items.slice(options.offset, options.offset+options.limit)), items.length, options, this.source);
    },
  };
}
