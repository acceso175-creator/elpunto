import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { BUSINESS_PHONE_DISPLAY, BUSINESS_PHONE_TEL, BUSINESS_WHATSAPP, BUSINESS_WHATSAPP_URL, orderWhatsAppLink } from './businessConfig.js';
import { businessDefaults, initialMenu } from './menuData.js';
import { isSupabaseConfigured, listProductImages, supabase } from './lib/supabaseClient.js';
import { getMenuData, normalizeMenuData } from './services/menuService.js';
import './styles.css';
import './storefront.css';
import { salesDateRange } from './lib/salesDates.js';
import PortalOrdersInbox from './admin/PortalOrdersInbox.jsx';
import PromotionsPanel from './admin/PromotionsPanel.jsx';
import DiscountSettings from './admin/DiscountSettings.jsx';
import { promotionalMenu, promotionState, roundMoney } from './lib/promotions.js';
import { loadInitialMenu, loadPublicPromotions } from './lib/menuLoading.js';
import MenuLoadingScreen from './MenuLoadingScreen.jsx';
import StorefrontNavigation from './StorefrontNavigation.jsx';
import PromotionCountdown from './PromotionCountdown.jsx';
import AdminNavigation from './admin/AdminNavigation.jsx';
import { normalizeProductImages } from './lib/productImages.js';

const STORAGE = {
  menu: 'elpunto_menu_v1',
  business: 'elpunto_business_v1',
  metrics: 'elpunto_metrics_v1',
  profile: 'elpunto_profile_v1',
  cart: 'elpunto_cart_v1',
  session: 'elpunto_session_v1',
  lastStripeOrder: 'elpunto_last_stripe_order_v1'
};

const BUSINESS_ADDRESS = 'Calle Ojinaga 410, Col. Centro, Chihuahua, Chih., México';
const BUSINESS_ADDRESS_FOOTER = 'Calle Ojinaga 410, Col. Centro, Chihuahua, Chih.';
const MAP_QUERY = encodeURIComponent(BUSINESS_ADDRESS);
const MAP_EMBED_URL = `https://www.google.com/maps?q=${MAP_QUERY}&output=embed`;
const MAP_OPEN_URL = `https://www.google.com/maps/search/?api=1&query=${MAP_QUERY}`;
const WHATSAPP_GREETING = 'Hola, quiero hacer un pedido en El Punto.';
const PORTAL_IMAGES = {
  product: '/images/archivo.jpg',
  breakfast: '/images/desayuno-destacado.jpg',
  local: '/images/local.jpg'
};
const identity = (value) => value;
const PAYMENT_METHODS = [
  { value: 'efectivo', label: 'Efectivo' },
  { value: 'tarjeta', label: 'Tarjeta' },
  { value: 'transferencia', label: 'Transferencia' },
  { value: 'pago_en_linea', label: 'Pago en línea' },
  { value: 'criptomonedas', label: 'Criptomonedas' }
];
const ADMIN_PAYMENT_METHODS = [...PAYMENT_METHODS.slice(0, 3), { value: 'plataformas', label: 'Plataformas' }, { value: 'cortesia', label: 'Cortesía' }];
const BASE_CATEGORY_NAMES = ['Desayunos', 'Birria', 'Bebidas', 'Postres'];

const PUBLIC_ROUTE_SECTIONS = {
  '/': 'menu',
  '/menu': 'menu',
  '/club': 'cuenta'
};

function normalizedPathname() {
  return window.location.pathname.replace(/\/+$/, '') || '/';
}

function sectionFromLocation() {
  const pathname = normalizedPathname();
  if (pathname === '/' && window.location.hash === '#pedido') return 'pedido';
  if (pathname === '/' && window.location.hash === '#ubicacion') return 'ubicacion';
  return PUBLIC_ROUTE_SECTIONS[pathname] || 'menu';
}

function publicUrlForSection(section) {
  if (section === 'menu') return '/';
  if (section === 'cuenta') return '/club';
  if (section === 'pedido') return '/#pedido';
  return '/';
}



function mapBusinessSettings(row) {
  if (!row) return businessDefaults;
  return {
    ...businessDefaults,
    id: row.id,
    name: row.business_name || businessDefaults.name,
    subtitle: row.subtitle || businessDefaults.subtitle,
    whatsapp: normalizeBusinessWhatsapp(row.whatsapp_number || businessDefaults.whatsapp),
    googleMapsUrl: row.google_maps_url || businessDefaults.googleMapsUrl,
    cryptoBtcWallet: row.crypto_btc_wallet || '',
    cryptoEthWallet: row.crypto_eth_wallet || '',
    cryptoUsdtTrc20Wallet: row.crypto_usdt_trc20_wallet || '',
    cryptoNote: row.crypto_note || '',
    cryptoWallets: [
      row.crypto_btc_wallet && `BTC: ${row.crypto_btc_wallet}`,
      row.crypto_eth_wallet && `ETH: ${row.crypto_eth_wallet}`,
      row.crypto_usdt_trc20_wallet && `USDT TRC20: ${row.crypto_usdt_trc20_wallet}`,
      row.crypto_note
    ].filter(Boolean)
  };
}


async function adminRequest(functionName, { method = 'POST', body = {} } = {}) {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session?.access_token) throw new Error('La sesión administrativa expiró');
  const query = method === 'GET' ? new URLSearchParams() : null;
  if (query) {
    query.set('t', String(Date.now()));
    Object.entries(body).forEach(([key, value]) => {
      if (value !== undefined && value !== null) query.set(key, String(value));
    });
  }
  const endpoint = `/.netlify/functions/${functionName}${query ? `?${query}` : ''}`;
  const response = await fetch(endpoint, {
    method,
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
    body: method === 'GET' ? undefined : JSON.stringify(body)
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 401) { await supabase.auth.signOut(); throw new Error('Tu sesión expiró. Inicia sesión nuevamente.'); }
    if (response.status === 403) throw new Error('Tu cuenta no tiene permisos de administrador.');
    const details = result.supabaseError;
    const message = details ? [details.message, details.code && `Código: ${details.code}`, details.details && `Detalles: ${details.details}`, details.hint && `Sugerencia: ${details.hint}`].filter(Boolean).join(' · ') : result.error || 'Error en función de Netlify.';
    console.error(`[${functionName}]`, result);
    throw Object.assign(new Error(message), { code: result.code, conflicts: result.conflicts, conflictToken: result.conflictToken, promotion: result.promotion });
  }
  return result;
}

function menuFromAdminSnapshot(snapshot) {
  const categories = snapshot.categories || [];
  const products = snapshot.products || [];
  const menu = normalizeMenu(normalizeMenuData(categories, products));
  const categoryIds = new Set(categories.map((category) => category.id));
  const uncategorizedProducts = products.filter((product) => !product.category_id || !categoryIds.has(product.category_id));
  if (!uncategorizedProducts.length) return menu;
  return normalizeMenu([
    ...menu,
    {
      id: 'sin-categoria',
      name: 'Sin categoría',
      description: 'Productos sin category_id válido en Supabase.',
      sortOrder: Number.MAX_SAFE_INTEGER,
      active: true,
      items: uncategorizedProducts.map((product, index) => ({
        id: product.id,
        supabaseProductId: product.id,
        isSupabaseProduct: true,
        name: product.name,
        description: product.description || '',
        category: 'Sin categoría',
        categorySlug: 'sin-categoria',
        cost: product.cost === null || product.cost === undefined ? null : Number(product.cost),
        ingredientCost: product.ingredient_cost === null || product.ingredient_cost === undefined ? null : Number(product.ingredient_cost),
        packagingCost: product.packaging_cost === null || product.packaging_cost === undefined ? null : Number(product.packaging_cost),
        price: product.price === null || product.price === undefined ? null : Number(product.price),
        discountPrice: product.discount_price === null || product.discount_price === undefined ? null : Number(product.discount_price),
        discountActive: product.discount_active === true,
        priceLabel: product.price_label || (product.price ? undefined : 'Precio por confirmar'),
        available: product.available !== false,
        favorite: product.favorite === true,
        badge: product.badge || '',
        sortOrder: Number(product.sort_order ?? index),
        options: Array.isArray(product.options) ? product.options : [],
        optionGroupsLoaded: product.option_groups_loaded !== false,
        optionGroups: [],
        ingredients: normalizeIngredients(product.product_ingredients || []),
        images: []
      }))
    }
  ]);
}

