-- Adds: your own data fields, Excel import, and live updates.
-- Run 1-setup.sql first. Then paste this whole file into Supabase > SQL Editor and press Run.
-- It is safe to run more than once. It does not change or delete your items.

-- 1. YOUR OWN FIELDS ----------------------------------------------------------

create table if not exists public.custom_fields (
  id           bigint generated always as identity primary key,
  name         text not null check (btrim(name) <> '' and length(name) <= 40),
  kind         text not null default 'text' check (kind in ('text', 'number', 'choice')),
  options      text[] not null default '{}',
  show_on_site boolean not null default true,
  sort_order   int not null default 100
);
create unique index if not exists custom_fields_name on public.custom_fields (lower(name));

-- extra: every value, for the admin only.  extra_public: only the fields customers may see.
alter table public.products add column if not exists extra jsonb not null default '{}';
alter table public.products add column if not exists extra_public jsonb not null default '[]';

create or replace function public.fill_extra_public() returns trigger
language plpgsql set search_path = '' as $$
begin
  select coalesce(jsonb_agg(jsonb_build_object('name', f.name, 'value', new.extra->>(f.id::text)) order by f.sort_order, f.id), '[]')
    into new.extra_public
    from public.custom_fields f
   where f.show_on_site and coalesce(new.extra->>(f.id::text), '') <> '';
  return new;
end $$;
drop trigger if exists products_extra on public.products;
create trigger products_extra before insert or update on public.products
  for each row execute function public.fill_extra_public();

-- When a field is renamed, hidden or deleted, refresh the items that use it
create or replace function public.custom_field_changed() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    update public.products set extra = extra - old.id::text where extra ? old.id::text;
  else
    update public.products set extra = extra where extra ? new.id::text;
  end if;
  return null;
end $$;
drop trigger if exists custom_fields_changed on public.custom_fields;
create trigger custom_fields_changed after update or delete on public.custom_fields
  for each row execute function public.custom_field_changed();

-- 2. SAVING ITEMS (form and Excel) ----------------------------------------------

create or replace function public.save_product(p jsonb) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare
  pid uuid := nullif(p->>'id', '')::uuid;
  keep_others boolean := coalesce((p->>'keep_other_sizes')::boolean, false);  -- true for Excel
  v   jsonb;
  vid uuid;
  keep uuid[];
  n   int := 0;
begin
  if not public.is_admin() then raise exception 'Only the admin can change items'; end if;

  if pid is null then
    insert into public.products (name, description, category_id, season, brand, fabric, fit, image_urls, is_active, extra)
    values (btrim(p->>'name'), coalesce(p->>'description', ''), (p->>'category_id')::bigint,
            nullif(p->>'season', ''), nullif(p->>'brand', ''), nullif(p->>'fabric', ''), nullif(p->>'fit', ''),
            array(select jsonb_array_elements_text(coalesce(p->'image_urls', '[]'))),
            coalesce((p->>'is_active')::boolean, true), coalesce(p->'extra', '{}'))
    returning id into pid;
  else
    update public.products set
      name = btrim(p->>'name'), description = coalesce(p->>'description', ''),
      category_id = (p->>'category_id')::bigint, season = nullif(p->>'season', ''),
      brand = nullif(p->>'brand', ''), fabric = nullif(p->>'fabric', ''), fit = nullif(p->>'fit', ''),
      image_urls = case when p ? 'image_urls' then array(select jsonb_array_elements_text(p->'image_urls')) else image_urls end,
      is_active = coalesce((p->>'is_active')::boolean, is_active),
      extra = coalesce(p->'extra', extra)
    where id = pid;
    if not found then raise exception 'This item no longer exists'; end if;
  end if;

  if keep_others then
    select coalesce(max(sort_order), 0) into n from public.product_variants where product_id = pid;
  else
    select coalesce(array_agg((e->>'id')::uuid) filter (where nullif(e->>'id', '') is not null), '{}')
      into keep from jsonb_array_elements(p->'variants') e;
    delete from public.product_variants where product_id = pid and id <> all (keep);
  end if;

  for v in select * from jsonb_array_elements(p->'variants') loop
    n := n + 1;
    vid := nullif(v->>'id', '')::uuid;
    if vid is null then
      insert into public.product_variants (product_id, size, color, sku, price, mrp, quantity, low_stock_limit, sort_order)
      values (pid, btrim(v->>'size'), nullif(btrim(v->>'color'), ''), nullif(btrim(v->>'sku'), ''),
              (v->>'price')::numeric, (v->>'mrp')::numeric, coalesce((v->>'quantity')::int, 0),
              coalesce((v->>'low_stock_limit')::int, 2), n)
      returning id into vid;
    else
      -- quantity is sent only when it was edited, so a sale made meanwhile is not undone
      update public.product_variants set
        size = btrim(v->>'size'), color = nullif(btrim(v->>'color'), ''), sku = nullif(btrim(v->>'sku'), ''),
        price = (v->>'price')::numeric, mrp = (v->>'mrp')::numeric,
        quantity = coalesce((v->>'quantity')::int, quantity),
        low_stock_limit = coalesce((v->>'low_stock_limit')::int, 2),
        sort_order = case when keep_others then sort_order else n end
      where id = vid and product_id = pid;
      if not found then raise exception 'A size was removed meanwhile. Reload and try again'; end if;
    end if;
    if v->>'cost_price' is null then
      delete from public.variant_costs where variant_id = vid;
    else
      insert into public.variant_costs (variant_id, cost_price) values (vid, (v->>'cost_price')::numeric)
      on conflict (variant_id) do update set cost_price = excluded.cost_price;
    end if;
  end loop;
  return pid;
