import { randomUUID } from 'node:crypto';

export const MEMO_TOOLS = [
  { name: 'offer_shopping_memo', description: '조회한 단일 상품을 쇼핑메모에 담을지 제안한다. 확인 없이 저장하지 않는다. 한 번에 한 상품만 제안하며 기존 메모 상품은 중복 추가하지 않는다.',
    parameters: { type: 'OBJECT', properties: { product_id: { type: 'STRING' }, quantity: { type: 'INTEGER', minimum: 1, maximum: 99 } }, required: ['product_id'] } },
  { name: 'confirm_shopping_memo', description: '사용자가 방금 제안받은 상품을 담겠다고 명확히 동의했을 때 실제 메모 추가를 요청한다. 현재 사용자 발화를 서버가 검증한다.',
    parameters: { type: 'OBJECT', properties: {} } },
];
export const MEMO_INSTRUCTION = `관련 상품을 설명·추천하고 구매를 검토하는 맥락이면 offer_shopping_memo로 한 상품을 지정해 제안할 수 있다. 여러 상품을 보여 준 경우 특정 상품이나 전체를 사용자가 직접 고르게 한다. 사용자가 '둘 다 담아줘', '첫 번째만 담아줘', '소스만 담아줘'처럼 대상을 골랐거나 단일 제안을 명확히 수락하면 confirm_shopping_memo를 호출하고 서버 결과를 따른다. 서버가 added/already_in_memo를 반환하면 저장 여부만 안내하고 같은 확인 질문을 반복하지 않는다. 메모는 구매·결제가 아니며 현재 보유 재고로 취급하지 않는다.`;

export function normalizeMemoOffer(value) {
  if (value == null) return null;
  if (!value || Array.isArray(value) || Object.keys(value).length !== 3
    || typeof value.action_id !== 'string' || !/^[A-Za-z0-9-]{1,80}$/u.test(value.action_id)
    || typeof value.product_id !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/u.test(value.product_id)
    || !Number.isSafeInteger(value.quantity) || value.quantity < 1 || value.quantity > 99) throw new TypeError('Invalid memo offer');
  return { action_id: value.action_id, product_id: value.product_id, quantity: value.quantity };
}
export function normalizeMemoCandidates(value = []) {
  if (!Array.isArray(value) || value.length > 3 || [...value].some(id => typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/u.test(id))
    || new Set(value).size !== value.length) throw new TypeError('Invalid memo candidates');
  return [...value];
}

const compact = text => String(text ?? '').normalize('NFC').replace(/[\s,.!?，。！？]/gu, '');
const offeredMemoRequest = /^(?:응|네|예|좋아|좋아요|그래|그래요|어어?|아)?(?:그렇게해(?:줘요?|주세요)|(?:이거를?|이것을?|이상품을?|이제품을?|그거를?|그걸|그것을?|그상품을?)?(?:(?:쇼핑)?메모에)?(?:담아(?:줘요?|주세요|달라고요?|주라고요?|주라|볼래요?|줄래요?|조|죠)|(?:넣어|추가해|저장해)(?:줘|주세요)|다마(?:줘|조|죠)))$/u;
const unclearMemoRequest = /^(?:(?:아마)?(?:타마|다마)볼래요?|아마담아(?:볼래요?|줄래요?|줘|주세요))$/u;
const saveEnding = /(?:담아(?:줘요?|주세요|달라고요?|주라고요?|주라|볼래요?|줄래요?|조|죠)|(?:넣어|추가해|저장해|바꿔|변경해)(?:줘요?|주세요)|다마(?:줘|조|죠)|그렇게해(?:줘요?|주세요))$/u;
const ordinal = /^(첫(?:째|번째)|두(?:번째|째)|세(?:번째|째)|[123](?:번(?:째)?))(?:(?:로)?(?:추천한|보여준|검색한)(?:이|그)?(?:상품|제품)|(?:이|그)?(?:상품|제품|거|것))?만?$/u;
const koreanQuantities = ['한', '두', '세', '네', '다섯', '여섯', '일곱', '여덟', '아홉', '열'];
const requestedQuantity = /(\d{1,3}|한|두|세|네|다섯|여섯|일곱|여덟|아홉|열)개(씩|로|만)?(?:을|를)?$/u;
// With no explicit save/change ending, a follow-up about existing memo contents
// is a read request even while a previous ambiguous add awaits product choice.
// Explicit writes such as '수량을 3개로 바꿔줘' still use the saveEnding path.
const nonSelection = /얼마|어디|왜|어떻게|알려|보여|찾아|검색|추천|비교|확인|조회|무엇|뭐|몇개|(?:어떤|무슨)(?:상품|제품)|(?:쇼핑)?메모(?:에|의)?(?:내용|목록|내역|있는|담긴)|(?:담은|담긴|담았던|담아둔|추가한|저장한)(?:상품|제품|것|거|목록|내역)|(?:있으?|없으?|맞으?|싸|되|하|좋으)면|때만|하지마|주지마|(?:담아|넣어|저장해)줄까|(?:담을|넣을)까요/u;

