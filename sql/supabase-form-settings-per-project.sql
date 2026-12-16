alter table public.incident_report_settings drop constraint if exists incident_report_settings_singleton;
alter table public.incident_report_settings drop constraint if exists incident_report_settings_pkey;
alter table public.incident_report_settings alter column id drop not null;
alter table public.incident_report_settings add column if not exists project_id uuid references public.projects(id) on delete cascade;

insert into public.incident_report_settings (project_id, default_approver_id, default_approver_name)
select p.id, old.default_approver_id, old.default_approver_name
from public.projects p
cross join (
  select default_approver_id, default_approver_name
  from public.incident_report_settings
  where id = true
  limit 1
) old
where not exists (
  select 1 from public.incident_report_settings s2 where s2.project_id = p.id
);

delete from public.incident_report_settings where id = true;

alter table public.incident_report_settings drop column id;
alter table public.incident_report_settings alter column project_id set not null;
alter table public.incident_report_settings add constraint incident_report_settings_pkey primary key (project_id);

create or replace function public.create_default_incident_report_settings_row()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.incident_report_settings (project_id)
  values (new.id)
  on conflict (project_id) do nothing;
  return new;
end;
$$;

drop trigger if exists projects_create_incident_report_settings on public.projects;
create trigger projects_create_incident_report_settings
  after insert on public.projects
  for each row execute function public.create_default_incident_report_settings_row();

create or replace function public.set_incident_report_defaults()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_approver_id uuid;
  v_approver_name text;
begin
  if new.submitted_by is null then
    new.submitted_by := public.current_staff_id();
  end if;

  select default_approver_id, default_approver_name
    into v_approver_id, v_approver_name
    from public.incident_report_settings
    where project_id = new.project_id;

  if v_approver_id is null then
    raise exception 'No default approver is set up for this project yet — set one from Form Settings on the Incident Report page before reports can be submitted for it.';
  end if;

  new.assigned_approver_id := v_approver_id;
  new.assigned_approver_name := v_approver_name;
  new.assigned_by_id := null;
  new.assigned_by_name := 'Default approver setting';
  new.assigned_at := now();
  new.status := 'pending_approval';

  return new;
end;
$$;


insert into public.permissions (key, category, page_label, label, description, governed_by, sort_order) values
  ('incident_reports.manage_template_settings', 'Incident Reports', 'Incident Report', 'Manage Word Template Settings', 'Upload or replace this project''s BC/VPO Word templates from Form Settings', 'workgroup', 59)
on conflict (key) do update set
  category = excluded.category, page_label = excluded.page_label, label = excluded.label,
  description = excluded.description, governed_by = excluded.governed_by, sort_order = excluded.sort_order;

insert into public.workgroup_permissions (workgroup_id, permission_key)
select id, 'incident_reports.manage_template_settings' from public.workgroups where name in ('IT', 'Super Admin')
on conflict (workgroup_id, permission_key) do nothing;

