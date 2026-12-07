import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { ApiError } from './catalog.mjs';

const cookieName = 'iboshow_web';
const lifetime = 12 * 60 * 60;
const mime = { html: 'text/html', js: 'text/javascript', css: 'text/css', png: 'image/png', webp: 'image/webp', jpg: 'image/jpeg', svg: 'image/svg+xml', woff2: 'font/woff2', ttf: 'font/ttf', txt: 'text/plain' };
const allowed = /^(?:\/v1\/(?:stores|chat|voice\/(?:transcribe|speech))|\/v1\/products(?:\/[A-Za-z0-9_-]{1,80}(?:\/reviews)?)?)$/u;
const policy = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data: https:; font-src 'self'; connect-src 'self'; media-src 'self' blob:; worker-src 'self' blob:; base-uri 'none'; frame-ancestors 'none'; form-action 'self'";

function sameOrigin(req, secure) {
  if (req.headers['sec-fetch-site'] === 'cross-site' || req.headers['sec-fetch-site'] === 'same-site') return false;
  const origin = req.headers.origin;
  if (!origin) return true;
  try { const url = new URL(origin); return url.origin === `${secure ? 'https:' : 'http:'}//${req.headers.host}`; }
  catch { return false; }
}

/** Cookie grants only the public demonstration APIs, never diagnostics or VOC. */
export function createWebDemoAccess({ token, enabled = false, secure = true, now = Date.now }) {
  if (enabled && token.length < 32) throw new Error('Web demo requires an existing strong server token');
  const signature = value => createHmac('sha256', token).update('iboshow-web-v1:' + value).digest('base64url');
  function valid(req) {
    if (!enabled || !sameOrigin(req, secure)) return false;
    const value = (req.headers.cookie ?? '').split(';').map(s => s.trim()).find(s => s.startsWith(cookieName + '='))?.slice(cookieName.length + 1);
    if (!value || value.length > 160) return false;
    const [expires, nonce, mac, extra] = value.split('.');
    if (extra || !/^\d{10,13}$/u.test(expires ?? '') || !/^[a-f0-9]{32}$/u.test(nonce ?? '') || !/^[A-Za-z0-9_-]{43}$/u.test(mac ?? '')) return false;
    const expiry = Number(expires), current = Math.floor(now() / 1000);
    if (expiry <= current || expiry > current + lifetime) return false;
    return timingSafeEqual(Buffer.from(mac), Buffer.from(signature(expires + '.' + nonce)));
  }
  let windowStart = now(), requests = 0, active = 0;
  return {
    authorized(req, pathname) { return allowed.test(pathname) && valid(req); },
    beginRequest() {
      const current = now();
      if (current - windowStart >= 60000) { windowStart = current; requests = 0; }
      if (requests >= 30 || active >= 2) throw new ApiError(429, 'WEB_DEMO_BUSY', '시연 요청이 많아요. 잠시 후 다시 시도해 주세요.');
      requests++; active++;
      let done = false;
      return () => { if (!done) { done = true; active--; } };
    },
    async serve(req, res, url) {
      if (!enabled || !(url.pathname === '/demo' || url.pathname.startsWith('/demo/'))) return false;
      if (req.method !== 'GET') throw new ApiError(405, 'METHOD_NOT_ALLOWED', 'GET 요청만 지원합니다.');
      const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
        'Content-Security-Policy': policy, 'Permissions-Policy': 'camera=(self), microphone=(self), geolocation=()' };
      if (url.pathname === '/demo/session') {
        if (!sameOrigin(req, secure)) throw new ApiError(403, 'WEB_ORIGIN_DENIED', '이보쇼 시연 페이지에서 다시 접속해 주세요.');
        const value = Math.floor(now() / 1000 + lifetime) + '.' + randomBytes(16).toString('hex');
        res.writeHead(200, { ...headers, 'Content-Type': 'application/json; charset=utf-8',
          'Set-Cookie': `${cookieName}=${value}.${signature(value)}; Path=/; Max-Age=${lifetime}; HttpOnly; SameSite=Strict${secure ? '; Secure' : ''}` });
        res.end(JSON.stringify({ ok: true })); return true;
      }
      if (url.pathname === '/demo') { res.writeHead(302, { ...headers, Location: '/demo/' }); res.end(); return true; }
      const file = url.pathname.slice('/demo/'.length) || 'index.html';
      if (!/^[A-Za-z0-9_./-]+$/u.test(file) || file.split('/').some(part => !part || part.startsWith('.'))) throw new ApiError(404, 'NOT_FOUND', '파일을 찾을 수 없습니다.');
      const type = mime[file.split('.').at(-1)];
      if (!type) throw new ApiError(404, 'NOT_FOUND', '파일을 찾을 수 없습니다.');
      let body;
      try { body = await readFile(new URL('./web-demo/' + file, import.meta.url)); }
      catch { throw new ApiError(404, 'NOT_FOUND', '파일을 찾을 수 없습니다.'); }
      res.writeHead(200, { ...headers, 'Content-Type': type.startsWith('text/') ? type + '; charset=utf-8' : type });
      res.end(body); return true;
    },
  };
}
