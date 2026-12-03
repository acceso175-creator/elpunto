# El Punto — Food To Go

Portal React/Vite para tomar pedidos por WhatsApp, administrar menú y conectar el menú principal con Supabase sin perder el fallback local.

## Qué incluye

- Menú principal con filtros, productos y carrito, además de ubicación.
- Ingredientes removibles por producto.
- Pedido por WhatsApp con número de orden, método de pago, notas y ubicación.
- Panel Admin en `/admin` para editar negocio, categorías, productos, disponibilidad, ingredientes e imágenes.
- Supabase como base de datos principal para categorías, productos, ingredientes, imágenes y configuración del negocio.
- `localStorage` como fallback cuando Supabase no está configurado o falla.
- Supabase Storage para imágenes de productos mediante Netlify Functions.

## Seguridad importante

- `VITE_SUPABASE_ANON_KEY` puede vivir en frontend solo porque RLS bloquea escrituras públicas.
- `SUPABASE_SERVICE_ROLE_KEY` va únicamente en Netlify Functions. Nunca la pongas en Vite ni en código del navegador.
- El admin escribe en Supabase mediante Netlify Functions y valida `ADMIN_PIN` como MVP.
- En producción, reemplaza el PIN por Supabase Auth con rol admin.
- No habilites escrituras públicas para tablas ni para Storage.

## Desarrollo local

```bash
npm install
npm run dev
```

## Build

```bash
npm run build
```

## Variables de entorno en Netlify

Configura estas variables en **Site configuration → Environment variables**:

```txt
VITE_SUPABASE_URL=https://TU-PROYECTO.supabase.co
VITE_SUPABASE_ANON_KEY=tu_anon_key
SUPABASE_URL=https://TU-PROYECTO.supabase.co
SUPABASE_SERVICE_ROLE_KEY=tu_service_role_key
SUPABASE_STORAGE_BUCKET=product-images
ADMIN_PIN=1234
```

`SUPABASE_SERVICE_ROLE_KEY` y `ADMIN_PIN` son privadas de Netlify Functions. No deben empezar con `VITE_`.

## Configuración de Supabase

1. Crea un proyecto en Supabase.
2. Abre el SQL Editor.
3. Ejecuta completo el archivo `supabase/schema.sql`.
4. Verifica que exista el bucket público de lectura `product-images` en Storage.
5. Confirma que no existan políticas de escritura pública en tablas ni en `storage.objects`.
6. Copia URL, anon key y service role key a Netlify.
7. Deploy en Netlify.
8. Entra a `/admin`, escribe el mismo `ADMIN_PIN` configurado en Netlify y prueba editar un producto.
9. Sube imágenes desde el bloque de imágenes de cada producto.
10. Revisa el menú público y confirma que los filtros, carrito y WhatsApp siguen funcionando.

## Qué crea `supabase/schema.sql`

- `business_settings`
- `categories`
- `products`
- `product_ingredients`
- `product_images`
- Triggers de `updated_at`
- RLS activado
- Políticas de lectura pública segura:
  - categorías activas,
  - productos disponibles,
  - ingredientes e imágenes de productos disponibles,
  - configuración del negocio.
- Seed inicial:
  - categorías `Desayunos`, `Birria`, `Bebidas`, `Postres`,
  - productos actuales del menú,
  - ingredientes actuales,
  - configuración inicial del negocio.
- Bucket `product-images` público para lectura.

## Admin conectado a Supabase

Las escrituras del admin usan estas Netlify Functions:

- `netlify/functions/admin-products.js`
- `netlify/functions/admin-categories.js`
- `netlify/functions/admin-settings.js`
- `netlify/functions/upload-product-image.js`

El frontend solo usa `VITE_SUPABASE_URL` y `VITE_SUPABASE_ANON_KEY` para lectura pública. Las funciones usan `SUPABASE_SERVICE_ROLE_KEY` en servidor.

## Subir imágenes

1. Entra a `/admin`.
2. Desbloquea con `ADMIN_PIN`.
3. En cada producto, usa **Subir imágenes**.
4. Formatos: `image/jpeg`, `image/png`, `image/webp`.
5. Tamaño máximo: 2 MB por archivo.
6. Máximo: 5 imágenes por producto.
7. Al eliminar una imagen, se borra el registro en `product_images` y se intenta borrar el archivo del bucket.

## Migración desde localStorage

Si el navegador tiene productos viejos en `localStorage`:

- Sin Supabase, el sitio sigue usando esos datos locales.
- Con Supabase configurado, el menú público prefiere Supabase.
- En `/admin` puedes usar **Migrar productos locales a Supabase**.
- La migración evita duplicados por `nombre + categoría`.

