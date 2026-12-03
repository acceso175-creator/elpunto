import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { mock, test } from 'node:test';
import { createDatabase } from './helpers/database.mjs';
let database;
mock.module('../netlify/functions/_supabaseAdmin.js', { namedExports: { getSupabaseAdmin: () => database, json: (statusCode, body) => ({ statusCode, body: JSON.stringify(body) }) } });
const { handler } = await import('../netlify/functions/stripe-webhook.js');
process.env.STRIPE_WEBHOOK_SECRET = 'test-only-signing-secret';
const orderId = '11111111-1111-4111-8111-111111111111';
function event(type = 'checkout.session.completed', amount = 0) {
  const body = JSON.stringify({ type, data: { object: { id: 'session-test', metadata: { order_id: orderId }, payment_intent: 'intent-test', amount_total: amount, currency: 'mxn' } } });
  const t = Math.floor(Date.now() / 1000);
  const signature = createHmac('sha256', process.env.STRIPE_WEBHOOK_SECRET).update(`${t}.${body}`).digest('hex');
  return { httpMethod: 'POST', body, headers: { 'stripe-signature': `t=${t},v1=${signature}` } };
}
for (const status of ['not_fulfilled', 'confirmed', 'confirming']) test(`Stripe payment updates preserve the ${status} operational state`, async () => {
  database = createDatabase({ orders: [{ id: orderId, order_status: status, total: 0, currency: 'mxn', payment_status: 'pending' }] });
  const result = await handler(event());
  assert.equal(result.statusCode, 200, result.body);
  assert.equal(database.state.orders[0].order_status, status);
  assert.equal(database.state.orders[0].payment_status, 'paid');
  assert.equal(database.state.payments[0].amount, 0);
});
test('a completed checkout still moves an ordinary draft to paid', async () => {
  database = createDatabase({ orders: [{ id: orderId, order_status: 'draft', total: 100, currency: 'mxn', payment_status: 'pending' }] });
  assert.equal((await handler(event('checkout.session.completed', 10000))).statusCode, 200);
  assert.equal(database.state.orders[0].order_status, 'paid');
  assert.equal(database.state.payments[0].amount, 100);
});
test('a bad webhook signature cannot update an archived order', async () => {
  database = createDatabase({ orders: [{ id: orderId, order_status: 'not_fulfilled', payment_status: 'paid' }] });
  const bad = event(); bad.headers['stripe-signature'] = 't=0,v1=invalid';
  assert.equal((await handler(bad)).statusCode, 400);
  assert.equal(database.calls.length, 0);
});
