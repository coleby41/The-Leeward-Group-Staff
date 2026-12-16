create table if not exists public.workgroups (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  created_at timestamptz not null default now()
);

alter table public.workgroups enable row level security;

drop policy if exists "workgroups_all_anon" on public.workgroups;
create policy "workgroups_all_anon"
  on public.workgroups
  for all
  to anon
  using (true)
  with check (true);


create table if not exists public.workgroup_nav_access (
  id uuid primary key default gen_random_uuid(),
  workgroup_id uuid not null references public.workgroups(id) on delete cascade,
  nav_key text not null,
  unique (workgroup_id, nav_key)
);

create index if not exists workgroup_nav_access_workgroup_id_idx on public.workgroup_nav_access (workgroup_id);

alter table public.workgroup_nav_access enable row level security;

drop policy if exists "workgroup_nav_access_all_anon" on public.workgroup_nav_access;
create policy "workgroup_nav_access_all_anon"
  on public.workgroup_nav_access
  for all
  to anon
  using (true)
  with check (true);


insert into public.workgroups (name) values
  ('Owner'),
  ('Field'),
  ('IT'),
  ('Office'),
  ('Accounting'),
  ('Super Admin'),
  ('Operations')
on conflict (name) do nothing;


do $$
declare
  wg record;
begin
  for wg in select id from public.workgroups loop
    insert into public.workgroup_nav_access (workgroup_id, nav_key)
    values
      (wg.id, 'dashboard'),
      (wg.id, 'new_project'),
      (wg.id, 'excel_workbook'),
      (wg.id, 'form_templates'),
      (wg.id, 'personal_finance'),
      (wg.id, 'vendor_contacts'),
      (wg.id, 'project_overview')
    on conflict (workgroup_id, nav_key) do nothing;
  end loop;

  insert into public.workgroup_nav_access (workgroup_id, nav_key)
  select id, 'payroll_tools' from public.workgroups where name in ('Office', 'Accounting')
  on conflict (workgroup_id, nav_key) do nothing;

  insert into public.workgroup_nav_access (workgroup_id, nav_key)
  select w.id, t.k
  from public.workgroups w
  cross join (values ('create_account'), ('staff_users'), ('workgroups')) as t(k)
  where w.name = 'IT'
  on conflict (workgroup_id, nav_key) do nothing;
end $$;