## Cómo probar que Supabase ya está conectado

1. En Netlify, configura todas las variables.
2. Ejecuta `supabase/schema.sql` en Supabase.
3. Haz deploy.
4. Abre el sitio público y revisa la consola: no debe aparecer el warning de fallback local.
5. Entra a `/admin`, escribe `ADMIN_PIN`, cambia disponibilidad o precio de un producto y recarga.
6. Confirma que el cambio permanece después de recargar y en otro navegador.
7. Sube una imagen a un producto y confirma que aparece en el menú público.
8. Agrega un producto al carrito y manda el pedido a WhatsApp para confirmar que el flujo no se rompió.

## Deploy en Netlify

El archivo `netlify.toml` ya trae el build y redirect SPA para que `/admin` funcione al refrescar:

- Build command: `npm run build`
- Publish directory: `dist`

## Stripe Checkout — fase 1

El pago en línea usa Stripe Checkout desde Netlify Functions. El navegador nunca recibe `STRIPE_SECRET_KEY` ni `SUPABASE_SERVICE_ROLE_KEY`; la función recalcula precios desde Supabase antes de crear la sesión.

### Variables privadas necesarias en Netlify

Además de las variables de Supabase/Admin, configura:

```txt
STRIPE_SECRET_KEY=sk_test_...
STRIPE_WEBHOOK_SECRET=whsec_...
STRIPE_SUCCESS_URL=https://TU_DOMINIO/payment-success
STRIPE_CANCEL_URL=https://TU_DOMINIO/payment-cancel
SUPABASE_URL=https://TU-PROYECTO.supabase.co
SUPABASE_SERVICE_ROLE_KEY=tu_service_role_key
```

Notas de seguridad:

- `STRIPE_SECRET_KEY` solo se usa en `netlify/functions/create-checkout-session.js` y `netlify/functions/stripe-webhook.js`.
- `STRIPE_WEBHOOK_SECRET` solo se usa en `netlify/functions/stripe-webhook.js` para verificar la firma del webhook.
- `SUPABASE_SERVICE_ROLE_KEY` solo se usa en Netlify Functions.
- React/frontend no debe usar variables privadas ni confiar en precios del carrito para cobrar.

### SQL que debes correr

1. Ejecuta `supabase/schema.sql` si todavía no tienes tablas de menú/productos.
2. Ejecuta `supabase/orders.sql` para crear:
   - `orders`
   - `order_items`
   - `payments`
   - índices, trigger de `updated_at` y RLS sin escrituras públicas.

### Pasos para configurar Stripe en modo test

1. Crea o entra a tu cuenta de Stripe.
2. Activa **Test mode**.
3. Copia tu `STRIPE_SECRET_KEY` de test mode (`sk_test_...`).
4. Configura las variables privadas en Netlify.
5. Haz deploy.
6. En Stripe, crea un webhook endpoint con esta URL:

   ```txt
   https://TU_DOMINIO/.netlify/functions/stripe-webhook
   ```

7. Selecciona estos eventos:
   - `checkout.session.completed`
   - `checkout.session.expired`
   - `payment_intent.payment_failed`
8. Copia el signing secret del webhook (`whsec_...`) a `STRIPE_WEBHOOK_SECRET` en Netlify.
9. Prueba con una tarjeta de Stripe en modo test, por ejemplo `4242 4242 4242 4242`, fecha futura y CVC cualquiera.

### Flujo esperado

1. El cliente agrega productos con precio numérico al carrito.
2. Elige **Pago en línea**.
3. El portal muestra **Paga de forma segura con tarjeta** y el botón **Pagar con tarjeta**.
4. Si el carrito trae productos con `Precio por confirmar` o precio no numérico, el botón queda bloqueado y se pide confirmar por WhatsApp.
5. Al pagar, `create-checkout-session` valida productos en Supabase, crea `orders` y `order_items`, crea una Checkout Session y redirige a Stripe.
6. Stripe redirige a `/payment-success` o `/payment-cancel` según el resultado.
7. El webhook verificado actualiza la orden como `paid`, `expired` o `failed` e inserta registros en `payments`.
8. WhatsApp sigue disponible como alternativa y en `/payment-success` permite enviar el mensaje “Pago en línea realizado. Favor de confirmar mi pedido.” con el número de orden.

### Funciones relacionadas

- `netlify/functions/create-checkout-session.js`
- `netlify/functions/stripe-webhook.js`
- `netlify/functions/admin-orders.js`

## Error al guardar pedidos: `captured_by_name` en `admin_orders`

