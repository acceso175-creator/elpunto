import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { createDatabase } from './helpers/database.mjs';
import { comboImages, normalizeProductImages } from '../src/lib/productImages.js';
import { comboProduct } from '../src/lib/promotions.js';
import { decodePromotionImage, MAX_IMAGE_BYTES } from '../netlify/functions/_shared/promotionImages.js';
import { savePromotionImages } from '../src/lib/promotionImageUpload.js';

let database, role = 'admin', authenticated = true;
mock.module('../netlify/functions/_shared/requireAdmin.js', { namedExports: { requireAdmin: async () => authenticated ? { userId: 'admin', role } : { statusCode: 401, body: { error: 'Sesión requerida' } }, isAuthError: (value) => !!value.statusCode } });
mock.module('../netlify/functions/_supabaseAdmin.js', { namedExports: { getSupabaseAdmin: () => database, parseBody: (event) => JSON.parse(event.body || '{}'), json: (statusCode, body) => ({ statusCode, body: JSON.stringify(body) }) } });
const { handler: imageApi } = await import('../netlify/functions/admin-promotion-images.js');
const { handler: publicApi } = await import('../netlify/functions/public-promotions.js');
const { handler: adminApi } = await import('../netlify/functions/admin-promotions.js');
const promoId = '44444444-4444-4444-8444-444444444444';
const firstId = '22222222-2222-4222-8222-222222222222', secondId = '33333333-3333-4333-8333-333333333333';
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jWZkAAAAASUVORK5CYII=', 'base64');
const promo = (patch = {}) => ({ id: promoId, name: 'Combo prueba', kind: 'combo', enabled: true, starts_at: '2020-01-01T00:00:00Z', ends_at: '2099-01-01T00:00:00Z', combo_price: 100, combo_items: [{ product_id: firstId, quantity: 2 }, { product_id: secondId, quantity: 1 }], ...patch });
const products = () => [{ id: firstId, name: 'Torta', price: 75, images: [{ image_url: 'https://images.test/torta-1.webp' }, { imageUrl: 'https://images.test/torta-2.webp' }] }, { id: secondId, name: 'Jugo', price: 40, images: ['https://images.test/jugo.webp', 'https://images.test/torta-1.webp'] }];
const request = (httpMethod, body = {}) => ({ httpMethod, body: JSON.stringify(body) });
const upload = (patch = {}) => request('POST', { promotionId: promoId, mimeType: 'image/png', base64: png.toString('base64'), ...patch });

function storageDatabase(promotions = [promo()]) {
  const db = createDatabase({ promotions });
  const files = new Map(), calls = [];
  let version = 0;
  const api = {
    list: async (prefix) => {
      calls.push({ action: 'list', prefix });
      return { data: [...files.entries()].filter(([name]) => name.startsWith(`${prefix}/`)).map(([name, file]) => ({ name: name.slice(prefix.length + 1), updated_at: file.version })), error: null };
    },
    getPublicUrl: (path) => ({ data: { publicUrl: `https://images.test/${path}` } }),
    upload: async (path, buffer, options) => {
      calls.push({ action: 'upload', path, options });
      if (files.has(path) && !options.upsert) return { error: { statusCode: '409', message: 'Duplicate' } };
      files.set(path, { buffer, version: `version-${++version}` }); return { error: null };
    },
    remove: async (paths) => { calls.push({ action: 'remove', paths }); paths.forEach((path) => files.delete(path)); return { error: null }; }
  };
  db.storage = { from: () => api };
  return Object.assign(db, { files, storageCalls: calls, storageApi: api });
}

test('combo carousel includes every component, interleaves galleries and deduplicates URLs', () => {
  const items = products(), original = structuredClone(items);
  const images = comboImages(promo(), items);
  assert.deepEqual(images.map((image) => image.image_url), ['https://images.test/torta-1.webp', 'https://images.test/jugo.webp', 'https://images.test/torta-2.webp']);
  assert.deepEqual(images.map((image) => image.alt), ['Torta', 'Jugo', 'Torta']);
  assert.equal(comboProduct(promo(), items).images.length, 3);
  assert.deepEqual(items, original);
  items[0].images = [];
  assert.equal(comboImages(promo(), items)[0].image_url, 'https://images.test/jugo.webp');
});

test('custom gallery replaces only that combo and removing it restores component images', () => {
  const items = products(), custom = promo({ images: [{ slot: 0, image_url: 'https://images.test/custom.webp' }] });
  assert.deepEqual(comboProduct(custom, items).images.map((image) => image.image_url), ['https://images.test/custom.webp']);
  assert.equal(comboProduct(promo(), items).images.length, 3);
  assert.equal(comboProduct({ ...custom, images: [] }, items).images.length, 3);
  assert.deepEqual(comboImages(promo(), items.map((item) => ({ ...item, images: [] }))), []);
});

test('actual menu normalization retains Supabase image records and ignores unsafe image URLs', async () => {
  const source = await readFile(new URL('../src/main.jsx', import.meta.url), 'utf8');
  const start = source.indexOf('function normalizeMenu('), end = source.indexOf('\nfunction removableIngredientNames', start);
  const sandbox = { normalizeProductImages, normalizeIngredients: (value) => value || [], isUuid: () => true, categoryDescription: () => '', slugify: (value) => value };
  const normalized = vm.runInNewContext(source.slice(start, end) + '\nnormalizeMenu', sandbox)([{ id: 'menu', items: products() }]);
  assert.equal(normalized[0].items[0].images[0].image_url, 'https://images.test/torta-1.webp');
  assert.equal(normalized[0].items[1].images[0].image_url, 'https://images.test/jugo.webp');
  assert.deepEqual(normalizeProductImages(['data:image/png;base64,a', 'javascript:alert(1)', '//evil.test/a', null, {}, '/images/good.webp']).map((image) => image.image_url), ['/images/good.webp']);
});

