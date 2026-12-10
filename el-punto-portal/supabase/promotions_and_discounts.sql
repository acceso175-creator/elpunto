-- Ejecutar completo en el SQL Editor del proyecto conectado a Netlify.
-- Repetible: conserva productos, ventas y promociones existentes.
begin;
create table if not exists public.admin_discount_settings (
  id boolean primary key default true check (id),
  max_discount_percent integer not null default 20 check (max_discount_percent between 0 and 100),
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);
insert into public.admin_discount_settings (id, max_discount_percent) values (true, 20) on conflict (id) do nothing;
create table if not exists public.promotions (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 1 and 100),
  kind text not null check (kind in ('percentage', 'combo')),
  enabled boolean not null default true,
  starts_at timestamptz not null,
  ends_at timestamptz not null check (ends_at > starts_at),
  percentage integer,
  product_ids uuid[] not null default '{}',
  combo_items jsonb not null default '[]'::jsonb,
  combo_price numeric(12,2),
  created_by uuid references auth.users(id) on delete set null,
  updated_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((kind = 'percentage' and percentage between 1 and 100 and percentage is not null and cardinality(product_ids) > 0 and combo_price is null)
    or (kind = 'combo' and percentage is null and combo_price is not null and combo_price >= 0 and jsonb_typeof(combo_items) = 'array' and jsonb_array_length(combo_items) > 0))
);
create index if not exists promotions_schedule_idx on public.promotions (starts_at, ends_at) where enabled;
alter table public.promotions
  add column if not exists discount_mode text not null default 'best_price'
  check (discount_mode in ('best_price', 'replace', 'stack')),
  add column if not exists show_countdown boolean not null default false;
alter table public.admin_discount_settings enable row level security;
alter table public.promotions enable row level security;
-- Solo las funciones autenticadas escriben, usando service_role en servidor.
revoke all on public.admin_discount_settings, public.promotions from anon, authenticated;
grant all on public.admin_discount_settings, public.promotions to service_role;
notify pgrst, 'reload schema';
commit;
