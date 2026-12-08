-- ============================================================================
-- Time off requests, PTO balance, My info, year-end forms (2026-12-07)
-- pages/timesheet.html (Time off + My info tabs), manage-employees.html
-- (approve / decline), payroll-tools.html (PTO balance, Year-end forms),
-- calendar.html (Timesheets + Time off calendars).
--
-- Run AFTER supabase-timesheet-punches-setup.sql. Safe to re-run.
--
-- Choices (Coleby):
--   * Accounting types each person's PTO balance (payroll_employees.pto_balance_hours).
--     Approving a PTO request takes its hours off that balance.
--   * Only the person's manager approves (Super Admin can too).
--   * Managers see their team's approved time off on the calendar.
--   * Approved PTO is written into the person's timecard (pto_hours) for each
--     weekday, in whatever pay periods exist for those days.
-- ============================================================================

-- 1. PTO balance -------------------------------------------------------------
alter table public.payroll_employees
  add column if not exists pto_balance_hours numeric(6, 2) not null default 0;

-- 2. Time off requests -------------------------------------------------------
create table if not exists public.time_off_requests (
  id uuid primary key default gen_random_uuid(),
  staff_id uuid not null references public.staff_users(id) on delete cascade,
  kind text not null default 'PTO' check (kind in ('PTO', 'Unpaid')),
  start_date date not null,
  end_date date not null,
  hours_per_day numeric(4, 2) not null default 8 check (hours_per_day > 0 and hours_per_day <= 24),
  hours numeric(6, 2) not null default 0,       -- weekdays x hours_per_day
  note text,
  status text not null default 'Pending' check (status in ('Pending', 'Approved', 'Declined', 'Canceled')),
  decided_by uuid references public.staff_users(id),
  decided_at timestamptz,
  decline_reason text,
  created_at timestamptz not null default now(),
  check (end_date >= start_date)
);
create index if not exists time_off_requests_staff_idx on public.time_off_requests (staff_id, start_date);
create index if not exists time_off_requests_dates_idx on public.time_off_requests (start_date, end_date);

alter table public.time_off_requests enable row level security;

-- Read: yourself, your manager (is_manager_of), Accounting/Office/Super Admin.
drop policy if exists "time_off_select" on public.time_off_requests;
create policy "time_off_select" on public.time_off_requests for select to authenticated
  using (public.is_manager_of(staff_id) or public.has_payroll_access());

-- Create: only your own, only as Pending.
drop policy if exists "time_off_insert" on public.time_off_requests;
create policy "time_off_insert" on public.time_off_requests for insert to authenticated
  with check (staff_id = public.current_staff_id() and status = 'Pending' and decided_by is null);

-- Change: only to cancel your own pending request. Approving / declining goes
-- through decide_time_off() below.
drop policy if exists "time_off_cancel" on public.time_off_requests;
create policy "time_off_cancel" on public.time_off_requests for update to authenticated
  using (staff_id = public.current_staff_id() and status = 'Pending')
  with check (staff_id = public.current_staff_id() and status = 'Canceled');

grant select, insert, update on public.time_off_requests to authenticated;

