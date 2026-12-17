import { getSupabaseAdmin, json, parseBody } from './_supabaseAdmin.js';
import { isAuthError, requireAdmin } from './_shared/requireAdmin.js';
import { isUuid, badRequest } from './_shared/portalCart.js';
import { loadPromotions, mayManagePricing, migrationError, missingTable } from './_shared/promotions.js';
import { resolveDiscountConflicts, promotionWriteError } from './_shared/promotionConflicts.js';
import { withPromotionImages } from './_shared/promotionImages.js';

export async function handler(event) {
  try {
    const admin = await requireAdmin(event);
    if (isAuthError(admin)) return json(admin.statusCode, admin.body);
    const supabase = getSupabaseAdmin();
    if (!mayManagePricing(admin)) return json(403, { error: 'Solo un administrador puede administrar promociones.' });
    if (event.httpMethod === 'GET') return json(200, { promotions: await withPromotionImages(supabase, await loadPromotions(supabase, { all: true })) });
    if (!['POST', 'PATCH'].includes(event.httpMethod)) return json(405, { error: 'Método no permitido.' });
    const body = parseBody(event);
    if (event.httpMethod === 'PATCH' && !isUuid(body.id)) throw badRequest('Promoción inválida.');
    if (event.httpMethod === 'PATCH' && ['toggle', 'countdown'].includes(body.action)) {
      const patch = { updated_by: admin.userId, updated_at: new Date().toISOString() };
      if (body.action === 'countdown') {
        if (typeof body.show_countdown !== 'boolean') throw badRequest('Elige si quieres mostrar el contador.');
        patch.show_countdown = body.show_countdown;
      } else {
        if (typeof body.enabled !== 'boolean') throw badRequest('Estado de promoción inválido.');
        patch.enabled = body.enabled;
        if (body.enabled) {
          const existing = await supabase.from('promotions').select('*').eq('id', body.id).maybeSingle();
          if (existing.error) { if (missingTable(existing.error)) throw migrationError(); throw existing.error; }
          if (!existing.data) throw badRequest('La promoción ya no existe.', 404);
          if (existing.data.kind === 'percentage') {
            const products = await supabase.from('products').select('id, name, price, discount_price, discount_active, updated_at').in('id', existing.data.product_ids);
            if (products.error) throw products.error;
            patch.discount_mode = resolveDiscountConflicts(products.data || [], { ...existing.data, enabled: true }, body);
          }
        }
      }
      const changed = await supabase.from('promotions').update(patch).eq('id', body.id).select().maybeSingle();
      if (changed.error) { if (missingTable(changed.error)) throw migrationError(); throw promotionWriteError(changed.error); }
      if (!changed.data) throw badRequest('La promoción ya no existe.', 404);
      return json(200, { promotion: changed.data });
    }
    const name = String(body.name || '').trim();
    const start = new Date(body.starts_at), end = new Date(body.ends_at);
    if (!name || name.length > 100 || !['percentage', 'combo'].includes(body.kind) || typeof body.enabled !== 'boolean' || !Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || end <= start || !body.starts_at || !body.ends_at) throw badRequest('Revisa nombre, tipo y fechas. El fin debe ser posterior al inicio.');
    const payload = { name, kind: body.kind, enabled: body.enabled, starts_at: start.toISOString(), ends_at: end.toISOString(), percentage: null, product_ids: [], combo_items: [], combo_price: null, updated_by: admin.userId, updated_at: new Date().toISOString() };
    if (event.httpMethod === 'POST' && body.show_countdown !== undefined) {
      if (typeof body.show_countdown !== 'boolean') throw badRequest('Elige si quieres mostrar el contador.');
      if (body.show_countdown) payload.show_countdown = true;
    }
    if (body.kind === 'percentage') {
      payload.percentage = Number(body.percentage);
      if (!Number.isInteger(payload.percentage) || payload.percentage < 1 || payload.percentage > 100 || !Array.isArray(body.product_ids) || !body.product_ids.length || body.product_ids.length > 300 || body.product_ids.some((id) => !isUuid(id))) throw badRequest('Elige productos y un descuento entero de 1 a 100%.');
      payload.product_ids = [...new Set(body.product_ids)];
    } else {
      if (!Array.isArray(body.combo_items) || !body.combo_items.length || body.combo_items.length > 20) throw badRequest('Agrega entre 1 y 20 productos al combo.');
      payload.combo_items = body.combo_items.map((item) => ({ product_id: item.product_id, quantity: Number(item.quantity) }));
      if (payload.combo_items.some((item) => !isUuid(item.product_id) || !Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 100) || new Set(payload.combo_items.map((item) => item.product_id)).size !== payload.combo_items.length) throw badRequest('Revisa productos y cantidades del combo.');
      payload.combo_price = Number(body.combo_price);
      if (body.combo_price === '' || body.combo_price == null || !Number.isFinite(payload.combo_price) || payload.combo_price < 0 || Math.abs(Math.round(payload.combo_price * 100) - payload.combo_price * 100) > 0.00001) throw badRequest('El precio del combo debe ser positivo o cero y tener máximo dos decimales.');
    }
    const ids = payload.kind === 'combo' ? payload.combo_items.map((part) => part.product_id) : payload.product_ids;
    const products = await supabase.from('products').select('id, name, price, discount_price, discount_active, updated_at').in('id', ids);
    if (products.error) throw products.error;
    if ((products.data || []).length !== ids.length || products.data.some((product) => !(Number(product.price) > 0))) throw badRequest('Los productos seleccionados deben existir y tener precio.');
    if (payload.kind === 'combo') {
      const regular = payload.combo_items.reduce((sum, item) => sum + Number(products.data.find((product) => product.id === item.product_id).price) * item.quantity, 0);
      if (payload.combo_price >= Math.round(regular * 100) / 100) throw badRequest('El combo debe costar menos que sus productos por separado.');
    }
    payload.discount_mode = resolveDiscountConflicts(products.data || [], payload, body);
    const result = event.httpMethod === 'POST' ? await supabase.from('promotions').insert({ ...payload, created_by: admin.userId }).select().single() : await supabase.from('promotions').update(payload).eq('id', body.id).select().maybeSingle();
    if (result.error) { if (missingTable(result.error)) throw migrationError(); throw promotionWriteError(result.error); }
    if (!result.data) throw badRequest('La promoción ya no existe.', 404);
    return json(event.httpMethod === 'POST' ? 201 : 200, { promotion: result.data });
  } catch (error) { return json(error.statusCode || 500, { error: error.message || 'No se pudo guardar la promoción.', ...(error.code === 'PROMOTION_DISCOUNT_CONFLICT' ? { code: error.code, conflicts: error.conflicts, conflictToken: error.conflictToken, promotion: error.promotion } : {}) }); }
}
