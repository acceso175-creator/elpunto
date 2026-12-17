import { createHash } from 'node:crypto';
import { individualDiscountPrice, PROMOTION_DISCOUNT_MODES } from '../../../src/lib/promotions.js';

export function resolveDiscountConflicts(products, promotion, body) {
  const mode = body.discount_mode ?? promotion.discount_mode ?? 'best_price';
  if (!PROMOTION_DISCOUNT_MODES.includes(mode)) throw Object.assign(new Error('Elige cómo aplicar el descuento de la promoción.'), { statusCode: 400 });
  if (promotion.kind !== 'percentage' || !promotion.enabled) return mode;
  const conflicts = products.filter((product) => individualDiscountPrice(product) !== null).map((product) => ({ id: product.id, name: product.name, price: Number(product.price), discount_price: individualDiscountPrice(product) }));
  if (!conflicts.length) return mode;
  const fingerprint = products.map((product) => ({ id: product.id, price: product.price, discount_price: product.discount_price, discount_active: product.discount_active, updated_at: product.updated_at ?? null })).sort((a,b) => a.id.localeCompare(b.id));
  const conflictToken = createHash('sha256').update(JSON.stringify({ percentage: promotion.percentage, products: fingerprint })).digest('hex');
  if (body.discount_conflict_token !== conflictToken || !['replace', 'stack'].includes(mode)) throw Object.assign(new Error('Hay productos con descuento activo. Elige cómo aplicar la promoción.'), {
    statusCode: 409, code: 'PROMOTION_DISCOUNT_CONFLICT', conflicts, conflictToken,
    promotion: { name: promotion.name, percentage: promotion.percentage }
  });
  return mode;
}

export function promotionWriteError(error) {
  if (['PGRST204', '42703'].includes(error?.code) && /show_countdown/.test(error.message || '')) return Object.assign(new Error('Falta activar el contador. Ejecuta supabase/promotion_countdown.sql en Supabase.'), { statusCode: 503 });
  if (['PGRST204', '42703'].includes(error?.code) && /discount_mode/.test(error.message || '')) return Object.assign(new Error('Falta activar la combinación de descuentos. Ejecuta supabase/promotion_discount_policy.sql en Supabase.'), { statusCode: 503 });
  return error;
}
