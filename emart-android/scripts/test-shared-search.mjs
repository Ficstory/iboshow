import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Script, createContext } from 'node:vm';

const directory = new URL('../app/build/search-smoke/', import.meta.url);
const built = spawnSync(process.execPath, [fileURLToPath(new URL('./build-shared-search.mjs', import.meta.url)), fileURLToPath(directory)], { encoding: 'utf8' });
assert.equal(built.status, 0, built.stderr);
const fixture = await readFile(new URL('../app/src/main/assets/search-index.json', import.meta.url));
const data = JSON.parse(fixture);
const ids = new Set(data.items.map(item => item.id));
assert.equal(ids.size, 8);
assert.equal(data.stores.length, 3);
for (const item of data.items) {
  assert.ok(item.is_demo);
  assert.equal(item.stores.length, 3);
  assert.ok(item.related_ids.every(id => ids.has(id) && id !== item.id));
}
const context = createContext({ window: {}, TextDecoder, Uint8Array, atob });
assert.equal(new Script(await readFile(new URL('shared-search.js', directory), 'utf8')).runInContext(context), true);
assert.equal(context.window.iboshoSearchAppend(fixture.toString('base64')), true);
assert.equal(context.window.iboshoSearchInit(), true);
const search = options => JSON.parse(context.window.iboshoSearch({ q: '', store_id: 'store-001', sort: 'recommended', limit: 20, ...options }));
assert.equal(search({}).total, 8);
assert.deepEqual(search({ q: '우유 1L' }).ids, ['sample-milk']);
assert.deepEqual(new Set(search({ q: '사과' }).ids), new Set(['sample-apple-red', 'sample-apple-green']));
assert.deepEqual(search({ q: '사과', available_only: true }).ids, ['sample-apple-red']);
assert.equal(search({ q: '사과', store_id: 'store-002', available_only: true }).total, 2);
assert.deepEqual(search({ q: '사과', flyer_only: true }).ids, ['sample-apple-red']);
assert.deepEqual(search({ q: '사과', sort: 'price_asc' }).ids, ['sample-apple-green', 'sample-apple-red']);
assert.deepEqual(search({ q: '사과', sort: 'price_desc' }).ids, ['sample-apple-red', 'sample-apple-green']);
assert.equal(search({ q: '존재하지않는가상상품' }).total, 0);
assert.equal(search({ q: '\");window.unexpected=true;//' }).total, 0);
assert.equal(context.window.unexpected, undefined);
assert.equal(search({ q: '우유' }).search.execution, 'offline');
console.log('PASS: synthetic catalog + actual Android search bundle (query, filters, store, price sort, empty result, injection safety)');