Si aparece `Could not find the 'captured_by_name' column of 'admin_orders' in the schema cache`
(o el mismo error para `captured_by_user_id`), la base de datos no tiene las columnas
que usa la función `admin-manual-orders` para identificar al administrador autenticado.

1. Abre el **SQL Editor** del proyecto Supabase conectado al sitio Netlify.
2. Ejecuta completo `supabase/admin_order_capturers.sql`. Requiere que exista
   `admin_orders`; para una instalación nueva, ejecuta primero `supabase/schema.sql`
   y `supabase/admin_orders.sql`.
3. Espera unos segundos a que PostgREST recargue el esquema y vuelve a guardar el pedido.
4. Confirma que se guardó una sola vez y que **Capturado por** muestra al administrador.

La migración agrega ambas columnas, conserva los pedidos existentes y copia su
`captured_by` a `captured_by_name` cuando falta. No necesita un nuevo deploy de Netlify
para corregir este error. No cambies las políticas RLS ni expongas la service role key.

Desplegar un PR o un Deploy Preview en Netlify **no ejecuta las migraciones SQL**.
Si el error persiste después de ejecutar el archivo, comprueba que el `SUPABASE_URL`
del contexto de Netlify afectado (Deploy Preview o Production) corresponda al proyecto
Supabase donde ejecutaste la migración.

La función de pedidos también admite el esquema anterior: si PostgREST rechaza una
columna nueva con `PGRST204`, reintenta sin esa columna y conserva el nombre del
administrador autenticado en `captured_by`, tanto para el ticket como para los reportes.
Esto requiere desplegar la función actualizada. Hasta aplicar la migración, las columnas
ausentes no se guardan (incluido el identificador del usuario si falta
`captured_by_user_id`). Otros errores se devuelven sin reintentos de inserción.

## Costos, descuentos y reordenar categorías

Para habilitar costos internos, precio con descuento y utilidad, ejecuta también:

```txt
1. Ejecuta supabase/schema.sql si todavía no existe el esquema base.
2. Ejecuta supabase/orders.sql si todavía no existen las tablas de órdenes.
3. Copia y ejecuta el contenido completo de supabase/pricing.sql en el SQL Editor de Supabase.
```

### Reordenar categorías

1. Entra a `/admin`.
2. Abre **Categorías del menú**.
3. Usa **Subir** o **Bajar** en cada categoría.
4. El cambio actualiza `categories.sort_order` en Supabase y el menú público respeta ese orden en filtros y secciones.

### Utilidad y precio efectivo

- Utilidad normal = `price - cost`.
- Margen normal = `(price - cost) / price * 100`.
- Utilidad con descuento = `discount_price - cost`.
- Margen con descuento = `(discount_price - cost) / discount_price * 100`.
- Precio efectivo para carrito, WhatsApp y Stripe = `discount_price` cuando `discount_active = true` y `discount_price` es numérico válido; en caso contrario usa `price`.
- El costo y la utilidad solo se muestran en Admin, nunca al cliente.

## Impresión térmica de tickets (58 mm)

«Imprimir ticket» abre `/receipt-print.html` en una pestaña independiente, sin el
DOM ni los estilos del administrador. El ticket se renderiza de forma síncrona a
partir del mismo componente y datos existentes; una copia en `sessionStorage`
permite recargar o reimprimir desde esa pestaña, sin datos de cliente en la URL.
El navegador debe permitir ventanas emergentes y almacenamiento de sesión.

La página espera su carga completa, fuentes, imágenes y dos ciclos de renderizado
antes de llamar a `window.print()`. No se elimina ni se cierra automáticamente:
el servicio Bluetooth de Android puede consumir el documento después de que
`print()` regresa. El flujo anterior usaba un iframe invisible eliminado a los
1,2 segundos, lo que podía dejar al servicio Android sin el documento del ticket.
La causa exacta del comportamiento del controlador debe confirmarse en el equipo.

El papel se selecciona como **58 mm** en el servicio de impresión Android o en el
controlador de escritorio, con márgenes en cero y encabezados/pies del navegador
desactivados. El ancho útil del ticket es **48 mm**, compartido con la vista previa.
`@page` usa `size: auto; margin: 0` para respetar ese papel: `58mm auto` no es una
medida válida de CSS. No se fuerza altura ni se calcula con píxeles; el documento
fluye y puede paginar si el controlador requiere páginas. La longitud física y el
avance de papel dependen de las opciones del servicio/controlador.

