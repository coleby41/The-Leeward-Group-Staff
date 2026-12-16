drop policy if exists "projects_all_anon" on public.projects;
drop policy if exists "projects_select_members" on public.projects;
drop policy if exists "projects_select_authenticated" on public.projects;

create policy "projects_select_authenticated"
  on public.projects for select
  to authenticated
  using (true);

drop policy if exists "projects_insert_authenticated" on public.projects;
create policy "projects_insert_authenticated"
  on public.projects for insert
  to authenticated
  with check (true);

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

revoke all on public.projects from anon;
grant select, insert, update, delete on public.projects to authenticated;

drop view if exists public.projects_overview cascade;
create view public.projects_overview
with (security_invoker = true)
as
select
  id, name, is_active, created_at, updated_at, created_by_id, created_by_name,
  owner_name, owner_phone, owner_email, owner_address,
  site_address, site_city, site_state, site_zip,
  gc_name, gc_phone, gc_email,
  poc_name, poc_role, poc_phone, poc_email,
  site_plans_status, site_plans_notes, site_plans_file_path,
  permit_number, permit_plans_status, permit_plans_notes, permit_plans_file_path,
  electric_provider, water_provider, other_utilities_notes,
  trash_vendor, porta_potty_vendor, temp_services_notes,
  county_city_office_name, county_city_contact_name, county_city_phone, county_city_email,
  status, project_manager_name, progress_percent, due_date,
  updated_by_id, updated_by_name, cover_photo_url,
  contract_value, electric_account_number, water_account_number,
  trash_account_number, porta_potty_account_number
from public.projects;

grant select on public.projects_overview to authenticated;

create or replace function public.add_creator_as_project_admin()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.project_members (project_id, user_id, role, can_view_financials, created_by)
  values (new.id, auth.uid(), 'project_admin', true, public.current_staff_id())
  on conflict (project_id, user_id) do nothing;
  return new;
end;
$$;

drop trigger if exists projects_add_creator_as_admin on public.projects;
create trigger projects_add_creator_as_admin
  after insert on public.projects
  for each row execute function public.add_creator_as_project_admin();


drop policy if exists "project_members_select_fellow_members" on public.project_members;
drop policy if exists "project_members_select_authenticated" on public.project_members;
create policy "project_members_select_authenticated"
  on public.project_members for select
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

grant select, insert, update, delete on public.project_members to authenticated;


do $$
declare
  t text;
begin
  foreach t in array array['project_timeline_items', 'project_todo_items', 'project_todo_subitems']
  loop
    execute format('drop policy if exists "%1$s_all_anon" on public.%1$s', t);
    execute format('drop policy if exists "%1$s_select_members" on public.%1$s', t);
    execute format('drop policy if exists "%1$s_select_authenticated" on public.%1$s', t);
    execute format('drop policy if exists "%1$s_write_members" on public.%1$s', t);
    execute format('drop policy if exists "%1$s_write_authenticated" on public.%1$s', t);

    execute format($f$
      create policy "%1$s_select_authenticated" on public.%1$s for select to authenticated
      using (true)
    $f$, t);

    execute format($f$
      create policy "%1$s_write_authenticated" on public.%1$s for all to authenticated
      using (true)
      with check (true)
    $f$, t);

    execute format('revoke all on public.%1$s from anon', t);
    execute format('grant select, insert, update, delete on public.%1$s to authenticated', t);
  end loop;
end $$;


do $$
declare t text;
begin
  foreach t in array array['workgroups', 'workgroup_nav_access']
  loop
    execute format('drop policy if exists "%1$s_all_anon" on public.%1$s', t);
    execute format('drop policy if exists "%1$s_select_authenticated" on public.%1$s', t);
    execute format('drop policy if exists "%1$s_write_it_admin" on public.%1$s', t);

    execute format($f$
      create policy "%1$s_select_authenticated" on public.%1$s for select to authenticated using (true)
    $f$, t);

    execute format($f$
      create policy "%1$s_write_it_admin" on public.%1$s for all to authenticated
      using (public.is_workgroup('IT') or public.is_super_admin())
      with check (public.is_workgroup('IT') or public.is_super_admin())
    $f$, t);

    execute format('revoke all on public.%1$s from anon', t);
    execute format('grant select, insert, update, delete on public.%1$s to authenticated', t);
  end loop;
end $$;


drop policy if exists "staff_users_insert_anon" on public.staff_users;
drop policy if exists "staff_users_update_anon" on public.staff_users;
drop policy if exists "staff_users_select_anon" on public.staff_users;
drop policy if exists "staff_users_select_authenticated" on public.staff_users;
drop policy if exists "staff_users_write_it_admin" on public.staff_users;

create policy "staff_users_select_authenticated"
  on public.staff_users for select
  to authenticated
  using (true);

