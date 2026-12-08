-- ============================================================================
-- Time Clock: live punches + breaks, and PTO back on timesheet_entries
-- (2026-12-07)
--
-- Run AFTER supabase-timesheet-workflow-setup.sql,
-- supabase-timesheet-clockinout-setup.sql and supabase-rls-lockdown.sql.
-- Safe to re-run.
--
-- How it works (pages/timesheet.html, js/timesheet.js):
--   * Every Punch In / Start break / End break / Punch Out writes a row here.
--     A row is one stretch of time: kind 'work' or 'break', started_at, and
--     ended_at (null while it's still running).
--   * Punch In  -> opens a 'work' row
--     Start break -> closes the work row, opens a 'break' row
--     End break -> closes the break row, opens a new 'work' row
--     Punch Out -> closes whatever is open
--   * After every change the page rolls that day up into timesheet_entries
--     (clock_in = first work start, clock_out = last work end,
--     regular_hours = closed work time, break_minutes = closed break time),
--     so Manage Employees / Payroll Tools / the PDF keep reading the same
--     columns they always have.
--   * Overtime and PTO stay typed by the employee (day popup).
--   * source = 'manual' when the employee added or changed a time by hand;
--     the timecard shows those days as "Edited".
-- ============================================================================

create table if not exists public.timesheet_punches (
  id uuid primary key default gen_random_uuid(),
  timesheet_id uuid not null references public.timesheets(id) on delete cascade,
  work_date date not null,
  kind text not null default 'work' check (kind in ('work', 'break')),
  started_at timestamptz not null,
  ended_at timestamptz,
  source text not null default 'punch' check (source in ('punch', 'manual')),
  created_at timestamptz not null default now(),
  check (ended_at is null or ended_at >= started_at)
);

create index if not exists timesheet_punches_timesheet_idx on public.timesheet_punches (timesheet_id, work_date);

-- Only one thing can be running at a time per timesheet.
create unique index if not exists timesheet_punches_one_open
  on public.timesheet_punches (timesheet_id) where ended_at is null;

alter table public.timesheet_entries
  add column if not exists pto_hours numeric(5, 2) not null default 0;

alter table public.timesheet_entries
  add column if not exists break_minutes integer not null default 0;

-- RLS: same people as timesheet_entries (the employee, Accounting/payroll;
-- their manager can read).
alter table public.timesheet_punches enable row level security;

drop policy if exists "timesheet_punches_select" on public.timesheet_punches;
create policy "timesheet_punches_select"
  on public.timesheet_punches for select
  to authenticated
  using (
    public.has_payroll_access()
    or exists (
      select 1 from public.timesheets ts
      join public.payroll_employees pe on pe.id = ts.payroll_employee_id
      where ts.id = timesheet_punches.timesheet_id
        and (pe.staff_id = public.current_staff_id() or public.is_manager_of(pe.staff_id))
    )
  );

drop policy if exists "timesheet_punches_write" on public.timesheet_punches;
create policy "timesheet_punches_write"
  on public.timesheet_punches for all
  to authenticated
  using (
    public.has_payroll_access()
    or exists (
      select 1 from public.timesheets ts
      join public.payroll_employees pe on pe.id = ts.payroll_employee_id
      where ts.id = timesheet_punches.timesheet_id and pe.staff_id = public.current_staff_id()
    )
  )
  with check (
    public.has_payroll_access()
    or exists (
      select 1 from public.timesheets ts
      join public.payroll_employees pe on pe.id = ts.payroll_employee_id
      where ts.id = timesheet_punches.timesheet_id and pe.staff_id = public.current_staff_id()
    )
  );

grant select, insert, update, delete on public.timesheet_punches to authenticated;

-- Sanity checks
-- select count(*) from public.timesheet_punches;
-- select column_name from information_schema.columns
--   where table_name = 'timesheet_entries' and column_name in ('pto_hours', 'break_minutes');
