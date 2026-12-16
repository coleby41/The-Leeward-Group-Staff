alter table public.form_templates
  add column if not exists default_category text,
  add column if not exists default_subfolder text;


alter table public.form_submissions
  add column if not exists project_id uuid references public.projects(id) on delete cascade;

create index if not exists form_submissions_project_id_idx on public.form_submissions (project_id);


create table if not exists public.project_files (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  category text not null,
  subfolder text not null,
  bucket text not null default 'project-documents' check (bucket in ('project-documents', 'form-submissions')),
  storage_path text not null,
  file_name text not null,
  source text not null default 'upload' check (source in ('upload', 'form_submission')),
  form_submission_id uuid references public.form_submissions(id) on delete set null,
  uploaded_by uuid references public.staff_users(id),
  uploaded_by_name text,
  created_at timestamptz not null default now()
);

create index if not exists project_files_project_id_idx on public.project_files (project_id);
create index if not exists project_files_category_idx on public.project_files (project_id, category, subfolder);
create index if not exists project_files_form_submission_id_idx on public.project_files (form_submission_id);

alter table public.project_files enable row level security;

create policy "project_files_select_authenticated"
  on public.project_files for select
  to authenticated
  using (true);

create policy "project_files_insert_authenticated"
  on public.project_files for insert
  to authenticated
  with check (true);

create policy "project_files_update_authenticated"
  on public.project_files for update
  to authenticated
  using (true)
  with check (true);

create policy "project_files_delete_authenticated"
  on public.project_files for delete
  to authenticated
  using (true);

revoke all on public.project_files from anon;
grant select, insert, update, delete on public.project_files to authenticated;

create or replace function public.set_project_files_defaults()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.uploaded_by is null then
    new.uploaded_by := public.current_staff_id();
  end if;
  return new;
end;
$$;

drop trigger if exists project_files_set_defaults on public.project_files;
create trigger project_files_set_defaults
  before insert on public.project_files
  for each row execute function public.set_project_files_defaults();


create or replace function public.file_form_submission()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_category text;
  v_subfolder text;
begin
  if new.project_id is null then
    return new;
  end if;

  select default_category, default_subfolder
    into v_category, v_subfolder
    from public.form_templates
    where id = new.form_id;

  if v_category is null or v_subfolder is null then
    return new;
  end if;

  insert into public.project_files (
    project_id, category, subfolder, bucket, storage_path, file_name,
    source, form_submission_id, uploaded_by, uploaded_by_name
  ) values (
    new.project_id, v_category, v_subfolder, 'form-submissions', new.pdf_path,
    coalesce(new.file_name, new.form_title || '.pdf'),
    'form_submission', new.id, new.submitted_by, new.submitted_by_name
  );

  return new;
end;
$$;

drop trigger if exists form_submissions_file_on_insert on public.form_submissions;
create trigger form_submissions_file_on_insert
  after insert on public.form_submissions
  for each row execute function public.file_form_submission();