function readStorage(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function writeStorage(key, value) {
  localStorage.setItem(key, JSON.stringify(value));
}

function splitCsv(value) {
  return String(value || '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

function categoryDescription(name) {
  const known = {
    desayunos: 'Clásicos para arrancar el día.',
    birria: 'Opciones con cebolla, cilantro, limón y salsa.',
    bebidas: 'Café, jugos, malteadas y smoothies.',
    postres: 'Algo dulce para cerrar tu pedido.'
  };
  return known[slugify(name)] || 'Categoría editable desde Admin.';
}

function createCategory(name) {
  const cleanName = String(name || '').trim();
  return {
    id: slugify(cleanName) || `categoria-${Date.now()}`,
    name: cleanName || 'Nueva categoría',
    description: categoryDescription(cleanName),
    items: []
  };
}

function categoryExists(menu, name) {
  const id = slugify(name);
  return menu.some((category) => category.id === id || slugify(category.name) === id);
}

function categoryOptions(menu) {
  const byId = new Map();
  BASE_CATEGORY_NAMES.forEach((name, index) => {
    const category = menu.find((item) => slugify(item.name) === slugify(name) || item.id === slugify(name));
    byId.set(slugify(name), category || { ...createCategory(name), sortOrder: index });
  });
  menu.forEach((category, index) => byId.set(category.id || slugify(category.name), { ...category, sortOrder: Number(category.sortOrder ?? category.sort_order ?? index) }));
  return [...byId.values()].sort((a, b) => Number(a.sortOrder ?? 0) - Number(b.sortOrder ?? 0) || String(a.name).localeCompare(String(b.name)));
}

function normalizeIngredients(ingredients) {
  if (!Array.isArray(ingredients)) return [];
  return ingredients
    .map((ingredient) => {
      if (typeof ingredient === 'string') {
        return { name: ingredient, removable: true };
      }
      return {
        name: String(ingredient?.name || '').trim(),
        removable: ingredient?.removable !== false
      };
    })
    .filter((ingredient) => ingredient.name);
}

function normalizeMenu(menu) {
  if (!Array.isArray(menu)) return normalizeMenu(initialMenu);
  return menu.map((category, categoryIndex) => ({
    ...category,
    id: category.id || slugify(category.name),
    name: category.name || 'Categoría',
    description: category.description || categoryDescription(category.name),
    sortOrder: Number(category.sortOrder ?? category.sort_order ?? categoryIndex),
    items: (category.items || []).map((item) => ({
      ...item,
      cost: item.cost ?? null,
      ingredientCost: item.ingredientCost ?? item.ingredient_cost ?? null,
      packagingCost: item.packagingCost ?? item.packaging_cost ?? null,
      discountPrice: item.discountPrice ?? item.discount_price ?? null,
      discountActive: item.discountActive ?? item.discount_active ?? false,
      isSupabaseProduct: item.isSupabaseProduct === true,
      supabaseProductId: item.isSupabaseProduct === true && isUuid(item.supabaseProductId || item.id) ? (item.supabaseProductId || item.id) : undefined,
      images: normalizeProductImages(item.images),
      ingredients: normalizeIngredients(item.ingredients),
      optionGroups: Array.isArray(item.optionGroups) ? item.optionGroups : []
    }))
  })).sort((a, b) => Number(a.sortOrder ?? 0) - Number(b.sortOrder ?? 0) || String(a.name).localeCompare(String(b.name)));
}

function removableIngredientNames(ingredients) {
  return normalizeIngredients(ingredients)
    .filter((ingredient) => ingredient.removable)
    .map((ingredient) => ingredient.name);
}

function productOptions(product) {
  return Array.isArray(product?.options) ? product.options : [];
}

function effectiveOptionGroupSortOrder(group) {
  const raw = Number(group?.sortOrder ?? group?.sort_order ?? 0);
  if (!group?.required && Boolean(group?.templateId ?? group?.template_id) && raw === 0) return 100;
  return Number.isFinite(raw) ? raw : 0;
}

function sortOptionGroups(groups) {
  return [...(Array.isArray(groups) ? groups : [])].sort((a, b) => {
    const requiredDiff = Number(Boolean(b.required)) - Number(Boolean(a.required));
    if (requiredDiff !== 0) return requiredDiff;
    const orderDiff = effectiveOptionGroupSortOrder(a) - effectiveOptionGroupSortOrder(b);
    if (orderDiff !== 0) return orderDiff;
    const aTemplate = Boolean(a.templateId ?? a.template_id);
    const bTemplate = Boolean(b.templateId ?? b.template_id);
    return Number(aTemplate) - Number(bTemplate);
  });
}

function activeOptionGroups(product) {
  const groups = (Array.isArray(product?.optionGroups) ? product.optionGroups : [])
    .filter((group) => group.isActive !== false)
    .map((group) => ({ ...group, options: dedupeOptionList((group.options || []).filter((option) => option.isActive !== false)) }))
    .filter((group) => group.options.length > 0);
  const signature = (group) => [normalizeOptionName(group.name), group.selectionType || 'single', group.options.map(optionDedupKey).sort().join(',')].join('|');
  const bySignature = new Map();
  [...groups.filter((group) => group.isTemplate), ...groups.filter((group) => !group.isTemplate)].forEach((group) => {
    if (!bySignature.has(signature(group))) bySignature.set(signature(group), group);
  });
  return sortOptionGroups([...bySignature.values()]);
}

function optionGroupInstruction(group) {
  const minSelect = Math.max(group.required ? 1 : 0, Number(group.minSelect) || 0);
  const maxSelect = Math.max(1, Number(group.maxSelect) || 1);
  if (group.selectionType === 'single') return group.required ? 'Elige 1 opción' : 'Elige 1 opción (opcional)';
  if (group.required && minSelect > 0) {
    if (maxSelect > minSelect) return `Elige de ${minSelect} a ${maxSelect} opciones`;
    return `Elige ${minSelect} ${minSelect === 1 ? 'opción' : 'opciones'}`;
  }
  return `Elige hasta ${maxSelect} ${maxSelect === 1 ? 'opción' : 'opciones'}`;
}

function requiredOptionError(group) {
  const minSelect = Math.max(1, Number(group.minSelect) || 1);
  return minSelect === 1 ? `Selecciona una opción de ${group.name}.` : `Selecciona al menos ${minSelect} opciones de ${group.name}.`;
}

function selectedOptionExtra(selectedOptions) {
  if (!Array.isArray(selectedOptions)) return Object.values(selectedOptions || {}).some((value) => String(value).includes('+$25')) ? 25 : 0;
  return selectedOptions.reduce((sum, selection) => sum + (Number(selection.priceDelta) || 0), 0);
}

function selectedOptionsText(selectedOptions, separator = ' · ') {
  if (!Array.isArray(selectedOptions)) return Object.entries(selectedOptions || {}).map(([key, value]) => `${key}: ${value}`).join(separator);
  const grouped = new Map();
  selectedOptions.forEach((selection) => grouped.set(selection.groupName, [...(grouped.get(selection.groupName) || []), selection.name]));
  return [...grouped.entries()].map(([group, names]) => `${group}: ${names.join(', ')}`).join(separator);
}

function usePersistedState(key, fallback, normalize = identity) {
  const [state, setState] = useState(() => normalize(readStorage(key, fallback)));
  useEffect(() => writeStorage(key, normalize(state)), [key, normalize, state]);
  return [state, setState];
}

function formatMoney(value) {
  if (value === null || value === undefined || value === '' || Number.isNaN(Number(value))) return 'Precio por confirmar';
  return new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' }).format(Number(value));
}

function numericValue(value) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
}

function itemBasePrice(item) {
  return numericValue(item?.price ?? item?.unitPrice ?? item?.unit_price);
}

function itemDiscountPrice(item) {
  if (item?.promotionId && (item.discount_price ?? item.discountPrice) === 0) return 0;
  return numericValue(item?.discount_price ?? item?.discountPrice);
}

function isDiscountActive(product) {
  return product?.discount_active === true || product?.discountActive === true || product?.discount_active === 'true' || product?.discountActive === 'true' || product?.discount_active === 1 || product?.discountActive === 1;
}

function hasValidDiscount(product) {
  const price = Number(product?.price || 0);
  const discountPrice = Number(product?.discount_price ?? product?.discountPrice ?? 0);
  return isDiscountActive(product) && Number.isFinite(price) && price > 0 && Number.isFinite(discountPrice) && (discountPrice > 0 || product?.promotionId && discountPrice === 0) && discountPrice < price;
}

function getEffectivePrice(product) {
  const price = Number(product?.price ?? product?.unitPrice ?? product?.unit_price ?? 0);
  const discountPrice = Number(product?.discount_price ?? product?.discountPrice ?? 0);
  if (hasValidDiscount(product)) return discountPrice;
  return Number.isFinite(price) && price > 0 ? price : null;
}

function hasActiveDiscount(item) {
  return hasValidDiscount(item);
}

function itemNumericPrice(item) {
  return getEffectivePrice(item);
}

function hasNumericPrice(item) {
  return itemNumericPrice(item) !== null;
}

function parseOptionalNumber(value) {
  if (value === '' || value === null || value === undefined) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function adminNumberInputValue(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? String(value) : '';
}

function formatPercent(value) {
  if (!Number.isFinite(value)) return '—';
  return `${value.toFixed(1)}%`;
}

function productProfitMetrics(item) {
  const rawCost = item?.cost;
  const costNumber = rawCost === null || rawCost === undefined || rawCost === '' ? null : Number(rawCost);
  const cost = Number.isFinite(costNumber) && costNumber >= 0 ? costNumber : null;
  const price = itemBasePrice(item);
  const discount = itemDiscountPrice(item);
  return {
    normalProfit: cost !== null && price !== null ? price - cost : null,
    discountProfit: cost !== null && discount !== null ? discount - cost : null,
    normalMargin: cost !== null && price !== null ? ((price - cost) / price) * 100 : null,
    discountMargin: cost !== null && discount !== null ? ((discount - cost) / discount) * 100 : null
  };
}

function cartItemsMissingPrice(cart) {
  return cart.filter((item) => !hasNumericPrice(item));
}

function paymentLabel(value) {
  if (value === 'plataformas') return 'Plataformas';
  return PAYMENT_METHODS.find((method) => method.value === value)?.label || 'Efectivo';
}

function normalizeBusinessWhatsapp(value) {
  const configured = String(value || '').replace(/[^0-9]/g, '');
  return configured === BUSINESS_WHATSAPP ? configured : BUSINESS_WHATSAPP;
}

function normalizeBusiness(business) {
  return {
    ...businessDefaults,
    ...(business || {}),
    whatsapp: normalizeBusinessWhatsapp(business?.whatsapp)
  };
}

function openBusinessWhatsApp(business, message = WHATSAPP_GREETING) {
  window.open(`${BUSINESS_WHATSAPP_URL}?text=${encodeURIComponent(message)}`, '_blank');
}

function businessSocialLinks(business) {
  return {
    ...businessDefaults.socialLinks,
    ...(business?.socialLinks || {})
  };
}

function cryptoWalletsFromBusiness(business) {
  if (Array.isArray(business.cryptoWallets)) return business.cryptoWallets.filter(Boolean);
  return String(business.cryptoWallets || '')
    .split('\n')
    .map((wallet) => wallet.trim())
    .filter(Boolean);
}

function clearAdminSession() {
  const keys = ['adminAuthenticated', 'isAdmin', 'adminSession'];
  keys.forEach((key) => {
    localStorage.removeItem(key);
    sessionStorage.removeItem(key);
  });
}

function goHomeFromAdmin() {
  clearAdminSession();
  window.location.assign('/');
}

function createStableUuid() {
  return crypto.randomUUID ? crypto.randomUUID() : `00000000-0000-4000-8000-${String(Date.now()).slice(-12).padStart(12, '0')}`;
}

function isUuid(value) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(value || ''));
}


function normalizeOptionName(value) {
  return String(value || '').trim().replace(/\s+/g, ' ').toLocaleLowerCase('es-MX');
}

function optionDedupKey(option) {
  return `${normalizeOptionName(option?.name)}|${Number(option?.priceDelta ?? option?.price_delta ?? 0).toFixed(2)}`;
}

function duplicateOptionName(options = []) {
  const seen = new Set();
  for (const option of Array.isArray(options) ? options : []) {
    const key = optionDedupKey(option);
    if (seen.has(key)) return String(option?.name || '').trim();
    seen.add(key);
  }
  return '';
}

function dedupeOptionList(options = []) {
  const seen = new Set();
  return (Array.isArray(options) ? options : []).filter((option) => {
    const key = optionDedupKey(option);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function isSupabaseBackedProduct(item) {
  return item?.isSupabaseProduct === true && isUuid(item?.supabaseProductId || item?.id);
}

function productImageKey(item) {
  return isSupabaseBackedProduct(item) ? (item.supabaseProductId || item.id) : '';
}

function slugify(text) {
  return text
    .toString()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)+/g, '');
}

function bumpMetric(name, amount = 1) {
  const metrics = readStorage(STORAGE.metrics, defaultMetrics());
  metrics[name] = (metrics[name] || 0) + amount;
  metrics.lastActivity = new Date().toISOString();
  writeStorage(STORAGE.metrics, metrics);
  window.dispatchEvent(new Event('elpunto:metrics'));
}

function defaultMetrics() {
  return {
    visits: 0,
    uniqueSessions: 0,
    addToCart: 0,
    orderRequests: 0,
    lastActivity: null
  };
}

function ensureSessionMetric() {
  const existing = localStorage.getItem(STORAGE.session);
  const metrics = readStorage(STORAGE.metrics, defaultMetrics());
  metrics.visits += 1;
  if (!existing) {
    localStorage.setItem(STORAGE.session, crypto.randomUUID ? crypto.randomUUID() : String(Date.now()));
    metrics.uniqueSessions += 1;
  }
  metrics.lastActivity = new Date().toISOString();
  writeStorage(STORAGE.metrics, metrics);
}

function calculateLine(item) {
  return (itemNumericPrice(item) || 0) + selectedOptionExtra(item.selectedOptions);
}

function createOrderNumber() {
  const date = new Date();
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  const h = String(date.getHours()).padStart(2, '0');
  const min = String(date.getMinutes()).padStart(2, '0');
  const rand = Math.floor(1000 + Math.random() * 9000);
  return `EP-${y}${m}${d}-${h}${min}-${rand}`;
}

function App() {
  const [menu, setMenu] = useState(() => isSupabaseConfigured ? [] : normalizeMenu(readStorage(STORAGE.menu, initialMenu)));
  useEffect(() => { if (!isSupabaseConfigured) writeStorage(STORAGE.menu, normalizeMenu(menu)); }, [menu]);
  const [business, setBusiness] = usePersistedState(STORAGE.business, normalizeBusiness(businessDefaults), normalizeBusiness);
  const [cart, setCart] = usePersistedState(STORAGE.cart, []);
  const [profile, setProfile] = usePersistedState(STORAGE.profile, { name: '', phone: '', isMember: false });
  const currentPath = normalizedPathname();
  const isAdminPath = currentPath === '/admin';
  const isPaymentSuccessPath = currentPath === '/payment-success';
  const isPaymentCancelPath = currentPath === '/payment-cancel';
  const [activeSection, setActiveSection] = useState(isAdminPath ? 'admin' : sectionFromLocation);
  const [selectedCategory, setSelectedCategory] = useState(null);
  const [productImages, setProductImages] = useState({});
  const [productImagesError, setProductImagesError] = useState('');
  const [dataSource, setDataSource] = useState(isSupabaseConfigured ? 'loading' : 'local');
  const [promotions, setPromotions] = useState([]);
  const [promotionNow, setPromotionNow] = useState(Date.now());
  const [menuLoadStatus, setMenuLoadStatus] = useState(isSupabaseConfigured ? 'loading' : 'ready');
  const [menuLoadError, setMenuLoadError] = useState('');
  const [menuLoadAttempt, setMenuLoadAttempt] = useState(0);
  async function refreshPromotions() {
    const controller = new AbortController(), timeout = setTimeout(() => controller.abort(), 10000);
    try { const result = await loadPublicPromotions({ signal: controller.signal }); setPromotions(result); setPromotionNow(Date.now()); }
    finally { clearTimeout(timeout); }
  }
  useEffect(() => {
    if (!isSupabaseConfigured) return;
    let active = true, sequence = 0;
    async function refresh() {
      const current = ++sequence;
      setPromotionNow(Date.now());
      const controller = new AbortController(), timeout = setTimeout(() => controller.abort(), 10000);
      try {
        const result = await loadPublicPromotions({ signal: controller.signal });
        if (active && current === sequence) setPromotions(result);
      } catch (error) { console.warn('Promociones:', error.message); }
      finally { clearTimeout(timeout); }
    }
    const visibleRefresh = () => { if (document.visibilityState === 'visible') refresh(); };
    const timer = setInterval(visibleRefresh, 30000);
    document.addEventListener('visibilitychange', visibleRefresh);
    return () => { active = false; clearInterval(timer); document.removeEventListener('visibilitychange', visibleRefresh); };
  }, []);

  useEffect(() => {
    const activeEnds = promotions.filter((promo) => promotionState(promo, promotionNow) === 'active')
      .map((promo) => Date.parse(promo.ends_at));
    if (!activeEnds.length) return undefined;
    const delay = Math.min(2147483647, Math.max(0, Math.min(...activeEnds) - Date.now()));
    const timer = setTimeout(() => setPromotionNow(Date.now()), delay);
    return () => clearTimeout(timer);
  }, [promotions, promotionNow]);

  const sellingMenu = useMemo(() => {
    const menuWithImages = menu.map((category) => ({
      ...category,
      items: category.items.map((item) => ({ ...item, images: productImages[productImageKey(item)] ?? item.images }))
    }));
    return promotionalMenu(menuWithImages, promotions, promotionNow, { includePercentageProducts: !isAdminPath });
  }, [menu, productImages, promotions, promotionNow, isAdminPath]);
  const visibleCategories = sellingMenu.filter((category) => category.items.length > 0);
  const activeCategory = visibleCategories.some((category) => category.id === selectedCategory) ? selectedCategory : null;

  useEffect(() => {
    if (selectedCategory !== activeCategory) setSelectedCategory(activeCategory);
  }, [selectedCategory, activeCategory]);

  useEffect(() => {
    ensureSessionMetric();
  }, []);

  useEffect(() => {
    if (isAdminPath || isPaymentSuccessPath || isPaymentCancelPath) return undefined;

    if (normalizedPathname() === '/menu') {
      window.history.replaceState({}, '', '/');
    }

    function syncSectionWithLocation() {
      setActiveSection(sectionFromLocation());
    }

    window.addEventListener('popstate', syncSectionWithLocation);
    return () => window.removeEventListener('popstate', syncSectionWithLocation);
  }, [isAdminPath, isPaymentSuccessPath, isPaymentCancelPath]);

  useEffect(() => {
    if (activeSection !== 'pedido' && activeSection !== 'cuenta') return undefined;
    const sectionIds = { pedido: 'pedido', cuenta: 'club-el-punto' };
    const frame = window.requestAnimationFrame(() => {
      document.getElementById(sectionIds[activeSection])?.scrollIntoView({ behavior: 'auto', block: 'start' });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [activeSection, dataSource, menu]);

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    async function loadSupabaseMenu() {
      if (!isSupabaseConfigured) return;
      setMenuLoadStatus('loading'); setMenuLoadError('');
      try {
      const result = await loadInitialMenu({ loadMenu: getMenuData, loadPromotions: () => loadPublicPromotions({ signal: controller.signal }), signal: controller.signal });
      if (cancelled) return;
      if (result.business) setBusiness((current) => ({ ...current, ...result.business }));
      if (result.source === 'supabase') {
        setMenu(normalizeMenu(result.menu));
        const grouped = {};
        result.menu.forEach((category) => {
          category.items.forEach((item) => {
            if (item.images?.length && productImageKey(item)) grouped[productImageKey(item)] = item.images;
          });
        });
        setProductImages(grouped);
      }
      setPromotions(result.promotions); setPromotionNow(Date.now());
      setDataSource(result.source); setMenuLoadStatus('ready');
      } catch (error) {
        if (cancelled || error.name === 'AbortError') return;
        controller.abort(); setMenuLoadError(error.message || 'Revisa tu conexión y vuelve a intentarlo.'); setMenuLoadStatus('error');
      }
    }
    loadSupabaseMenu();
    return () => { cancelled = true; controller.abort(); };
  }, [setBusiness, setMenu, menuLoadAttempt]);

  const cartTotal = useMemo(() => cart.reduce((sum, item) => sum + calculateLine(item) * item.quantity, 0), [cart]);
  const cartCount = useMemo(() => cart.reduce((sum, item) => sum + item.quantity, 0), [cart]);
  const supabaseProductIds = useMemo(() => menu.flatMap((category) => category.items.map(productImageKey).filter(Boolean)), [menu]);

  function addToCart(payload) {
    setCart((current) => [...current, { ...payload, cartId: crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}` }]);
    bumpMetric('addToCart');
  }

  function removeFromCart(cartId) {
    setCart((current) => current.filter((item) => item.cartId !== cartId));
  }

  function clearCart() {
    setCart([]);
  }

  async function refreshProductImages() {
    if (!isSupabaseConfigured || !supabaseProductIds.length) {
      setProductImages({});
      return;
    }
    try {
      const records = await listProductImages(supabaseProductIds);
      const grouped = records.reduce((acc, image) => {
        acc[image.product_id] = [...(acc[image.product_id] || []), image];
        return acc;
      }, {});
      setProductImages(grouped);
      setProductImagesError('');
    } catch (error) {
      setProductImagesError(error.message);
    }
  }

  useEffect(() => {
    refreshProductImages();
  }, [supabaseProductIds.join('|')]);

  function navigateTo(section) {
    if (isAdminPath) return;
    const sectionIds = {
      ubicacion: 'ubicacion',
      menu: 'menu',
      pedido: 'pedido',
      cuenta: 'club-el-punto'
    };
    const nextUrl = section === 'ubicacion' ? '/#ubicacion' : publicUrlForSection(section);
    if (nextUrl !== `${window.location.pathname}${window.location.search}${window.location.hash}`) {
      window.history.pushState({}, '', nextUrl);
    }
    setActiveSection(section);
    window.setTimeout(() => {
      const target = document.getElementById(sectionIds[section]);
      const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      target?.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' });
      if (section === 'menu') target?.querySelector('h1')?.focus({ preventScroll: true });
    }, 50);
  }

  function selectMenuCategory(categoryId) {
    setSelectedCategory(categoryId);
    navigateTo('menu');
  }

  if (isPaymentSuccessPath || isPaymentCancelPath) {
    return <PaymentResultPage type={isPaymentSuccessPath ? 'success' : 'cancel'} />;
  }

  if (isAdminPath) {
    return (
      <main className="admin-route">
        <div className="admin-route__bar">
          <button className="button--ghost admin-exit" onClick={goHomeFromAdmin}>Salir del admin</button>
        </div>
        <AdminSection menu={menu} sellingMenu={sellingMenu} onPromotionsChanged={refreshPromotions} setMenu={setMenu} business={business} setBusiness={setBusiness} productImages={productImages} refreshProductImages={refreshProductImages} productImagesError={productImagesError} dataSource={dataSource} setDataSource={setDataSource} />
      </main>
    );
  }

  if (menuLoadStatus !== 'ready') return <MenuLoadingScreen error={menuLoadStatus === 'error' ? menuLoadError : ''} onRetry={() => { setMenuLoadStatus('loading'); setMenuLoadAttempt((attempt) => attempt + 1); }} onWhatsApp={() => openBusinessWhatsApp(business)} />;

  return (
    <div className="storefront">
      <StorefrontNavigation
        categories={visibleCategories}
        activeCategory={activeCategory}
        activeSection={activeSection}
        onCategorySelect={selectMenuCategory}
        navigateTo={navigateTo}
        cartCount={cartCount}
        cartTotalLabel={formatMoney(cartTotal)}
      />

      <main className="storefront-main">
        {activeSection === 'menu' && (
          <MenuSection categories={visibleCategories} activeCategory={activeCategory} addToCart={addToCart} />
        )}

        {activeSection === 'ubicacion' && <LocationSection business={business} />}

        {activeSection === 'pedido' && (
          <OrderSection
            cart={cart}
            cartTotal={cartTotal}
            removeFromCart={removeFromCart}
            clearCart={clearCart}
            business={business}
            profile={profile}
            setProfile={setProfile}
          />
        )}

        {activeSection === 'cuenta' && (
          <AccountSection profile={profile} setProfile={setProfile} />
        )}
      </main>

      <Footer business={business} />
    </div>
  );
}


function LocationSection({ business }) {
  return (
    <section id="ubicacion" className="section scroll-target">
      <div className="location-card">
        <div>
          <p className="eyebrow">Ubicación</p>
          <h2>Estamos aquí</h2>
          <p className="location-copy">Pasa por tu pedido o mándanos tu ubicación para entrega.</p>
          <div className="location-actions">
            <a className="location-link location-link--primary" href={MAP_OPEN_URL} target="_blank" rel="noreferrer">Abrir en Google Maps</a>
          </div>
          <SocialLinks business={business} className="location-social-links" />
        </div>
        <div className="map-embed">
          <iframe
            title="Mapa de El Punto"
            src={MAP_EMBED_URL}
            width="100%"
            height="100%"
            style={{ border: 0 }}
            loading="lazy"
            referrerPolicy="no-referrer-when-downgrade"
          />
        </div>
      </div>
    </section>
  );
}

function MenuSection({ categories, activeCategory, addToCart }) {
  const filteredCategories = activeCategory === null
    ? categories
    : categories.filter((category) => category.id === activeCategory);

  return (
    <section id="menu" className="section storefront-menu scroll-target" aria-labelledby="storefront-menu-title">
      <div className="storefront-menu__heading">
        <h1 id="storefront-menu-title" tabIndex={-1}>Arma tu pedido</h1>
        <p>Elige tus platillos y personalízalos a tu gusto.</p>
      </div>

      {filteredCategories.length === 0 ? (
        <p className="empty">Todavía no hay productos en el menú.</p>
      ) : filteredCategories.map((category) => (
        <section key={category.id} className="category">
          <div className="category__title">
            <h2>{category.name}</h2>
          </div>
          <div className="grid">
            {category.items.map((item) => (
              <ProductCard key={item.id} item={item} categoryId={item.categorySlug || category.id} addToCart={addToCart} images={item.images || []} />
            ))}
          </div>
        </section>
      ))}
    </section>
  );
}

function ProductCard({ item, categoryId, addToCart, images }) {
  const [quantity, setQuantity] = useState(1);
  const [removed, setRemoved] = useState([]);
  const [imageIndex, setImageIndex] = useState(0);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [lightboxIndex, setLightboxIndex] = useState(0);
  const [failedImages, setFailedImages] = useState([]);
  const touchStart = useRef(null);
  const lastImageSwipe = useRef(0);
  const imageUrls = normalizeProductImages(images).map((image) => image.image_url).filter((url) => !failedImages.includes(url));
  const isCombo = String(item.id).startsWith('promo:');
  const displayImageUrls = imageUrls.length > 0 ? imageUrls : (isCombo || failedImages.includes(PORTAL_IMAGES.product) ? [] : [PORTAL_IMAGES.product]);
  const removableIngredients = removableIngredientNames(item.ingredients);
  const optionList = productOptions(item);
  const optionGroups = activeOptionGroups(item);
  const [selectedOptionIds, setSelectedOptionIds] = useState({});
  const [expandedOptionGroups, setExpandedOptionGroups] = useState({});
  const [optionError, setOptionError] = useState('');
  const [selectedOptions, setSelectedOptions] = useState(() => {
    const options = {};
    optionList.forEach((option) => { options[option.name] = option.values?.[0] || ''; });
    return options;
  });

  useEffect(() => {
    if (imageIndex >= displayImageUrls.length) setImageIndex(0);
    if (lightboxIndex >= displayImageUrls.length) setLightboxIndex(0);
  }, [imageIndex, lightboxIndex, displayImageUrls.length]);

  useEffect(() => {
    if (!lightboxOpen) return undefined;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    function handleKeyDown(event) {
      if (event.key === 'Escape') setLightboxOpen(false);
      if (event.key === 'ArrowLeft' && displayImageUrls.length > 1) {
        setLightboxIndex((current) => (current - 1 + displayImageUrls.length) % displayImageUrls.length);
      }
      if (event.key === 'ArrowRight' && displayImageUrls.length > 1) {
        setLightboxIndex((current) => (current + 1) % displayImageUrls.length);
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [lightboxOpen, displayImageUrls.length]);

  const basePrice = itemBasePrice(item);
  const discountPrice = itemDiscountPrice(item);
  const effectivePrice = getEffectivePrice(item);
  const showDiscount = hasValidDiscount(item);

  function toggleIngredient(ingredient) {
    setRemoved((current) => current.includes(ingredient)
      ? current.filter((value) => value !== ingredient)
      : [...current, ingredient]
    );
  }

  function openImageLightbox(index = imageIndex) {
    if (!displayImageUrls.length || Date.now() - lastImageSwipe.current < 400) return;
    setLightboxIndex(index);
    setLightboxOpen(true);
  }

  function toggleProductOption(group, option) {
    setOptionError('');
    if (!group.required) setExpandedOptionGroups((current) => ({ ...current, [group.id]: true }));
    setSelectedOptionIds((current) => {
      const selected = current[group.id] || [];
      if (group.selectionType === 'single') return { ...current, [group.id]: selected.includes(option.id) && !group.required ? [] : [option.id] };
      if (selected.includes(option.id)) return { ...current, [group.id]: selected.filter((id) => id !== option.id) };
      if (selected.length >= group.maxSelect) return current;
      return { ...current, [group.id]: [...selected, option.id] };
    });
  }


  function isOptionGroupExpanded(group) {
    const selectedCount = (selectedOptionIds[group.id] || []).length;
    if (group.required || selectedCount > 0) return true;
    return expandedOptionGroups[group.id] === true;
  }

  function toggleOptionGroupOpen(group) {
    if (group.required) return;
    setExpandedOptionGroups((current) => ({ ...current, [group.id]: !isOptionGroupExpanded(group) }));
  }

  function optionLabel(option) {
    return `${option.name}${Number(option.priceDelta) > 0 ? ` +${formatMoney(option.priceDelta)}` : ''}`;
  }

  function optionGroupSummary(group) {
    const selected = (selectedOptionIds[group.id] || [])
      .map((id) => group.options.find((candidate) => candidate.id === id))
      .filter(Boolean);
    if (selected.length) return `Seleccionado: ${selected.map(optionLabel).join(', ')}`;
    if (group.required) return optionGroupInstruction(group);
    const lowestExtra = group.options.reduce((min, option) => {
      const value = Number(option.priceDelta) || 0;
      return min === null || value < min ? value : min;
    }, null);
    return lowestExtra && lowestExtra > 0 ? `Opcional · desde ${formatMoney(lowestExtra)}` : 'Opcional';
  }

  function handleAdd() {
    for (const group of optionGroups) {
      const count = (selectedOptionIds[group.id] || []).length;
      if (group.required && count < Math.max(1, group.minSelect)) { setOptionError(requiredOptionError(group)); return; }
      if (count > group.maxSelect) return;
    }
    const structuredOptions = optionGroups.flatMap((group) => (selectedOptionIds[group.id] || []).map((id) => {
      const option = group.options.find((candidate) => candidate.id === id);
      return option && { groupId: group.id, groupName: group.name, optionId: option.id, name: option.name, priceDelta: Number(option.priceDelta) || 0, templateId: group.templateId || option.templateId || null };
    }).filter(Boolean));
    addToCart({
      id: item.id,
      promotionId: item.promotionId,
      supabaseProductId: item.supabaseProductId || (isUuid(item.id) ? item.id : undefined),
      categoryId,
      name: item.name,
      price: item.price,
      priceLabel: item.priceLabel,
      discountPrice: item.discountPrice,
      discountActive: item.discountActive,
      effectivePrice,
      quantity,
      removedIngredients: removed,
      selectedOptions: structuredOptions.length ? structuredOptions : selectedOptions,
      description: item.description
    });
  }

  return (
    <article className={`product ${!item.available ? 'product--disabled' : ''}`}>
      <div className="product-media" role="group" aria-label={`Fotos de ${item.name}`} onTouchStart={(event) => { touchStart.current = event.touches.length === 1 ? { x: event.touches[0].clientX, y: event.touches[0].clientY } : null; }} onTouchEnd={(event) => {
        const start = touchStart.current; touchStart.current = null;
        if (!start || displayImageUrls.length < 2 || !event.changedTouches.length) return;
        const dx = event.changedTouches[0].clientX - start.x, dy = event.changedTouches[0].clientY - start.y;
        if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.3) { lastImageSwipe.current = Date.now(); setImageIndex((current) => (current + (dx < 0 ? 1 : -1) + displayImageUrls.length) % displayImageUrls.length); }
      }}>
        {displayImageUrls.length > 0 ? (
          <>
            <button type="button" className="product-media__open" onClick={() => openImageLightbox(imageIndex)} aria-label={`Ver imagen de ${item.name} en grande`}>
              <img
                src={displayImageUrls[imageIndex]}
                alt={item.name}
                className="product-media__image"
                loading={imageIndex === 0 ? 'lazy' : 'eager'}
                decoding="async"
                onError={() => { const failed = displayImageUrls[imageIndex]; if (failed) setFailedImages((current) => [...new Set([...current, failed])]); }}
              />
            </button>
            {displayImageUrls.length > 1 && (
              <div className="product-media__controls">
                <button type="button" className="button--ghost" aria-label={`Foto anterior de ${item.name}`} onClick={() => setImageIndex((imageIndex - 1 + displayImageUrls.length) % displayImageUrls.length)}>‹</button>
                <span aria-live="polite">{imageIndex + 1}/{displayImageUrls.length}</span>
                <button type="button" className="button--ghost" aria-label={`Siguiente foto de ${item.name}`} onClick={() => setImageIndex((imageIndex + 1) % displayImageUrls.length)}>›</button>
              </div>
            )}
          </>
        ) : (
          <div className="product-media__placeholder">{isCombo ? 'Fotos del combo próximamente' : null}</div>
        )}
      </div>
      <div className="product__top">
        <h3>{item.name}</h3>
        <p>{item.description}</p>
      </div>
      {basePrice ? (
        <div className={showDiscount ? 'price-stack' : 'price'}>
          {showDiscount ? (
            <>
              <span className="price-old">{formatMoney(basePrice)}</span>
              <strong className="price-discount">{formatMoney(discountPrice)}</strong>
              {!item.promotionId && <span className="badge promo-badge">Promo</span>}
            </>
          ) : (
            <strong>{formatMoney(basePrice)}</strong>
          )}
        </div>
      ) : (
        <strong className="price">{item.priceLabel || 'Precio por confirmar'}</strong>
      )}
      {(item.badge || item.promotionCountdownEndsAt) && (
        <div className="product-promotion">
          {item.badge && <span className="badge product-promotion__badge">{isCombo ? 'Combo' : item.badge}</span>}
          {item.promotionCountdownEndsAt && <PromotionCountdown endsAt={item.promotionCountdownEndsAt} />}
        </div>
      )}

      {optionGroups.length > 0 && <div className="product-options">
        {optionGroups.map((group) => {
          const expanded = isOptionGroupExpanded(group);
          return <section key={group.id} className={expanded ? 'product-option-group product-option-group--open' : 'product-option-group product-option-group--collapsed'}>
            <button type="button" className="product-option-group__header" onClick={() => toggleOptionGroupOpen(group)} aria-expanded={expanded}>
              <span className="product-option-group__title"><span aria-hidden="true">{expanded ? '−' : '+'}</span>{group.name}{group.required ? ' *' : ''}</span>
              <span className="product-option-group__summary">{optionGroupSummary(group)}</span>
            </button>
            {expanded && <div className="product-option-group__body">
              <p className="product-option-group__instruction">{optionGroupInstruction(group)}</p>
              {!group.options.length && <p className="small-note">Sin opciones disponibles.</p>}
              <div className="option-chips option-chips--stacked">{group.options.map((option) => {
                const selected = (selectedOptionIds[group.id] || []).includes(option.id);
                return <button type="button" key={option.id} className={selected ? 'option-chip option-chip--selected' : 'option-chip'} aria-pressed={selected} onClick={() => toggleProductOption(group, option)}>{optionLabel(option)}</button>;
              })}</div>
            </div>}
          </section>;
        })}
        {optionError && <p className="option-error" role="alert">{optionError}</p>}
      </div>}
      {optionGroups.length === 0 && optionList.length > 0 && <div className="modifiers">{optionList.map((option) => <label key={option.name}>{option.name}<select value={selectedOptions[option.name] || ''} onChange={(event) => setSelectedOptions((current) => ({ ...current, [option.name]: event.target.value }))}>{(option.values || []).map((value) => <option key={value} value={value}>{value}</option>)}</select></label>)}</div>}

      {removableIngredients.length > 0 && <details className="product-ingredients">
        <summary>
          Quitar ingredientes
          {removed.length > 0 && <span className="product-ingredients__count">{removed.length} {removed.length === 1 ? 'quitado' : 'quitados'}</span>}
        </summary>
        <div className="product-ingredients__choices" role="group" aria-label="Ingredientes que puedes quitar">
          {removableIngredients.map((ingredient) => (
            <button
              type="button"
              key={ingredient}
              className="product-ingredients__choice"
              aria-label={`Quitar ${ingredient}`}
              aria-pressed={removed.includes(ingredient)}
              onClick={() => toggleIngredient(ingredient)}
            >
              {ingredient}
            </button>
          ))}
        </div>
      </details>}

      <div className="product__actions">
        <label className="qty">
          Cant.
          <input type="number" min="1" value={quantity} onChange={(event) => setQuantity(Math.max(1, Number(event.target.value)))} />
        </label>
        <button disabled={!item.available} onClick={handleAdd}>{item.available ? 'Agregar' : 'Agotado'}</button>
      </div>

      {lightboxOpen && displayImageUrls.length > 0 && (
        <ImageLightbox
          images={displayImageUrls}
          currentIndex={lightboxIndex}
          title={item.name}
          onClose={() => setLightboxOpen(false)}
          onChangeIndex={setLightboxIndex}
        />
      )}
    </article>
  );
}

const LIGHTBOX_MIN_SCALE = 1;
const LIGHTBOX_MAX_SCALE = 3;
const LIGHTBOX_DOUBLE_TAP_SCALE = 2.25;

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function getPointerDistance(points) {
  const [first, second] = points;
  return Math.hypot(second.x - first.x, second.y - first.y);
}

function getPointerCenter(points) {
  const [first, second] = points;
  return {
    x: (first.x + second.x) / 2,
    y: (first.y + second.y) / 2
  };
}

function ImageLightbox({ images, currentIndex, title, onClose, onChangeIndex }) {
  const [scale, setScale] = useState(LIGHTBOX_MIN_SCALE);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const pointersRef = useRef(new Map());
  const gestureRef = useRef(null);
  const lastTapRef = useRef(0);
  const lastTapPointRef = useRef({ x: 0, y: 0 });

  const imageCount = images.length;
  const canNavigate = imageCount > 1;

  function resetZoom() {
    setScale(LIGHTBOX_MIN_SCALE);
    setOffset({ x: 0, y: 0 });
    gestureRef.current = null;
    pointersRef.current.clear();
  }

  function goToImage(direction) {
    if (!canNavigate) return;
    onChangeIndex((current) => (current + direction + imageCount) % imageCount);
    resetZoom();
  }

  useEffect(() => {
    resetZoom();
  }, [currentIndex]);

  function updatePointer(event) {
    pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
  }

  function handlePointerDown(event) {
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    updatePointer(event);

    const points = [...pointersRef.current.values()];
    if (points.length === 1) {
      gestureRef.current = {
        type: 'drag',
        startX: event.clientX,
        startY: event.clientY,
        startOffset: offset,
        startScale: scale
      };
    }

    if (points.length >= 2) {
      gestureRef.current = {
        type: 'pinch',
        startDistance: getPointerDistance(points.slice(0, 2)),
        startCenter: getPointerCenter(points.slice(0, 2)),
        startOffset: offset,
        startScale: scale
      };
    }
  }

  function handlePointerMove(event) {
    if (!pointersRef.current.has(event.pointerId)) return;
    event.preventDefault();
    event.stopPropagation();
    updatePointer(event);

    const gesture = gestureRef.current;
    const points = [...pointersRef.current.values()];
    if (!gesture) return;

    if (points.length >= 2 && gesture.type === 'pinch') {
      const activePoints = points.slice(0, 2);
      const nextScale = clamp(
        gesture.startScale * (getPointerDistance(activePoints) / Math.max(gesture.startDistance, 1)),
        LIGHTBOX_MIN_SCALE,
        LIGHTBOX_MAX_SCALE
      );
      const center = getPointerCenter(activePoints);
      setScale(nextScale);
      setOffset(nextScale <= LIGHTBOX_MIN_SCALE ? { x: 0, y: 0 } : {
        x: gesture.startOffset.x + center.x - gesture.startCenter.x,
        y: gesture.startOffset.y + center.y - gesture.startCenter.y
      });
      return;
    }

    if (points.length === 1 && gesture.type === 'drag' && scale > LIGHTBOX_MIN_SCALE) {
      setOffset({
        x: gesture.startOffset.x + event.clientX - gesture.startX,
        y: gesture.startOffset.y + event.clientY - gesture.startY
      });
    }
  }

  function handlePointerEnd(event) {
    event.preventDefault();
    event.stopPropagation();
    const gesture = gestureRef.current;
    pointersRef.current.delete(event.pointerId);
    event.currentTarget.releasePointerCapture?.(event.pointerId);

    if (gesture?.type === 'drag') {
      const movementX = event.clientX - gesture.startX;
      const movementY = event.clientY - gesture.startY;
      const moved = Math.hypot(movementX, movementY);
      const isTap = moved < 10;

      if (isTap) {
        const now = Date.now();
        const tapGap = now - lastTapRef.current;
        const tapDistance = Math.hypot(event.clientX - lastTapPointRef.current.x, event.clientY - lastTapPointRef.current.y);
        if (tapGap > 0 && tapGap < 320 && tapDistance < 44) {
          if (scale > LIGHTBOX_MIN_SCALE) {
            resetZoom();
          } else {
            setScale(LIGHTBOX_DOUBLE_TAP_SCALE);
            setOffset({ x: 0, y: 0 });
          }
          lastTapRef.current = 0;
          return;
        }
        lastTapRef.current = now;
        lastTapPointRef.current = { x: event.clientX, y: event.clientY };
      }

      if (scale <= LIGHTBOX_MIN_SCALE && canNavigate && Math.abs(movementX) > 64 && Math.abs(movementY) < 90) {
        goToImage(movementX < 0 ? 1 : -1);
        return;
      }
    }

    if (pointersRef.current.size === 1) {
      const [remainingPoint] = [...pointersRef.current.values()];
      gestureRef.current = {
        type: 'drag',
        startX: remainingPoint.x,
        startY: remainingPoint.y,
        startOffset: offset,
        startScale: scale
      };
    } else {
      gestureRef.current = null;
    }
  }

  function handleWheel(event) {
    event.preventDefault();
    event.stopPropagation();
    setScale((current) => {
      const nextScale = clamp(current + (event.deltaY < 0 ? 0.16 : -0.16), LIGHTBOX_MIN_SCALE, LIGHTBOX_MAX_SCALE);
      if (nextScale <= LIGHTBOX_MIN_SCALE) setOffset({ x: 0, y: 0 });
      return Number(nextScale.toFixed(2));
    });
  }

  return (
    <div className="image-lightbox" role="dialog" aria-modal="true" aria-label={`Imagen de ${title}`} onClick={onClose}>
      <button type="button" className="image-lightbox__close" onClick={onClose} aria-label="Cerrar imagen">×</button>
      {canNavigate && <div className="image-lightbox__counter">{currentIndex + 1}/{imageCount}</div>}
      <div
        className="image-lightbox__stage"
        onClick={(event) => event.stopPropagation()}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerEnd}
        onPointerCancel={handlePointerEnd}
        onWheel={handleWheel}
      >
        <img
          src={images[currentIndex]}
          alt={`${title} ${currentIndex + 1}`}
          draggable="false"
          style={{ transform: `translate3d(${offset.x}px, ${offset.y}px, 0) scale(${scale})` }}
        />
      </div>
      {canNavigate && (
        <>
          <button type="button" className="image-lightbox__nav image-lightbox__nav--prev" onClick={(event) => { event.stopPropagation(); goToImage(-1); }} aria-label="Imagen anterior">‹</button>
          <button type="button" className="image-lightbox__nav image-lightbox__nav--next" onClick={(event) => { event.stopPropagation(); goToImage(1); }} aria-label="Imagen siguiente">›</button>
        </>
      )}
    </div>
  );
}

function OrderWhatsAppActions({ message }) {
  const [copyStatus, setCopyStatus] = useState('');

  async function copyOrder() {
    try {
      await navigator.clipboard.writeText(message);
      setCopyStatus('copied');
    } catch {
      setCopyStatus('manual');
    }
  }

  return (
    <div className="order-whatsapp-actions">
      <a className="button-link full" {...orderWhatsAppLink(message, navigator)} rel="noopener noreferrer">Abrir WhatsApp</a>
      <button type="button" className="button--link" onClick={copyOrder}>Copiar pedido</button>
      {copyStatus === 'copied' && <p role="status" className="small-note">Pedido copiado. Pégalo en el chat de El Punto.</p>}
      {copyStatus === 'manual' && (
        <label>
          Selecciona y copia este mensaje
          <textarea readOnly rows={5} value={message} onFocus={(event) => event.currentTarget.select()} />
        </label>
      )}
    </div>
  );
}

function OrderSection({ cart, cartTotal, removeFromCart, clearCart, business, profile, setProfile }) {
  const [orderType, setOrderType] = useState('recoger');
  const [payment, setPayment] = useState('efectivo');
  const [address, setAddress] = useState('');
  const [geoLink, setGeoLink] = useState('');
  const [notes, setNotes] = useState('');
  const [isLocating, setIsLocating] = useState(false);
  const [checkoutLoading, setCheckoutLoading] = useState(false);
  const [checkoutError, setCheckoutError] = useState('');
  const [sendingOrder, setSendingOrder] = useState(false);
  const [orderNotice, setOrderNotice] = useState('');
  const [whatsappDraft, setWhatsappDraft] = useState(null);
  const submission = useRef({ signature: '', id: '' });
  const selectedPaymentLabel = paymentLabel(payment);
  const itemsMissingPrice = useMemo(() => cartItemsMissingPrice(cart), [cart]);
  const hasPriceConfirmation = itemsMissingPrice.length > 0;
  const isCartTotalNumeric = Number.isFinite(Number(cartTotal)) && Number(cartTotal) >= 0;
  const checkoutDisabledReason = !cart.length
    ? 'empty_cart'
    : hasPriceConfirmation
      ? 'missing_prices'
      : !isCartTotalNumeric
        ? 'invalid_total'
        : '';
  const isOnlinePaymentReady = payment === 'pago_en_linea' && !checkoutDisabledReason;
  const cryptoWallets = cryptoWalletsFromBusiness(business);
  const orderPayload = {
    cart,
    customerName: profile.name,
    customerPhone: profile.phone,
    orderType,
    paymentMethod: payment,
    deliveryAddress: orderType === 'domicilio' ? [address, geoLink].filter(Boolean).join(' | ') : '',
    notes
  };
  const orderSignature = JSON.stringify(orderPayload);
  const preparedOrder = whatsappDraft?.signature === orderSignature ? whatsappDraft : null;

  useEffect(() => {
    if (payment === 'pago_en_linea' && checkoutDisabledReason) {
      console.warn('Stripe checkout disabled reason:', checkoutDisabledReason);
    }
  }, [payment, checkoutDisabledReason]);

  function getLocation() {
    if (!navigator.geolocation) {
      alert('Tu navegador no permite ubicación automática. Puedes escribir tu dirección manualmente.');
      return;
    }
    setIsLocating(true);
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const { latitude, longitude } = position.coords;
        setGeoLink(`https://maps.google.com/?q=${latitude},${longitude}`);
        setIsLocating(false);
      },
      () => {
        alert('No se pudo tomar la ubicación. Escríbela manualmente.');
        setIsLocating(false);
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  }

  function buildMessage(forStripeOrderNumber = '', confirmedItems = null, confirmedTotal = null) {
    const orderNumber = forStripeOrderNumber || createOrderNumber();
    const messageCart = confirmedItems ? confirmedItems.map((item) => ({ ...item, name: item.product_name, selectedOptions: item.selected_options, removedIngredients: item.removed_ingredients })) : cart;
    const items = messageCart.map((item, index) => {
      const opts = selectedOptionsText(item.selectedOptions, ', ');
      const removed = item.removedIngredients?.length ? ` | Sin: ${item.removedIngredients.join(', ')}` : '';
      const linePrice = item.line_total ?? calculateLine(item) * item.quantity;
      const priceText = !confirmedItems && !hasNumericPrice(item) ? ' | Precio por confirmar' : linePrice ? ` | Subtotal: ${formatMoney(linePrice)}` : '';
      return `${index + 1}. ${item.quantity} x ${item.name}${opts ? ` (${opts})` : ''}${removed}${priceText}`;
    }).join('\n');

    const locationText = orderType === 'domicilio'
      ? `\nDirección: ${address || 'pendiente de confirmar'}${geoLink ? `\nUbicación Maps: ${geoLink}` : ''}`
      : '';

    const messageTotal = confirmedTotal ?? cartTotal;
    const totalText = hasPriceConfirmation && confirmedTotal === null ? 'Por confirmar' : Number.isFinite(Number(messageTotal)) ? formatMoney(messageTotal) : 'Por confirmar';
    const paymentNote = payment === 'pago_en_linea'
      ? '\nEstado: pendiente de pago'
      : payment === 'criptomonedas'
        ? '\nPago con criptomonedas seleccionado. Solicito datos de pago.'
        : '';

    return `Hola, quiero hacer un pedido en El Punto.\n\nOrden: ${orderNumber}\nNombre: ${profile.name || 'Cliente'}\nTeléfono: ${profile.phone || 'No capturado'}\nMétodo de pago: ${selectedPaymentLabel}${paymentNote}\n${orderType === 'domicilio' ? 'Tipo: A domicilio' : 'Tipo: Para recoger'}${locationText}\n\nPedido:\n${items}\n\nTotal estimado: ${totalText}\nNotas: ${notes || 'Sin notas'}\n\nPor favor confírmenme disponibilidad y tiempo estimado.`;
  }

  async function startStripeCheckout() {
    if (!isOnlinePaymentReady || checkoutLoading) return;
    if (orderType === 'domicilio' && !address && !geoLink) {
      setCheckoutError('Para domicilio agrega dirección o ubicación antes de pagar.');
      return;
    }
    setCheckoutLoading(true);
    setCheckoutError('');
    try {
      const whatsappMessage = buildMessage();
      const response = await fetch('/.netlify/functions/create-checkout-session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          cart,
          customerName: profile.name,
          customerPhone: profile.phone,
          orderType,
          deliveryAddress: orderType === 'domicilio' ? [address, geoLink].filter(Boolean).join(' | ') : '',
          notes,
          paymentMethod: payment,
          whatsappMessage
        })
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || 'No se pudo iniciar el pago con tarjeta.');
      writeStorage(STORAGE.lastStripeOrder, { orderId: result.orderId, orderNumber: result.orderNumber, customerName: profile.name, customerPhone: profile.phone });
      window.location.href = result.checkoutUrl;
    } catch (error) {
      setCheckoutError(error.message || 'No se pudo iniciar el pago con tarjeta.');
      setCheckoutLoading(false);
    }
  }

  async function prepareWhatsAppOrder() {
    if (!cart.length || sendingOrder || preparedOrder || payment === 'pago_en_linea') return;
    if (orderType === 'domicilio' && !address.trim() && !geoLink) {
      setOrderNotice('Para domicilio agrega dirección o ubicación antes de preparar el pedido.');
      return;
    }
    setOrderNotice('');
    if (hasPriceConfirmation) {
      setWhatsappDraft({
        signature: orderSignature,
        message: buildMessage(),
        notice: 'Este pedido tiene precios por confirmar. Abre WhatsApp y envía el mensaje para pedir una cotización.'
      });
      bumpMetric('orderRequests');
      return;
    }

    if (submission.current.signature !== orderSignature) {
      submission.current = { signature: orderSignature, id: createStableUuid() };
    }
    setSendingOrder(true);
    const orderError = 'No se pudo registrar el pedido. Intenta nuevamente.';
    try {
      const response = await fetch('/.netlify/functions/submit-portal-order', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...orderPayload, requestId: submission.current.id })
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || !result?.orderNumber || !Array.isArray(result.items) || !result.items.length) {
        throw new Error(result?.error || orderError);
      }
      setWhatsappDraft({
        signature: orderSignature,
        message: buildMessage(result.orderNumber, result.items, result.total),
        notice: `Pedido ${result.orderNumber} registrado. Abre WhatsApp y toca Enviar para contactar a El Punto.`
      });
      bumpMetric('orderRequests');
    } catch (error) {
      setOrderNotice(error.message || orderError);
    } finally {
      setSendingOrder(false);
    }
  }

  return (
    <section id="pedido" className="section order-layout scroll-target">
      <div className="panel">
        <div className="section__heading compact">
          <p className="eyebrow">Pedido</p>
          <h2>Confirma y manda por WhatsApp</h2>
        </div>

        {cart.length === 0 ? (
          <p className="empty">Tu pedido está vacío. Agrega productos desde el menú.</p>
        ) : (
          <div className="cart-list">
            {cart.map((item) => (
              <div key={item.cartId} className="cart-item">
                <div>
                  <strong>{item.quantity} x {item.name}</strong>
                  <p>{selectedOptionsText(item.selectedOptions)}</p>
                  {item.removedIngredients?.length > 0 && <p>Sin: {item.removedIngredients.join(', ')}</p>}
                </div>
                <div className="cart-item__side">
                  <span>{formatMoney(calculateLine(item) * item.quantity)}</span>
                  <button className="button--link" onClick={() => removeFromCart(item.cartId)}>Quitar</button>
                </div>
              </div>
            ))}
            <div className="total">
              <span>Total estimado</span>
              <strong>{cartTotal ? formatMoney(cartTotal) : 'Por confirmar'}</strong>
            </div>
            <button className="button--ghost full" onClick={clearCart}>Vaciar pedido</button>
          </div>
        )}
      </div>

      <div className="panel">
        <div className="form-grid">
          <label>
            Nombre
            <input value={profile.name} onChange={(event) => setProfile({ ...profile, name: event.target.value })} placeholder="Tu nombre" />
          </label>
          <label>
            Teléfono
            <input value={profile.phone} onChange={(event) => setProfile({ ...profile, phone: event.target.value })} placeholder="614..." />
          </label>
          <label>
            Tipo de pedido
            <select value={orderType} onChange={(event) => setOrderType(event.target.value)}>
              <option value="recoger">Para recoger</option>
              <option value="domicilio">A domicilio</option>
            </select>
          </label>
          <label>
            Método de pago
            <select value={payment} onChange={(event) => setPayment(event.target.value)}>
              {PAYMENT_METHODS.map((method) => (
                <option key={method.value} value={method.value}>{method.label}</option>
              ))}
            </select>
          </label>
        </div>

        {payment === 'pago_en_linea' && (
          <div className="payment-info-card">
            <p>Paga de forma segura con tarjeta antes de enviar tu pedido.</p>
            {hasPriceConfirmation && (
              <div className="small-note warning-note">
                <p>Este pedido tiene productos con precio por confirmar.</p>
                {itemsMissingPrice.map((item) => (
                  <p key={item.cartId || item.id || item.name}>Falta precio: {item.name || 'Producto sin nombre'}</p>
                ))}
              </div>
            )}
            {!hasPriceConfirmation && checkoutDisabledReason === 'invalid_total' && (
              <p className="small-note warning-note">El total del pedido no es válido para pagar en línea.</p>
            )}
            {checkoutError && <p className="error-note">{checkoutError}</p>}
            <button className="button--ghost" disabled={!isOnlinePaymentReady || checkoutLoading} onClick={startStripeCheckout}>
              {checkoutLoading ? 'Creando pago...' : 'Pagar con tarjeta'}
            </button>
          </div>
        )}

        {payment === 'criptomonedas' && (
          <div className="payment-info-card">
            <p>Te enviaremos los datos de pago por WhatsApp para confirmar tu pedido.</p>
            {cryptoWallets.length > 0 && (
              <ul className="wallet-list">
                {cryptoWallets.map((wallet) => <li key={wallet}>{wallet}</li>)}
              </ul>
            )}
          </div>
        )}

        <p className="small-note">También puedes abrir nuestra ubicación para calcular distancia o recoger en local. <a href={MAP_OPEN_URL} target="_blank" rel="noreferrer">Ver ubicación</a>.</p>

        {orderType === 'domicilio' && (
          <div className="delivery-box">
            <label>
              Dirección / referencias
              <textarea value={address} onChange={(event) => setAddress(event.target.value)} placeholder="Calle, número, colonia, referencias..." />
            </label>
            <button className="button--ghost" onClick={getLocation}>{isLocating ? 'Tomando ubicación...' : 'Usar mi ubicación'}</button>
            {geoLink && <p className="success">Ubicación lista: <a href={geoLink} target="_blank" rel="noreferrer">abrir mapa</a></p>}
          </div>
        )}

        <label>
          Notas para cocina
          <textarea value={notes} onChange={(event) => setNotes(event.target.value)} placeholder="Ej. salsa aparte, poco hielo, sin cebolla..." />
        </label>

        {!preparedOrder && (
          <button type="button" className="full" disabled={!cart.length || sendingOrder || payment === 'pago_en_linea'} onClick={prepareWhatsAppOrder}>
            {sendingOrder ? 'Registrando pedido...' : 'Preparar pedido por WhatsApp'}
          </button>
        )}
        {(preparedOrder || orderNotice) && <p role="status" className="small-note">{preparedOrder?.notice || orderNotice}</p>}
        {preparedOrder && <OrderWhatsAppActions message={preparedOrder.message} />}
        <p className="small-note">Tu pedido llega al negocio para revisión. Queda confirmado cuando El Punto acepta el pedido.</p>
      </div>
    </section>
  );
}


function PaymentResultPage({ type }) {
  const params = new URLSearchParams(window.location.search);
  const storedOrder = readStorage(STORAGE.lastStripeOrder, {});
  const orderNumber = params.get('order_number') || storedOrder.orderNumber || '';
  const isSuccess = type === 'success';

  const message = `Pago en línea realizado. Favor de confirmar mi pedido.${orderNumber ? `\nNúmero de orden: ${orderNumber}` : ''}`;

  return (
    <main>
      <section className="section payment-result">
        <div className="panel narrow">
          <p className="eyebrow">{isSuccess ? 'Pago recibido' : 'Pago cancelado'}</p>
          <h1>{isSuccess ? 'Pago recibido. Tu pedido está en proceso de confirmación.' : 'Pago cancelado. Puedes intentar de nuevo o mandar tu pedido por WhatsApp.'}</h1>
          {orderNumber && <p className="success">Orden: {orderNumber}</p>}
          <div className="payment-result__actions">
            {isSuccess && <a className="button-link" {...orderWhatsAppLink(message, navigator)} rel="noopener noreferrer">Enviar detalles por WhatsApp</a>}
            <a className="button--ghost" href={isSuccess ? '/' : '/#pedido'}>{isSuccess ? 'Volver al menú' : 'Volver al pedido'}</a>
          </div>
        </div>
      </section>
    </main>
  );
}

function AccountSection({ profile, setProfile }) {
  return (
    <section id="club-el-punto" className="section account-grid scroll-target">
      <div className="panel">
        <div className="section__heading compact">
          <p className="eyebrow">Cliente</p>
          <h2>Club El Punto</h2>
          <p>Esta primera versión guarda los datos en el navegador para hacer pedidos más rápido.</p>
        </div>
        <div className="form-grid one">
          <label>
            Nombre
            <input value={profile.name} onChange={(event) => setProfile({ ...profile, name: event.target.value })} />
          </label>
          <label>
            Teléfono
            <input value={profile.phone} onChange={(event) => setProfile({ ...profile, phone: event.target.value })} />
          </label>
          <label className="checkbox-line">
            <input type="checkbox" checked={profile.isMember} onChange={(event) => setProfile({ ...profile, isMember: event.target.checked })} />
            Quiero recibir beneficios de cliente frecuente
          </label>
        </div>
      </div>
      <div className="benefits-card">
        <p className="eyebrow">Club El Punto</p>
        <h2>Club El Punto</h2>
        <ul>
          <li>Promos para clientes frecuentes.</li>
          <li>Pedidos más rápidos con tus datos guardados.</li>
          <li>Espacio listo para cupones, puntos o recompensas.</li>
        </ul>
        <p className="small-note">Pendiente para backend: guardar cuentas reales, historial de pedidos y beneficios por cliente.</p>
      </div>
    </section>
  );
}

function PortalInbox({ onConfirmed }) {
  return <PortalOrdersInbox request={adminRequest} printReceipt={printReceipt} formatMoney={formatMoney} paymentLabel={paymentLabel} optionsText={selectedOptionsText} onConfirmed={onConfirmed} />;
}

function ManualOrderCapture({ menu, onBack, onSaved, adminSession }) {
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [discountPercent, setDiscountPercent] = useState('');
  const [maxDiscountPercent, setMaxDiscountPercent] = useState(20);
  const [policyLoaded, setPolicyLoaded] = useState(false);
  const [cart, setCart] = useState([]);
  const [selected, setSelected] = useState({});
  const [removed, setRemoved] = useState({});
  const [legacy, setLegacy] = useState({});
  const [form, setForm] = useState({ customerName: '', customerPhone: '', orderType: 'mostrador', paymentMethod: 'efectivo', status: 'pagado', notes: '' });
  const [status, setStatus] = useState('');
  const [lastOrder, setLastOrder] = useState(null);
  const [isSaving, setIsSaving] = useState(false);
  const savingRef = useRef(false);
  const categories = menu.filter((category) => categoryFilter === 'all' || category.id === categoryFilter).map((category) => ({ ...category, items: category.items.filter((item) => item.available !== false && item.name.toLowerCase().includes(search.trim().toLowerCase())) })).filter((category) => category.items.length);
  const subtotal = roundMoney(cart.reduce((sum, item) => sum + item.unitPrice * item.quantity, 0));
  const discount = roundMoney(subtotal * (Number(discountPercent) || 0) / 100);
  const discountInvalid = discountPercent !== '' && (!Number.isInteger(Number(discountPercent)) || Number(discountPercent) < 1 || Number(discountPercent) > maxDiscountPercent);
  const total = Math.max(0, roundMoney(subtotal - discount));
  useEffect(() => { let active = true; adminRequest('admin-discount-settings', { method: 'GET' }).then((result) => { if (active) { setMaxDiscountPercent(result.maxDiscountPercent); setPolicyLoaded(true); } }).catch((error) => { if (active) setStatus(error.message); }); return () => { active = false; }; }, []);
  function toggleOption(product, group, option) {
    const key = `${product.id}:${group.id || group.name}`;
    setSelected((previous) => {
      const current = previous[key] || [], has = current.some((item) => item.id === option.id);
      const next = has ? current.filter((item) => item.id !== option.id) : group.selectionType === 'multiple' ? current.length < Math.max(1, group.maxSelect || 1) ? [...current, option] : current : [option];
      return { ...previous, [key]: next };
    });
  }
  function add(product) {
    if (getEffectivePrice(product) === null || !Number.isFinite(getEffectivePrice(product)) || getEffectivePrice(product) < 0) return setStatus('Este producto necesita un precio antes de capturarse.');
    const groups = activeOptionGroups(product);
    const incomplete = groups.find((group) => {
      const count = (selected[`${product.id}:${group.id || group.name}`] || []).length;
      return (group.required || count > 0) && count < Math.max(group.required ? 1 : 0, group.minSelect || 0);
    });
    if (incomplete) return setStatus(requiredOptionError(incomplete));
    const options = groups.flatMap((group) => (selected[`${product.id}:${group.id || group.name}`] || []).map((option) => ({ groupId: group.id, groupName: group.name, optionId: option.id, name: option.name, priceDelta: option.priceDelta || 0, templateId: group.templateId || option.templateId || null })));
    const legacyOptions = Object.fromEntries(productOptions(product).map((option) => [option.name, legacy[`${product.id}:${option.name}`] ?? option.values?.[0] ?? '']));
    const chosen = groups.length ? options : legacyOptions;
    const unitPrice = Math.round(((getEffectivePrice(product) || 0) + selectedOptionExtra(chosen)) * 100) / 100;
    const without = removed[product.id] || [];
    setCart((current) => [...current, { key: createStableUuid(), productId: product.supabaseProductId || product.id, promotionId: product.promotionId, catalogItem: true, productName: product.name, quantity: 1, unitPrice, selectedOptions: chosen, removedIngredients: without, itemNotes: '' }]);
    setSelected((current) => Object.fromEntries(Object.entries(current).filter(([key]) => !key.startsWith(`${product.id}:`))));
    setRemoved((current) => ({ ...current, [product.id]: [] }));
    setLastOrder(null); setStatus('');
  }
  async function save() {
    if (!cart.length) return setStatus('No se puede guardar un pedido vacío.');
    if (discountInvalid || discountPercent !== '' && !policyLoaded) return setStatus(`Revisa el descuento. Máximo permitido: ${maxDiscountPercent}%.`);
    if (!adminSession?.access_token) return setStatus('Tu sesión no es válida. Inicia sesión nuevamente.');
    if (savingRef.current) return;
    savingRef.current = true;
    try {
      setIsSaving(true); setStatus('Guardando pedido...');
      const result = await adminRequest('admin-manual-orders', { body: { ...form, discountPercent: Number(discountPercent || 0), items: cart } });
      setLastOrder(result.order); setCart([]); setDiscountPercent(''); setStatus('Pedido guardado. Ya puedes imprimir el ticket.'); await onSaved?.();
    } catch (error) { setStatus(error.message); }
    finally { savingRef.current = false; setIsSaving(false); }
  }
  const patchLine = (key, patch) => setCart((current) => current.map((line) => line.key === key ? { ...line, ...patch } : line));
  return <section className="section admin-order-screen">
    <div className="admin-header"><div><p className="eyebrow">Mostrador</p><h2>Capturar pedido</h2></div><div className="admin-actions"><button type="button" className="button--ghost" onClick={onBack}>Ver pedidos del portal</button><button type="button" className="button--ghost" disabled={isSaving} onClick={() => { setCart([]); setSelected({}); setRemoved({}); setDiscountPercent(''); setLastOrder(null); setStatus(''); }}>Nuevo pedido</button></div></div>
    <div className="admin-order-layout">
      <div className="admin-menu-picker"><div className="capture-product-toolbar"><label>Buscar producto<input type="search" aria-label="Buscar producto" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Buscar producto por nombre…" /></label><div className="capture-category-filters" aria-label="Categorías de productos">{[{ id: 'all', name: 'Todo' }, ...menu].map((category) => <button type="button" className="button--ghost" aria-pressed={categoryFilter === category.id} key={category.id} onClick={() => setCategoryFilter(category.id)}>{category.name}</button>)}</div><a className="capture-cart-link" href="#pedido-actual">Ver pedido · {cart.reduce((sum, item) => sum + item.quantity, 0)} productos · {formatMoney(total)}</a></div>
        {!categories.length && <p className="empty-state">No hay productos con esa búsqueda.</p>}
        {categories.map((category) => <div key={category.id}><h3>{category.name}</h3><div className="admin-product-pick-grid">{category.items.map((product) => <details className="admin-product-pick" key={product.id}>
          <summary><strong>{product.name}</strong><span className="capture-product-price">{hasValidDiscount(product) && <del>{formatMoney(product.price)}</del>}<b>{formatMoney(getEffectivePrice(product))}</b></span><small>Elegir opciones y agregar</small></summary><p>{product.description}</p>
          {activeOptionGroups(product).map((group) => <fieldset key={group.id || group.name}><legend>{group.name}{group.required ? ' *' : ''}</legend><small>{optionGroupInstruction(group)}</small><div className="option-chips">{group.options.map((option) => <button type="button" aria-pressed={(selected[`${product.id}:${group.id || group.name}`] || []).some((item) => item.id === option.id)} className={(selected[`${product.id}:${group.id || group.name}`] || []).some((item) => item.id === option.id) ? 'option-chip option-chip--selected' : 'option-chip'} onClick={() => toggleOption(product, group, option)} key={option.id}>{option.name}{option.priceDelta ? ` +${formatMoney(option.priceDelta)}` : ''}</button>)}</div></fieldset>)}
          {!activeOptionGroups(product).length && productOptions(product).map((option) => <label key={option.name}>{option.name}<select value={legacy[`${product.id}:${option.name}`] ?? option.values?.[0] ?? ''} onChange={(event) => setLegacy((current) => ({ ...current, [`${product.id}:${option.name}`]: event.target.value }))}>{(option.values || []).map((value) => <option key={value}>{value}</option>)}</select></label>)}
          {removableIngredientNames(product.ingredients).length > 0 && <fieldset><legend>Quitar ingredientes</legend><div className="option-chips">{removableIngredientNames(product.ingredients).map((name) => { const checked = (removed[product.id] || []).includes(name); return <button type="button" key={name} aria-pressed={checked} className={checked ? 'option-chip option-chip--selected' : 'option-chip'} onClick={() => setRemoved((current) => ({ ...current, [product.id]: checked ? (current[product.id] || []).filter((value) => value !== name) : [...(current[product.id] || []), name] }))}>Sin {name}</button>; })}</div></fieldset>}
          <button type="button" onClick={() => add(product)}>Agregar</button>
        </details>)}</div></div>)}
      </div>
      <aside id="pedido-actual" className="admin-order-cart panel"><h3>Pedido actual</h3>{!cart.length && <p className="small-note">Agrega productos para comenzar.</p>}
        {cart.map((item) => <div className="admin-cart-line" key={item.key}><strong>{item.productName}</strong><small>{selectedOptionsText(item.selectedOptions)}</small>{item.removedIngredients?.length > 0 && <small>Sin: {item.removedIngredients.join(', ')}</small>}<div><button type="button" aria-label={`Reducir ${item.productName}`} className="button--ghost" onClick={() => patchLine(item.key, { quantity: Math.max(1, item.quantity - 1) })}>−</button><b>{item.quantity}</b><button type="button" aria-label={`Aumentar ${item.productName}`} className="button--ghost" onClick={() => patchLine(item.key, { quantity: item.quantity + 1 })}>+</button><button type="button" className="button--ghost" onClick={() => setCart((current) => current.filter((row) => row.key !== item.key))}>Quitar</button></div><input aria-label={`Notas de ${item.productName}`} placeholder="Notas: sin cebolla…" value={item.itemNotes} onChange={(event) => patchLine(item.key, { itemNotes: event.target.value })} /><span>{formatMoney(item.unitPrice * item.quantity)}</span></div>)}
        <div className="capture-discount"><label>Descuento (%)<input type="number" min="1" max={maxDiscountPercent} step="1" value={discountPercent} disabled={!policyLoaded || maxDiscountPercent === 0 || isSaving} aria-invalid={discountInvalid} onChange={(event) => setDiscountPercent(event.target.value)} placeholder="Sin descuento" /></label><span className="small-note">{policyLoaded ? `Máximo permitido: ${maxDiscountPercent}%.` : 'Consultando límite…'} Borra el campo para quitar el descuento.</span>{discountInvalid && <p className="warning-note" role="alert">Usa un porcentaje entero de 1 a {maxDiscountPercent}%.</p>}</div><div className="capture-totals"><span>Subtotal <b>{formatMoney(subtotal)}</b></span>{discount > 0 && <span>Descuento ({discountPercent}%) <b>−{formatMoney(discount)}</b></span>}<strong>Total <b>{formatMoney(total)}</b></strong></div><div className="form-grid one">
          <input placeholder="Nombre del cliente (opcional)" value={form.customerName} onChange={(event) => setForm({ ...form, customerName: event.target.value })} />
          <input type="tel" placeholder="Teléfono (opcional)" value={form.customerPhone} onChange={(event) => setForm({ ...form, customerPhone: event.target.value })} />
          <label>Entrega<select value={form.orderType} onChange={(event) => setForm({ ...form, orderType: event.target.value })}>{['mostrador','domicilio','recoger'].map((value) => <option key={value}>{value}</option>)}</select></label>
          <label>Pago<select value={form.paymentMethod} onChange={(event) => setForm({ ...form, paymentMethod: event.target.value, status: event.target.value === 'plataformas' ? 'pendiente' : form.status })}>{ADMIN_PAYMENT_METHODS.map((method) => <option value={method.value} key={method.value}>{method.label}</option>)}</select></label>
          <label>Estado<select value={form.status} disabled={form.paymentMethod === 'plataformas'} onChange={(event) => setForm({ ...form, status: event.target.value })}>{['pendiente','pagado','cancelado'].map((value) => <option key={value}>{value}</option>)}</select></label>
          <textarea placeholder="Notas del pedido" value={form.notes} onChange={(event) => setForm({ ...form, notes: event.target.value })} />
          <button type="button" disabled={isSaving || !cart.length || discountInvalid} onClick={save}>{isSaving ? 'Guardando...' : 'Guardar pedido'}</button>
          {status && <p role="status">{status}</p>}
          <button type="button" className="button--ghost" disabled={!lastOrder || isSaving} onClick={() => printReceipt(lastOrder)}>Imprimir ticket</button>
          <button type="button" className="button--ghost" disabled={!lastOrder || isSaving} onClick={() => downloadReceiptPdf(lastOrder)}>Descargar PDF</button>
        </div>
      </aside>
    </div>
  </section>;
}

function AdminCuts({ onBack }) {
  const today = dateInputFromParts(...chihuahuaDateParts());
  const [date, setDate] = useState(today); const [toDate, setToDate] = useState(today); const [loading, setLoading] = useState(false); const requestId = useRef(0); const [data, setData] = useState(null); const [status, setStatus] = useState(''); const [expandedOrderId, setExpandedOrderId] = useState(null);
  const formattedDate = new Date(`${date}T12:00:00-06:00`).toLocaleDateString('es-MX', { timeZone: 'America/Chihuahua' });
  const title = date !== toDate ? 'Corte por fechas' : date === today ? 'Corte del día' : `Corte del día: ${formattedDate}`;
  const currentData = !!data && !loading && data.startDate === date && data.endDate === toDate;
  async function load(selectedDate = date, selectedEnd = toDate) {
    const current = ++requestId.current;
    setLoading(true);
    try {
      setStatus('Actualizando corte...');
      const result = await adminRequest('admin-sales-history', { method: 'GET', body: { ...salesDateRange(selectedDate, selectedEnd), groupBy: 'day' } });
      if (current !== requestId.current) return;
      setData({ ...result, startDate: selectedDate, endDate: selectedEnd });
      setStatus(result.orders.length ? 'Corte actualizado.' : 'No hay ventas en este periodo');
    } catch (error) { if (current === requestId.current) { setData(null); setStatus(error.message); } }
    finally { if (current === requestId.current) setLoading(false); }
  }
  useEffect(() => { load(today, today); return () => { ++requestId.current; }; }, []);
  async function cancelOrder(id) { if (!confirm('¿Cancelar este pedido sin eliminarlo?')) return; try { await adminRequest('admin-manual-orders', { method: 'PATCH', body: { id, status: 'cancelado' } }); load(); } catch (error) { setStatus(error.message); } }
  function exportCutCsv() {
    if (!currentData) return;
    const lines = [['Corte', data.startDate, data.endDate], [], ['Resumen'], ...Object.entries(data.summary).map(([key, value]) => [key, value]), [], ['Pedidos capturados'], ['Hora','Folio','Cliente','Total','Pago','Tipo','Estado','Capturado por'], ...data.orders.map((o) => [new Date(o.created_at).toLocaleTimeString('es-MX'), o.order_number, o.customer_name || '', o.total, o.payment_method, o.order_type, o.status, capturedByName(o)]), [], ['Productos vendidos'], ['Producto','Cantidad','Total vendido','Ticket promedio','Cortesías'], ...data.products.map((p) => [p.product, p.quantity, salesTotalValue(p), p.averageTicket, p.courtesies]), [], ['Ventas por capturista'], ['Capturista','Total vendido','Pedidos','Ticket','Efectivo','Tarjeta','Transferencia','Cortesías','Cancelados'], ...data.capturers.map((c) => [c.capturedBy, salesTotalValue(c), c.paidOrders, c.averageTicket, c.efectivo, c.tarjeta, c.transferencia, c.cortesia, c.canceledOrders])];
    const blob = new Blob([lines.map((row) => row.map(csvEscape).join(',')).join('\n')], { type: 'text/csv;charset=utf-8' }); const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = `corte-${data.startDate}-${data.endDate}.csv`; a.click(); URL.revokeObjectURL(url);
  }
  const summary = data?.summary || {};
  return <section className="section sales-history daily-cut"><div className="admin-header"><div><p className="eyebrow">Admin</p><h2>{title}</h2></div><div className="admin-actions"><button className="button--ghost" onClick={onBack}>Volver</button><button type="button" disabled={!currentData} onClick={() => printSalesCut(data, date, toDate)}>Imprimir corte</button><button type="button" disabled={!currentData} onClick={exportCutCsv}>Exportar corte CSV</button></div></div>
    <div className="panel history-filters"><div className="admin-actions"><label>Desde <input type="date" value={date} onChange={(event) => { if (toDate === date) setToDate(event.target.value); setDate(event.target.value); }} /></label><label>Hasta <input type="date" min={date} value={toDate} onChange={(event) => setToDate(event.target.value)} /></label><button type="button" disabled={loading} onClick={() => load()}>{loading ? 'Consultando...' : 'Actualizar corte'}</button></div><p className="small-note">{status}. Zona horaria: Chihuahua/México.</p></div>
    {data && <><PendingPlatformsCard summary={summary} onShowDetail={() => setExpandedOrderId((data.orders || []).find((o) => o.payment_method === 'plataformas' && o.status === 'pendiente')?.id || null)} /><div className="metric-grid history-summary">{[['Ventas totales','salesTotal'],['Pagos cobrados','paymentsCollected'],['Pagos pendientes de plataformas','platformPendingTotal'],['Efectivo recibido','efectivo'],['Tarjeta','tarjeta'],['Transferencia','transferencia'],['Plataformas pagadas','platformPaid'],['Plataformas pendientes','platformPending'],['Cortesías','cortesia'],['Pedidos pagados','paidOrders'],['Pedidos pendientes','pendingOrders'],['Pedidos cancelados','canceledOrders'],['Número total de pedidos','totalOrders'],['Ticket promedio','averageTicket']].map(([label,key]) => <Metric key={key} label={label} value={String(key).includes('Orders') || key === 'totalOrders' ? summary[key] : formatMoney(summary[key])} />)}</div>{data.orders.length === 0 ? <div className="panel">No hay ventas en este periodo</div> : <>
      <div className="panel"><h3>Por método de pago</h3><div className="cut-grid">{ADMIN_PAYMENT_METHODS.map((method) => <p key={method.value}>{method.label}: <strong>{formatMoney(method.value === 'cortesia' ? summary.cortesia : summary[method.value])}</strong></p>)}</div></div>
      <HistoryTable title="Productos vendidos / más vendidos" headers={['Producto','Cantidad vendida','Total vendido','Ticket promedio','Cortesías']} rows={data.products.map((p) => [p.product,p.quantity,formatMoney(salesTotalValue(p)),formatMoney(p.averageTicket),p.courtesies])} />
      <HistoryTable title="Ventas por capturista" headers={['Capturista','Total vendido','Pedidos','Ticket promedio','Efectivo','Tarjeta','Transferencia','Cortesías','Cancelados']} rows={data.capturers.map((c) => [c.capturedBy,formatMoney(salesTotalValue(c)),c.paidOrders,formatMoney(c.averageTicket),formatMoney(c.efectivo),formatMoney(c.tarjeta),formatMoney(c.transferencia),formatMoney(c.cortesia),c.canceledOrders])} />
      <AdminOrdersTable title="Pedidos del periodo" orders={data.orders} columns={[{ label: 'Hora', render: (o) => new Date(o.created_at).toLocaleTimeString('es-MX') }, { label: 'Folio', render: (o) => o.order_number }, { label: 'Cliente', render: (o) => o.customer_name || '—' }, { label: 'Total', render: (o) => formatMoney(o.total) }, { label: 'Método de pago', render: (o) => paymentLabel(o.payment_method) }, { label: 'Tipo', render: (o) => o.order_type }, { label: 'Estado', render: (o) => <StatusBadge status={o.status} /> }, { label: 'Capturado por', render: (o) => capturedByName(o) }]} expandedId={expandedOrderId} setExpandedId={setExpandedOrderId} onSaved={() => load()} onCancel={cancelOrder} />
    </>}</>}</section>;
}


function StatusBadge({ status }) {
  return <span className={`status-badge status-badge--${status === 'pagado' ? 'paid' : status === 'pendiente' ? 'pending' : 'muted'}`}>{status}</span>;
}

function PendingPlatformsCard({ summary = {}, onShowDetail }) {
  return <div className="panel pending-platform-card"><p className="eyebrow">Pagos pendientes de plataformas</p><h3>{formatMoney(summary.platformPendingTotal || summary.platformPending || 0)}</h3><p>{summary.platformPendingOrders || 0} pedido(s) pendiente(s)</p>{onShowDetail && <button type="button" className="button--ghost" onClick={onShowDetail}>Ver detalle</button>}</div>;
}

function receiptLineTotal(item) { return Number(item.total_price ?? item.line_total ?? (Number(item.quantity || 0) * Number(item.unit_price || 0))) || 0; }
function orderEdited(order) { return (order?.order_edit_history || []).length > 0; }
function platformText(order) { return order?.platform || order?.platform_name || (order?.payment_method === 'plataformas' ? (order?.notes || '').match(/(uber|didi|rappi|platform|plataforma)[^\n,.]*/i)?.[0] : ''); }
function latestEditReason(order) { const history = order?.order_edit_history || []; const last = history[0]; return last?.reason || last?.created_at || ''; }
function capturedByName(order) { return order?.captured_by_name || order?.captured_by || 'Sin identificar'; }

function ReceiptTicket({ order, className = '' }) {
  const items = order?.admin_order_items || [];
  const subtotal = Number(order?.subtotal ?? items.reduce((sum, item) => sum + receiptLineTotal(item), 0));
  const discount = Number(order?.discount_total || 0);
  const total = Number(order?.total ?? Math.max(0, subtotal - discount));
  return <div className={`receipt-ticket ${className}`.trim()}>
    <header className="receipt-ticket__header"><strong>El Punto – Food To Go</strong><span>Calle Ojinaga 410, Col. Centro, Chihuahua</span><span>Tel. {BUSINESS_PHONE_DISPLAY}</span><span>Pedido {order.order_number}</span><span>{order.created_at ? new Date(order.created_at).toLocaleString('es-MX') : ''}</span></header>
    <div className="receipt-ticket__meta">{[order.customer_name && `Cliente: ${order.customer_name}`, order.order_type && `Tipo: ${order.order_type}`, order.payment_method && `Pago: ${paymentLabel(order.payment_method)}`, order.status && `Estado: ${order.status}`, `Capturado por: ${capturedByName(order)}`].filter(Boolean).map((line) => <span key={line}>{line}</span>)}</div>
    <div className="receipt-ticket__items">{items.map((item) => <div className="receipt-ticket__item" key={item.id || `${item.product_name}-${item.quantity}`}><div><strong>{item.quantity}× {item.product_name}</strong>{selectedOptionsText(item.selected_options) !== 'Sin opciones' && <small>{selectedOptionsText(item.selected_options)}</small>}{item.item_notes && <small>Nota: {item.item_notes}</small>}</div><span>{formatMoney(receiptLineTotal(item))}</span><small>{formatMoney(item.unit_price)} c/u</small></div>)}</div>
    <div className="receipt-ticket__totals"><span>Subtotal <b>{formatMoney(subtotal)}</b></span>{discount > 0 && <span>Descuento <b>-{formatMoney(discount)}</b></span>}<strong>Total <b>{formatMoney(total)}</b></strong></div>
    {order.notes && <p className="receipt-ticket__notes">Notas: {order.notes}</p>}
    <footer>Gracias por tu compra.</footer>
  </div>;
}


const RECEIPT_WIDTH_MM = 80;
const MM_TO_PT = 72 / 25.4;

// A real top-level document lets Android print services capture the same page
// shown in preview, even when they read it after window.print() returns.
function openPrintDocument(content, title) {
  const key = `elpunto_receipt_${crypto.randomUUID()}`;
  const container = document.createElement('div');
  const root = createRoot(container);
  try {
    flushSync(() => root.render(content));
    sessionStorage.setItem(key, JSON.stringify({ title, markup: container.innerHTML }));
    const printWindow = window.open(`/receipt-print.html#${key}`, '_blank');
    if (!printWindow) window.alert('Permite abrir ventanas emergentes para imprimir.');
  } catch {
    window.alert('No se pudo preparar la impresión. Revisa que el navegador permita el almacenamiento de sesión.');
  } finally { root.unmount(); sessionStorage.removeItem(key); }
}

function printReceipt(order) {
  if (order) openPrintDocument(<ReceiptTicket order={order} />, `Ticket ${order.order_number || ''}`);
}

function SalesCutTicket({ data, startDate, endDate }) {
  const summary = data.summary || {};
  const orders = [...(data.orders || [])].sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id));
  return <div className="receipt-ticket cut-ticket">
    <header className="receipt-ticket__header"><strong>El Punto – Food To Go</strong><span>CORTE DE VENTAS</span><span>{startDate === endDate ? startDate : `${startDate} al ${endDate}`}</span><span>Zona horaria: Chihuahua</span><span>{orders.length} pedido(s)</span></header>
    <div className="receipt-ticket__items">{orders.map((order) => <section className="cut-ticket__sale" key={order.id}>
      <strong>{order.order_number}</strong>
      <span>{new Date(order.created_at).toLocaleString('es-MX', { timeZone: 'America/Chihuahua', hour12: false })}</span>
      <span>{order.customer_name || 'Cliente'} · {order.order_type}</span>
      <span>{paymentLabel(order.payment_method)} · {order.status}</span>
      {(order.admin_order_items || []).map((item) => <div className="cut-ticket__line" key={item.id}><span>{item.quantity}× {item.product_name}</span><b>{formatMoney(receiptLineTotal(item))}</b></div>)}
      {Number(order.discount_total) > 0 && <span>Descuento: -{formatMoney(order.discount_total)}</span>}
      <div className="cut-ticket__line"><strong>Total del pedido</strong><b>{formatMoney(order.total)}</b></div>
      {order.status === 'cancelado' && <small>Cancelado: excluido de ventas y cobros.</small>}
    </section>)}</div>
    <div className="receipt-ticket__totals">
      {[['Ventas totales',summary.salesTotal],['Pagos cobrados',summary.paymentsCollected],['Efectivo',summary.efectivo],['Tarjeta',summary.tarjeta],['Transferencia',summary.transferencia],['Plataformas pagadas',summary.platformPaid],['Plataformas pendientes',summary.platformPendingTotal],['Cortesías',summary.cortesia]].map(([label,value]) => <span key={label}>{label}<b>{formatMoney(value || 0)}</b></span>)}
      <strong>Total cobrado<b>{formatMoney(summary.paymentsCollected || 0)}</b></strong>
      <span>Pagados<b>{summary.paidOrders || 0}</b></span><span>Pendientes<b>{summary.pendingOrders || 0}</b></span><span>Cancelados<b>{summary.canceledOrders || 0}</b></span>
    </div>
    <footer>Fin del corte</footer>
  </div>;
}

