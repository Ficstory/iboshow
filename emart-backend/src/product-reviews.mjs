import { readFileSync } from 'node:fs';

const DEFAULT_DATA = new URL('../data/runtime/product-reviews.json', import.meta.url);
const HOSTS = new Set(['m.ssg.com', 'www.ssg.com', 'emart.ssg.com', 'm-emart.ssg.com']);
const fail = (condition, message) => { if (!condition) throw new TypeError(`Invalid product reviews: ${message}`); };
const object = (value, label) => fail(value !== null && typeof value === 'object' && !Array.isArray(value), label);
const text = (value, label) => fail(typeof value === 'string' && value.trim().length > 0, label);
const string = (value, label) => fail(typeof value === 'string', label);
const array = (value, label) => fail(Array.isArray(value), label);
function fields(value, names, label) {
  object(value, label);
  fail(Object.keys(value).every(key => names.includes(key)) && names.every(key => Object.hasOwn(value, key)), `${label} fields`);
}
function date(value, label) {
  fail(typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value), label);
  const parsed = new Date(`${value}T00:00:00.000Z`);
  fail(Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value, label);
}
function nullable(value, validate) { if (value !== null) validate(value); }

export function isSafeReviewSourceUrl(raw, sourceProductId, platform = 'SSG.COM') {
  try {
    const url = new URL(raw);
    if (typeof raw !== 'string' || !/^https:\/\//i.test(raw) || url.protocol !== 'https:'
      || url.username || url.password || url.port || url.hash || typeof sourceProductId !== 'string') return false;
    if (platform === 'EMART_APP') {
      return url.hostname === 'eapp.emart.com' && url.pathname === '/webapp/product/view'
        && /^\d{8,14}$/u.test(sourceProductId)
        && url.searchParams.getAll('sku_code').length === 1 && url.searchParams.get('sku_code') === sourceProductId;
    }
    return platform === 'SSG.COM' && HOSTS.has(url.hostname) && url.pathname === '/item/itemView.ssg'
      && /^\d{1,40}$/u.test(sourceProductId)
      && url.searchParams.getAll('itemId').length === 1 && url.searchParams.get('itemId') === sourceProductId;
  } catch { return false; }
}

/** Validate source-backed paraphrases and return isolated, read-only-by-copy product views. */
export function createProductReviews(input) {
  const raw = input === undefined ? JSON.parse(readFileSync(DEFAULT_DATA, 'utf8'))
    : typeof input === 'string' ? JSON.parse(input) : input;
  // Take ownership before validation so later caller mutations cannot invalidate the snapshot.
  const data = structuredClone(raw);
  fields(data, ['schema_version', 'dataset_version', 'collected_on', 'products', 'unavailable_products'], 'root');
  fail(data.schema_version === 1, 'schema_version'); text(data.dataset_version, 'dataset_version'); date(data.collected_on, 'collected_on');
  array(data.products, 'products'); array(data.unavailable_products, 'unavailable_products');
  const products = new Map(); const unavailable = new Map(); const reviewIds = new Set();
  for (const product of data.products) {
    fields(product, ['product_id', 'product_name', 'brand', 'unit', 'source', 'reviews'], 'product');
    text(product.product_id, 'product_id'); text(product.product_name, 'product_name');
    string(product.brand, 'brand'); string(product.unit, 'unit'); fail(!products.has(product.product_id), 'duplicate product_id');
    const source = product.source;
    fields(source, ['platform', 'url', 'source_product_id', 'checked_on', 'page_title', 'rating_average', 'total_review_count'], 'source');
    fail(isSafeReviewSourceUrl(source.url, source.source_product_id, source.platform), 'source platform/URL/product ID');
    if (source.platform === 'EMART_APP' && product.product_id.startsWith('app-sku-'))
      fail(product.product_id === 'app-sku-' + source.source_product_id, 'official SKU/product_id mismatch');
    date(source.checked_on, 'checked_on'); fail(source.checked_on <= data.collected_on, 'checked_on after collected_on'); text(source.page_title, 'page_title');
    nullable(source.rating_average, value => fail(typeof value === 'number' && Number.isFinite(value) && value >= 1 && value <= 5, 'rating_average'));
    nullable(source.total_review_count, value => fail(Number.isSafeInteger(value) && value >= 0, 'total_review_count'));
    array(product.reviews, 'reviews');
    for (const review of product.reviews) {
      // An explicit field list also rejects author/nickname aliases instead of inventing identities.
      fields(review, ['id', 'published_on', 'rating', 'summary', 'sentiment', 'topics', 'kind', 'source_locator'], 'review');
      text(review.id, 'review.id'); fail(!reviewIds.has(review.id), 'duplicate review.id'); reviewIds.add(review.id);
      nullable(review.published_on, value => { date(value, 'published_on'); fail(value <= source.checked_on, 'published_on after checked_on'); });
      nullable(review.rating, value => fail(Number.isInteger(value) && value >= 1 && value <= 5, 'review.rating'));
      text(review.summary, 'summary'); fail(review.kind === 'paraphrase', 'review.kind');
      fail(['positive', 'mixed', 'negative', 'neutral'].includes(review.sentiment), 'sentiment');
      array(review.topics, 'topics'); review.topics.forEach(value => text(value, 'topic'));
      fields(review.source_locator, ['excerpt', 'store'], 'source_locator');
      text(review.source_locator.excerpt, 'excerpt'); nullable(review.source_locator.store, value => text(value, 'store'));
    }
    fail(source.total_review_count === null || source.total_review_count >= product.reviews.length, 'imported count exceeds source count');
    products.set(product.product_id, product);
  }
  for (const entry of data.unavailable_products) {
    fields(entry, ['product_id', 'reason'], 'unavailable_product'); text(entry.product_id, 'unavailable product_id'); text(entry.reason, 'reason');
    fail(!products.has(entry.product_id) && !unavailable.has(entry.product_id), 'duplicate unavailable product_id'); unavailable.set(entry.product_id, entry.reason);
  }
  return Object.freeze({
    forProduct(productId) {
      text(productId, 'requested product_id');
      const product = products.get(productId);
      return structuredClone({
        schema_version: data.schema_version, dataset_version: data.dataset_version, collected_on: data.collected_on,
        product_id: productId, product_name: product?.product_name ?? null, brand: product?.brand ?? null, unit: product?.unit ?? null,
        status: product?.reviews.length ? 'available' : 'unavailable',
        imported_review_count: product?.reviews.length ?? 0,
        source: product?.source ?? null, items: product?.reviews ?? [],
        ...(unavailable.has(productId) ? { reason: unavailable.get(productId) } : {}),
      });
    },
  });
}
