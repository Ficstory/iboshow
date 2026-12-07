import { ApiError } from './catalog.mjs';
import { conciseRecommendation } from './web-demo/recommendation-copy.js';
import { normalizeSingleRecommendation } from './single-recommendation.mjs';
import { assistantDefinition, createAssistantSession, isRecommendationExplanationQuestion } from './assistant.mjs';
import { createReservationClient, createReleaseClient } from './live.mjs';
import { createVocCollector } from './voc.mjs';
import { normalizeShoppingMemo } from './personalization.mjs';
import { explicitSelectedAdd, memoReply, normalizeMemoCandidates, normalizeMemoOffer } from './memo-actions.mjs';
import { recommendationQuery, recommendationTargetQuery } from './assistant-facts.mjs';

const model = 'gpt-6-luna';
const providerError = () => new ApiError(502, 'CHAT_PROVIDER_ERROR', 'AI 답변을 받지 못했어요. 잠시 후 다시 보내 주세요.');
const unavailable = () => new ApiError(503, 'CHAT_UNAVAILABLE', '일반 AI 채팅 서버 연결을 확인해 주세요.');
const invalid = () => new ApiError(400, 'INVALID_PARAMETER', '질문과 대화 정보를 확인해 주세요.');
const keysWithin = (value, keys) => value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).every(key => keys.includes(key));
const boundedText = (value, max) => typeof value === 'string' && value.trim() && value.length <= max;

export async function readChatRequest(req) {
  if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json')
    throw new ApiError(415, 'INVALID_CONTENT_TYPE', 'JSON 요청만 지원합니다.');
  const chunks = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > 32768) { req.resume(); throw new ApiError(413, 'BODY_TOO_LARGE', '대화 내용이 너무 깁니다.'); }
    chunks.push(chunk);
  }
  let body;
  try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw invalid(); }
  if (!keysWithin(body, ['question', 'store_id', 'customer_id', 'selected_id', 'history', 'voc_consent', 'shopping_memo', 'memo_offer', 'memo_candidates'])
    || !boundedText(body.question, 500) || !['store-001', 'store-002', 'store-003'].includes(body.store_id)
    || (body.customer_id != null && (typeof body.customer_id !== 'string' || !/^customer-demo-\d{3}$/.test(body.customer_id)))
    || (body.selected_id != null && (typeof body.selected_id !== 'string' || !/^[\w-]{1,80}$/.test(body.selected_id)))
    || (body.voc_consent !== undefined && typeof body.voc_consent !== 'boolean')) throw invalid();
  const history = body.history === undefined ? [] : body.history;
  if (!Array.isArray(history) || history.length > 8 || history.some(turn => !keysWithin(turn, ['role', 'text'])
    || !['user', 'assistant'].includes(turn.role) || !boundedText(turn.text, 600))) throw invalid();
  let shoppingMemo, memoOffer, memoCandidates;
  try {
    shoppingMemo = normalizeShoppingMemo(body.shopping_memo === undefined ? [] : body.shopping_memo);
    memoOffer = normalizeMemoOffer(body.memo_offer);
    memoCandidates = normalizeMemoCandidates(body.memo_candidates);
  } catch { throw invalid(); }
  return { ...body, question: body.question.trim(), history, shopping_memo: shoppingMemo, memo_offer: memoOffer, memo_candidates: memoCandidates };
}

export function textChatFromEnv(env, token) {
  if (env.TEXT_CHAT_ENABLED !== 'true' || !env.OPENAI_API_KEY) return null;
  if (token.length < 32 || !env.SUPABASE_SERVICE_ROLE_KEY || !env.SUPABASE_URL) throw new Error('Text chat requires authentication and a durable quota');
  const origin = new URL(env.SUPABASE_URL);
  if (origin.protocol !== 'https:' || origin.origin + '/' !== origin.href) throw new Error('Invalid text chat quota origin');
  const db = { supabaseUrl: origin.origin, supabaseKey: env.SUPABASE_SERVICE_ROLE_KEY };
  return { apiKey: env.OPENAI_API_KEY, reserve: createReservationClient(db), release: createReleaseClient(db) };
}

