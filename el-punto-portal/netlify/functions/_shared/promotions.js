import { promotionState } from '../../../src/lib/promotions.js';

export const missingTable = (error) => ['42P01', 'PGRST205'].includes(error?.code);
export const migrationError = () => Object.assign(new Error('Falta activar promociones y descuentos. Ejecuta supabase/promotions_and_discounts.sql en Supabase.'), { statusCode: 503 });
export const mayManagePricing = (admin) => !admin.role || ['admin', 'owner', 'superadmin'].includes(admin.role);
export async function loadPromotions(supabase, { all = false } = {}) {
  const result = await supabase.from('promotions').select('*').order('starts_at', { ascending: false });
  if (result.error) { if (!all && missingTable(result.error)) return []; if (missingTable(result.error)) throw migrationError(); throw result.error; }
  return all ? result.data || [] : (result.data || []).filter((promo) => promotionState(promo) === 'active');
}
export async function discountPolicy(supabase) {
  const result = await supabase.from('admin_discount_settings').select('max_discount_percent').eq('id', true).maybeSingle();
  if (result.error) { if (missingTable(result.error)) return { maxDiscountPercent: 20, configured: false }; throw result.error; }
  const max = Number(result.data?.max_discount_percent ?? 20);
  if (!Number.isInteger(max) || max < 0 || max > 100) throw new Error('La política de descuentos guardada es inválida.');
  return { maxDiscountPercent: max, configured: !!result.data };
}
export async function validateManualDiscount(supabase, subtotal, body, previous = null) {
  const policy = await discountPolicy(supabase);
  const hasPercent = body.discountPercent !== undefined && body.discountPercent !== '' && body.discountPercent !== null;
  const percent = hasPercent ? Number(body.discountPercent) : null;
  if (hasPercent && (!Number.isInteger(percent) || percent < 0 || percent > 100)) throw Object.assign(new Error('El descuento debe ser un porcentaje entero de 1 a 100, o cero para quitarlo.'), { statusCode: 400 });
  const money = (value) => Math.round(Number(value) * 100) / 100;
  const discount = hasPercent ? money(subtotal * percent / 100) : money(body.discountTotal ?? 0);
  if (!Number.isFinite(discount) || discount < 0 || discount > subtotal) throw Object.assign(new Error('El descuento debe estar entre cero y el subtotal.'), { statusCode: 400 });
  // Preserve a historical discount only when neither its amount nor its basis
  // changes. A lower policy must not block correcting an old customer's phone.
  const unchanged = previous && discount === Number(previous.discount_total) && subtotal === Number(previous.subtotal);
  if (!unchanged && (hasPercent ? percent > policy.maxDiscountPercent : discount > money(subtotal * policy.maxDiscountPercent / 100))) throw Object.assign(new Error(`El descuento máximo permitido es ${policy.maxDiscountPercent}%.`), { statusCode: 400 });
  return discount;
}