export function memoReply(question, { pending = false } = {}) {
  const text = compact(question);
  if (/^(?:아니|아니요|아냐|괜찮|싫|취소)|담지마|넣지마|추가하지|나중에|말고/u.test(text)) return 'reject';
  if (/^(?:응|네|예|좋아|좋아요|그래|그래요|알겠어|담아줘|담아주세요|넣어줘|넣어주세요|추가해줘|추가해주세요|저장해줘|저장해주세요|그거담아줘|그걸담아줘|쇼핑메모에담아줘|메모에담아줘)(?:(?:응|네|좋아|그거|그걸)?(?:담아줘|담아주세요|넣어줘|추가해줘|저장해줘))?$/u.test(text)) return 'accept';
  if (pending && offeredMemoRequest.test(text)) return 'accept';
  if (pending && unclearMemoRequest.test(text)) return 'clarify';
  return 'other';
}
export function memoSaveRequest(question, { choosing = false } = {}) {
  if (memoReply(question) === 'reject') return null;
  const raw = String(question ?? '').normalize('NFC').trim();
  // Strip a spoken filler only as a word, so it cannot change 아몬드 or 어묵.
  const text = compact(/^네\s*개/u.test(raw) ? raw : raw.replace(/^(?:응|네|예|좋아요?|그래요?|어어?|아)[\s,.!?，。！？]+/u, ''));
  // An explicit removal is not a bare product choice in an unfinished add.
  // Match command endings, not product-name words such as 얼룩제거제.
  if (/(?:삭제해|지워|제거해|빼)(?:줘요?|주세요|줄래요?|달라고요?)$/u.test(text)) return null;
  const ending = saveEnding.exec(text);
  if (!ending && !choosing) return null;
  if (ending && /^(?:그렇게해|다마)/u.test(ending[0]) && !choosing) return null;
  const changing = /^(?:바꿔|변경해)/u.test(ending?.[0] ?? '');
  let target = (ending ? text.slice(0, ending.index) : text)
    .replace(/(?:쇼핑)?메모에|여기에|수량을?/gu, '');
  if (/^(?:여기|응|네|예|좋아요?|그래요?|어어?|아)$/u.test(target)) target = '';
  const bareName = ending ? null : target;
  if (!ending) {
    target = target.replace(/(?:주세요|요)$/u, '');
    if (nonSelection.test(target)) return null;
  }
  // This service only accepts integer item counts. Punctuation normalization
  // must never turn a spoken/typed fractional count (0.5) into five items.
  if (/\d\s*[.,，]\s*\d+\s*개/u.test(raw)) return { target: 'unclear' };
  const amount = ending ? requestedQuantity.exec(target) : null;
  const quantity = amount ? (/^\d/u.test(amount[1]) ? Number(amount[1]) : koreanQuantities.indexOf(amount[1]) + 1) : null;
  if (amount) target = target.slice(0, amount.index);
  if (quantity !== null && (quantity < 1 || quantity > 99)) return { target: 'unclear' };
  if (changing && quantity === null) return null;
  const request = { quantity, each: amount?.[2] === '씩', changing };
  if (/^(?:둘다|두개다|2개다)만?$/u.test(target)) return { ...request, target: 'both' };
  if (/^(?:전부|모두|다)만?$/u.test(target)) return { ...request, target: 'all' };
  if (ordinal.test(target)) {
    const index = /^(?:첫|1)/u.test(target) ? 0 : /^(?:두|2)/u.test(target) ? 1 : 2;
    return { ...request, target: 'index', index };
  }
  if (!target || /^(?:이거|이걸|이것|이상품|이제품|그거|그걸|그것|그상품)(?:을|를|만)?$/u.test(target))
    return ending ? { ...request, target: 'default' } : null;
  const name = target.replace(/(?:만|을|를)$/u, '').toLowerCase();
  const validName = /^[\p{L}\p{N}][\p{L}\p{N}&+·-]{1,100}$/u.test(name);
  if (!validName && !ending) return null;
  return { ...request, target: validName ? 'named' : 'unclear', name,
    ...(bareName && bareName !== target ? { originalName: bareName.toLowerCase() } : {}) };
}

