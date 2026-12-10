import React, { useEffect, useState } from 'react';
import { chihuahuaDateTimeInput, chihuahuaDateTimeISO, promotionState } from '../lib/promotions.js';
import PromotionDiscountDialog from './PromotionDiscountDialog.jsx';
import ComboImageEditor from './ComboImageEditor.jsx';
import { savePromotionImages } from '../lib/promotionImageUpload.js';

const statusLabels = { active: 'Activa', scheduled: 'Programada', expired: 'Finalizada', paused: 'Pausada', invalid: 'Revisar fechas' };
const emptyForm = () => ({ name: '', kind: 'percentage', enabled: true, show_countdown: false, start: chihuahuaDateTimeInput(), end: chihuahuaDateTimeInput(Date.now() + 86400000), percentage: '10', product_ids: [], combo_items: [], combo_price: '' });
const displayDate = (value) => new Date(value).toLocaleString('es-MX', { timeZone: 'America/Chihuahua', dateStyle: 'medium', timeStyle: 'short' });

export default function PromotionsPanel({ menu, productImages = {}, request, formatMoney, onChanged }) {
  const [promotions, setPromotions] = useState([]), [form, setForm] = useState(null);
  const [search, setSearch] = useState(''), [message, setMessage] = useState('Cargando promociones…'), [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now());
  const [pendingConflict, setPendingConflict] = useState(null);
  const [imageFiles, setImageFiles] = useState([]), [removedImageSlots, setRemovedImageSlots] = useState([]);
  const products = menu.flatMap((category) => category.items.map((item) => ({ ...item, images: productImages[item.supabaseProductId || item.id] ?? item.images, categoryName: category.name }))).filter((item) => /^[a-f0-9-]{36}$/i.test(item.supabaseProductId || item.id) && Number(item.price) > 0);
  async function load() {
    try { const data = await request('admin-promotions', { method: 'GET' }); setPromotions(data.promotions || []); setMessage(''); }
    catch (error) { setMessage(error.message); }
  }
  useEffect(() => { load(); const timer = setInterval(() => setNow(Date.now()), 30000); return () => clearInterval(timer); }, []);
  const patch = (values) => setForm((current) => ({ ...current, ...values }));
  function edit(promo) { setForm({ ...promo, start: chihuahuaDateTimeInput(promo.starts_at), end: chihuahuaDateTimeInput(promo.ends_at), percentage: promo.percentage ?? '10', combo_price: promo.combo_price ?? '' }); setImageFiles([]); setRemovedImageSlots([]); setSearch(''); setMessage(''); }
  async function persist(method, body, closeForm = false, gallery = null) {
    if (busy) return;
    setBusy(true); setMessage('Guardando promoción…');
    try {
      const result = await request('admin-promotions', { method, body });
      if (gallery) {
        // Keep the created ID even if one of the image uploads fails.
        setForm((current) => ({ ...current, id: result.promotion.id }));
        try {
          await savePromotionImages({ request, promotionId: result.promotion.id, ...gallery,
            onRemoved: (slot, images) => { setRemovedImageSlots((current) => current.filter((value) => value !== slot)); setForm((current) => ({ ...current, images })); },
            onUploaded: (file, images) => { setImageFiles((current) => current.filter((value) => value !== file)); setForm((current) => ({ ...current, images })); }
          });
        } catch (error) {
          await load();
          try { await onChanged?.(); } catch { /* A later refresh still loads saved images. */ }
          setMessage(`El combo se guardó, pero faltan cambios en las fotos: ${error.message} Vuelve a guardar para reintentar lo pendiente.`);
          return;
        }
      }
      setPendingConflict(null); await load(); if (closeForm) setForm(null);
      if (closeForm) { setImageFiles([]); setRemovedImageSlots([]); }
      setMessage(body.action === 'countdown' ? 'Preferencia del contador guardada.' : 'Promoción guardada. Se activa y termina en las fechas indicadas.');
      try { await onChanged?.(); } catch { setMessage('Promoción guardada. Recarga el menú para ver el cambio.'); }
    } catch (error) {
      if (error.code === 'PROMOTION_DISCOUNT_CONFLICT') {
        setPendingConflict({ method, body, closeForm, conflicts: error.conflicts, conflictToken: error.conflictToken, promotion: error.promotion });
        setMessage(pendingConflict ? 'Los precios cambiaron. Revisa de nuevo los importes antes de aplicar.' : '');
      } else setMessage(error.message);
    }
    finally { setBusy(false); }
  }
  function save(event) {
    event.preventDefault();
    try { const body = { ...form, starts_at: chihuahuaDateTimeISO(form.start), ends_at: chihuahuaDateTimeISO(form.end) }; persist(form.id ? 'PATCH' : 'POST', body, true, form.kind === 'combo' && (imageFiles.length || removedImageSlots.length) ? { files: [...imageFiles], removedSlots: [...removedImageSlots] } : null); }
    catch (error) { setMessage(error.message); }
  }
  async function toggle(promo) {
    await persist('PATCH', { id: promo.id, action: 'toggle', enabled: !promo.enabled });
  }
  const selectedIds = form?.kind === 'combo' ? form.combo_items.map((item) => item.product_id) : form?.product_ids || [];
  const regular = (form?.combo_items || []).reduce((sum, part) => sum + Number(products.find((item) => (item.supabaseProductId || item.id) === part.product_id)?.price || 0) * part.quantity, 0);
  return <div className="panel admin-full promotions-panel">
    <div className="admin-header"><div><p className="eyebrow">Promociones</p><h2>Descuentos y combos</h2><p className="small-note">Programa el inicio y el fin en hora de Chihuahua.</p></div><button type="button" disabled={busy} onClick={() => { setForm(emptyForm()); setImageFiles([]); setRemovedImageSlots([]); setSearch(''); setMessage(''); }}>Nueva promoción</button></div>
    {form && <form className="promotion-form" onSubmit={save}>
      <h3>{form.id ? 'Editar promoción' : 'Nueva promoción'}</h3>
      <fieldset className="promotion-fields" disabled={busy}>
      <div className="form-grid"><label>Nombre<input required maxLength={100} value={form.name} onChange={(event) => patch({ name: event.target.value })} placeholder="Miércoles de birria" /></label><label>Tipo<select value={form.kind} onChange={(event) => patch({ kind: event.target.value })}><option value="percentage">Descuento por porcentaje</option><option value="combo">Combo a precio fijo</option></select></label><label>Inicio · Chihuahua<input type="datetime-local" required value={form.start} onChange={(event) => patch({ start: event.target.value })} /></label><label>Fin · Chihuahua<input type="datetime-local" required min={form.start} value={form.end} onChange={(event) => patch({ end: event.target.value })} /></label></div>
      {form.kind === 'percentage' ? <label>Descuento (%)<input type="number" min="1" max="100" step="1" required value={form.percentage} onChange={(event) => patch({ percentage: event.target.value })} /></label> : <label>Precio del combo ($)<input type="number" min="0" step="0.01" required value={form.combo_price} onChange={(event) => patch({ combo_price: event.target.value })} /><span className="small-note">Por separado: {formatMoney(regular)}. Los extras elegidos por el cliente se suman al combo.</span></label>}
      <fieldset className="promotion-products"><legend>{form.kind === 'combo' ? 'Productos incluidos' : 'Productos con descuento'} · {selectedIds.length} seleccionados</legend><input type="search" aria-label="Buscar productos de la promoción" placeholder="Buscar producto…" value={search} onChange={(event) => setSearch(event.target.value)} /><div className="promotion-product-list">{products.filter((product) => product.name.toLocaleLowerCase('es').includes(search.toLocaleLowerCase('es'))).map((product) => {
        const id = product.supabaseProductId || product.id, checked = selectedIds.includes(id);
        return <div className="promotion-product-choice" key={id}><label className="checkbox-line"><input type="checkbox" checked={checked} onChange={() => form.kind === 'combo' ? patch({ combo_items: checked ? form.combo_items.filter((part) => part.product_id !== id) : [...form.combo_items, { product_id: id, quantity: 1 }] }) : patch({ product_ids: checked ? form.product_ids.filter((value) => value !== id) : [...form.product_ids, id] })} /><span>{product.name}<small>{product.categoryName} · {formatMoney(product.price)}{product.available === false ? ' · Agotado' : ''}</small></span></label>{form.kind === 'combo' && checked && <label>Cantidad<input type="number" min="1" max="100" step="1" required value={form.combo_items.find((part) => part.product_id === id).quantity} onChange={(event) => patch({ combo_items: form.combo_items.map((part) => part.product_id === id ? { ...part, quantity: Number(event.target.value) } : part) })} /></label>}</div>;
      })}</div>{!products.length && <p>Agrega productos con precio para crear una promoción.</p>}</fieldset>
      {form.kind === 'combo' && <ComboImageEditor form={form} products={products} files={imageFiles} removedSlots={removedImageSlots} onFiles={setImageFiles} onRemovedSlots={setRemovedImageSlots} busy={busy} />}
      <label className="checkbox-line"><input type="checkbox" checked={form.enabled} onChange={(event) => patch({ enabled: event.target.checked })} />Habilitada en las fechas indicadas</label>
      {!form.id && <label className="checkbox-line">
        <input type="checkbox" checked={form.show_countdown} onChange={(event) => patch({ show_countdown: event.target.checked })} />
        Mostrar contador en el menú
      </label>}
      <p className="small-note">Si un producto ya está rebajado, antes de activar la promoción podrás elegir si reemplazar temporalmente su descuento o aplicar la promo sobre el precio rebajado. Los combos conservan su precio fijo.</p>
      <div className="admin-actions"><button type="submit" disabled={busy || !selectedIds.length}>{busy ? 'Guardando…' : 'Guardar promoción'}</button><button type="button" className="button--ghost" disabled={busy} onClick={() => setForm(null)}>Cancelar</button></div>
      </fieldset>
    </form>}
    {message && !pendingConflict && <p role="status">{message}</p>}
    {pendingConflict && <PromotionDiscountDialog {...pendingConflict} busy={busy} error={message} formatMoney={formatMoney} onCancel={() => { setPendingConflict(null); setMessage('Activación cancelada. No se aplicaron cambios.'); }} onApply={(mode) => persist(pendingConflict.method, { ...pendingConflict.body, discount_mode: mode, discount_conflict_token: pendingConflict.conflictToken }, pendingConflict.closeForm)} />}
    {!promotions.length && !form && <p className="empty-state">Crea una promoción para ofrecer descuentos o combinar productos durante un periodo.</p>}
    <div className="promotions-list">
      {promotions.map((promo) => {
        const state = promotionState(promo, now);
        return <article className="promotion-row" key={promo.id}>
          <div>
            <div className="promotion-row-heading"><h3>{promo.name}</h3><span className={`promotion-state promotion-state--${state}`}>{statusLabels[state]}</span></div>
            <p>{promo.kind === 'percentage' ? `${promo.percentage}% en ${promo.product_ids.length} producto(s)` : `${formatMoney(promo.combo_price)} · ${promo.combo_items.map((part) => `${part.quantity}× ${products.find((product) => (product.supabaseProductId || product.id) === part.product_id)?.name || 'Producto eliminado'}`).join(' + ')}`}</p>
            <small>{displayDate(promo.starts_at)} — {displayDate(promo.ends_at)} · Chihuahua</small>
            <label className="checkbox-line promotion-row__countdown">
              <input
                type="checkbox"
                checked={promo.show_countdown === true}
                disabled={busy}
                aria-label={`Mostrar contador en el menú para ${promo.name}`}
                onChange={(event) => persist('PATCH', { id: promo.id, action: 'countdown', show_countdown: event.target.checked })}
              />
              Mostrar contador en el menú
            </label>
          </div>
          <div className="admin-actions"><button type="button" className="button--ghost" disabled={busy} onClick={() => edit(promo)}>Editar</button><button type="button" className="button--ghost" disabled={busy} onClick={() => toggle(promo)}>{promo.enabled ? 'Pausar' : 'Habilitar'}</button></div>
        </article>;
      })}
    </div>
  </div>;
}
