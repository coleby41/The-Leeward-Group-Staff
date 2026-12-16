alter table public.project_files
  add column if not exists vendor_access text not null default 'inherit',
  add column if not exists vendor_company_ids bigint[] not null default '{}',
  add column if not exists vendor_folder_label text,
  add column if not exists vendor_shared_at timestamptz;

do $$ begin
  alter table public.project_files
    add constraint project_files_vendor_access_check check (vendor_access in ('inherit', 'staff', 'all', 'some'));
exception when duplicate_object then null; end $$;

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

drop policy if exists "pfva_select_staff" on public.project_folder_vendor_access;
create policy "pfva_select_staff" on public.project_folder_vendor_access for select to authenticated using (true);
drop policy if exists "pfva_write_staff" on public.project_folder_vendor_access;
create policy "pfva_write_staff" on public.project_folder_vendor_access for all to authenticated using (true) with check (true);

revoke all on public.project_folder_vendor_access from anon;
grant select, insert, update, delete on public.project_folder_vendor_access to authenticated;

create table if not exists public.vendor_file_views (
  company_id bigint not null references public."Companies"(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  seen_at timestamptz not null default now(),
  primary key (company_id, project_id)
);
alter table public.vendor_file_views enable row level security;
revoke all on public.vendor_file_views from anon, authenticated;
