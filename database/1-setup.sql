-- Bansal Garments: database setup
-- Paste this whole file into Supabase > SQL Editor and press Run.
-- It is safe to run more than once. It never deletes your items.
-- If you ever run it again, run 3-fields-excel-live.sql again after it.

-- 1. TABLES ---------------------------------------------------------------

create table if not exists public.categories (
  id         bigint generated always as identity primary key,
  name       text not null unique check (btrim(name) <> ''),
  slug       text not null unique check (slug ~ '^[a-z0-9-]+$'),
  sort_order int  not null default 100
);

create table if not exists public.products (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (btrim(name) <> ''),
  description text not null default '',
  category_id bigint not null references public.categories (id),
  season      text check (season in ('Summer', 'Winter')),   -- empty = all year
  brand       text,
  fabric      text,
  fit         text,
  image_urls  text[] not null default '{}',
  is_active   boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- One row for each size and colour of a product
create table if not exists public.product_variants (
  id              uuid primary key default gen_random_uuid(),
  product_id      uuid not null references public.products (id) on delete cascade,
  size            text not null check (btrim(size) <> ''),
  color           text,
  sku             text unique,
  price           numeric(10,2) not null check (price >= 0),
  mrp             numeric(10,2) check (mrp >= price),
  quantity        int not null default 0 check (quantity >= 0),
  low_stock_limit int not null default 2 check (low_stock_limit >= 0),
  sort_order      int not null default 0,
  -- Worked out from quantity. This is all that customers can see.
  availability    text generated always as (
    case when quantity = 0 then 'Out of stock'
         when quantity <= low_stock_limit then 'Only a few left'
         else 'In stock' end
  ) stored
);
create unique index if not exists product_variants_one_per_size
  on public.product_variants (product_id, lower(size), lower(coalesce(color, '')));
create index if not exists products_category on public.products (category_id);

-- Cost price has its own table so it can never reach customers
create table if not exists public.variant_costs (
  variant_id uuid primary key references public.product_variants (id) on delete cascade,
  cost_price numeric(10,2) not null check (cost_price >= 0)
);

-- Who may change things
create table if not exists public.admins (
  user_id uuid primary key references auth.users (id) on delete cascade
);

-- 2. FUNCTIONS --------------------------------------------------------------

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.admins where user_id = (select auth.uid()));
$$;

create or replace function public.touch_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin new.updated_at := now(); return new; end $$;

drop trigger if exists products_touch on public.products;
create trigger products_touch before update on public.products
  for each row execute function public.touch_updated_at();

-- Saves a product with all its sizes together: either everything saves or nothing does
create or replace function public.save_product(p jsonb) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare
  pid uuid := nullif(p->>'id', '')::uuid;
  v   jsonb;
  vid uuid;
  keep uuid[];
  n   int := 0;
begin
  if not public.is_admin() then raise exception 'Only the admin can change items'; end if;

  if pid is null then
    insert into public.products (name, description, category_id, season, brand, fabric, fit, image_urls, is_active)
    values (btrim(p->>'name'), coalesce(p->>'description', ''), (p->>'category_id')::bigint,
            nullif(p->>'season', ''), nullif(p->>'brand', ''), nullif(p->>'fabric', ''), nullif(p->>'fit', ''),
            array(select jsonb_array_elements_text(p->'image_urls')), (p->>'is_active')::boolean)
    returning id into pid;
  else
    update public.products set
      name = btrim(p->>'name'), description = coalesce(p->>'description', ''),
      category_id = (p->>'category_id')::bigint, season = nullif(p->>'season', ''),
      brand = nullif(p->>'brand', ''), fabric = nullif(p->>'fabric', ''), fit = nullif(p->>'fit', ''),
      image_urls = array(select jsonb_array_elements_text(p->'image_urls')),
      is_active = (p->>'is_active')::boolean
    where id = pid;
    if not found then raise exception 'This item no longer exists'; end if;
  end if;

  select coalesce(array_agg((e->>'id')::uuid) filter (where nullif(e->>'id', '') is not null), '{}')
    into keep from jsonb_array_elements(p->'variants') e;
  delete from public.product_variants where product_id = pid and id <> all (keep);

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
        low_stock_limit = coalesce((v->>'low_stock_limit')::int, 2), sort_order = n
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

-- Used by the Sold button (-1) and its Undo (+1)
create or replace function public.adjust_stock(p_variant uuid, p_delta int) returns int
language plpgsql security invoker set search_path = '' as $$
declare q int;
begin
  update public.product_variants set quantity = quantity + p_delta where id = p_variant returning quantity into q;
  if q is null then raise exception 'Not allowed, or this size no longer exists'; end if;
  return q;
end $$;

-- 3. SECURITY -----------------------------------------------------------------

alter table public.categories       enable row level security;
alter table public.products         enable row level security;
alter table public.product_variants enable row level security;
alter table public.variant_costs    enable row level security;
alter table public.admins           enable row level security;

revoke all on public.categories, public.products, public.product_variants, public.variant_costs, public.admins
  from anon, authenticated;
grant select on public.categories, public.products to anon;
-- Customers get no quantity, SKU or stock limit, only the availability words
grant select (id, product_id, size, color, price, mrp, availability, sort_order) on public.product_variants to anon;
grant select, insert, update, delete
  on public.categories, public.products, public.product_variants, public.variant_costs to authenticated;

revoke execute on function public.is_admin(), public.save_product(jsonb), public.adjust_stock(uuid, int), public.touch_updated_at()
  from public, anon;