function printSalesCut(data, startDate, endDate) {
  if (data) openPrintDocument(<SalesCutTicket data={data} startDate={startDate} endDate={endDate} />, `Corte ${startDate} al ${endDate}`);
}

function wrapPdfText(text, maxChars = 38) {
  const words = String(text || '').split(/\s+/); const lines = []; let line = '';
  words.forEach((word) => { const next = line ? `${line} ${word}` : word; if (next.length > maxChars && line) { lines.push(line); line = word; } else line = next; });
  if (line) lines.push(line); return lines;
}

function receiptPdfLines(order) {
  const lines = [];
  lines.push({ text: 'El Punto – Food To Go', align: 'center', bold: true, size: 14 });
  lines.push({ text: 'Calle Ojinaga 410, Col. Centro, Chihuahua', align: 'center' });
  lines.push({ text: `Tel. ${BUSINESS_PHONE_DISPLAY}`, align: 'center' });
  lines.push({ text: `Pedido ${order.order_number}`, align: 'center' });
  if (order.created_at) lines.push({ text: new Date(order.created_at).toLocaleString('es-MX'), align: 'center' });
  lines.push({ sep: true });
  [order.customer_name && `Cliente: ${order.customer_name}`, order.customer_phone && `Teléfono: ${order.customer_phone}`, order.delivery_address && `Dirección: ${order.delivery_address}`, order.order_type && `Tipo: ${order.order_type}`, order.payment_method && `Pago: ${paymentLabel(order.payment_method)}`, order.status && `Estado: ${order.status}`, `Capturado por: ${capturedByName(order)}`].filter(Boolean).forEach((text) => lines.push({ text }));
  lines.push({ sep: true });
  (order.admin_order_items || []).forEach((item) => { lines.push({ text: `${item.quantity}× ${item.product_name}`, bold: true, amount: formatMoney(receiptLineTotal(item)) }); const opts = selectedOptionsText(item.selected_options); if (opts !== 'Sin opciones') lines.push({ text: opts, indent: 2 }); if (item.item_notes) lines.push({ text: `Nota: ${item.item_notes}`, indent: 2 }); lines.push({ text: `${formatMoney(item.unit_price)} c/u`, indent: 2 }); });
  lines.push({ sep: true });
  const subtotal = Number(order.subtotal ?? (order.admin_order_items || []).reduce((sum, item) => sum + receiptLineTotal(item), 0)); const discount = Number(order.discount_total || 0); const total = Number(order.total ?? Math.max(0, subtotal - discount));
  lines.push({ text: 'Subtotal', amount: formatMoney(subtotal) }); if (discount > 0) lines.push({ text: 'Descuento', amount: `-${formatMoney(discount)}` }); lines.push({ text: 'TOTAL', amount: formatMoney(total), bold: true, size: 15 });
  if (order.notes) { lines.push({ sep: true }); lines.push({ text: `Notas: ${order.notes}` }); }
  lines.push({ sep: true }); lines.push({ text: 'Gracias por tu compra.', align: 'center' });
  return lines;
}

