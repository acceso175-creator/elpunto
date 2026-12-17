import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { createDatabase } from './helpers/database.mjs';
import { chihuahuaDateTimeISO, chihuahuaDateTimeInput, comboProduct, formatPromotionTimeRemaining, productPromotion, promotionState, promotionalMenu } from '../src/lib/promotions.js';
import { discountPolicy, validateManualDiscount } from '../netlify/functions/_shared/promotions.js';
import { pricePortalCart } from '../netlify/functions/_shared/portalCart.js';

let database, role = 'admin', authenticated = true;
const admin = () => ({ userId: '11111111-1111-4111-8111-111111111111', displayName: 'Andrés', role });
mock.module('../netlify/functions/_shared/requireAdmin.js', { namedExports: { requireAdmin: async () => authenticated ? admin() : { statusCode: 401, body: { error: 'Sesión requerida' } }, isAuthError: (result) => !!result.statusCode } });
mock.module('../netlify/functions/_supabaseAdmin.js', { namedExports: { getSupabaseAdmin: () => database, parseBody: (event) => JSON.parse(event.body || '{}'), json: (statusCode, body) => ({ statusCode, body: JSON.stringify(body) }) } });
const { handler: promotionApi } = await import('../netlify/functions/admin-promotions.js');
const { handler: settingsApi } = await import('../netlify/functions/admin-discount-settings.js');
const { handler: publicApi } = await import('../netlify/functions/public-promotions.js');
const { handler: capture } = await import('../netlify/functions/admin-manual-orders.js');
const productId = '22222222-2222-4222-8222-222222222222', drinkId = '33333333-3333-4333-8333-333333333333', promoId = '44444444-4444-4444-8444-444444444444';
const request = (method, body) => ({ httpMethod: method, body: JSON.stringify(body) });
const active = (patch = {}) => ({ id: promoId, name: 'Promo prueba', kind: 'percentage', enabled: true, starts_at: '2020-01-01T00:00:00Z', ends_at: '2099-01-01T00:00:00Z', percentage: 20, product_ids: [productId], combo_items: [], combo_price: null, ...patch });
function seed(promotions = []) { return {
  products: [{ id: productId, name: 'Torta', price: 100, available: true, cost: 40 }, { id: drinkId, name: 'Jugo', price: 50, available: true, cost: 15 }],
  promotions, admin_discount_settings: [{ id: true, max_discount_percent: 20 }],
  product_ingredients: [{ product_id: productId, name: 'Cebolla', removable: true }],
  product_option_groups: [{ id: 'protein', product_id: productId, name: 'Proteína', required: true, selection_type: 'single', min_select: 1, max_select: 1, is_active: true }],
  product_options: [{ id: 'egg', group_id: 'protein', name: 'Huevo', price_delta: 5, is_active: true }], product_option_templates: [], option_template_items: [], admin_orders: [], admin_order_items: []
}; }
const basicCart = () => [{ productId, quantity: 2, unitPrice: 1, selectedOptions: [{ optionId: 'egg', priceDelta: 999 }] }];
const combo = () => active({ kind: 'combo', percentage: null, product_ids: [], combo_items: [{ product_id: productId, quantity: 2 }, { product_id: drinkId, quantity: 1 }], combo_price: 200 });

