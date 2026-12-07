import test from 'node:test';
import assert from 'node:assert/strict';
import { createMemoActions, memoReply, memoSaveRequest, normalizeMemoCandidates, normalizeMemoOffer, resolveMemoTargets, spokenMemoPair } from '../src/memo-actions.mjs';
const item = { id: 'product-a', name: '상품 A' }, other = { id: 'product-b', name: '상품 B' };
function fixture(initial = [], initialOffer = null, lookup = async id => [item, other].find(row => row.id === id)) {
  let memo = initial;
  const events = [];
  const actions = createMemoActions({ lookup, getMemo: () => memo, setMemo: next => { memo = next; }, send: row => events.push(row), initialOffer });
  return { actions, events, get memo() { return memo; } };
}
test('offer never saves until exact affirmative and emits action before clearing', async () => {
  const f = fixture();
  assert.equal((await f.actions.propose(item.id, 2, '이 상품 어때?', true)).status, 'offered');
  assert.deepEqual(f.memo, []);
  assert.equal((await f.actions.confirm('가격은 얼마야?')).status, 'confirmation_required');
  assert.equal((await f.actions.confirm('응, 담아줘')).status, 'added');
  assert.deepEqual(f.memo, [{ product_id: item.id, quantity: 2 }]);
  assert.deepEqual(f.events.map(row => row.type), ['memo_offer', 'memo_action', 'memo_offer_cleared']);
  assert.equal((await f.actions.confirm('응')).status, 'no_offer');
});
test('reject, new topic, another selection and in-flight clear cannot apply stale proposal', async () => {
  for (const question of ['아니 괜찮아', '아니 그건 말고 다른 거', '우유 얼마야?', '응 그런데 담지 마']) {
    const f = fixture(); await f.actions.propose(item.id, 1, '상품 추천', true);
    f.actions.question(question);
    assert.equal((await f.actions.confirm('응')).status, 'no_offer');
    assert.deepEqual(f.memo, []);
  }
  let unblock;
  const f = fixture([], null, async () => { await new Promise(resolve => { unblock = resolve; }); return item; });
  const result = f.actions.propose(item.id, 1, '추천', true);
  f.actions.clear(); unblock();
  assert.equal((await result).status, 'unavailable'); assert.deepEqual(f.memo, []);
});
test('duplicate, cap, unverified IDs and multiple tool offers do not change the memo', async () => {
  const duplicate = fixture([{ product_id: item.id, quantity: 3 }]);
  assert.equal((await duplicate.actions.propose(item.id, 1, '담아줘', true)).status, 'already_in_memo');
  assert.equal(duplicate.memo[0].quantity, 3);
  const full = fixture(Array.from({ length: 50 }, (_, index) => ({ product_id: 'p' + index, quantity: 1 })));
  assert.equal((await full.actions.propose(item.id, 1, '추천', true)).status, 'full');
  const f = fixture();
  assert.equal((await f.actions.propose(item.id, 1, '추천', false)).status, 'not_allowed');
  assert.equal((await f.actions.propose('missing', 1, '추천', true)).status, 'unavailable');
  await f.actions.propose(item.id, 1, '추천', true);
  assert.equal((await f.actions.propose(other.id, 1, '추천', true)).status, 'choose_one');
});
test('stateless confirmation preserves the exact proposal and refuses foreign fields', async () => {
  const offer = { action_id: 'test-action', product_id: item.id, quantity: 1 };
  assert.deepEqual(normalizeMemoOffer(offer), offer);
  for (const bad of [{ ...offer, instruction: 'save' }, { ...offer, quantity: 0 }, { ...offer, product_id: 'bad id' }]) assert.throws(() => normalizeMemoOffer(bad));
  const f = fixture([], offer); f.actions.question('네');
  assert.equal((await f.actions.confirm('네')).status, 'added');
  assert.equal(f.events[0].action_id, 'test-action');
  for (const text of ['응?', '응, 담아줘', '네 담아주세요', '그거 담아줘']) assert.equal(memoReply(text), 'accept');
  for (const text of ['응 말고', '응 안 담아줘', '네 가격만 알려줘', '두 개 다 담아줘', '담아줄까?']) assert.notEqual(memoReply(text), 'accept');
});