function receiptPdfLayout(order) {
  const rows = [];
  const pushText = (text, options = {}) => {
    const maxChars = options.amount ? 27 : options.indent ? 36 : 39;
    wrapPdfText(text, maxChars).forEach((line, index) => rows.push({ ...options, text: line, amount: index === 0 ? options.amount : '' }));
  };
  const pushSeparator = () => rows.push({ sep: true });
  pushText('El Punto – Food To Go', { align: 'center', bold: true, size: 14, gap: 5.8 });
  pushText('Calle Ojinaga 410, Col. Centro, Chihuahua', { align: 'center', size: 10, gap: 4.5 });
  pushText(`Tel. ${BUSINESS_PHONE_DISPLAY}`, { align: 'center', size: 10, gap: 4.5 });
  pushText(`Pedido ${order.order_number || ''}`, { align: 'center', bold: true, size: 10.5, gap: 4.8 });
  if (order.created_at) pushText(new Date(order.created_at).toLocaleString('es-MX'), { align: 'center', size: 10, gap: 4.5 });
  pushSeparator();
  [order.customer_name && `Cliente: ${order.customer_name}`, order.customer_phone && `Teléfono: ${order.customer_phone}`, order.delivery_address && `Dirección: ${order.delivery_address}`, order.order_type && `Tipo: ${order.order_type}`, order.payment_method && `Pago: ${paymentLabel(order.payment_method)}`, order.status && `Estado: ${order.status}`, `Capturado por: ${capturedByName(order)}`].filter(Boolean).forEach((text) => pushText(text, { size: 10.5, gap: 4.7 }));
  pushSeparator();
  (order.admin_order_items || []).forEach((item) => {
    pushText(`${item.quantity}× ${item.product_name}`, { bold: true, size: 10.7, amount: formatMoney(receiptLineTotal(item)), gap: 4.9 });
    const options = selectedOptionsText(item.selected_options);
    if (options !== 'Sin opciones') pushText(options, { indent: 3, size: 9.7, gap: 4.2 });
    if (item.item_notes) pushText(`Nota: ${item.item_notes}`, { indent: 3, size: 9.7, gap: 4.2 });
    pushText(`${formatMoney(item.unit_price)} c/u`, { indent: 3, size: 9.7, gap: 4.2 });
  });
  pushSeparator();
  const subtotal = Number(order.subtotal ?? (order.admin_order_items || []).reduce((sum, item) => sum + receiptLineTotal(item), 0));
  const discount = Number(order.discount_total || 0);
  const total = Number(order.total ?? Math.max(0, subtotal - discount));
  pushText('Subtotal', { size: 10.5, amount: formatMoney(subtotal), gap: 4.8 });
  if (discount > 0) pushText('Descuento', { size: 10.5, amount: `-${formatMoney(discount)}`, gap: 4.8 });
  pushText('TOTAL', { bold: true, size: 15, amount: formatMoney(total), gap: 6.2 });
  if (order.notes) { pushSeparator(); pushText(`Notas: ${order.notes}`, { size: 10, gap: 4.5 }); }
  pushSeparator();
  pushText('Gracias por tu compra.', { align: 'center', size: 10.5, gap: 4.8 });
  return rows;
}

