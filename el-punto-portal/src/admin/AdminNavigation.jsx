import React, { useEffect, useRef } from 'react';

export const ADMIN_VIEWS = [['inicio','Pedidos'],['captura','Capturar pedido'],['cortes','Corte'],['historico','Histórico'],['productos','Productos'],['promociones','Promociones'],['categorias','Categorías'],['opciones','Opciones'],['config','Configuración']];

export default function AdminNavigation({ view, onChange, onHeightChange }) {
  const container = useRef(null);
  useEffect(() => {
    const measure = () => onHeightChange?.(Math.ceil(container.current?.getBoundingClientRect().height || 68));
    measure();
    if (typeof ResizeObserver === 'undefined') { window.addEventListener('resize', measure); return () => window.removeEventListener('resize', measure); }
    const observer = new ResizeObserver(measure); observer.observe(container.current);
    return () => observer.disconnect();
  }, [onHeightChange]);
  return <div ref={container} className="admin-navigation-shell">
    <nav className="admin-navigation" aria-label="Secciones de administración">{ADMIN_VIEWS.map(([id,label]) => <button type="button" key={id} aria-current={view === id ? 'page' : undefined} className={view === id ? 'admin-navigation-active' : 'button--ghost'} onClick={() => onChange(id)}>{label}</button>)}</nav>
    <nav className="admin-mobile-navigation" aria-label="Navegación móvil del administrador"><label>Sección<select value={view} onChange={(event) => onChange(event.target.value)}>{ADMIN_VIEWS.map(([id,label]) => <option key={id} value={id}>{label}</option>)}</select></label><button type="button" onClick={() => onChange(view === 'captura' ? 'inicio' : 'captura')}>{view === 'captura' ? 'Ver pedidos' : '+ Pedido'}</button></nav>
  </div>;
}