-- Manager approves or declines.
create or replace function public.decide_time_off(p_id uuid, p_approve boolean, p_reason text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  r public.time_off_requests;
  v_me uuid := public.current_staff_id();
  v_pe public.payroll_employees;
  v_day date;
  v_pp uuid;
  v_ts uuid;
  v_label text;
begin
  select * into r from public.time_off_requests where id = p_id for update;
  if r.id is null then raise exception 'That request no longer exists.'; end if;
  if r.status <> 'Pending' then raise exception 'That request was already %.', lower(r.status); end if;
  if not public.is_manager_of(r.staff_id) then raise exception 'Only this person''s manager can decide this.'; end if;
  if r.staff_id = v_me and not public.is_super_admin() then raise exception 'You can''t approve your own time off.'; end if;
  if not p_approve and nullif(btrim(coalesce(p_reason, '')), '') is null then raise exception 'Add a reason when you decline.'; end if;

  update public.time_off_requests
     set status = case when p_approve then 'Approved' else 'Declined' end,
         decided_by = v_me, decided_at = now(),
         decline_reason = case when p_approve then null else left(btrim(p_reason), 500) end
   where id = p_id;

  v_label := to_char(r.start_date, 'Mon FMDD') ||
             case when r.end_date > r.start_date then ' – ' || to_char(r.end_date, 'Mon FMDD') else '' end;

  if p_approve and r.kind = 'PTO' then
    select * into v_pe from public.payroll_employees where staff_id = r.staff_id;
    if v_pe.id is not null then
      update public.payroll_employees set pto_balance_hours = pto_balance_hours - r.hours where id = v_pe.id;
      -- Write PTO into each weekday's timecard.
      v_day := r.start_date;
      while v_day <= r.end_date loop
        if extract(isodow from v_day) < 6 then
          select id into v_pp from public.pay_periods where v_day between start_date and end_date limit 1;
          if v_pp is not null then
            select id into v_ts from public.timesheets where payroll_employee_id = v_pe.id and pay_period_id = v_pp;
            if v_ts is null then
              insert into public.timesheets (payroll_employee_id, pay_period_id, status)
              values (v_pe.id, v_pp, 'In Progress') returning id into v_ts;
            end if;
            insert into public.timesheet_entries (timesheet_id, work_date, pto_hours)
            values (v_ts, v_day, r.hours_per_day)
            on conflict (timesheet_id, work_date)
            do update set pto_hours = public.timesheet_entries.pto_hours + excluded.pto_hours;
          end if;
          v_pp := null; v_ts := null;
        end if;
        v_day := v_day + 1;
      end loop;
    end if;
  end if;

  insert into public.notifications (user_id, title, message, type)
  values (r.staff_id,
          case when p_approve then 'Time off approved' else 'Time off declined' end,
          case when p_approve then 'Your ' || r.kind || ' for ' || v_label || ' (' || r.hours || ' hrs) was approved.'
               else 'Your ' || r.kind || ' for ' || v_label || ' was declined: ' || btrim(p_reason) end,
          'timesheet');
end;
$$;
revoke all on function public.decide_time_off(uuid, boolean, text) from public, anon;
grant execute on function public.decide_time_off(uuid, boolean, text) to authenticated;

-- Tell everyone in Accounting (used for new W-4 / direct deposit forms).
create or replace function public.notify_accounting(p_title text, p_message text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if public.current_staff_id() is null then raise exception 'Please sign in again.'; end if;
  insert into public.notifications (user_id, title, message, type)
  select su.id, left(p_title, 120), left(p_message, 500), 'timesheet'
    from public.staff_users su
   where su.active is not false and 'Accounting' = any(su.workgroup);
end;
$$;
revoke all on function public.notify_accounting(text, text) from public, anon;
grant execute on function public.notify_accounting(text, text) to authenticated;

-- 3. My info -----------------------------------------------------------------
-- Phone stays on staff_users (update_my_profile). Address and emergency
-- contact live here so only you and Accounting can read them.
create table if not exists public.staff_personal_info (
  staff_id uuid primary key references public.staff_users(id) on delete cascade,
  home_address text,
  emergency_name text,
  emergency_phone text,
  updated_at timestamptz not null default now()
);
alter table public.staff_personal_info enable row level security;
drop policy if exists "personal_info_select" on public.staff_personal_info;
create policy "personal_info_select" on public.staff_personal_info for select to authenticated
  using (staff_id = public.current_staff_id() or public.has_payroll_access());
drop policy if exists "personal_info_write" on public.staff_personal_info;
create policy "personal_info_write" on public.staff_personal_info for all to authenticated
  using (staff_id = public.current_staff_id() or public.has_payroll_access())
  with check (staff_id = public.current_staff_id() or public.has_payroll_access());
grant select, insert, update on public.staff_personal_info to authenticated;

-- 4. Documents + year-end forms ----------------------------------------------
-- Year-end forms are staff_documents rows Accounting adds to the person's
-- folder (from_accounting = true). The Time Clock banner shows until
-- viewed_at is set.
alter table public.staff_documents add column if not exists tax_year integer;
alter table public.staff_documents add column if not exists from_accounting boolean not null default false;
alter table public.staff_documents add column if not exists sent_by uuid references public.staff_users(id);
alter table public.staff_documents add column if not exists viewed_at timestamptz;

alter table public.staff_documents enable row level security;
drop policy if exists "staff_documents_rows_select" on public.staff_documents;
create policy "staff_documents_rows_select" on public.staff_documents for select to authenticated
  using (user_id = public.current_staff_id() or public.has_payroll_access());
drop policy if exists "staff_documents_rows_insert" on public.staff_documents;
create policy "staff_documents_rows_insert" on public.staff_documents for insert to authenticated
  with check ((user_id = public.current_staff_id() and from_accounting = false) or public.has_payroll_access());
drop policy if exists "staff_documents_rows_update" on public.staff_documents;
create policy "staff_documents_rows_update" on public.staff_documents for update to authenticated
  using (user_id = public.current_staff_id() or public.has_payroll_access())
  with check (user_id = public.current_staff_id() or public.has_payroll_access());
-- Staff can delete their own uploads, not forms Accounting sent them.
drop policy if exists "staff_documents_rows_delete" on public.staff_documents;
create policy "staff_documents_rows_delete" on public.staff_documents for delete to authenticated
  using ((user_id = public.current_staff_id() and from_accounting = false) or public.has_payroll_access());
grant select, insert, update, delete on public.staff_documents to authenticated;

-- Storage: let staff upload into their OWN folder too (this is why
-- "My Documents" uploads failed — only payroll could write before).
drop policy if exists "staff_documents_authenticated" on storage.objects;
create policy "staff_documents_authenticated"
on storage.objects for all to authenticated
using (
  bucket_id = 'staff-documents'
  and (public.has_payroll_access() or public.try_uuid((storage.foldername(name))[1]) = public.current_staff_id())
)
with check (
  bucket_id = 'staff-documents'
  and (public.has_payroll_access() or public.try_uuid((storage.foldername(name))[1]) = public.current_staff_id())
);

-- Sanity checks
-- select count(*) from public.time_off_requests;
-- select pto_balance_hours from public.payroll_employees limit 5;
-- select column_name from information_schema.columns where table_name = 'staff_documents';
