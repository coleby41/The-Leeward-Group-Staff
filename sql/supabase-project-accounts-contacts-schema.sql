create table if not exists public.project_contacts (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  contact_type text not null default 'other' check (contact_type in (
    'property_owner', 'general_contractor', 'point_of_contact',
    'utilities', 'trash_porta_potties', 'county_city_office', 'other'
  )),
  full_name text not null,
  title text,
  company_name text,
  phone text,
  email text,
  notes text,
  created_by uuid references public.staff_users(id),
  created_by_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists project_contacts_project_id_idx on public.project_contacts (project_id);
create index if not exists project_contacts_type_idx on public.project_contacts (project_id, contact_type);

alter table public.project_contacts enable row level security;

drop policy if exists "project_contacts_select_members" on public.project_contacts;
drop policy if exists "project_contacts_select_authenticated" on public.project_contacts;
create policy "project_contacts_select_authenticated"
  on public.project_contacts for select
  to authenticated
  using (true);

drop policy if exists "project_contacts_insert_members" on public.project_contacts;
create policy "project_contacts_insert_authenticated"
  on public.project_contacts for insert
  to authenticated
  with check (true);

drop policy if exists "project_contacts_update_owner_or_leadership" on public.project_contacts;
create policy "project_contacts_update_authenticated"
  on public.project_contacts for update
  to authenticated
  using (true)
  with check (true);

drop policy if exists "project_contacts_delete_owner_or_leadership" on public.project_contacts;
create policy "project_contacts_delete_authenticated"
  on public.project_contacts for delete
  to authenticated
  using (true);

revoke all on public.project_contacts from anon;
grant select, insert, update, delete on public.project_contacts to authenticated;

create or replace function public.set_project_contacts_defaults()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.created_by is null then
    new.created_by := public.current_staff_id();
  end if;
  if new.created_by_name is null then
    select full_name into new.created_by_name from public.staff_users where id = new.created_by;
  end if;
  return new;
end;
$$;

drop trigger if exists project_contacts_set_defaults on public.project_contacts;
create trigger project_contacts_set_defaults
  before insert on public.project_contacts
  for each row execute function public.set_project_contacts_defaults();

create or replace function public.set_project_contacts_updated_at()
returns trigger as $$
begin
  new.updated_at = now();
  return new;
end;
$$ language plpgsql;

drop trigger if exists project_contacts_set_updated_at on public.project_contacts;
create trigger project_contacts_set_updated_at
  before update on public.project_contacts
  for each row execute function public.set_project_contacts_updated_at();


create table if not exists public.project_organizations (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  org_name text not null,
  org_type text not null default 'other' check (org_type in (
    'general_contractor', 'subcontractor', 'vendor', 'utility_company',
    'government_agency', 'insurance', 'other'
  )),
  phone text,
  email text,
  website text,
  address text,
  notes text,
  created_by uuid references public.staff_users(id),
  created_by_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists project_organizations_project_id_idx on public.project_organizations (project_id);

alter table public.project_organizations enable row level security;

drop policy if exists "project_organizations_select_members" on public.project_organizations;
drop policy if exists "project_organizations_select_authenticated" on public.project_organizations;
create policy "project_organizations_select_authenticated"
  on public.project_organizations for select
  to authenticated
  using (true);

drop policy if exists "project_organizations_insert_members" on public.project_organizations;
create policy "project_organizations_insert_authenticated"
  on public.project_organizations for insert
  to authenticated
  with check (true);

drop policy if exists "project_organizations_update_owner_or_leadership" on public.project_organizations;
create policy "project_organizations_update_authenticated"
  on public.project_organizations for update
  to authenticated
  using (true)
  with check (true);

drop policy if exists "project_organizations_delete_owner_or_leadership" on public.project_organizations;
create policy "project_organizations_delete_authenticated"
  on public.project_organizations for delete
  to authenticated
  using (true);

revoke all on public.project_organizations from anon;
grant select, insert, update, delete on public.project_organizations to authenticated;

create or replace function public.set_project_organizations_defaults()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.created_by is null then
    new.created_by := public.current_staff_id();
  end if;
  if new.created_by_name is null then
    select full_name into new.created_by_name from public.staff_users where id = new.created_by;
  end if;
  return new;
end;
$$;

drop trigger if exists project_organizations_set_defaults on public.project_organizations;
create trigger project_organizations_set_defaults
  before insert on public.project_organizations
  for each row execute function public.set_project_organizations_defaults();

create or replace function public.set_project_organizations_updated_at()
returns trigger as $$
begin
  new.updated_at = now();
  return new;
end;
$$ language plpgsql;

drop trigger if exists project_organizations_set_updated_at on public.project_organizations;
create trigger project_organizations_set_updated_at
  before update on public.project_organizations
  for each row execute function public.set_project_organizations_updated_at();


create table if not exists public.project_utility_accounts (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  utility_type text not null default 'other' check (utility_type in (
    'electric', 'water', 'gas', 'sewer', 'trash', 'internet', 'cable', 'other'
  )),
  provider_name text not null,
  account_number text,
  phone text,
  notes text,
  created_by uuid references public.staff_users(id),
  created_by_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists project_utility_accounts_project_id_idx on public.project_utility_accounts (project_id);

alter table public.project_utility_accounts enable row level security;

drop policy if exists "project_utility_accounts_select_members" on public.project_utility_accounts;
drop policy if exists "project_utility_accounts_select_authenticated" on public.project_utility_accounts;
create policy "project_utility_accounts_select_authenticated"
  on public.project_utility_accounts for select
  to authenticated
  using (true);

drop policy if exists "project_utility_accounts_insert_members" on public.project_utility_accounts;
create policy "project_utility_accounts_insert_authenticated"
  on public.project_utility_accounts for insert
  to authenticated
  with check (true);

drop policy if exists "project_utility_accounts_update_owner_or_leadership" on public.project_utility_accounts;
create policy "project_utility_accounts_update_authenticated"
  on public.project_utility_accounts for update
  to authenticated
  using (true)
  with check (true);

drop policy if exists "project_utility_accounts_delete_owner_or_leadership" on public.project_utility_accounts;
create policy "project_utility_accounts_delete_authenticated"
  on public.project_utility_accounts for delete
  to authenticated
  using (true);

revoke all on public.project_utility_accounts from anon;
grant select, insert, update, delete on public.project_utility_accounts to authenticated;

create or replace function public.set_project_utility_accounts_defaults()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.created_by is null then
    new.created_by := public.current_staff_id();
  end if;
  if new.created_by_name is null then
    select full_name into new.created_by_name from public.staff_users where id = new.created_by;
  end if;
  return new;
end;
$$;

drop trigger if exists project_utility_accounts_set_defaults on public.project_utility_accounts;
create trigger project_utility_accounts_set_defaults
  before insert on public.project_utility_accounts
  for each row execute function public.set_project_utility_accounts_defaults();

create or replace function public.set_project_utility_accounts_updated_at()
returns trigger as $$
begin
  new.updated_at = now();
  return new;
end;
$$ language plpgsql;

drop trigger if exists project_utility_accounts_set_updated_at on public.project_utility_accounts;
create trigger project_utility_accounts_set_updated_at
  before update on public.project_utility_accounts
  for each row execute function public.set_project_utility_accounts_updated_at();


create table if not exists public.project_gov_offices (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  office_name text not null,
  department text,
  jurisdiction text,
  contact_name text,
  phone text,
  email text,
  address text,
  notes text,
  created_by uuid references public.staff_users(id),
  created_by_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists project_gov_offices_project_id_idx on public.project_gov_offices (project_id);

alter table public.project_gov_offices enable row level security;

drop policy if exists "project_gov_offices_select_members" on public.project_gov_offices;
drop policy if exists "project_gov_offices_select_authenticated" on public.project_gov_offices;
create policy "project_gov_offices_select_authenticated"
  on public.project_gov_offices for select
  to authenticated
  using (true);

drop policy if exists "project_gov_offices_insert_members" on public.project_gov_offices;
create policy "project_gov_offices_insert_authenticated"
  on public.project_gov_offices for insert
  to authenticated
  with check (true);

drop policy if exists "project_gov_offices_update_owner_or_leadership" on public.project_gov_offices;
create policy "project_gov_offices_update_authenticated"
  on public.project_gov_offices for update
  to authenticated
  using (true)
  with check (true);

drop policy if exists "project_gov_offices_delete_owner_or_leadership" on public.project_gov_offices;
create policy "project_gov_offices_delete_authenticated"
  on public.project_gov_offices for delete
  to authenticated
  using (true);

revoke all on public.project_gov_offices from anon;
grant select, insert, update, delete on public.project_gov_offices to authenticated;

create or replace function public.set_project_gov_offices_defaults()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.created_by is null then
    new.created_by := public.current_staff_id();
  end if;
  if new.created_by_name is null then
    select full_name into new.created_by_name from public.staff_users where id = new.created_by;
  end if;
  return new;
end;
$$;

drop trigger if exists project_gov_offices_set_defaults on public.project_gov_offices;
create trigger project_gov_offices_set_defaults
  before insert on public.project_gov_offices
  for each row execute function public.set_project_gov_offices_defaults();

create or replace function public.set_project_gov_offices_updated_at()
returns trigger as $$
begin
  new.updated_at = now();
  return new;
end;
$$ language plpgsql;

drop trigger if exists project_gov_offices_set_updated_at on public.project_gov_offices;
create trigger project_gov_offices_set_updated_at
  before update on public.project_gov_offices
  for each row execute function public.set_project_gov_offices_updated_at();

