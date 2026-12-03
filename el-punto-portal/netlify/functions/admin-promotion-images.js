import { getSupabaseAdmin, json, parseBody } from './_supabaseAdmin.js';
import { requireAdmin, isAuthError } from './_shared/requireAdmin.js';
import { badRequest, isUuid } from './_shared/portalCart.js';
import { mayManagePricing } from './_shared/promotions.js';
import { decodePromotionImage, listPromotionImages, MAX_COMBO_IMAGES, promotionImageBucket, promotionImagePath } from './_shared/promotionImages.js';

export async function handler(event) {
  try {
    const admin = await requireAdmin(event);
    if (isAuthError(admin)) return json(admin.statusCode, admin.body);
    if (!mayManagePricing(admin)) return json(403, { error: 'Solo un administrador puede administrar fotos de combos.' });
    if (!['POST', 'DELETE'].includes(event.httpMethod)) return json(405, { error: 'Método no permitido.' });
    const body = parseBody(event), promotionId = body.promotionId;
    if (!isUuid(promotionId)) throw badRequest('Combo inválido.');
    const supabase = getSupabaseAdmin();
    const result = await supabase.from('promotions').select('id, kind').eq('id', promotionId).maybeSingle();
    if (result.error) throw result.error;
    if (!result.data) throw badRequest('Primero guarda el combo para agregar sus fotos.', 404);
    if (result.data.kind !== 'combo') throw badRequest('Las fotos propias están disponibles para promociones de combo.');
    const storage = supabase.storage.from(promotionImageBucket());
    if (event.httpMethod === 'DELETE') {
      if (!Number.isInteger(body.slot) || body.slot < 0 || body.slot >= MAX_COMBO_IMAGES) throw badRequest('Foto inválida.');
      // Never accept a storage path supplied by the browser.
      const removed = await storage.remove([promotionImagePath(promotionId, body.slot)]);
      if (removed.error) throw removed.error;
    } else {
      const { buffer, mimeType } = decodePromotionImage(body);
      const images = await listPromotionImages(supabase, promotionId);
      const slot = Array.from({ length: MAX_COMBO_IMAGES }, (_, index) => index).find((index) => !images.some((image) => image.slot === index));
      if (slot === undefined) throw badRequest('Máximo 5 fotos propias por combo.');
      // Five fixed slots + upsert:false enforce the limit even for concurrent uploads.
      const uploaded = await storage.upload(promotionImagePath(promotionId, slot), buffer, { contentType: mimeType, cacheControl: '3600', upsert: false });
      if (uploaded.error) {
        if (String(uploaded.error.statusCode || uploaded.error.status) === '409' || /duplicate|already exists/i.test(uploaded.error.message || '')) throw badRequest('Otra sesión agregó una foto. Vuelve a abrir el combo y reintenta.', 409);
        throw uploaded.error;
      }
    }
    return json(200, { images: await listPromotionImages(supabase, promotionId) });
  } catch (error) { return json(error.statusCode || 500, { error: error.message || 'No se pudieron guardar las fotos del combo.' }); }
}
