// Cloud Run captures one JSON object per stdout line as jsonPayload.
// Allowlist only operational metadata; never stringify a provider/client object.
const events = new Set(['diagnostics_ready', 'provider_reconnecting', 'provider_closed', 'live_released', 'live_release_failed', 'live_started', 'live_ready', 'live_rejected', 'live_ended',
  'vision_frame', 'vision_observation', 'vision_resolution', 'vision_unit_check', 'vision_provider_summary', 'vision_result', 'vision_abandoned', 'vision_suspended', 'catalog_search', 'catalog_search_result']);
const statuses = new Set(['unreadable', 'no_match', 'ambiguous', 'candidate', 'needs_confirmation', 'matched', 'error']);
const reasons = new Set(['unknown', 'busy', 'daily_limit', 'monthly_limit', 'invalid_store',
  'reservation_error', 'stopped', 'time_limit', 'setup_timeout', 'provider_error', 'provider_closed', 'provider_goaway',
  'client_error', 'client_disconnected', 'client_timeout', 'connection_error', 'backpressure',
  'invalid_input', 'not_ready', 'rate_limit', 'output_limit', 'invalid_tool', 'tool_limit',
  'missing_fields', 'identity_mismatch', 'frame_timeout', 'stale', 'invalid', 'model_unreadable', 'no_observation', 'camera_paused',
  'session_ended', 'lookup_error', 'shutdown', 'duplicate_observation', 'tool_cancelled', 'model_interrupted', 'repeat_no_match', 'confirm_package', 'retry_view', 'catalog_empty', 'package_relation']);
const numbers = new Set(['close_code', 'provider_code', 'frame_id', 'frame_ms', 'observation_ms', 'duration_ms', 'candidate_count', 'repeat_count', 'observation_attempts',
  'audio_input_bytes', 'audio_output_bytes', 'input_transcript_chars', 'output_transcript_chars', 'sent_messages', 'received_messages', 'tool_call_count', 'setup_ms']);
const booleans = new Set(['unit_agrees', 'resumable', 'resumed', 'readable', 'single_product', 'name_present', 'brand_present',
  'unit_present', 'lookup_attempted', 'observation_received', 'turn_complete', 'generation_complete', 'setup_ready']);

export function createDiagnosticLogger(write = line => console.log(line)) {
  return (event, data = {}) => {
    try {
      if (!events.has(event)) return;
      const record = { severity: event === 'live_rejected' ? 'WARNING' : 'INFO',
        component: 'iboshow.live', schema_version: 2, event, message: event, recorded_at: new Date().toISOString() };
      for (const [key, value] of Object.entries(data)) {
        if (key === 'session_id' && typeof value === 'string' && /^[0-9a-f-]{36}$/.test(value)) record[key] = value;
        else if (key === 'mode' && ['voice', 'vision', 'assistant'].includes(value)) record[key] = value;
        else if (key === 'status' && statuses.has(value)) record[key] = value;
        else if (key === 'search_source' && ['vision', 'conversation', 'voice'].includes(value)) record[key] = value;
        else if (key === 'search_target' && ['catalog', 'reference_catalog', 'product_id'].includes(value)) record[key] = value;
        else if (key === 'search_stage' && ['product_name', 'brand_fallback', 'product_id'].includes(value)) record[key] = value;
        else if (['query_text', 'normalized_query', 'lookup_id'].includes(key) && event.startsWith('catalog_search') && typeof value === 'string' && value.length <= 100) record[key] = value;
        else if (['observed_name', 'observed_brand', 'observed_unit'].includes(key) && event === 'vision_observation' && typeof value === 'string' && value.length <= 100) record[key] = value;
        else if (key === 'reason') record[key] = reasons.has(value) ? value : 'unknown';
        else if (numbers.has(key) && Number.isSafeInteger(value) && value >= 0 && value <= 1_000_000_000) record[key] = value;
        else if (booleans.has(key) && typeof value === 'boolean') record[key] = value;
      }
      write(JSON.stringify(record));
    } catch { /* Diagnostics must never interrupt a live session. */ }
  };
}
