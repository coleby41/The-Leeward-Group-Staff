-- ============================================================================
-- supabase-vendor-file-sharing-setup.sql   (2026-12-08)
-- ============================================================================
-- Vendors can see some project files in the Vendor Portal (view and download
-- only, no emails). Staff choose "Vendor access" on a folder or a file on the
-- project's Files page:
--
--   folder:  staff  = staff only (default when there's no row)
--            all    = every vendor on the project
--            some   = only the vendors in company_ids
--   file:    inherit (default) = whatever its folder says
--            staff / all / some = same meanings, overrides the folder
--
-- A file in a folder-inside-a-folder (sub_subfolder) with no setting of its
-- own uses its folder's row, then the parent subfolder's row.
--
-- The vendor side never queries these tables: vendor-api (service key)
-- works out what a vendor may see and hands out short signed links. Vendors
-- also only see files once the project is unlocked (paperwork approved).
--
-- `label` / vendor_folder_label: the folder's name as vendors see it
-- ("Plans / Architectural"), saved by the staff page when access is set,
-- since the folder names live in js/project-fields.js, not the database.
--
-- Safe to re-run.
-- ============================================================================

-- 1. Per-file setting ---------------------------------------------------------
alter table public.project_files
  add column if not exists vendor_access text not null default 'inherit',
  add column if not exists vendor_company_ids bigint[] not null default '{}',
  add column if not exists vendor_folder_label text,
  add column if not exists vendor_shared_at timestamptz;

do $$ begin
  alter table public.project_files
    add constraint project_files_vendor_access_check check (vendor_access in ('inherit', 'staff', 'all', 'some'));
exception when duplicate_object then null; end $$;

-- 2. Per-folder setting -------------------------------------------------------
-- '' (not null) for the levels a folder doesn't have, so the unique key works.
create table if not exists public.project_folder_vendor_access (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  category text not null,
  subfolder text not null default '',
  sub_subfolder text not null default '',
  access text not null default 'staff' check (access in ('staff', 'all', 'some')),
  company_ids bigint[] not null default '{}',
  label text,
  updated_by uuid,
  updated_by_name text,
  updated_at timestamptz not null default now(),
  unique (project_id, category, subfolder, sub_subfolder)
);
create index if not exists project_folder_vendor_access_project_idx on public.project_folder_vendor_access (project_id);

alter table public.project_folder_vendor_access enable row level security;

-- Same as project_files: every signed-in staff member (2026-08-31 flattening).
drop policy if exists "pfva_select_staff" on public.project_folder_vendor_access;
create policy "pfva_select_staff" on public.project_folder_vendor_access for select to authenticated using (true);
drop policy if exists "pfva_write_staff" on public.project_folder_vendor_access;
create policy "pfva_write_staff" on public.project_folder_vendor_access for all to authenticated using (true) with check (true);

revoke all on public.project_folder_vendor_access from anon;
grant select, insert, update, delete on public.project_folder_vendor_access to authenticated;

-- 3. When each vendor last opened a project's files ("New" tags) -----------
-- Written only by vendor-api (service key); staff don't need it.
create table if not exists public.vendor_file_views (
  company_id bigint not null references public."Companies"(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  seen_at timestamptz not null default now(),
  primary key (company_id, project_id)
);
alter table public.vendor_file_views enable row level security;
revoke all on public.vendor_file_views from anon, authenticated;
