create table if not exists public.bc_default_template (
  id boolean primary key default true,
  storage_path text,
  file_name text,
  uploaded_by_id uuid references public.staff_users(id),
  uploaded_by_name text,
  updated_at timestamptz not null default now(),
  constraint bc_default_template_singleton check (id)
);

insert into public.bc_default_template (id) values (true)
  on conflict (id) do nothing;

create table if not exists public.bc_project_templates (
  project_id uuid primary key references public.projects(id) on delete cascade,
  storage_path text not null,
  file_name text,
  uploaded_by_id uuid references public.staff_users(id),
  uploaded_by_name text,
  uploaded_at timestamptz not null default now()
);

alter table public.bc_default_template enable row level security;
alter table public.bc_project_templates enable row level security;

drop policy if exists bc_default_template_select on public.bc_default_template;
create policy bc_default_template_select on public.bc_default_template for select using (true);
drop policy if exists bc_default_template_write on public.bc_default_template;
create policy bc_default_template_write on public.bc_default_template for all using (true) with check (true);

drop policy if exists bc_project_templates_select on public.bc_project_templates;
create policy bc_project_templates_select on public.bc_project_templates for select using (true);
drop policy if exists bc_project_templates_write on public.bc_project_templates;
create policy bc_project_templates_write on public.bc_project_templates for all using (true) with check (true);

create table if not exists public.vpo_default_template (
  id boolean primary key default true,
  storage_path text,
  file_name text,
  uploaded_by_id uuid references public.staff_users(id),
  uploaded_by_name text,
  updated_at timestamptz not null default now(),
  constraint vpo_default_template_singleton check (id)
);

insert into public.vpo_default_template (id) values (true)
  on conflict (id) do nothing;

create table if not exists public.vpo_project_templates (
  project_id uuid primary key references public.projects(id) on delete cascade,
  storage_path text not null,
  file_name text,
  uploaded_by_id uuid references public.staff_users(id),
  uploaded_by_name text,
  uploaded_at timestamptz not null default now()
);

alter table public.vpo_default_template enable row level security;
alter table public.vpo_project_templates enable row level security;

drop policy if exists vpo_default_template_select on public.vpo_default_template;
create policy vpo_default_template_select on public.vpo_default_template for select using (true);
drop policy if exists vpo_default_template_write on public.vpo_default_template;
create policy vpo_default_template_write on public.vpo_default_template for all using (true) with check (true);

drop policy if exists vpo_project_templates_select on public.vpo_project_templates;
create policy vpo_project_templates_select on public.vpo_project_templates for select using (true);
drop policy if exists vpo_project_templates_write on public.vpo_project_templates;
create policy vpo_project_templates_write on public.vpo_project_templates for all using (true) with check (true);


create table if not exists public.bc_counters (
  project_id uuid primary key references public.projects(id) on delete cascade,
  next_number integer not null default 1
);

alter table public.bc_counters enable row level security;
drop policy if exists bc_counters_all on public.bc_counters;
create policy bc_counters_all on public.bc_counters for all using (true) with check (true);

create or replace function public.next_bc_number(p_project_id uuid)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_number integer;
begin
  insert into public.bc_counters (project_id, next_number)
  values (p_project_id, 1)
  on conflict (project_id) do nothing;

  update public.bc_counters
     set next_number = next_number + 1
   where project_id = p_project_id
   returning next_number - 1 into v_number;

  return v_number;
end;
$$;


