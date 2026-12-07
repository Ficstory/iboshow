import { createServer } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { readFile } from 'node:fs/promises';
import { ApiError, createDemoAdapter, createSupabaseAdapter } from './catalog.mjs';
import { attachLive, liveConfigFromEnv } from './live.mjs';
import { createSourceBackedAdapter } from './source-backed-catalog.mjs';
import { withCommonSearch } from './common-search-service.mjs';
import { withFieldCatalog } from './field-catalog.mjs';
import { createDiagnosticLogger } from './diagnostics.mjs';
import { createDiagnosticStore } from './diagnostic-store.mjs';
import { createVocStore } from './voc-store.mjs';
import { withOfficialAppCatalog } from './official-app-catalog.mjs';
import { withOfficialDetailCatalog } from './official-detail-catalog.mjs';
import { withCustomerCatalog } from './customer-catalog.mjs';
import { createPurchaseHistory } from './purchase-history.mjs';
import { createProductReviews } from './product-reviews.mjs';
import { productReviewAnswer } from './review-answer.mjs';
import { answerChat, readChatRequest, textChatFromEnv } from './text-chat.mjs';
import { answerVoice, createVoiceRequests, validRequestId, voiceChainFromEnv, voiceTimeout } from './voice-chain.mjs';
import { createWebDemoAccess } from './web-demo-access.mjs';

