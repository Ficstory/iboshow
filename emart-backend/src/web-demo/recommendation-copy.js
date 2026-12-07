// A comparison can affect the wording without authorizing a new catalog search.
function asksAboutRanking(question) {
  return /이유|근거|기준|왜|차이|비교|순위|우열|동률|더\s*(?:낫|나아|나을|나은|좋|적합|어울)/u.test(question);
}

const sizeQuestion = /(?:용량|규격|중량|몇\s*(?:그램|인분|개)|그람|그램|밀리리터|리터|인분|대용량|소용량|가성비|단위당|묶음|양이|양은|얼마나|크기|사이즈|중복|차이|비교|\d\s*(?:kg|g|ml|l|인|명|개|봉|병|팩))/iu;
const plainRequest = /(?:추천(?:해\s*(?:줘|주세요|줄래요?|봐|봐요)?|좀|부탁(?:해요?)?)?|골라\s*(?:줘|주세요))[\s.!?？]*$/u;
const detailQuestion = /(?:성분|원재료|알레르|나트륨|글루텐|당류|영양|함유|안전|맵|매운|취향|저염|저당|빼고|제외|없는|없이|가격|예산|원\s*(?:이하|미만)|할인|싼|저렴|재고|구매|메모|대신|말고|먼저.{0,6}담|느끼|새콤|매콤|조리법|레시피|좋아하|못\s*먹|하려는데|할\s*건데)/u;
const protectedAnswer = /[?？]|알레르|함유|나트륨|영양표시|주의|글루텐|들어\s*있|드시지\s*마|(?:원재료|성분)\s*표시.{0,12}확인|포장.{0,8}확인|(?:담아|보여|드릴)드?릴까요|확인하실래요|어느 상품을 담을지|말씀해\s*주세요/u;
const sentences = new Intl.Segmenter('ko', { granularity: 'sentence' });

function removeTieAside(answer, question) {
  if (asksAboutRanking(question)) return answer;
  // Remove only a self-contained ranking aside. Compound sentences may also
  // contain a safety condition, a product name or an actionable suggestion.
  const tie = /(?:근거|기준)(?:가|이|는|은|도)?\s*(?:모두\s*)?(?:같|동일|비슷)|같은\s*(?:추천\s*)?(?:근거|기준|순위)|동률/u;
  const close = /(?:어려워요|어렵습니다|않았어요|동률(?:이에요|입니다)|순위(?:예요|입니다)|비교\s*(?:후보|선택지)(?:예요|입니다))\s*[.!。]?\s*$/u;
  let retained = '';
  for (const { segment } of sentences.segment(answer)) {
    const aside = /^(?:(?:이번|이|위|해당|추천한|세|두|각|모든|셋|둘)\s*)*(?:후보|상품|제품|소스|선택지)|^(?:확인된|현재\s*확인된|추천\s*근거|조합\s*제안\s*근거|근거)/u.test(segment.trimStart());
    if (!aside || !tie.test(segment) || !close.test(segment) || /[,，;:?!？]|지만|있으면|다면|라면|세요|원재료|확인하|상품명/u.test(segment) || protectedAnswer.test(segment)) retained += segment;
  }
  return retained.trim() || answer;
}

// Ask the service for the goods first. For a plain shopping request the list
// and its single selected reason are sufficient. Rich or actionable replies
// continue through the conversational path.
function listedRecommendation(panel, entries) {
  const reason = panel.recommendation_reason;
  const hasReason = reason && typeof reason.text === 'string' && reason.text.trim() && entries.some(item => item.id === reason.product_id);
  const first = hasReason && entries.find(item => item.id === reason.product_id);
  if (first) return first.name + ' 추천해요. ' + reason.text.trim();
  return entries.map(item => item.name).join(', ') + (entries.length > 1 ? ' 중에서 골라보세요.' : ' 추천해요.');
}

export function conciseRecommendation(answer, question, events) {
  const panel = events?.findLast(event => event?.type === 'panel');
  if (panel?.kind !== 'recommendations' || !Array.isArray(panel.items)) return answer;
  const entries = panel.items.filter(item => typeof item?.name === 'string' && item.name.trim());
  if (!entries.length) return answer;
  const query = question.normalize('NFKC');
  const hasOffer = events.some(event => ['memo_offer', 'memo_action', 'barcode_request', 'barcode_not_found'].includes(event?.type));
  const structured = Object.hasOwn(panel, 'recommendation_reason') || panel.search?.display_mode === 'recommendations';
  if (structured && plainRequest.test(query) && !asksAboutRanking(query) && !detailQuestion.test(query) && !sizeQuestion.test(query)
      && !hasOffer && !protectedAnswer.test(answer)) {
    answer = listedRecommendation(panel, entries);
  } else {
    answer = removeTieAside(answer, query);
  }
  if (sizeQuestion.test(query)) return answer;
  const pack = /\s*\(?\s*\d+(?:[.,]\d+)*\s*(?:kg|g|ml|l)\s*\)?$/iu;
  const labels = entries.map(item => item.name.trim().replace(pack, '').trim());
  const escape = value => value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
  for (const [index, item] of entries.entries()) {
    const label = labels[index];
    if (!label || /[×*+]|\d\s*x$/iu.test(label.slice(-4)) || labels.indexOf(label) !== labels.lastIndexOf(label)) continue;
    const size = (item.name.trim().match(pack)?.[0] || item.unit || '').replace(/[()\s]/gu, '');
    if (!/^\d+(?:[.,]\d+)*(?:kg|g|ml|l)$/iu.test(size)) continue;
    const unit = escape(size).replace(/([\d])([a-z])/iu, '$1\\s*$2');
    const pattern = new RegExp(escape(label) + '\\s*(?:\\(\\s*' + unit + '\\s*\\)|' + unit + ')(?![a-z0-9]|당|씩|짜리|\\s*[×*])(?:(이에요|예요|[을를은는이가와과])(?=\\s|[.,!?]|$))?', 'giu');
    answer = answer.replace(pattern, (_, particle) => {
      if (!particle || !/[가-힣]$/u.test(label)) return label + (particle || '');
      const hasFinal = (label.charCodeAt(label.length - 1) - 0xac00) % 28 !== 0;
      if (particle === '이에요' || particle === '예요') return label + (hasFinal ? '이에요' : '예요');
      const pair = ['을를', '은는', '이가', '과와'].find(chars => chars.includes(particle));
      return label + pair[hasFinal ? 0 : 1];
    });
  }
  return answer;
}
