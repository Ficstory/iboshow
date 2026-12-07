// Bounded operational fields only. Never expose an entire provider object,
// raw model thoughts, prompts, credentials, or audio through diagnostics.
const reasons = new Set(['TURN_COMPLETE_REASON_UNSPECIFIED',
  'MALFORMED_FUNCTION_CALL', 'NEED_MORE_INPUT', 'RESPONSE_REJECTED', 'GENERATED_OTHER',
  'GENERATED_AUDIO_SAFETY', 'GENERATED_CONTENT_SAFETY', 'GENERATED_CONTENT_PROHIBITED',
  'GENERATED_CONTENT_BLOCKLIST', 'BLOCKLIST', 'PROHIBITED_INPUT_CONTENT',
  'MAX_REGENERATION_REACHED', 'TOO_MANY_TOOL_CALLS']);
const count = value => Number.isSafeInteger(value) && value >= 0 && value <= 1_000_000_000;
export function liveGenerationMetadata(message) {
  const result = {};
  const reason = message?.serverContent?.turnCompleteReason;
  if (reasons.has(reason)) result.completion_reason = reason;
  const usage = message?.usageMetadata;
  if (usage && typeof usage === 'object' && !Array.isArray(usage)) {
    const safe = {};
    for (const field of ['promptTokenCount', 'responseTokenCount', 'totalTokenCount',
      'thoughtsTokenCount', 'cachedContentTokenCount', 'toolUsePromptTokenCount']) {
      if (count(usage[field])) safe[field] = usage[field];
    }
    if (Array.isArray(usage.responseTokensDetails)) {
      const details = usage.responseTokensDetails.slice(0, 8).filter(item => item &&
        ['TEXT', 'AUDIO', 'IMAGE', 'VIDEO'].includes(item.modality) && count(item.tokenCount))
        .map(({ modality, tokenCount }) => ({ modality, tokenCount }));
      if (details.length) safe.responseTokensDetails = details;
    }
    if (Object.keys(safe).length) result.usage = safe;
  }
  return Object.keys(result).length ? result : null;
}
