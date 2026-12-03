import { badRequest } from './portalCart.js';

export const MAX_COMBO_IMAGES = 5;
export const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
export const promotionImageBucket = () => process.env.SUPABASE_STORAGE_BUCKET || 'product-images';
const folder = (id) => `promotions/${id}`;

export async function listPromotionImages(supabase, promotionId) {
  const storage = supabase.storage.from(promotionImageBucket());
  const { data, error } = await storage.list(folder(promotionId), { limit: 100, sortBy: { column: 'name', order: 'asc' } });
  if (error) throw error;
  return (data || []).filter((file) => /^[0-4]$/.test(file.name)).map((file) => {
    const slot = Number(file.name);
    const { data: url } = storage.getPublicUrl(`${folder(promotionId)}/${slot}`);
    // Slots are reused after removal. A versioned URL prevents stale CDN/browser images.
    return { slot, image_url: `${url.publicUrl}?v=${encodeURIComponent(file.updated_at || file.created_at || file.id)}` };
  }).sort((a, b) => a.slot - b.slot);
}

export async function withPromotionImages(supabase, promotions) {
  return Promise.all(promotions.map(async (promotion) => {
    if (promotion.kind !== 'combo') return promotion;
    try { return { ...promotion, images: await listPromotionImages(supabase, promotion.id) }; }
    catch { return { ...promotion, images: [], images_error: 'No se pudieron cargar las fotos propias. Vuelve a abrir la promoción para reintentar.' }; }
  }));
}

export function decodePromotionImage(body) {
  const mimeType = String(body.mimeType || '').toLowerCase();
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(mimeType)) throw badRequest('Solo se aceptan imágenes JPEG, PNG o WebP.');
  const encoded = typeof body.base64 === 'string' ? body.base64 : '';
  if (!encoded || encoded.length > Math.ceil(MAX_IMAGE_BYTES / 3) * 4 || encoded.length % 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(encoded)) throw badRequest('La imagen está vacía, es inválida o excede 2 MB.');
  const buffer = Buffer.from(encoded, 'base64');
  if (!buffer.length || buffer.length > MAX_IMAGE_BYTES || buffer.toString('base64') !== encoded) throw badRequest('La imagen es inválida o excede 2 MB.');
  const valid = mimeType === 'image/jpeg' ? buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff
    : mimeType === 'image/png' ? buffer.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]))
    : buffer.subarray(0, 4).toString() === 'RIFF' && buffer.subarray(8, 12).toString() === 'WEBP';
  if (!valid) throw badRequest('El archivo no corresponde al tipo de imagen indicado.');
  return { buffer, mimeType };
}

export const promotionImagePath = (promotionId, slot) => `${folder(promotionId)}/${slot}`;