function functionTool({ name, description, parameters }) {
  const properties = Object.fromEntries(Object.entries(parameters.properties)
    .map(([key, value]) => [key, { ...value, type: value.type.toLowerCase() }]));
  return { type: 'function', name, description, strict: false,
    parameters: { ...parameters, type: 'object', properties, additionalProperties: false } };
}

async function generateTurn({ config, definition, session, input, signal }) {
  const tools = definition.declarations.map(functionTool);
  const fetchResponse = config.fetchImpl ?? fetch;
  for (let round = 0; round < 4; round++) {
    const response = await fetchResponse('https://api.openai.com/v1/responses', {
      method: 'POST', redirect: 'error', signal,
      headers: { Authorization: 'Bearer ' + config.apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, store: false, reasoning: { effort: 'none' }, max_output_tokens: 400,
        instructions: definition.instructions, input, tools, parallel_tool_calls: false, tool_choice: round === 3 ? 'none' : 'auto',
        include: ['reasoning.encrypted_content'] }),
    });
    if (!response.ok) {
      await response.body?.cancel();
      if (response.status === 429) throw new ApiError(429, 'CHAT_PROVIDER_LIMIT', 'AI 이용 한도에 도달했어요. 잠시 후 다시 보내 주세요.');
      throw providerError();
    }
    const data = await response.json();
    if (data.status !== 'completed' || !Array.isArray(data.output)) throw providerError();
    const calls = data.output.filter(item => item.type === 'function_call');
    if (!calls.length) {
      const answer = data.output.filter(item => item.type === 'message' && item.role === 'assistant')
        .flatMap(item => item.content).map(part => part.type === 'output_text' ? part.text : part.refusal).filter(Boolean).join('\n').trim();
      if (!boundedText(answer, 4000)) throw providerError();
      return answer;
    }
    if (calls.length > 3 || round === 3) throw providerError();
    const requests = calls.map(call => ({ id: call.call_id, name: call.name, args: JSON.parse(call.arguments) }));
    signal.throwIfAborted();
    const results = await session.toolResults(requests);
    if (!results || results.length !== calls.length) throw providerError();
    input.push(...data.output, ...results.map(result => ({ type: 'function_call_output', call_id: result.id, output: JSON.stringify(result.response) })));
  }
  throw providerError();
}