grant execute on function public.is_admin(), public.save_product(jsonb), public.adjust_stock(uuid, int) to authenticated;

drop policy if exists "anyone reads categories" on public.categories;
create policy "anyone reads categories" on public.categories for select to anon, authenticated using (true);
drop policy if exists "admin manages categories" on public.categories;
create policy "admin manages categories" on public.categories for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

drop policy if exists "customers read visible products" on public.products;
create policy "customers read visible products" on public.products for select to anon using (is_active);
drop policy if exists "admin manages products" on public.products;
create policy "admin manages products" on public.products for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

drop policy if exists "customers read sizes of visible products" on public.product_variants;
create policy "customers read sizes of visible products" on public.product_variants for select to anon
  using (exists (select 1 from public.products p where p.id = product_id and p.is_active));
drop policy if exists "admin manages sizes" on public.product_variants;
create policy "admin manages sizes" on public.product_variants for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

drop policy if exists "admin manages costs" on public.variant_costs;
create policy "admin manages costs" on public.variant_costs for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
-- public.admins has no policy: nobody can read or change it from the website

-- 4. PHOTO STORAGE --------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('product-photos', 'product-photos', true, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

drop policy if exists "admin manages product photos" on storage.objects;
create policy "admin manages product photos" on storage.objects for all to authenticated
  using (bucket_id = 'product-photos' and (select public.is_admin()))
  with check (bucket_id = 'product-photos' and (select public.is_admin()));

-- 5. YOUR CATEGORIES AND CURRENT 22 ITEMS --------------------------------------
-- The items come in without prices or sizes. Add those in the admin page.

insert into public.categories (name, slug, sort_order) values
  ('Men', 'men', 1), ('Girls', 'girls', 2), ('Kids', 'kids', 3), ('Jackets', 'jackets', 4)
on conflict do nothing;

insert into public.products (name, description, category_id, season, image_urls, created_at)
select s.name, s.description, c.id, s.season, array[s.img], now() - s.n * interval '1 second'
from (values
    (1, 'men', null, 'Formal Shirts', 'Cotton & linen shirts in many colours', 'images/1602810318383-e386cc2a3ccf.jpg'),
    (2, 'men', null, 'Casual Shirts', 'Checks, solids & printed shirts', 'images/1596755094514-f87e34085b2c.jpg'),
    (3, 'men', null, 'Men''s Denim Jeans', 'Slim, regular & stretch fits', 'images/1604176354204-9268737828e4.jpg'),
    (4, 'men', null, 'Jeans & Sweatshirt', 'Everyday casual look', 'images/1516826957135-700dedea698c.jpg'),
    (5, 'men', null, 'Premium T-Shirts', 'Soft cotton round-neck tees', 'images/1622519407650-3df9883f76a5.jpg'),
    (6, 'girls', null, 'Jeans with Graphic Top', 'Trendy casual combo', 'images/1503342217505-b0a15ec3261c.jpg'),
    (7, 'girls', null, 'Girls'' Baggy Jeans', 'High-waist & relaxed loose fit', 'images/1616178193482-4dad15347c26.jpg'),
    (8, 'girls', null, 'Fashionable Tops', 'Ruffle, off-shoulder & crop tops', 'images/1609505848912-b7c3b8b4beda.jpg'),
    (9, 'girls', null, 'Jeans & Top Sets', 'Bright colours for every day', 'images/1578587018452-892bacefd3f2.jpg'),
    (10, 'girls', null, 'Latest Tops Collection', 'New designs every season', 'images/1529139574466-a303027c1d8b.jpg'),
    (11, 'kids', 'Summer', 'Boys'' Summer T-Shirts', 'Breathable cotton, bright colours', 'images/1471286174890-9c112ffca5b4.jpg'),
    (12, 'kids', 'Summer', 'Girls'' Summer Tops', 'Cute prints & polka dots', 'images/1518831959646-742c3a14ebf7.jpg'),
    (13, 'kids', 'Summer', 'Baby Summer Wear', 'Soft & gentle on skin', 'images/1622290291468-a28f7a7dc6a8.jpg'),
    (14, 'kids', 'Winter', 'Kids'' Cardigans', 'Warm knitted winter wear', 'images/1519238263530-99bdd11df2ea.jpg'),
    (15, 'kids', 'Winter', 'Sweaters & Hoodies', 'Cosy styles for chilly days', 'images/1476234251651-f353703a034d.jpg'),
    (16, 'kids', 'Winter', 'Kids'' Denim Jackets', 'Stylish & warm layering', 'images/1519457431-44ccd64a579b.jpg'),
    (17, 'kids', 'Winter', 'Warm Shirts & Jackets', 'Full-sleeve winter sets', 'images/1514090458221-65bb69cf63e6.jpg'),
    (18, 'jackets', null, 'Leather Jackets', 'Classic biker style', 'images/1551028719-00167b16eac5.jpg'),
    (19, 'jackets', null, 'Denim Jackets', 'Timeless blue denim', 'images/1611312449408-fcece27cdbb7.jpg'),
    (20, 'jackets', null, 'Bomber Jackets', 'Light & trendy', 'images/1591047139829-d91aecb6caea.jpg'),
    (21, 'jackets', null, 'Women''s Jackets', 'Utility & winter jackets', 'images/1544022613-e87ca75a784a.jpg'),
    (22, 'jackets', 'Winter', 'Men''s Winter Jackets', 'Stay warm in style', 'images/1520975954732-35dd22299614.jpg')
  ) as s (n, slug, season, name, description, img)
join public.categories c on c.slug = s.slug
where not exists (select 1 from public.products);
