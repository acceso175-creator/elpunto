import React, { useEffect, useState } from 'react';

export default function DiscountSettings({ request }) {
  const [policy, setPolicy] = useState(null), [value, setValue] = useState(''), [message, setMessage] = useState('Cargando límite…'), [busy, setBusy] = useState(false);
  useEffect(() => { let active = true; request('admin-discount-settings', { method: 'GET' }).then((result) => { if (active) { setPolicy(result); setValue(String(result.maxDiscountPercent)); setMessage(result.configured ? '' : 'Activa promociones y descuentos en Supabase para guardar el límite. Límite inicial: 20%.'); } }).catch((error) => { if (active) setMessage(error.message); }); return () => { active = false; }; }, []);
  async function save(event) {
    event.preventDefault(); if (busy) return;
    setBusy(true);
    try { const result = await request('admin-discount-settings', { method: 'PATCH', body: { maxDiscountPercent: Number(value) } }); setPolicy(result); setMessage(`Límite guardado: ${result.maxDiscountPercent}%.`); }
    catch (error) { setMessage(error.message); }
    finally { setBusy(false); }
  }
  return <form className="panel discount-settings" onSubmit={save}><p className="eyebrow">Descuentos manuales</p><h2>Límite permitido</h2><p>Define cuánto se puede descontar al capturar o editar un ticket.</p><label>Máximo de descuento (%)<input type="number" min="0" max="100" step="1" required disabled={!policy?.canManage || busy} value={value} onChange={(event) => setValue(event.target.value)} /></label><p className="small-note">20 permite descuentos de hasta 20%. Cero los desactiva; 100 permite cortesías completas. Las promociones programadas se administran por separado.</p><button type="submit" disabled={!policy?.canManage || busy}>{busy ? 'Guardando…' : 'Guardar límite'}</button>{message && <p role="status">{message}</p>}</form>;
}