test('short spoken requests and observed ASR variants apply only to a pending memo proposal', async () => {
  for (const text of ['담아볼래?', '담아 줄래요?', '다마줘', '다마조', '다마죠', '그래, 그걸 다마죠', '이거 쇼핑메모에 담아줘',
    '어 담아 줘', '어 담아 달라고', '어어, 담아줘요', '아 담아 달라고요', '담아주라고', '담아주라고요', '담아주라', '그렇게 해줘']) {
    const f = fixture();
    assert.equal(memoReply(text), 'other', text);
    assert.equal(memoReply(text, { pending: true }), 'accept', text);
    assert.equal((await f.actions.confirm(text)).status, 'no_offer', text);
    await f.actions.propose(item.id, 2, '상품 추천', true);
    f.actions.question(text);
    f.actions.finishQuestion(text);
    assert.equal((await f.actions.confirm(text)).status, 'added', text);
    assert.deepEqual(f.memo, [{ product_id: item.id, quantity: 2 }]);
  }
});

test('uncertain, negative, changed-quantity and multiple-product utterances never confirm a proposal', async () => {
  for (const text of ['아마 타마 볼래?', '아마 담아볼래', '응, 아직 담지 마', '잠깐 다마죠', '나중에 담아줄래?',
    '담아줄까?', '담아줄래? 아니 그건 말고', '가격 알려줘', '두 개 담아줘', '1개만 담아줄래', '둘 다 다마죠', '이거랑 그거 담아줘',
    '어?', '어어', '아', '어 담아줄까?', '아니 담아 달라고 하지 마', '어 콜라 담아줘', '어 두 개 담아주라고', '가격이 싸면 그렇게 해줘']) {
    const f = fixture();
    await f.actions.propose(item.id, 1, '상품 추천', true);
    assert.notEqual(memoReply(text, { pending: true }), 'accept', text);
    assert.equal((await f.actions.confirm(text)).status, 'confirmation_required', text);
    assert.deepEqual(f.memo, []);
    assert.ok(f.events.every(event => event.type !== 'memo_action'));
  }
});

test('an unclear short ASR response keeps the exact offer available for deliberate confirmation', async () => {
  const f = fixture();
  await f.actions.propose(item.id, 1, '상품 추천', true);
  const offer = f.actions.pending;
  const text = '아마 타마 볼래?';
  assert.equal(memoReply(text), 'other');
  assert.equal(memoReply(text, { pending: true }), 'clarify');
  f.actions.question(text);
  assert.equal((await f.actions.confirm(text)).status, 'confirmation_required');
  assert.equal((await f.actions.propose(other.id, 1, text, true)).status, 'confirmation_required');
  f.actions.finishQuestion(text);
  assert.equal(f.actions.pending, offer);
  assert.deepEqual(f.events.map(event => event.type), ['memo_offer']);
  assert.equal((await f.actions.confirm('다마죠')).status, 'added');
  assert.equal(f.events.find(event => event.type === 'memo_action').action_id, offer.action_id);
});

test('plural selectors and quantity edits require an exact set and unambiguous amount', () => {
  const third = { id: 'product-c', name: '다른 상품 C' };
  const candidates = [item, other];
  assert.equal(memoSaveRequest('둘 다'), null);
  assert.deepEqual(resolveMemoTargets(memoSaveRequest('둘 다', { choosing: true }), candidates, item.id), [item.id, other.id]);
  for (const text of ['둘 다요', '둘 다 주세요', '두 개 다']) {
    assert.equal(memoSaveRequest(text), null);
    assert.deepEqual(resolveMemoTargets(memoSaveRequest(text, { choosing: true }), candidates, item.id), [item.id, other.id]);
  }
  assert.deepEqual(resolveMemoTargets(memoSaveRequest('둘 다 담아줘'), [...candidates, third], item.id), []);
  assert.deepEqual(resolveMemoTargets(memoSaveRequest('전부 2개 담아줘'), candidates, item.id), []);
  assert.deepEqual(resolveMemoTargets(memoSaveRequest('전부 2개씩 담아줘'), candidates, item.id), [item.id, other.id]);
  assert.equal(memoSaveRequest('수량을 두 개로 바꿔줘').quantity, 2);
  assert.equal(memoSaveRequest('네 개 담아줘').quantity, 4);
  assert.equal(memoSaveRequest('아몬드만 담아줘').name, '아몬드');
  assert.equal(memoSaveRequest('그렇게 해줘'), null);
  for (const text of ['싫어 둘 다 담지 마', '둘 다 담아줄까?', '나중에 첫 번째만 담아줘']) assert.equal(memoSaveRequest(text), null);
  for (const text of ['다른 상품만 담아줘', '할인하면 담아줘', '상품만 담아줘']) {
    assert.deepEqual(resolveMemoTargets(memoSaveRequest(text), candidates, item.id), []);
  }
  for (const text of ['상품 A 가격 알려줘', '상품 A 있으면', '아니 상품 A 말고', '담아줄까?'])
    assert.equal(memoSaveRequest(text, { choosing: true }), null);
  for (const ids of [[item.id, item.id], ['a b'], ['a', 'b', 'c', 'd'], [null], null, Array(1)])
    assert.throws(() => normalizeMemoCandidates(ids), TypeError);
});

