// Shared by the menu and Netlify: schedule boundaries and combo option IDs
// must agree when an order is priced again on the server.
import { comboImages } from './productImages.js';
export const roundMoney = (value) => Math.round((Number(value) + Number.EPSILON) * 100) / 100;
export function promotionState(promotion, now = Date.now()) {
  if (!promotion.enabled) return 'paused';
  const start = Date.parse(promotion.starts_at), end = Date.parse(promotion.ends_at);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return 'invalid';
  if (now < start) return 'scheduled';
  return now >= end ? 'expired' : 'active';
}

export function formatPromotionTimeRemaining(endsAt, now = Date.now()) {
  const remaining = Date.parse(endsAt) - now;
  if (!(remaining > 0)) return null;
  const seconds = Math.ceil(remaining / 1000);
  const days = Math.floor(seconds / 86400);
  const clock = [Math.floor(seconds / 3600) % 24, Math.floor(seconds / 60) % 60, seconds % 60]
    .map((part) => String(part).padStart(2, '0')).join(':');
  return days ? `${days} d ${clock}` : clock;
}

export const PROMOTION_DISCOUNT_MODES = ['best_price', 'replace', 'stack'];
export function individualDiscountPrice(product) {
  const price = Number(product.price), discount = product.discountPrice ?? product.discount_price;
  const active = product.discountActive ?? product.discount_active;
  return [true, 'true', 1].includes(active) && discount != null && Number(discount) > 0 && Number(discount) < price ? Number(discount) : null;
}
export function percentagePromotionPrice(product, percentage, mode = 'best_price') {
  const base = mode === 'stack' ? individualDiscountPrice(product) ?? Number(product.price) : Number(product.price);
  return roundMoney(base * (1 - Number(percentage) / 100));
}
export function productPromotion(product, promotions, now = Date.now()) {
  const price = Number(product.price);
  if (!Number.isFinite(price) || price <= 0) return { price: null, promotion: null };
  const applicable = promotions.filter((promo) => promo.kind === 'percentage' && promotionState(promo, now) === 'active' && promo.product_ids?.includes(product.supabaseProductId || product.id));
  // An explicit replacement must take precedence over the permanent price,
  // even when the admin intentionally chooses a smaller promotional discount.
  // The product itself is never modified, so its previous price returns on expiry.
  const hasExplicitChoice = applicable.some((promo) => ['replace', 'stack'].includes(promo.discount_mode));
  let best = hasExplicitChoice ? Infinity : individualDiscountPrice(product) ?? price;
  let winner = null;
  for (const promo of applicable) {
    const discounted = percentagePromotionPrice(product, promo.percentage, promo.discount_mode);
    if (discounted >= 0 && discounted < best) { best = discounted; winner = promo; }
  }
  return { price: Number.isFinite(best) ? best : individualDiscountPrice(product) ?? price, promotion: winner };
}