function estimateReceiptPdfHeight(order) {
  const contentHeight = receiptPdfLayout(order).reduce((sum, row) => sum + (row.sep ? 4.2 : row.gap || 4.6), 0);
  return Math.max(80, Math.ceil(contentHeight + 10));
}

function pdfEscape(value) {
  return String(value ?? '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[\()]/g, '\\$&')
    .replace(/[^\x20-\x7EñÑ]/g, '');
}

function approximatePdfTextWidth(text, size) {
  return String(text || '').length * size * 0.43;
}

function buildReceiptPdf(order) {
  const pageHeightMm = estimateReceiptPdfHeight(order);
  const widthPt = RECEIPT_WIDTH_MM * MM_TO_PT;
  const heightPt = pageHeightMm * MM_TO_PT;
  const leftMm = 4;
  const rightMm = 76;
  const centerMm = RECEIPT_WIDTH_MM / 2;
  let yMm = 6;
  const ops = [];
  const toPtX = (mm) => mm * MM_TO_PT;
  const toPtY = (mmFromTop) => heightPt - (mmFromTop * MM_TO_PT);
  const drawText = (text, xMm, yTopMm, size, bold = false) => {
    ops.push('BT', `/${bold ? 'F2' : 'F1'} ${size} Tf`, `1 0 0 1 ${toPtX(xMm).toFixed(2)} ${toPtY(yTopMm).toFixed(2)} Tm`, `(${pdfEscape(text)}) Tj`, 'ET');
  };
  const drawLine = (yTopMm) => ops.push(`${toPtX(leftMm).toFixed(2)} ${toPtY(yTopMm).toFixed(2)} m ${toPtX(rightMm).toFixed(2)} ${toPtY(yTopMm).toFixed(2)} l S`);
  receiptPdfLayout(order).forEach((row) => {
    if (row.sep) { yMm += 1.5; drawLine(yMm); yMm += 2.7; return; }
    const size = row.size || 10.5;
    const textWidthMm = approximatePdfTextWidth(row.text, size) / MM_TO_PT;
    const xMm = row.align === 'center' ? Math.max(leftMm, centerMm - textWidthMm / 2) : leftMm + (row.indent || 0);
    drawText(row.text, xMm, yMm, size, row.bold);
    if (row.amount) {
      const amountWidthMm = approximatePdfTextWidth(row.amount, size) / MM_TO_PT;
      drawText(row.amount, Math.max(leftMm, rightMm - amountWidthMm), yMm, size, row.bold);
    }
    yMm += row.gap || 4.6;
  });
  const stream = ops.join('\n');
  const objects = [
    `1 0 obj<< /Type /Catalog /Pages 2 0 R >>endobj`,
    `2 0 obj<< /Type /Pages /Kids [3 0 R] /Count 1 >>endobj`,
    `3 0 obj<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${widthPt.toFixed(2)} ${heightPt.toFixed(2)}] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>endobj`,
    `4 0 obj<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>endobj`,
    `5 0 obj<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>endobj`,
    `6 0 obj<< /Length ${stream.length} >>stream\n${stream}\nendstream endobj`
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  objects.forEach((obj) => { offsets.push(pdf.length); pdf += `${obj}\n`; });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  offsets.slice(1).forEach((offset) => { pdf += `${String(offset).padStart(10, '0')} 00000 n \n`; });
  pdf += `trailer<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return pdf;
}

function downloadReceiptPdf(order) {
  const blob = new Blob([buildReceiptPdf(order)], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `ticket-${order.order_number || 'pedido'}.pdf`;
  a.click();
  URL.revokeObjectURL(url);
}


function OrderAccordionRow({ order, columns, expanded, onToggle, onSaved, onCancel }) {
  const [editing, setEditing] = useState(false); const [saving, setSaving] = useState(false); const [message, setMessage] = useState('');
  const [phoneEditing, setPhoneEditing] = useState(false); const [phoneDraft, setPhoneDraft] = useState(order.customer_phone || ''); const [phoneStatus, setPhoneStatus] = useState('');
  const toDraft = (o) => ({ expectedUpdatedAt: o.updated_at, customerName: o.customer_name || '', customerPhone: o.customer_phone || '', orderType: o.order_type || 'mostrador', paymentMethod: o.payment_method || 'efectivo', status: o.status || 'pagado', discountTotal: o.discount_total || 0, notes: o.notes || '', reason: '', items: (o.admin_order_items || []).map((item) => ({ key: item.id || createStableUuid(), productId: item.product_id, productName: item.product_name, quantity: item.quantity, unitPrice: item.unit_price, selectedOptionsText: selectedOptionsText(item.selected_options), selectedOptions: item.selected_options, itemNotes: item.item_notes || '' })) });
  const [draft, setDraft] = useState(() => toDraft(order));
  useEffect(() => { setDraft(toDraft(order)); setEditing(false); setMessage(''); setPhoneDraft(order.customer_phone || ''); setPhoneEditing(false); setPhoneStatus(''); }, [order]);
  const subtotal = draft.items.reduce((sum, item) => sum + Number(item.quantity || 0) * Number(item.unitPrice || 0), 0); const total = Math.max(0, subtotal - Number(draft.discountTotal || 0));
  const patchItem = (key, patch) => setDraft((current) => ({ ...current, items: current.items.map((item) => item.key === key ? { ...item, ...patch } : item) }));
  async function mark(action) { const verb = action === 'mark-paid' ? 'marcar como pagado' : 'revertir a pendiente'; if (!confirm(`¿Confirmas ${verb} este pedido?`)) return; setSaving(true); try { const result = await adminRequest('admin-manual-orders', { method: 'PATCH', body: { id: order.id, action, reason: verb, editedBy: 'admin' } }); setMessage('Estado actualizado.'); onSaved?.(result.order); } catch (error) { setMessage(error.message); } finally { setSaving(false); } }
  async function saveEdit() {
    if (saving) return;
    if (!draft.items.length) return setMessage('El ticket no puede quedar vacío.');
    if (draft.items.some((item) => !item.productName.trim() || !Number.isInteger(Number(item.quantity)) || Number(item.quantity) < 1 || !Number.isFinite(Number(item.unitPrice)) || Number(item.unitPrice) < 0)) return setMessage('Revisa nombres, cantidades y precios de los productos.');
    if (!Number.isFinite(Number(draft.discountTotal)) || Number(draft.discountTotal) < 0 || Number(draft.discountTotal) > subtotal) return setMessage('El descuento debe estar entre cero y el subtotal.');
    setSaving(true); setMessage('Guardando cambios...');
    try {
      const result = await adminRequest('admin-manual-orders', { method: 'PATCH', body: { id: order.id, action: 'edit', ...draft, reason: draft.reason.trim() || 'Edición de ticket desde el panel administrativo' } });
      setDraft(toDraft(result.order)); setEditing(false); await onSaved?.(result.order); setMessage('Ticket actualizado correctamente.');
    } catch (error) { setMessage(error.message); }
    finally { setSaving(false); }
  }
  async function savePhone() { const cleanPhone = String(phoneDraft || '').trim(); if (cleanPhone && !/^[+\d\s().-]{7,24}$/.test(cleanPhone)) return setPhoneStatus('Teléfono inválido. Usa dígitos, espacios y opcionalmente +.'); setSaving(true); setPhoneStatus('Guardando teléfono...'); try { const result = await adminRequest('admin-manual-orders', { method: 'PATCH', body: { id: order.id, action: 'update-phone', customerPhone: cleanPhone, reason: cleanPhone ? 'Actualización de teléfono del cliente' : 'Teléfono del cliente eliminado', editedBy: 'admin' } }); setPhoneStatus('Teléfono guardado.'); setPhoneEditing(false); onSaved?.(result.order); } catch (error) { setPhoneStatus(error.message); } finally { setSaving(false); } }
  const productRows = order.admin_order_items || [];
  const expandedContent = <div className="order-accordion"><div className="order-detail-grid"><section><h4>Encabezado</h4>{[order.order_number, order.created_at && new Date(order.created_at).toLocaleString('es-MX'), orderEdited(order) && 'Editado', order.status && `Estado: ${order.status}`, order.payment_method && `Pago: ${paymentLabel(order.payment_method)}`, platformText(order) && `Plataforma: ${platformText(order)}`].filter(Boolean).map((line) => <p key={line}>{line}</p>)}</section><section><h4>Cliente</h4>{[order.customer_name && `Nombre: ${order.customer_name}`, `Teléfono: ${order.customer_phone || 'No registrado'}`, order.order_type && `Entrega: ${order.order_type}`, order.delivery_address && `Dirección: ${order.delivery_address}`].filter(Boolean).map((line) => <p key={line}>{line}</p>)}<div className="phone-inline-editor">{phoneEditing ? <><input type="tel" inputMode="tel" autoComplete="tel" placeholder="614 123 4567" value={phoneDraft} onChange={(event) => setPhoneDraft(event.target.value)} disabled={saving} /><button type="button" onClick={savePhone} disabled={saving}>{saving ? 'Guardando...' : 'Guardar'}</button><button type="button" className="button--ghost" onClick={() => { setPhoneDraft(order.customer_phone || ''); setPhoneEditing(false); setPhoneStatus(''); }} disabled={saving}>Cancelar</button></> : <button type="button" className="button--ghost" onClick={() => setPhoneEditing(true)}>{order.customer_phone ? 'Editar teléfono' : 'Agregar teléfono'}</button>}{phoneStatus && <small>{phoneStatus}</small>}</div></section></div>
    <section><h4>Productos</h4><div className="order-detail-items">{productRows.map((item) => <div className="order-detail-item" key={item.id}><div><strong>{item.quantity}× {item.product_name}</strong>{selectedOptionsText(item.selected_options) !== 'Sin opciones' && <small>{selectedOptionsText(item.selected_options)}</small>}{item.item_notes && <small>Nota: {item.item_notes}</small>}</div><span>{formatMoney(item.unit_price)} c/u</span><b>{formatMoney(receiptLineTotal(item))}</b></div>)}</div></section>
    <section className="order-detail-totals"><span>Subtotal: <b>{formatMoney(order.subtotal || order.total)}</b></span>{Number(order.discount_total || 0) > 0 && <span>Descuento: <b>{formatMoney(order.discount_total)}</b></span>}<strong>Total final: {formatMoney(order.total)}</strong></section>
    <section className="order-detail-extra">{[order.notes && `Notas: ${order.notes}`, `Capturó: ${capturedByName(order)}`, order.paid_at && `Pagado: ${new Date(order.paid_at).toLocaleString('es-MX')}`, latestEditReason(order) && `Edición: ${latestEditReason(order)}`].filter(Boolean).map((line) => <p key={line}>{line}</p>)}</section>
    <details className="receipt-preview"><summary>Vista previa de ticket</summary><ReceiptTicket order={order} /></details>
    {editing && <div className="ticket-edit-form"><div className="form-grid"><input placeholder="Cliente" value={draft.customerName} onChange={(e) => setDraft({ ...draft, customerName: e.target.value })} /><input type="tel" inputMode="tel" autoComplete="tel" placeholder="Teléfono" value={draft.customerPhone} onChange={(e) => setDraft({ ...draft, customerPhone: e.target.value })} /><select value={draft.paymentMethod} onChange={(e) => setDraft({ ...draft, paymentMethod: e.target.value, status: e.target.value === 'plataformas' && draft.status !== 'pagado' ? 'pendiente' : draft.status })}>{ADMIN_PAYMENT_METHODS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}</select><select value={draft.status} onChange={(e) => setDraft({ ...draft, status: e.target.value })}>{['pendiente','pagado','cancelado'].map((v) => <option key={v}>{v}</option>)}</select><input type="number" step="0.01" min="0" max={subtotal} placeholder="Descuento" value={draft.discountTotal} onChange={(e) => setDraft({ ...draft, discountTotal: e.target.value })} /></div>{draft.items.map((item) => <div className="ticket-edit-line" key={item.key}><input value={item.productName} onChange={(e) => patchItem(item.key, { productName: e.target.value })} /><input type="number" min="1" value={item.quantity} onChange={(e) => patchItem(item.key, { quantity: Math.max(1, Number(e.target.value) || 1) })} /><input type="number" step="0.01" min="0" value={item.unitPrice} onChange={(e) => patchItem(item.key, { unitPrice: Number(e.target.value) || 0 })} /><input placeholder="Opciones/variantes" value={item.selectedOptionsText || ''} onChange={(e) => patchItem(item.key, { selectedOptionsText: e.target.value, selectedOptions: [{ name: e.target.value }] })} /><button className="button--danger" onClick={() => setDraft({ ...draft, items: draft.items.filter((row) => row.key !== item.key) })}>Quitar</button></div>)}<button className="button--ghost" onClick={() => setDraft({ ...draft, items: [...draft.items, { key: createStableUuid(), productName: '', quantity: 1, unitPrice: 0, selectedOptions: [], selectedOptionsText: '', itemNotes: '' }] })}>Agregar producto</button><textarea placeholder="Notas del pedido" value={draft.notes} onChange={(e) => setDraft({ ...draft, notes: e.target.value })} /><textarea placeholder="Motivo del cambio (opcional)" value={draft.reason} onChange={(e) => setDraft({ ...draft, reason: e.target.value })} /><p><strong>Subtotal:</strong> {formatMoney(subtotal)} · <strong>Total:</strong> {formatMoney(total)}</p><p role="status">{message}</p><button type="button" onClick={saveEdit} disabled={saving}>{saving ? 'Guardando...' : 'Guardar cambios'}</button></div>}
    <div className="order-detail-actions"><button className="button--ghost" onClick={() => { setDraft(toDraft(order)); setMessage(''); setEditing(!editing); }} disabled={saving}>{editing ? 'Cancelar edición' : 'Editar ticket'}</button><button onClick={() => printReceipt(order)}>Imprimir ticket</button><button className="button--ghost" onClick={() => downloadReceiptPdf(order)}>Descargar PDF</button>{order.payment_method === 'plataformas' && order.status !== 'pagado' && <button onClick={() => mark('mark-paid')} disabled={saving}>Marcar como pagado</button>}{order.payment_method === 'plataformas' && order.status === 'pagado' && <button className="button--ghost" onClick={() => mark('mark-pending')} disabled={saving}>Revertir a pendiente</button>}{order.status !== 'cancelado' && <button className="button--danger" onClick={() => onCancel(order.id)}>Cancelar pedido</button>}<button className="button--ghost" onClick={onToggle}>Cerrar detalle</button></div>{message && <p className="small-note">{message}</p>}</div>;
  return <React.Fragment><tr className={expanded ? 'order-row order-row--expanded' : 'order-row'}>{columns.map((column) => <td key={column.label} data-label={column.label}>{column.render(order)}</td>)}<td data-label="Detalle"><button className="button--ghost" onClick={(event) => { event.stopPropagation(); onToggle(); }}>{expanded ? 'Ocultar detalle ▲' : 'Ver detalle ▼'}</button></td></tr>{expanded && <tr className="order-detail-row"><td colSpan={columns.length + 1}>{expandedContent}</td></tr>}</React.Fragment>;
}

function AdminOrdersTable({ title, orders, columns, expandedId, setExpandedId, onSaved, onCancel }) {
  return <div className="panel"><h3>{title}</h3><div className="orders-table-wrap"><table className="orders-table admin-orders-table"><thead><tr>{[...columns.map((c) => c.label), 'Detalle'].map((h) => <th key={h}>{h}</th>)}</tr></thead><tbody>{orders.map((order) => <OrderAccordionRow key={order.id} order={order} columns={columns} expanded={expandedId === order.id} onToggle={() => setExpandedId(expandedId === order.id ? null : order.id)} onSaved={onSaved} onCancel={onCancel} />)}</tbody></table></div></div>;
}

function TicketDetailEditor({ order, onClose, onSaved }) {
  return <div className="panel"><AdminOrdersTable title="Detalle" orders={[order]} columns={[{ label: 'Folio', render: (o) => o.order_number }, { label: 'Cliente', render: (o) => o.customer_name || '—' }, { label: 'Total', render: (o) => formatMoney(o.total) }]} expandedId={order.id} setExpandedId={(id) => !id && onClose?.()} onSaved={onSaved} onCancel={() => {}} /></div>;
}

function chihuahuaDateParts(date = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chihuahua', year: 'numeric', month: '2-digit', day: '2-digit' }).format(date).split('-').map(Number);
}

function dateInputFromParts(y, m, d) {
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function historyPresetRange(preset) {
  const [y, m, d] = chihuahuaDateParts(); const base = new Date(Date.UTC(y, m - 1, d, 12));
  const fmt = (date) => dateInputFromParts(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
  const range = (start, end) => ({ startDate: fmt(start), endDate: fmt(end) });
  if (preset === 'yesterday') { const s = new Date(base); s.setUTCDate(s.getUTCDate() - 1); return range(s, s); }
  if (preset === 'thisWeek' || preset === 'lastWeek') { const day = base.getUTCDay() || 7; const s = new Date(base); s.setUTCDate(s.getUTCDate() - day + 1 - (preset === 'lastWeek' ? 7 : 0)); const e = new Date(s); e.setUTCDate(e.getUTCDate() + 6); return range(s, e); }
  if (preset === 'thisMonth' || preset === 'lastMonth') { const offset = preset === 'lastMonth' ? -1 : 0; const s = new Date(Date.UTC(y, m - 1 + offset, 1, 12)); const e = new Date(Date.UTC(y, m + offset, 0, 12)); return range(s, e); }
  if (preset === 'thisYear' || preset === 'lastYear') { const year = y - (preset === 'lastYear' ? 1 : 0); return { startDate: `${year}-01-01`, endDate: `${year}-12-31` }; }
  return range(base, base);
}

function csvEscape(value) {
  return `"${String(value ?? '').replaceAll('"', '""')}"`;
}

const salesTotalValue = (row = {}) => row.salesTotal ?? (Number(row.totalSold || 0) + Number(row.platformPendingTotal || 0));

function SalesHistory({ onBack }) {
  const [preset, setPreset] = useState('today'); const [range, setRange] = useState(() => historyPresetRange('today')); const [groupBy, setGroupBy] = useState('day');
  const [loading, setLoading] = useState(false); const requestId = useRef(0);
  const [data, setData] = useState(null); const [status, setStatus] = useState(''); const [expandedOrderId, setExpandedOrderId] = useState(null);
  const currentData = !!data && !loading && data.startDate === range.startDate && data.endDate === range.endDate && data.groupBy === groupBy;
  async function load(nextRange = range, nextGroupBy = groupBy) {
    const current = ++requestId.current; setLoading(true);
    try {
      setStatus('Cargando histórico...');
      const result = await adminRequest('admin-sales-history', { method: 'GET', body: { ...salesDateRange(nextRange.startDate, nextRange.endDate), groupBy: nextGroupBy } });
      if (current !== requestId.current) return;
      setData({ ...result, ...nextRange, groupBy: nextGroupBy }); setStatus(result.orders.length ? 'Histórico actualizado.' : 'No hay ventas en este periodo');
    } catch (error) { if (current === requestId.current) { setData(null); setStatus(error.message); } }
    finally { if (current === requestId.current) setLoading(false); }
  }
  useEffect(() => { load(); return () => { ++requestId.current; }; }, []);
  function applyPreset(value) { setPreset(value); const next = historyPresetRange(value); setRange(next); load(next, groupBy); }
  function exportCsv() {
    if (!currentData) return; const lines = [['Resumen'], ...Object.entries(data.summary).map(([k, v]) => [k, v]), [], ['Ventas agrupadas'], ['Periodo','Total vendido','Efectivo','Tarjeta','Transferencia','Cortesías','Pedidos pagados','Pedidos cancelados','Ticket promedio'], ...data.grouped.map((r) => [r.period,salesTotalValue(r),r.efectivo,r.tarjeta,r.transferencia,r.cortesia,r.paidOrders,r.canceledOrders,r.averageTicket]), [], ['Pedidos'], ['Fecha','Folio','Cliente','Total','Pago','Tipo','Estado','Capturado por'], ...data.orders.map((o) => [o.created_at,o.order_number,o.customer_name,o.total,o.payment_method,o.order_type,o.status,capturedByName(o)]), [], ['Productos'], ['Producto','Cantidad','Total vendido','Ticket promedio','Cortesías'], ...data.products.map((p) => [p.product,p.quantity,salesTotalValue(p),p.averageTicket,p.courtesies]), [], ['Capturistas'], ['Capturista','Total','Pedidos','Ticket','Efectivo','Tarjeta','Transferencia','Cortesías','Cancelados'], ...data.capturers.map((c) => [c.capturedBy,salesTotalValue(c),c.paidOrders,c.averageTicket,c.efectivo,c.tarjeta,c.transferencia,c.cortesia,c.canceledOrders])];
    const blob = new Blob([lines.map((row) => row.map(csvEscape).join(',')).join('\n')], { type: 'text/csv;charset=utf-8' }); const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = `historico-ventas-${range.startDate}-${range.endDate}.csv`; a.click(); URL.revokeObjectURL(url);
  }
  async function cancelOrder(id) { if (!confirm('¿Cancelar este pedido sin eliminarlo?')) return; try { await adminRequest('admin-manual-orders', { method: 'PATCH', body: { id, status: 'cancelado' } }); load(); } catch (error) { setStatus(error.message); } }
  const summary = data?.summary || {};
  return <section className="section sales-history"><div className="admin-header"><div><p className="eyebrow">Admin</p><h2>Histórico de ventas</h2></div><div className="admin-actions"><button className="button--ghost" onClick={onBack}>Volver</button><button type="button" disabled={!currentData} onClick={() => printSalesCut(data, range.startDate, range.endDate)}>Imprimir corte</button><button type="button" disabled={!currentData} onClick={exportCsv}>Exportar CSV</button></div></div>
    <div className="panel history-filters"><div className="admin-actions">{[['today','Hoy'],['yesterday','Ayer'],['thisWeek','Esta semana'],['lastWeek','Semana pasada'],['thisMonth','Este mes'],['lastMonth','Mes pasado'],['thisYear','Este año'],['lastYear','Año pasado']].map(([v,l]) => <button key={v} className={preset === v ? '' : 'button--ghost'} onClick={() => applyPreset(v)}>{l}</button>)}</div><div className="admin-actions"><label>Desde <input type="date" value={range.startDate} onChange={(e) => { setPreset('custom'); setRange({ ...range, startDate: e.target.value }); }} /></label><label>Hasta <input type="date" value={range.endDate} onChange={(e) => { setPreset('custom'); setRange({ ...range, endDate: e.target.value }); }} /></label><select value={groupBy} onChange={(e) => { setGroupBy(e.target.value); load(range, e.target.value); }}><option value="day">Por día</option><option value="week">Por semana</option><option value="month">Por mes</option><option value="year">Por año</option></select><button type="button" disabled={loading} onClick={() => load()}>{loading ? 'Consultando...' : 'Consultar'}</button></div><p className="small-note">{status}. Zona horaria: Chihuahua/México.</p></div>
    {data && <><PendingPlatformsCard summary={summary} onShowDetail={() => setExpandedOrderId((data.orders || []).find((o) => o.payment_method === 'plataformas' && o.status === 'pendiente')?.id || null)} /><div className="metric-grid history-summary">{[['Total vendido','salesTotal'],['Pagos cobrados','paymentsCollected'],['Pagos pendientes de plataformas','platformPendingTotal'],['Total efectivo','efectivo'],['Total tarjeta','tarjeta'],['Total transferencia','transferencia'],['Plataformas pagadas','platformPaid'],['Plataformas pendientes','platformPending'],['Cortesías','cortesia'],['Pedidos pagados','paidOrders'],['Pedidos pendientes','pendingOrders'],['Pedidos cancelados','canceledOrders'],['Ticket promedio','averageTicket'],['Número total de pedidos','totalOrders'],['Total por domicilio','domicilio'],['Total mostrador','mostrador'],['Total recoger','recoger']].map(([label,key]) => <Metric key={key} label={label} value={String(key).includes('Orders') || key === 'totalOrders' ? summary[key] : formatMoney(summary[key])} />)}</div>{data.orders.length === 0 ? <div className="panel">No hay ventas en este periodo</div> : <>
      <HistoryTable title="Ventas agrupadas" headers={['Periodo','Total vendido','Efectivo','Tarjeta','Transferencia','Cortesías','Pagados','Cancelados','Ticket']} rows={data.grouped.map((r) => [r.period,formatMoney(salesTotalValue(r)),formatMoney(r.efectivo),formatMoney(r.tarjeta),formatMoney(r.transferencia),formatMoney(r.cortesia),r.paidOrders,r.canceledOrders,formatMoney(r.averageTicket)])} />
      <AdminOrdersTable title="Histórico de pedidos" orders={data.orders} columns={[{ label: 'Fecha y hora', render: (o) => new Date(o.created_at).toLocaleString('es-MX') }, { label: 'Folio', render: (o) => o.order_number }, { label: 'Cliente', render: (o) => o.customer_name || '—' }, { label: 'Total', render: (o) => formatMoney(o.total) }, { label: 'Pago', render: (o) => paymentLabel(o.payment_method) }, { label: 'Tipo', render: (o) => o.order_type }, { label: 'Estado', render: (o) => <StatusBadge status={o.status} /> }, { label: 'Capturado por', render: (o) => capturedByName(o) }]} expandedId={expandedOrderId} setExpandedId={setExpandedOrderId} onSaved={() => load()} onCancel={cancelOrder} />
      <HistoryTable title="Productos vendidos" headers={['Producto','Cantidad vendida','Total vendido','Ticket promedio','Cortesías']} rows={data.products.map((p) => [p.product,p.quantity,formatMoney(salesTotalValue(p)),formatMoney(p.averageTicket),p.courtesies])} />
      <HistoryTable title="Ventas por capturista" headers={['Capturista','Total vendido','Pedidos','Ticket promedio','Efectivo','Tarjeta','Transferencia','Cortesías','Cancelados']} rows={data.capturers.map((c) => [c.capturedBy,formatMoney(salesTotalValue(c)),c.paidOrders,formatMoney(c.averageTicket),formatMoney(c.efectivo),formatMoney(c.tarjeta),formatMoney(c.transferencia),formatMoney(c.cortesia),c.canceledOrders])} /></>}</>}</section>;
}

function HistoryTable({ title, headers, rows }) {
  return <div className="panel"><h3>{title}</h3><div className="orders-table-wrap"><table className="orders-table"><thead><tr>{headers.map((header) => <th key={header}>{header}</th>)}</tr></thead><tbody>{rows.map((row, index) => <tr key={index}>{row.map((cell, cellIndex) => <td key={cellIndex}>{cell}</td>)}</tr>)}</tbody></table></div></div>;
}

function AdminSection({ menu, sellingMenu = menu, onPromotionsChanged, setMenu, business, setBusiness, productImages, refreshProductImages, productImagesError, dataSource, setDataSource }) {
  const [adminSession, setAdminSession] = useState(null);
  const [adminProfile, setAdminProfile] = useState(null);
  const adminProfileRef = useRef(null);
  const loadedProfileUserIdRef = useRef(null);
  const profileRequestRef = useRef(null);
  const [authStatus, setAuthStatus] = useState('Verificando sesión...');
  const [authLoading, setAuthLoading] = useState(true);
  const [loginForm, setLoginForm] = useState({ email: '', password: '' });
  const [metrics, setMetrics] = useState(() => readStorage(STORAGE.metrics, defaultMetrics()));
  const [newProduct, setNewProduct] = useState({ categoryId: '', name: '', price: '', description: '', ingredients: '' });
  const [newCategoryName, setNewCategoryName] = useState('');
  const [renameDrafts, setRenameDrafts] = useState({});
  const [moveDrafts, setMoveDrafts] = useState({});
  const adminCategories = categoryOptions(menu);
  const [jsonMode, setJsonMode] = useState(false);
  const [jsonDraft, setJsonDraft] = useState(JSON.stringify(menu, null, 2));
  const [adminStatus, setAdminStatus] = useState('');
  const [orders, setOrders] = useState([]);
  const [ordersStatus, setOrdersStatus] = useState('');
  const [adminView, setAdminView] = useState('inicio');
  const [platformSummary, setPlatformSummary] = useState(null);
  const [productFilterCategory, setProductFilterCategory] = useState('all');
  const [productSearch, setProductSearch] = useState('');
  const [optionTemplates, setOptionTemplates] = useState([]);
  const [templatesStatus, setTemplatesStatus] = useState('');
  const [navigationHeight, setNavigationHeight] = useState(68);

  useEffect(() => {
    let mounted = true;
    async function initSession() {
      if (!isSupabaseConfigured) { setAuthStatus('Configura Supabase para usar el panel administrativo.'); setAuthLoading(false); return; }
      try {
        const { data: { session }, error } = await supabase.auth.getSession();
        if (error) throw error;
        if (mounted) await verifyAdminSession(session);
      } catch (error) {
        console.error('Error inicializando sesión:', error);
        if (mounted) setAuthStatus('No se pudo verificar la sesión administrativa.');
      } finally {
        if (mounted) setAuthLoading(false);
      }
    }
    initSession();
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (!mounted) return;
      setAdminSession(session);
      if (event === 'SIGNED_OUT') clearAdminProfile();
      if (event === 'SIGNED_IN' && session?.user) verifyAdminSession(session);
      // TOKEN_REFRESHED only updates the session above; the profile remains stable.
    });
    return () => { mounted = false; subscription?.unsubscribe(); };
  }, []);

  useEffect(() => {
    const refresh = () => setMetrics(readStorage(STORAGE.metrics, defaultMetrics()));
    window.addEventListener('elpunto:metrics', refresh);
    return () => window.removeEventListener('elpunto:metrics', refresh);
  }, []);

  function clearAdminProfile() {
    loadedProfileUserIdRef.current = null;
    profileRequestRef.current = null;
    adminProfileRef.current = null;
    setAdminProfile(null);
  }

  async function loadAdminProfileOnce(userId) {
    if (loadedProfileUserIdRef.current === userId) return adminProfileRef.current;
    if (profileRequestRef.current?.userId === userId) return profileRequestRef.current.promise;
    const promise = supabase.from('admin_users').select('user_id, email, display_name, role, active').eq('user_id', userId).maybeSingle()
      .then(({ data, error }) => {
        if (error) throw error;
        if (!data) throw new Error('Tu usuario no tiene acceso al panel administrativo.');
        loadedProfileUserIdRef.current = userId;
        adminProfileRef.current = data;
        setAdminProfile(data);
        return data;
      }).finally(() => { if (profileRequestRef.current?.userId === userId) profileRequestRef.current = null; });
    profileRequestRef.current = { userId, promise };
    return promise;
  }

  async function verifyAdminSession(session, { showStatus = false } = {}) {
    if (!session?.user?.id) { setAdminSession(null); clearAdminProfile(); setAuthStatus(''); return false; }
    if (showStatus) setAuthStatus('Verificando permisos...');
    try {
      const profile = await loadAdminProfileOnce(session.user.id);
      if (profile?.user_id !== session.user.id || profile?.active !== true) throw new Error('Usuario administrativo inactivo.');
    } catch {
      await supabase.auth.signOut();
      setAdminSession(null);
      clearAdminProfile();
      setAuthStatus('Tu usuario no tiene acceso al panel administrativo.');
      return false;
    }
    setAdminSession(session);
    setAuthStatus('');
    return true;
  }

  async function login(event) {
    event?.preventDefault?.();
    setAuthStatus('Iniciando sesión...');
    const { data, error } = await supabase.auth.signInWithPassword({ email: loginForm.email.trim(), password: loginForm.password });
    if (error || !data?.session) { setAuthStatus('Correo o contraseña incorrectos.'); return; }
    await verifyAdminSession(data.session, { showStatus: true });
    setLoginForm((current) => ({ ...current, password: '' }));
  }

  async function logout() {
    await supabase.auth.signOut();
    setAdminSession(null);
    clearAdminProfile();
    setAdminView('inicio');
    setAuthStatus('');
  }


  async function loadPlatformSummary() {
    try { const today = dateInputFromParts(...chihuahuaDateParts()); const result = await adminRequest('admin-sales-history', { method: 'GET', body: { ...salesDateRange(today), groupBy: 'day' } }); setPlatformSummary(result.summary || null); } catch { setPlatformSummary(null); }
  }

  async function loadOrders() {
    if (!isSupabaseConfigured) return;
    try {
      const result = await adminRequest('admin-orders', { method: 'GET' });
      setOrders(result.orders || []);
      setOrdersStatus('Órdenes sincronizadas.');
    } catch (error) {
      setOrdersStatus(error.message);
    }
  }


  async function loadOptionTemplates() {
    if (!isSupabaseConfigured) return;
    try { const result = await adminRequest('admin-option-templates', { method: 'GET' }); setOptionTemplates(result.templates || []); setTemplatesStatus('Plantillas sincronizadas.'); }
    catch (error) { setTemplatesStatus(error.message); }
  }

  async function saveOptionTemplate(template, method = 'PATCH') {
    try { const result = await adminRequest('admin-option-templates', { method, body: method === 'POST' ? { template } : { ...template, items: template.items } }); setOptionTemplates(result.templates || []); setTemplatesStatus('Plantilla guardada.'); }
    catch (error) { setTemplatesStatus(error.message); }
  }

  async function deleteOptionTemplate(template) {
    const really = template.usageCount > 0 ? confirm(`Esta plantilla se usa en ${template.usageCount} producto(s). ¿Eliminar de todos modos?`) : confirm('¿Eliminar plantilla?');
    if (!really) return;
    try { const result = await adminRequest('admin-option-templates', { method: 'DELETE', body: { id: template.id, confirm: template.usageCount > 0 } }); setOptionTemplates(result.templates || []); setTemplatesStatus('Plantilla eliminada.'); }
    catch (error) { setTemplatesStatus(error.message); }
  }

  async function reloadAdminMenu() {
    if (!isSupabaseConfigured) return;
    try {
      setDataSource('supabase-loading');
      setAdminStatus('Cargando productos reales desde Supabase...');
      localStorage.removeItem(STORAGE.menu);
      setMenu([]);
      const snapshot = await adminRequest('admin-products', { method: 'GET' });
      const nextMenu = menuFromAdminSnapshot(snapshot);
      setMenu(nextMenu);
      setDataSource('supabase-admin');
      console.info('Admin products source:', 'supabase', { categories: snapshot.categories?.length || 0, products: snapshot.products?.length || 0 });
      setAdminStatus('Menú sincronizado con Supabase. Fuente: Supabase.');
      await refreshProductImages();
      await loadOptionTemplates();
      return snapshot;
    } catch (error) {
      setDataSource('supabase-error');
      console.warn('Admin products source:', 'supabase_error', error.message);
      setAdminStatus(error.message);
    }
  }

  useEffect(() => {
    if (adminSession && isSupabaseConfigured) {
      reloadAdminMenu();
      loadOrders();
      loadOptionTemplates();
    }
  }, [adminSession]);

  async function persistProduct(category, product, method = 'PATCH') {
    if (!isSupabaseConfigured) return null;
    try {
      const snapshot = await adminRequest('admin-products', { method, body: { product, category } });
      setMenu(menuFromAdminSnapshot(snapshot));
      setDataSource('supabase-admin');
      setAdminStatus('Producto guardado');
      await refreshProductImages();
      await loadOptionTemplates();
      return snapshot;
    } catch (error) {
      setAdminStatus(error.message);
      throw error;
    }
  }

  async function persistCategory(category, method = 'POST') {
    if (!isSupabaseConfigured) return;
    try {
      const snapshot = await adminRequest('admin-categories', { method, body: { category, id: category.supabaseCategoryId, slug: category.id, name: category.name, sortOrder: category.sortOrder } });
      if (snapshot.categories) setMenu(menuFromAdminSnapshot(snapshot));
      setAdminStatus('Categoría guardada en Supabase.');
    } catch (error) {
      setAdminStatus(error.message);
    }
  }

  async function persistSettings(nextBusiness) {
    if (!isSupabaseConfigured) return;
    try {
      const result = await adminRequest('admin-settings', { method: 'PATCH', body: { settings: nextBusiness } });
      if (result.settings) setBusiness((current) => ({ ...current, ...mapBusinessSettings(result.settings) }));
      setAdminStatus('Configuración guardada en Supabase.');
    } catch (error) {
      setAdminStatus(error.message);
    }
  }

  async function migrateLocalMenu() {
    if (!isSupabaseConfigured) return alert('Configura Supabase antes de migrar.');
    if (!confirm('¿Migrar menú local a Supabase evitando duplicados por nombre/categoría?')) return;
    try {
      const snapshot = await adminRequest('admin-products', { method: 'POST', body: { action: 'migrate', menu } });
      setMenu(menuFromAdminSnapshot(snapshot));
      setDataSource('supabase-admin');
      setAdminStatus('Menú migrado a Supabase correctamente.');
    } catch (error) {
      setAdminStatus(error.message);
    }
  }

  function updateItem(categoryId, itemId, patch) {
    const category = menu.find((item) => item.id === categoryId);
    const existing = category?.items.find((item) => item.id === itemId);
    const updated = existing ? { ...existing, ...patch } : null;
    setMenu((current) => current.map((category) => category.id !== categoryId ? category : {
      ...category,
      items: category.items.map((item) => item.id === itemId ? { ...item, ...patch } : item)
    }));
    if (category && updated) persistProduct(category, updated);
  }

  function deleteItem(categoryId, itemId) {
    const category = menu.find((item) => item.id === categoryId);
    const product = category?.items.find((item) => item.id === itemId);
    setMenu((current) => current.map((category) => category.id !== categoryId ? category : {
      ...category,
      items: category.items.filter((item) => item.id !== itemId)
    }));
    if (isSupabaseConfigured && isSupabaseBackedProduct(product)) {
      adminRequest('admin-products', { method: 'DELETE', body: { id: productImageKey(product) } })
        .then((snapshot) => setMenu(menuFromAdminSnapshot(snapshot)))
        .catch((error) => setAdminStatus(error.message));
    }
  }

  function addCategoryByName(name) {
    const cleanName = String(name || '').trim();
    if (!cleanName) return '';
    const id = slugify(cleanName);
    const category = { ...createCategory(cleanName), sortOrder: menu.length };
    setMenu((current) => categoryExists(current, cleanName) ? current : [...current, category]);
    persistCategory(category);
    return id;
  }

  function renameCategory(categoryId, name) {
    const cleanName = String(name || '').trim();
    if (!cleanName) return alert('Escribe un nombre de categoría.');
    const existing = menu.find((category) => category.id === categoryId);
    const renamed = existing ? { ...existing, id: slugify(cleanName), name: cleanName, description: existing.description || categoryDescription(cleanName) } : null;
    setMenu((current) => current.map((category) => category.id === categoryId ? {
      ...category,
      id: slugify(cleanName),
      name: cleanName,
      description: category.description || categoryDescription(cleanName)
    } : category));
    if (renamed) persistCategory(renamed, 'PATCH');
  }


  async function moveCategory(categoryId, direction) {
    const ordered = categoryOptions(menu);
    const currentIndex = ordered.findIndex((category) => category.id === categoryId);
    const targetIndex = currentIndex + direction;
    if (currentIndex < 0 || targetIndex < 0 || targetIndex >= ordered.length) return;
    const reordered = [...ordered];
    [reordered[currentIndex], reordered[targetIndex]] = [reordered[targetIndex], reordered[currentIndex]];
    const withSortOrder = reordered.map((category, index) => ({ ...category, sortOrder: index }));
    setMenu((current) => normalizeMenu(withSortOrder.map((orderedCategory) => {
      const existing = current.find((category) => category.id === orderedCategory.id || category.supabaseCategoryId === orderedCategory.supabaseCategoryId);
      return existing ? { ...existing, sortOrder: orderedCategory.sortOrder } : orderedCategory;
    })));
    if (!isSupabaseConfigured) return;
    try {
      const snapshot = await adminRequest('admin-categories', {
        method: 'PATCH',
        body: {
          action: 'reorder',
          categories: withSortOrder.map((category) => ({ id: category.supabaseCategoryId, slug: category.id, sortOrder: category.sortOrder }))
        }
      });
      setMenu(menuFromAdminSnapshot(snapshot));
      setAdminStatus('Orden de categorías actualizado.');
    } catch (error) {
      setAdminStatus(error.message);
      reloadAdminMenu();
    }
  }

  function deleteCategory(categoryId) {
    const category = menu.find((item) => item.id === categoryId);
    if (!category || category.items.length > 0) return alert('Solo puedes eliminar categorías sin productos asignados.');
    setMenu((current) => current.filter((item) => item.id !== categoryId));
    if (isSupabaseConfigured) adminRequest('admin-categories', { method: 'DELETE', body: { id: category.supabaseCategoryId, slug: category.id } }).catch((error) => setAdminStatus(error.message));
  }

  function moveItemToCategoryName(sourceCategoryId, itemId, name) {
    const cleanName = String(name || '').trim();
    if (!cleanName) return;
    const targetId = slugify(cleanName);
    const sourceCategoryNow = menu.find((category) => category.id === sourceCategoryId);
    const itemToPersist = sourceCategoryNow?.items.find((item) => item.id === itemId);
    const targetCategoryNow = menu.find((category) => category.id === targetId || slugify(category.name) === targetId) || { ...createCategory(cleanName), sortOrder: menu.length };
    setMenu((current) => {
      const withCategory = categoryExists(current, cleanName) ? current : [...current, { ...createCategory(cleanName), sortOrder: current.length }];
      const sourceCategory = withCategory.find((category) => category.id === sourceCategoryId);
      const itemToMove = sourceCategory?.items.find((item) => item.id === itemId);
      if (!itemToMove) return withCategory;
      return withCategory.map((category) => {
        if (category.id === sourceCategoryId) return { ...category, items: category.items.filter((item) => item.id !== itemId) };
        if (category.id === targetId || slugify(category.name) === targetId) return { ...category, items: [...category.items, itemToMove] };
        return category;
      });
    });
    if (itemToPersist) persistProduct(targetCategoryNow, itemToPersist);
  }

  function moveItem(sourceCategoryId, itemId, targetCategoryId) {
    if (sourceCategoryId === targetCategoryId) return;
    const targetOption = adminCategories.find((category) => category.id === targetCategoryId);
    const sourceCategoryNow = menu.find((category) => category.id === sourceCategoryId);
    const itemToPersist = sourceCategoryNow?.items.find((item) => item.id === itemId);
    const targetCategoryNow = menu.find((category) => category.id === targetCategoryId) || { ...createCategory(targetOption?.name || targetCategoryId), sortOrder: menu.length };
    setMenu((current) => {
      const withCategory = current.some((category) => category.id === targetCategoryId)
        ? current
        : [...current, { ...createCategory(targetOption?.name || targetCategoryId), sortOrder: current.length }];
      const sourceCategory = withCategory.find((category) => category.id === sourceCategoryId);
      const itemToMove = sourceCategory?.items.find((item) => item.id === itemId);
      if (!itemToMove) return withCategory;
      return withCategory.map((category) => {
        if (category.id === sourceCategoryId) {
          return { ...category, items: category.items.filter((item) => item.id !== itemId) };
        }
        if (category.id === targetCategoryId) {
          return { ...category, items: [...category.items, itemToMove] };
        }
        return category;
      });
    });
    if (itemToPersist) persistProduct(targetCategoryNow, itemToPersist);
  }

  function updateIngredient(categoryId, itemId, ingredientIndex, patch) {
    const category = menu.find((item) => item.id === categoryId);
    const existing = category?.items.find((item) => item.id === itemId);
    const updated = existing ? {
      ...existing,
      ingredients: normalizeIngredients(existing.ingredients).map((ingredient, index) => index === ingredientIndex ? { ...ingredient, ...patch } : ingredient)
    } : null;
    setMenu((current) => current.map((category) => category.id !== categoryId ? category : {
      ...category,
      items: category.items.map((item) => item.id !== itemId ? item : {
        ...item,
        ingredients: normalizeIngredients(item.ingredients).map((ingredient, index) => index === ingredientIndex ? { ...ingredient, ...patch } : ingredient)
      })
    }));
    if (category && updated) persistProduct(category, updated);
  }

  function addIngredient(categoryId, itemId) {
    const category = menu.find((item) => item.id === categoryId);
    const existing = category?.items.find((item) => item.id === itemId);
    const updated = existing ? { ...existing, ingredients: [...normalizeIngredients(existing.ingredients), { name: '', removable: true }] } : null;
    setMenu((current) => current.map((category) => category.id !== categoryId ? category : {
      ...category,
      items: category.items.map((item) => item.id !== itemId ? item : {
        ...item,
        ingredients: [...normalizeIngredients(item.ingredients), { name: '', removable: true }]
      })
    }));
    if (category && updated) persistProduct(category, updated);
  }

  function deleteIngredient(categoryId, itemId, ingredientIndex) {
    const category = menu.find((item) => item.id === categoryId);
    const existing = category?.items.find((item) => item.id === itemId);
    const updated = existing ? { ...existing, ingredients: normalizeIngredients(existing.ingredients).filter((_, index) => index !== ingredientIndex) } : null;
    setMenu((current) => current.map((category) => category.id !== categoryId ? category : {
      ...category,
      items: category.items.map((item) => item.id !== itemId ? item : {
        ...item,
        ingredients: normalizeIngredients(item.ingredients).filter((_, index) => index !== ingredientIndex)
      })
    }));
    if (category && updated) persistProduct(category, updated);
  }

  function addProduct() {
    if (!newProduct.categoryId) return alert('Elige una categoría.');
    if (!newProduct.name.trim()) return alert('Agrega nombre del producto.');
    const product = {
      id: slugify(newProduct.name),
      isSupabaseProduct: false,
      name: newProduct.name.trim(),
      cost: null,
      price: parseOptionalNumber(newProduct.price),
      discountPrice: null,
      discountActive: false,
      description: newProduct.description.trim(),
      ingredients: splitCsv(newProduct.ingredients).map((name) => ({ name, removable: true })),
      images: [],
      options: {},
      available: true
    };
    const targetCategory = adminCategories.find((category) => category.id === newProduct.categoryId);
    if (!targetCategory?.supabaseCategoryId) return alert('Elige una categoría existente.');
    const targetId = targetCategory.id;
    setMenu((current) => {
      const needsCategory = !current.some((category) => category.id === targetId);
      const withCategory = needsCategory ? [...current, targetCategory] : current;
      return withCategory.map((category) => category.id !== targetId ? category : {
        ...category,
        items: [...category.items, product]
      });
    });
    persistProduct(targetCategory, { ...product, categoryId: targetCategory.supabaseCategoryId, category_id: targetCategory.supabaseCategoryId }, 'POST');
    setNewProduct({ categoryId: '', name: '', price: '', description: '', ingredients: '' });
  }

  function resetMenu() {
    if (!confirm('¿Seguro que quieres regresar al menú inicial?')) return;
    setMenu(normalizeMenu(initialMenu));
    setJsonDraft(JSON.stringify(normalizeMenu(initialMenu), null, 2));
  }

  function saveJsonMenu() {
    try {
      const parsed = JSON.parse(jsonDraft);
      setMenu(normalizeMenu(parsed));
      setJsonMode(false);
    } catch {
      alert('El JSON tiene un error. Revísalo antes de guardar.');
    }
  }

  if (authLoading || !adminSession) {
    return (
      <section id="admin" className="section admin-login">
        <form className="panel narrow" onSubmit={login}>
          <p className="eyebrow">Admin</p>
          <h2>Acceso administrativo</h2>
          {authLoading ? <p>Verificando sesión...</p> : <p>Ingresa con tu correo y contraseña.</p>}
          <label>Correo<input type="email" value={loginForm.email} onChange={(event) => setLoginForm((current) => ({ ...current, email: event.target.value }))} autoComplete="email" required /></label>
          <label>Contraseña<input type="password" value={loginForm.password} onChange={(event) => setLoginForm((current) => ({ ...current, password: event.target.value }))} autoComplete="current-password" required /></label>
          <button type="submit" disabled={authLoading || authStatus === 'Iniciando sesión...' || authStatus === 'Verificando permisos...'}>{authStatus === 'Iniciando sesión...' ? 'Iniciando sesión...' : authStatus === 'Verificando permisos...' ? 'Verificando permisos...' : 'Entrar'}</button>
          {authStatus && <p className="small-note">{authStatus}</p>}
        </form>
        <div className="panel narrow admin-update-summary">
          <strong>Actualizaciones</strong>
          <p>Panel organizado por secciones, buscador de productos fijo y pedidos no realizados que puedes archivar.</p>
          <p>Promociones con vigencia y combos, descuentos al capturar y límite configurable por el administrador.</p>
        </div>
      </section>
    );
  }

  const filteredProductMenu = menu.map((category) => ({ ...category, items: category.items.filter((item) => (productFilterCategory === 'all' || category.id === productFilterCategory) && item.name.toLowerCase().includes(productSearch.trim().toLowerCase())) })).filter((category) => category.items.length);
  const filteredProductCount = filteredProductMenu.reduce((sum, category) => sum + category.items.length, 0);

  return (
    <section id="admin" className="section admin-workspace" style={{ '--admin-nav-height': `${navigationHeight}px` }}>
      <div className="admin-workspace-heading"><div><p className="eyebrow">El Punto · Food To Go</p><h1>Administración</h1></div><span className="small-note">{adminProfile?.display_name || adminProfile?.email || adminSession.user?.email}</span></div>
      <AdminNavigation view={adminView} onHeightChange={setNavigationHeight} onChange={(view) => { if (adminView === view) return; setAdminView(view); window.scrollTo({ top: 0, behavior: 'instant' }); }} />
      {adminStatus && <p className="admin-workspace-status" role="status">{adminStatus}</p>}
      <div className="admin-workspace-content">
      {adminView === 'captura' && <ManualOrderCapture menu={sellingMenu} onBack={() => setAdminView('inicio')} onSaved={loadOrders} adminSession={adminSession} adminProfile={adminProfile} />}
      {adminView === 'cortes' && <AdminCuts onBack={() => setAdminView('inicio')} />}
      {adminView === 'historico' && <SalesHistory onBack={() => setAdminView('inicio')} />}
      {adminView === 'promociones' && <PromotionsPanel menu={menu} productImages={productImages} request={adminRequest} formatMoney={formatMoney} onChanged={onPromotionsChanged} />}
      {adminView === 'config' && <>
      <DiscountSettings request={adminRequest} />
      <div className="panel">
        <div className="section__heading compact"><p className="eyebrow">Negocio</p><h2>Configuración del negocio</h2></div>
        <div className="form-grid one">
          <label>Nombre<input value={business.name} onChange={(event) => setBusiness({ ...business, name: event.target.value })} /></label>
          <label>Subtítulo<input value={business.subtitle} onChange={(event) => setBusiness({ ...business, subtitle: event.target.value })} /></label>
          <label>WhatsApp con lada país<input value={business.whatsapp} onChange={(event) => setBusiness({ ...business, whatsapp: event.target.value })} /></label>
          <label>Ubicación base<input value={business.address} onChange={(event) => setBusiness({ ...business, address: event.target.value })} /></label>
          <label>Link Google Maps<input value={business.googleMapsUrl || ''} onChange={(event) => setBusiness({ ...business, googleMapsUrl: event.target.value })} /></label>
          <details className="admin-advanced"><summary>Pagos con criptomonedas</summary><div className="form-grid one">{[['cryptoBtcWallet','Wallet BTC'],['cryptoEthWallet','Wallet ETH'],['cryptoUsdtTrc20Wallet','Wallet USDT TRC20'],['cryptoNote','Nota cripto']].map(([key,label]) => <label key={key}>{label}<input value={business[key] || ''} onChange={(event) => setBusiness({ ...business, [key]: event.target.value })} /></label>)}</div></details>
          <button type="button" className="button--ghost" onClick={() => persistSettings(business)}>Guardar configuración</button>
        </div>
      </div>
      <div className="panel metrics"><p className="eyebrow">Métricas del navegador</p><div className="metric-grid"><Metric label="Visitas" value={metrics.visits} /><Metric label="Usuarios únicos" value={metrics.uniqueSessions} /><Metric label="Agregados al carrito" value={metrics.addToCart} /><Metric label="Pedidos enviados" value={metrics.orderRequests} /></div><p className="small-note">Estas métricas corresponden a este navegador.</p></div>
      </>}

      {adminView === 'inicio' && <>
      <div className="admin-overview"><div><h2>Pedidos del portal</h2><p>Revisa los pedidos nuevos y registra las ventas de mostrador.</p></div><button type="button" onClick={() => setAdminView('captura')}>Capturar pedido</button></div>
      {platformSummary && <PendingPlatformsCard summary={platformSummary} onShowDetail={() => setAdminView('cortes')} />}
      <PortalInbox onConfirmed={async () => { await loadOrders(); await loadPlatformSummary(); }} />
      </>}

      {adminView === 'categorias' && <div className="panel admin-full">
        <div className="admin-header">
          <div>
            <p className="eyebrow">Categorías</p>
            <h2>Categorías del menú</h2>
          </div>
        </div>
        <div className="category-admin-list">
          {adminCategories.map((category, categoryIndex) => (
            <div key={category.id} className="category-admin-row">
              <div className="category-order-actions">
                <button type="button" className="button--ghost" onClick={() => moveCategory(category.id, -1)} disabled={categoryIndex === 0}>Subir</button>
                <button type="button" className="button--ghost" onClick={() => moveCategory(category.id, 1)} disabled={categoryIndex === adminCategories.length - 1}>Bajar</button>
              </div>
              <span>{category.name}</span>
              <small>{category.items?.length || 0} productos · orden {Number(category.sortOrder ?? categoryIndex) + 1}</small>
              <input
                placeholder="Renombrar categoría"
                value={renameDrafts[category.id] ?? category.name}
                onChange={(event) => setRenameDrafts((current) => ({ ...current, [category.id]: event.target.value }))}
              />
              <button type="button" className="button--ghost" onClick={() => renameCategory(category.id, renameDrafts[category.id] ?? category.name)}>Renombrar</button>
              <button type="button" className="button--danger" onClick={() => deleteCategory(category.id)} disabled={(category.items?.length || 0) > 0}>Eliminar</button>
            </div>
          ))}
        </div>
        <div className="category-admin-add">
          <input placeholder="Nueva categoría (ej. Combos)" value={newCategoryName} onChange={(event) => setNewCategoryName(event.target.value)} />
          <button type="button" onClick={() => { addCategoryByName(newCategoryName); setNewCategoryName(''); }}>Agregar categoría</button>
        </div>
      </div>}

      {adminView === 'opciones' && <OptionTemplatesLibrary templates={optionTemplates} status={templatesStatus} onReload={loadOptionTemplates} onSave={saveOptionTemplate} onDelete={deleteOptionTemplate} />}

      {adminView === 'productos' && <div className="panel admin-full admin-products-panel">
        <div className="admin-header">
          <div>
            <p className="eyebrow">Productos</p>
            <h2>Productos del menú</h2>
          </div>
          <div className="admin-actions">
            <button className="button--ghost" onClick={reloadAdminMenu}>Recargar Supabase</button>
            <details className="admin-advanced"><summary>Herramientas avanzadas</summary><div className="admin-actions"><button className="button--ghost" onClick={migrateLocalMenu}>Migrar menú local a Supabase</button><button className="button--ghost" onClick={() => { setJsonDraft(JSON.stringify(menu, null, 2)); setJsonMode(!jsonMode); }}>{jsonMode ? 'Vista normal' : 'Editar JSON'}</button><button className="button--danger" onClick={resetMenu}>Reset menú</button></div></details>
          </div>
        </div>

        <p className="small-note">Fuente de productos en admin: {dataSource === 'supabase-admin' ? 'Supabase' : dataSource}. Usa Recargar Supabase para limpiar caché local y volver a leer la base.</p>

        {jsonMode ? (
          <div className="json-editor">
            <textarea value={jsonDraft} onChange={(event) => setJsonDraft(event.target.value)} />
            <button onClick={saveJsonMenu}>Guardar JSON</button>
          </div>
        ) : (
          <>
            <div className="product-admin-filters"><label>Buscar producto<input type="search" value={productSearch} onChange={(event) => setProductSearch(event.target.value)} placeholder="Escribe el nombre del producto…" /></label><label>Categoría<select value={productFilterCategory} onChange={(event) => setProductFilterCategory(event.target.value)}><option value="all">Todas las categorías</option>{adminCategories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}</select></label><span className="small-note" role="status">{filteredProductCount} resultado(s)</span></div>
            <details className="new-product-disclosure"><summary>Agregar producto</summary><div className="add-product">
              <select value={newProduct.categoryId} required onChange={(event) => setNewProduct({ ...newProduct, categoryId: event.target.value })}>
                <option value="" disabled>Elige categoría</option>
                {adminCategories.filter((category) => category.supabaseCategoryId && category.id !== 'sin-categoria' && category.active !== false).map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}
              </select>
              <input placeholder="Producto" value={newProduct.name} onChange={(event) => setNewProduct({ ...newProduct, name: event.target.value })} />
              <input placeholder="Precio" type="number" value={newProduct.price} onChange={(event) => setNewProduct({ ...newProduct, price: event.target.value })} />
              <input placeholder="Descripción" value={newProduct.description} onChange={(event) => setNewProduct({ ...newProduct, description: event.target.value })} />
              <input placeholder="Ingredientes separados por coma" value={newProduct.ingredients} onChange={(event) => setNewProduct({ ...newProduct, ingredients: event.target.value })} />
              <button onClick={addProduct}>Agregar</button>
            </div></details>

            {filteredProductCount === 0 && <div className="empty-state">No existen productos que coincidan con la búsqueda y categoría seleccionadas.</div>}
            {filteredProductMenu.map((category) => (
              <div key={category.id} className="admin-category">
                <h3>{category.name}</h3>
                {category.items.map((item) => (
                  <ProductEditorDisclosure key={productImageKey(item) || item.id} item={item}>
                  <AdminProductEditor
                    key={productImageKey(item) || item.id}
                    item={item}
                    category={category}
                    adminCategories={adminCategories}
                    productImages={productImages}
                    optionTemplates={optionTemplates}
                    onTemplatesChanged={async () => { await loadOptionTemplates(); await reloadAdminMenu(); }}

                    persistProduct={persistProduct}
                    deleteItem={deleteItem}
                    refreshProductImages={refreshProductImages}
                    productImagesError={productImagesError}
                  />
                  </ProductEditorDisclosure>
                ))}
              </div>
            ))}
          </>
        )}
      </div>}
      </div>
    </section>
  );
}

