import { WebSocket } from 'ws';
import { makeVisionSetup } from './vision.mjs';
import { createRateWindow } from './continuous.mjs';

// A lazy camera-only connection. No microphone is routed here and no generated
// audio/transcript leaves this module. The parent reservation bounds its lifetime.
export function createObservationChannel({ connect, model, storeId, receive, failed, consume, diagnose = () => {}, setupTimeoutMs = 10000, continuous = false }) {
  let socket = null, ready = false, disposed = false, timer, queue = [];
  let connections = 0;
  const rate = createRateWindow();
  let metrics = {};
  function stop(reason = 'camera_paused') {
    if (socket) diagnose('vision_provider_summary', { ...metrics, setup_ready: ready, reason });
    clearTimeout(timer); ready = false; queue = [];
    const previous = socket; socket = null;
    if (previous && previous.readyState !== WebSocket.CLOSED) previous.terminate();
  }
  function fail(reason) { stop(reason); if (!disposed) failed(reason); }
  function write(message) {
    if (!socket || socket.readyState !== WebSocket.OPEN) return false;
    const current = socket, body = JSON.stringify(message);
    if (current.bufferedAmount + Buffer.byteLength(body) > 256 * 1024) { fail('backpressure'); return false; }
    try { current.send(body, error => { if (error && socket === current) fail('connection_error'); }); metrics.sent_messages++; return true; }
    catch { fail('connection_error'); return false; }
  }
  function open() {
    // At most one automatic recovery and bounded reopen toggles per app session.
    if (continuous ? !rate('connections', 1, 6) : ++connections > 6) { fail('rate_limit'); return; }
    let current;
    try { current = connect(); } catch { fail('provider_error'); return; }
    socket = current; const connectedAt = Date.now();
    metrics = { sent_messages: 0, received_messages: 0, tool_call_count: 0, audio_output_bytes: 0, output_transcript_chars: 0, turn_complete: false, generation_complete: false };
    timer = setTimeout(() => { if (socket === current) fail('setup_timeout'); }, setupTimeoutMs);
    current.on('error', () => { if (socket === current) fail('provider_error'); });
    current.on('close', code => { if (socket === current) { metrics.close_code = code; fail('provider_closed'); } });
    current.on('open', () => {
      if (socket !== current || disposed) { current.terminate(); return; }
      write(makeVisionSetup(model, storeId));
    });
    current.on('message', raw => {
      if (socket !== current || disposed) return;
      metrics.received_messages++;
      if (!consume(raw.length)) { fail('output_limit'); return; }
      let message;
      try { message = JSON.parse(raw.toString('utf8')); } catch { fail('provider_error'); return; }
      if (message?.error) metrics.provider_code = Number(message.error.code) || 0;
      if (!message || typeof message !== 'object' || Array.isArray(message) || message.error || message.goAway) { fail('provider_error'); return; }
      metrics.tool_call_count += Array.isArray(message.toolCall?.functionCalls) ? message.toolCall.functionCalls.length : 0;
      const content = message.serverContent;
      metrics.turn_complete ||= content?.turnComplete === true;
      metrics.generation_complete ||= content?.generationComplete === true;
      metrics.output_transcript_chars += typeof content?.outputTranscription?.text === 'string' ? content.outputTranscription.text.length : 0;
      for (const part of Array.isArray(content?.modelTurn?.parts) ? content.modelTurn.parts : []) {
        if (typeof part.inlineData?.data === 'string') metrics.audio_output_bytes += Buffer.byteLength(part.inlineData.data, 'base64');
      }
      if (message.setupComplete !== undefined) {
        if (ready) { fail('provider_error'); return; }
        ready = true; clearTimeout(timer); metrics.setup_ms = Date.now() - connectedAt;
        const pending = queue; queue = [];
        for (const item of pending) if (!write(item)) return;
      }
      if (!ready) return;
      receive({ toolCall: message.toolCall, toolCallCancellation: message.toolCallCancellation,
        serverContent: { interrupted: message.serverContent?.interrupted, turnComplete: message.serverContent?.turnComplete } });
    });
  }
  return {
    send(message) {
      if (disposed) return false;
      if (ready) return write(message);
      if (queue.length >= 3) { fail('backpressure'); return false; }
      queue.push(message);
      if (!socket) open();
      return socket !== null;
    },
    reset: stop,
    dispose() { disposed = true; stop(); },
  };
}
