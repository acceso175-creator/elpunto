export function imageFileBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^;]+;base64,/, ''));
    reader.onerror = () => reject(new Error('No se pudo leer la foto seleccionada.'));
    reader.readAsDataURL(file);
  });
}

// Each completed operation is reported so a failed batch can resume without
// creating the combo twice or uploading successful images a second time.
export async function savePromotionImages({ request, promotionId, files, removedSlots, onRemoved, onUploaded, readFile = imageFileBase64 }) {
  for (const slot of removedSlots) {
    const result = await request('admin-promotion-images', { method: 'DELETE', body: { promotionId, slot } });
    onRemoved(slot, result.images);
  }
  for (const file of files) {
    const base64 = await readFile(file);
    const result = await request('admin-promotion-images', { method: 'POST', body: { promotionId, mimeType: file.type, base64 } });
    onUploaded(file, result.images);
  }
}
