alter table public.project_files
  add column if not exists sub_subfolder text;

create index if not exists project_files_sub_subfolder_idx
  on public.project_files (project_id, category, subfolder, sub_subfolder);
