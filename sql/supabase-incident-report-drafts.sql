-- ============================================================================
-- Incident report drafts: "Save for later" (2026-12-03)
--
-- A half-filled incident report can be saved and finished later. Drafts live
-- in their own table so saving one never touches incident_reports: no
-- "submitted" timeline entry, no approver notification, no IR number.
--
-- Every active staff member can see, continue and delete every draft
-- (Coleby: "everyone can see that"). When a draft is submitted, the page
-- inserts a normal incident report and deletes the draft row.
--
-- Draft attachments are uploaded to the existing incident-report-attachments
-- bucket under drafts/<draft id>/...; a submitted report keeps pointing at
-- those same files.
--
-- Safe to run more than once.
-- ============================================================================

create table if not exists public.incident_report_drafts (
  id uuid primary key default gen_random_uuid(),
  project_id uuid references public.projects(id) on delete cascade,
  fields jsonb not null default '{}'::jsonb,       -- price, buildings, unit_numbers, person, reason, change_in_scope, who_caused
  attachments jsonb not null default '[]'::jsonb,  -- [{ name, path, kind }]
  created_by uuid,
  created_by_name text,
  updated_by uuid,
  updated_by_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists incident_report_drafts_updated_idx on public.incident_report_drafts (updated_at desc);

alter table public.incident_report_drafts enable row level security;

drop policy if exists "incident_report_drafts_all_staff" on public.incident_report_drafts;
create policy "incident_report_drafts_all_staff"
  on public.incident_report_drafts for all
  to authenticated
  using (public.is_active_staff())
  with check (public.is_active_staff());

revoke all on public.incident_report_drafts from anon;
grant select, insert, update, delete on public.incident_report_drafts to authenticated;

-- Keep updated_at current on every save.
create or replace function public.incident_report_drafts_touch()
returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists incident_report_drafts_touch on public.incident_report_drafts;
create trigger incident_report_drafts_touch
  before update on public.incident_report_drafts
  for each row execute function public.incident_report_drafts_touch();

-- Check:  select count(*) from public.incident_report_drafts;   -- 0 to start
