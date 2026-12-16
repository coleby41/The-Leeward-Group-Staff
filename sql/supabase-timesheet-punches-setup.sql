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

create unique index if not exists timesheet_punches_one_open
  on public.timesheet_punches (timesheet_id) where ended_at is null;

alter table public.timesheet_entries
  add column if not exists pto_hours numeric(5, 2) not null default 0;

alter table public.timesheet_entries
  add column if not exists break_minutes integer not null default 0;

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
