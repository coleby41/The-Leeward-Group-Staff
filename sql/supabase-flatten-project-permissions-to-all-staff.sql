drop policy if exists "projects_update_members" on public.projects;
drop policy if exists "projects_update_authenticated" on public.projects;
create policy "projects_update_authenticated"
  on public.projects for update
  to authenticated
  using (true)
  with check (true);

drop policy if exists "projects_delete_admins" on public.projects;
drop policy if exists "projects_delete_authenticated" on public.projects;
create policy "projects_delete_authenticated"
  on public.projects for delete
  to authenticated
  using (true);


drop policy if exists "project_members_insert_admins" on public.project_members;
drop policy if exists "project_members_insert_authenticated" on public.project_members;
create policy "project_members_insert_authenticated"
  on public.project_members for insert
  to authenticated
  with check (true);

drop policy if exists "project_members_update_admins" on public.project_members;
drop policy if exists "project_members_update_authenticated" on public.project_members;
create policy "project_members_update_authenticated"
  on public.project_members for update
  to authenticated
  using (true)
  with check (true);

drop policy if exists "project_members_delete_admins" on public.project_members;
drop policy if exists "project_members_delete_authenticated" on public.project_members;
create policy "project_members_delete_authenticated"
  on public.project_members for delete
  to authenticated
  using (true);


do $$
declare
  t text;
begin
  foreach t in array array['schedule_phases', 'schedule_tasks', 'schedule_dependencies']
  loop
    execute format('drop policy if exists "%1$s_write_members" on public.%1$s', t);
    execute format('drop policy if exists "%1$s_write_authenticated" on public.%1$s', t);
    execute format($f$
      create policy "%1$s_write_authenticated" on public.%1$s for all to authenticated
      using (true)
      with check (true)
    $f$, t);
  end loop;
end $$;


drop policy if exists "project_files_insert_members" on public.project_files;
drop policy if exists "project_files_insert_authenticated" on public.project_files;
create policy "project_files_insert_authenticated"
  on public.project_files for insert
  to authenticated
  with check (true);

drop policy if exists "project_files_update_owner_or_leadership" on public.project_files;
drop policy if exists "project_files_update_authenticated" on public.project_files;
create policy "project_files_update_authenticated"
  on public.project_files for update
  to authenticated
  using (true)
  with check (true);

drop policy if exists "project_files_delete_owner_or_leadership" on public.project_files;
drop policy if exists "project_files_delete_authenticated" on public.project_files;
create policy "project_files_delete_authenticated"
  on public.project_files for delete
  to authenticated
  using (true);


do $$
declare
  t text;
begin
  foreach t in array array['project_contacts', 'project_organizations', 'project_utility_accounts', 'project_gov_offices']
  loop
    execute format('drop policy if exists "%1$s_insert_members" on public.%1$s', t);
    execute format('drop policy if exists "%1$s_insert_authenticated" on public.%1$s', t);
    execute format($f$
      create policy "%1$s_insert_authenticated" on public.%1$s for insert to authenticated
      with check (true)
    $f$, t);

    execute format('drop policy if exists "%1$s_update_owner_or_leadership" on public.%1$s', t);
    execute format('drop policy if exists "%1$s_update_authenticated" on public.%1$s', t);
    execute format($f$
      create policy "%1$s_update_authenticated" on public.%1$s for update to authenticated
      using (true) with check (true)
    $f$, t);

    execute format('drop policy if exists "%1$s_delete_owner_or_leadership" on public.%1$s', t);
    execute format('drop policy if exists "%1$s_delete_authenticated" on public.%1$s', t);
    execute format($f$
      create policy "%1$s_delete_authenticated" on public.%1$s for delete to authenticated
      using (true)
    $f$, t);
  end loop;
end $$;


do $$
declare
  t text;
begin
  foreach t in array array['project_todo_items', 'project_todo_subitems']
  loop
    execute format('drop policy if exists "%1$s_write_members" on public.%1$s', t);
    execute format('drop policy if exists "%1$s_write_authenticated" on public.%1$s', t);
    execute format($f$
      create policy "%1$s_write_authenticated" on public.%1$s for all to authenticated
      using (true)
      with check (true)
    $f$, t);
  end loop;
end $$;


drop policy if exists "project_documents_members_write" on storage.objects;
drop policy if exists "project_documents_members_update" on storage.objects;
drop policy if exists "project_documents_members_delete" on storage.objects;
drop policy if exists "project_documents_write_authenticated" on storage.objects;
drop policy if exists "project_documents_update_authenticated" on storage.objects;
drop policy if exists "project_documents_delete_authenticated" on storage.objects;

create policy "project_documents_write_authenticated"
on storage.objects for insert to authenticated
with check (bucket_id = 'project-documents');

create policy "project_documents_update_authenticated"
on storage.objects for update to authenticated
using (bucket_id = 'project-documents');

create policy "project_documents_delete_authenticated"
on storage.objects for delete to authenticated
using (bucket_id = 'project-documents');

drop policy if exists "project_covers_members_write" on storage.objects;
drop policy if exists "project_covers_members_update" on storage.objects;
drop policy if exists "project_covers_members_delete" on storage.objects;
drop policy if exists "project_covers_write_authenticated" on storage.objects;
drop policy if exists "project_covers_update_authenticated" on storage.objects;
drop policy if exists "project_covers_delete_authenticated" on storage.objects;

create policy "project_covers_write_authenticated"
on storage.objects for insert to authenticated
with check (bucket_id = 'project-covers');

create policy "project_covers_update_authenticated"
on storage.objects for update to authenticated
using (bucket_id = 'project-covers');

create policy "project_covers_delete_authenticated"
on storage.objects for delete to authenticated
using (bucket_id = 'project-covers');