function integer(value, fallback, min, max, label) {
  if (value === null || value === undefined || value === '') return fallback;
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) < min || Number(value) > max) throw new ApiError(400, 'INVALID_PARAMETER', `${label} 값이 올바르지 않습니다.`);
  return Number(value);
}
function boolean(value, label) {
  if (value === null) return false;
  if (!['true', 'false'].includes(value)) throw new ApiError(400, 'INVALID_PARAMETER', `${label}은 true 또는 false여야 합니다.`);
  return value === 'true';
}
function parameters(params, detail = false) {
  const allowed = detail ? ['store_id'] : ['q', 'store_id', 'sort', 'available_only', 'flyer_only', 'limit', 'offset'];
  for (const key of params.keys()) if (!allowed.includes(key) || params.getAll(key).length !== 1) throw new ApiError(400, 'INVALID_PARAMETER', '지원하지 않거나 중복된 검색 조건입니다.');
  const q = (params.get('q') ?? '').normalize('NFC');
  const store_id = params.get('store_id') ?? 'store-001';
  const sort = params.get('sort') ?? 'recommended';
  if (q.length > 100 || /[\u0000-\u001f]/.test(q) || !/^store-\d{3}$/.test(store_id) || !['recommended', 'price_asc', 'price_desc'].includes(sort)) throw new ApiError(400, 'INVALID_PARAMETER', '검색어·점포·정렬 조건을 확인해 주세요.');
  return { q, store_id, sort, available_only: boolean(params.get('available_only'), 'available_only'),
    flyer_only: boolean(params.get('flyer_only'), 'flyer_only'), limit: integer(params.get('limit'), 20, 1, 100, 'limit'), offset: integer(params.get('offset'), 0, 0, 100000, 'offset') };
}
export function configFromEnv(env = process.env) {
  const source = env.DATA_SOURCE || 'demo';
  if (!['demo', 'supabase'].includes(source)) throw new Error('DATA_SOURCE must be demo or supabase');
  const token = env.DEMO_API_TOKEN || '';
  if ((env.NODE_ENV === 'production' || env.K_SERVICE) && token.length < 32) throw new Error('Production requires DEMO_API_TOKEN of at least 32 characters');
  if (source === 'supabase' && (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY)) throw new Error('Supabase server configuration is incomplete');
  return { source, token, host: env.HOST || (env.K_SERVICE ? '0.0.0.0' : '127.0.0.1'),
    port: integer(env.PORT, 8080, 1, 65535, 'PORT'), url: env.SUPABASE_URL, key: env.SUPABASE_SERVICE_ROLE_KEY,
    timeoutMs: integer(env.UPSTREAM_TIMEOUT_MS, 5000, 100, 30000, 'UPSTREAM_TIMEOUT_MS') };
}
export function createApp({ adapter, token = '', live = null, textChat = null, voiceChain = null, localReply = null, webDemo = false, webDemoSecure = true, liveDependencies = {}, diagnostics = null, vocStore = null, purchaseHistory = createPurchaseHistory(), productReviews = createProductReviews() }) {
  const voiceRequests = createVoiceRequests();
  const webAccess = createWebDemoAccess({ token, enabled: webDemo, secure: webDemoSecure });
  adapter = withCommonSearch(withOfficialDetailCatalog(withOfficialAppCatalog(withCustomerCatalog(adapter))));
  const server = createServer(async (req, res) => {
    const respond = (status, value, extra = {}) => {
      if (res.destroyed) return;
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff', ...extra });
      res.end(JSON.stringify(value));
    };
    try {
      if ((req.url?.length ?? 0) > 2048) throw new ApiError(414, 'URI_TOO_LONG', '요청 주소가 너무 깁니다.');
      const url = new URL(req.url, 'http://localhost');
      if (await webAccess.serve(req, res, url)) return;
      const isChat = url.pathname === '/v1/chat';
      const voiceKind = /^\/v1\/voice\/(transcribe|speech|cancel)$/u.exec(url.pathname)?.[1];
      const method = isChat || voiceKind ? 'POST' : 'GET';
      if (req.method !== method) { respond(405, { error: { code: 'METHOD_NOT_ALLOWED', message: method + ' 요청만 지원합니다.' } }, { Allow: method }); return; }
      if (url.pathname === '/health') { respond(200, { status: 'ok', data_source: adapter.source, is_demo: true, data_policy: 'verified_prices_demo_stock' }); return; }
      const assets = { '/dashboard': ['dashboard.html', 'text/html'], '/dashboard.css': ['dashboard.css', 'text/css'], '/dashboard.js': ['dashboard.js', 'text/javascript'] };
      if (Object.hasOwn(assets, url.pathname)) {
        const [file, mime] = assets[url.pathname];
        const body = await readFile(new URL(file, import.meta.url));
        res.writeHead(200, { 'Content-Type': mime.startsWith('text/') ? `${mime}; charset=utf-8` : mime, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
          'Referrer-Policy': 'no-referrer', 'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; frame-ancestors 'none'; form-action 'self'" });
        res.end(body); return;
      }
      if (url.pathname === '/v1/diagnostics' && !token) throw new ApiError(503, 'DIAGNOSTICS_UNAVAILABLE', '진단 인증이 설정되지 않았습니다.');
      if (url.pathname === '/v1/voc' && !token) throw new ApiError(503, 'VOC_UNAVAILABLE', 'VOC 인증이 설정되지 않았습니다.');
      if (isChat && token.length < 32) throw new ApiError(503, 'CHAT_UNAVAILABLE', '일반 AI 채팅 인증을 설정해 주세요.');
      if (voiceKind && token.length < 32) throw new ApiError(503, 'VOICE_UNAVAILABLE', '음성 서비스 인증을 설정해 주세요.');
      let browserRequest = false;
      if (token) {
        const supplied = Buffer.from(req.headers.authorization ?? '');
        const expected = Buffer.from(`Bearer ${token}`);
        const bearerAuthorized = supplied.length === expected.length && timingSafeEqual(supplied, expected);
        browserRequest = !bearerAuthorized && webAccess.authorized(req, url.pathname);
        if (!bearerAuthorized && !browserRequest) {
          respond(401, { error: { code: 'UNAUTHORIZED', message: '카탈로그 접근 토큰이 필요합니다.' } }, { 'WWW-Authenticate': 'Bearer' }); return;
        }
      }
      if (browserRequest && req.method === 'POST') {
        const release = webAccess.beginRequest();
        res.once('finish', release); res.once('close', release);
      }
      if (voiceKind) {
        if (!voiceChain) throw new ApiError(503, 'VOICE_UNAVAILABLE', '음성 서비스 연결을 준비 중이에요.');
        if (url.search) throw new ApiError(400, 'INVALID_PARAMETER', '음성 요청 주소를 확인해 주세요.');
        const controller = new AbortController();
        res.once('close', () => controller.abort());
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(voiceTimeout(voiceKind))]);
        const result = await answerVoice(req, voiceKind, { config: voiceChain, adapter, signal, requests: voiceRequests });
        if (res.destroyed) return;
        if (voiceKind !== 'speech') respond(200, result);
        else {
          res.writeHead(200, { 'Content-Type': 'audio/wav', 'Content-Length': result.length,
            'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
          res.end(result);
        }
        return;
      }
      if (isChat) {
        if (!textChat && !localReply) throw new ApiError(503, 'CHAT_UNAVAILABLE', '일반 AI 채팅 연결을 준비 중이에요.');
        if (url.search) throw new ApiError(400, 'INVALID_PARAMETER', '채팅 요청 주소를 확인해 주세요.');
        const requestId = req.headers['x-request-id'];
        if (requestId !== undefined && !validRequestId(requestId)) throw new ApiError(400, 'INVALID_PARAMETER', '요청 식별자를 확인해 주세요.');
        const body = await readChatRequest(req);
        if (browserRequest && (body.customer_id != null || body.voc_consent === true))
          throw new ApiError(403, 'WEB_SCOPE_DENIED', '웹 시연에서는 고객 기록과 의견 수집을 사용하지 않습니다.');
        const controller = new AbortController();
        res.once('close', () => controller.abort());
        const registration = voiceRequests.register(requestId);
        try {
          const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(30000), ...(registration ? [registration.signal] : [])]);
          signal.throwIfAborted();
          const result = localReply ? await localReply(body, adapter) : await answerChat(body, { config: textChat, adapter, purchaseHistory, vocStore: browserRequest ? null : vocStore, signal });
          if (!res.destroyed) respond(200, result);
        } finally { registration?.finish(); }
        return;
      }
      if (url.pathname === '/v1/voc') {
        for (const key of url.searchParams.keys()) if (!['hours', 'limit', 'category'].includes(key) || url.searchParams.getAll(key).length !== 1)
          throw new ApiError(400, 'INVALID_PARAMETER', 'VOC 조회 조건을 확인해 주세요.');
        const hours = integer(url.searchParams.get('hours'), 168, 1, 720, 'hours');
        const limit = integer(url.searchParams.get('limit'), 500, 1, 500, 'limit');
        const category = url.searchParams.get('category');
        if (category !== null && !['complaint', 'suggestion', 'praise'].includes(category)) throw new ApiError(400, 'INVALID_PARAMETER', 'VOC 유형을 확인해 주세요.');
        if (!vocStore) throw new ApiError(503, 'VOC_UNAVAILABLE', 'VOC 저장소가 설정되지 않았습니다.');
        try { respond(200, await vocStore.list({ hours, limit, category })); }
        catch { throw new ApiError(503, 'VOC_UNAVAILABLE', 'VOC 저장소를 조회할 수 없습니다.'); }
        return;
      }
      const receiptRoute = /^\/v1\/demo-customers\/(customer-demo-\d{3})\/(receipts|purchase-summary)(?:\/(receipt-demo-[A-Za-z0-9-]+))?$/.exec(url.pathname);
      if (url.pathname === '/v1/demo-customers' || receiptRoute) {
        const allowed = receiptRoute?.[2] === 'receipts' && !receiptRoute[3] ? ['limit', 'offset'] : [];
        for (const key of url.searchParams.keys()) if (!allowed.includes(key) || url.searchParams.getAll(key).length !== 1)
          throw new ApiError(400, 'INVALID_PARAMETER', '영수증 조회 조건을 확인해 주세요.');
        if (!receiptRoute) respond(200, purchaseHistory.customers());
        else if (receiptRoute[2] === 'purchase-summary') {
          if (receiptRoute[3]) throw new ApiError(404, 'NOT_FOUND', '경로를 찾을 수 없습니다.');
          respond(200, purchaseHistory.summary(receiptRoute[1]));
        } else if (receiptRoute[3]) respond(200, purchaseHistory.receipt(receiptRoute[1], receiptRoute[3]));
        else respond(200, purchaseHistory.list(receiptRoute[1], {
          limit: integer(url.searchParams.get('limit'), 20, 1, 100, 'limit'),
          offset: integer(url.searchParams.get('offset'), 0, 0, 100000, 'offset'),
        }));
        return;
      }
      if (url.pathname === '/v1/diagnostics') {
        for (const key of url.searchParams.keys()) if (!['hours', 'limit', 'session_id'].includes(key) || url.searchParams.getAll(key).length !== 1) throw new ApiError(400, 'INVALID_PARAMETER', '진단 조회 조건을 확인해 주세요.');
        const hours = integer(url.searchParams.get('hours'), 24, 1, 168, 'hours');
        const limit = integer(url.searchParams.get('limit'), 2000, 1, 2000, 'limit');
        const session_id = url.searchParams.get('session_id');
        if (session_id !== null && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(session_id)) throw new ApiError(400, 'INVALID_PARAMETER', '세션 ID를 확인해 주세요.');
        if (!diagnostics) throw new ApiError(503, 'DIAGNOSTICS_UNAVAILABLE', '진단 저장소가 설정되지 않았습니다.');
        try { respond(200, await diagnostics.list({ hours, limit, session_id })); }
        catch { throw new ApiError(503, 'DIAGNOSTICS_UNAVAILABLE', '진단 저장소를 조회할 수 없습니다.'); }
        return;
      }
      if (url.pathname === '/v1/stores') {
        if (url.searchParams.size) throw new ApiError(400, 'INVALID_PARAMETER', '점포 목록에는 검색 조건을 사용할 수 없습니다.');
        respond(200, { items: await adapter.stores(), data_source: adapter.source, is_demo: true, data_policy: 'verified_prices_demo_stock' }); return;
      }
      const reviewRoute = /^\/v1\/products\/([a-zA-Z0-9_-]{1,80})\/reviews$/.exec(url.pathname);
      const detail = /^\/v1\/products\/([a-zA-Z0-9_-]{1,80})$/.exec(url.pathname) ?? reviewRoute;
      if (url.pathname !== '/v1/products' && !detail) throw new ApiError(404, 'NOT_FOUND', '경로를 찾을 수 없습니다.');
      const options = parameters(url.searchParams, Boolean(detail));
      const stores = await adapter.stores();
      if (!stores.some(s => s.id === options.store_id)) throw new ApiError(400, 'INVALID_STORE', '지원하지 않는 점포입니다.');
      if (detail) Object.assign(options, { id: detail[1], limit: 1, offset: 0 });
      const result = await adapter.products(options);
      if (result.items.some(p => p.stock.length !== stores.length)) throw new ApiError(502, 'UPSTREAM_INVALID_RESPONSE', '점포별 재고 형식이 올바르지 않습니다.');
      if (detail && result.items.some(p => p.id !== detail[1])) throw new ApiError(502, 'UPSTREAM_INVALID_RESPONSE', '상품 식별자가 일치하지 않습니다.');
      if (detail && !result.items.length) throw new ApiError(404, 'PRODUCT_NOT_FOUND', '상품을 찾을 수 없습니다.');
      respond(200, reviewRoute ? productReviewAnswer(result.items[0], productReviews).response : detail ? result.items[0] : result);
    } catch (error) {
      const known = error instanceof ApiError;
      const close = known && error.code === 'VOICE_TIMEOUT' && !req.complete;
      respond(known ? error.status : 500, { error: { code: known ? error.code : 'INTERNAL_ERROR', message: known ? error.message : '요청을 처리할 수 없습니다.' } },
        close ? { Connection: 'close' } : {});
    }
  });
  server.live = attachLive(server, { adapter, token, config: live, vocStore, purchaseHistory, ...liveDependencies });
  return server;
}
export async function start(env = process.env) {
  const config = configFromEnv(env);
  const adapter = createSourceBackedAdapter();
  const diagnostics = config.source === 'supabase' ? createDiagnosticStore(config) : null;
  const vocStore = config.source === 'supabase' ? createVocStore(config) : null;
  const diagnosticWrite = line => { console.log(line); diagnostics?.enqueue(JSON.parse(line)); };
  const server = createApp({ adapter, token: config.token, diagnostics, vocStore, textChat: textChatFromEnv(env, config.token),
    webDemo: env.WEB_DEMO_ENABLED === 'true', webDemoSecure: env.NODE_ENV === 'production' || Boolean(env.K_SERVICE),
    voiceChain: voiceChainFromEnv(env, config.token),
    live: liveConfigFromEnv(env, config.token), liveDependencies: { diagnosticWrite } });
  server.requestTimeout = 10000;
  server.headersTimeout = 10000;
  server.keepAliveTimeout = 5000;
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(config.port, config.host, resolve); });
  console.log(`Catalog server listening on ${config.host}:${config.port}; source=${adapter.source}; source-backed identities and dated observations`);
  createDiagnosticLogger(diagnosticWrite)('diagnostics_ready');
  const stop = () => { server.live.close(); void diagnostics?.flush(); server.close(); setTimeout(() => process.exit(0), 10000).unref(); };
  process.once('SIGTERM', stop); process.once('SIGINT', stop);
  return server;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  start().catch(() => { console.error('Server startup failed. Check environment configuration; no credentials are logged.'); process.exitCode = 1; });
}
