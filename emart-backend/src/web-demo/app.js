import { createMedia, validBarcode } from './media.js';
import { conciseRecommendation } from './recommendation-copy.js';

const $ = id => document.getElementById(id);
const icons = {
  camera: '<path d="M8 6.5 9.5 4h5L16 6.5h3a2 2 0 0 1 2 2V18a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8.5a2 2 0 0 1 2-2z"/><circle cx="12" cy="13" r="3.4"/>',
  mic: '<rect x="9" y="3" width="6" height="12" rx="3"/><path d="M5.5 11v1a6.5 6.5 0 0 0 13 0v-1M12 18.5V22m-3 0h6"/>',
  close: '<path d="m6 6 12 12m0-12L6 18"/>',
  search: '<circle cx="10.5" cy="10.5" r="5.8"/><path d="m15 15 5 5"/>',
  send: '<path d="M12 20V4m-6 6 6-6 6 6"/>',
  chat: '<path d="M20 15a3 3 0 0 1-3 3h-5l-5 3v-3H6a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3h11a3 3 0 0 1 3 3zM8 9h7m-7 4h5"/>',
  pin: '<path d="M18 9c0 4-6 9-6 9S6 13 6 9a6 6 0 1 1 12 0Z"/><circle cx="12" cy="9" r="1.5"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  chevron: '<path d="m10 5 7 7-7 7"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  stop: '<rect x="7" y="7" width="10" height="10" rx="1"/>',
  package: '<path d="m12 3 8 4.5v9L12 21l-8-4.5v-9Zm0 9 8-4.5M12 12 4 7.5M12 12v9m4-11.5-8-4.5"/>',
  trash: '<path d="M4 6h16M9 6V3h6v3m3 0-1 15H7L6 6m4 4v7m4-7v7"/>',
};
function icon(name) {
  const span = document.createElement('span');
  span.className = 'line-icon';
  span.setAttribute('aria-hidden', 'true');
  span.innerHTML = '<svg width="100%" height="100%" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' + icons[name] + '</svg>';
  return span;
}
for (const node of document.querySelectorAll('[data-icon]')) node.replaceWith(icon(node.dataset.icon));