export async function answerChat(body, { config, adapter, purchaseHistory, vocStore, signal }) {
  const customerId = purchaseHistory.resolveCustomerId(body.customer_id);
  const storeId = body.store_id;
  let reservation;
  try { reservation = await config.reserve(storeId); } catch { throw unavailable(); }
  if (!reservation?.allowed) {
    if (reservation?.reason === 'invalid_store') throw invalid();
    const busy = reservation?.reason === 'busy';
    throw new ApiError(429, busy ? 'CHAT_BUSY' : 'CHAT_LIMIT', busy ? '다른 AI 대화가 진행 중이에요. 잠시 후 보내 주세요.' : '오늘 또는 이번 달의 AI 이용 한도에 도달했어요.');
  }
  let voc, session;
  try {
    signal.throwIfAborted();
    if (body.voc_consent && vocStore) {
      voc = createVocCollector({ store: vocStore, sessionId: reservation.session_id, storeId, consent: true });
      voc.acceptInput(body.question);
    }
    const events = [];
    const lastTurn = body.history.at(-1);
    const memoChoosing = lastTurn?.role === 'assistant'
      && /(?:어느|어떤)\s*(?:상품|걸|것).{0,28}(?:담을|담아)|(?:쇼핑\s*)?메모에\s*(?:담을까요|담아드릴까요|넣을까요)\s*[?？]?\s*$/u.test(lastTurn.text);
    session = createAssistantSession({ adapter, storeId, customerId, purchaseHistory, voc, shoppingMemo: body.shopping_memo ?? [], memoOffer: body.memo_offer,
      memoCandidateIds: body.memo_candidates, memoCandidateAnswer: lastTurn?.role === 'assistant' ? lastTurn.text : undefined, memoChoosing,
      searchHistory: body.history,
      end() { throw providerError(); },
      sendClient(event) { if (['products', 'panel', 'barcode_request', 'barcode_not_found', 'memo_candidates', 'memo_offer', 'memo_action', 'memo_offer_cleared'].includes(event.type)) events.push(event); } });
    if (body.selected_id) {
      await session.restoreSelection(body.selected_id);
      // Selecting the current product on the phone already displayed its card.
      events.length = 0;
    }
    // A stateless follow-up must not ask the shopper to repeat a query we have.
    // Re-evaluate only the immediately preceding customer request, using current
    // catalog evidence. Assistant history cannot supply product facts or IDs.
    const priorQuestion = body.history.findLast(turn => turn.role === 'user')?.text;
    const asksWhy = isRecommendationExplanationQuestion(body.question);
    const recheckQuery = asksWhy && priorQuestion && (recommendationTargetQuery(priorQuestion) || recommendationQuery(priorQuestion));
    let rechecked;
    if (recheckQuery) {
      session.prepareTextQuestion(priorQuestion);
      const args = { q: recheckQuery };
      const result = (await session.toolResults([{ name: 'recommend_products', args, id: 'recommendation-recheck' }]))?.[0];
      if (result?.response) rechecked = { args, response: { ...result.response,
        explanation_recheck: { basis: 'current_catalog_recheck', previous_question: priorQuestion,
          message: '직전 사용자 추천 조건을 현재 상품 근거로 다시 조회한 결과입니다. 아래 비교 요인을 직접 설명하고 재조회가 필요하다고 사용자에게 요청하지 마세요. 과거 순위의 감사 기록은 아닙니다.' } } };
    }
    const context = session.prepareTextQuestion(body.question);
    const searched = await session.prepareSearchResult();
    if (rechecked && searched) {
      // The internal recheck is evidence for this one user turn. Only its final
      // constrained presentation belongs in the returned chat message.
      for (let index = events.length - 1; index >= 0; index--)
        if (['products', 'panel'].includes(events[index].type) && events[index].turn_id !== session.turnId) events.splice(index, 1);
    }
    if (searched && (searched.response.error || !searched.items?.length)) return { answer: searched.response.message, events };
    const legacyMemo = !body.memo_offer && !body.memo_candidates?.length && lastTurn?.role === 'assistant';
    if (legacyMemo) {
      const recovered = await session.recoverMemoConfirmation(lastTurn.text);
      if (recovered) { signal.throwIfAborted(); return { answer: recovered, events }; }
      if (memoChoosing && body.selected_id && memoReply(body.question, { pending: true }) === 'accept' && !explicitSelectedAdd(body.question))
        return { answer: '쇼핑메모에 담을 상품을 골라 주세요.', events };
    }
    const confirmed = await session.answerMemoConfirmation();
    if (confirmed) { signal.throwIfAborted(); return { answer: confirmed, events }; }
    const memoAnswer = body.history.length === 0 ? await session.answerMemoPairing() : null;
    if (memoAnswer) {
      signal.throwIfAborted();
      return { answer: memoAnswer, events };
    }
    const input = body.history.map(turn => ({ role: turn.role, content: turn.text }));
    if (searched) input.push({ role: 'user', content: `이번 질문의 공통 검색 결과: ${JSON.stringify(searched.response)}. 이 결과의 조건과 상품만 사용하고 이전 결과로 바꾸지 마라.` });
    if (rechecked) input.push(
      { type: 'function_call', name: 'recommend_products', arguments: JSON.stringify(rechecked.args), call_id: 'recommendation-recheck' },
      { type: 'function_call_output', call_id: 'recommendation-recheck', output: JSON.stringify(rechecked.response) });
    if (context) input.push({ role: 'user', content: context });
    input.push({ role: 'user', content: body.question });
    const definition = assistantDefinition(storeId, { customerSelected: customerId !== null, vocEnabled: !!voc });
    let answer = await generateTurn({ config, definition, session, input, signal });
    const recovery = events.find(event => ['barcode_request', 'barcode_not_found'].includes(event.type));
    if (recovery) answer = recovery.message;
    else answer = conciseRecommendation(await session.completeAnswer(answer), body.question, events);
    return normalizeSingleRecommendation(answer, body.question, events);
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw providerError();
  } finally {
    session?.dispose();
    voc?.dispose();
    // On release failure the DB lease expires automatically after 75 seconds.
    try { await config.release(reservation.session_id); } catch { console.warn('Text chat reservation release failed'); }
  }
}