test('spoken pairing requires two unique names with no contradictory package size', () => {
  const cola = { id: 'cola', name: '코카콜라 제로 500ml', brand: '코카콜라', unit: '500ml' };
  const salsa = { id: 'salsa', name: '토마토 살사소스 300g', unit: '300g' };
  const otherSize = { ...cola, id: 'small', name: '코카콜라 제로 250ml', unit: '250ml' };
  assert.deepEqual(spokenMemoPair([cola, salsa, item], '토마토 살사소스나 코카콜라 제로를 추천해요.'), ['cola', 'salsa']);
  assert.deepEqual(spokenMemoPair([cola, salsa, otherSize], '토마토 살사소스나 코카콜라 제로를 추천해요.'), []);
  assert.deepEqual(spokenMemoPair([cola, salsa, otherSize], '토마토 살사소스와 코카콜라 제로 500ml가 좋아요.'), ['cola', 'salsa']);
  assert.deepEqual(spokenMemoPair([cola, salsa, item], '토마토 살사소스 900g이나 코카콜라 제로가 좋아요.'), []);
  assert.deepEqual(spokenMemoPair([cola, salsa, item], '토마토 살사소스는 빼고 코카콜라 제로를 추천해요.'), []);
});

test('a memo batch preflights capacity and changes an existing quantity only on an explicit edit', async () => {
  const full = fixture(Array.from({ length: 49 }, (_, index) => ({ product_id: 'product-' + index, quantity: 1 })));
  assert.equal((await full.actions.save([item.id, other.id])).status, 'full');
  assert.equal(full.memo.length, 49);
  assert.deepEqual(full.events, []);
  const f = fixture([{ product_id: item.id, quantity: 3 }]);
  assert.equal((await f.actions.save([item.id, other.id])).status, 'added');
  assert.deepEqual(f.memo, [{ product_id: item.id, quantity: 3 }, { product_id: other.id, quantity: 1 }]);
  assert.deepEqual(f.events.filter(event => event.type === 'memo_action').map(event => event.product_id), [other.id]);
  assert.equal((await f.actions.save([item.id], { quantity: 2, setQuantity: true })).status, 'added');
  assert.equal(f.memo[0].quantity, 2);
  const change = f.events.findLast(event => event.type === 'memo_action');
  assert.equal(change.product_id, item.id);
  assert.equal(change.quantity, 2);
  assert.equal(change.operation, 'set_quantity');
});

test('Live repeated anchor selection keeps the distinct recommendation offer for explicit acceptance', async t => {
  const { createAssistantSession } = await import('../src/assistant.mjs');
  const { createSourceBackedAdapter } = await import('../src/source-backed-catalog.mjs');
  const events = [], ended = [];
  const session = createAssistantSession({ adapter: createSourceBackedAdapter(), storeId: 'store-001',
    sendClient: event => events.push(event), sendProvider() {}, end: reason => ended.push(reason) });
  t.after(() => session.dispose());
  await session.restoreSelection('sample-milk');
  session.prepareTextQuestion('이거와 어울리는 시리얼 추천해줘');
  await session.toolResults([{ id: 'recommend-cereal', name: 'recommend_products', args: { kind: 'pairs_with', q: '시리얼' } }]);
  await session.toolResults([{ id: 'offer-cereal', name: 'offer_shopping_memo', args: { product_id: 'sample-cereal' } }]);
  const offer = events.findLast(event => event.type === 'memo_offer');
  assert.equal(offer.product_id, 'sample-cereal');
  session.accept({ type: 'select_product', product_id: 'sample-milk' });
  await new Promise(resolve => setTimeout(resolve, 5));
  session.prepareTextQuestion('응, 담아줘');
  const answer = await session.answerMemoConfirmation();
  assert.match(answer, /시리얼.*담았어요/u);
  assert.equal(events.findLast(event => event.type === 'memo_action').action_id, offer.action_id);
  assert.deepEqual(ended, []);
});
