import { WebSocket } from 'ws';

// Keeps the app socket and assistant state alive while Gemini replaces a socket.
// Never replays microphone audio or a submitted question after an uncertain send.
export function createConversationChannel({ connect, setup, receive, status, started, failed, checkpoint, diagnose = () => {},
  initialHandle = null, setupTimeoutMs = 10000, retryMs = [1000, 2000, 4000] }) {
  let socket, ready = false, disposed = false, everReady = false, handle = initialHandle;
  let timer, reconnectTimer, goAwayTimer, stableTimer, attempts = 0, generation = 0;
  function clear() { clearTimeout(timer); clearTimeout(goAwayTimer); clearTimeout(stableTimer); }
  function detach() {
    clear(); ready = false; generation++;
    const previous = socket; socket = null;
    previous?.terminate();
  }
  function fail(reason) { if (disposed) return; dispose(); failed(reason); }
  function retry(reason, code = 0) {
    if (disposed || reconnectTimer) return;
    diagnose('provider_reconnecting', { reason, close_code: code, resumable: !!handle });
    detach();
    if (!handle || attempts >= retryMs.length) { fail(reason); return; }
    status('reconnecting');
    const delay = reason === 'provider_goaway' ? 0 : retryMs[attempts]; attempts++;
    reconnectTimer = setTimeout(() => { reconnectTimer = null; open(); }, delay);
  }
  function send(message) {
    if (disposed) return false;
    // A checkpoint can predate an in-flight tool. Never replay a result against
    // a different provider generation; the user can repeat the interrupted turn.
    if (!ready) return false;
    return write(message);
  }
  function write(message) {
    const current = socket;
    if (!current || current.readyState !== WebSocket.OPEN) return false;
    const body = JSON.stringify(message);
    if (current.bufferedAmount + Buffer.byteLength(body) > 256 * 1024) { fail('backpressure'); return false; }
    try { current.send(body, error => { if (error && current === socket) retry('connection_error'); }); return true; }
    catch { retry('connection_error'); return false; }
  }
  function open() {
    if (disposed) return;
    const epoch = ++generation; let current;
    try { current = connect(); } catch { retry('provider_error'); return; }
    socket = current;
    const active = () => !disposed && generation === epoch && socket === current;
    timer = setTimeout(() => { if (active()) retry('setup_timeout'); }, setupTimeoutMs);
    current.on('error', () => { if (active()) retry('provider_error'); });
    current.on('close', code => { if (active()) {
      diagnose('provider_closed', { reason: 'provider_closed', close_code: code });
      if ([1007, 1008].includes(code)) fail('provider_error'); else retry('provider_closed', code);
    } });
    current.on('open', () => {
      if (!active()) { current.terminate(); return; }
      const message = setup();
      message.setup.contextWindowCompression = { slidingWindow: {} };
      message.setup.sessionResumption = handle ? { handle } : {};
      write(message);
    });
    current.on('message', raw => {
      if (!active()) return;
      let message;
      try { message = JSON.parse(raw.toString('utf8')); } catch { fail('provider_error'); return; }
      if (!message || typeof message !== 'object' || Array.isArray(message)) { fail('provider_error'); return; }
      if (message.error) {
        const code = Number(message.error.code) || 0;
        diagnose('provider_closed', { reason: 'provider_error', provider_code: code });
        if (code >= 500) retry('provider_error'); else fail('provider_error');
        return;
      }
      const update = message.sessionResumptionUpdate;
      if (update?.resumable === true && typeof update.newHandle === 'string' && update.newHandle.length <= 4096) {
        handle = update.newHandle; checkpoint(handle);
      }
      if (message.setupComplete !== undefined) {
        if (ready) { fail('provider_error'); return; }
        ready = true; clearTimeout(timer);
        if (!everReady) { everReady = true; started(); } else status('connected');
        stableTimer = setTimeout(() => { attempts = 0; }, 60000);
      }
      if (message.goAway) {
        // Wait for a safe checkpoint/turn end, with the provider deadline as fallback.
        const seconds = Number.parseFloat(message.goAway.timeLeft);
        clearTimeout(goAwayTimer);
        goAwayTimer = setTimeout(() => retry('provider_goaway'), Math.max(0, Math.min(10000, (Number.isFinite(seconds) ? seconds * 1000 : 1000) - 500)));
      }
      if (!ready) return;
      receive(message, raw.length);
      if (message.serverContent?.turnComplete && goAwayTimer && handle) retry('provider_goaway');
    });
  }
  function dispose() { disposed = true; clearTimeout(reconnectTimer); reconnectTimer = null; detach(); }
  return { open, send, dispose, get ready() { return ready; }, get handle() { return handle; } };
}
