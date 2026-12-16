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
