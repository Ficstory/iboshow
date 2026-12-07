import { readFile } from 'node:fs/promises';
import { matchesProductTypeQuery } from './product-kind.mjs';

export const normalizeText = value => value.normalize('NFC').replace(/\s/gu, '').toLowerCase();
const preparedCategory = /밀\s*키트|간편\s*식(?!사)|가공\s*식품/gu;
export const catalogPreparedCategory = value => normalizeText(value.match(preparedCategory)?.[0] ?? '');

export function catalogPreparedScope(text, brands) {
  const category = catalogPreparedCategory(text);
  if (!category) return null;
  const normalized = normalizeText(text.replace(preparedCategory, ' '));
  const brand = brands.find(name => normalized.includes(normalizeText(name)));
  return { kind: 'category', q: [brand, category].filter(Boolean).join(' '), category, ...(brand ? { brand } : {}) };
}

const neck = /목살|목심/u;
const belly = /삼겹살/u;
const beef = /한우|소고기|쇠고기|소불고기|소갈비|우삼겹|차돌박이|립아이|척아이롤/u;
const pork = /돼지|한돈|청정돈|돈(?:등갈비|목살|목심|앞다리|뒷다리)|삼겹살|항정살/u;
const chicken = /닭(?:고기|가슴살|안심|다리|윗날개|날개|윙|근위|볶음탕|백숙|[()\s]|$)|토종닭|영계/u;
const meatCategory = /^(?:정육(?:[\/·]계란(?:류)?)?|축산(?:물)?|육류)$/u;
const preparedDish = /(?:미역국|국밥|곰탕|설렁탕|찌개|카레|짜장|만두|육포|소시지|돈까스|돈가스)(?!용)/u;
const preparedMeat = /계란|달걀|유정란|구운란|반숙란|메추리알|리얼바|가슴살볼|가슴살꼬치|가슴살한입큐브|가슴살스테이크|가슴살찹스테이크|샐러드|치킨맛|데리야끼|숯불|직화|훈제|그릴드|블랙페퍼|제육볶음|오돌뼈볶음/u;
const meatTerms = new Map([
  ['고기', 'meat'], ['정육', 'meat'],
  ['소고기', 'beef'], ['쇠고기', 'beef'],
  ['돼지고기', 'pork'], ['돼지', 'pork'], ['닭고기', 'chicken'],
  ['목살', 'neck'], ['목심', 'neck'], ['돼지목살', 'pork_neck'], ['돼지목심', 'pork_neck'],
  ['돈목살', 'pork_neck'], ['돈목심', 'pork_neck'],
  ['삼겹살', 'belly'],
]);
export const catalogMeatModifierPattern = '국내산|수입산|호주산|미국산|스페인산|스페인|냉동|냉장|대패|칼집';
const compoundMeat = new RegExp(`^((?:(?:${catalogMeatModifierPattern}))+?)(${[...meatTerms.keys()].sort((a, b) => b.length - a.length).join('|')})$`, 'u');

function searchTerms(query) {
  return query.replace(preparedCategory, token => ` ${normalizeText(token)} `)
    .replace(/5k\s*프라이스/giu, ' 5k프라이스 ')
    .trim().split(/\s+/u).filter(Boolean).map(normalizeText).flatMap(term => {
      // Split complete modifier + meat phrases, preserving every restriction.
      // Do not split prepared-food names such as 대패삼겹살김치찌개.
      const compound = compoundMeat.exec(term);
      return compound ? [...compound[1].match(new RegExp(catalogMeatModifierPattern, 'gu')), compound[2]] : [term];
    });
}

export function isCatalogMeatQuery(query) {
  return hasMeatTerms(searchTerms(query));
}

function hasMeatTerms(terms) {
  return terms.some(term => meatTerms.has(term)) && !terms.some(term => preparedDish.test(term));
}

function matchesMeat(type, category, name, aliases) {
  if (!meatCategory.test(category) || preparedDish.test(name) || preparedMeat.test(name)) return false;
  const identity = [name, ...aliases.map(normalizeText)].join(' ');
  const cattle = beef.test(identity);
  const pig = !cattle && pork.test(identity);
  if (type === 'beef') return cattle;
  if (type === 'pork') return pig;
  if (type === 'chicken') return chicken.test(identity);
  if (type === 'neck') return neck.test(identity);
  if (type === 'pork_neck') return pig && neck.test(identity);
  if (type === 'belly') return belly.test(identity);
  return cattle || pig || chicken.test(identity) || /목살|목심|다짐육|갈비|오리/u.test(identity);
}

