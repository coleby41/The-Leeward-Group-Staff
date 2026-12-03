-- ============================================================================
-- Incident reports: the approver can fix the date (2026-12-03)
--
-- If the only thing wrong with a report is its date, the assigned approver
-- changes it and approves, instead of rejecting it back to the submitter.
--
-- Rules (enforced here, not just in the page):
--   - only the report's assigned approver, or Super Admin / IT
--   - only while the report is waiting for approval
--   - no future dates (New York time)
-- Every change is logged on the report's history as "date_changed" with
-- "old → new" in the note.
--
-- Safe to run more than once.
-- ============================================================================

-- 1. Allow the new history entry.
alter table public.incident_report_events drop constraint if exists incident_report_events_event_type_check;
alter table public.incident_report_events
  add constraint incident_report_events_event_type_check
  check (event_type in ('submitted', 'rejected', 'resubmitted', 'approved', 'date_changed'));

-- 2. Change the date.
create or replace function public.set_incident_report_date(p_report_id uuid, p_date date)
returns date
language plpgsql
security definer
set search_path = public
as $$
declare
  v_report public.incident_reports;
  v_me uuid := public.current_staff_id();
  v_today date := (now() at time zone 'America/New_York')::date;
begin
  select * into v_report from public.incident_reports where id = p_report_id;
  if not found then
    raise exception 'That incident report was not found.';
  end if;

  if not (v_report.assigned_approver_id = v_me or public.is_workgroup('IT') or public.is_super_admin()) then
    raise exception 'Only this report''s approver can change its date.';
  end if;

  if v_report.status <> 'pending_approval' then
    raise exception 'The date can only be changed while the report is waiting for approval.';
  end if;

  if p_date is null or p_date > v_today then
    raise exception 'Pick today or an earlier day.';
  end if;

  if p_date = v_report.report_date then
    return p_date;
  end if;

  update public.incident_reports set report_date = p_date where id = p_report_id;

  perform public.log_incident_report_event(
    p_report_id, 'date_changed',
    to_char(v_report.report_date, 'Mon FMDD, YYYY') || ' → ' || to_char(p_date, 'Mon FMDD, YYYY')
  );

  return p_date;
end;
$$;

revoke all on function public.set_incident_report_date(uuid, date) from public, anon;
grant execute on function public.set_incident_report_date(uuid, date) to authenticated;