function ProductEditorDisclosure({ item, children }) {
  const [open, setOpen] = useState(false);
  return <details className="product-editor-disclosure" open={open} onToggle={(event) => setOpen(event.currentTarget.open)}><summary><span><strong>{item.name}</strong><small>{item.available === false ? 'Agotado' : 'Disponible'} · Editar producto</small></span><b>{formatMoney(getEffectivePrice(item))}</b></summary>{open && children}</details>;
}




function OptionTemplatesLibrary({ templates, status, onReload, onSave, onDelete }) {
  const blank = () => ({ id: '', name: '', selectionType: 'single', minSelect: 0, maxSelect: 1, required: false, active: true, items: [] });
  const [draft, setDraft] = useState(blank());
  const duplicateName = duplicateOptionName(draft.items || []);
  const edit = (template) => setDraft({ ...template, items: dedupeOptionList(template.items || []) });
  const patchItem = (index, patch) => setDraft((current) => ({ ...current, items: current.items.map((item, i) => i === index ? { ...item, ...patch } : item) }));
  const addItem = () => setDraft((current) => {
    if (duplicateOptionName(current.items || [])) return current;
    return { ...current, items: [...(current.items || []), { id: `new-${Date.now()}`, name: '', priceDelta: 0, sortOrder: current.items?.length || 0, active: true }] };
  });
  const removeItem = (index) => setDraft((current) => ({ ...current, items: current.items.filter((_, i) => i !== index) }));
  return <div className="panel admin-full"><div className="admin-header"><div><p className="eyebrow">Admin</p><h2>Plantillas de opciones</h2></div><div className="admin-actions"><button type="button" className="button--ghost" onClick={onReload}>Recargar</button><button type="button" onClick={() => setDraft(blank())}>Nueva plantilla</button></div></div>
    <p className="small-note">{status || 'Crea grupos globales reutilizables y asígnalos a productos sin recapturar opciones.'}</p>{duplicateName && <p className="option-error" role="alert">Esta plantilla contiene opciones duplicadas: {duplicateName}.</p>}
    <div className="option-group-editor"><div className="option-group-editor__grid">
      <label>Nombre<input value={draft.name || ''} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="Proteína" /></label>
      <label>Tipo<select value={draft.selectionType || 'single'} onChange={(e) => setDraft({ ...draft, selectionType: e.target.value, maxSelect: e.target.value === 'single' ? 1 : Math.max(1, draft.maxSelect || 1) })}><option value="single">Selección única</option><option value="multiple">Selección múltiple</option></select></label>
      <label>Mínimo<input type="number" min="0" value={draft.minSelect ?? 0} onChange={(e) => setDraft({ ...draft, minSelect: Math.max(draft.required ? 1 : 0, Number(e.target.value) || 0) })} /></label>
      <label>Máximo<input type="number" min="1" disabled={draft.selectionType !== 'multiple'} value={draft.selectionType === 'multiple' ? draft.maxSelect ?? 1 : 1} onChange={(e) => setDraft({ ...draft, maxSelect: Math.max(1, draft.minSelect || 0, Number(e.target.value) || 1) })} /></label>
      <label className="checkbox-line"><input type="checkbox" checked={draft.required === true} onChange={(e) => setDraft({ ...draft, required: e.target.checked, minSelect: e.target.checked ? Math.max(1, draft.minSelect || 0) : draft.minSelect || 0 })} />Obligatorio</label>
      <label className="checkbox-line"><input type="checkbox" checked={draft.active !== false} onChange={(e) => setDraft({ ...draft, active: e.target.checked })} />Activo</label>
    </div>{(draft.items || []).map((item, index) => <div className="option-editor" key={item.id || index}><label>Opción<input value={item.name || ''} onChange={(e) => patchItem(index, { name: e.target.value })} /></label><label>Precio extra<input type="number" step="0.01" min="0" value={item.priceDelta ?? 0} onChange={(e) => patchItem(index, { priceDelta: Math.max(0, Number(e.target.value) || 0) })} /></label><label>Orden<input type="number" value={item.sortOrder ?? index} onChange={(e) => patchItem(index, { sortOrder: Number(e.target.value) || 0 })} /></label><label className="checkbox-line"><input type="checkbox" checked={item.active !== false} onChange={(e) => patchItem(index, { active: e.target.checked })} />Activa</label><button type="button" className="button--danger" onClick={() => removeItem(index)}>Eliminar</button></div>)}
    <div className="admin-actions"><button type="button" className="button--ghost" onClick={addItem}>Agregar opción</button><button type="button" disabled={Boolean(duplicateName)} onClick={() => onSave({ ...draft, items: dedupeOptionList(draft.items || []) }, draft.id ? 'PATCH' : 'POST')}>{draft.id ? 'Guardar plantilla' : 'Crear plantilla'}</button></div></div>
    <div className="category-admin-list">{templates.map((template) => <div className="category-admin-row" key={template.id}><div><strong>{template.name}</strong><p className="small-note">Tipo: {template.selectionType === 'multiple' ? 'Selección múltiple' : 'Selección única'} · Usada en {template.usageCount || 0} productos</p><p className="small-note">Opciones: {(template.items || []).map((item) => `${item.name}${item.priceDelta ? ` +${formatMoney(item.priceDelta)}` : ''}`).join(', ') || 'Sin opciones'}</p></div><div className="admin-actions"><button type="button" className="button--ghost" onClick={() => edit(template)}>Editar</button><button type="button" className="button--ghost" onClick={() => setDraft({ ...template, id: '', name: `${template.name} copia`, items: (template.items || []).map((item) => ({ ...item, id: undefined })) })}>Duplicar</button><button type="button" className="button--danger" onClick={() => onDelete(template)}>Eliminar</button></div></div>)}</div>
  </div>;
}

