import { randomUUID } from 'node:crypto';

// Only pass records produced by createDiagnosticLogger. No provider objects.
export function createDiagnosticStore({ url, key, fetchImpl = fetch, timeoutMs = 5000, warn = () => console.warn('Diagnostic persistence failed; stdout logs remain available') }) {
  const endpoint = new URL('/rest/v1/live_diagnostics', url);
  let queue = [], running = null;
  async function request(target, options = {}) {
    const response = await fetchImpl(target, { ...options, signal: AbortSignal.timeout(timeoutMs), headers: {
      apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', ...options.headers } });
    if (!response.ok) throw new Error('Diagnostic storage unavailable');
    return response;
  }
  async function drain() {
    while (queue.length) {
      const batch = queue.splice(0, 50);
      let saved = false;
      for (let attempt = 0; attempt < 2 && !saved; attempt++) {
        try { await request(endpoint, { method: 'POST', headers: { Prefer: 'resolution=ignore-duplicates,return=minimal' }, body: JSON.stringify(batch) }); saved = true; }
        catch { /* Retry once with stable primary keys; never interrupt live. */ }
      }
      if (!saved) warn();
    }
  }
  function flush() {
    if (!running) running = drain().finally(() => { running = null; if (queue.length) void flush(); });
    return running;
  }
  async function readPage(target, limit, remainingBytes) {
    const response = await request(target);
    const reader = response.body.getReader();
    const chunks = [];
    let size = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > remainingBytes) throw new Error('Diagnostic response too large');
        chunks.push(value);
      }
    } finally { await reader.cancel().catch(() => {}); }
    const rows = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!Array.isArray(rows) || rows.length > limit) throw new Error('Invalid diagnostic response');
    return { rows, size };
  }
  return {
    enqueue(record) {
      if (queue.length >= 500) { warn(); return; }
      queue.push({ id: randomUUID(), recorded_at: record.recorded_at, session_id: record.session_id ?? null, event: record.event, payload: record });
      void flush();
    },
    flush,
    async list({ hours, limit, session_id }) {
      const target = new URL(endpoint);
      target.searchParams.set('select', 'id,recorded_at,payload');
      target.searchParams.set('recorded_at', `gte.${new Date(Date.now() - hours * 3600000).toISOString()}`);
      target.searchParams.set('order', 'recorded_at.desc,id.desc');
      if (session_id) target.searchParams.set('session_id', `eq.${session_id}`);

      const rows = [];
      let remainingBytes = 8_000_000;
      while (rows.length <= limit) {
        // Supabase can cap one response at 1,000 rows even for a higher requested limit.
        const pageLimit = Math.min(500, limit + 1 - rows.length);
        target.searchParams.set('limit', String(pageLimit));
        const page = await readPage(target, pageLimit, remainingBytes);
        remainingBytes -= page.size;
        rows.push(...page.rows);
        if (page.rows.length < pageLimit || rows.length > limit) break;

        // Preserve database timestamp precision and use the primary key to break ties.
        // Unlike offsets, the cursor remains stable if new events arrive during this read.
        const { id, recorded_at } = page.rows.at(-1);
        if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id) ||
            !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(recorded_at)) {
          throw new Error('Invalid diagnostic cursor');
        }
        target.searchParams.set('or', `(recorded_at.lt.${recorded_at},and(recorded_at.eq.${recorded_at},id.lt.${id}))`);
      }
      return {
        items: rows.slice(0, limit).map(row => ({ ...row.payload, id: row.id, recorded_at: row.recorded_at })),
        hours, limit, truncated: rows.length > limit,
      };
    },
  };
}