test('schedule is inclusive at start and exclusive at end; pause always wins', () => {
  const promo = active({ starts_at: '2026-12-03T15:00:00Z', ends_at: '2026-12-03T19:00:00Z' });
  assert.equal(promotionState(promo, Date.parse('2026-12-03T14:59:59Z')), 'scheduled');
  assert.equal(promotionState(promo, Date.parse(promo.starts_at)), 'active');
  assert.equal(promotionState(promo, Date.parse(promo.ends_at)), 'expired');
  assert.equal(promotionState({ ...promo, enabled: false }, Date.parse(promo.starts_at)), 'paused');
});
test('countdown formats long promotions and stays above zero until expiration', () => {
  const endsAt = '2026-12-09T19:00:00Z';
  const end = Date.parse(endsAt);
  assert.equal(formatPromotionTimeRemaining(endsAt, end - 90061000), '1 d 01:01:01');
  assert.equal(formatPromotionTimeRemaining(endsAt, end - 121000), '00:02:01');
  assert.equal(formatPromotionTimeRemaining(endsAt, end - 1), '00:00:01');
  assert.equal(formatPromotionTimeRemaining(endsAt, end), null);
  assert.equal(formatPromotionTimeRemaining('invalid', end), null);
});
test('only visible discounts and combos that opt in carry a countdown', () => {
  const products = [{ id: productId, price: 100 }, { id: drinkId, price: 50 }];
  const menu = [{ id: 'birria', items: products }];
  const now = Date.parse('2026-12-09T17:00:00Z');
  const endsAt = '2026-12-09T19:00:00Z';
  const campaign = active({ show_countdown: true, ends_at: endsAt });
  const packageOffer = { ...combo(), id: 'combo', show_countdown: true, ends_at: endsAt };
  const options = { includePercentageProducts: true };
  const [featured, original] = promotionalMenu(menu, [campaign, packageOffer], now, options);
  assert.equal(featured.items[0].promotionCountdownEndsAt, endsAt);
  assert.equal(featured.items[1].promotionCountdownEndsAt, endsAt);
  assert.equal(original.items[0].promotionCountdownEndsAt, endsAt);
  assert.equal(original.items[1].promotionCountdownEndsAt, undefined);
  const stronger = active({ id: 'stronger', percentage: 30, show_countdown: false });
  const [overlap] = promotionalMenu(menu, [campaign, stronger], now, options);
  assert.equal(overlap.items[0].discountPrice, 70);
  assert.equal(overlap.items[0].promotionCountdownEndsAt, undefined);
  assert.deepEqual(promotionalMenu(menu, [campaign, packageOffer], Date.parse(endsAt), options), menu);
});
test('Chihuahua input converts consistently regardless of the server timezone', () => {
  assert.equal(chihuahuaDateTimeISO('2026-12-03T09:00'), '2026-12-03T15:00:00.000Z');
  assert.equal(chihuahuaDateTimeInput('2026-12-03T15:00:00Z'), '2026-12-03T09:00');
  assert.throws(() => chihuahuaDateTimeISO('2026-02-30T09:00'));
});
test('best price wins over another promotion and the permanent discount without stacking', () => {
  const product = { id: productId, price: 100, discountActive: true, discountPrice: 90 };
  const promos = [active({ percentage: 10 }), active({ percentage: 20 }), active({ percentage: 50, enabled: false })];
  assert.equal(productPromotion(product, promos).price, 80);
  assert.equal(productPromotion({ ...product, discountPrice: 70 }, promos).price, 70);
  assert.equal(productPromotion({ ...product, price: null }, promos).price, null);
});
test('the storefront lists active campaign products once and keeps their prices in both categories', () => {
  const now = Date.parse('2026-12-09T17:00:00Z');
  const end = '2026-12-09T19:00:00Z';
  const products = [
    { id: productId, price: 100, available: true },
    { id: drinkId, price: 50, discountActive: true, discountPrice: 30, available: true },
    { id: 'sold-out', price: 70, available: false },
    { id: 'unrelated', price: 65, available: true }
  ];
  const menu = [{ id: 'birria', items: products }];
  const campaigns = [
    active({ name: 'Miércoles de birria', ends_at: end, product_ids: products.slice(0, 3).map(({ id }) => id) }),
    active({ id: 'overlap', ends_at: end, percentage: 10 }),
    active({ id: 'paused', enabled: false, product_ids: ['unrelated'] }),
    active({ id: 'scheduled', starts_at: '2026-12-09T20:00:00Z', product_ids: ['unrelated'] })
  ];
  const options = { includePercentageProducts: true };
  const [featured, original] = promotionalMenu(menu, campaigns, now, options);
  assert.equal(featured.id, 'promociones');
  assert.deepEqual(featured.items.map(({ id }) => id), [productId, drinkId]);
  assert.equal(featured.items[0], original.items[0]);
  assert.equal(featured.items[0].discountPrice, 80);
  assert.equal(featured.items[1], original.items[1]);
  assert.equal(featured.items[1].discountPrice, 30);
  assert.equal(featured.items[1].promotionId, undefined);
  assert.deepEqual(promotionalMenu(menu, campaigns, Date.parse(end), options).map(({ id }) => id), ['birria']);
  assert.deepEqual(promotionalMenu(menu, campaigns, now).map(({ id }) => id), ['birria']);
});
test('combos and campaign products share the storefront promotions category with existing items', () => {
  const menu = [
    { id: 'birria', items: [{ id: productId, price: 100 }] },
    { id: 'promociones', items: [{ id: drinkId, price: 50 }] }
  ];
  const campaigns = [active({ product_ids: [productId, drinkId] }), { ...combo(), id: 'combo' }];
  const result = promotionalMenu(menu, campaigns, Date.parse('2026-12-09T17:00:00Z'), { includePercentageProducts: true });
  assert.deepEqual(result.map(({ id }) => id), ['promociones', 'birria']);
  assert.deepEqual(result[0].items.map(({ id }) => id), ['promo:combo', productId, drinkId]);
});
test('server recalculates promotional base and option surcharges; forged prices are ignored', async () => {
  database = createDatabase(seed([active()]));
  const result = await pricePortalCart(database, basicCart());
  assert.equal(result[0].unit_price, 85); assert.equal(result[0].line_total, 170);
  assert.equal(result[0].original_price, 100); assert.equal(result[0].discount_price, 80);
  assert.match(result[0].notes, /Promo prueba/);
});
test('an expired or paused selection is rejected before any order is inserted', async () => {
  for (const promo of [active({ ends_at: '2020-01-02T00:00:00Z' }), active({ enabled: false }), active({ product_ids: [drinkId] })]) {
    database = createDatabase(seed([promo]));
    await assert.rejects(pricePortalCart(database, [{ ...basicCart()[0], promotionId: promoId }]), /terminó|pausada/);
    assert.equal(database.state.admin_orders.length, 0);
  }
});
test('combo price, component quantities, extras and removals match the public menu', async () => {
  database = createDatabase(seed([combo()]));
  const products = [{ id: productId, name: 'Torta', price: 100, available: true, ingredients: [{ name: 'Cebolla', removable: true }], optionGroups: [{ id: 'protein', name: 'Proteína', required: true, selectionType: 'single', minSelect: 1, maxSelect: 1, options: [{ id: 'egg', name: 'Huevo', priceDelta: 5 }] }] }, { id: drinkId, name: 'Jugo', price: 50, available: true }];
  const menuCombo = comboProduct(combo(), products);
  assert.equal(menuCombo.price, 250); assert.equal(menuCombo.discountPrice, 200);
  assert.equal(menuCombo.optionGroups[0].options[0].priceDelta, 10);
  const chosenId = menuCombo.optionGroups[0].options[0].id;
  const result = await pricePortalCart(database, [{ productId: menuCombo.id, quantity: 2, selectedOptions: [{ optionId: chosenId }], removedIngredients: ['Torta: Cebolla'] }]);
  assert.equal(result[0].product_id, null); assert.equal(result[0].unit_price, 210); assert.equal(result[0].line_total, 420);
  assert.equal(result[0].cost, 95); assert.match(result[0].notes, /2× Torta \+ 1× Jugo/);
  assert.equal(result[0].selected_options[0].priceDelta, 10);
  assert.deepEqual(result[0].removed_ingredients, ['Torta: Cebolla']);
  await assert.rejects(pricePortalCart(database, [{ productId: menuCombo.id, quantity: 1, selectedOptions: [] }]), /Proteína/);
  assert.equal(promotionalMenu([{ id: 'menu', items: products }], [combo()])[0].items[0].id, menuCombo.id);
});
test('a combo disappears and cannot be purchased if a component is missing or sold out', async () => {
  const data = seed([combo()]); data.products[1].available = false; database = createDatabase(data);
  await assert.rejects(pricePortalCart(database, [{ productId: `promo:${promoId}`, quantity: 1 }]), /disponible/);
  assert.equal(comboProduct(combo(), [{ id: productId, price: 100 }]), null);
});
test('public combo selection preserves identical option names from different component groups', async () => {
  const data = seed([combo()]);
  data.product_option_groups.push({ ...data.product_option_groups[0], id: 'drink-choice', product_id: drinkId });
  data.product_options.push({ ...data.product_options[0], id: 'drink-egg', group_id: 'drink-choice' });
  database = createDatabase(data);
  const products = data.products.map((product) => ({ ...product, optionGroups: data.product_option_groups.filter((group) => group.product_id === product.id).map((group) => ({ ...group, minSelect: 1, maxSelect: 1, selectionType: 'single', options: data.product_options.filter((option) => option.group_id === group.id).map((option) => ({ ...option, priceDelta: option.price_delta })) })) }));
  const item = comboProduct(combo(), products), selections = Object.fromEntries(item.optionGroups.map((group) => [group.id, [group.options[0].id]]));
  const source = await readFile(new URL('../src/main.jsx', import.meta.url), 'utf8');
  const start = source.indexOf('  function handleAdd()', source.indexOf('function ProductCard('));
  const end = source.indexOf('\n  return (', start);
  let payload;
  vm.runInNewContext(source.slice(start, end) + '\nhandleAdd()', { item, categoryId: 'promociones', optionGroups: item.optionGroups, selectedOptionIds: selections, selectedOptions: {}, quantity: 1, removed: [], effectivePrice: item.discountPrice, isUuid: () => false, addToCart: (value) => { payload = value; }, setOptionError: (error) => { throw Error(error); }, requiredOptionError: () => 'Missing option' });
  assert.equal(payload.selectedOptions.length, 2);
  const priced = await pricePortalCart(database, JSON.parse(JSON.stringify([payload])));
  assert.equal(priced[0].unit_price, 215); assert.equal(priced[0].selected_options.length, 2);
});
test('legacy combo options use the same stable IDs and prices as the public selector', async () => {
  const data = seed([combo()]); data.product_option_groups = []; data.product_options = [];
  data.products[0].options = [{ name: 'Proteína', values: ['Huevo', 'Birria +$25'] }]; database = createDatabase(data);
  const result = await pricePortalCart(database, [{ productId: `promo:${promoId}`, quantity: 1, selectedOptions: [{ optionId: 'combo:0:legacy:0:1' }] }]);
  assert.equal(result[0].unit_price, 250); assert.equal(result[0].selected_options[0].name, 'Birria +$25');
});
test('100% discounts preserve legitimate zero prices with paid extras', async () => {
  database = createDatabase(seed([active({ percentage: 100 })]));
  const result = await pricePortalCart(database, basicCart());
  assert.equal(result[0].effective_price, 0); assert.equal(result[0].unit_price, 5);
});
test('manual percentages are bounded on the server, ignoring a forged discount amount', async () => {
  database = createDatabase(seed());
  assert.equal(await validateManualDiscount(database, 99.99, { discountPercent: 20, discountTotal: 0.01 }), 20);
  for (const percent of [-1, 21, 101, 1.2, 'abc', Infinity]) await assert.rejects(validateManualDiscount(database, 100, { discountPercent: percent }));
  assert.equal(await validateManualDiscount(database, 100, { discountPercent: 0 }), 0);
  await assert.rejects(validateManualDiscount(database, 100, { discountTotal: 20.01 }), /máximo/);
  database.state.admin_discount_settings[0].max_discount_percent = 0;
  await assert.rejects(validateManualDiscount(database, 100, { discountPercent: 1 }), /0%/);
  database.state.admin_discount_settings[0].max_discount_percent = 100;
  assert.equal(await validateManualDiscount(database, 100, { discountPercent: 100 }), 100);
});
test('an unchanged historical discount is preserved while an increased discount is rejected', async () => {
  database = createDatabase(seed()); database.state.admin_discount_settings[0].max_discount_percent = 10;
  const previous = { subtotal: 100, discount_total: 20 };
  assert.equal(await validateManualDiscount(database, 100, { discountTotal: 20 }, previous), 20);
  await assert.rejects(validateManualDiscount(database, 110, { discountTotal: 20 }, previous), /10%/);
});
test('manual capture persists the discounted total and cannot bypass the cap with another request', async () => {
  database = createDatabase(seed());
  const body = { orderType: 'mostrador', paymentMethod: 'efectivo', status: 'pagado', discountPercent: 20, items: [{ productName: 'Torta', quantity: 1, unitPrice: 100 }] };
  let result = await capture(request('POST', body));
  assert.equal(result.statusCode, 201, result.body);
  const order = JSON.parse(result.body).order;
  assert.equal(order.discount_total, 20); assert.equal(order.total, 80);
  result = await capture(request('POST', { ...body, discountPercent: 21 }));
  assert.equal(result.statusCode, 400); assert.equal(database.state.admin_orders.length, 1);
  result = await capture(request('PATCH', { id: order.id, action: 'edit', expectedUpdatedAt: order.updated_at, ...body, discountPercent: 90 }));
  assert.equal(result.statusCode, 400); assert.equal(database.state.admin_orders[0].total, 80);
});
test('manual combo capture returns canonical receipt lines and prices', async () => {
  database = createDatabase(seed([combo()]));
  const result = await capture(request('POST', { orderType: 'mostrador', paymentMethod: 'efectivo', status: 'pagado', discountPercent: 10, items: [{ catalogItem: true, productId: `promo:${promoId}`, promotionId: promoId, productName: 'Forged', quantity: 1, unitPrice: 1, selectedOptions: [{ optionId: 'combo:0:egg' }], removedIngredients: ['Torta: Cebolla'] }] }));
  assert.equal(result.statusCode, 201, result.body);
  const order = JSON.parse(result.body).order;
  assert.equal(order.subtotal, 210); assert.equal(order.discount_total, 21); assert.equal(order.total, 189);
  assert.equal(order.admin_order_items[0].product_name, 'Promo prueba'); assert.match(order.admin_order_items[0].item_notes, /Sin: Torta: Cebolla/);
});
test('settings require administrator privileges and persist the configured cap', async () => {
  database = createDatabase(seed());
  let result = await settingsApi(request('PATCH', { maxDiscountPercent: 35 }));
  assert.equal(result.statusCode, 200); assert.equal((await discountPolicy(database)).maxDiscountPercent, 35);
  for (const max of ['', null, -1, 101, 1.5]) assert.equal((await settingsApi(request('PATCH', { maxDiscountPercent: max }))).statusCode, 400);
  role = 'cashier'; assert.equal((await settingsApi(request('PATCH', { maxDiscountPercent: 100 }))).statusCode, 403);
  assert.equal(JSON.parse((await settingsApi(request('GET'))).body).maxDiscountPercent, 35);
  role = 'admin'; authenticated = false;
  assert.equal((await settingsApi(request('GET'))).statusCode, 401); authenticated = true;
});
test('promotion API validates dates, discounts and combo pricing, then persists a schedule', async () => {
  database = createDatabase(seed());
  for (const patch of [{ ends_at: active().starts_at }, { product_ids: [] }, { percentage: 101 }, { percentage: 0 }, { percentage: 10.5 }, { product_ids: ['invalid'] }, { kind: 'combo', combo_items: combo().combo_items, combo_price: 250 }]) assert.equal((await promotionApi(request('POST', { ...active(), ...patch }))).statusCode, 400);
  const result = await promotionApi(request('POST', active()));
  assert.equal(result.statusCode, 201, result.body); assert.equal(database.state.promotions.length, 1);
  role = 'cashier'; assert.equal((await promotionApi(request('POST', active()))).statusCode, 403); role = 'admin';
});
test('public endpoint exposes only active promotional fields without admin identities', async () => {
  database = createDatabase(seed([active({ created_by: 'private', updated_by: 'private' }), active({ id: 'other', enabled: false }), active({ id: 'future', starts_at: '2098-01-01T00:00:00Z' })]));
  const result = await publicApi(request('GET'));
  assert.equal(result.statusCode, 200);
  const data = JSON.parse(result.body); assert.equal(data.promotions.length, 1); assert.equal(data.promotions[0].created_by, undefined); assert.equal(data.promotions[0].updated_by, undefined);
});
test('an admin can create a countdown and toggle it independently of discount conflicts', async () => {
  database = createDatabase(seed());
  const created = await promotionApi(request('POST', active({ discount_mode: 'stack', show_countdown: true })));
  assert.equal(created.statusCode, 201, created.body);
  const promo = JSON.parse(created.body).promotion;
  assert.equal(promo.show_countdown, true);
  Object.assign(database.state.products[0], { discount_active: true, discount_price: 75 });
  const toggleCountdown = (value) => promotionApi(request('PATCH', { id: promo.id, action: 'countdown', show_countdown: value }));
  assert.equal((await toggleCountdown('false')).statusCode, 400);
  const disabled = await toggleCountdown(false);
  assert.equal(disabled.statusCode, 200, disabled.body);
  const updated = JSON.parse(disabled.body).promotion;
  assert.equal(updated.show_countdown, false);
  assert.equal(updated.discount_mode, 'stack');
  assert.equal(updated.ends_at, promo.ends_at);
  assert.equal(updated.enabled, true);
  assert.equal(JSON.parse((await publicApi(request('GET'))).body).promotions[0].show_countdown, false);
  assert.equal((await toggleCountdown(true)).statusCode, 200);
  assert.equal(JSON.parse((await publicApi(request('GET'))).body).promotions[0].show_countdown, true);
  assert.equal(JSON.parse((await promotionApi(request('GET'))).body).promotions[0].show_countdown, true);
});
test('legacy promotion tables expose countdowns as off and accept ordinary saves before migration', async () => {
  database = createDatabase(seed([active()]), { fail: (query) => {
    const values = Array.isArray(query.payload) ? query.payload[0] : query.payload;
    return query.table === 'promotions' && values && Object.hasOwn(values, 'show_countdown')
      ? { code: 'PGRST204', message: "Could not find the 'show_countdown' column" }
      : null;
  } });
  const blocked = await promotionApi(request('PATCH', { id: promoId, action: 'countdown', show_countdown: true }));
  assert.equal(blocked.statusCode, 503);
  assert.match(JSON.parse(blocked.body).error, /promotion_countdown\.sql/);
  assert.equal((await promotionApi(request('POST', active({ show_countdown: false })))).statusCode, 201);
  assert.equal(JSON.parse((await publicApi(request('GET'))).body).promotions.every((promo) => promo.show_countdown === false), true);
});
test('a promotion can be paused even after a selected product was removed', async () => {
  const data = seed([combo()]); data.products = []; database = createDatabase(data);
  const result = await promotionApi(request('PATCH', { id: promoId, action: 'toggle', enabled: false }));
  assert.equal(result.statusCode, 200, result.body); assert.equal(database.state.promotions[0].enabled, false);
});
test('old databases keep the menu working and reject settings writes with migration instructions', async () => {
  database = createDatabase(seed(), { fail: (query) => ['promotions', 'admin_discount_settings'].includes(query.table) ? { code: 'PGRST205', message: 'Missing table' } : null });
  assert.deepEqual(await discountPolicy(database), { maxDiscountPercent: 20, configured: false });
  assert.equal((await publicApi(request('GET'))).statusCode, 200);
  assert.equal((await promotionApi(request('GET'))).statusCode, 503);
  const result = await settingsApi(request('PATCH', { maxDiscountPercent: 30 }));
  assert.equal(result.statusCode, 503); assert.match(JSON.parse(result.body).error, /promotions_and_discounts.sql/);
});

