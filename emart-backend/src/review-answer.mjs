import { officialDetailItems } from './official-detail-catalog.mjs';
const officialById = new Map(officialDetailItems.map(item => [item.id, item]));

/** Keep review opinions separate from verified product facts in assistant output. */
export function productReviewAnswer(item, reviewStore) {
  let review = reviewStore.forProduct(item.id);
  const observed = item.official_detail_observation;
  const registered = officialById.get(item.id);
  const exactOfficialSku = registered && ['name', 'brand', 'unit'].every(key => registered[key] === item[key])
    && registered.official_detail_observation.sku_code === observed?.sku_code;
  if (review.source && (review.product_name !== item.name || review.brand !== item.brand || review.unit !== item.unit
    || (review.source.platform === 'EMART_APP' && (!exactOfficialSku || review.source.source_product_id !== observed.sku_code)))) {
    review = { ...review, product_name: item.name, brand: item.brand, unit: item.unit,
      status: 'unavailable', source: null, items: [], imported_review_count: 0 };
  }
  const available = review.status === 'available';
  const officialReview = review.source?.platform === 'EMART_APP';
  const sources = review.source ? [{ label: officialReview ? '이마트 공식 앱 상품 후기 출처' : 'SSG.COM 상품 후기 원문',
    url: review.source.url, checked_on: review.source.checked_on }] : [];
  const rows = [];
  const exactOfficial = exactOfficialSku
    && ['source_url', 'checked_on', 'rating', 'review_count'].every(key => registered.official_detail_observation[key] === observed[key]);
  const aggregate = exactOfficial && observed && observed.observed_name && Number.isFinite(observed.rating) && observed.rating >= 0 && observed.rating <= 5
    && Number.isSafeInteger(observed.review_count) && observed.review_count >= 0
    ? { platform: '이마트 공식 앱', rating_average: observed.rating, total_review_count: observed.review_count,
      checked_on: observed.checked_on, url: observed.source_url, scope: 'observed_aggregate_only' } : null;
  if (aggregate) {
    if (!officialReview || review.source.checked_on !== aggregate.checked_on)
      sources.push({ label: '이마트 공식 앱 만족도·후기 수', url: aggregate.url, checked_on: aggregate.checked_on });
    rows.push({ label: '이마트 앱 관측 만족도', value: `${aggregate.rating_average}/5` },
      { label: '이마트 앱 관측 후기 수', value: `${aggregate.total_review_count.toLocaleString('ko-KR')}건 · ${aggregate.checked_on} 확인` });
  }
  const reviewPlatform = officialReview ? '이마트 앱' : 'SSG';
  if (!officialReview || !aggregate) {
    if (review.source?.rating_average != null) rows.push({ label: `${reviewPlatform} 전체 평점`, value: `${review.source.rating_average}/5` });
    if (review.source?.total_review_count != null) rows.push({ label: `${reviewPlatform} 전체 후기`, value: `${review.source.total_review_count.toLocaleString('ko-KR')}건 · ${review.source.checked_on} 확인` });
  }
  for (const r of review.items) rows.push({ label: [r.published_on, r.rating == null ? null : `평점 ${r.rating}/5`].filter(Boolean).join(' · ') || '후기 요약', value: r.summary });
  const message = available ? `${item.name} · 후기 요약 ${review.imported_review_count}건`
    : aggregate ? `${item.name} · 공식 앱 만족도와 후기 수를 확인했어요. 개별 후기 내용은 확보되지 않았어요.` : '아직 연결된 후기가 없어요.';
  return { response: { ...review, message, ...(aggregate ? { official_app_aggregate: aggregate, aggregate_status: 'available' } : {}),
    interpretation: '공개된 개별 구매자 의견을 재서술한 요약이다. 상품 성분·건강 효과의 검증 근거나 전체 구매자의 대표 의견으로 단정하지 않는다. 등록된 요약 건수와 원문 전체 후기 수는 다르다. official_app_aggregate는 공식 앱의 관측 집계이며 개별 후기 의견이 아니다. 서로 다른 출처의 후기 수를 더하거나 확보하지 않은 내용을 만들어내지 않는다.' },
    panel: { type: 'panel', kind: 'product', title: '상품 후기', text: message, rows, items: [item], sources, notice: '' }, items: [item] };
}
