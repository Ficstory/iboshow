import { isMemoReadQuestion } from './search-intent.mjs';

// Only identity/list/quantity vocabulary authorizes a deterministic snapshot.
// Broader memo facts still bypass catalog search and reach their own tools.
export function isMemoSnapshotQuestion(text) {
  const scope = String(text ?? '').replace(/[.!?。]\s+/gu, ' ').replace(/어떤|무슨|뭐/gu, '');
  if (!isMemoReadQuestion(scope)) return false;
  const rest = String(text).normalize('NFKC').replace(/[\s\p{P}]/gu, '')
    .replace(/(?:보여|확인|조회|알려)(?:해)?(?:주세요|줄래요|줄래|줘|봐)?/gu, '')
    .replace(/뭐예요|뭔가요|뭐야|있어요|있나요|있어|예요|야/gu, '')
    .replace(/쇼핑메모|장바구니|들어있는|담아둔|담았던|정확한|이전에|현재|지금|방금|아까|내가|제가|앞서|메모|담긴|담은|담겨|있는|추가한|저장한|상품명|명칭|이름|수량|개수|몇개|목록|내역|내용|상품|제품|물건|전체|모두|각각|어떤|무슨|뭐|것|거|내|제/g, '')
    .replace(/(?:은|는|이|가|을|를|에|의|과|와|및|도)/g, '');
  return rest === '';
}

// The stored product name is an identifier label, not prose for a model to
// finish. Render exact names and quantities from the existing context tool.
export function memoReadReply(context) {
  if (context?.data_source !== 'current_shopping_memo' || !Array.isArray(context.items))
    return '현재 쇼핑메모 내용을 조회하지 못했어요. 상품명이나 수량을 추측하지 않을게요.';
  const items = context.items;
  if (items.some(row => !row?.item?.id || typeof row.item.name !== 'string' || !row.item.name.trim()
    || !Number.isSafeInteger(row.quantity) || row.quantity < 1))
    return '쇼핑메모의 상품명과 수량을 다시 확인해 주세요.';
  if (!items.length && !context.unavailable_count) return '현재 쇼핑메모에 담긴 상품이 없어요.';
  const listed = items.map(row => `“${row.item.name}” ${row.quantity}개`).join(', ');
  const unavailable = context.unavailable_count ? ` 상품정보를 조회하지 못한 항목 ${context.unavailable_count}건은 따로 확인이 필요해요.` : '';
  const truncated = context.truncated ? ' 화면에 표시된 항목 외에도 메모가 있어요.' : '';
  return (listed ? `쇼핑메모에는 ${listed}가 담겨 있어요.` : '현재 이름을 확인할 수 있는 메모 상품이 없어요.') + unavailable + truncated;
}