export function catalogQueryPredicate(query) {
  const terms = searchTerms(query);
  if (!terms.length) return () => true;
  const meatQuery = hasMeatTerms(terms);
  return item => {
    if (normalizeText(query) === normalizeText(item.name)) return true;
    const category = normalizeText(item.category ?? '');
    const name = normalizeText(item.name);
    const text = normalizeText([item.name, item.brand, item.unit, item.category, ...(item.aliases ?? [])].join(' '));
    return terms.every(term => {
      const meatType = meatQuery && meatTerms.get(term);
      if (meatType) return matchesMeat(meatType, category, name, item.aliases ?? []);
      if (term === '밀키트') return category.includes('밀키트') || name.includes('밀키트');
      if (term === '간편식') return category.includes('간편식') || name.includes('간편식');
      // The public field snapshot uses a combined prepared-food aisle.
      if (term === '가공식품') return /가공식품|밀키트|간편식/u.test(category);
      return text.includes(term) && matchesProductTypeQuery(item, term);
    });
  };
}

export class ApiError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}
export function page(items, total, options, source) {
  return { items, total, limit: options.limit, offset: options.offset,
    next_offset: options.offset + items.length < total ? options.offset + items.length : null,
    data_source: source, is_demo: true };
}
// Compatibility export for existing callers. The former seed is never loaded.
export async function createDemoAdapter() {
  const { createSourceBackedAdapter } = await import('./source-backed-catalog.mjs');
  return createSourceBackedAdapter();
}

const fields = ['id', 'name', 'price', 'original', 'image_asset', 'image_url', 'brand', 'category', 'unit', 'location', 'stock', 'flyer', 'is_demo'];
function safeItem(p) {
  if (!p || typeof p !== 'object' || !['id', 'name', 'brand', 'category', 'unit', 'location'].every(k => typeof p[k] === 'string')
    || !['price', 'original'].every(k => Number.isSafeInteger(p[k]) && p[k] >= 0)
    || !Array.isArray(p.stock) || !p.stock.length || !p.stock.every(n => Number.isSafeInteger(n) && n >= 0)
    || typeof p.flyer !== 'boolean' || p.is_demo !== true
    || !(p.image_asset === null || typeof p.image_asset === 'string')
    || !(p.image_url === null || (typeof p.image_url === 'string' && /^https:\/\//.test(p.image_url)))) {
    throw new ApiError(502, 'UPSTREAM_INVALID_RESPONSE', '상품 데이터 형식이 올바르지 않습니다.');
  }
  return Object.fromEntries(fields.map(k => [k, p[k]]));
}
export function createSupabaseAdapter({ url, key, timeoutMs = 5000, fetchImpl = fetch }) {
  const root = new URL(url);
  if (root.protocol !== 'https:' || root.username || root.password || root.search || root.hash || root.pathname !== '/') throw new Error('SUPABASE_URL must be an HTTPS origin');
  async function request(path, body) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(new URL(`/rest/v1/${path}`, root), {
        method: body ? 'POST' : 'GET', redirect: 'error', signal: controller.signal,
        headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      if (!response.ok) throw new ApiError(502, 'UPSTREAM_UNAVAILABLE', '상품 서버에 연결할 수 없습니다.');
      // Bound upstream payloads and never forward raw database messages or credentials.
      if (Number(response.headers.get('content-length') ?? 0) > 2_000_000) throw new Error('oversize');
      const reader = response.body.getReader();
      const chunks = []; let size = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > 2_000_000) { await reader.cancel(); throw new Error('oversize'); }
        chunks.push(value);
      }
      return JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch (error) {
      if (controller.signal.aborted) throw new ApiError(504, 'UPSTREAM_TIMEOUT', '상품 서버 응답 시간이 초과되었습니다.');
      if (error instanceof ApiError) throw error;
      throw new ApiError(502, 'UPSTREAM_INVALID_RESPONSE', '상품 서버 응답을 처리할 수 없습니다.');
    } finally { clearTimeout(timer); }
  }
  return {
    source: 'supabase',
    async stores() {
      const result = await request('stores?select=id,name&order=id.asc');
      if (!Array.isArray(result) || !result.length || result.length > 100 || result.some(s => !/^store-\d{3}$/.test(s.id) || typeof s.name !== 'string')
        || new Set(result.map(s => s.id)).size !== result.length) throw new ApiError(502, 'UPSTREAM_INVALID_RESPONSE', '점포 데이터 형식이 올바르지 않습니다.');
      return result.map(s => ({ id: s.id, name: s.name })).sort((a, b) => a.id.localeCompare(b.id));
    },
    async products(options) {
      const result = await request('rpc/catalog_products', {
        p_store_id: options.store_id, p_q: normalizeText(options.q), p_sort: options.sort,
        p_available_only: options.available_only, p_flyer_only: options.flyer_only,
        p_limit: options.limit, p_offset: options.offset, p_id: options.id ?? null,
      });
      if (!result || !Array.isArray(result.items) || !Number.isSafeInteger(result.total) || result.total < 0
        || result.items.length !== Math.min(options.limit, Math.max(0, result.total - options.offset))) throw new ApiError(502, 'UPSTREAM_INVALID_RESPONSE', '상품 목록 형식이 올바르지 않습니다.');
      return page(result.items.map(safeItem), result.total, options, 'supabase');
    },
  };
}
