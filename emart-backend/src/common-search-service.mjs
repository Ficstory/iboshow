import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createSearchIndex, searchCatalog } from './search-engine.mjs';
import { cleanSearchRequest, createSearchIntentResolver } from './search-intent.mjs';

export const searchRules = JSON.parse(readFileSync(new URL('../data/search-rules.json', import.meta.url), 'utf8'));
const intentDataset = JSON.parse(readFileSync(new URL('../data/runtime/runtime-catalog.json', import.meta.url), 'utf8'));
const intentItems = intentDataset.items;
export const resolveCatalogSearchIntent = createSearchIntentResolver({
  rules: searchRules,
  brands: intentItems.map(item => item.brand),
  terms: intentItems.flatMap(item => [item.name, ...(item.aliases ?? []), item.category]),
});
const wrapped = Symbol.for('ibosho.commonSearch');
const maximum = 10000;

// An adapter is responsible for source approval, price provenance, identifiers
// and observed stock. Matching/ranking happens exactly once above those duties.
export function withCommonSearch(base) {
  if (base[wrapped]) return base;
  const snapshots = new Map();
  async function snapshot(storeId) {
    if (snapshots.has(storeId)) return snapshots.get(storeId);
    const work = (async () => {
      const stores = typeof base.stores === 'function' ? await base.stores() : intentDataset.stores;
      const items = []; let offset = 0, total;
      do {
        const page = await base.products({ q: '', store_id: storeId, sort: 'recommended', available_only: false, flyer_only: false, limit: 100, offset });
        if (!Array.isArray(page.items) || !Number.isSafeInteger(page.total) || page.total > maximum || page.total < 0
            || (total !== undefined && total !== page.total) || page.items.length !== Math.min(100, Math.max(0, page.total - offset))) throw new Error('Incomplete common search catalog');
        total = page.total; items.push(...page.items); offset += page.items.length;
      } while (offset < total);
      if (new Set(items.map(item => item.id)).size !== items.length) throw new Error('Duplicate common search identity');
      const identity = items.map(({ id, name, brand, unit, category, aliases }) => ({ id, name, brand, unit, category, aliases })).sort((a,b) => a.id.localeCompare(b.id));
      const version = 'catalog-' + createHash('sha256').update(JSON.stringify(identity)).digest('hex').slice(0, 16);
      const index = createSearchIndex(items, searchRules, { stores, dataVersion: version });
      const resolve = createSearchIntentResolver({ rules: searchRules, brands: items.map(item => item.brand), terms: items.flatMap(item => [item.name, ...(item.aliases ?? []), item.category]) });
      return { index, items, stores, version, resolve };
    })();
    snapshots.set(storeId, work);
    try { return await work; } catch (error) { snapshots.delete(storeId); throw error; }
  }
  return {
    ...base, [wrapped]: true,
    stores: () => typeof base.stores === 'function' ? base.stores() : Promise.resolve(intentDataset.stores),
    async searchSnapshot(storeId) { return snapshot(storeId); },
    async products(options) {
      const q = String(options.q ?? '').trim();
      // Exact retail identifier semantics remain in the existing verified path.
      if (options.id || /^\d{8,14}$/u.test(q)) return base.products(options);
      const data = await snapshot(options.store_id);
      const intent = options.search_intent ?? data.resolve(q);
      const query = intent?.mode !== 'clarify' && intent?.query ? intent.query : cleanSearchRequest(q);
      const result = searchCatalog(data.index, { ...options, q: query,
        ...(intent?.sort ? { sort: options.sort === 'recommended' ? intent.sort : options.sort } : {}),
        ...(intent?.exclude_ids ? { exclude_ids: intent.exclude_ids } : {}),
        ...(Array.isArray(intent?.include_ids) ? { include_ids: intent.include_ids } : {}) });
      return { ...result, data_source: base.source, data_policy: base.data_policy, is_demo: true,
        search: { ...result.search, raw_query: q, query, context: intent?.context ?? null,
          store_id: options.store_id, filters: { available_only: !!options.available_only, flyer_only: !!options.flyer_only },
          execution: 'online', data_version: data.version } };
    },
  };
}
