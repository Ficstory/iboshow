import test from 'node:test';
import assert from 'node:assert/strict';
import { conciseRecommendation } from '../src/web-demo/recommendation-copy.js';

const items = [{ name: '토마토소스 600g' }, { name: '미트소스', unit: '390g' }];
const panel = (rows, kind = 'recommendations') => [{ type: 'panel', kind, items: rows }];
const answer = '토마토소스 600g과 미트소스(390g)를 추천해요.';
test('general recommendation omits only pack sizes attached to known product names', () => {
  const text = conciseRecommendation(answer, '파스타 소스 추천해줘', panel(items));
  assert.equal(text, '토마토소스와 미트소스를 추천해요.');
  assert.equal(conciseRecommendation(text, '파스타 소스 추천해줘', panel(items)), text);
  assert.equal(conciseRecommendation('토마토소스 600g당 2천 원이에요.', '추천해줘', panel(items)), '토마토소스 600g당 2천 원이에요.');
  assert.equal(conciseRecommendation('면 200g으로 조리해 보세요.', '추천해줘', panel(items)), '면 200g으로 조리해 보세요.');
});
test('pack-specific questions, same-name variants and detail panels retain exact sizes', () => {
  assert.equal(conciseRecommendation(answer, '두 소스 용량 차이가 뭐야?', panel(items)), answer);
  assert.equal(conciseRecommendation(answer, '６００ｇ 제품 추천해줘', panel(items)), answer);
  assert.equal(conciseRecommendation(answer, '추천해줘', panel(items, 'product')), answer);
  const variants = panel([{ name: '토마토소스 600g' }, { name: '토마토소스 300g' }]);
  assert.equal(conciseRecommendation('토마토소스 600g 또는 토마토소스 300g', '추천해줘', variants), '토마토소스 600g 또는 토마토소스 300g');
});

test('ordinary recommendations omit a tie even for a single pick or a requested size', () => {
  const tie = '확인된 추천 근거가 같아 하나를 더 적합하다고 꼽기는 어려워요.';
  for (const question of ['소스 추천해줘', '하나만 골라줘', '소스 600g 추천해줘']) {
    const name = question.includes('600g') ? '토마토소스 600g' : '토마토소스';
    assert.equal(conciseRecommendation('토마토소스 600g 추천해요. ' + tie, question, panel(items)), name + ' 추천해요.');
  }
  for (const question of ['왜 이걸 추천해?', '둘 중 어느 게 더 나아요?', '추천 기준은 뭐예요?', '왜요?'])
    assert.equal(conciseRecommendation(tie, question, panel(items)), tie);
  assert.equal(conciseRecommendation(tie, '상품 정보 알려줘', panel(items, 'product')), tie);
  const safety = '원재료 표시에 우유가 있어요.';
  assert.equal(conciseRecommendation('토마토소스 추천해요. ' + tie + ' ' + safety, '추천해줘', panel(items)), '토마토소스 추천해요. ' + safety);
});

test('an ordinary request renders only its one verified reason across all the products', () => {
  const items = [{ id: 'a', name: '토마토소스 600g' }, { id: 'b', name: '미트소스 390g' }];
  const events = [{ type: 'panel', kind: 'recommendations', items, recommendation_reason: { product_id: 'a', text: '빵에 곁들여 보세요.' } }, { type: 'memo_candidates' }];
  const raw = '토마토소스를 추천해요. 빵에 곁들여 보세요. 가상 구매기록에서 지난번에도 고른 상품이에요.';
  assert.equal(conciseRecommendation(raw, '소스 추천해줘', events), '토마토소스 추천해요. 빵에 곁들여 보세요.');
  const asked = '두 소스 차이가 뭐야?';
  const tie = '두 상품은 확인된 추천 근거가 같아 우열을 가리기 어려워요.';
  assert.equal(conciseRecommendation(tie, asked, events), tie);
  const safety = '두 상품은 근거가 같지만 나트륨 제한 중이면 영양표시를 확인하세요.';
  assert.equal(conciseRecommendation(safety, '추천해줘', events), safety);
  for (const warning of ['우유가 들어 있으므로 유제품을 피하는 분은 드시지 마세요.', '글루텐을 피해야 한다면 원재료 표시를 확인하세요.'])
    assert.equal(conciseRecommendation(warning, '추천해줘', events), warning);
  const follow = '두 상품은 추천 근거가 같으니 토마토소스를 먼저 살펴보고, 다른 소스도 보여드릴까요?';
  assert.equal(conciseRecommendation(follow, '추천해줘', events), follow);
  assert.equal(conciseRecommendation('토마토소스 추천해요. 두 상품은 추천 순위가 동률이에요.', '추천해줘', events), '토마토소스 추천해요. 빵에 곁들여 보세요.');
});