Validación física pendiente en SUZWIP: probar Android por Bluetooth y computadora
con un pedido corto, otro de muchos productos, nombres/notas largos, descuentos y
distintos métodos de pago. Confirmar que la vista previa coincide con el papel,
que aparece el total final y que no se imprimen controles ni páginas adicionales.
Cancelar y volver a imprimir, y repetir tras recargar la pestaña del ticket.

Pruebas automatizadas del ciclo de impresión (sin nuevas dependencias):
`node --test tests/receipt-print.test.mjs`.

# Actualización de operación del panel

- Al enviar un pedido por WhatsApp, primero se registra en `orders` y `order_items`. Los importes y modificadores se validan en el servidor con productos y plantillas activos.
- Los productos sin precio conservan la cotización directa por WhatsApp. No se registra un importe de venta inventado ni se permite pagarlos por Stripe.
- En **Pedidos del portal**, visible en el inicio de admin y en Capturar pedido, el administrador elige el método y estado de pago, confirma y después imprime el ticket. Se actualiza cada 20 segundos. El UUID y folio del pedido se conservan al pasarlo a `admin_orders`, evitando duplicados por reintentos o confirmaciones simultáneas.
- Confirmar un pedido y recibir el pago son pasos distintos. Un pedido pendiente aparece en el corte; los cobros aumentan cuando se registra como pagado. Los pagos de Stripe se consideran recibidos solo después de la verificación del webhook.
- Capturar pedido incluye plantillas de combos, selecciones obligatorias y botones para quitar ingredientes. Las observaciones se conservan en el ticket.
- Editar un ticket guarda también cuando no se escribe un motivo; se registra un motivo automático. Se rechazan versiones desactualizadas. Si falla una escritura se intenta recuperar el ticket anterior y se informa el error.
- **Imprimir corte** en Corte e Histórico abre el mismo documento independiente de 58 mm usado para tickets. Incluye todos los pedidos consultados, importes, estados y resumen de pagos. Cancelados y cortesías se distinguen del dinero cobrado. Cambiar las fechas requiere actualizar la consulta antes de imprimir o exportar.
- El día se consulta desde las 00:00 de Chihuahua hasta las 00:00 del día siguiente, con el límite final excluido. Los periodos extensos se consultan por páginas sin truncar las ventas a 5000 registros.

Se reutilizan las tablas existentes de `supabase/orders.sql` y `supabase/admin_orders.sql`; esta actualización no requiere columnas nuevas. Netlify usa Node 24 y ejecuta `npm test` antes de compilar y publicar. La prueba con impresora física queda a cargo del equipo del negocio.

## Panel por secciones, promociones y descuentos manuales

**Activación necesaria:** ejecuta completo `supabase/promotions_and_discounts.sql`
en el SQL Editor del proyecto Supabase conectado a Netlify. La migración es
repetible y conserva los pedidos y productos. Crea `promotions` y
`admin_discount_settings` con RLS y sin acceso directo para anon/authenticated.
El despliegue de Netlify no ejecuta SQL automáticamente.

- **Pedidos:** “No realizado” archiva el pedido con fecha, responsable y motivo
  opcional. Sale de pendientes y se consulta en Archivados, sin entrar al corte.
  Un pago existente conserva su registro; archivar no solicita un reembolso.
  Pedidos ya capturados se cancelan desde Corte o Histórico. La confirmación y el
  archivo usan control de versión para evitar que dos acciones ganen a la vez.
- **Navegación:** Pedidos, Capturar pedido, Corte, Histórico, Productos,
  Promociones, Categorías, Opciones y Configuración. El buscador del catálogo y
  el de captura permanecen visibles al desplazarse. Los editores de productos
  se abren individualmente; crear productos y herramientas avanzadas se agrupan
  por separado.
- **Promociones:** descuento de 1–100% sobre productos seleccionados o combo de
  productos y cantidades a precio fijo. Inicio inclusivo y fin exclusivo en hora
  de Chihuahua, sin cron. Se pueden editar y pausar. El menú se actualiza cada
  30 segundos; las funciones comprueban la vigencia al enviar cada pedido. Los
  combos permiten elegir las opciones de sus componentes y quitar ingredientes;
  sus extras se cobran por las cantidades de cada componente. Un producto
  agotado o eliminado retira el combo de la venta. Se aplica el menor precio
  entre descuentos permanentes y programados, sin acumularlos. El precio fijo
  del combo tampoco acumula promociones por componente.
- **Captura:** porcentaje manual entero de 1–100%, dentro del límite guardado;
  campo vacío equivale a cero. El ticket, PDF, corte e histórico conservan el
  subtotal, descuento en pesos y total final. El descuento manual se calcula
  sobre el subtotal ya promocionado. El servidor recalcula los productos de
  catálogo y los combos antes de guardar.
