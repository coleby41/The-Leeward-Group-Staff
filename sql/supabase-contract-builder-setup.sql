alter table public.projects add column if not exists owner_entity text;
alter table public.projects add column if not exists site_county text;
alter table public.projects add column if not exists lender_name text;


drop view if exists public.projects_overview cascade;
create view public.projects_overview
with (security_invoker = true)
as
select * from public.projects;
grant select on public.projects_overview to authenticated;


alter table public.project_vendor_contracts add column if not exists builder jsonb;
alter table public.project_vendor_contracts add column if not exists builder_status text;
alter table public.project_vendor_contracts add column if not exists builder_missing text[] not null default '{}';
alter table public.project_vendor_contracts add column if not exists builder_updated_by_name text;
alter table public.project_vendor_contracts add column if not exists draft_path text;
alter table public.project_vendor_contracts add column if not exists layout jsonb;
alter table public.project_vendor_contracts add column if not exists generated boolean not null default false;
alter table public.project_vendor_contracts add column if not exists vendor_initials text;
alter table public.project_vendor_contracts add column if not exists countersigned_file_id uuid references public.project_files(id) on delete set null;
alter table public.project_vendor_contracts add column if not exists countersigned_at timestamptz;
alter table public.project_vendor_contracts add column if not exists countersigner_name text;
alter table public.project_vendor_contracts add column if not exists countersigner_title text;
alter table public.project_vendor_contracts add column if not exists countersigner_user_id uuid;
alter table public.project_vendor_contracts add column if not exists countersigner_ip text;
alter table public.project_vendor_contracts add column if not exists agreement_date date;

alter table public.project_vendor_contracts drop constraint if exists project_vendor_contracts_builder_status_check;
alter table public.project_vendor_contracts add constraint project_vendor_contracts_builder_status_check
  check (builder_status is null or builder_status in ('draft', 'not_completed', 'ready', 'sent'));


alter table public."Companies" add column if not exists "ContractExempt" boolean not null default false;

