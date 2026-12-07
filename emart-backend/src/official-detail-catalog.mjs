import { readFileSync } from 'node:fs';
import { catalogPreparedCategory, catalogQueryPredicate, isCatalogMeatQuery, normalizeText, page } from './catalog.mjs';
import { hasProductTypeQuery } from './product-kind.mjs';

const path = new URL('../data/runtime/official-detail-catalog.json', import.meta.url);
const dataset = JSON.parse(readFileSync(path, 'utf8'));
const idPattern = /^(?:app-sku-\d{8,14}|demo-\d{3}|ssg-\d{1,24}|ref-[a-z0-9-]{1,76})$/u;
const datePattern = /^\d{4}-\d{2}-\d{2}$/u;
const numeric = /^\d{8,14}$/u;
const wrapped = Symbol('officialDetailCatalog');
const positiveOrNull = value => value === null || (Number.isSafeInteger(value) && value > 0);

function validObservation(item) {
  const row = item?.official_detail_observation;
  if (!row || !numeric.test(row.sku_code) || !datePattern.test(row.checked_on) || !Number.isFinite(Date.parse(row.checked_at))
    || !Array.isArray(row.benefits) || !row.benefits.every(benefit => typeof benefit === 'string') || row.availability !== 'unverified'
    || Object.hasOwn(item, 'barcode') || Object.hasOwn(item, 'barcode_observation')) return false;
  const source = new URL(row.source_url);
  return source.origin === 'https://eapp.emart.com' && source.pathname === '/webapp/product/view'
    && !source.username && !source.password && source.searchParams.getAll('sku_code').length === 1
    && source.searchParams.get('sku_code') === row.sku_code
    && (row.price === null || (row.price.store_name === '은평점' && datePattern.test(row.price.checked_on)
      && positiveOrNull(row.price.regular) && positiveOrNull(row.price.selling) && typeof row.price.maximum_discount === 'boolean'))
    && (!row.native_price || (row.native_price.store_id === 'store-001' && row.native_price.store_name === '연제점'
      && Number.isSafeInteger(row.native_price.amount) && row.native_price.amount > 0 && datePattern.test(row.native_price.checked_on)
      && /^https:\/\/emart\.kr\/[A-Za-z0-9]+$/u.test(row.native_price.share_url)));
}

if (dataset.schema_version !== 1 || !([true, false].includes(dataset.is_demo)) || typeof dataset.dataset_version !== 'string'
  || !Array.isArray(dataset.items) || dataset.items.length > 2000 || !Array.isArray(dataset.relations)
  || new Set(dataset.items.map(item => item.id)).size !== dataset.items.length
  || new Set(dataset.items.map(item => item.official_detail_observation?.sku_code)).size !== dataset.items.length
  || dataset.items.some(item => !idPattern.test(item.id) || !([true, false].includes(item.is_demo)) || !validObservation(item)
    || (item.catalog_id_reused !== true && item.id !== `app-sku-${item.official_detail_observation.sku_code}`)
    || !['name', 'brand', 'unit', 'category'].every(field => typeof item[field] === 'string')
    || (item.price !== null && (!Number.isSafeInteger(item.price) || item.price < 0)) || (item.original !== 0 && item.original !== null)
    || !Array.isArray(item.stock) || item.stock.length !== 3 || item.stock.some(value => (value !== null && (!Number.isSafeInteger(value) || value < 0)))))
  throw new Error('Invalid official detail catalog');

const byId = new Map(dataset.items.map(item => [item.id, item]));
const bySku = new Map(dataset.items.map(item => [item.official_detail_observation.sku_code, item]));
if (dataset.relations.some(edge => !byId.has(edge.from_product_id) || !byId.has(edge.to_product_id)
  || edge.from_product_id === edge.to_product_id || !['app_suggested', 'bought_together'].includes(edge.kind)
  || edge.source?.kind !== 'official_app_shared' || edge.source.url !== byId.get(edge.from_product_id).official_detail_observation.source_url))
  throw new Error('Invalid official detail relationship');

