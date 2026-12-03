import React, { useEffect, useMemo, useState } from 'react';
import { comboImages } from '../lib/productImages.js';

export default function ComboImageEditor({ form, products, files, removedSlots, onFiles, onRemovedSlots, busy }) {
  const [error, setError] = useState('');
  const pending = useMemo(() => files.map((file) => ({ file, url: URL.createObjectURL(file) })), [files]);
  useEffect(() => () => pending.forEach(({ url }) => URL.revokeObjectURL(url)), [pending]);
  const saved = (form.images || []).filter((image) => !removedSlots.includes(image.slot));
  const automatic = comboImages({ ...form, images: [] }, products);
  const count = saved.length + files.length;
  function choose(event) {
    const chosen = Array.from(event.target.files || []); event.target.value = ''; setError('');
    if (!chosen.length) return;
    if (count + chosen.length > 5) { setError('Puedes agregar hasta 5 fotos propias por combo.'); return; }
    if (chosen.some((file) => !['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size <= 0 || file.size > 2 * 1024 * 1024)) { setError('Elige fotos JPEG, PNG o WebP de hasta 2 MB cada una.'); return; }
    onFiles([...files, ...chosen]);
  }
  return <fieldset className="combo-image-editor" disabled={busy || !!form.images_error}>
    <legend>Fotos del combo</legend>
    {form.images_error && <p role="alert">{form.images_error}</p>}
    <p className="small-note">Sin fotos propias, el carrusel muestra las fotos de los productos incluidos. Las fotos propias reemplazan ese carrusel solo para este combo.</p>
    <div className="admin-subheader"><strong>{count ? 'Fotos propias' : 'Fotos de los productos'}</strong><span className="small-note">{count ? `${count}/5` : `${automatic.length} foto(s)`}</span></div>
    <div className="combo-image-preview-list">
      {count ? <>
        {saved.map((image) => <div className="admin-image-preview" key={image.slot}><img src={image.image_url} alt={`Foto propia ${image.slot + 1}`} /><button type="button" className="button--ghost" onClick={() => onRemovedSlots([...removedSlots, image.slot])}>Quitar foto</button></div>)}
        {pending.map(({ file, url }, index) => <div className="admin-image-preview" key={url}><img src={url} alt={file.name} /><small>Pendiente de guardar</small><button type="button" className="button--ghost" onClick={() => onFiles(files.filter((_, position) => position !== index))}>Quitar foto</button></div>)}
      </> : automatic.map((image) => <div className="admin-image-preview" key={image.image_url}><img src={image.image_url} alt={image.alt || form.name || 'Producto incluido'} /><small>{image.alt}</small></div>)}
      {!count && !automatic.length && <p className="small-note">Los productos seleccionados todavía no tienen fotos. Puedes subir fotos propias aquí.</p>}
    </div>
    <label className="file-picker">Agregar fotos propias · JPEG, PNG o WebP · hasta 2 MB cada una<input type="file" accept="image/jpeg,image/png,image/webp" multiple disabled={count >= 5} onChange={choose} /></label>
    {count > 0 && <button type="button" className="button--ghost" onClick={() => { onFiles([]); onRemovedSlots((form.images || []).map((image) => image.slot)); }}>Usar fotos de los productos</button>}
    <p className="small-note">Las fotos se actualizan al guardar la promoción.</p>
    {error && <p role="alert">{error}</p>}
  </fieldset>;
}