function ProductOptionsAdmin({ productId, initialGroups = [], optionTemplates = [], onTemplatesChanged }) {
  const validProductId = isUuid(productId) ? productId : '';
  const [groups, setGroups] = useState(initialGroups);
  const [status, setStatus] = useState('Cargando opciones...');
  const [loadError, setLoadError] = useState('');
  const [templateId, setTemplateId] = useState('');

  async function loadOptions() {
    if (!isSupabaseConfigured) { setStatus('Opciones disponibles al configurar Supabase.'); return; }
    if (!validProductId) { setStatus('Guarda primero el producto antes de agregar opciones.'); setGroups([]); return; }
    setStatus('Cargando opciones...');
    setLoadError('');
    try {
      const [direct, templated] = await Promise.all([adminRequest('admin-product-options', { method: 'GET', body: { productId: validProductId } }), adminRequest('admin-product-option-templates', { method: 'GET', body: { productId: validProductId } })]);
      const ownNames = new Set((direct.groups || []).map((g) => String(g.name || '').trim().toLowerCase()));
      setGroups([...(direct.groups || []), ...(templated.groups || []).filter((g) => !ownNames.has(String(g.name || '').trim().toLowerCase()))]);
      const result = { groups: [...(direct.groups || []), ...(templated.groups || [])] };
      setStatus((result.groups || []).length ? 'Opciones sincronizadas.' : 'Sin grupos de opciones. Agrega el primero.');
    } catch (error) {
      setLoadError(error.message);
      setStatus('');
    }
  }

  useEffect(() => { loadOptions(); }, [validProductId]);

  async function saveOptions() {
    if (!validProductId) { setStatus('Guarda primero el producto antes de agregar opciones.'); return; }
    setStatus('Guardando opciones...');
    setLoadError('');
    try {
      const result = await adminRequest('admin-product-options', { method: 'PUT', body: { productId: validProductId, groups: ownGroups } });
      setGroups(result.groups || []);
      setStatus('Opciones guardadas en Supabase.');
    } catch (error) {
      setLoadError(error.message);
      setStatus('');
    }
  }

  const templateGroups = groups.filter((group) => group.isTemplate);
  const ownGroups = groups.filter((group) => !group.isTemplate);
  async function assignTemplate() { if (!templateId || !validProductId) return; const selectedTemplate = optionTemplates.find((template) => template.id === templateId); const sortOrder = normalizeOptionName(selectedTemplate?.name) === 'hazlo combo' ? 100 : 0; setStatus('Asignando plantilla...'); try { await adminRequest('admin-product-option-templates', { method: 'POST', body: { productId: validProductId, templateId, sortOrder } }); setTemplateId(''); await loadOptions(); await onTemplatesChanged?.(); } catch (error) { setLoadError(error.message); } }
  async function removeTemplate(group) { if (!validProductId) return; if (!confirm('¿Quitar esta plantilla del producto? La plantilla global no se elimina.')) return; try { await adminRequest('admin-product-option-templates', { method: 'DELETE', body: { productId: validProductId, templateId: group.templateId } }); await loadOptions(); await onTemplatesChanged?.(); } catch (error) { setLoadError(error.message); } }
  async function unlinkTemplate(group) { if (!validProductId) return; if (!confirm('Se copiará como grupo propio para personalizar solo este producto. ¿Continuar?')) return; try { await adminRequest('admin-product-option-templates', { method: 'PATCH', body: { productId: validProductId, templateId: group.templateId, action: 'unlink', sortOrder: group.sortOrder } }); await loadOptions(); await onTemplatesChanged?.(); } catch (error) { setLoadError(error.message); } }
  async function updateTemplateSortOrder(group, sortOrder) { if (!validProductId) return; try { await adminRequest('admin-product-option-templates', { method: 'PATCH', body: { productId: validProductId, templateId: group.templateId, action: 'sort', sortOrder } }); await loadOptions(); await onTemplatesChanged?.(); } catch (error) { setLoadError(error.message); } }
  const onChange = (nextOwnGroups) => setGroups([...templateGroups, ...nextOwnGroups]);
  const patchGroup = (index, patch) => onChange(ownGroups.map((group, i) => i === index ? { ...group, ...patch } : group));
  const removeGroup = (index) => onChange(ownGroups.filter((_, i) => i !== index));
  const addGroup = () => onChange([...ownGroups, { id: `new-group-${Date.now()}`, name: '', required: false, selectionType: 'single', minSelect: 0, maxSelect: 1, sortOrder: ownGroups.length, isActive: true, options: [] }]);
  const patchOption = (groupIndex, optionIndex, patch) => patchGroup(groupIndex, { options: ownGroups[groupIndex].options.map((option, i) => i === optionIndex ? { ...option, ...patch } : option) });
  const addOption = (groupIndex) => patchGroup(groupIndex, { options: [...(ownGroups[groupIndex].options || []), { id: `new-option-${Date.now()}`, name: '', priceDelta: 0, isActive: true, sortOrder: ownGroups[groupIndex].options?.length || 0 }] });
  const removeOption = (groupIndex, optionIndex) => patchGroup(groupIndex, { options: ownGroups[groupIndex].options.filter((_, i) => i !== optionIndex) });
  return <div className="admin-options"><div className="admin-subheader"><strong>Opciones del producto</strong><div className="admin-actions"><button type="button" className="button--ghost" onClick={loadOptions}>Recargar</button><button type="button" className="button--ghost" onClick={addGroup}>Agregar grupo</button><select value={templateId} onChange={(e) => setTemplateId(e.target.value)}><option value="">Usar plantilla</option>{optionTemplates.filter((t) => t.active !== false).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select><button type="button" className="button--ghost" onClick={assignTemplate} disabled={!templateId || !validProductId}>Asignar</button><button type="button" onClick={saveOptions} disabled={status === 'Guardando opciones...' || !validProductId}>Guardar opciones</button></div></div>
    {loadError && <p className="option-error" role="alert">Error real de Supabase: {loadError}</p>}
    {status && <p className="small-note">{status}</p>}
    {!groups.length && <button type="button" className="button--ghost" onClick={addGroup}>Agregar grupo de opciones</button>}
    {groups.filter((group) => group.isTemplate).map((group) => <div className="option-group-editor" key={group.id}><div className="admin-subheader"><strong>{group.name}</strong><span className="status">Plantilla global</span><div className="admin-actions"><button type="button" className="button--ghost" onClick={() => unlinkTemplate(group)}>Desvincular y personalizar</button><button type="button" className="button--danger" onClick={() => removeTemplate(group)}>Quitar plantilla</button></div></div><p className="small-note">Edita campos y opciones desde la biblioteca de plantillas para sincronizar todos los productos.</p><label>Orden de asignación<input type="number" value={group.sortOrder ?? 100} onChange={(e) => updateTemplateSortOrder(group, Number(e.target.value) || 0)} /></label><div className="option-chips">{(group.options || []).map((option) => <span className="option-chip" key={option.id}>{option.name}{option.priceDelta ? ` +${formatMoney(option.priceDelta)}` : ''}</span>)}</div></div>)}
    {ownGroups.map((group, groupIndex) => <div className="option-group-editor" key={group.id || groupIndex}>
      <div className="option-group-editor__grid">
        <label>Nombre del grupo<input value={group.name || ''} onChange={(e) => patchGroup(groupIndex, { name: e.target.value })} /></label>
        <label>Tipo<select value={group.selectionType || 'single'} onChange={(e) => patchGroup(groupIndex, { selectionType: e.target.value, maxSelect: e.target.value === 'single' ? 1 : Math.max(1, group.maxSelect || 1) })}><option value="single">Selección única</option><option value="multiple">Selección múltiple</option></select></label>
        <label>Mínimo<input type="number" min="0" value={group.minSelect ?? 0} onChange={(e) => patchGroup(groupIndex, { minSelect: Math.max(group.required ? 1 : 0, Number(e.target.value)) })} /></label>
        <label>Máximo<input type="number" min="1" disabled={group.selectionType !== 'multiple'} value={group.selectionType === 'multiple' ? group.maxSelect ?? 1 : 1} onChange={(e) => patchGroup(groupIndex, { maxSelect: Math.max(1, group.minSelect || 0, Number(e.target.value) || 1) })} /></label>
        <label>Orden<input type="number" value={group.sortOrder ?? groupIndex} onChange={(e) => patchGroup(groupIndex, { sortOrder: Number(e.target.value) })} /></label>
        <label className="checkbox-line"><input type="checkbox" checked={group.required === true} onChange={(e) => patchGroup(groupIndex, { required: e.target.checked, minSelect: e.target.checked ? Math.max(1, group.minSelect || 0) : group.minSelect || 0 })} />Obligatorio</label>
        <label className="checkbox-line"><input type="checkbox" checked={group.isActive !== false} onChange={(e) => patchGroup(groupIndex, { isActive: e.target.checked })} />Activo</label>
        <button type="button" className="button--danger" onClick={() => removeGroup(groupIndex)}>Eliminar grupo</button>
      </div>
      {(group.options || []).map((option, optionIndex) => <div className="option-editor" key={option.id || optionIndex}>
        <label>Opción<input value={option.name || ''} onChange={(e) => patchOption(groupIndex, optionIndex, { name: e.target.value })} /></label>
        <label>Precio extra<input type="number" step="0.01" value={option.priceDelta ?? 0} min="0" onChange={(e) => patchOption(groupIndex, optionIndex, { priceDelta: Math.max(0, Number(e.target.value) || 0) })} /></label>
        <label>Orden<input type="number" value={option.sortOrder ?? optionIndex} onChange={(e) => patchOption(groupIndex, optionIndex, { sortOrder: Number(e.target.value) })} /></label>
        <label className="checkbox-line"><input type="checkbox" checked={option.isActive !== false} onChange={(e) => patchOption(groupIndex, optionIndex, { isActive: e.target.checked })} />Activa</label>
        <button type="button" className="button--danger" onClick={() => removeOption(groupIndex, optionIndex)}>Eliminar</button>
      </div>)}
      <button type="button" className="button--ghost" onClick={() => addOption(groupIndex)}>Agregar opción</button>
    </div>)}
  </div>;
}

function AdminProductEditor({ item, category, adminCategories, productImages, optionTemplates, onTemplatesChanged, persistProduct, deleteItem, refreshProductImages, productImagesError }) {
  const [draft, setDraft] = useState(() => ({ ...item, categoryId: category.id === 'sin-categoria' ? '' : category.id, newIngredientName: '', newIngredientRemovable: true }));
  const [saveStatus, setSaveStatus] = useState('');
  const newIngredientRef = React.useRef(null);
  const itemKey = productImageKey(item) || item.id;

  useEffect(() => {
    setDraft((current) => current?.id === item.id
      ? { ...item, categoryId: current.categoryId || (category.id === 'sin-categoria' ? '' : category.id), newIngredientName: current.newIngredientName || '', newIngredientRemovable: current.newIngredientRemovable ?? true }
      : { ...item, categoryId: category.id === 'sin-categoria' ? '' : category.id, newIngredientName: '', newIngredientRemovable: true });
  }, [item, category.id]);

  function patchDraft(patch) {
    setDraft((current) => ({ ...current, ...patch }));
    setSaveStatus('Cambios sin guardar');
  }

  function patchIngredient(index, patch) {
    setDraft((current) => ({
      ...current,
      ingredients: normalizeIngredients(current.ingredients).map((ingredient, ingredientIndex) => ingredientIndex === index ? { ...ingredient, ...patch } : ingredient)
    }));
    setSaveStatus('Cambios sin guardar');
  }

  function removeIngredient(index) {
    setDraft((current) => ({
      ...current,
      ingredients: normalizeIngredients(current.ingredients).filter((_, ingredientIndex) => ingredientIndex !== index)
    }));
    setSaveStatus('Cambios sin guardar');
  }

  function addDraftIngredient() {
    const name = String(draft.newIngredientName || '').trim();
    if (!name) return;
    setDraft((current) => ({
      ...current,
      ingredients: [...normalizeIngredients(current.ingredients), { name, removable: current.newIngredientRemovable !== false }],
      newIngredientName: ''
    }));
    setSaveStatus('Cambios sin guardar');
    window.setTimeout(() => newIngredientRef.current?.focus(), 0);
  }

  function openIngredientInput() {
    setDraft((current) => ({ ...current, newIngredientName: current.newIngredientName || '', newIngredientRemovable: current.newIngredientRemovable ?? true }));
    window.setTimeout(() => newIngredientRef.current?.focus(), 0);
  }

  async function saveProduct() {
    const targetCategory = adminCategories.find((categoryOption) => categoryOption.id === draft.categoryId);
    if (!targetCategory?.supabaseCategoryId) { setSaveStatus('Elige una categoría válida.'); return; }
    const productToSave = {
      ...draft,
      discountActive: draft.discountActive === true,
      discount_active: draft.discountActive === true,
      discountPrice: parseOptionalNumber(draft.discountPrice),
      discount_price: parseOptionalNumber(draft.discountPrice),
      price: parseOptionalNumber(draft.price),
      cost: parseOptionalNumber(draft.cost),
      ingredients: normalizeIngredients(draft.ingredients),
      optionGroupsLoaded: draft.optionGroupsLoaded !== false,
      optionGroups: draft.optionGroups || [],
      categoryId: targetCategory.supabaseCategoryId,
      category_id: targetCategory.supabaseCategoryId
    };
    console.log('Guardando descuento', productToSave.name, {
      price: productToSave.price,
      discount_price: productToSave.discount_price,
      discount_active: productToSave.discount_active
    });
    setSaveStatus('Guardando...');
    try {
      await persistProduct(targetCategory, productToSave, 'PATCH');
      setSaveStatus('Producto guardado');
    } catch (error) {
      setSaveStatus(error.message || 'Error al guardar producto.');
    }
  }

  return (
    <div className="admin-product-editor">
      <div className="admin-product-editor__grid">
        <label>
          Nombre
          <input value={draft.name || ''} onChange={(event) => patchDraft({ name: event.target.value })} />
        </label>
        <label>
          Costo
          <input type="number" step="0.01" value={adminNumberInputValue(draft.cost)} placeholder="Costo total interno" onChange={(event) => patchDraft({ cost: parseOptionalNumber(event.target.value) })} />
        </label>
        <label>
          Precio normal
          <input type="number" step="0.01" value={draft.price ?? ''} placeholder="Precio normal" onChange={(event) => patchDraft({ price: parseOptionalNumber(event.target.value) })} />
        </label>
        <label>
          Precio con descuento
          <input type="number" step="0.01" value={draft.discountPrice ?? ''} placeholder="Precio descuento" onChange={(event) => patchDraft({ discountPrice: parseOptionalNumber(event.target.value) })} />
        </label>
        <label className="checkbox-line admin-discount-toggle">
          <input type="checkbox" checked={isDiscountActive(draft)} onChange={(event) => patchDraft({ discountActive: event.target.checked, discount_active: event.target.checked })} />
          Descuento activo
        </label>
        <label>
          Categoría
          <select value={draft.categoryId || ''} required onChange={(event) => patchDraft({ categoryId: event.target.value })}>
            <option value="" disabled>Elige categoría</option>
            {adminCategories.filter((categoryOption) => categoryOption.supabaseCategoryId && categoryOption.id !== 'sin-categoria' && categoryOption.active !== false).map((categoryOption) => <option key={categoryOption.id} value={categoryOption.id}>{categoryOption.name}</option>)}
          </select>
        </label>
        <div className="admin-image-slot">
          <ProductImageManager
            item={draft}
            category={category}
            images={productImages[itemKey] || []}

            onSaveProduct={persistProduct}
            refreshProductImages={refreshProductImages}
            productImagesError={productImagesError}
          />
        </div>
      </div>

      <ProductProfitSummary item={draft} />

      <label>
        Descripción
        <textarea value={draft.description || ''} onChange={(event) => patchDraft({ description: event.target.value })} />
      </label>

      <div className="admin-ingredients">
        <div className="admin-subheader">
          <strong>Ingredientes</strong>
          <button type="button" className="button--ghost" onClick={openIngredientInput}>Agregar ingrediente</button>
        </div>
        {normalizeIngredients(draft.ingredients).length === 0 && <p className="small-note">Sin ingredientes capturados.</p>}
        {normalizeIngredients(draft.ingredients).map((ingredient, ingredientIndex) => (
          <div key={`${draft.id}-${ingredientIndex}-${ingredient.name}`} className="ingredient-editor">
            <label>
              Ingrediente
              <input value={ingredient.name} onChange={(event) => patchIngredient(ingredientIndex, { name: event.target.value })} placeholder="huevo" />
            </label>
            <label className="checkbox-line">
              <input type="checkbox" checked={ingredient.removable} onChange={(event) => patchIngredient(ingredientIndex, { removable: event.target.checked })} />
              Cliente puede quitarlo
            </label>
            <button type="button" className="button--danger" onClick={() => removeIngredient(ingredientIndex)}>Eliminar</button>
          </div>
        ))}
        <div className="ingredient-editor ingredient-editor--new">
          <label>
            Nuevo ingrediente
            <input
              ref={newIngredientRef}
              value={draft.newIngredientName || ''}
              onChange={(event) => patchDraft({ newIngredientName: event.target.value })}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  addDraftIngredient();
                }
              }}
              placeholder="Escribe ingrediente y Enter"
            />
          </label>
          <label className="checkbox-line">
            <input type="checkbox" checked={draft.newIngredientRemovable !== false} onChange={(event) => patchDraft({ newIngredientRemovable: event.target.checked })} />
            Cliente puede quitarlo
          </label>
          <button type="button" className="button--ghost" onClick={addDraftIngredient}>Agregar</button>
        </div>
      </div>

      <ProductOptionsAdmin productId={isUuid(draft.supabaseProductId || draft.id) ? (draft.supabaseProductId || draft.id) : ''} initialGroups={draft.optionGroups || []} optionTemplates={optionTemplates} onTemplatesChanged={onTemplatesChanged} />

      <div className="admin-product-editor__actions">
        <button className={draft.available !== false ? 'status status--ok' : 'status status--off'} onClick={() => patchDraft({ available: draft.available === false })}>
          {draft.available !== false ? 'Disponible' : 'Agotado'}
        </button>
        <button type="button" onClick={saveProduct} disabled={saveStatus === 'Guardando...'}>{saveStatus === 'Guardando...' ? 'Guardando...' : 'Guardar producto'}</button>
        <button className="button--danger" onClick={() => deleteItem(category.id, item.id)}>Quitar producto</button>
        {saveStatus && <span className="small-note">{saveStatus}</span>}
      </div>
    </div>
  );
}