export const officialDetailItems = dataset.items;
export const officialDetailRelations = dataset.relations;
export function matchesOfficialDetailIdentifier(item, code) {
  const match = item?.identifier_match;
  const observed = item?.official_detail_observation;
  return observed?.sku_code === code && match?.value === code
    && (match.kind === 'official_app_sku' && match.physical_barcode_verified === false
      || match.kind === 'verified_package_barcode' && match.physical_barcode_verified === true && observed.package_barcode?.code === code);
}

function forStore(item, storeId) {
  const native = item.official_detail_observation?.native_price;
  return native?.store_id === storeId ? { ...item, price: native.amount, price_status: 'official_native_store_observation' } : item;
}

function augment(item, storeId) {
  const observed = byId.get(item.id);
  if (!observed?.catalog_id_reused || !([true, false].includes(item.is_demo))
    || !['price', 'original'].every(key => Number.isSafeInteger(item[key]) && item[key] >= 0)
    || !['name', 'brand', 'unit', 'category'].every(key => item[key] === observed[key])) return item;
  return forStore({ ...item, price: observed.price, original: 0, image_url: observed.image_url ?? item.image_url,
    demo_price: item.price, price_status: observed.price_status, stock_status: 'synthetic_demo', catalog_id_reused: true,
    official_detail_observation: structuredClone(observed.official_detail_observation) }, storeId);
}

export function withOfficialDetailCatalog(base) {
  if (base[wrapped] || base.data_policy === 'verified_prices_demo_stock') return base;
  return {
    ...base, [wrapped]: true,
    async products(options) {
      const observed = byId.get(options.id);
      const store = Number(/^store-00([123])$/u.exec(options.store_id)?.[1]) - 1;
      if (observed && !observed.catalog_id_reused) {
        const available = !options.flyer_only && (!options.available_only || observed.stock[store] > 0);
        const items = available ? [forStore(structuredClone(observed), options.store_id)] : [];
        return page(items.slice(options.offset, options.offset + options.limit), items.length, options, base.source);
      }
      if (options.id) {
        const result = await base.products(options);
        return { ...result, items: result.items.map(item => augment(item, options.store_id)) };
      }
      const query = normalizeText(options.q);
      if (numeric.test(query)) {
        const known = await base.products({ ...options, offset: 0, limit: 100000 });
        const verifiedBarcode = known.items.filter(item => item.barcode === query);
        const listing = bySku.get(query);
        if (!listing || verifiedBarcode.length) {
          const items = verifiedBarcode.length ? verifiedBarcode : known.items;
          return page(items.slice(options.offset, options.offset + options.limit), items.length, options, base.source);
        }
        // Catalog SKU equality and verified package-barcode evidence are
        // separate, even when the observed digits happen to be identical.
        const result = await this.products({ ...options, q: '', id: listing.id, offset: 0, limit: 2 });
        const [item] = result.items;
        if (result.total !== 1 || item.official_detail_observation?.sku_code !== query)
          return page([], 0, options, base.source);
        const verified = listing.official_detail_observation.package_barcode?.code === query;
        const identified = { ...item, identifier_match: { kind: verified ? 'verified_package_barcode' : 'official_app_sku',
          value: query, physical_barcode_verified: verified } };
        return page([identified].slice(options.offset, options.offset + options.limit), 1, options, base.source);
      }
      const matchesQuery = catalogQueryPredicate(options.q);
      const result = await base.products({ ...options, offset: 0, limit: 100000 });
      const scopedQuery = catalogPreparedCategory(options.q) || isCatalogMeatQuery(options.q) || hasProductTypeQuery(options.q);
      const items = (scopedQuery ? result.items.filter(matchesQuery) : result.items)
        .map(item => augment(item, options.store_id));
      if (!options.flyer_only) items.push(...dataset.items.filter(item => !item.catalog_id_reused
        && (!options.available_only || item.stock[store] > 0)
        && matchesQuery(item))
        .map(item => forStore(structuredClone(item), options.store_id)));
      if (options.sort === 'price_asc' || options.sort === 'price_desc') {
        const direction = options.sort === 'price_asc' ? 1 : -1;
        const unknown = item => item.official_detail_observation && item.price_status === 'unverified' ? 1 : 0;
        items.sort((a, b) => unknown(a) - unknown(b) || direction * (a.price - b.price) || a.id.localeCompare(b.id));
      }
      return page(items.slice(options.offset, options.offset + options.limit), items.length, options, base.source);
    },
  };
}