export function comboProduct(promo, products) {
  const parts = (promo.combo_items || []).map((part) => ({ product: products.find((item) => (item.supabaseProductId || item.id) === part.product_id), quantity: part.quantity }));
  if (!parts.length || parts.some(({ product, quantity }) => !product || product.available === false || !Number.isInteger(quantity) || quantity < 1 || !(Number(product.price) > 0))) return null;
  const groups = [], ingredients = [];
  parts.forEach(({ product, quantity }, index) => {
    const prefix = `combo:${index}:`, label = `${quantity}× ${product.name}`;
    const sourceGroups = (product.optionGroups || []).filter((group) => group.isActive !== false);
    // Legacy fixed choices are converted to the same option model as templates.
    if (!sourceGroups.length) (Array.isArray(product.options) ? product.options : []).forEach((option, i) => sourceGroups.push({
      id: `legacy:${i}`, name: option.name, required: true, selectionType: 'single', minSelect: 1, maxSelect: 1,
      options: (option.values || []).map((value, j) => ({ id: `legacy:${i}:${j}`, name: value, priceDelta: String(value).includes('+$25') ? 25 : 0 }))
    }));
    for (const group of sourceGroups) groups.push({ ...group, id: prefix + group.id, name: `${label} · ${group.name}`, options: (group.options || []).filter((option) => option.isActive !== false).map((option) => ({ ...option, id: prefix + option.id, priceDelta: roundMoney(Number(option.priceDelta || 0) * quantity) })) });
    for (const ingredient of product.ingredients || []) {
      const item = typeof ingredient === 'string' ? { name: ingredient, removable: true } : ingredient;
      ingredients.push({ ...item, name: `${product.name}: ${item.name}` });
    }
  });
  const regular = roundMoney(parts.reduce((sum, { product, quantity }) => sum + Number(product.price) * quantity, 0));
  if (!(Number(promo.combo_price) >= 0 && Number(promo.combo_price) < regular)) return null;
  return {
    id: `promo:${promo.id}`, promotionId: promo.id, name: promo.name,
    promotionCountdownEndsAt: promo.show_countdown === true ? promo.ends_at : undefined,
    description: parts.map(({ product, quantity }) => `${quantity}× ${product.name}`).join(' + '),
    price: regular, discountPrice: Number(promo.combo_price), discountActive: true,
    available: true, badge: 'Combo por tiempo limitado', optionGroups: groups, optionGroupsLoaded: true,
    options: [], ingredients, images: comboImages(promo, products),
    cost: parts.every(({ product }) => product.cost != null && Number.isFinite(Number(product.cost))) ? roundMoney(parts.reduce((sum, { product, quantity }) => sum + Number(product.cost) * quantity, 0)) : null
  };
}

export function promotionalMenu(menu, promotions, now = Date.now(), { includePercentageProducts = false } = {}) {
  const active = promotions.filter((promo) => promotionState(promo, now) === 'active');
  const products = menu.flatMap((category) => category.items);
  const combos = active.filter((promo) => promo.kind === 'combo').map((promo) => comboProduct(promo, products)).filter(Boolean);
  const regular = menu.map((category) => ({ ...category, items: category.items.map((item) => {
    const { price, promotion } = productPromotion(item, active, now);
    if (!promotion) return item;
    return {
      ...item,
      discountPrice: price,
      discount_price: price,
      discountActive: true,
      discount_active: true,
      promotionId: promotion.id,
      badge: promotion.name,
      promotionCountdownEndsAt: promotion.show_countdown === true ? promotion.ends_at : undefined
    };
  }) }));
  const featured = new Map(combos.map((item) => [item.id, item]));
  const existing = includePercentageProducts ? regular.find((category) => category.id === 'promociones') : undefined;

  if (includePercentageProducts) {
    const campaignProductIds = new Set(active
      .filter((promo) => promo.kind === 'percentage')
      .flatMap((promo) => promo.product_ids || []));
    for (const item of regular.flatMap((category) => category.items)) {
      if (item.available !== false && campaignProductIds.has(item.supabaseProductId || item.id)) {
        featured.set(item.id, item);
      }
    }
  }

  if (!featured.size) return regular;
  for (const item of existing?.items || []) featured.set(item.id, item);
  return [{
    id: 'promociones',
    name: 'Promociones',
    description: includePercentageProducts ? 'Combos y ofertas vigentes.' : 'Combos disponibles por tiempo limitado.',
    ...existing,
    items: [...featured.values()]
  }, ...regular.filter((category) => category !== existing)];
}

export function chihuahuaDateTimeInput(value = new Date()) {
  const parts = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Chihuahua', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(value));
  return parts.replace(' ', 'T');
}
export function chihuahuaDateTimeISO(value) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) throw new Error('Revisa la fecha y hora.');
  const date = new Date(`${value}:00-06:00`);
  if (!Number.isFinite(date.getTime()) || chihuahuaDateTimeInput(date) !== value) throw new Error('Revisa la fecha y hora.');
  return date.toISOString();
}