function ProductProfitSummary({ item }) {
  const metrics = productProfitMetrics(item);
  return (
    <div className="profit-summary">
      <div><span>Utilidad normal</span><strong>{metrics.normalProfit === null ? '—' : formatMoney(metrics.normalProfit)}</strong></div>
      <div><span>Margen normal</span><strong>{formatPercent(metrics.normalMargin)}</strong></div>
      <div><span>Utilidad con descuento</span><strong>{metrics.discountProfit === null ? '—' : formatMoney(metrics.discountProfit)}</strong></div>
      <div><span>Margen con descuento</span><strong>{formatPercent(metrics.discountMargin)}</strong></div>
    </div>
  );
}


function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || '').replace(/^data:[^;]+;base64,/, ''));
    reader.onerror = () => reject(new Error('No se pudo leer la imagen seleccionada.'));
    reader.readAsDataURL(file);
  });
}

function ProductImageManager({ item, category, images, onSaveProduct, refreshProductImages, productImagesError }) {
  const [uploading, setUploading] = useState(false);
  const [message, setMessage] = useState('');
  const productId = productImageKey(item);
  const isSavedInSupabase = isSupabaseBackedProduct(item);
  const remainingSlots = Math.max(0, 5 - images.length);

  async function uploadFiles(event) {
    const files = Array.from(event.target.files || []).slice(0, remainingSlots);
    if (!files.length) return;
    if (!isSupabaseConfigured) {
      setMessage('Configura Supabase para subir imágenes.');
      event.target.value = '';
      return;
    }
    if (!isSavedInSupabase || !productId) {
      setMessage('Primero guarda este producto en Supabase.');
      event.target.value = '';
      return;
    }
    setUploading(true);
    setMessage('');
    try {
      for (const [fileIndex, file] of files.entries()) {
        if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
          throw new Error(`${file.name}: solo se aceptan imágenes jpeg, png o webp.`);
        }
        if (file.size > 2 * 1024 * 1024) {
          throw new Error(`${file.name}: la imagen excede 2 MB.`);
        }

        setMessage(`Subiendo ${file.name}...`);
        const base64 = await fileToBase64(file);
        await adminRequest('upload-product-image', {
          method: 'POST',
          body: {
            productId,
            fileName: file.name,
            mimeType: file.type,
            base64,
            sortOrder: images.length + fileIndex
          }
        });
      }
      await refreshProductImages();
      setMessage('Imagen subida a Supabase.');
    } catch (error) {
      setMessage(error.message);
    } finally {
      setUploading(false);
      event.target.value = '';
    }
  }

  async function saveProductInSupabase() {
    if (!isSupabaseConfigured) {
      setMessage('Configura Supabase para subir imágenes.');
      return;
    }
    setUploading(true);
    setMessage('Guardando producto en Supabase...');
    try {
      await onSaveProduct(category, item, 'POST');
      setMessage('Producto guardado en Supabase. Ya puedes subir imágenes.');
    } catch (error) {
      setMessage(error.message || 'No se pudo guardar el producto en Supabase.');
    } finally {
      setUploading(false);
    }
  }

  async function deleteImage(image) {
    if (!confirm('¿Eliminar esta imagen del producto?')) return;
    setUploading(true);
    setMessage('');
    try {
      const result = await adminRequest('upload-product-image', {
        method: 'DELETE',
        body: {
          id: image.id,
          storage_path: image.storage_path
        }
      });
      await refreshProductImages();
      setMessage(result.warning || 'Imagen eliminada.');
    } catch (error) {
      setMessage(error.message);
    } finally {
      setUploading(false);
    }
  }

  return (
    <div className="product-image-manager">
      <div className="admin-subheader">
        <strong>Imágenes Supabase</strong>
        <span className="small-note">{images.length}/5</span>
      </div>
      {productImagesError && <p className="small-note warning-note">{productImagesError}</p>}
      {!isSupabaseConfigured && <p className="small-note warning-note">Configura Supabase para subir imágenes.</p>}
      {isSupabaseConfigured && !isSavedInSupabase && (
        <div className="supabase-save-notice">
          <p className="small-note warning-note">Este producto todavía no está guardado en Supabase.</p>
          <button type="button" className="button--ghost" onClick={saveProductInSupabase} disabled={uploading}>Guardar en Supabase</button>
        </div>
      )}
      <div className="admin-image-preview-list">
        {images.length === 0 && <div className="admin-image-empty">Sin imágenes en Supabase</div>}
        {images.map((image) => (
          <div key={image.id} className="admin-image-preview">
            <img src={image.image_url} alt={item.name} />
            <button type="button" className="button--danger" onClick={() => deleteImage(image)} disabled={uploading}>Eliminar</button>
          </div>
        ))}
      </div>
      <label className="file-picker">
        Subir imágenes (jpeg/png/webp, máx. 2 MB c/u)
        <input type="file" accept="image/png,image/jpeg,image/webp" multiple disabled={uploading || remainingSlots === 0 || !isSupabaseConfigured || !isSavedInSupabase} onChange={uploadFiles} />
      </label>
      {remainingSlots === 0 && <p className="small-note">Máximo 5 imágenes por producto.</p>}
      {uploading && <p className="small-note">Procesando imagen...</p>}
      {message && <p className="small-note">{message}</p>}
    </div>
  );
}

function Metric({ label, value }) {
  return (
    <div className="metric-card">
      <span>{label}</span>
      <strong>{value || 0}</strong>
    </div>
  );
}


function SocialLinks({ business, className = '' }) {
  const links = businessSocialLinks(business);
  return (
    <div className={`social-links ${className}`} aria-label="Redes sociales de El Punto">
      <a className="social-link" href={links.facebook} target="_blank" rel="noopener noreferrer" aria-label="Facebook de El Punto">
        <span aria-hidden="true">f</span>
        Facebook
      </a>
      <a className="social-link" href={links.instagram} target="_blank" rel="noopener noreferrer" aria-label="Instagram de El Punto">
        <span aria-hidden="true">◎</span>
        Instagram
      </a>
    </div>
  );
}

function Footer({ business }) {
  return (
    <footer>
      <strong>{business.name}</strong>
      <span>{business.subtitle}</span>
      <span>{BUSINESS_ADDRESS_FOOTER}</span>
      <a href={BUSINESS_PHONE_TEL}>Tel. {BUSINESS_PHONE_DISPLAY}</a><a href={`${BUSINESS_WHATSAPP_URL}?text=${encodeURIComponent(WHATSAPP_GREETING)}`}>WhatsApp</a>
      <SocialLinks business={business} className="footer-social-links" />
    </footer>
  );
}

createRoot(document.getElementById('root')).render(<App />);

