import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { test } from 'node:test';
import { BUSINESS_WHATSAPP, orderWhatsAppLink } from '../src/businessConfig.js';

const source = await readFile(new URL('../src/main.jsx',import.meta.url),'utf8');
function functionSource(start,end) {
  const from=source.indexOf(start),to=source.indexOf(end,from);
  assert.ok(from>=0&&to>from);
  return source.slice(from,to);
}
const buildMessageSource=functionSource('  function buildMessage(', '  async function startStripeCheckout(');
const prepareSource = functionSource('  async function prepareWhatsAppOrder()', '\n  return (');
const prepareOrder = new vm.Script(`${buildMessageSource}\n${prepareSource}\nprepareWhatsAppOrder()`);
function messageContext(overrides={}) {
  return {cart:[{name:'Torta',price:95,quantity:1},{name:'Especial',price:null,quantity:1}],cartTotal:95,hasPriceConfirmation:true,orderType:'recoger',address:'',geoLink:'',notes:'',profile:{name:'Cliente',phone:''},payment:'efectivo',selectedPaymentLabel:'Efectivo',createOrderNumber:()=> 'EP-QUOTE',formatMoney:(value)=>'$'+Number(value).toFixed(2),selectedOptionsText:()=>'',calculateLine:(item)=>Number(item.price)||0,hasNumericPrice:(item)=>Number(item.price)>0,...overrides};
}
test('mixed carts identify unpriced lines and leave the total pending in WhatsApp',()=>{
  const message=vm.runInNewContext(buildMessageSource+'\nbuildMessage()',messageContext());
  assert.match(message,/Especial.*Precio por confirmar/);
  assert.match(message,/Total estimado: Por confirmar/);
  assert.doesNotMatch(message,/Total estimado: \$95/);
});
test('registered orders use the persisted names, line prices and total in WhatsApp',()=>{
  const context=messageContext({hasPriceConfirmation:false,saved:[{product_name:'Torta guardada',quantity:2,unit_price:150,line_total:300,selected_options:[],removed_ingredients:[]}],savedTotal:300});
  const message=vm.runInNewContext(buildMessageSource+"\nbuildMessage('EP-SAVED',saved,savedTotal)",context);
  assert.match(message,/Orden: EP-SAVED/);assert.match(message,/2 x Torta guardada/);assert.match(message,/Total estimado: \$300.00/);
});
function checkoutContext(overrides = {}) {
  let draft;
  const notices = [];
  const context = {
    ...messageContext(),
    sendingOrder: false,
    preparedOrder: null,
    orderPayload: { cart: [{ name: 'Torta', quantity: 1 }], paymentMethod: 'efectivo' },
    orderSignature: 'order-form',
    submission: { current: { signature: '', id: '' } },
    createStableUuid: () => 'order-request-id',
    portalOrderAuth: async () => ({ headers: { 'Content-Type': 'application/json' }, userId: null }),
    setSendingOrder() {},
    setWhatsappDraft(value) { draft = value; },
    setOrderNotice(value) { notices.push(value); },
    bumpMetric() {},
    ...overrides
  };
  return { context, notices, get draft() { return draft; } };
}

test('unpriced WhatsApp orders prepare a quote without creating a zero-price sale', async () => {
  const checkout = checkoutContext({ fetch: () => assert.fail('A quote must skip registration') });
  await prepareOrder.runInNewContext(checkout.context);
  assert.match(checkout.draft.message, /Especial.*Precio por confirmar/);
  assert.match(checkout.draft.notice, /cotización/);
});

test('a delivery quote still requires an address or a map link', async () => {
  const checkout = checkoutContext({ orderType: 'domicilio' });
  await prepareOrder.runInNewContext(checkout.context);
  assert.equal(checkout.draft, undefined);
  assert.match(checkout.notices.at(-1), /dirección/);
});

test('priced orders prepare the WhatsApp message only after registration', async () => {
  const savedOrder = {
    orderNumber: 'EP-SAVED',
    items: [{ product_name: 'Torta guardada', quantity: 2, line_total: 300 }],
    total: 300
  };
  let reply;
  const response = new Promise((resolve) => { reply = resolve; });
  const checkout = checkoutContext({ hasPriceConfirmation: false, fetch: () => response });
  const preparation = prepareOrder.runInNewContext(checkout.context);
  assert.equal(checkout.draft, undefined);

  reply({ ok: true, json: async () => savedOrder });
  await preparation;

  assert.equal(checkout.draft.signature, checkout.context.orderSignature);
  assert.match(checkout.draft.message, /Orden: EP-SAVED/);
  assert.match(checkout.draft.message, /2 x Torta guardada/);
  assert.match(checkout.draft.notice, /Abre WhatsApp y toca Enviar/);
});

test('a retry keeps the same request ID and an invalid response never prepares a message', async () => {
  const requestIds = [];
  let nextId = 0;
  const checkout = checkoutContext({
    hasPriceConfirmation: false,
    createStableUuid: () => 'request-' + ++nextId,
    async fetch(_url, options) {
      requestIds.push(JSON.parse(options.body).requestId);
      return { ok: true, json: async () => ({}) };
    }
  });

  await prepareOrder.runInNewContext(checkout.context);
  assert.equal(checkout.draft, undefined);
  assert.match(checkout.notices.at(-1), /No se pudo registrar/);

  await prepareOrder.runInNewContext(checkout.context);
  assert.deepEqual(requestIds, ['request-1', 'request-1']);
});

test('WhatsApp links preserve the order text and use the app link or Web for the current device', () => {
  const message = 'Orden EP-001\nNotas: sin cebolla & con limón 🌮';
  const desktop = orderWhatsAppLink(message, { userAgent: 'Windows NT 10.0' });
  const web = new URL(desktop.href);
  assert.equal(desktop.target, '_blank');
  assert.equal(web.origin, 'https://web.whatsapp.com');
  assert.equal(web.pathname, '/send');
  assert.equal(web.searchParams.get('phone'), BUSINESS_WHATSAPP);
  assert.equal(web.searchParams.get('text'), message);

  const mobileBrowsers = [
    { userAgent: 'iPhone' },
    { userAgent: 'Android' },
    { userAgentData: { mobile: true } },
    { userAgent: 'Macintosh', platform: 'MacIntel', maxTouchPoints: 5 }
  ];
  for (const browser of mobileBrowsers) {
    const mobile = orderWhatsAppLink(message, browser);
    const app = new URL(mobile.href);
    assert.equal(mobile.target, undefined);
    assert.equal(app.origin, 'https://wa.me');
    assert.equal(app.pathname, '/' + BUSINESS_WHATSAPP);
    assert.equal(app.searchParams.get('text'), message);
  }
});
