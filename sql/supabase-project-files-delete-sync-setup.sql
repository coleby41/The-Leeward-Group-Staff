create or replace function public.delete_submission_on_file_delete()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if old.source = 'form_submission' and old.form_submission_id is not null then
    delete from public.form_submissions where id = old.form_submission_id;
  end if;
  return old;
end;
$$;

drop trigger if exists project_files_delete_submission on public.project_files;
create trigger project_files_delete_submission
  after delete on public.project_files
  for each row execute function public.delete_submission_on_file_delete();