const productName = value => value.normalize('NFC').replace(/\s/gu, '').toLowerCase();
const spokenName = value => productName(value).replace(/[*"'“”‘’()\[\]]/gu, '');

// A completed answer can name only two of three cards. Match full registered
// names or unique aliases formed by dropping their exact brand or package size.
export function spokenMemoPair(items, answer) {
  if (items.length !== 3 || typeof answer !== 'string' || /빼고|제외|말고|추천하지|비추천|대신/u.test(answer)) return [];
  const text = spokenName(answer);
  const names = new Map(items.map(item => [item.id, spokenName(item.name)]));
  const aliases = new Map();
  for (const item of items) {
    const name = names.get(item.id), brand = spokenName(item.brand ?? ''), unit = spokenName(item.unit ?? '');
    const base = unit && name.endsWith(unit) ? name.slice(0, -unit.length) : name;
    for (const [label, includesSize] of [[name, base !== name], [base, false],
      [brand && base.startsWith(brand) ? base.slice(brand.length) : '', false]]) {
      if (label.length < 3 || [...names].some(([id, other]) => id !== item.id && other.includes(label))) continue;
      const previous = aliases.get(label);
      if (previous === undefined) aliases.set(label, { item, includesSize });
      else if (previous?.item.id !== item.id) aliases.set(label, null);
    }
  }
  const mentions = [];
  for (const [alias, entry] of aliases) {
    if (!entry) continue;
    for (let index = text.indexOf(alias); index !== -1; index = text.indexOf(alias, index + alias.length)) {
      const end = index + alias.length;
      if (entry.includesSize || !/^\d+(?:kg|mg|ml|g|l)/u.test(text.slice(end))) mentions.push({ id: entry.item.id, index, end });
    }
  }
  const matched = new Set(mentions.map(mention => mention.id));
  const connectors = /^(?:이나|나|와|과|이랑|랑|하고|또는|및|[,，])$/u;
  const joinedPair = mentions.some(first => mentions.some(second => first.id !== second.id && first.end <= second.index
    && connectors.test(text.slice(first.end, second.index))
    && !/^(?:이나|나|와|과|이랑|랑|하고|또는|및|[,，])/u.test(text.slice(second.end))));
  return matched.size === 2 && joinedPair ? items.filter(item => matched.has(item.id)).map(item => item.id) : [];
}

export function resolveMemoTargets(request, candidates, fallbackId) {
  if (request.target === 'default') return fallbackId ? [fallbackId] : candidates.length === 1 ? [candidates[0].id] : [];
  if (request.target === 'both' || request.target === 'all') {
    if (!candidates.length || (request.target === 'both' && candidates.length !== 2) || (request.quantity !== null && !request.each && candidates.length > 1)) return [];
    return candidates.map(item => item.id);
  }
  if (request.target === 'index') return candidates[request.index] ? [candidates[request.index].id] : [];
  if (request.target !== 'named') return [];
  const exact = candidates.filter(item => {
    const name = productName(item.name), unit = productName(item.unit ?? '');
    const base = unit && name.endsWith(unit) ? name.slice(0, -unit.length) : name;
    return name === request.name || base === request.name || name === request.originalName || base === request.originalName;
  });
  const matches = exact.length ? exact : candidates.filter(item => productName(item.name).includes(request.name));
  return matches.length === 1 ? [matches[0].id] : [];
}

export function explicitSelectedAdd(question) {
  return /^(?:이거|이것|이상품|이제품)(?:를|을)?(?:쇼핑)?메모에(?:한개|1개)?(?:담아줘|담아주세요|넣어줘|추가해줘|저장해줘)[.!?]*$/u
    .test(String(question ?? '').normalize('NFC').replace(/\s/gu, ''));
}

export function createMemoActions({ lookup, getMemo, setMemo, send, initialOffer = null }) {
  let offer = normalizeMemoOffer(initialOffer), generation = 0, offeredQuestion = null;
  function clear() {
    generation++;
    if (offer) send({ type: 'memo_offer_cleared', action_id: offer.action_id });
    offer = null;
  }
  function keepsOffer(text) {
    return ['accept', 'clarify'].includes(memoReply(text, { pending: true }));
  }
  function question(text, saving = false) {
    if (offer && !saving && !keepsOffer(text)) clear();
    else generation++;
    offeredQuestion = null;
  }
  async function propose(id, quantity, questionText, allowed, direct = false) {
    if (!allowed || !Number.isSafeInteger(quantity) || quantity < 1 || quantity > 99)
      return { status: 'not_allowed', message: '먼저 정확한 상품을 조회하세요.' };
    if (offer && memoReply(questionText, { pending: true }) === 'clarify')
      return { status: 'confirmation_required', message: '제안에 표시된 버튼으로 상품을 담을 수 있어요.' };
    const version = generation;
    const item = await lookup(id);
    if (version !== generation || !item) return { status: 'unavailable' };
    const existing = getMemo().find(entry => entry.product_id === id);
    if (existing) return { status: 'already_in_memo', item, quantity: existing.quantity, message: '이미 담겨 있어 기존 수량을 유지합니다.' };
    if (getMemo().length >= 50) return { status: 'full', message: '쇼핑메모가 가득 찼어요. 먼저 일부 상품을 정리해 주세요.' };
    if (memoReply(questionText) === 'reject') return { status: 'declined' };
    if (offeredQuestion === questionText && offer?.product_id !== id) return { status: 'choose_one', message: '이미 제안한 상품이 있습니다. 사용자가 하나를 선택할 때까지 다른 상품을 담지 마세요.' };
    clear();
    offer = { action_id: randomUUID(), product_id: id, quantity };
    offeredQuestion = questionText;
    send({ type: 'memo_offer', ...offer, item });
    if (direct) return confirm(questionText, true);
    return { status: 'offered', item, quantity, message: `${item.name} ${quantity}개를 쇼핑메모에 담아드릴까요?` };
  }
  async function confirm(questionText, direct = false) {
    if (!offer) return { status: 'no_offer', message: '담을 상품을 먼저 확인해 주세요.' };
    if (!direct && memoReply(questionText, { pending: true }) !== 'accept') return { status: 'confirmation_required', message: '어떤 상품을 쇼핑메모에 담을까요?' };
    const proposal = offer, version = generation;
    const item = await lookup(proposal.product_id);
    if (version !== generation || offer !== proposal || !item) return { status: 'unavailable' };
    const existing = getMemo().find(entry => entry.product_id === item.id);
    if (existing) { clear(); return { status: 'already_in_memo', item, quantity: existing.quantity }; }
    if (getMemo().length >= 50) return { status: 'full', message: '쇼핑메모가 가득 찼어요.' };
    setMemo([...getMemo(), { product_id: item.id, quantity: proposal.quantity }]);
    send({ type: 'memo_action', ...proposal, item });
    clear();
    return { status: 'added', item, quantity: proposal.quantity, message: `${item.name} ${proposal.quantity}개를 쇼핑메모에 담았어요.` };
  }
  async function save(ids, { quantity = 1, setQuantity = false } = {}) {
    if (!ids.length || !Number.isSafeInteger(quantity) || quantity < 1 || quantity > 99)
      return { status: 'not_allowed', message: '담을 상품과 수량을 확인해 주세요.' };
    const version = generation;
    const items = await Promise.all(ids.map(lookup));
    if (version !== generation || items.some((item, index) => item?.id !== ids[index])) return { status: 'unavailable', message: '담을 상품을 확인하지 못했어요.' };
    const current = getMemo();
    const existing = new Map(current.map(entry => [entry.product_id, entry.quantity]));
    const missing = items.filter(item => !existing.has(item.id));
    if (current.length + missing.length > 50) return { status: 'full', message: '쇼핑메모가 가득 찼어요. 먼저 일부 상품을 정리해 주세요.' };
    const changes = items.filter(item => !existing.has(item.id) || (setQuantity && existing.get(item.id) !== quantity));
    if (!changes.length) {
      clear();
      return { status: 'already_in_memo', items, message: items.map(item => item.name).join(', ') + ' 상품은 이미 쇼핑메모에 담겨 있어요. 기존 수량을 유지했어요.' };
    }
    const changedIds = new Set(changes.map(item => item.id));
    const batchId = changes.length > 1 ? randomUUID() : null;
    setMemo([...current.map(entry => changedIds.has(entry.product_id) ? { ...entry, quantity } : entry),
      ...missing.map(item => ({ product_id: item.id, quantity }))]);
    for (const [index, item] of changes.entries()) {
      const replacing = existing.has(item.id);
      if (offer?.product_id !== item.id || offer.quantity !== quantity) {
        clear();
        offer = { action_id: randomUUID(), product_id: item.id, quantity };
        send({ type: 'memo_offer', ...offer, item });
      }
      send({ type: 'memo_action', ...offer, item, ...(replacing ? { operation: 'set_quantity' } : {}),
        ...(batchId ? { batch_id: batchId, batch_last: index === changes.length - 1 } : {}) });
      clear();
    }
    const added = missing.map(item => item.name + ' ' + quantity + '개');
    const updated = changes.filter(item => existing.has(item.id)).map(item => item.name);
    const unchanged = items.filter(item => !changedIds.has(item.id)).map(item => item.name);
    const message = [added.length && added.join(', ') + '를 쇼핑메모에 담았어요.',
      updated.length && updated.join(', ') + ' 수량을 ' + quantity + '개로 바꿨어요.',
      unchanged.length && unchanged.join(', ') + '의 기존 수량은 유지했어요.'].filter(Boolean).join(' ');
    return { status: 'added', items, quantity, message };
  }
  return { question, propose, confirm, save, clear, invalidate() { generation++; },
    finishQuestion(text, saving = false) { if (offer && !saving && offeredQuestion !== text && !keepsOffer(text)) clear(); },
    synced() { if (offer && getMemo().some(entry => entry.product_id === offer.product_id)) clear(); },
    get pending() { return offer; } };
}
