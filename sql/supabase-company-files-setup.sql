-- =============================================================================
-- supabase-company-files-setup.sql  (Coleby, 2026-12-01)
--
-- 1. Company Files: a company-wide file area (not tied to a project).
--      company_files            one row per file
--      "company-files" bucket   private storage for them
--    Folders (fixed in js/company-files.js):
--      01 Company Insurance › COI Vendor Mass Report
--    Who can open it / delete in it is set per workgroup on the Workgroups
--    page (two new permissions below). Nobody adds files by hand; saved
--    all-vendors COI reports land here automatically.
--
-- 2. Project Files › 05 Contracts & Procurement gets two folders:
--      COI                 every vendor COI (old ones are moved here too)
--      COI Vendor Report   saved COI coverage reports for that project
--
-- Needs supabase-coi-coverage-setup.sql and the permissions system first.
-- Safe to run more than once.
-- =============================================================================


-- Permissions (Workgroups page) -------------------------------------------------
-- Super Admin always has both. Turn them on for other workgroups there.

insert into public.permissions (key, category, page_label, label, description, governed_by, sort_order) values
  ('company_files.view',   'Company Files', 'Company Files', 'View Company Files',
   'See the Company Files tab, open and download files in it', 'workgroup', 200),
  ('company_files.delete', 'Company Files', 'Company Files', 'Delete Company Files',
   'Delete files in Company Files (nobody can add files by hand)', 'workgroup', 201)
on conflict (key) do update set
  category = excluded.category, page_label = excluded.page_label, label = excluded.label,
  description = excluded.description, governed_by = excluded.governed_by, sort_order = excluded.sort_order;


-- company_files -----------------------------------------------------------------

create table if not exists public.company_files (
  id uuid primary key default gen_random_uuid(),
  folder text not null,                       -- e.g. 'company_insurance'
  subfolder text,                             -- e.g. 'coi_vendor_mass_report'
  bucket text not null default 'company-files',
  storage_path text not null,
  file_name text not null,
  file_size bigint,
  source text not null default 'report' check (source in ('report')),
  report_id text,                             -- generated_reports.report_id
  uploaded_by uuid default auth.uid(),
  uploaded_by_name text,
  created_at timestamptz not null default now()
);
create index if not exists company_files_folder_idx on public.company_files (folder, subfolder);

alter table public.company_files enable row level security;
revoke all on public.company_files from anon, authenticated;
grant select, insert, delete on public.company_files to authenticated;
grant all on public.company_files to service_role;

drop policy if exists company_files_select on public.company_files;
create policy company_files_select on public.company_files
  for select to authenticated using (public.has_permission('company_files.view'));

-- Only reports are added, by whoever saves one (not from the Company Files page).
drop policy if exists company_files_insert on public.company_files;
create policy company_files_insert on public.company_files
  for insert to authenticated with check (public.is_active_staff() and source = 'report');

drop policy if exists company_files_delete on public.company_files;
create policy company_files_delete on public.company_files
  for delete to authenticated using (public.has_permission('company_files.delete'));

insert into storage.buckets (id, name, public)
select 'company-files', 'company-files', false
where not exists (select 1 from storage.buckets where id = 'company-files');

drop policy if exists company_files_bucket_read on storage.objects;
create policy company_files_bucket_read on storage.objects
  for select to authenticated using (bucket_id = 'company-files' and public.has_permission('company_files.view'));
drop policy if exists company_files_bucket_insert on storage.objects;
create policy company_files_bucket_insert on storage.objects
  for insert to authenticated with check (bucket_id = 'company-files' and public.is_active_staff());
drop policy if exists company_files_bucket_delete on storage.objects;
create policy company_files_bucket_delete on storage.objects
  for delete to authenticated using (bucket_id = 'company-files' and public.has_permission('company_files.delete'));


-- Project Files: COI folders ----------------------------------------------------

-- Saved project COI reports are project_files rows with source 'coi_report'.
do $$
declare allowed text;
begin
  select string_agg(quote_literal(v), ', ' order by v) into allowed
  from (
    select unnest(array['upload', 'form_submission', 'incident_report', 'back_charge', 'vpo', 'invoice', 'bid', 'contract', 'coi_report']) as v
    union
    select distinct source from public.project_files where source is not null
  ) s;
  alter table public.project_files drop constraint if exists project_files_source_check;
  execute format('alter table public.project_files add constraint project_files_source_check check (source in (%s))', allowed);
end $$;

-- Every certificate's PDF shows in 05 Contracts & Procurement › COI.
-- (Only the folder it's listed under changes; the stored file stays put.)
update public.project_files pf
   set subfolder = 'coi', sub_subfolder = null
  from public.vendor_cois c
 where c.file_id = pf.id
   and pf.category = 'contracts_procurement'
   and pf.subfolder is distinct from 'coi';

-- ...and every new one, however it was uploaded (vendor portal, vendor page,
-- Accounts › Add certificate).
create or replace function public.file_coi_in_coi_folder()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.file_id is not null then
    update public.project_files
       set subfolder = 'coi', sub_subfolder = null
     where id = new.file_id and category = 'contracts_procurement' and subfolder is distinct from 'coi';
  end if;
  return new;
end;
$$;

drop trigger if exists vendor_cois_file_in_coi_folder on public.vendor_cois;
create trigger vendor_cois_file_in_coi_folder
  after insert or update of file_id on public.vendor_cois
  for each row execute function public.file_coi_in_coi_folder();


-- Check ------------------------------------------------------------------------
--   select subfolder, count(*) from public.project_files
--    where id in (select file_id from public.vendor_cois) group by 1;     -- all 'coi'

-- UNDO -------------------------------------------------------------------------
-- drop trigger if exists vendor_cois_file_in_coi_folder on public.vendor_cois;
-- drop function if exists public.file_coi_in_coi_folder();
-- update public.project_files set subfolder = 'vendors' where subfolder = 'coi';
-- drop table if exists public.company_files;
-- delete from public.permissions where key in ('company_files.view', 'company_files.delete');
