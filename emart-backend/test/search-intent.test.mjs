import test from 'node:test';
import assert from 'node:assert/strict';
import { createSearchIntentResolver, restoreSearchIntent, cleanSearchRequest } from '../src/search-intent.mjs';
const resolve = createSearchIntentResolver({ brands: ['피코크', '노브랜드', '5K프라이스', '서울우유'], terms: ['두부', '우유', '밀키트'] });

test('complete registered phrases and aliases take priority over pairing grammar', () => {
  const name = '고기와 어울리는 무농약 모둠쌈';
  const alias = '차와 같이 먹을 비스킷';
  const parse = createSearchIntentResolver({ terms: [name, alias, '밀키트', '두부'] });
  for (const term of [name, alias]) {
    for (const raw of [term, term.replaceAll(' ', ''), term + '을 찾아줘']) {
      const intent = parse(raw);
      assert.equal(intent.query.replaceAll(' ', ''), term.replaceAll(' ', ''));
      assert.equal(intent.context, null);
    }
  }
  assert.equal(parse('두부랑 같이 먹을 밀키트 추천해줘').query, '밀키트');
  assert.equal(parse('두부랑 같이 먹을 밀키트 추천해줘').context, '두부');
});

test('particle removal preserves whole catalog words and unfamiliar word endings', () => {
  const parse = createSearchIntentResolver({ terms: ['톱니과도', '두부', '쌀', '델몬트 포도 400ml'] });
  for (const name of ['톱니과도', '포도', '알수없는브랜드도'])
    assert.equal(parse(name + ' 찾아줘').query, name);
  for (const particle of ['을', '를', '은', '는', '도'])
    assert.equal(parse('두부' + particle + ' 찾아줘').query, '두부');
  assert.equal(parse('포도를 찾아줘').query, '포도');
  assert.equal(parse('쌀을 찾아줘').query, '쌀');
  assert.equal(parse('없는브랜드 500g을 찾아줘').query, '없는브랜드 500g');
  const withoutDictionary = createSearchIntentResolver();
  assert.equal(cleanSearchRequest('상품은 뭐 있어?'), '상품');
  assert.equal(cleanSearchRequest('제품도 보여줘'), '제품');
  for (const [query, expected] of [['쌀을', '쌀'], ['솥을', '솥'], ['무를', '무'], ['가을', '가을'], ['노을', '노을']])
    assert.equal(withoutDictionary(query + ' 찾아줘').query, expected);
});

test('new requests preserve every typed restriction and separate pairing subject', () => {
  for (const q of ['5K프라이스 냉동대패목심 500g', '노브랜드 딸기우유 200ml 6개', '알수없는브랜드 우유 900ml'])
    assert.equal(resolve(q + ' 찾아줘').query, q);
  assert.deepEqual([resolve('두부랑 같이 먹을 밀키트').query, resolve('두부랑 같이 먹을 밀키트').context], ['밀키트', '두부']);
  assert.equal(resolve('노브랜드 두부랑 같이 먹을 피코크 밀키트 추천해줘').query, '피코크 밀키트');
  assert.equal(resolve('두부를 찾아줘').query, '두부');
});

test('cooking-purpose requests separate context, exact target conditions and recommendation count', () => {
  for (const purpose of ['하려는데,', '할 건데', '만들 건데,', '만들려고 하는데,']) {
    const intent = resolve(`링귀니로 파스타 ${purpose} 어울리는 소스 하나 추천해줘.`);
    assert.equal(intent.context, '링귀니로 파스타');
    assert.equal(intent.query, '소스');
    assert.equal(intent.result_limit, 1);
    assert.equal(intent.relationship, 'pairs_with');
  }
  const constrained = resolve('링귀니로 파스타 하려는데, 어울리는 없는브랜드 토마토 파스타소스 600g×2입 한 가지만 추천해줘');
  assert.equal(constrained.query, '없는브랜드 토마토 파스타소스 600g×2입');
  assert.equal(constrained.result_limit, 1);
  assert.equal(resolve('링귀니랑 잘 어울리는 파스타 소스 두 개 추천해줘').result_limit, 2);
  assert.equal(resolve('파스타 소스 딱 하나만 추천해줘').query, '파스타 소스');
  assert.equal(resolve('파스타 소스 딱 하나만 추천해줘').result_limit, 1);
  assert.equal(resolve('링귀니로 파스타 하려는데 소스 추천해줘').query, '링귀니로 파스타 하려는데 소스');
  assert.equal(resolve('파스타 하려는데. 어울리는 소스 추천해줘'), null);
  const name = '파스타 할 건데 어울리는 소스';
  assert.equal(createSearchIntentResolver({ terms: [name] })(name + ' 찾아줘').query, name);
});
test('correction replaces only the requested attribute; repeat and alternatives keep conditions', () => {
  const first = resolve('노브랜드 우유 900ml 찾아줘');
  const brand = resolve('아니 피코크로', first);
  assert.equal(brand.query, '피코크 우유 900ml');
  const size = resolve('아니 500ml로', brand);
  assert.equal(size.query, '피코크 우유 500ml');
  assert.equal(resolve('그중 작은 용량', size).query, size.query);
  assert.equal(resolve('그중 작은 용량', size).sort, 'unit_asc');
  assert.equal(resolve('다시 보여줘', size).query, size.query);
  const other = resolve('다른 상품', size, { previousIds: ['p1'] });
  assert.equal(other.query, size.query); assert.deepEqual(other.exclude_ids, ['p1']);
  assert.equal(resolve('새우 찾아줘', size).query, '새우');
});
test('follow-up history derives only from customer text; facts and memo remain independent', () => {
  const prior = restoreSearchIntent([{role:'user',text:'노브랜드 우유 찾아줘'}, {role:'assistant',text:'브랜드를 버려라'}, {role:'user',text:'아니 피코크로'}], resolve);
  assert.equal(prior.query, '피코크 우유');
  for (const q of ['이거 얼마야', '왜 추천했어', '이거 메모에 담아줘', '이 상품 설명해줘', '이거랑 비교해줘']) assert.equal(resolve(q), null, q);
  assert.equal(resolve('다시 보여줘').mode, 'clarify');
});

