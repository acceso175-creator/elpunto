// Both the legacy menu and Supabase feeds are supported at this boundary.
export function normalizeProductImages(images = []) {
  const seen = new Set();
  return (Array.isArray(images) ? images : []).flatMap((image) => {
    const url = typeof image === 'string' ? image : image?.image_url || image?.imageUrl;
    if (typeof url !== 'string' || !/^(https?:\/\/|\/(?!\/))/i.test(url) || seen.has(url)) return [];
    seen.add(url);
    return [{ ...(typeof image === 'object' ? image : {}), image_url: url, imageUrl: url }];
  });
}

export function comboImages(promotion, products) {
  const custom = normalizeProductImages(promotion.images);
  if (custom.length) return custom;
  const galleries = (promotion.combo_items || []).map((part) => {
    const product = products.find((item) => (item.supabaseProductId || item.id) === part.product_id);
    return normalizeProductImages(product?.images).map((image) => ({ ...image, alt: product.name }));
  });
  // Show one picture of every component before its additional pictures.
  const images = [];
  for (let index = 0; index < Math.max(0, ...galleries.map((gallery) => gallery.length)); index++) {
    galleries.forEach((gallery) => { if (gallery[index]) images.push(gallery[index]); });
  }
  return normalizeProductImages(images);
}
