create or replace function public.file_form_submission()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_category text;
  v_subfolder text;
  v_file_name text;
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

  v_file_name := coalesce(nullif(trim(new.file_name), ''), new.form_title, 'Form submission');
  if v_file_name !~* '\.pdf$' then
    v_file_name := v_file_name || '.pdf';
  end if;

  insert into public.project_files (
    project_id, category, subfolder, bucket, storage_path, file_name,
    source, form_submission_id, uploaded_by, uploaded_by_name
  ) values (
    new.project_id, v_category, v_subfolder, 'form-submissions', new.pdf_path,
    v_file_name,
    'form_submission', new.id, new.submitted_by, new.submitted_by_name
  );

  return new;
end;
$$;

create or replace function public.unfile_form_submission()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from public.project_files where form_submission_id = old.id;
  return old;
end;
$$;

drop trigger if exists form_submissions_unfile_on_delete on public.form_submissions;
create trigger form_submissions_unfile_on_delete
  after delete on public.form_submissions
  for each row execute function public.unfile_form_submission();


update public.project_files
  set file_name = file_name || '.pdf'
  where source = 'form_submission'
    and file_name !~* '\.pdf$';

update public.form_submissions
  set file_name = file_name || '.pdf'
  where file_name is not null
    and file_name !~* '\.pdf$';

delete from public.project_files
  where source = 'form_submission'
    and form_submission_id is null;
