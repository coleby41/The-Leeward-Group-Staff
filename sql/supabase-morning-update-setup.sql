create table if not exists public.morning_update_seen (
  staff_user_id uuid primary key references public.staff_users(id) on delete cascade,
  last_seen_at timestamptz not null default now(),
  last_seen_date date not null default current_date
);

alter table public.morning_update_seen enable row level security;

drop policy if exists "morning_update_seen_select_own" on public.morning_update_seen;
drop policy if exists "morning_update_seen_insert_own" on public.morning_update_seen;
drop policy if exists "morning_update_seen_update_own" on public.morning_update_seen;

create policy "morning_update_seen_select_own"
  on public.morning_update_seen for select
  to authenticated
  using (staff_user_id = public.current_staff_id());

create policy "morning_update_seen_insert_own"
  on public.morning_update_seen for insert
  to authenticated
  with check (staff_user_id = public.current_staff_id());

create policy "morning_update_seen_update_own"
  on public.morning_update_seen for update
  to authenticated
  using (staff_user_id = public.current_staff_id())
  with check (staff_user_id = public.current_staff_id());

revoke all on public.morning_update_seen from anon;
grant select, insert, update on public.morning_update_seen to authenticated;

select policyname, cmd from pg_policies
where schemaname = 'public' and tablename = 'morning_update_seen';