end $$;

-- Excel import: all rows are saved, or none are
create or replace function public.import_products(list jsonb) returns int
language plpgsql security invoker set search_path = '' as $$
declare e jsonb; n int := 0;
begin
  if not public.is_admin() then raise exception 'Only the admin can change items'; end if;
  for e in select * from jsonb_array_elements(list) loop
    perform public.save_product(e || '{"keep_other_sizes": true}');
    n := n + 1;
  end loop;
  return n;
end $$;

-- 3. LIVE UPDATES -----------------------------------------------------------------
-- One row that says "something changed". Open pages hear it and reload the items.
-- It holds no stock details, so nothing private is sent to customers.

create table if not exists public.live_updates (
  id         int primary key check (id = 1),
  version    bigint not null default 0,
  changed_at timestamptz not null default now()
);
insert into public.live_updates (id) values (1) on conflict do nothing;

create or replace function public.ping_live() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.live_updates set version = version + 1, changed_at = now() where id = 1;
  return null;
end $$;
drop trigger if exists live_products on public.products;
create trigger live_products after insert or update or delete on public.products
  for each statement execute function public.ping_live();
drop trigger if exists live_variants on public.product_variants;
create trigger live_variants after insert or update or delete on public.product_variants
  for each statement execute function public.ping_live();
drop trigger if exists live_categories on public.categories;
create trigger live_categories after insert or update or delete on public.categories
  for each statement execute function public.ping_live();
drop trigger if exists live_fields on public.custom_fields;
create trigger live_fields after insert or update or delete on public.custom_fields
  for each statement execute function public.ping_live();

do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables
                     where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'live_updates') then
    alter publication supabase_realtime add table public.live_updates;
  end if;
end $$;

-- 4. SECURITY ----------------------------------------------------------------------

alter table public.custom_fields enable row level security;
alter table public.live_updates  enable row level security;
revoke all on public.custom_fields, public.live_updates from anon, authenticated;
grant select on public.live_updates to anon, authenticated;
grant select, insert, update, delete on public.custom_fields to authenticated;

-- Customers can read these product columns only, never "extra"
revoke all on public.products from anon;
grant select (id, name, description, category_id, season, brand, fabric, fit, image_urls, is_active, created_at, updated_at, extra_public)
  on public.products to anon;

drop policy if exists "admin manages fields" on public.custom_fields;
create policy "admin manages fields" on public.custom_fields for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
drop policy if exists "anyone hears updates" on public.live_updates;
create policy "anyone hears updates" on public.live_updates for select to anon, authenticated using (true);

revoke execute on function public.save_product(jsonb), public.import_products(jsonb), public.ping_live(),
  public.fill_extra_public(), public.custom_field_changed() from public, anon, authenticated;
grant execute on function public.save_product(jsonb), public.import_products(jsonb) to authenticated;
