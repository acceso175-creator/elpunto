import React, { useRef, useState } from 'react';

const portalLinks = [
  ['pedido', 'Mi pedido'],
  ['ubicacion', 'Ubicación'],
  ['cuenta', 'Club El Punto']
];

export default function StorefrontNavigation({ categories, activeCategory, activeSection, onCategorySelect, navigateTo, cartCount, cartTotalLabel }) {
  const drawer = useRef(null);
  const [open, setOpen] = useState(false);
  const [logoError, setLogoError] = useState(false);
  const cartLabel = cartCount > 0
    ? `Mi pedido, ${cartCount} ${cartCount === 1 ? 'producto' : 'productos'}, ${cartTotalLabel}`
    : 'Mi pedido';

  function openDrawer() {
    drawer.current.showModal();
    setOpen(true);
  }

  function selectCategory(categoryId) {
    drawer.current.close();
    onCategorySelect(categoryId);
  }

  function selectPage(section) {
    drawer.current.close();
    navigateTo(section);
  }

  return (
    <>
      <header className="storefront-header">
        <div className="storefront-header__inner">
          <button type="button" className="storefront-toggle" aria-controls="storefront-drawer" aria-expanded={open} aria-haspopup="dialog" onClick={openDrawer}>
            <span className="storefront-menu-icon" aria-hidden="true" />
            Menú
          </button>
          <button type="button" className="storefront-logo" onClick={() => selectCategory(null)} aria-label="El Punto, ver todo el menú">
            {logoError ? 'El Punto' : <img src="/images/logo-el-punto.png" alt="" onError={() => setLogoError(true)} />}
          </button>
          <button type="button" className="storefront-cart" onClick={() => navigateTo('pedido')} aria-label={cartLabel} aria-current={activeSection === 'pedido' ? 'page' : undefined}>
            <span className="storefront-cart-icon" aria-hidden="true" />
            <span className="storefront-cart__label">
              <span>Pedido</span>
              {cartCount > 0 && <small>{cartTotalLabel}</small>}
            </span>
            {cartCount > 0 && <span className="storefront-cart__count">{cartCount}</span>}
          </button>
        </div>
      </header>

      <dialog
        ref={drawer}
        id="storefront-drawer"
        className="storefront-drawer"
        aria-labelledby="storefront-drawer-title"
        onClose={() => setOpen(false)}
        onClick={(event) => { if (event.target === event.currentTarget) event.currentTarget.close(); }}
      >
        <div className="storefront-drawer__heading">
          <h2 id="storefront-drawer-title">Menú</h2>
          <button type="button" className="storefront-drawer__close" onClick={() => drawer.current.close()} aria-label="Cerrar menú">×</button>
        </div>
        <nav className="storefront-drawer__nav" aria-label="Navegación del portal">
          <h3>Categorías</h3>
          {[{ id: null, name: 'Todo el menú' }, ...categories].map(({ id, name }) => (
            <button
              key={id ?? 'menu-completo'}
              type="button"
              className="storefront-drawer__link"
              aria-current={activeSection === 'menu' && activeCategory === id ? 'true' : undefined}
              onClick={() => selectCategory(id)}
            >
              {name}
            </button>
          ))}
          <div className="storefront-drawer__pages">
            {portalLinks.map(([section, label]) => (
              <button
                key={section}
                type="button"
                className="storefront-drawer__link"
                aria-current={activeSection === section ? 'page' : undefined}
                onClick={() => selectPage(section)}
              >
                {label}
              </button>
            ))}
          </div>
        </nav>
      </dialog>
    </>
  );
}
