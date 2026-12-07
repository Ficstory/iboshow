import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Script } from 'node:vm';

const output = process.argv[2];
if (!output || process.argv.length !== 3) {
  throw new Error('Usage: node scripts/build-shared-search.mjs <Android asset directory>');
}

const [engine, intent, rulesJson] = await Promise.all([
  readFile(new URL('../../emart-backend/src/search-engine.mjs', import.meta.url), 'utf8'),
  readFile(new URL('../../emart-backend/src/search-intent.mjs', import.meta.url), 'utf8'),
  readFile(new URL('../../emart-backend/data/search-rules.json', import.meta.url), 'utf8'),
]);
const rules = JSON.stringify(JSON.parse(rulesJson));

// Both modules use named declarations and no imports. Keep separate lexical
// scopes and preserve the same implementation when emitting a browser script.
function expose(source, bindings) {
  return `const { ${bindings} } = (() => {
${source.replace(/^export (?=(?:function|class|const|let) )/gm, '')}
return { ${bindings} };
})();`;
}
const bundle = `(() => {
'use strict';
${expose(engine, 'createSearchIndex, searchCatalog')}
${expose(intent, 'cleanSearchRequest, createSearchIntentResolver')}

const androidSearchRules = ${rules};
let androidSearchParts = [];
let androidSearchIndex;
let resolveAndroidSearchIntent;

window.iboshoSearchAppend = part => {
  androidSearchParts.push(part);
  return true;
};
window.iboshoSearchInit = () => {
  const bytes = Uint8Array.from(atob(androidSearchParts.join('')), char => char.charCodeAt(0));
  androidSearchParts = [];
  const data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  androidSearchIndex = createSearchIndex(data.items, androidSearchRules, {
    stores: data.stores,
    dataVersion: data.data_version,
    priceForItem: (item, storeId) => item.stores?.find(store => store.store_id === storeId)?.price ?? null,
  });
  resolveAndroidSearchIntent = createSearchIntentResolver({
    rules: androidSearchRules,
    brands: data.items.map(item => item.brand),
    terms: data.items.flatMap(item => [item.name, ...(item.aliases ?? []), item.category]),
  });
  return true;
};
window.iboshoSearch = options => {
  const raw = String(options.q ?? '').trim();
  const intent = resolveAndroidSearchIntent(raw);
  const query = intent?.mode !== 'clarify' && intent?.query ? intent.query : cleanSearchRequest(raw);
  const result = searchCatalog(androidSearchIndex, { ...options, q: query,
    ...(intent?.sort && options.sort === 'recommended' ? { sort: intent.sort } : {}),
    ...(intent?.exclude_ids ? { exclude_ids: intent.exclude_ids } : {}),
    ...(Array.isArray(intent?.include_ids) ? { include_ids: intent.include_ids } : {}),
  });
  return JSON.stringify({
    ids: result.items.map(item => item.id),
    total: result.total,
    next_offset: result.next_offset,
    search: { ...result.search, raw_query: raw, query, context: intent?.context ?? null,
      store_id: options.store_id, filters: { available_only: !!options.available_only, flyer_only: !!options.flyer_only },
      execution: 'offline' },
  });
};
return true;
})()
`;

// A syntax error here fails the build instead of breaking search on device.
new Script(bundle, { filename: 'shared-search.js' });
const directory = resolve(output);
await mkdir(directory, { recursive: true });
await writeFile(resolve(directory, 'shared-search.js'), bundle);
