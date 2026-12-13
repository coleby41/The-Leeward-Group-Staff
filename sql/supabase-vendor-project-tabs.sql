-- Vendor project page tabs (Coleby, 2026-12-10)
--   Vendor Portal project page: Overview · Billing · Files · Schedule.
--
--   1. project_notes: tagged notes per project (Hours, Door code, Parking …).
--      Staff edit them on Project Overview (js/project-notes.js); every vendor
--      awarded on the project sees them on their Overview (vendor-api).
--   2. schedule_tasks.is_inspection: marks a timeline milestone as an
--      inspection. The task's Contractor (contractor_id) is the vendor it's for.
--   3. schedule_vendor_changes: when staff move the dates of a task that has a
--      vendor, a row is written here (trigger). bid-invites "schedule_notify"
--      emails the vendor; the vendor taps "Got it" in the portal (seen_at),
--      and staff see that in the task drawer.
--
-- Safe to run more than once.

-- 1. Project notes ----------------------------------------------------------------------

create table if not exists public.project_notes (
  project_id uuid primary key references public.projects(id) on delete cascade,
  notes jsonb not null default '[]'::jsonb,      -- [{ "tag": "Hours", "text": "Mon–Fri 7–5" }, …]
  updated_at timestamptz not null default now(),
  updated_by_name text,
  check (jsonb_typeof(notes) = 'array')
);
-- 2026-12-13: contacts list beside the notes (see sql/supabase-project-notes-contacts.sql)
alter table public.project_notes add column if not exists contacts jsonb not null default '[]'::jsonb;
alter table public.project_notes enable row level security;
revoke all on public.project_notes from anon;
grant select, insert, update on public.project_notes to authenticated;
grant all on public.project_notes to service_role;

drop policy if exists project_notes_staff on public.project_notes;
create policy project_notes_staff on public.project_notes
  for all to authenticated
  using (public.can_see_project(project_id))
  with check (public.can_see_project(project_id));


-- 2. Inspections on the timeline --------------------------------------------------------

alter table public.schedule_tasks add column if not exists is_inspection boolean not null default false;


-- 3. Date changes the vendor needs to know about ----------------------------------------

create table if not exists public.schedule_vendor_changes (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  task_id uuid not null references public.schedule_tasks(id) on delete cascade,
  company_id bigint not null references public."Companies"(id) on delete cascade,
  task_name text,
  old_start date, old_end date,
  new_start date, new_end date,
  changed_at timestamptz not null default now(),
  changed_by_name text,
  emailed_at timestamptz,
  seen_at timestamptz,
  seen_by_name text
);
create index if not exists schedule_vendor_changes_project_idx on public.schedule_vendor_changes (project_id);
create index if not exists schedule_vendor_changes_task_idx on public.schedule_vendor_changes (task_id);
create index if not exists schedule_vendor_changes_company_idx on public.schedule_vendor_changes (company_id);

alter table public.schedule_vendor_changes enable row level security;
revoke all on public.schedule_vendor_changes from anon, authenticated;
grant select on public.schedule_vendor_changes to authenticated;
grant all on public.schedule_vendor_changes to service_role;
drop policy if exists schedule_vendor_changes_select on public.schedule_vendor_changes;
create policy schedule_vendor_changes_select on public.schedule_vendor_changes
  for select to authenticated using (public.can_see_project(project_id));

-- One open change per task: moving a task twice before the vendor sees it
-- keeps the original "was" dates and updates the "now" dates.
create or replace function public.track_schedule_vendor_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_open uuid;
  v_who text;
begin
  if new.contractor_id is null
     or old.contractor_id is distinct from new.contractor_id
     or (old.start_date is not distinct from new.start_date and old.end_date is not distinct from new.end_date) then
    return new;
  end if;
  select full_name into v_who from public.staff_users where id = public.current_staff_id();
  select id into v_open from public.schedule_vendor_changes
   where task_id = new.id and company_id = new.contractor_id and seen_at is null
   order by changed_at desc limit 1;
  if v_open is not null then
    update public.schedule_vendor_changes
       set new_start = new.start_date, new_end = new.end_date, task_name = new.name,
           changed_at = now(), changed_by_name = coalesce(v_who, changed_by_name), emailed_at = null
     where id = v_open;
  else
    insert into public.schedule_vendor_changes (project_id, task_id, company_id, task_name, old_start, old_end, new_start, new_end, changed_by_name)
    values (new.project_id, new.id, new.contractor_id, new.name, old.start_date, old.end_date, new.start_date, new.end_date, v_who);
  end if;
  return new;
end;
$$;

drop trigger if exists schedule_tasks_vendor_change on public.schedule_tasks;
create trigger schedule_tasks_vendor_change
  after update of start_date, end_date on public.schedule_tasks
  for each row execute function public.track_schedule_vendor_change();

-- Sanity check: should return 4 rows, all true.
select 'project_notes' as thing, to_regclass('public.project_notes') is not null as ok
union all select 'schedule_vendor_changes', to_regclass('public.schedule_vendor_changes') is not null
union all select 'schedule_tasks.is_inspection', exists (select 1 from information_schema.columns where table_name = 'schedule_tasks' and column_name = 'is_inspection')
union all select 'trigger', exists (select 1 from pg_trigger where tgname = 'schedule_tasks_vendor_change');
