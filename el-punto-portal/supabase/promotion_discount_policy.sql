-- Agrega la elección de descuentos por promoción. Conserva productos y ventas.
-- Ejecutar una vez en Supabase SQL Editor; es seguro repetirlo.
begin;
alter table public.promotions
  add column if not exists discount_mode text not null default 'best_price'
  check (discount_mode in ('best_price', 'replace', 'stack'));
notify pgrst, 'reload schema';
commit;
