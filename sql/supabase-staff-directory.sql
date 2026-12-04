-- Staff Directory (Coleby, 2026-12-04) — pages/staff-directory.html
--
-- staff_presence: one row per person.
--   last_seen_at    the portal is open (js/presence.js checks in every minute)
--   last_active_at  last time they clicked, typed or scrolled
--   -> Online: seen in the last 3 min and active in the last 10 min
--      Idle:   seen in the last 3 min, not active for 10+ min
--      Offline: not seen for 3+ min
--   location / location_date   where they're working today (office | site |
--                              remote | out); only counts for location_date,
--                              so it resets each morning
--   site_project_id / site_name  which job site
--   out_until       last day out of office (location = 'out')
--   dnd_until       Do not disturb until then (null = off). push-send holds
--                   their phone notifications while it's on; the bell keeps them.
--
-- Everyone on staff can read everyone's row; you can only write your own.
-- Safe to run more than once.

create table if not exists public.staff_presence (
  staff_id uuid primary key default public.current_staff_id() references public.staff_users(id) on delete cascade,
  last_seen_at timestamptz,
  last_active_at timestamptz,
  location text check (location in ('office', 'site', 'remote', 'out')),
  location_date date,
  site_project_id uuid,
  site_name text,
  out_until date,
  dnd_until timestamptz,
  updated_at timestamptz not null default now()
);

alter table public.staff_presence enable row level security;
revoke all on public.staff_presence from anon, authenticated;
grant select, insert, update on public.staff_presence to authenticated;
grant all on public.staff_presence to service_role;

drop policy if exists staff_presence_read on public.staff_presence;
create policy staff_presence_read on public.staff_presence
  for select to authenticated using (public.is_active_staff());
drop policy if exists staff_presence_own on public.staff_presence;
create policy staff_presence_own on public.staff_presence
  for insert to authenticated with check (staff_id = public.current_staff_id());
drop policy if exists staff_presence_own_update on public.staff_presence;
create policy staff_presence_own_update on public.staff_presence
  for update to authenticated
  using (staff_id = public.current_staff_id())
  with check (staff_id = public.current_staff_id());

-- The once-a-minute check-in from every open portal page. p_active = they did
-- something since the last check-in.
create or replace function public.touch_presence(p_active boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare v_me uuid := public.current_staff_id();
begin
  if v_me is null then return; end if;
  insert into public.staff_presence (staff_id, last_seen_at, last_active_at)
  values (v_me, now(), case when p_active then now() end)
  on conflict (staff_id) do update
     set last_seen_at = now(),
         last_active_at = case when p_active then now() else public.staff_presence.last_active_at end;
end;
$$;
revoke all on function public.touch_presence(boolean) from public, anon;
grant execute on function public.touch_presence(boolean) to authenticated;
