import { readFileSync } from 'node:fs';
import { normalizeText } from './catalog.mjs';

const data = JSON.parse(readFileSync(new URL('../data/runtime/product-relations.json', import.meta.url), 'utf8'));
const items = data.catalog_items;
if (data.schema_version !== 1 || !([true, false].includes(data.is_demo)) || !Array.isArray(items) || items.length > 100
  || new Set(items.map(p => p.id)).size !== items.length || items.some(p =>
    !/^ref-[a-z0-9-]{1,76}$/.test(p.id) || !([true, false].includes(p.is_demo)) || !p.name
    || !['name', 'brand', 'unit', 'category'].every(k => typeof p[k] === 'string' && p[k].length <= 300)
    || !['price', 'original'].every(k => (p[k] === null || Number.isSafeInteger(p[k]) && p[k] >= 0))
    || !Array.isArray(p.stock) || p.stock.length !== 3 || !p.stock.every(n => (n === null || Number.isSafeInteger(n) && n >= 0))
    || typeof p.flyer !== 'boolean' || !['recorded_app', 'curated_demo'].includes(p.source?.kind)))
  throw new Error('Invalid related product catalog');

const byId = new Map(items.map(item => [item.id, { ...item, location: '',
  ...(item.source.kind === 'recorded_app' ? { price_capture: { kind: 'recorded_emart_app', captured_on: item.source.recorded_on } } : {}) }]));
export function relatedCatalogItems(options) {
  const store = Number(/^store-00([123])$/.exec(options.store_id)?.[1]) - 1;
  if (store < 0 || !Number.isInteger(store)) throw new Error('Unknown store');
  const tokens = options.q.trim().split(/\s+/u).filter(Boolean).map(normalizeText);
  const selected = options.id ? [byId.get(options.id)].filter(Boolean) : [...byId.values()];
  return structuredClone(selected.filter(item => (!options.available_only || item.stock[store] > 0)
    && (!options.flyer_only || item.flyer) && (options.id || tokens.every(token =>
      normalizeText([item.name, item.brand, item.unit, item.category].join(' ')).includes(token)))));
}
export const relatedCatalogHas = id => byId.has(id);
