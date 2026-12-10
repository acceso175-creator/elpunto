import { getSupabaseAdmin, json } from './_supabaseAdmin.js';
import { loadPromotions } from './_shared/promotions.js';
import { withPromotionImages } from './_shared/promotionImages.js';

export async function handler(event) {
  if (event.httpMethod !== 'GET') return json(405, { error: 'Método no permitido.' });
  try {
    const supabase = getSupabaseAdmin();
    const promotions = await withPromotionImages(supabase, await loadPromotions(supabase));
    return {
      ...json(200, {
        promotions: promotions.map(({ id, name, kind, enabled, starts_at, ends_at, percentage, product_ids, combo_items, combo_price, discount_mode = 'best_price', show_countdown, images = [] }) => ({
          id, name, kind, enabled, starts_at, ends_at, percentage, product_ids, combo_items, combo_price, discount_mode,
          show_countdown: show_countdown === true,
          images: images.map(({ image_url }) => ({ image_url }))
        }))
      }),
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }
    };
  } catch { return json(503, { error: 'No se pudieron consultar las promociones.' }); }
}
