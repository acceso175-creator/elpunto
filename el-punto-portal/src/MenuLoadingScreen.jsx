import React from 'react';

export default function MenuLoadingScreen({ error, onRetry, onWhatsApp }) {
  return <main className="menu-loading-screen" aria-busy={!error}>
    <div className="menu-loading-content"><p className="menu-loading-brand">El Punto<span>Food To Go</span></p>
      {!error ? <div role="status" aria-live="polite"><span className="menu-loading-spinner" aria-hidden="true" /><h1>Preparando el menú</h1><p>Un momento, estamos cargando los productos y promociones.</p></div> : <div role="alert"><h1>No pudimos cargar el menú</h1><p>{error}</p><div className="menu-loading-actions"><button type="button" onClick={onRetry}>Volver a intentar</button><button type="button" className="button--ghost" onClick={onWhatsApp}>Pedir por WhatsApp</button></div></div>}
    </div>
  </main>;
}
