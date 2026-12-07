import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createPortfolioServer } from '../src/portfolio.mjs';

test('브라우저 세션에서 검색 → 상세 → 함께 먹을 상품 → 메모 확인', async t => {
  const server = createPortfolioServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.live.close(); return new Promise(resolve => server.close(resolve)); });
  const base = 'http://127.0.0.1:' + server.address().port;
  const session = await fetch(base + '/demo/session');
  const cookie = session.headers.get('set-cookie').split(';')[0];
  const get = async path => {
    const result = await fetch(base + path, { headers: { cookie } });
    assert.equal(result.status, 200);
    return result.json();
  };
  const ask = async body => {
    const result = await fetch(base + '/v1/chat', { method: 'POST',
      headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ ...body, store_id: 'store-001' }) });
    assert.equal(result.status, 200);
    return result.json();
  };
  assert.equal((await get('/v1/stores')).items.length, 3);
  const apples = await get('/v1/products?q=' + encodeURIComponent('사과'));
  assert.deepEqual(new Set(apples.items.map(item => item.id)), new Set(['sample-apple-red', 'sample-apple-green']));
  const milk = await get('/v1/products/sample-milk');
  const pairing = await ask({ question: '같이 먹을 상품을 추천해줘', selected_id: milk.id });
  assert.equal(pairing.events[0].items[0].id, 'sample-cereal');
  assert.match(pairing.answer, /시리얼/);
  const saved = await ask({ question: '이 상품을 쇼핑메모에 담아줘', selected_id: milk.id });
  assert.equal(saved.events[0].product_id, milk.id);
  const memo = await ask({ question: '쇼핑메모에 뭐가 있어?', shopping_memo: [{ product_id: milk.id, quantity: 1 }] });
  assert.match(memo.answer, /우유.*1/);
  const unknown = await ask({ question: '없는상품테스트' });
  assert.equal(unknown.events.length, 0);
});
