create table if not exists public.incident_report_drafts (
  id uuid primary key default gen_random_uuid(),
  project_id uuid references public.projects(id) on delete cascade,
  fields jsonb not null default '{}'::jsonb,
  attachments jsonb not null default '[]'::jsonb,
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
