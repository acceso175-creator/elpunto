import { getSupabaseAdmin, json } from './_supabaseAdmin.js';
import { loadPromotions } from './_shared/promotions.js';

export async function handler(event) {
  if (event.httpMethod !== 'GET') return json(405, { error: 'Método no permitido.' });
  try {
    const promotions = await loadPromotions(getSupabaseAdmin());
    return { ...json(200, { promotions: promotions.map(({ id, name, kind, enabled, starts_at, ends_at, percentage, product_ids, combo_items, combo_price, discount_mode = 'best_price' }) => ({ id, name, kind, enabled, starts_at, ends_at, percentage, product_ids, combo_items, combo_price, discount_mode })) }), headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } };
  } catch { return json(503, { error: 'No se pudieron consultar las promociones.' }); }
}