create policy "staff_users_write_it_admin"
  on public.staff_users for update
  to authenticated
  using (public.is_workgroup('IT') or public.is_super_admin())
  with check (public.is_workgroup('IT') or public.is_super_admin());

revoke all on public.staff_users from anon;
revoke all on public.staff_users from authenticated;
grant select (
  id, username, full_name, workgroup, role, manager_id,
  employee_code, account_notes, active, created_at, auth_user_id, must_reset_password
) on public.staff_users to authenticated;
grant update (username, full_name, workgroup, role, manager_id, employee_code, account_notes, active)
  on public.staff_users to authenticated;

grant select on public.staff_users_directory to authenticated;
revoke select on public.staff_users_directory from anon;


create or replace function public.get_login_email(p_username text)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select auth_email from public.staff_users
  where username = p_username and active is not false
  limit 1;
$$;

revoke all on function public.get_login_email(text) from public;
grant execute on function public.get_login_email(text) to anon, authenticated;

create or replace function public.clear_must_reset_password()
returns void
language sql
security definer
set search_path = public
as $$
  update public.staff_users set must_reset_password = false where auth_user_id = auth.uid();
$$;

revoke all on function public.clear_must_reset_password() from public;
grant execute on function public.clear_must_reset_password() to authenticated;


drop policy if exists "payroll_employees_all_anon" on public.payroll_employees;
do $$
declare t text;
begin
  foreach t in array array['payroll_employees', 'timesheets', 'timesheet_entries', 'timesheet_events', 'pdf_history']
  loop
    execute format('drop policy if exists "Allow anon select" on public.%I', t);
    execute format('drop policy if exists "Allow anon insert" on public.%I', t);
    execute format('drop policy if exists "Allow anon update" on public.%I', t);
    execute format('drop policy if exists "Allow anon delete" on public.%I', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
  end loop;
end $$;

drop policy if exists "payroll_employees_select" on public.payroll_employees;
create policy "payroll_employees_select"
  on public.payroll_employees for select
  to authenticated
  using (public.has_payroll_access() or public.is_manager_of(staff_id) or staff_id = public.current_staff_id());

drop policy if exists "payroll_employees_write" on public.payroll_employees;
create policy "payroll_employees_write"
  on public.payroll_employees for insert
  to authenticated
  with check (public.has_payroll_access());

drop policy if exists "payroll_employees_update" on public.payroll_employees;
create policy "payroll_employees_update"
  on public.payroll_employees for update
  to authenticated
  using (public.has_payroll_access())
  with check (public.has_payroll_access());

drop policy if exists "payroll_employees_delete" on public.payroll_employees;
create policy "payroll_employees_delete"
  on public.payroll_employees for delete
  to authenticated
  using (public.has_payroll_access());

drop policy if exists "timesheets_select" on public.timesheets;
create policy "timesheets_select"
  on public.timesheets for select
  to authenticated
  using (
    public.has_payroll_access()
    or exists (
      select 1 from public.payroll_employees pe
      where pe.id = timesheets.payroll_employee_id
        and (pe.staff_id = public.current_staff_id() or public.is_manager_of(pe.staff_id))
    )
  );

drop policy if exists "timesheets_insert" on public.timesheets;
create policy "timesheets_insert"
  on public.timesheets for insert
  to authenticated
  with check (
    public.has_payroll_access()
    or exists (
      select 1 from public.payroll_employees pe
      where pe.id = timesheets.payroll_employee_id and pe.staff_id = public.current_staff_id()
    )
  );

drop policy if exists "timesheets_update" on public.timesheets;
create policy "timesheets_update"
  on public.timesheets for update
  to authenticated
  using (
    public.has_payroll_access()
    or exists (
      select 1 from public.payroll_employees pe
      where pe.id = timesheets.payroll_employee_id
        and (pe.staff_id = public.current_staff_id() or public.is_manager_of(pe.staff_id))
    )
  )
  with check (
    public.has_payroll_access()
    or exists (
      select 1 from public.payroll_employees pe
      where pe.id = timesheets.payroll_employee_id
        and (pe.staff_id = public.current_staff_id() or public.is_manager_of(pe.staff_id))
    )
  );

drop policy if exists "timesheets_delete" on public.timesheets;
create policy "timesheets_delete"
  on public.timesheets for delete
  to authenticated
  using (public.has_payroll_access());

drop policy if exists "timesheet_entries_select" on public.timesheet_entries;
create policy "timesheet_entries_select"
  on public.timesheet_entries for select
  to authenticated
  using (
    public.has_payroll_access()
    or exists (
      select 1 from public.timesheets ts
      join public.payroll_employees pe on pe.id = ts.payroll_employee_id
      where ts.id = timesheet_entries.timesheet_id
        and (pe.staff_id = public.current_staff_id() or public.is_manager_of(pe.staff_id))
    )
  );

drop policy if exists "timesheet_entries_write" on public.timesheet_entries;
create policy "timesheet_entries_write"
  on public.timesheet_entries for all
  to authenticated
  using (
    public.has_payroll_access()
    or exists (
      select 1 from public.timesheets ts
      join public.payroll_employees pe on pe.id = ts.payroll_employee_id
      where ts.id = timesheet_entries.timesheet_id and pe.staff_id = public.current_staff_id()
    )
  )
  with check (
    public.has_payroll_access()
    or exists (
      select 1 from public.timesheets ts
      join public.payroll_employees pe on pe.id = ts.payroll_employee_id
      where ts.id = timesheet_entries.timesheet_id and pe.staff_id = public.current_staff_id()
    )
  );

drop policy if exists "timesheet_events_select" on public.timesheet_events;
create policy "timesheet_events_select"
  on public.timesheet_events for select
  to authenticated
  using (
    public.has_payroll_access()
    or exists (
      select 1 from public.timesheets ts
      join public.payroll_employees pe on pe.id = ts.payroll_employee_id
      where ts.id = timesheet_events.timesheet_id
        and (pe.staff_id = public.current_staff_id() or public.is_manager_of(pe.staff_id))
    )
  );

drop policy if exists "timesheet_events_insert" on public.timesheet_events;
create policy "timesheet_events_insert"
  on public.timesheet_events for insert
  to authenticated
  with check (
    public.has_payroll_access()
    or exists (
      select 1 from public.timesheets ts
      join public.payroll_employees pe on pe.id = ts.payroll_employee_id
      where ts.id = timesheet_events.timesheet_id
        and (pe.staff_id = public.current_staff_id() or public.is_manager_of(pe.staff_id))
    )
  );

drop policy if exists "pdf_history_access" on public.pdf_history;
create policy "pdf_history_access"
  on public.pdf_history for all
  to authenticated
  using (
    public.has_payroll_access()
    or exists (
      select 1 from public.timesheets ts
      join public.payroll_employees pe on pe.id = ts.payroll_employee_id
      where ts.id = pdf_history.timesheet_id and pe.staff_id = public.current_staff_id()
    )
  )
  with check (public.has_payroll_access());

drop policy if exists "Allow anon read pay_periods" on public.pay_periods;
drop policy if exists "Allow anon insert pay_periods" on public.pay_periods;
drop policy if exists "Allow anon update pay_periods" on public.pay_periods;
drop policy if exists "Allow anon delete pay_periods" on public.pay_periods;
drop policy if exists "pay_periods_read_authenticated" on public.pay_periods;
drop policy if exists "pay_periods_write_payroll" on public.pay_periods;

create policy "pay_periods_read_authenticated"
  on public.pay_periods for select
  to authenticated
  using (true);

create policy "pay_periods_write_payroll"
  on public.pay_periods for all
  to authenticated
  using (public.has_payroll_access())
  with check (public.has_payroll_access());

revoke all on public.pay_periods from anon;
grant select, insert, update, delete on public.pay_periods to authenticated;


drop policy if exists "form_templates_all_anon" on public.form_templates;
drop policy if exists "form_templates_authenticated" on public.form_templates;
create policy "form_templates_authenticated"
  on public.form_templates for all
  to authenticated
  using (true)
  with check (true);
revoke all on public.form_templates from anon;
grant select, insert, update, delete on public.form_templates to authenticated;

drop policy if exists "form_submissions_select_anon" on public.form_submissions;
drop policy if exists "form_submissions_insert_anon" on public.form_submissions;
drop policy if exists "form_submissions_select_authenticated" on public.form_submissions;
drop policy if exists "form_submissions_insert_authenticated" on public.form_submissions;
create policy "form_submissions_select_authenticated"
  on public.form_submissions for select to authenticated using (true);
create policy "form_submissions_insert_authenticated"
  on public.form_submissions for insert to authenticated with check (true);
revoke all on public.form_submissions from anon;
grant select, insert on public.form_submissions to authenticated;


do $$
declare t text;
begin
  foreach t in array array['vendor_tag_categories', 'vendor_tags', 'company_tags']
  loop
    execute format('drop policy if exists "%1$s_anon_select" on public.%1$s', t);
    execute format('drop policy if exists "%1$s_anon_insert" on public.%1$s', t);
    execute format('drop policy if exists "%1$s_anon_update" on public.%1$s', t);
    execute format('drop policy if exists "%1$s_anon_delete" on public.%1$s', t);
    execute format('drop policy if exists "%1$s_authenticated" on public.%1$s', t);

    execute format('create policy "%1$s_authenticated" on public.%1$s for all to authenticated using (true) with check (true)', t);

    execute format('revoke all on public.%1$s from anon', t);
    execute format('grant select, insert, update, delete on public.%1$s to authenticated', t);
  end loop;
end $$;


do $$
begin
  if to_regclass('public."Companies"') is not null then
    execute 'alter table public."Companies" enable row level security';
    execute 'drop policy if exists "Companies_anon_all" on public."Companies"';
    execute 'drop policy if exists "companies_anon_all" on public."Companies"';
    execute 'drop policy if exists "Companies_authenticated" on public."Companies"';

    execute $p$create policy "Companies_authenticated" on public."Companies" for all to authenticated using (true) with check (true)$p$;

    execute 'revoke all on public."Companies" from anon';
    execute 'grant select, insert, update, delete on public."Companies" to authenticated';

  else
    raise notice 'public."Companies" not found — skipped. Check the exact table name in Table Editor and adjust this file if needed.';
  end if;
end $$;


drop policy if exists "audit_log_select_it_admin" on public.audit_log;
create policy "audit_log_select_it_admin"
  on public.audit_log for select
  to authenticated
  using (public.is_workgroup('IT') or public.is_super_admin());

revoke all on public.audit_log from anon;
grant select on public.audit_log to authenticated;


create or replace function public.try_uuid(p_text text)
returns uuid
language plpgsql
immutable
as $$
begin
  return p_text::uuid;
exception when others then
  return null;
end;
$$;

drop policy if exists "project_documents_bucket_anon_all" on storage.objects;
drop policy if exists "project_documents_authenticated" on storage.objects;
drop policy if exists "project_documents_select_authenticated" on storage.objects;
drop policy if exists "project_documents_members_write" on storage.objects;
drop policy if exists "project_documents_members_update" on storage.objects;
drop policy if exists "project_documents_members_delete" on storage.objects;
drop policy if exists "project_documents_write_authenticated" on storage.objects;
drop policy if exists "project_documents_update_authenticated" on storage.objects;
drop policy if exists "project_documents_delete_authenticated" on storage.objects;

create policy "project_documents_select_authenticated"
on storage.objects for select to authenticated
using (bucket_id = 'project-documents');

create policy "project_documents_write_authenticated"
on storage.objects for insert to authenticated
with check (bucket_id = 'project-documents');

create policy "project_documents_update_authenticated"
on storage.objects for update to authenticated
using (bucket_id = 'project-documents');

create policy "project_documents_delete_authenticated"
on storage.objects for delete to authenticated
using (bucket_id = 'project-documents');

drop policy if exists "staff_documents_anon_all" on storage.objects;
drop policy if exists "staff_documents_authenticated" on storage.objects;
create policy "staff_documents_authenticated"
on storage.objects for all to authenticated
using (
  bucket_id = 'staff-documents'
  and (public.has_payroll_access() or public.try_uuid((storage.foldername(name))[1]) = public.current_staff_id())
)
with check (bucket_id = 'staff-documents' and public.has_payroll_access());

drop policy if exists "form_submissions_bucket_anon_all" on storage.objects;
drop policy if exists "form_submissions_authenticated" on storage.objects;
create policy "form_submissions_authenticated"
on storage.objects for all to authenticated
using (bucket_id = 'form-submissions')
with check (bucket_id = 'form-submissions');

drop policy if exists "project_covers_bucket_anon_all" on storage.objects;
drop policy if exists "project_covers_public_read" on storage.objects;
drop policy if exists "project_covers_members_write" on storage.objects;
drop policy if exists "project_covers_members_update" on storage.objects;
drop policy if exists "project_covers_members_delete" on storage.objects;
drop policy if exists "project_covers_write_authenticated" on storage.objects;
drop policy if exists "project_covers_update_authenticated" on storage.objects;
drop policy if exists "project_covers_delete_authenticated" on storage.objects;
create policy "project_covers_public_read"
on storage.objects for select
using (bucket_id = 'project-covers');
create policy "project_covers_write_authenticated"
on storage.objects for insert to authenticated
with check (bucket_id = 'project-covers');
create policy "project_covers_update_authenticated"
on storage.objects for update to authenticated
using (bucket_id = 'project-covers');
create policy "project_covers_delete_authenticated"
on storage.objects for delete to authenticated
using (bucket_id = 'project-covers');

do $$
begin
  if exists (select 1 from storage.buckets where id = 'company-w9s') then
    execute 'drop policy if exists "company_w9s_bucket_anon_all" on storage.objects';
    execute 'drop policy if exists "company_w9s_authenticated" on storage.objects';
    execute $p$create policy "company_w9s_authenticated" on storage.objects for all to authenticated
      using (bucket_id = 'company-w9s')
      with check (bucket_id = 'company-w9s')$p$;
  end if;
end $$;

