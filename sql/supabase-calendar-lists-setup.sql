-- ============================================================================
-- Your own calendars (Coleby, 2026-11-30) — pages/calendar.html
--
-- Create › Calendar makes a new calendar (name + color) that shows on the
-- left under "My calendars". New / edited events pick which calendar they go
-- on. Calendars are private to the person who made them.
--
--   1. staff_calendars: one row per calendar (only you see / change yours).
--   2. my_calendar_events.calendar_id: which calendar an event is on.
--      Empty = the built-in "My events". Deleting a calendar moves its
--      events back to "My events".
--
-- Run after supabase-my-calendar-setup.sql and supabase-staff-calendar-setup.sql.
-- Then redeploy: supabase functions deploy staff-calendar
-- Safe to re-run.
-- ============================================================================

create table if not exists public.staff_calendars (
  id uuid primary key default gen_random_uuid(),
  staff_id uuid not null default public.current_staff_id() references public.staff_users(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 60),
  color text not null default '#2f6db0' check (color ~ '^#[0-9a-fA-F]{6}$'),
  created_at timestamptz not null default now()
);
create index if not exists staff_calendars_staff_idx on public.staff_calendars (staff_id, created_at);

alter table public.staff_calendars enable row level security;
revoke all on public.staff_calendars from anon, authenticated;
grant select, insert, update, delete on public.staff_calendars to authenticated;
grant all on public.staff_calendars to service_role;

drop policy if exists staff_calendars_own on public.staff_calendars;
create policy staff_calendars_own on public.staff_calendars
  for all to authenticated
  using (staff_id = public.current_staff_id())
  with check (staff_id = public.current_staff_id());

alter table public.my_calendar_events
  add column if not exists calendar_id uuid references public.staff_calendars(id) on delete set null;
create index if not exists my_calendar_events_calendar_idx on public.my_calendar_events (calendar_id);

-- Sanity check: should return the table and the new column.
select 'staff_calendars' as what, count(*) as rows from public.staff_calendars
union all
select 'my_calendar_events.calendar_id', count(*) from information_schema.columns
 where table_schema = 'public' and table_name = 'my_calendar_events' and column_name = 'calendar_id';