test('image mutations require pricing administrator authorization and an existing combo', async () => {
  database = storageDatabase(); authenticated = false;
  assert.equal((await imageApi(upload())).statusCode, 401);
  authenticated = true; role = 'cashier';
  assert.equal((await imageApi(upload())).statusCode, 403); role = 'admin';
  assert.equal((await imageApi(upload({ promotionId: '../products' }))).statusCode, 400);
  assert.equal((await imageApi(upload({ promotionId: firstId }))).statusCode, 404);
  database.state.promotions[0].kind = 'percentage';
  assert.equal((await imageApi(upload())).statusCode, 400);
  assert.equal(database.storageCalls.length, 0);
});

test('image payload checks validate type, base64, signature and two megabyte limit', () => {
  assert.equal(decodePromotionImage(JSON.parse(upload().body)).buffer.length, png.length);
  for (const patch of [{ mimeType: 'image/svg+xml' }, { base64: 'bad!' }, { base64: '' }, { base64: png.toString('base64').replace(/=$/, '') }, { mimeType: 'image/jpeg' }, { base64: Buffer.alloc(MAX_IMAGE_BYTES + 1).toString('base64') }]) {
    assert.throws(() => decodePromotionImage({ mimeType: 'image/png', base64: png.toString('base64'), ...patch }));
  }
});

test('five custom image slots enforce limits, survive reload and refresh URLs when replaced', async () => {
  database = storageDatabase();
  let firstUrl;
  for (let index = 0; index < 5; index++) {
    const result = await imageApi(upload()); assert.equal(result.statusCode, 200, result.body);
    const images = JSON.parse(result.body).images; assert.equal(images.length, index + 1);
    if (!index) firstUrl = images[0].image_url;
  }
  assert.equal((await imageApi(upload())).statusCode, 400);
  const adminResult = JSON.parse((await adminApi(request('GET'))).body);
  assert.equal(adminResult.promotions[0].images.length, 5);
  const result = await imageApi(request('DELETE', { promotionId: promoId, slot: 0, storage_path: 'products/someone-else/photo' }));
  assert.equal(result.statusCode, 200);
  assert.deepEqual(database.storageCalls.find((call) => call.action === 'remove').paths, [`promotions/${promoId}/0`]);
  assert.equal((await imageApi(request('DELETE', { promotionId: promoId, slot: 5 }))).statusCode, 400);
  const replaced = JSON.parse((await imageApi(upload())).body);
  assert.notEqual(replaced.images[0].image_url, firstUrl);
  assert.equal(replaced.images.length, 5);
});

test('concurrent requests cannot overwrite a photo or exceed five slots', async () => {
  database = storageDatabase();
  for (let index = 0; index < 4; index++) assert.equal((await imageApi(upload())).statusCode, 200);
  const results = await Promise.all([imageApi(upload()), imageApi(upload())]);
  assert.deepEqual(results.map((result) => result.statusCode).sort(), [200, 409]);
  assert.equal(database.files.size, 5);
  assert.ok(database.storageCalls.filter((call) => call.action === 'upload').every((call) => call.options.upsert === false));
});

test('public responses expose custom image URLs only for active combos and tolerate Storage failure', async () => {
  database = storageDatabase([promo(), promo({ id: firstId, enabled: false, created_by: 'private-admin' })]);
  assert.equal((await imageApi(upload())).statusCode, 200);
  const result = JSON.parse((await publicApi(request('GET'))).body);
  assert.equal(result.promotions.length, 1);
  assert.deepEqual(Object.keys(result.promotions[0].images[0]), ['image_url']);
  assert.equal(result.promotions[0].created_by, undefined);
  database.storageApi.list = async () => ({ data: null, error: new Error('Storage unavailable') });
  const fallback = await publicApi(request('GET'));
  assert.equal(fallback.statusCode, 200); assert.deepEqual(JSON.parse(fallback.body).promotions[0].images, []);
  const adminResult = JSON.parse((await adminApi(request('GET'))).body);
  assert.match(adminResult.promotions[0].images_error, /No se pudieron cargar/);
});

test('failed batch reports completed operations so retry uploads only pending files', async () => {
  const files = [{ name: 'a.png', type: 'image/png' }, { name: 'b.png', type: 'image/png' }];
  let pendingFiles = [...files], pendingRemovals = [0], failSecond = true;
  const seen = [];
  const fakeRequest = async (name, { method, body }) => {
    assert.equal(name, 'admin-promotion-images'); assert.equal(body.promotionId, promoId);
    seen.push({ method, key: body.base64 ?? body.slot });
    if (body.base64 === 'b.png' && failSecond) throw Error('Connection interrupted');
    return { images: [] };
  };
  const run = () => savePromotionImages({ request: fakeRequest, promotionId: promoId, files: pendingFiles, removedSlots: pendingRemovals, readFile: async (file) => file.name, onRemoved: (slot) => { pendingRemovals = pendingRemovals.filter((value) => value !== slot); }, onUploaded: (file) => { pendingFiles = pendingFiles.filter((value) => value !== file); } });
  await assert.rejects(run(), /Connection interrupted/);
  assert.deepEqual(pendingRemovals, []); assert.deepEqual(pendingFiles, [files[1]]);
  failSecond = false; await run();
  assert.deepEqual(pendingFiles, []);
  assert.equal(seen.filter((call) => call.key === 'a.png').length, 1);
  assert.equal(seen.filter((call) => call.method === 'DELETE').length, 1);
});