create table if not exists public.back_charges (
  id uuid primary key default gen_random_uuid(),
  incident_report_id uuid not null references public.incident_reports(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,

  bc_number text,

  vendor_to_charge_id bigint references public."Companies"(id),
  vendor_to_charge_name text,
  vendor_to_cr_back_id bigint references public."Companies"(id),
  vendor_to_cr_back_name text,

  project_name text,
  report_date date,
  price numeric(12, 2),
  buildings text,
  unit_numbers text,
  person_making_report text,
  reason_for_report text,
  change_in_scope text,

  created_by_id uuid references public.staff_users(id),
  created_by_name text,
  created_at timestamptz not null default now(),

  template_source text check (template_source in ('project', 'default')),
  template_storage_path text,

  project_file_id uuid references public.project_files(id) on delete set null,
  filed_at timestamptz
);

create index if not exists back_charges_project_id_idx on public.back_charges (project_id);
create index if not exists back_charges_incident_report_id_idx on public.back_charges (incident_report_id);

alter table public.back_charges enable row level security;
drop policy if exists back_charges_all on public.back_charges;
create policy back_charges_all on public.back_charges for all using (true) with check (true);

create table if not exists public.vpo_building_counters (
  project_id uuid not null references public.projects(id) on delete cascade,
  building_number text not null,
  next_number integer not null default 1,
  primary key (project_id, building_number)
);

create table if not exists public.vpo_project_counters (
  project_id uuid primary key references public.projects(id) on delete cascade,
  total_count integer not null default 0
);

alter table public.vpo_building_counters enable row level security;
drop policy if exists vpo_building_counters_all on public.vpo_building_counters;
create policy vpo_building_counters_all on public.vpo_building_counters for all using (true) with check (true);

alter table public.vpo_project_counters enable row level security;
drop policy if exists vpo_project_counters_all on public.vpo_project_counters;
create policy vpo_project_counters_all on public.vpo_project_counters for all using (true) with check (true);

create or replace function public.next_vpo_numbering(p_project_id uuid, p_building_number text)
returns table (building_seq integer, project_total integer)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_building_seq integer;
  v_project_total integer;
begin
  insert into public.vpo_building_counters (project_id, building_number, next_number)
  values (p_project_id, p_building_number, 1)
  on conflict (project_id, building_number) do nothing;

  update public.vpo_building_counters
     set next_number = next_number + 1
   where project_id = p_project_id and building_number = p_building_number
   returning next_number - 1 into v_building_seq;

  insert into public.vpo_project_counters (project_id, total_count)
  values (p_project_id, 1)
  on conflict (project_id) do update set total_count = public.vpo_project_counters.total_count + 1
  returning total_count into v_project_total;

  building_seq := v_building_seq;
  project_total := v_project_total;
  return next;
end;
$$;


create table if not exists public.vpos (
  id uuid primary key default gen_random_uuid(),
  incident_report_id uuid not null references public.incident_reports(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,

  vpo_number text,
  building_number text,
  building_seq integer,
  project_total_at_creation integer,

  vendor_id bigint references public."Companies"(id),
  vendor_name text,

  project_name text,
  report_date date,
  unit_numbers text,
  person_making_report text,
  reason_for_report text,
  change_in_scope text,
  price numeric(12, 2),

  created_by_id uuid references public.staff_users(id),
  created_by_name text,
  created_at timestamptz not null default now(),

  template_source text check (template_source in ('project', 'default')),
  template_storage_path text,

  project_file_id uuid references public.project_files(id) on delete set null,
  filed_at timestamptz
);

create index if not exists vpos_project_id_idx on public.vpos (project_id);
create index if not exists vpos_incident_report_id_idx on public.vpos (incident_report_id);

alter table public.vpos enable row level security;
drop policy if exists vpos_all on public.vpos;
create policy vpos_all on public.vpos for all using (true) with check (true);


alter table public.incident_reports add column if not exists bc_vpo_decision text;
alter table public.incident_reports drop constraint if exists incident_reports_bc_vpo_decision_check;
alter table public.incident_reports add constraint incident_reports_bc_vpo_decision_check
  check (bc_vpo_decision in ('bc', 'vpo', 'rejected'));
alter table public.incident_reports add column if not exists bc_vpo_decision_reason text;
alter table public.incident_reports add column if not exists bc_vpo_decision_at timestamptz;


alter table public.project_files add column if not exists back_charge_id uuid references public.back_charges(id) on delete set null;
alter table public.project_files add column if not exists vpo_id uuid references public.vpos(id) on delete set null;

create index if not exists project_files_back_charge_id_idx on public.project_files (back_charge_id);
create index if not exists project_files_vpo_id_idx on public.project_files (vpo_id);

alter table public.project_files drop constraint if exists project_files_source_check;
alter table public.project_files
  add constraint project_files_source_check
  check (source in ('upload', 'form_submission', 'incident_report', 'back_charge', 'vpo'));


insert into storage.buckets (id, name, public)
values ('bc-templates', 'bc-templates', false)
on conflict (id) do nothing;

drop policy if exists "bc_templates_bucket_authenticated" on storage.objects;
create policy "bc_templates_bucket_authenticated"
on storage.objects
for all
to authenticated
using (bucket_id = 'bc-templates')
with check (bucket_id = 'bc-templates');

insert into storage.buckets (id, name, public)
values ('vpo-templates', 'vpo-templates', false)
on conflict (id) do nothing;

drop policy if exists "vpo_templates_bucket_authenticated" on storage.objects;
create policy "vpo_templates_bucket_authenticated"
on storage.objects
for all
to authenticated
using (bucket_id = 'vpo-templates')
with check (bucket_id = 'vpo-templates');


alter table public.back_charges drop constraint if exists back_charges_template_source_check;
alter table public.back_charges
  add constraint back_charges_template_source_check
  check (template_source in ('project', 'default', 'bundled'));

alter table public.vpos drop constraint if exists vpos_template_source_check;
alter table public.vpos
  add constraint vpos_template_source_check
  check (template_source in ('project', 'default', 'bundled'));


create or replace function public.reclaim_bc_number()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_deleted_number integer;
begin
  if old.bc_number is null then
    return old;
  end if;

  v_deleted_number := nullif(regexp_replace(old.bc_number, '^.*-(\d+)$', '\1'), old.bc_number)::integer;
  if v_deleted_number is null then
    return old;
  end if;

  update public.bc_counters
     set next_number = v_deleted_number
   where project_id = old.project_id
     and next_number = v_deleted_number + 1;

  return old;
end;
$$;

drop trigger if exists back_charges_reclaim_number on public.back_charges;
create trigger back_charges_reclaim_number
  after delete on public.back_charges
  for each row execute function public.reclaim_bc_number();

create or replace function public.reclaim_vpo_numbering()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if old.building_number is not null and old.building_seq is not null then
    update public.vpo_building_counters
       set next_number = old.building_seq
     where project_id = old.project_id
       and building_number = old.building_number
       and next_number = old.building_seq + 1;
  end if;

  if old.project_total_at_creation is not null then
    update public.vpo_project_counters
       set total_count = old.project_total_at_creation - 1
     where project_id = old.project_id
       and total_count = old.project_total_at_creation;
  end if;

  return old;
end;
$$;

drop trigger if exists vpos_reclaim_numbering on public.vpos;
create trigger vpos_reclaim_numbering
  after delete on public.vpos
  for each row execute function public.reclaim_vpo_numbering();

drop function if exists public.delete_bc_with_cleanup(uuid);
create function public.delete_bc_with_cleanup(p_id uuid)
returns table(deleted_shell_ir_bucket text, deleted_shell_ir_storage_path text)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.back_charges;
  v_ir public.incident_reports;
  v_ir_file public.project_files;
begin
  select * into v_row from public.back_charges where id = p_id for update;
  if v_row.id is null then
    raise exception 'Back Charge not found.';
  end if;
  if not (v_row.created_by_id = public.current_staff_id() or public.is_workgroup('IT') or public.is_super_admin()) then
    raise exception 'Only whoever created this Back Charge, or IT/Super Admin, can delete it.';
  end if;

  if v_row.project_file_id is not null then
    delete from public.project_files where id = v_row.project_file_id;
  end if;

  if v_row.incident_report_id is not null then
    select * into v_ir from public.incident_reports where id = v_row.incident_report_id for update;
    if v_ir.id is not null
       and not exists (select 1 from public.vpos where incident_report_id = v_ir.id and id <> p_id)
       and not exists (select 1 from public.back_charges where incident_report_id = v_ir.id and id <> p_id)
    then
      if v_ir.project_file_id is not null then
        select * into v_ir_file from public.project_files where id = v_ir.project_file_id;
      end if;
      delete from public.incident_reports where id = v_ir.id;
      if v_ir_file.id is not null then
        delete from public.project_files where id = v_ir_file.id;
        return query select v_ir_file.bucket, v_ir_file.storage_path;
      end if;
      return;
    end if;
  end if;

  delete from public.back_charges where id = p_id;
end;
$$;

grant execute on function public.delete_bc_with_cleanup(uuid) to authenticated;

drop function if exists public.delete_vpo_with_cleanup(uuid);
create function public.delete_vpo_with_cleanup(p_id uuid)
returns table(deleted_shell_ir_bucket text, deleted_shell_ir_storage_path text)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.vpos;
  v_ir public.incident_reports;
  v_ir_file public.project_files;
begin
  select * into v_row from public.vpos where id = p_id for update;
  if v_row.id is null then
    raise exception 'VPO not found.';
  end if;
  if not (v_row.created_by_id = public.current_staff_id() or public.is_workgroup('IT') or public.is_super_admin()) then
    raise exception 'Only whoever created this VPO, or IT/Super Admin, can delete it.';
  end if;

  if v_row.project_file_id is not null then
    delete from public.project_files where id = v_row.project_file_id;
  end if;

  if v_row.incident_report_id is not null then
    select * into v_ir from public.incident_reports where id = v_row.incident_report_id for update;
    if v_ir.id is not null
       and not exists (select 1 from public.vpos where incident_report_id = v_ir.id and id <> p_id)
       and not exists (select 1 from public.back_charges where incident_report_id = v_ir.id and id <> p_id)
    then
      if v_ir.project_file_id is not null then
        select * into v_ir_file from public.project_files where id = v_ir.project_file_id;
      end if;
      delete from public.incident_reports where id = v_ir.id;
      if v_ir_file.id is not null then
        delete from public.project_files where id = v_ir_file.id;
        return query select v_ir_file.bucket, v_ir_file.storage_path;
      end if;
      return;
    end if;
  end if;

  delete from public.vpos where id = p_id;
end;
$$;

grant execute on function public.delete_vpo_with_cleanup(uuid) to authenticated;