- **Configuración → Límite permitido:** 0–100%, inicialmente 20%. Cero desactiva
  descuentos manuales. Se valida en POST y PATCH de tickets. Un descuento
  histórico no cambia al bajar el límite; solo puede conservarse sin modificar
  su importe ni el subtotal. Roles admin/owner/superadmin administran precios;
  el rol vacío mantiene compatibilidad con las cuentas admin antiguas. Los
  demás roles pueden consultar el límite pero no cambiarlo ni crear promociones.

Sin migración, el catálogo y los pedidos existentes siguen funcionando y el
servidor aplica el límite inicial del 20%. Crear promociones o guardar un nuevo
límite muestra instrucciones de activación; nunca simula un guardado local.

Validación: `npm test` comprueba vigencias, precios, combos/opciones, topes,
edición, archivo, concurrencia y webhooks de Stripe. `npm run build` compila el
frontend para Netlify. La revisión visual interactiva y ejecutar la migración
requieren acceso al navegador y a Supabase.

## Promociones sobre productos rebajados y carga inicial

Ejecuta `supabase/promotion_discount_policy.sql` en instalaciones que ya tenían
promociones. Solo agrega `promotions.discount_mode`; conserva productos y ventas.
La instalación completa también incluye esta columna.

Al guardar o reactivar una promoción porcentual con productos rebajados, aparece
un diálogo que muestra sus nombres y los dos precios posibles. **Quitar descuento
y aplicar promo** usa temporalmente el precio normal como base; **Aplicar promo
sobre el descuento** calcula el porcentaje sobre el precio ya rebajado. El precio
anterior regresa al finalizar o pausar la promoción. Los productos no se modifican.
Las promociones anteriores conservan la regla de mejor precio hasta elegir una
política nueva. Los combos mantienen su precio fijo.

El servidor exige una decisión antes de activar y verifica que los precios no
hayan cambiado mientras estaba abierto el diálogo. Si cambian, muestra los nuevos
importes para confirmar otra vez. Tienda, captura y checkout calculan la misma
política. El porcentaje de dos promociones programadas no se aplica en cascada.

En móvil, un selector permite acceder a todas las secciones del admin sin una
barra de pestañas recortada. Los filtros se desplazan dentro de su contenedor;
las rejillas y tarjetas respetan el ancho disponible. La altura real de la
navegación determina la posición fija del buscador.

La carga inicial muestra una pantalla de El Punto mientras llegan productos,
opciones y promociones. No muestra el mensaje de categoría vacía durante la
consulta. Una respuesta realmente vacía sigue siendo válida. Los errores o una
espera de más de 15 segundos muestran reintento y acceso a WhatsApp. El HTML
incluye un indicador inicial para el tiempo previo a cargar React, y las
animaciones respetan la preferencia de movimiento reducido.

## Fotos de los combos

Los combos muestran un carrusel con las imágenes de todos sus componentes,
sin repetir URLs. Se muestra primero una foto de cada producto antes de sus
fotos adicionales. Se conservan los registros de imágenes de Supabase al
normalizar el menú y se incorporan las fotos recién cargadas en el admin.
Si ningún componente tiene fotos, el combo muestra un espacio neutral con texto.

En **Promociones → Combo → Fotos del combo** se pueden seleccionar hasta cinco
fotos JPEG, PNG o WebP, de hasta 2 MB cada una, incluso al crear el combo.
Las fotos se suben al guardar; cancelar no cambia las fotos guardadas. Las
personalizadas sustituyen el carrusel automático solo para ese combo. **Usar
fotos de los productos** vuelve al carrusel automático al guardar.

No requiere SQL adicional. `admin-promotion-images` utiliza el bucket existente
(`SUPABASE_STORAGE_BUCKET`, por defecto `product-images`) y una carpeta exclusiva
`promotions/<uuid>/`. Solo los roles que administran precios pueden escribir.
El servidor verifica tipo, tamaño y firma del archivo; cinco posiciones con
`upsert: false` mantienen el límite con cargas concurrentes. Los clientes no
eligen rutas de Storage. Las URLs incluyen versión para evitar fotos antiguas
al reutilizar una posición. La consulta pública solo expone URLs de los combos
activos; el cálculo de precios no consulta Storage.

Una carga parcialmente fallida conserva el ID del combo y las fotos pendientes
para reintentar sin crear otra promoción. El carrusel incluye controles con
etiquetas accesibles y permite cambiar de foto deslizando en el teléfono.

