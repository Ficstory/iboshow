'use strict';

(() => {
  const $ = id => document.getElementById(id);
  const state = { token: '', items: [], sessionItems: [], selected: null, loadedSession: null,
    busy: false, controller: null, generation: 0, pending: false, partial: false,
    sessionPartial: false, loaded: false, view: 'key', page: 'diagnostics' };
  const vocState = { items: [], loaded: false };
  const vocCategories = { complaint: '불편 의견', suggestion: '개선 요청', praise: '칭찬' };
  const eventNames = { live_released: '세션 잠금 해제', live_release_failed: '잠금 해제 실패',
    live_started: '세션 시작', live_ready: '연결 준비 완료', live_ended: '세션 종료',
    live_rejected: '연결 거절', vision_frame: '카메라 프레임', vision_observation: '카메라 관찰',
    vision_resolution: '인식 판정', vision_result: '카메라 최종 결과',
    vision_abandoned: '카메라 처리 중단', catalog_search: '상품 검색 요청', catalog_search_result: '상품 검색 결과' };
  const statuses = { unreadable: '읽기 어려움', no_match: '미등록/미일치', ambiguous: '후보 여러 개',
    candidate: '후보 확인', needs_confirmation: '선택 필요', matched: '일치', error: '오류' };
  const reasons = { missing_fields: '브랜드·용량 확인 필요', identity_mismatch: '포장과 목록의 이름·브랜드·규격 대조 필요',
    catalog_empty: '등록 상품 목록에서 검색 결과 없음', package_relation: '소포장과 판매 묶음의 관계 확인 필요',
    duplicate_observation: '같은 프레임의 중복 관찰', tool_cancelled: '모델 도구 호출 취소',
    model_interrupted: '모델 응답 중단', no_observation: '구조화 인식 없음', model_unreadable: '상품 정보를 읽지 못함',
    lookup_error: '상품 조회 오류', interrupted: '대화 중단', canceled: '취소됨', cancelled: '취소됨',
    duplicate: '중복 요청', stale: '이전 요청 결과', camera_paused: '카메라 일시정지', session_ended: '세션 종료',
    stopped: '사용자 종료', frame_timeout: '프레임 처리 시간 초과', time_limit: '시간 한도',
    provider_error: '모델 연결 오류', client_disconnected: '클라이언트 연결 종료', setup_timeout: '연결 준비 시간 초과' };
  const terminalEvents = new Set(['vision_result', 'vision_resolution', 'vision_abandoned', 'catalog_search_result', 'live_rejected', 'live_release_failed']);
  const routineEvents = new Set(['live_started', 'live_ready', 'live_ended', 'live_released', 'vision_frame']);
  const failureReasons = new Set(['lookup_error', 'provider_error', 'setup_timeout', 'frame_timeout', 'no_observation', 'model_unreadable', 'missing_fields', 'identity_mismatch', 'catalog_empty', 'package_relation']);
  const modeNames = { assistant: '카메라·대화', vision: '카메라', voice: '음성', conversation: '대화' };
  const targetNames = { catalog: '상품 목록', reference_catalog: '출처 확보 상품 후보 · 최대 5개', product_id: '상품 ID 직접 조회' };
  const searchStageNames = { product_name: '상품명 검색', brand_fallback: '브랜드 재검색', product_id: '상품 ID 조회' };
  const has = value => value !== undefined && value !== null;
  const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (has(text)) node.textContent = String(text);
    return node;
  };
  const textValue = value => !has(value) ? '당시 원문 미수집' : value === '' ? '(빈 문자열)' : String(value);
  const emptySymbol = name => {
    const wrapper = el('span', 'empty-symbol');
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'icon'); svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true'); svg.setAttribute('focusable', 'false');
    const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    use.setAttribute('href', '#icon-' + name); svg.append(use); wrapper.append(svg);
    return wrapper;
  };
  const time = (value, full = false) => {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? '시각 미수집' : date.toLocaleString('ko-KR', {
      timeZone: 'Asia/Seoul', ...(full ? { year: 'numeric' } : {}),
      month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false
    });
  };
  const ordered = items => [...items].sort((a, b) => (Date.parse(a.recorded_at) || 0) - (Date.parse(b.recorded_at) || 0));
  const isError = item => item.status === 'error' || ['live_rejected', 'live_release_failed'].includes(item.event);
  const isIssue = item => isError(item) || ['unreadable', 'no_match', 'ambiguous', 'needs_confirmation'].includes(item.status)
    || (item.event === 'catalog_search_result' && item.candidate_count === 0)
    || failureReasons.has(item.reason) || item.event === 'vision_abandoned';
  const isKey = item => !routineEvents.has(item.event) || isIssue(item);
  const label = item => {
    if (isError(item)) return item.event === 'live_rejected' ? '연결 거절' : item.event === 'live_release_failed' ? '잠금 해제 실패' : '오류';
    if (item.event === 'catalog_search_result' && Number.isInteger(item.candidate_count)) return '조회 ' + item.candidate_count + '개';
    if (item.reason === 'no_observation') return '구조화 인식 없음';
    return statuses[item.status] || (item.event === 'vision_abandoned' ? '처리 중단' : item.event === 'live_ended' || item.event === 'live_released' ? '세션 종료' : '판정 기록 없음');
  };
  const badge = item => el('span', 'badge ' + (isError(item) ? 'error' : item.status === 'matched' ? 'matched' : isIssue(item) ? 'warning' : item.candidate_count > 0 ? 'info' : ''), label(item));
  const lastWhere = (records, predicate) => [...records].reverse().find(predicate);
  const queryKey = value => String(value ?? '').normalize('NFC').replace(/\s/gu, '').toLowerCase();
  const sameFrame = (item, frame) => has(frame) && has(item.frame_id) && String(item.frame_id) === String(frame);
  const isLookup = item => item.event === 'catalog_search' || item.event === 'catalog_search_result';
  const isConversationLookup = item => isLookup(item) && ['conversation', 'voice'].includes(item.search_source);
  function lookupSteps(records, observation = null) {
    const steps = [];
    for (const item of records.filter(isLookup)) {
      const key = JSON.stringify([item.lookup_id ?? '', item.query_text ?? '', item.search_target ?? 'catalog']);
      if (item.event === 'catalog_search') steps.push({ key, item, result: null });
      else {
        const pending = [...steps].reverse().find(step => step.key === key && !step.result);
        if (pending) pending.result = item; else steps.push({ key, item, result: item });
      }
    }
    const brand = queryKey(observation?.observed_brand);
    let nameSearched = false;
    return steps.map(step => {
      const item = step.result || step.item, q = queryKey(item.query_text);
      const isBrand = Boolean(brand && q === brand && item.search_target !== 'product_id');
      const reportedStage = item.search_stage ?? step.item.search_stage;
      const inferred = !searchStageNames[reportedStage] && item.search_target !== 'product_id';
      const stage = searchStageNames[reportedStage] || (item.search_target === 'product_id' ? '상품 ID 조회'
        : isBrand ? (nameSearched ? '브랜드 재검색' : '브랜드 검색') : '상품명 검색');
      if (stage !== '브랜드 재검색' && stage !== '브랜드 검색') nameSearched = true;
      return { query: item.query_text ?? '', stage, inferred, count: step.result?.candidate_count,
        error: step.result?.status === 'error', complete: Boolean(step.result) };
    });
  }
  function cameraContext(records) {
    const observation = lastWhere(records, item => item.event === 'vision_observation' || has(item.observed_name));
    const latestCamera = observation || lastWhere(records, item => item.event?.startsWith('vision_'));
    if (!latestCamera) return null;
    const frame = latestCamera.frame_id;
    const frameRecords = has(frame) ? records.filter(item => sameFrame(item, frame)) : [];
    const result = lastWhere(frameRecords, item => ['vision_result', 'vision_resolution', 'vision_abandoned'].includes(item.event));
    const steps = lookupSteps(frameRecords.filter(item => !['conversation', 'voice'].includes(item.search_source)), observation);
    const reasonCode = lastWhere(frameRecords, item => item.event === 'vision_resolution' && item.status === result?.status)?.reason || result?.reason;
    const reason = reasonCode ? reasons[reasonCode] || reasonCode : steps.length && steps.every(step => step.complete && step.count === 0)
      ? '같은 프레임의 검색 결과가 모두 0건입니다. 당시 판정 사유는 미수집입니다.'
      : result?.status === 'matched' ? '포장 정보와 등록 상품이 일치했어요.' : '해당 프레임의 판정 사유가 수집되지 않았어요.';
    return { observation, frame, result, steps, reason,
      title: observation ? observation.observed_name?.trim() || '상품명을 읽지 못했어요' : '카메라 관찰 원문 미수집',
      subtitle: observation ? [observation.observed_brand, observation.observed_unit].filter(Boolean).join(' · ') : '',
      associationMissing: !has(frame) };
  }
  function conversationContext(records) {
    const steps = lookupSteps(records.filter(isConversationLookup));
    return steps.at(-1) || null;
  }
  const stepResult = step => step.error ? '조회 오류' : has(step.count) ? step.count + '건' : '결과 미수집';
  function groupedSteps(steps) {
    const grouped = [];
    for (const step of steps) {
      const last = grouped.at(-1);
      if (last && last.query === step.query && last.stage === step.stage && last.count === step.count && last.error === step.error && last.complete === step.complete) last.attempts++;
      else grouped.push({ ...step, attempts: 1 });
    }
    return grouped;
  }
  function connection(message, type = '') { $('connection-state').textContent = message; $('connection-dot').className = 'dot ' + type; }
  function notice(message, error = false) { $('notice').textContent = message; $('notice').className = 'notice' + (error ? ' error' : ''); }
  function controls() {
    $('refresh').disabled = !state.token || state.busy;
    $('voc-refresh').disabled = !state.token || state.busy;
    $('connect').disabled = state.busy;
    $('logout').hidden = !state.token;
    $('token').disabled = Boolean(state.token);
    $('auth-form').hidden = Boolean(state.token);
  }
  function groups() {
    const map = new Map();
    for (const item of state.items) {
      if (!item.session_id) continue;
      if (!map.has(item.session_id)) map.set(item.session_id, []);
      map.get(item.session_id).push(item);
    }
    return [...map].map(([id, records]) => ({ id, records: ordered(records) }))
      .sort((a, b) => (Date.parse(b.records.at(-1).recorded_at) || 0) - (Date.parse(a.records.at(-1).recorded_at) || 0));
  }
  function matches(item, query) {
    return ['session_id', 'query_text', 'normalized_query', 'observed_name', 'observed_brand', 'observed_unit', 'event', 'reason', 'status']
      .some(key => String(item[key] ?? '').toLocaleLowerCase().includes(query));
  }
  function filteredGroups() {
    const query = $('filter').value.trim().toLocaleLowerCase();
    return groups().filter(group => !query || group.records.some(item => matches(item, query)));
  }
  function renderMetrics() {
    const values = { sessions: groups().length, searches: state.items.filter(item => item.event === 'catalog_search').length,
      empty: state.items.filter(item => item.event === 'catalog_search_result' && item.candidate_count === 0).length,
      errors: state.items.filter(isError).length };
    for (const [name, value] of Object.entries(values)) $('metric-' + name).textContent = state.loaded ? value.toLocaleString('ko-KR') : '—';
  }
  function selectSession(id) {
    state.selected = id; state.sessionItems = []; state.loadedSession = null; state.sessionPartial = false;
    renderSessions(); renderDetails();
    if (state.busy) state.pending = true; else load(false);
  }
  function renderSessions() {
    const focused = document.activeElement?.dataset?.session;
    const list = filteredGroups();
    $('session-count').textContent = String(list.length); $('sessions').replaceChildren();
    if (!list.length) {
      $('sessions').append(el('p', 'empty', state.token ? '조건에 맞는 세션이 없습니다.' : '연결 후 세션이 표시됩니다.'));
      return;
    }
    for (const group of list) {
      const last = group.records.at(-1);
      const camera = cameraContext(group.records), conversation = conversationContext(group.records);
      const result = camera ? camera.result || {} : lastWhere(group.records, item => terminalEvents.has(item.event)) || last;
      const button = el('button', 'session'); button.type = 'button'; button.dataset.session = group.id;
      button.setAttribute('aria-pressed', String(state.selected === group.id));
      const top = el('span', 'session-top');
      top.append(el('span', 'session-time', time(last.recorded_at)), badge(result));
      const mode = lastWhere(group.records, item => item.mode)?.mode;
      button.append(top, el('span', 'session-query', camera ? camera.title : conversation ? textValue(conversation.query) : '검색어 기록 없음'),
        ...(camera?.subtitle ? [el('span', 'session-meta session-product-meta', camera.subtitle)] : []),
        el('span', 'session-meta', group.records.length + '개 기록 · ' + (modeNames[mode] || mode || '모드 미수집')),
        el('span', 'session-id', 'ID ' + group.id.slice(0, 8)));
      button.addEventListener('click', () => selectSession(group.id));
      $('sessions').append(button);
      if (focused === group.id) button.focus({ preventScroll: true });
    }
  }
  function field(container, title, value) {
    const wrap = el('div', 'field'); wrap.append(el('span', 'field-label', title), el('span', 'field-value', value)); container.append(wrap);
  }
  function renderEvent(item) {
    const article = el('article', 'event');
    const heading = el('div', 'event-head');
    const timestamp = el('time', 'event-time', time(item.recorded_at));
    if (item.recorded_at) timestamp.dateTime = item.recorded_at;
    heading.append(el('h3', '', eventNames[item.event] || item.event || '이벤트'),
      ...(item.status || terminalEvents.has(item.event) ? [badge(item)] : []), timestamp);
    article.append(heading);
    if (item.event === 'catalog_search' || item.event === 'catalog_search_result' || has(item.query_text)) {
      const query = el('div', 'query');
      query.append(el('span', 'field-label', '실제 전달한 검색어'), el('pre', 'query-text', textValue(item.query_text))); article.append(query);
    }
    const fields = el('div', 'fields');
    if (item.event === 'vision_observation' || ['observed_name', 'observed_brand', 'observed_unit'].some(key => has(item[key]))) {
      field(fields, '관찰 상품명', textValue(item.observed_name)); field(fields, '관찰 브랜드', textValue(item.observed_brand)); field(fields, '관찰 규격', textValue(item.observed_unit));
    }
    if (has(item.normalized_query)) field(fields, '정규화한 검색어', textValue(item.normalized_query));
    if (has(item.candidate_count)) field(fields, '조회 결과', item.candidate_count + '개');
    else if (item.event === 'catalog_search_result' || item.event === 'vision_result') field(fields, '조회 결과', '결과 수 미수집');
    if (has(item.search_target)) field(fields, '검색 대상', targetNames[item.search_target] || item.search_target);
    if (has(item.search_stage)) field(fields, '검색 단계', searchStageNames[item.search_stage] || item.search_stage);
    if (has(item.search_source)) field(fields, '검색 경로', modeNames[item.search_source] || item.search_source);
    if (has(item.readable)) field(fields, '읽기 가능', item.readable ? '예' : '아니요');
    if (has(item.single_product)) field(fields, '단일 상품', item.single_product ? '예' : '아니요');
    if (fields.childNodes.length) article.append(fields);
    if (item.reason) article.append(el('p', 'reason', reasons[item.reason] || item.reason));
    const technical = el('details', 'technical');
    technical.dataset.event = String(item.id || [item.session_id, item.recorded_at, item.event, item.frame_id, item.call_id].join(':'));
    technical.append(el('summary', '', '원본 진단 필드 보기'));
    const dl = el('dl');
    for (const [key, value] of Object.entries(item)) dl.append(el('dt', '', key), el('dd', '', value !== null && typeof value === 'object' ? JSON.stringify(value) : String(value)));
    technical.append(dl); article.append(technical); return article;
  }
  function summaryFact(container, title, value) {
    const wrap = el('div'); wrap.append(el('span', 'summary-label', title), el('strong', '', value)); container.append(wrap);
  }
  function renderSearchPath(camera) {
    const section = el('section', 'search-path');
    section.append(el('h4', '', '이 상품의 검색 경로'));
    if (!camera.steps.length) section.append(el('p', 'search-path-note', camera.associationMissing
      ? '프레임 번호가 없어 관찰과 검색 기록을 연결할 수 없어요.' : '이 프레임에 연결된 검색 기록이 없어요.'));
    else {
      const list = el('ol', 'search-path-steps');
      for (const step of groupedSteps(camera.steps)) {
        const row = el('li');
        row.append(el('span', 'search-path-stage', step.stage), el('span', 'search-path-query', textValue(step.query)),
          el('strong', '', stepResult(step) + (step.attempts > 1 ? ' · ' + step.attempts + '회' : '')));
        list.append(row);
      }
      section.append(list);
      if (camera.steps.some(step => step.inferred)) section.append(el('p', 'search-path-note', '검색 단계는 당시 검색어와 관찰 브랜드를 비교한 추론입니다. 원문 검색어와 결과 수는 수집 기록입니다.'));
    }
    return section;
  }
  function renderDetails() {
    const open = new Set([...document.querySelectorAll('.technical[open]')].map(node => node.dataset.event));
    $('session-summary').replaceChildren(); $('events').replaceChildren();
    $('event-toolbar').hidden = !state.selected;
    if (!state.selected) {
      $('event-count').textContent = '0개 기록';
      const empty = el('div', 'detail-empty');
      empty.append(emptySymbol('list'), el('h3', '', '확인할 세션을 선택하세요'), el('p', '', '검색어와 인식·조회 결과가 여기에 표시됩니다.'));
      $('events').append(empty); return;
    }
    const records = ordered(state.loadedSession === state.selected ? state.sessionItems : state.items.filter(item => item.session_id === state.selected));
    const visible = records.filter(item => state.view === 'all' || (state.view === 'issues' ? isIssue(item) : isKey(item)));
    $('event-count').textContent = visible.length + ' / ' + records.length + '개 기록';
    $('event-hint').textContent = state.view === 'key' ? '연결·반복 프레임은 전체 기록에서 확인' : state.view === 'issues' ? '미일치·조회 0개·중단·오류' : '수집된 모든 이벤트 · 시간순';
    const summary = el('div', 'summary');
    const camera = cameraContext(records), conversation = conversationContext(records);
    const result = camera?.result || (!camera && lastWhere(records, item => terminalEvents.has(item.event)));
    const top = el('div', 'summary-top'); const title = el('div');
    title.append(el('span', 'summary-label', camera ? '최근 카메라 관찰 상품' : '최근 대화 검색어'),
      el('h3', 'summary-title', camera ? camera.title : conversation ? textValue(conversation.query) : '검색어 기록 없음'));
    if (camera?.subtitle) title.append(el('p', 'summary-product-meta', camera.subtitle));
    top.append(title); if (result) top.append(badge(result)); summary.append(top);
    const facts = el('div', 'summary-facts');
    if (camera) {
      summaryFact(facts, '대상 프레임', has(camera.frame) ? '#' + camera.frame : '번호 미수집');
      summaryFact(facts, '해당 상품 판정', result ? label(result) : '판정 기록 없음');
      summaryFact(facts, '판정 사유', camera.reason);
    } else summaryFact(facts, '마지막 검색 결과', conversation ? stepResult(conversation) : '검색 결과 기록 없음');
    summary.append(facts);
    if (camera) summary.append(renderSearchPath(camera));
    if (camera && conversation) {
      const dialogue = el('div', 'conversation-search');
      dialogue.append(el('span', 'summary-label', '최근 대화 검색 · 카메라 판정과 별도'),
        el('strong', '', textValue(conversation.query)), el('span', '', stepResult(conversation)));
      summary.append(dialogue);
    }
    const meta = el('div', 'summary-meta');
    if (records.length) meta.append(el('span', '', time(records[0].recorded_at, true) + '부터'), el('span', '', '마지막 수집 판정: ' + (result ? label(result) : '기록 없음')));
    if (state.sessionPartial) meta.append(el('span', '', '조회 한도 도달 · 일부 기록만 표시'));
    summary.append(meta, el('p', 'summary-id', '세션 ID  ' + state.selected)); $('session-summary').append(summary);
    if (!visible.length) {
      $('events').append(el('p', 'empty', !records.length ? (state.busy ? '세션 기록을 불러오는 중입니다.' : '수집된 세션 기록이 없습니다.')
        : state.view === 'issues' ? '수집된 기록에 해당 문제가 없습니다.' : '주요 기록이 없습니다. 전체 기록에서 연결 상태를 확인하세요.'));
      return;
    }
    const timeline = el('div', 'timeline');
    visible.forEach(item => {
      const node = renderEvent(item);
      const detail = node.querySelector('details');
      detail.open = open.has(detail.dataset.event); timeline.append(node);
    });
    $('events').append(timeline);
  }
  async function request(sessionId, signal) {
    const params = new URLSearchParams({ hours: $('hours').value, limit: '2000' });
    if (sessionId) params.set('session_id', sessionId);
    const response = await fetch('/v1/diagnostics?' + params, { headers: { Authorization: 'Bearer ' + state.token }, signal, cache: 'no-store', credentials: 'omit' });
    if (!response.ok) {
      const error = new Error(response.status === 401 || response.status === 403 ? '인증되지 않았습니다. 접근 토큰을 다시 확인하세요.' : '기록을 불러오지 못했습니다. (HTTP ' + response.status + ')');
      error.unauthorized = response.status === 401 || response.status === 403; throw error;
    }
    const data = await response.json();
    if (!Array.isArray(data.items)) throw new Error('진단 응답 형식이 올바르지 않습니다.');
    return data;
  }
  async function load(includeList = true) {
    if (!state.token || state.busy) return;
    state.busy = true; state.pending = false;
    const generation = state.generation;
    const controller = new AbortController(); state.controller = controller;
    let expired = false;
    const timeout = setTimeout(() => { expired = true; controller.abort(); }, 20000);
    connection('불러오는 중'); $('updated').textContent = '조회 중…'; notice('진단 기록을 불러오고 있습니다.'); controls();
    try {
      if (includeList) {
        const data = await request(null, controller.signal);
        if (generation !== state.generation) return;
        state.items = data.items; state.partial = Boolean(data.truncated); state.loaded = true;
        const list = filteredGroups();
        if (!list.some(group => group.id === state.selected)) {
          state.selected = list[0]?.id || null; state.sessionItems = []; state.loadedSession = null; state.sessionPartial = false;
        }
        renderMetrics(); renderSessions();
      }
      const selection = state.selected;
      if (selection) {
        const data = await request(selection, controller.signal);
        if (generation !== state.generation) return;
        if (state.selected === selection) { state.sessionItems = data.items; state.loadedSession = selection; state.sessionPartial = Boolean(data.truncated); }
      }
      if (generation !== state.generation) return;
      connection('연결됨', 'connected');
      $('updated').textContent = '갱신 ' + new Date().toLocaleTimeString('ko-KR', { timeZone: 'Asia/Seoul', hour12: false }) + ' KST';
      notice(state.partial ? '최신 2,000개 한도에 도달했습니다. 지표는 일부 기록 기준입니다. 기간을 좁히거나 세션을 선택해 확인하세요.'
        : state.items.length ? state.items.length.toLocaleString('ko-KR') + '개 기록 조회 · 검색어는 원문 그대로 표시됩니다.' : '선택한 기간에 수집된 진단 기록이 없습니다.');
      renderSessions(); renderDetails();
    } catch (error) {
      if (generation !== state.generation) return;
      $('updated').textContent = '최신 조회 실패'; connection(error.unauthorized ? '인증 실패' : '연결 오류', 'error');
      notice(expired ? '조회 시간이 초과됐습니다. 새로고침으로 다시 시도하세요.' : error.message + (state.items.length ? ' · 화면의 기록은 이전 조회 자료입니다.' : ''), true);
      if (error.unauthorized) { state.token = ''; clearRecords(); vocState.items = []; vocState.loaded = false; renderVoc(); }
      renderMetrics(); renderSessions(); renderDetails();
    } finally {
      clearTimeout(timeout);
      if (generation === state.generation) {
        state.busy = false; state.controller = null; controls();
        if (state.pending && state.token) load(false);
      }
    }
  }
  function clearRecords() {
    Object.assign(state, { items: [], sessionItems: [], selected: null, loadedSession: null, partial: false, sessionPartial: false, loaded: false });
  }
  function renderVoc() {
    for (const category of ['total', ...Object.keys(vocCategories)]) {
      const value = category === 'total' ? vocState.items.length : vocState.items.filter(item => item.category === category).length;
      $('voc-' + category).textContent = vocState.loaded ? value.toLocaleString('ko-KR') : '—';
    }
    const category = $('voc-category').value;
    const query = $('voc-filter').value.trim().toLocaleLowerCase();
    const items = vocState.items.filter(item => (category === 'all' || category === item.category)
      && (!query || [item.summary, item.quote, item.session_id, item.store_id].some(value => String(value ?? '').toLocaleLowerCase().includes(query))))
      .sort((a, b) => (Date.parse(b.recorded_at) || 0) - (Date.parse(a.recorded_at) || 0));
    $('voc-count').textContent = String(items.length); $('voc-list').replaceChildren();
    if (!items.length) {
      const empty = el('div', 'detail-empty');
      empty.append(emptySymbol('message'), el('h3', '', !state.token ? '고객 의견을 기다리고 있습니다' : vocState.loaded ? '조건에 맞는 고객 의견이 없습니다' : '고객 의견을 불러오지 못했습니다'),
        el('p', '', !state.token ? '토큰으로 연결하면 수집된 의견을 확인할 수 있습니다.' : vocState.loaded ? '조회 기간이나 유형·검색어를 바꿔 확인해 주세요.' : '연결 상태를 확인한 뒤 VOC 새로고침을 눌러주세요.'));
      $('voc-list').append(empty); return;
    }
    for (const item of items) {
      const article = el('article', 'voc-card');
      const top = el('div', 'voc-card-top');
      top.append(el('span', 'badge ' + (item.category === 'complaint' ? 'warning' : item.category === 'praise' ? 'matched' : 'info'), vocCategories[item.category] || '유형 미확인'),
        el('span', 'panel-hint', 'AI 분류·요약'), el('time', '', time(item.recorded_at, true)));
      const quote = el('blockquote', 'voc-quote');
      quote.append(el('span', 'field-label', '고객 발언 발췌 · 이메일·전화번호 마스킹 적용'), el('span', '', item.quote));
      const meta = el('div', 'voc-meta');
      meta.append(el('span', '', ({ 'store-001': '연제점', 'store-002': '해운대점', 'store-003': '금정점' })[item.store_id] || item.store_id || '점포 미수집'),
        el('code', '', '세션 ' + (item.session_id || '미수집')));
      article.append(top, el('h3', '', item.summary), quote, meta); $('voc-list').append(article);
    }
  }
  async function loadVoc() {
    if (!state.token || state.busy) return;
    state.busy = true; const generation = state.generation;
    const controller = new AbortController(); state.controller = controller;
    const timeout = setTimeout(() => controller.abort(), 20000);
    controls(); connection('불러오는 중'); $('voc-updated').textContent = '조회 중…';
    $('voc-notice').className = 'notice'; $('voc-notice').textContent = '고객 의견을 불러오고 있습니다.';
    try {
      const params = new URLSearchParams({ hours: $('voc-hours').value, limit: '500' });
      const response = await fetch('/v1/voc?' + params, { headers: { Authorization: 'Bearer ' + state.token }, signal: controller.signal, cache: 'no-store', credentials: 'omit' });
      if (generation !== state.generation) return;
      if (!response.ok) {
        const error = new Error(response.status === 401 || response.status === 403 ? '접근 토큰을 다시 확인하세요.' : response.status === 503 ? 'VOC 수집·저장 연결이 준비되지 않았습니다.' : '고객 의견을 불러오지 못했습니다. (HTTP ' + response.status + ')');
        error.unauthorized = response.status === 401 || response.status === 403; throw error;
      }
      const data = await response.json();
      if (generation !== state.generation) return;
      if (!Array.isArray(data.items)) throw new Error('VOC 응답 형식이 올바르지 않습니다.');
      vocState.items = data.items; vocState.loaded = true; connection('연결됨', 'connected');
      $('voc-updated').textContent = '갱신 ' + new Date().toLocaleTimeString('ko-KR', { timeZone: 'Asia/Seoul', hour12: false }) + ' KST';
      $('voc-notice').textContent = data.truncated ? '최신 500건까지 조회했습니다. 지표는 일부 기록 기준입니다. 기간을 좁혀 확인하세요.' : data.items.length + '건 조회 · 수집에 동의한 고객 발언에서 추출한 의견입니다.';
    } catch (error) {
      if (generation !== state.generation) return;
      connection(error.unauthorized ? '인증 실패' : '연결 오류', 'error'); $('voc-updated').textContent = '최신 조회 실패';
      $('voc-notice').className = 'notice error';
      $('voc-notice').textContent = (error.name === 'AbortError' ? '조회 시간이 초과됐습니다. 다시 시도해 주세요.' : error.message) + (vocState.loaded ? ' 화면은 이전 조회 자료입니다.' : '');
      if (error.unauthorized) { state.token = ''; clearRecords(); vocState.items = []; vocState.loaded = false; renderMetrics(); renderSessions(); renderDetails(); }
    } finally {
      clearTimeout(timeout);
      if (generation === state.generation) { state.busy = false; state.controller = null; controls(); renderVoc(); }
    }
  }
  function refreshPage() { return state.page === 'voc' ? loadVoc() : load(); }
  function navigate() {
    const next = location.hash === '#voc' ? 'voc' : 'diagnostics';
    const changed = next !== state.page;
    if (changed) {
      state.generation++; state.controller?.abort(); state.busy = false; state.pending = false;
      state.page = next; controls(); if (state.token) refreshPage();
    }
    const voc = next === 'voc';
    $('title').textContent = voc ? '고객 의견 · VOC' : '검색 진단 대시보드';
    $('overview').querySelector('p').textContent = voc ? '대화 속 고객의 목소리를 한곳에서 확인하세요.' : '무엇을 읽고, 어떤 검색어로 찾았는지 확인하세요.';
    $('page-label').textContent = voc ? '고객 의견 · VOC' : '검색 진단';
    $('voc').hidden = !voc; $('diagnostic-metrics').hidden = voc; $('session-browser').hidden = voc; $('reading-guide').hidden = voc;
    document.querySelectorAll('.nav-link').forEach(item => {
      const active = item.getAttribute('href') === (location.hash || '#overview');
      item.classList.toggle('active', active);
      if (active) item.setAttribute('aria-current', 'page'); else item.removeAttribute('aria-current');
    });
    if (location.hash === '#reading-guide') $('reading-guide').open = true;
    if (changed) window.scrollTo(0, 0);
  }
  $('auth-form').addEventListener('submit', event => {
    event.preventDefault(); const token = $('token').value.trim(); if (!token) return;
    state.token = token; $('token').value = ''; refreshPage();
  });
  $('logout').addEventListener('click', () => {
    state.generation++; state.controller?.abort(); clearRecords();
    vocState.items = []; vocState.loaded = false; renderVoc();
    Object.assign(state, { token: '', busy: false, controller: null, pending: false });
    $('token').value = ''; $('updated').textContent = '연결 해제됨';
    connection('연결되지 않음'); notice('연결을 해제하고 화면의 기록과 토큰을 지웠습니다.');
    $('voc-updated').textContent = '연결 해제됨'; $('voc-notice').className = 'notice'; $('voc-notice').textContent = '연결을 해제하고 화면의 고객 의견을 지웠습니다.';
    controls(); renderMetrics(); renderSessions(); renderDetails(); renderVoc(); $('token').focus();
  });
  $('refresh').addEventListener('click', () => load());
  $('hours').addEventListener('change', () => {
    state.generation++; state.controller?.abort(); state.busy = false; state.pending = false;
    clearRecords(); renderMetrics(); renderSessions(); renderDetails(); load();
  });
  $('filter').addEventListener('input', () => {
    const list = filteredGroups();
    if (!list.some(group => group.id === state.selected)) selectSession(list[0]?.id || null);
    else renderSessions();
  });
  document.querySelectorAll('[data-view]').forEach(button => button.addEventListener('click', () => {
    state.view = button.dataset.view;
    document.querySelectorAll('[data-view]').forEach(item => item.setAttribute('aria-pressed', String(item === button)));
    renderDetails();
  }));
  $('voc-refresh').addEventListener('click', loadVoc);
  $('voc-category').addEventListener('change', renderVoc); $('voc-filter').addEventListener('input', renderVoc);
  $('voc-hours').addEventListener('change', () => {
    state.generation++; state.controller?.abort(); state.busy = false; state.pending = false;
    vocState.items = []; vocState.loaded = false; renderVoc(); loadVoc();
  });
  window.addEventListener('hashchange', navigate); navigate();
  setInterval(() => { if (state.page === 'diagnostics' && $('auto').checked && !document.hidden && state.token && !state.busy) load(); }, 15000);
  document.addEventListener('visibilitychange', () => { if (state.page === 'diagnostics' && !document.hidden && $('auto').checked && state.token && !state.busy) load(); });
})();