test('replacement uses the normal price and stacking uses the discounted price, including server surcharges', async () => {
  for (const [mode, expected] of [['replace',80],['stack',56]]) {
    const data = seed([active({ discount_mode: mode })]);
    Object.assign(data.products[0], { discount_active: true, discount_price: 70 });
    database = createDatabase(data);
    const result = await pricePortalCart(database, basicCart());
    assert.equal(result[0].effective_price, expected);
    assert.equal(result[0].unit_price, expected + 5);
    assert.equal(result[0].line_total, (expected + 5) * 2);
    assert.equal(data.products[0].discount_price, 70);
    assert.equal(database.state.products[0].discount_active, true);
    const menu = promotionalMenu([{ id:'menu', items:data.products }], data.promotions);
    assert.equal(menu[0].items[0].discountPrice, expected);
  }
});
test('the previous individual discount returns on expiry, pause and before a scheduled start', () => {
  const product = { id:productId, price:100, discount_price:70, discount_active:true };
  const now = Date.parse('2026-12-03T18:00:00Z');
  for (const mode of ['replace','stack']) for (const patch of [{enabled:false},{ends_at:'2026-12-03T18:00:00Z'},{starts_at:'2026-12-03T19:00:00Z'}]) {
    const result = productPromotion(product, [active({discount_mode:mode,...patch})], now);
    assert.equal(result.price,70); assert.equal(result.promotion,null);
    assert.equal(product.discount_price,70); assert.equal(product.discount_active,true);
  }
});
test('multiple active promotions choose one price without applying promotional percentages twice', () => {
  const product = { id:productId, price:100, discount_price:70, discount_active:true };
  const result = productPromotion(product,[active({discount_mode:'stack',percentage:10}),active({id:'other',discount_mode:'replace',percentage:50})]);
  assert.equal(result.price,50);
});
test('activation asks for a fresh discount decision before creating a promotion and preserves the product discount', async () => {
  for (const mode of ['replace','stack']) {
    const data=seed(); Object.assign(data.products[0],{discount_active:true,discount_price:70}); database=createDatabase(data);
    const first=await promotionApi(request('POST',active()));
    assert.equal(first.statusCode,409,first.body);
    const conflict=JSON.parse(first.body);
    assert.equal(conflict.code,'PROMOTION_DISCOUNT_CONFLICT'); assert.equal(conflict.conflicts[0].name,'Torta'); assert.equal(conflict.conflicts[0].discount_price,70);
    assert.equal(database.state.promotions.length,0);
    assert.equal(database.calls.filter((call)=>['insert','update'].includes(call.action)).length,0);
    const result=await promotionApi(request('POST',{...active(),discount_mode:mode,discount_conflict_token:conflict.conflictToken}));
    assert.equal(result.statusCode,201,result.body); assert.equal(database.state.promotions[0].discount_mode,mode);
    assert.equal(database.state.products[0].discount_active,true); assert.equal(database.state.products[0].discount_price,70);
    const publicResult=JSON.parse((await publicApi(request('GET'))).body);
    assert.equal(publicResult.promotions[0].discount_mode,mode);
  }
});
test('a price changed while the conflict dialog is open requires a new confirmation', async () => {
  const data=seed(); Object.assign(data.products[0],{discount_active:true,discount_price:70}); database=createDatabase(data);
  const old=JSON.parse((await promotionApi(request('POST',active()))).body);
  database.state.products[0].discount_price=65;
  const result=await promotionApi(request('POST',{...active(),discount_mode:'stack',discount_conflict_token:old.conflictToken}));
  assert.equal(result.statusCode,409); const fresh=JSON.parse(result.body);
  assert.notEqual(fresh.conflictToken,old.conflictToken); assert.equal(fresh.conflicts[0].discount_price,65); assert.equal(database.state.promotions.length,0);
  assert.equal((await promotionApi(request('POST',{...active(),discount_mode:'stack',discount_conflict_token:fresh.conflictToken}))).statusCode,201);
});
test('resuming a paused promotion also checks conflicts, while pausing needs no discount decision', async () => {
  const data=seed([active({enabled:false})]); Object.assign(data.products[0],{discount_active:true,discount_price:70}); database=createDatabase(data);
  const body={id:promoId,action:'toggle',enabled:true};
  const first=await promotionApi(request('PATCH',body)); assert.equal(first.statusCode,409);
  assert.equal(database.state.promotions[0].enabled,false);
  const conflict=JSON.parse(first.body);
  const resumed=await promotionApi(request('PATCH',{...body,discount_mode:'replace',discount_conflict_token:conflict.conflictToken}));
  assert.equal(resumed.statusCode,200,resumed.body); assert.equal(database.state.promotions[0].discount_mode,'replace');
  assert.equal((await promotionApi(request('PATCH',{...body,enabled:false}))).statusCode,200);
});
test('missing policy column gives migration instructions and never claims to save the decision', async () => {
  database=createDatabase(seed(),{fail:(query)=>query.table==='promotions'&&query.action==='insert'&&Object.hasOwn(query.payload[0],'discount_mode')?{code:'PGRST204',message:"Could not find the 'discount_mode' column of 'promotions' in the schema cache"}:null});
  const result=await promotionApi(request('POST',active()));
  assert.equal(result.statusCode,503,result.body); assert.match(JSON.parse(result.body).error,/promotion_discount_policy.sql/); assert.equal(database.state.promotions.length,0);
});
