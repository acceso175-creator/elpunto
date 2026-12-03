export async function loadInitialMenu({ loadMenu, loadPromotions, timeoutMs = 15000, signal }) {
  let timer, abort;
  try {
    if (signal?.aborted) throw Object.assign(new Error('Carga cancelada.'), { name: 'AbortError' });
    const stopped = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('El menú está tardando más de lo esperado. Revisa tu conexión y vuelve a intentarlo.')), timeoutMs);
      abort = () => reject(Object.assign(new Error('Carga cancelada.'), { name: 'AbortError' }));
      if (signal?.aborted) abort(); else signal?.addEventListener('abort', abort, { once: true });
    });
    const menu = Promise.resolve(loadMenu()).then((result) => { if (result.error) throw result.error; return result; });
    const [result, promotions] = await Promise.race([Promise.all([menu, loadPromotions()]), stopped]);
    return { ...result, promotions };
  } finally { clearTimeout(timer); signal?.removeEventListener('abort', abort); }
}

export async function loadPublicPromotions({ signal } = {}) {
  const response = await fetch('/.netlify/functions/public-promotions', { cache: 'no-store', signal });
  if (!response.ok) throw new Error('No se pudieron consultar las promociones. Vuelve a intentar cargar el menú.');
  const result = await response.json();
  return result.promotions || [];
}
