import { getSupabaseAdmin, json, parseBody } from './_supabaseAdmin.js';
import { isAuthError, requireAdmin } from './_shared/requireAdmin.js';
import { discountPolicy, mayManagePricing, migrationError, missingTable } from './_shared/promotions.js';

export async function handler(event) {
  try {
    const admin = await requireAdmin(event);
    if (isAuthError(admin)) return json(admin.statusCode, admin.body);
    const supabase = getSupabaseAdmin(), canManage = mayManagePricing(admin);
    if (event.httpMethod === 'GET') return json(200, { ...await discountPolicy(supabase), canManage });
    if (event.httpMethod !== 'PATCH') return json(405, { error: 'Método no permitido.' });
    if (!canManage) return json(403, { error: 'Solo un administrador puede cambiar el límite.' });
    const body = parseBody(event), max = Number(body.maxDiscountPercent);
    if (body.maxDiscountPercent === '' || body.maxDiscountPercent == null || !Number.isInteger(max) || max < 0 || max > 100) return json(400, { error: 'El límite debe ser un entero de 0 a 100. Cero desactiva los descuentos manuales.' });
    const saved = await supabase.from('admin_discount_settings').upsert({ id: true, max_discount_percent: max, updated_by: admin.userId, updated_at: new Date().toISOString() }).select().single();
    if (saved.error) { if (missingTable(saved.error)) throw migrationError(); throw saved.error; }
    return json(200, { maxDiscountPercent: max, configured: true, canManage });
  } catch (error) { return json(error.statusCode || 500, { error: error.message || 'No se pudo guardar el límite.' }); }
}
