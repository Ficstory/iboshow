import { VOC_CATEGORIES, redactVocPii } from './voc.mjs';

const columns = 'id,session_id,store_id,consent_version,category,summary,quote,recorded_at,model_extracted,source,verification_status';
const keys = columns.split(',');
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const maxAgeHours = 30 * 24;
function validRecord(record) {
  return record && typeof record === 'object' && !Array.isArray(record) && Object.keys(record).length === keys.length
    && Object.keys(record).every(key => keys.includes(key)) && uuid.test(record.id) && uuid.test(record.session_id)
    && /^store-00[1-3]$/.test(record.store_id) && record.consent_version === 'voc-v1' && VOC_CATEGORIES.includes(record.category)
    && ['summary', 'quote'].every(key => typeof record[key] === 'string' && record[key].trim()
      && record[key].length <= (key === 'summary' ? 300 : 500) && redactVocPii(record[key]) === record[key]
      && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(record[key]))
    && typeof record.recorded_at === 'string' && Number.isFinite(Date.parse(record.recorded_at))
    && record.model_extracted === true && record.source === 'ai_conversation' && record.verification_status === 'model_inference';
}

/** Server-only adapter. Expired rows are physically purged before every valid
 * collection/read; with no traffic deletion waits until the next such operation.
 */
export function createVocStore({ url, key, fetchImpl = fetch, timeoutMs = 5000, now = Date.now,
  warn = () => console.warn('VOC persistence unavailable') }) {
  const endpoint = new URL('/rest/v1/customer_voc', url);
  const purgeEndpoint = new URL('/rest/v1/rpc/purge_expired_customer_voc', url);
  if (typeof key !== 'string' || !key || !Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 30_000) throw new TypeError('Invalid VOC storage configuration');
  const reportFailure = () => { try { warn(); } catch {} };
  async function request(target, options = {}) {
    try {
      const response = await fetchImpl(target, { ...options, signal: AbortSignal.timeout(timeoutMs), headers: {
        apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', ...options.headers,
      } });
      if (!response.ok) throw new Error('VOC storage unavailable');
      return response;
    } catch { throw new Error('VOC storage unavailable'); }
  }
  async function purgeExpired() {
    await request(purgeEndpoint, { method: 'POST', body: '{}' });
  }
  return {
    async insert(record) {
      if (!validRecord(record) || Date.parse(record.recorded_at) < now() - maxAgeHours * 3600000) return false;
      try { await purgeExpired(); } catch { reportFailure(); return false; }
      const body = JSON.stringify(record);
      for (let attempt = 0; attempt < 2; attempt++) {
        try { await request(endpoint, { method: 'POST', headers: { Prefer: 'resolution=ignore-duplicates,return=minimal' }, body }); return true; }
        catch { /* Stable primary key makes a retry safe after an ambiguous failure. */ }
      }
      reportFailure(); return false;
    },
    async list({ hours = 24, limit = 100, category = null } = {}) {
      if (!Number.isSafeInteger(hours) || hours < 1 || hours > maxAgeHours || !Number.isSafeInteger(limit) || limit < 1 || limit > 1000
        || (category !== null && !VOC_CATEGORIES.includes(category))) throw new TypeError('Invalid VOC list parameters');
      await purgeExpired();
      const target = new URL(endpoint);
      target.searchParams.set('select', columns);
      target.searchParams.set('recorded_at', `gte.${new Date(now() - hours * 3600000).toISOString()}`);
      target.searchParams.set('order', 'recorded_at.desc,id.desc');
      target.searchParams.set('limit', String(limit));
      if (category) target.searchParams.set('category', `eq.${category}`);
      const response = await request(target);
      const reader = response.body?.getReader();
      if (!reader) throw new Error('Invalid VOC response');
      const chunks = []; let bytes = 0;
      try {
        while (true) { const { done, value } = await reader.read(); if (done) break; bytes += value.length;
          if (bytes > 4_000_000) throw new Error('VOC response too large'); chunks.push(value); }
      } finally { await reader.cancel().catch(() => {}); }
      let rows;
      try { rows = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw new Error('Invalid VOC response'); }
      if (!Array.isArray(rows) || rows.length > limit || rows.some(row => !validRecord(row))) throw new Error('Invalid VOC response');
      // Enforce the cutoff locally as well if an upstream ignores filters.
      const cutoff = now() - hours * 3600000;
      const items = rows.filter(row => Date.parse(row.recorded_at) >= cutoff && Date.parse(row.recorded_at) <= now()
        && (!category || row.category === category));
      return { items, hours, limit, category, truncated: rows.length === limit, retention_days: 30 };
    },
  };
}
