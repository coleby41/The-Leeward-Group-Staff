drop policy if exists "incident_report_settings_insert" on public.incident_report_settings;
create policy "incident_report_settings_insert"
  on public.incident_report_settings for insert
  to authenticated
  with check (public.is_workgroup('IT') or public.is_super_admin());

insert into public.incident_report_settings (project_id)
select p.id
from public.projects p
where not exists (
  select 1 from public.incident_report_settings s where s.project_id = p.id
);
