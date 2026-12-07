import { createHash, randomBytes, createCipheriv, createDecipheriv } from 'node:crypto';

// Transport tickets contain provider state, never transcripts. They are encrypted,
// short lived, sent in a header (not a logged URL), and require the usual app auth.
export function createResumeTickets(secret, now = Date.now) {
  const key = createHash('sha256').update('iboshow-resume-v1\0' + secret).digest();
  return {
    seal(data) {
      const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', key, iv);
      const body = Buffer.concat([cipher.update(JSON.stringify({ ...data, expires: now() + 120000 })), cipher.final()]);
      return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64url');
    },
    open(token) {
      try {
        if (typeof token !== 'string' || token.length > 12000 || !/^[\w-]+$/.test(token)) return null;
        const data = Buffer.from(token, 'base64url');
        const cipher = createDecipheriv('aes-256-gcm', key, data.subarray(0, 12));
        cipher.setAuthTag(data.subarray(12, 28));
        const value = JSON.parse(Buffer.concat([cipher.update(data.subarray(28)), cipher.final()]).toString('utf8'));
        return value.expires > now() && value.expires <= now() + 120000 ? value : null;
      } catch { return null; }
    },
  };
}

// Limits are rates, not lifetime counters. Long sessions retain backpressure and
// burst protection without exhausting a one-minute allowance forever.
export function createRateWindow(now = Date.now) {
  let started = now(); const totals = new Map();
  return (key, amount, maximum) => {
    if (now() - started >= 60000) { started = now(); totals.clear(); }
    const next = (totals.get(key) || 0) + amount; totals.set(key, next);
    return next <= maximum;
  };
}

export function rememberBounded(set, value, maximum = 512) {
  set.add(value);
  while (set.size > maximum) set.delete(set.values().next().value);
}

export function createLeaseClient(config, fetchImpl = fetch) {
  return async (action, sessionId, ownerId, option = false) => {
    const args = { p_session_id: sessionId, p_owner_id: ownerId };
    if (action === 'claim') args.p_resume = option;
    if (action === 'release_owned') args.p_resumable = option;
    const response = await fetchImpl(`${config.supabaseUrl}/rest/v1/rpc/${action}_live_session`, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(5000),
      headers: { apikey: config.supabaseKey, Authorization: `Bearer ${config.supabaseKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(args),
    });
    if (!response.ok) throw new Error('lease unavailable');
    return (await response.text()) === 'true';
  };
}