function element(tag, css, text) {
  const node = document.createElement(tag);
  if (css) node.className = css;
  if (text) node.textContent = text;
  return node;
}
function button(text, run, css = 'button') {
  const node = element('button', css, text);
  node.type = 'button';
  node.addEventListener('click', run);
  return node;
}
function labelButton(node, name, label) {
  node.replaceChildren(icon(name));
  node.setAttribute('aria-label', label);
  node.title = label;
}
function feedback(text = '') {
  $('composer-feedback').textContent = text;
  $('composer-feedback').hidden = !text;
}
let toastTimer;
function toast(text) {
  const node = $('toast');
  node.textContent = text;
  node.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { node.hidden = true; }, 2600);
}
const idPattern = /^[A-Za-z0-9_-]{1,80}$/u;
const datePattern = /^\d{4}-\d{2}-\d{2}$/u;
const money = new Intl.NumberFormat('ko-KR');
const images = new Set(['emart-item.ssgcdn.com', 'eapp-pimg.emart.com', 'sitem.ssgcdn.com', 'simage.ssgcdn.com']);
function safeLink(value) {
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && !url.username && !url.password) return url;
  } catch {}
  return null;
}
function imageUrl(item) {
  const url = safeLink(item.image_url);
  return url && images.has(url.hostname) ? url.href : '';
}
function sourceLink(value, label) {
  const url = safeLink(value);
  if (!url) return null;
  const link = element('a', '', label);
  link.href = url.href;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  return link;
}
function fetchJson(url, options) {
  return fetch(url, { credentials: 'same-origin', cache: 'no-store', redirect: 'error', ...options });
}
let sessionReady = false;
let sessionInFlight;
async function startSession() {
  if (sessionReady) return;
  sessionInFlight ??= (async () => {
    const response = await fetchJson('/demo/session');
    if (!response.ok || !(await response.json()).ok) throw new Error('이보쇼 체험 연결을 시작하지 못했어요. 잠시 후 다시 시도해 주세요.');
    sessionReady = true;
  })().finally(() => { sessionInFlight = undefined; });
  return sessionInFlight;
}
async function api(path, { data, signal, requestId, audio = false } = {}) {
  const headers = { Accept: audio ? 'audio/wav' : 'application/json' };
  if (data) headers['Content-Type'] = 'application/json';
  if (requestId) headers['X-Request-Id'] = requestId;
  const request = () => fetchJson(path, { headers, signal, method: data ? 'POST' : 'GET', body: data ? JSON.stringify(data) : undefined });
  await startSession();
  signal?.throwIfAborted();
  let response = await request();
  if (response.status === 401) {
    sessionReady = false;
    await startSession();
    response = await request();
  }
  if (response.ok) return audio ? response.arrayBuffer() : response.json();
  if (response.status === 401 || response.status === 403) throw new Error('체험 접속을 확인하지 못했어요. 이보쇼 체험 주소를 다시 열어 주세요.');
  if (response.status === 429) throw new Error('요청이 많아요. 잠시 후 다시 시도해 주세요.');
  const body = await response.json().catch(() => null);
  throw new Error(body?.error?.message || '서버 연결이 원활하지 않아요. 잠시 후 다시 시도해 주세요.');
}
function issue(error) {
  return error instanceof TypeError ? '서버에 연결하지 못했어요. 인터넷 연결을 확인해 주세요.' : error.message;
}
function saved(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; }
  catch { return fallback; }
}
function storeLocal(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); return true; }
  catch { return false; }
}
const STORE_KEY = 'iboshow.web.store';
const MEMO_KEY = 'iboshow.web.memo';
const initialStore = saved(STORE_KEY, '');
const state = {
  store: /^store-\d{3}$/u.test(initialStore) ? initialStore : 'store-001',
  stores: [],
  selected: null,
  camera: false,
  cameraChat: false,
  turns: [],
  chat: null,
  offer: null,
  offerControl: null,
  candidates: [],
  memo: new Map(),
  memoStorageFailed: false,
};
function price(item) {
  const found = item.price_observation;
  if (found?.scope === 'historical_observation' && Number.isSafeInteger(found.amount) && found.amount > 0 && datePattern.test(found.checked_on)) {
    return { amount: found.amount, label: '가격', date: found.checked_on, place: found.store_name, url: found.source_url };
  }
  const official = item.official_detail_observation;
  const native = official?.native_price;
  if (native?.store_id === state.store && native.amount > 0 && datePattern.test(native.checked_on)) {
    return { amount: native.amount, label: '가격', date: native.checked_on, place: native.store_name, url: native.share_url };
  }
  const observed = official?.price;
  if (!datePattern.test(observed?.checked_on ?? '')) return null;
  const regular = Number.isSafeInteger(observed.regular) && observed.regular > 0 ? observed.regular : null;
  const selling = !observed.maximum_discount && Number.isSafeInteger(observed.selling) && observed.selling > 0 ? observed.selling : null;
  const amount = regular ?? selling;
  return amount ? { amount, label: regular ? '정상가' : '가격', date: observed.checked_on, place: observed.store_name, url: official.source_url } : null;
}
function priceText(value) {
  return value ? value.label + ' ' + money.format(value.amount) + '원' : '가격 미확인';
}
function productImage(item, css = 'product-image') {
  const node = element('span', css);
  const url = imageUrl(item);
  const fallback = () => node.replaceChildren(icon('package'));
  if (!url) fallback();
  else {
    const img = element('img');
    img.src = url;
    img.alt = '';
    img.loading = 'lazy';
    img.addEventListener('error', fallback, { once: true });
    node.append(img);
  }
  return node;
}
function itemList(items) {
  return Array.isArray(items) ? items.filter(item => item && idPattern.test(item.id) && typeof item.name === 'string' && item.name) : [];
}
function productRow(item, action = () => openProduct(item), glyph = 'chevron') {
  const row = button('', action, 'product-row');
  const copy = element('span', 'product-main');
  const meta = [item.brand, item.unit].filter(Boolean).join(' · ');
  copy.append(element('strong', '', item.name));
  if (meta) copy.append(element('span', 'product-meta', meta));
  copy.append(element('span', 'product-price', priceText(price(item))));
  row.append(productImage(item), copy, icon(glyph));
  return row;
}
function putFacts(rows) {
  const list = element('dl', 'facts');
  for (const row of rows ?? []) {
    if (!row || typeof row.label !== 'string' || !['string', 'number'].includes(typeof row.value) || row.value === '') continue;
    const line = element('div');
    line.append(element('dt', '', row.label), element('dd', '', String(row.value)));
    list.append(line);
  }
  return list;
}
function sourceList(sources) {
  const list = element('div', 'source-links');
  for (const item of sources ?? []) {
    if (!item) continue;
    const label = [item.label, item.checked_on].filter(Boolean).join(' · ') || '상품 정보 출처';
    const link = sourceLink(item.url, label);
    if (link) list.append(link);
  }
  return list;
}
function storeQuery(extra = {}) {
  return new URLSearchParams({ store_id: state.store, ...extra });
}
function setMode() {
  const inline = state.camera && state.cameraChat;
  const hasConversation = state.selected || state.turns.length || $('messages').childElementCount;
  $('app').classList.toggle('camera', state.camera);
  $('camera-background').hidden = !state.camera;
  $('camera-controls').hidden = !state.camera || inline;
  $('composer-wrap').hidden = state.camera && !inline;
  $('welcome').hidden = state.camera || Boolean(hasConversation);
  $('conversation').hidden = !hasConversation;
  labelButton($('composer-extra'), inline ? 'close' : 'search', inline ? '글 입력 닫기' : '상품 검색');
  updateComposer();
}
function updateComposer() {
  const hasText = $('question').value.trim() !== '';
  labelButton($('composer-primary'), 'send', '보내기');
  $('composer-primary').disabled = !hasText || Boolean(state.chat);
}
function renderSelected() {
  const item = state.selected;
  const node = $('selected-product');
  node.hidden = !item;
  node.replaceChildren();
  if (item) {
    node.append(productRow(item));
    if (state.barcodeNotice) node.append(element('p', 'selection-notice', state.barcodeNotice));
  }
  setMode();
}
function selectProduct(item) {
  if (state.selected?.id !== item?.id) {
    cancelChat();
    state.offer = null;
    state.candidates = [];
    renderOfferControl();
    state.barcodeNotice = '';
  }
  state.selected = item;
  renderSelected();
}
function selectScanned(item) {
  selectProduct(item);
  state.barcodeNotice = item.identifier_match?.kind === 'official_app_sku'
    ? '읽은 번호와 공식 앱 상품번호가 일치해요.'
    : '포장 바코드와 일치하는 상품이에요.';
  renderSelected();
}
function nearBottom() {
  const area = $('chat-scroll');
  return area.scrollHeight - area.scrollTop - area.clientHeight < 72;
}
function scrollChat(force = false) {
  if (!force && !nearBottom()) return;
  requestAnimationFrame(() => { $('chat-scroll').scrollTop = $('chat-scroll').scrollHeight; });
}
function addMessage(role, text) {
  const node = element('article', 'message ' + role);
  if (role !== 'user') {
    const byline = element('div', 'message-byline');
    const avatar = element('img', 'avatar');
    avatar.src = '/demo/assets/iboshow-chat-profile.webp';
    avatar.alt = '';
    byline.append(avatar, element('span', '', '이보쇼'));
    node.append(byline);
  } else {
    node.append(element('span', 'visually-hidden', '나'));
  }
  const body = element('p', 'message-text', text);
  node.append(body);
  $('messages').append(node);
  scrollChat(true);
  return { node, body };
}
function plainText(value) {
  return value.replace(/^#{1,6}\s*/gmu, '').replace(/\*\*|__|\x60{1,3}/gu, '');
}
function cancelChat() {
  const chat = state.chat;
  if (!chat) return;
  state.chat = null;
  chat.controller.abort();
  chat.reply.node.remove();
  chat.user.node.remove();
  state.turns = state.turns.filter(turn => turn !== chat.turn);
  setMode();
}
function renderOfferControl() {
  state.offerControl?.remove();
  state.offerControl = null;
  const offer = state.offer;
  if (!offer) return;
  const actions = element('div', 'message-actions');
  actions.append(button('쇼핑메모에 담기', () => {
    if (state.offer?.action_id === offer.action_id && !state.chat) void ask('쇼핑메모에 담아줘');
  }, 'button primary'));
  $('messages').append(actions);
  state.offerControl = actions;
}
function displayEvents(events) {
  const panel = [...events].reverse().find(event => event.type === 'panel');
  const products = [...events].reverse().find(event => event.type === 'products');
  const shownItems = itemList(panel?.items?.length ? panel.items : products?.items).slice(0, 12);
  if (panel || shownItems.length) {
    const box = element('section', 'answer-panel');
    if (panel?.title) box.append(element('h3', '', panel.title));
    else box.append(element('h3', '', '찾은 상품'));
    const legacyPairingIntro = panel?.kind === 'recommendations' && panel.text?.trim() === '이 상품과 함께 쓰기 좋은 조합이에요.';
    if (panel?.text && !legacyPairingIntro) box.append(element('p', 'status-copy', panel.text));
    if (panel?.rows?.length) box.append(putFacts(panel.rows));
    if (shownItems.length) {
      const list = element('div', 'product-list');
      list.append(...shownItems.map(item => productRow(item)));
      box.append(list);
    }
    if (panel?.notice) box.append(element('p', 'status-copy', panel.notice));
    const sources = sourceList(panel?.sources);
    if (sources.childElementCount) box.append(sources);
    $('messages').append(box);
  }
  if (events.some(event => event.type === 'barcode_request')) {
    const actions = element('div', 'message-actions');
    actions.append(button('바코드 비추기', () => media.startCamera(), 'button primary'));
    $('messages').append(actions);
  }
  const memoChanges = [];
  for (const event of events) {
    switch (event.type) {
      case 'memo_candidates':
        if (Array.isArray(event.product_ids)) {
          state.candidates = [...new Set(event.product_ids.filter(id => typeof id === 'string' && idPattern.test(id)))].slice(0, 3);
        }
        break;
      case 'memo_offer':
        if (validOffer(event)) state.offer = event;
        break;
      case 'memo_offer_cleared':
        if (state.offer?.action_id === event.action_id) state.offer = null;
        break;
      case 'memo_action':
        if (validOffer(event) && event.item?.id === event.product_id) memoChanges.push(event);
        break;
    }
  }
  if (memoChanges.length) {
    for (const change of memoChanges) putMemo(change.item, change.quantity, change.operation === 'set_quantity', false);
    persistMemo();
  }
  renderOfferControl();
}
function validOffer(event) {
  return typeof event.action_id === 'string' && /^[A-Za-z0-9-]{1,80}$/u.test(event.action_id)
    && idPattern.test(event.product_id) && Number.isSafeInteger(event.quantity) && event.quantity >= 1 && event.quantity <= 99;
}
async function ask(value, voiceSignal) {
  const question = value.trim().normalize('NFC');
  if (!question || question.length > 500 || state.chat) return null;
  feedback();
  const history = state.turns.slice(-4).flatMap(turn => [
    { role: 'user', text: turn.question.slice(0, 600) },
    { role: 'assistant', text: turn.answer.slice(0, 600) },
  ]).filter(turn => turn.text).slice(-8);
  const controller = new AbortController();
  const abort = () => controller.abort();
  voiceSignal?.addEventListener('abort', abort, { once: true });
  const turn = { question, answer: '' };
  state.turns.push(turn);
  if (state.turns.length > 24) state.turns.shift();
  setMode();
  const user = addMessage('user', question);
  const reply = addMessage('assistant', '확인하고 있어요…');
  const chat = { controller, user, reply, turn };
  state.chat = chat;
  updateComposer();
  const { action_id, product_id, quantity } = state.offer ?? {};
  const data = {
    question, history, store_id: state.store, voc_consent: false,
    shopping_memo: [...state.memo.values()].map(entry => ({ product_id: entry.item.id, quantity: entry.quantity })),
    ...(state.selected ? { selected_id: state.selected.id } : {}),
    ...(state.offer ? { memo_offer: { action_id, product_id, quantity } } : {}),
    ...(state.candidates.length ? { memo_candidates: state.candidates } : {}),
  };
  try {
    const result = await api('/v1/chat', { data, signal: controller.signal, requestId: crypto.randomUUID() });
    if (state.chat !== chat || controller.signal.aborted) return null;
    if (!result.answer?.trim()) throw new Error('답변이 비어 있어요. 다시 물어봐 주세요.');
    turn.answer = conciseRecommendation(result.answer, question, result.events);
    reply.body.textContent = plainText(turn.answer);
    displayEvents(Array.isArray(result.events) ? result.events.filter(Boolean) : []);
    scrollChat(true);
    return reply.body.textContent;
  } catch (error) {
    if (state.chat !== chat) return null;
    state.turns = state.turns.filter(entry => entry !== turn);
    if (controller.signal.aborted) {
      reply.node.remove();
      user.node.remove();
      return null;
    }
    reply.node.classList.add('error');
    reply.body.textContent = issue(error);
    const retry = button('다시 보내기', () => {
      if (state.chat) return;
      user.node.remove();
      reply.node.remove();
      void ask(question);
    });
    const actions = element('div', 'message-actions');
    actions.append(retry);
    reply.node.append(actions);
    scrollChat(true);
    return null;
  } finally {
    if (state.chat === chat) {
      state.chat = null;
      updateComposer();
    }
    voiceSignal?.removeEventListener('abort', abort);
  }
}

const search = { query: '', next: null, request: null, store: '' };
async function searchProducts(more = false) {
  const query = more ? search.query : $('search-query').value.trim();
  const status = $('search-status');
  const results = $('search-results');
  const next = $('search-more');
  if (!more) {
    search.request?.abort();
    search.query = query;
    search.store = state.store;
    search.next = null;
    results.replaceChildren();
  }
  if (!query) {
    status.textContent = '상품 이름으로 검색해 보세요.';
    next.hidden = true;
    return;
  }
  if (more && (search.request || search.next == null)) return;
  const request = new AbortController();
  search.request = request;
  status.textContent = '상품을 찾고 있어요…';
  next.disabled = true;
  try {
    const page = await api('/v1/products?' + storeQuery({ q: query, limit: 20, offset: more ? search.next : 0 }), { signal: request.signal });
    if (search.request !== request || request.signal.aborted) return;
    const items = itemList(page.items);
    results.append(...items.map(item => productRow(item)));
    status.textContent = page.total ? '검색 결과 ' + money.format(page.total) + '개' : '찾은 상품이 없어요. 상품명이나 브랜드를 바꿔 검색해 보세요.';
    search.next = Number.isSafeInteger(page.next_offset) ? page.next_offset : null;
    next.hidden = search.next === null;
  } catch (error) {
    if (!request.signal.aborted) status.textContent = issue(error);
  } finally {
    if (search.request === request) {
      search.request = null;
      next.disabled = false;
    }
  }
}
function showSheet(id, { keepVoice = false } = {}) {
  if (!keepVoice) media.stopVoice();
  const dialog = $(id);
  if (!dialog.open) dialog.showModal();
}
function closeSheets() {
  for (const node of [...document.querySelectorAll('dialog[open]')].reverse()) node.close();
}
function openSearch() {
  showSheet('search-sheet');
  if (search.query && search.store !== state.store) void searchProducts();
}
$('search-form').addEventListener('submit', event => {
  event.preventDefault();
  void searchProducts();
});
$('search-more').addEventListener('click', () => { void searchProducts(true); });

let detail;
function currentDetail(entry) {
  return detail === entry && !entry.controller.signal.aborted && $('detail-sheet').open;
}
async function openProduct(item) {
  selectProduct(item);
  detail?.controller.abort();
  detail = { controller: new AbortController(), item, tab: 'details', reviews: null, ready: false };
  const entry = detail;
  showSheet('detail-sheet');
  $('detail-scroll').scrollTop = 0;
  renderDetail(entry);
  try {
    const product = await api('/v1/products/' + encodeURIComponent(item.id) + '?' + storeQuery(), { signal: entry.controller.signal });
    if (!currentDetail(entry)) return;
    if (product.id !== item.id) throw new Error('상품 정보를 확인하지 못했어요.');
    entry.item = product;
    entry.ready = true;
    if (state.selected?.id === product.id) selectProduct(product);
    renderDetail(entry);
  } catch (error) {
    if (!currentDetail(entry)) return;
    entry.error = issue(error);
    renderDetail(entry);
  }
}
function renderDetail(entry) {
  const item = entry.item;
  const main = $('detail-scroll');
  $('detail-actions').hidden = !entry.ready;
  $('detail-memo').textContent = state.memo.has(item.id) ? '쇼핑메모에 담김' : '쇼핑메모에 담기';
  $('detail-memo').disabled = state.memo.has(item.id);
  main.replaceChildren(productImage(item, 'detail-media'));
  const summary = element('section', 'detail-summary');
  const brand = [item.brand, item.category].filter(Boolean).join(' · ');
  if (brand) summary.append(element('p', 'product-meta', brand));
  const observed = price(item);
  summary.append(element('h3', '', item.name), element('p', 'detail-price', priceText(observed)));
  if (observed) {
    const origin = [observed.place, observed.date + ' 확인'].filter(Boolean).join(' · ');
    const source = sourceLink(observed.url, origin);
    const label = element('p', 'detail-price-source');
    label.append(source || document.createTextNode(origin));
    summary.append(label);
  }
  if (state.stores.some(store => store.id === state.store)) {
    summary.append(element('p', 'detail-price-source', currentStoreName() + ' 현재 가격·재고 미확인'));
  }
  main.append(summary);
  if (entry.error) {
    const body = element('div', 'detail-content');
    body.append(element('p', 'status-copy', entry.error), button('다시 시도', () => { void openProduct(item); }));
    main.append(body);
    return;
  }
  if (!entry.ready) {
    main.append(element('p', 'detail-content status-copy', '상품 정보를 불러오고 있어요…'));
    return;
  }
  const tabs = element('div', 'detail-tabs');
  const tabsByKey = new Map();
  const body = element('div', 'detail-content');
  for (const [key, label] of [['details', '상세정보'], ['reviews', '리뷰']]) {
    const tab = button(label, () => {
      entry.tab = key;
      for (const [id, control] of tabsByKey) control.setAttribute('aria-pressed', String(id === entry.tab));
      renderDetailContent(entry, body);
    }, 'detail-tab');
    tab.setAttribute('aria-pressed', String(entry.tab === key));
    tabsByKey.set(key, tab);
    tabs.append(tab);
  }
  main.append(tabs, body);
  renderDetailContent(entry, body);
}
function renderDetailContent(entry, body) {
  body.replaceChildren();
  if (entry.tab === 'details') {
    const item = entry.item;
    const observation = item.official_detail_observation;
    const fields = [
      { label: '브랜드', value: item.brand },
      { label: '규격', value: item.unit },
      { label: '분류', value: item.category },
      { label: '바코드', value: item.barcode_observation ? item.barcode : observation?.package_barcode?.code },
    ];
    const details = putFacts(fields);
    if (details.childElementCount) body.append(details);
    const benefits = Array.isArray(observation?.benefits) ? observation.benefits : [];
    if (benefits.length) body.append(element('p', 'status-copy', '수집 시점에 확인된 혜택 · ' + benefits.join(' · ')));
    const sources = sourceList([{ label: '공식 앱 상품 정보', url: observation?.source_url, checked_on: observation?.checked_on }]);
    if (sources.childElementCount) body.append(sources);
    return;
  }
  if (!entry.reviews) {
    body.append(element('p', 'status-copy', '리뷰를 불러오고 있어요…'));
    if (!entry.reviewPromise) {
      entry.reviewPromise = api('/v1/products/' + encodeURIComponent(entry.item.id) + '/reviews?' + storeQuery(), { signal: entry.controller.signal })
        .then(reviews => { entry.reviews = reviews; })
        .catch(error => { entry.reviews = { error: issue(error) }; })
        .finally(() => {
          entry.reviewPromise = null;
          if (currentDetail(entry) && entry.tab === 'reviews') renderDetailContent(entry, body);
        });
    }
    return;
  }
  const review = entry.reviews;
  if (review.error) {
    body.append(element('p', 'status-copy', review.error), button('다시 시도', () => {
      entry.reviews = null;
      renderDetailContent(entry, body);
    }));
    return;
  }
  const stats = review.official_app_aggregate ?? review.source;
  if (stats) {
    const metric = [
      Number.isFinite(stats.rating_average) ? '평점 ' + stats.rating_average + '/5' : '',
      Number.isSafeInteger(stats.total_review_count) ? '전체 후기 ' + money.format(stats.total_review_count) + '건' : '',
    ].filter(Boolean).join(' · ');
    if (metric) body.append(element('p', '', metric));
  }
  if (review.message) body.append(element('p', 'status-copy', review.message));
  for (const item of review.items ?? []) {
    const row = element('article', 'review-row');
    const meta = [item.published_on, Number.isFinite(item.rating) ? '평점 ' + item.rating + '/5' : ''].filter(Boolean).join(' · ');
    if (meta) row.append(element('small', '', meta));
    if (item.summary) row.append(element('p', '', item.summary));
    body.append(row);
  }
  const sources = sourceList([
    review.source ? { ...review.source, label: '구매 후기 출처' } : null,
    review.official_app_aggregate ? { ...review.official_app_aggregate, label: '이마트 앱 만족도·후기 수' } : null,
  ]);
  if (sources.childElementCount) body.append(sources);
}
$('detail-memo').addEventListener('click', () => {
  if (!detail?.ready) return;
  if (putMemo(detail.item)) {
    $('detail-memo').disabled = true;
    $('detail-memo').textContent = '쇼핑메모에 담김';
  } else {
    $('detail-memo').textContent = '메모 최대 50개';
  }
});
$('detail-ask').addEventListener('click', () => {
  if (!detail?.ready) return;
  selectProduct(detail.item);
  closeSheets();
  focusQuestion();
});
$('detail-sheet').addEventListener('close', () => {
  if (!$('detail-sheet').open) detail?.controller.abort();
});

function restoreMemo() {
  const entries = saved(MEMO_KEY, []);
  if (!Array.isArray(entries)) return;
  for (const entry of entries.slice(0, 50)) {
    if (!itemList([entry?.item]).length || !Number.isSafeInteger(entry.quantity) || entry.quantity < 1 || entry.quantity > 99) continue;
    state.memo.set(entry.item.id, { item: entry.item, quantity: entry.quantity, checked: entry.checked === true });
  }
}
function persistMemo() {
  state.memoStorageFailed = !storeLocal(MEMO_KEY, [...state.memo.values()]);
  renderMemo();
}
function putMemo(item, quantity = 1, replace = false, commit = true) {
  if (!itemList([item]).length) return false;
  const previous = state.memo.get(item.id);
  if (previous) {
    if (replace) state.memo.set(item.id, { ...previous, quantity, item });
  } else {
    if (state.memo.size >= 50) return false;
    state.memo = new Map([[item.id, { item, quantity, checked: false }], ...state.memo]);
  }
  if (commit) {
    persistMemo();
    if (state.memoStorageFailed) feedback('기기 저장이 차단되어 이번 화면에서만 메모를 유지해요.');
  }
  return true;
}
function renderMemo() {
  const count = $('memo-count');
  count.hidden = !state.memo.size;
  count.textContent = String(state.memo.size);
  $('memo-button').setAttribute('aria-label', state.memo.size ? '쇼핑메모 ' + state.memo.size + '개' : '쇼핑메모');
  $('memo-storage-status').hidden = !state.memoStorageFailed;
  $('memo-storage-status').textContent = state.memoStorageFailed ? '기기 저장이 차단되어 이번 화면에서만 메모를 유지해요.' : '';
  $('memo-actions').hidden = ![...state.memo.values()].some(entry => entry.checked);
  const root = $('memo-items');
  root.replaceChildren();
  if (!state.memo.size) {
    root.append(element('p', 'status-copy', '아직 담긴 상품이 없어요.'));
    return;
  }
  const list = element('div', 'memo-list');
  for (const entry of state.memo.values()) {
    const { item } = entry;
    const row = element('div', 'memo-row' + (entry.checked ? ' completed' : ''));
    const done = element('input');
    done.type = 'checkbox';
    done.checked = entry.checked;
    done.setAttribute('aria-label', item.name + ' 구매 완료');
    done.addEventListener('change', () => { entry.checked = done.checked; persistMemo(); });
    const quantity = element('input', 'quantity');
    quantity.type = 'number';
    quantity.min = '1';
    quantity.max = '99';
    quantity.inputMode = 'numeric';
    quantity.value = String(entry.quantity);
    quantity.setAttribute('aria-label', item.name + ' 수량');
    quantity.addEventListener('change', () => {
      const value = quantity.valueAsNumber;
      if (Number.isSafeInteger(value) && value >= 1 && value <= 99) {
        entry.quantity = value;
        persistMemo();
      } else {
        quantity.value = String(entry.quantity);
        toast('수량을 1~99개로 입력해 주세요.');
      }
    });
    const remove = button('', () => { state.memo.delete(item.id); persistMemo(); }, 'icon-button');
    labelButton(remove, 'trash', item.name + ' 삭제');
    row.append(done, productRow(item), quantity, remove);
    list.append(row);
  }
  root.append(list);
}
function openMemo() {
  media.stopCamera();
  renderMemo();
  showSheet('memo-sheet');
}
let memoSearch;
async function searchMemo() {
  memoSearch?.abort();
  const request = new AbortController();
  memoSearch = request;
  const query = $('memo-query').value.trim();
  const box = $('memo-results');
  box.hidden = !query;
  box.replaceChildren();
  if (!query) return;
  box.append(element('p', 'status-copy', '상품을 찾고 있어요…'));
  try {
    const result = await api('/v1/products?' + storeQuery({ q: query, limit: 5 }), { signal: request.signal });
    if (memoSearch !== request || request.signal.aborted) return;
    const items = itemList(result.items);
    box.replaceChildren();
    if (!items.length) box.append(element('p', 'status-copy', '찾은 상품이 없어요.'));
    for (const item of items) {
      const row = productRow(item, () => {
        if (putMemo(item)) {
          box.hidden = true;
          $('memo-query').value = '';
        } else {
          box.replaceChildren(element('p', 'status-copy', '쇼핑메모는 50개까지 담을 수 있어요.'));
        }
      }, 'check');
      if (state.memo.has(item.id)) row.disabled = true;
      box.append(row);
    }
  } catch (error) {
    if (!request.signal.aborted) box.replaceChildren(element('p', 'status-copy', issue(error)));
  }
}
$('memo-form').addEventListener('submit', event => { event.preventDefault(); void searchMemo(); });
$('memo-clear-completed').addEventListener('click', () => {
  for (const [id, entry] of state.memo) if (entry.checked) state.memo.delete(id);
  persistMemo();
});
$('memo-sheet').addEventListener('close', () => { if (!$('memo-sheet').open) memoSearch?.abort(); });
$('search-sheet').addEventListener('close', () => { if (!$('search-sheet').open) search.request?.abort(); });

function currentStoreName() {
  return state.stores.find(store => store.id === state.store)?.name ?? '점포 선택';
}
let storeLoading;
async function loadStores() {
  if (state.stores.length) return;
  storeLoading ??= (async () => {
    const result = await api('/v1/stores');
    state.stores = result.items.filter(store => /^store-\d{3}$/u.test(store.id) && typeof store.name === 'string');
    if (state.stores.length && !state.stores.some(store => store.id === state.store)) state.store = state.stores[0].id;
    $('store-name').textContent = currentStoreName();
  })().finally(() => { storeLoading = null; });
  return storeLoading;
}
async function chooseStore() {
  showSheet('store-sheet');
  const box = $('stores');
  box.replaceChildren(element('p', 'status-copy', '점포를 불러오고 있어요…'));
  try {
    await loadStores();
    box.replaceChildren();
    for (const store of state.stores) {
      const row = button(store.name, () => {
        if (state.store !== store.id) {
          cancelChat();
          state.store = store.id;
          if (!storeLocal(STORE_KEY, store.id)) feedback('기기 저장이 차단되어 이번 화면에서만 점포를 유지해요.');
          $('store-name').textContent = currentStoreName();
          renderSelected();
          renderMemo();
        }
        $('store-sheet').close();
      }, 'store-row');
      row.setAttribute('aria-pressed', String(state.store === store.id));
      if (state.store === store.id) row.append(icon('check'));
      box.append(row);
    }
  } catch (error) {
    box.replaceChildren(element('p', 'status-copy', issue(error)), button('다시 시도', chooseStore));
  }
}
function focusQuestion() {
  if (state.camera) state.cameraChat = true;
  media.stopVoice();
  setMode();
  $('question').focus();
}
function closeCameraChat() {
  media.stopVoice();
  state.cameraChat = false;
  $('question').blur();
  setMode();
  $('camera-chat').focus({ preventScroll: true });
}
const media = createMedia({
  $,
  api,
  issue,
  getStore: () => state.store,
  getSelection: () => state.selected?.id,
  dialogOpen: () => Boolean(document.querySelector('dialog[open]')),
  scanningAllowed: () => state.camera && !state.cameraChat && !state.selected && !state.chat,
  canListen: () => state.camera && !state.cameraChat && !document.querySelector('dialog[open]') && !state.chat,
  cameraMode(on) {
    state.camera = on;
    state.cameraChat = false;
    setMode();
  },
  barcodeSelected: selectScanned,
  ask,
  feedback,
  labelButton,
});
$('home-button').addEventListener('click', () => {
  media.stopCamera();
  cancelChat();
  state.selected = null;
  state.barcodeNotice = '';
  state.turns = [];
  state.offer = null;
  state.offerControl = null;
  state.candidates = [];
  $('messages').replaceChildren();
  $('question').value = '';
  feedback();
  renderSelected();
});
$('store-button').addEventListener('click', chooseStore);
$('memo-button').addEventListener('click', openMemo);
$('composer-extra').addEventListener('click', () => {
  if (state.cameraChat) closeCameraChat();
  else openSearch();
});
$('camera-chat').addEventListener('click', focusQuestion);
$('close-camera').addEventListener('click', () => media.stopCamera());
$('rescan').addEventListener('click', () => {
  media.stopVoice();
  selectProduct(null);
  media.rescan();
});
$('retry-camera').addEventListener('click', () => media.startCamera());
$('manual-barcode').addEventListener('click', () => {
  $('barcode-query').value = '';
  $('barcode-status').textContent = '';
  showSheet('barcode-sheet');
  $('barcode-query').focus();
});
let manualRequest;
$('barcode-form').addEventListener('submit', async event => {
  event.preventDefault();
  const code = validBarcode($('barcode-query').value.trim());
  const status = $('barcode-status');
  if (!code) {
    status.textContent = '포장에 적힌 8자리, 12자리, 13자리 또는 14자리 번호를 확인해 주세요.';
    return;
  }
  manualRequest?.abort();
  manualRequest = new AbortController();
  const current = manualRequest;
  status.textContent = '읽는 중…';
  try {
    const item = await media.lookupBarcode(code, current.signal);
    if (current.signal.aborted) return;
    if (!item) {
      status.textContent = '이 번호와 일치하는 등록 상품을 찾지 못했어요.';
      return;
    }
    selectScanned(item);
    $('barcode-sheet').close();
    media.barcodeDone();
  } catch (error) {
    if (!current.signal.aborted) status.textContent = issue(error);
  }
});
$('barcode-sheet').addEventListener('close', () => { if (!$('barcode-sheet').open) manualRequest?.abort(); });
$('camera-mic').addEventListener('click', () => media.toggleVoice(true));
$('composer-mic').addEventListener('click', () => media.toggleVoice(false));
$('question').addEventListener('input', updateComposer);
$('question').addEventListener('focus', () => media.stopVoice());
$('composer').addEventListener('submit', event => {
  event.preventDefault();
  const input = $('question');
  const value = input.value.trim();
  if (!value) return;
  if (state.chat) return;
  media.stopVoice();
  input.value = '';
  input.blur();
  updateComposer();
  void ask(value);
});
for (const card of document.querySelectorAll('[data-question]')) {
  card.addEventListener('click', () => {
    $('question').value = card.dataset.question;
    updateComposer();
    focusQuestion();
  });
}
for (const close of document.querySelectorAll('[data-dismiss]')) {
  close.addEventListener('click', () => close.closest('dialog').close());
}
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || document.querySelector('dialog[open]')) return;
  if (state.cameraChat) closeCameraChat();
  else if (state.camera) media.stopCamera();
});
function leave() {
  media.stopCamera();
  cancelChat();
  manualRequest?.abort();
  $('barcode-status').textContent = '';
}
document.addEventListener('visibilitychange', () => { if (document.hidden) leave(); });
window.addEventListener('pagehide', leave);
restoreMemo();
renderMemo();
setMode();
void loadStores().catch(() => {});
