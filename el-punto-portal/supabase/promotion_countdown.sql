-- Activa la opción de contador para las instalaciones que ya tienen promociones.
begin;
alter table public.promotions
  add column if not exists show_countdown boolean not null default false;
notify pgrst, 'reload schema';
commit;
