insert into public.workgroup_nav_access (workgroup_id, nav_key)
select id, 'project_overview' from public.workgroups
on conflict (workgroup_id, nav_key) do nothing;


do $$
declare
  t text;
begin
  foreach t in array array[
    'schedule_phases', 'schedule_tasks', 'schedule_dependencies',
    'project_files',
    'project_contacts', 'project_organizations', 'project_utility_accounts', 'project_gov_offices',
    'project_todo_items', 'project_todo_subitems'
  ]
  loop
    execute format('drop policy if exists "%1$s_select_members" on public.%1$s', t);
    execute format($f$
      create policy "%1$s_select_authenticated" on public.%1$s for select to authenticated
      using (true)
    $f$, t);
  end loop;
end $$;

drop policy if exists "project_members_select_fellow_members" on public.project_members;
create policy "project_members_select_authenticated"
  on public.project_members for select
  to authenticated
  using (true);


drop policy if exists "project_documents_authenticated" on storage.objects;

create policy "project_documents_select_authenticated"
on storage.objects for select to authenticated
using (bucket_id = 'project-documents');

create policy "project_documents_members_write"
on storage.objects for insert to authenticated
with check (bucket_id = 'project-documents' and public.is_project_member(public.try_uuid((storage.foldername(name))[1])));

create policy "project_documents_members_update"
on storage.objects for update to authenticated
using (bucket_id = 'project-documents' and public.is_project_member(public.try_uuid((storage.foldername(name))[1])));

create policy "project_documents_members_delete"
on storage.objects for delete to authenticated
using (bucket_id = 'project-documents' and public.is_project_member(public.try_uuid((storage.foldername(name))[1])));
