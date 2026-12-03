import React, { useEffect, useRef, useState } from 'react';
import { percentagePromotionPrice } from '../lib/promotions.js';

export default function PromotionDiscountDialog({ conflicts, conflictToken, promotion, busy, error, formatMoney, onApply, onCancel }) {
  const dialog = useRef(null), [mode, setMode] = useState('');
  useEffect(() => { dialog.current?.showModal(); return () => dialog.current?.close(); }, []);
  useEffect(() => { setMode(''); }, [conflictToken]);
  return <dialog ref={dialog} className="promotion-conflict-dialog" aria-labelledby="promotion-conflict-title" aria-describedby="promotion-conflict-description" onCancel={(event) => { event.preventDefault(); if (!busy) onCancel(); }}>
    <h2 id="promotion-conflict-title">Estos productos ya tienen descuento</h2>
    <p id="promotion-conflict-description">Elige cómo aplicar “{promotion.name}” ({promotion.percentage}%). El descuento anterior volverá automáticamente cuando termine o pauses la promoción.</p>
    <fieldset className="promotion-discount-choices" disabled={busy}><legend>Cómo aplicar la promoción</legend>
      <label className={mode === 'replace' ? 'promotion-discount-choice selected' : 'promotion-discount-choice'}><input type="radio" name="promotion-discount-mode" value="replace" checked={mode === 'replace'} onChange={() => setMode('replace')} /><span><strong>Quitar descuento y aplicar promo</strong><small>Durante la promoción se usa el precio normal como base.</small></span></label>
      <label className={mode === 'stack' ? 'promotion-discount-choice selected' : 'promotion-discount-choice'}><input type="radio" name="promotion-discount-mode" value="stack" checked={mode === 'stack'} onChange={() => setMode('stack')} /><span><strong>Aplicar promo sobre el descuento</strong><small>Se aplica un descuento adicional al precio ya rebajado.</small></span></label>
    </fieldset>
    <div className="promotion-conflict-products">{conflicts.map((product) => <article key={product.id}><h3>{product.name}</h3><dl><div><dt>Precio actual</dt><dd>{formatMoney(product.discount_price)}</dd></div><div><dt>Solo promo</dt><dd>{formatMoney(percentagePromotionPrice(product, promotion.percentage, 'replace'))}</dd></div><div><dt>Promo sobre descuento</dt><dd>{formatMoney(percentagePromotionPrice({ ...product, discount_active: true }, promotion.percentage, 'stack'))}</dd></div></dl></article>)}</div>
    {error && <p className="option-error" role="alert">{error}</p>}
    <div className="promotion-conflict-actions"><button type="button" className="button--ghost" disabled={busy} onClick={onCancel}>Cancelar</button><button type="button" disabled={busy || !mode} onClick={() => onApply(mode)}>{busy ? 'Aplicando…' : 'Aplicar promoción'}</button></div>
  </dialog>;
}
