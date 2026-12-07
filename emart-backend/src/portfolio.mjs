import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { createApp } from './server.mjs';
import { createSourceBackedAdapter, sourceBackedItems } from './source-backed-catalog.mjs';
import { isMemoReadQuestion } from './search-intent.mjs';
import { explicitSelectedAdd } from './memo-actions.mjs';
import { companionShoppingRequest } from './personalization.mjs';

const catalog = new Map(sourceBackedItems.map(item => [item.id, item]));
const { relations } = JSON.parse(readFileSync(new URL('../data/runtime/product-relations.json', import.meta.url)));

// The public walkthrough uses only fixture data. No provider calls, account or remote database.
export async function portfolioReply({ question, selected_id, store_id, shopping_memo = [] }, adapter) {
  const selected = catalog.get(selected_id);
  if (isMemoReadQuestion(question) || /메모에 뭐/.test(question)) {
    const names = shopping_memo.filter(line => catalog.has(line.product_id))
      .map(line => catalog.get(line.product_id).name + ' × ' + line.quantity);
    return { answer: names.length ? names.join('\n') : '쇼핑메모가 비어 있어요. 상품 상세에서 원하는 상품을 담아 보세요.', events: [] };
  }
  if (selected && explicitSelectedAdd(question)) {
    if (shopping_memo.some(line => line.product_id === selected.id)) {
      return { answer: selected.name + '은 이미 쇼핑메모에 있어요.', events: [] };
    }
    return { answer: selected.name + '을 쇼핑메모에 담았어요.', events: [{
      type: 'memo_action', action_id: randomUUID(), product_id: selected.id, item: selected, quantity: 1,
    }] };
  }
  if (companionShoppingRequest(question) || /같이|함께|곁들|어울리|조합|추천.*이유|왜.*추천/.test(question)) {
    const anchor = selected ?? sourceBackedItems.find(item => item.aliases.some(alias => question.includes(alias)));
    if (!anchor) return { answer: '어떤 상품과 함께 먹을지 알려주세요. 상품 상세에서 ‘이 상품 질문하기’를 누르면 선택이 이어져요.', events: [] };
    const edges = relations.filter(edge => edge.from_product_id === anchor.id);
    return { answer: anchor.name + '에 곁들일 수 있는 예제 조합이에요.\n' + edges.map(edge => edge.reason).join('\n'),
      events: [{ type: 'panel', kind: 'recommendations', title: '함께 먹을 상품', items: edges.map(edge => catalog.get(edge.to_product_id)) }] };
  }
  const result = await adapter.products({ q: question, store_id, sort: 'recommended', limit: 8, offset: 0 });
  if (result.items.length) return { answer: result.items.length + '개 상품을 찾았어요. 카드를 눌러 자세히 보세요.', events: [{ type: 'products', items: result.items }] };
  if (selected) return { answer: '선택한 상품은 ' + selected.name + '이에요. “같이 먹을 상품을 추천해줘”로 조합과 이유를 볼 수 있어요.', events: [] };
  return { answer: '예제 목록에서 찾지 못했어요. 사과, 우유, 시리얼처럼 상품 이름으로 물어보세요.', events: [] };
}

export function createPortfolioServer() {
  return createApp({ adapter: createSourceBackedAdapter(), token: randomBytes(32).toString('hex'),
    webDemo: true, webDemoSecure: false, localReply: portfolioReply });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT || 8080);
  const server = createPortfolioServer();
  server.listen(port, '127.0.0.1', () => console.log('이보쇼 로컬 시연  http://127.0.0.1:' + server.address().port + '/demo/'));
}
