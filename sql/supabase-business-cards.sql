-- Business cards (Coleby, 2026-12-09) — pages/business-card.html + pages/card.html
--
--   Each staff member gets one digital business card. Name, job title, phone and
--   photo come from their profile (staff_users, see supabase-account-settings.sql).
--   The card adds a work email, a color and a public link: /card/<slug>.
--
--   The public card page is opened by people who are NOT signed in (whoever scans
--   the QR code), so it reads through get_business_card(), which returns only the
--   card fields — never the rest of staff_users.
--
-- Safe to run more than once.

create table if not exists public.business_cards (
  staff_id uuid primary key default public.current_staff_id() references public.staff_users(id) on delete cascade,
  slug text not null unique,
  email text,
  color text not null default 'blue',      -- blue | navy | slate | white
  enabled boolean not null default true,  -- off = the public page says the card isn't available
  updated_at timestamptz not null default now()
);
alter table public.business_cards enable row level security;
revoke all on public.business_cards from anon, authenticated;
grant select, update on public.business_cards to authenticated;
grant all on public.business_cards to service_role;

drop policy if exists business_cards_own on public.business_cards;
create policy business_cards_own on public.business_cards
  for all to authenticated
  using (staff_id = public.current_staff_id())
  with check (staff_id = public.current_staff_id());

alter table public.business_cards drop constraint if exists business_cards_color_ok;
alter table public.business_cards add constraint business_cards_color_ok check (color in ('blue', 'navy', 'slate', 'white'));
alter table public.business_cards drop constraint if exists business_cards_slug_ok;
alter table public.business_cards add constraint business_cards_slug_ok check (slug ~ '^[a-z0-9][a-z0-9-]{1,60}$');

-- Makes your card the first time you open the studio (slug from your name,
-- with -2, -3… if someone already has it) and returns it.
create or replace function public.ensure_my_business_card()
returns public.business_cards
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me uuid := public.current_staff_id();
  v_row public.business_cards;
  v_base text;
  v_slug text;
  n int := 1;
begin
  if v_me is null then raise exception 'Please sign in again.'; end if;
  select * into v_row from public.business_cards where staff_id = v_me;
  if found then return v_row; end if;

  select trim(both '-' from regexp_replace(lower(coalesce(nullif(full_name, ''), username, 'staff')), '[^a-z0-9]+', '-', 'g'))
    into v_base from public.staff_users where id = v_me;
  if v_base is null or length(v_base) < 2 then v_base := 'staff'; end if;
  v_base := left(v_base, 50);
  v_slug := v_base;
  while exists (select 1 from public.business_cards where slug = v_slug) loop
    n := n + 1;
    v_slug := v_base || '-' || n;
  end loop;

  insert into public.business_cards (staff_id, slug) values (v_me, v_slug) returning * into v_row;
  return v_row;
end;
$$;
revoke all on function public.ensure_my_business_card() from public, anon;
grant execute on function public.ensure_my_business_card() to authenticated;

-- The public card page. Anyone with the link can call it.
create or replace function public.get_business_card(p_slug text)
returns table (full_name text, job_title text, phone text, email text, avatar_path text, avatar_updated_at timestamptz, color text)
language sql
stable
security definer
set search_path = public
as $$
  select su.full_name, su.job_title, su.phone, bc.email, su.avatar_path, su.avatar_updated_at, bc.color
    from public.business_cards bc
    join public.staff_users su on su.id = bc.staff_id
   where bc.slug = lower(p_slug)
     and bc.enabled;
$$;
revoke all on function public.get_business_card(text) from public;
grant execute on function public.get_business_card(text) to anon, authenticated;

-- Sanity check: should list the table and both functions.
select 'business_cards' as thing, to_regclass('public.business_cards') is not null as ok
union all select 'ensure_my_business_card', exists (select 1 from pg_proc where proname = 'ensure_my_business_card')
union all select 'get_business_card', exists (select 1 from pg_proc where proname = 'get_business_card');