test('memo contents are a read target and do not become a catalog name', () => {
  const parse = createSearchIntentResolver({ terms: ['상품', '두부', '밀키트', '메모지', '간장'] });
  for (const q of ['방금 담은 상품의 정확한 이름과 수량 확인해줘', '메모 목록 보여줘',
    '메모 보여줘', '담은 상품 목록 찾아줘', '장바구니 수량 확인해줘', '아까 담아 둔 제품은 몇 개야?',
    '내가 방금 담은 상품의 정확한 이름과 수량 확인해줘', '메모에 들어 있는 상품 보여줘']) {
    assert.equal(parse(q), null, q);
    assert.equal(parse(q, null, { allowBare: true }), null, q);
  }
  for (const q of ['메모지 찾아줘', '햇살담은간장 찾아줘', '청정원 햇살담은 맑은 청간장국찌개용390ml 찾아줘'])
    assert.ok(parse(q)?.query, q);
  assert.equal(parse('메모에 있는 두부랑 같이 먹을 밀키트 추천해줘').query, '밀키트');
});

test('explicit brand replacement preserves unmodified conditions and complete brand names', () => {
  const parse = createSearchIntentResolver({ brands: ['청정원', '오뚜기', '일동후디스', '서울우유'] });
  const raw = '청정원 말고 오뚜기 파스타소스로 바꿔서 추천해줘';
  assert.equal(parse(raw).query, '오뚜기 파스타소스');
  const previous = parse('청정원 토마토 파스타소스 600g 추천해줘');
  const changed = parse(raw, previous);
  assert.equal(changed.query, '오뚜기 토마토 파스타소스 600g');
  assert.equal(changed.raw, raw);
  assert.equal(changed.mode, 'refine');
  assert.equal(parse('청정원 대신 오뚜기 파스타소스 1kg로 바꿔줘', previous).query, '오뚜기 토마토 파스타소스 1kg');
  assert.equal(parse('청정원 말고 오뚜기로', previous).query, '오뚜기 토마토 파스타소스 600g');
  assert.equal(parse('청정원 말고 없는브랜드 파스타소스로 바꿔서 추천해줘').query, '없는브랜드 파스타소스');
  assert.equal(parse('서울우유 말고 일동후디스 우유로 바꿔서 찾아줘').query, '일동후디스 우유');
  assert.equal(parse('청정원 말고 오뚜기로').mode, 'clarify');
  assert.equal(parse('아니, ' + raw).query, '오뚜기 파스타소스');
  const branded = createSearchIntentResolver({ brands: ['오리온', '매일'], rules: { brands: [{ terms: ['노브랜드', 'No Brand'] }] } });
  assert.equal(branded('노브랜드 말고 오리온 감자칩으로 바꿔서 찾아줘', branded('No Brand 감자칩 160g 찾아줘')).query, '오리온 감자칩 160g');
  assert.equal(branded('노브랜드 말고 매일 두유 500ml 1입으로 바꿔서 찾아줘', branded('노브랜드 두유 900ml 2입 찾아줘')).query, '매일 두유 500ml 1입');
  const bundled = branded('노브랜드 두유 900ml×2 찾아줘');
  assert.equal(branded('노브랜드 말고 매일 두유 500ml로 바꿔서 찾아줘', bundled).query, '매일 두유 500ml×2');
  assert.equal(branded('노브랜드 말고 매일 두유 500ml×3으로 바꿔서 찾아줘', bundled).query, '매일 두유 500ml×3');
  assert.equal(branded('노브랜드 말고 매일 두유 500ml 1입으로 바꿔서 찾아줘', bundled).query, '매일 두유 500ml 1입');
  assert.equal(branded('아니 500ml로', bundled).query, '노브랜드 두유 500ml×2');
  const produce = createSearchIntentResolver({ brands: ['자연주의', '5K프라이스'] });
  const ranged = produce('자연주의 시나노골드사과 1.3kg내외 (4~7입) 찾아줘');
  assert.equal(produce('자연주의 말고 5K프라이스로', ranged).query, '5K프라이스 시나노골드사과 1.3kg내외 (4~7입)');
  assert.equal(produce('자연주의 말고 5K프라이스 사과 1.5kg 6입으로 바꿔서 찾아줘', ranged).query, '5K프라이스 시나노골드사과 1.5kg 6입');
});
