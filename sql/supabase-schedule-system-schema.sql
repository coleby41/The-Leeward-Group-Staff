create table if not exists public.schedule_phases (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,

  name text not null,
  phase_type text not null check (phase_type in ('pre_construction', 'buy_out', 'construction', 'close_out')),
  description text,

  sort_order integer not null default 0,

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid references public.staff_users(id),
  created_by_name text,
  updated_by uuid references public.staff_users(id),
  updated_by_name text
);

create index if not exists schedule_phases_project_id_idx on public.schedule_phases (project_id);
create index if not exists schedule_phases_project_sort_idx on public.schedule_phases (project_id, sort_order);


create table if not exists public.schedule_tasks (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  phase_id uuid not null references public.schedule_phases(id) on delete restrict,

  parent_task_id uuid references public.schedule_tasks(id) on delete set null,

  item_type text not null default 'task' check (item_type in ('task', 'milestone')),

  name text not null,
  description text,
  notes text,

  start_date date,
  end_date date not null,
  duration_days integer generated always as (
    case when start_date is null then null else (end_date - start_date + 1) end
  ) stored,

  status text not null default 'not_started'
    check (status in ('not_started', 'in_progress', 'at_risk', 'delayed', 'complete', 'on_hold')),
  progress_percent integer not null default 0 check (progress_percent between 0 and 100),
  priority text not null default 'medium' check (priority in ('low', 'medium', 'high', 'urgent')),

  is_critical boolean not null default false,

  assigned_user_id uuid references public.staff_users(id),
  assigned_user_name text,
  contractor_id bigint references public."Companies"(id),
  contractor_name text,

  sort_order integer not null default 0,

  weather_delay boolean not null default false,
  metadata jsonb not null default '{}'::jsonb,

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid references public.staff_users(id),
  created_by_name text,
  updated_by uuid references public.staff_users(id),
  updated_by_name text,

  constraint schedule_tasks_no_self_parent check (parent_task_id is distinct from id),
  constraint schedule_tasks_dates_valid check (
    (item_type = 'milestone' and (start_date is null or start_date = end_date))
    or (item_type = 'task' and start_date is not null and end_date >= start_date)
  )
);

create index if not exists schedule_tasks_project_id_idx on public.schedule_tasks (project_id);
create index if not exists schedule_tasks_phase_id_idx on public.schedule_tasks (phase_id);
create index if not exists schedule_tasks_parent_task_id_idx on public.schedule_tasks (parent_task_id);
create index if not exists schedule_tasks_assigned_user_id_idx on public.schedule_tasks (assigned_user_id);
create index if not exists schedule_tasks_contractor_id_idx on public.schedule_tasks (contractor_id);
create index if not exists schedule_tasks_status_idx on public.schedule_tasks (status);
create index if not exists schedule_tasks_is_critical_idx on public.schedule_tasks (is_critical) where is_critical;
create index if not exists schedule_tasks_dates_idx on public.schedule_tasks (start_date, end_date);
create index if not exists schedule_tasks_project_phase_sort_idx on public.schedule_tasks (project_id, phase_id, sort_order);


create table if not exists public.schedule_dependencies (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,

  predecessor_task_id uuid not null references public.schedule_tasks(id) on delete cascade,
  successor_task_id uuid not null references public.schedule_tasks(id) on delete cascade,
  dependency_type text not null default 'finish_to_start'
    check (dependency_type in ('finish_to_start', 'start_to_start', 'finish_to_finish', 'start_to_finish')),

  lag_days integer not null default 0,

  created_at timestamptz not null default now(),
  created_by uuid references public.staff_users(id),

  constraint schedule_dependencies_no_self_reference check (predecessor_task_id is distinct from successor_task_id),
  constraint schedule_dependencies_unique unique (predecessor_task_id, successor_task_id, dependency_type)
);

create index if not exists schedule_dependencies_project_id_idx on public.schedule_dependencies (project_id);
create index if not exists schedule_dependencies_predecessor_idx on public.schedule_dependencies (predecessor_task_id);
create index if not exists schedule_dependencies_successor_idx on public.schedule_dependencies (successor_task_id);

create or replace function public.prevent_schedule_dependency_cycle()
returns trigger
language plpgsql
as $$
declare
  reachable boolean;
begin
  with recursive downstream as (
    select new.successor_task_id as task_id
    union
    select sd.successor_task_id
    from public.schedule_dependencies sd
    join downstream d on sd.predecessor_task_id = d.task_id
  )
  select exists (select 1 from downstream where task_id = new.predecessor_task_id) into reachable;

  if reachable then
    raise exception 'This dependency would create a cycle (% already leads back to %).', new.successor_task_id, new.predecessor_task_id;
  end if;

  return new;
end;
$$;

drop trigger if exists schedule_dependencies_prevent_cycle on public.schedule_dependencies;
create trigger schedule_dependencies_prevent_cycle
  before insert or update on public.schedule_dependencies
  for each row execute function public.prevent_schedule_dependency_cycle();


create or replace function public.set_schedule_row_updated_meta()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  new.updated_at = now();
  if new.updated_by is null then
    new.updated_by = public.current_staff_id();
  end if;
  if new.updated_by_name is null then
    select full_name into new.updated_by_name from public.staff_users where id = new.updated_by;
  end if;
  return new;
end;
$$;

drop trigger if exists schedule_phases_set_updated_meta on public.schedule_phases;
create trigger schedule_phases_set_updated_meta
  before update on public.schedule_phases
  for each row execute function public.set_schedule_row_updated_meta();

drop trigger if exists schedule_tasks_set_updated_meta on public.schedule_tasks;
create trigger schedule_tasks_set_updated_meta
  before update on public.schedule_tasks
  for each row execute function public.set_schedule_row_updated_meta();


create or replace function public.audit_schedule_task_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  changed jsonb := '[]'::jsonb;
begin
  if tg_op = 'INSERT' then
    perform public.write_audit_log(
      'schedule_task_created', 'schedule_task', new.id::text, new.project_id,
      jsonb_build_object('task_name', new.name, 'item_type', new.item_type,
        'phase_id', new.phase_id, 'start_date', new.start_date, 'end_date', new.end_date)
    );
    return new;
  end if;

  if tg_op = 'DELETE' then
    perform public.write_audit_log(
      'schedule_task_deleted', 'schedule_task', old.id::text, old.project_id,
      jsonb_build_object('task_name', old.name)
    );
    return old;
  end if;

  if old.start_date is distinct from new.start_date or old.end_date is distinct from new.end_date then
    changed := changed || jsonb_build_object('field', 'dates',
      'old_value', jsonb_build_object('start_date', old.start_date, 'end_date', old.end_date),
      'new_value', jsonb_build_object('start_date', new.start_date, 'end_date', new.end_date));
  end if;
  if old.status is distinct from new.status then
    changed := changed || jsonb_build_object('field', 'status', 'old_value', old.status, 'new_value', new.status);
  end if;
  if old.progress_percent is distinct from new.progress_percent then
    changed := changed || jsonb_build_object('field', 'progress_percent', 'old_value', old.progress_percent, 'new_value', new.progress_percent);
  end if;
  if old.phase_id is distinct from new.phase_id then
    changed := changed || jsonb_build_object('field', 'phase_id', 'old_value', old.phase_id, 'new_value', new.phase_id);
  end if;
  if old.is_critical is distinct from new.is_critical then
    changed := changed || jsonb_build_object('field', 'is_critical', 'old_value', old.is_critical, 'new_value', new.is_critical);
  end if;
  if old.assigned_user_id is distinct from new.assigned_user_id then
    changed := changed || jsonb_build_object('field', 'assigned_user_id', 'old_value', old.assigned_user_id, 'new_value', new.assigned_user_id);
  end if;

  if jsonb_array_length(changed) > 0 then
    perform public.write_audit_log(
      'schedule_task_updated', 'schedule_task', new.id::text, new.project_id,
      jsonb_build_object('task_name', new.name, 'changes', changed)
    );
  end if;

  return new;
end;
$$;

drop trigger if exists schedule_tasks_audit on public.schedule_tasks;
create trigger schedule_tasks_audit
  after insert or update or delete on public.schedule_tasks
  for each row execute function public.audit_schedule_task_change();


alter table public.schedule_phases enable row level security;
alter table public.schedule_tasks enable row level security;
alter table public.schedule_dependencies enable row level security;

do $$
declare
  t text;
begin
  foreach t in array array['schedule_phases', 'schedule_tasks', 'schedule_dependencies']
  loop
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


insert into public.schedule_phases (id, project_id, name, phase_type, description, sort_order, created_at, updated_at, created_by, created_by_name)
select
  pti.id, pti.project_id, pti.title, 'construction', pti.description,
  pti.position, pti.created_at, pti.updated_at, pti.created_by_id, pti.created_by_name
from public.project_timeline_items pti
where pti.type = 'phase'
on conflict (id) do nothing;

insert into public.schedule_phases (project_id, name, phase_type, description, sort_order)
select distinct pti.project_id, 'Uncategorized (from migration)', 'construction',
  'Auto-created during the scheduling system rebuild for items that weren''t under a phase in the old timeline. Move these to a real phase.',
  -1
from public.project_timeline_items pti
where pti.type in ('task', 'milestone')
  and not exists (
    select 1 from public.project_timeline_items parent
    where parent.id = pti.parent_id and parent.type = 'phase'
  )
  and not exists (
    select 1 from public.schedule_phases sp
    where sp.project_id = pti.project_id and sp.name = 'Uncategorized (from migration)'
  );

insert into public.schedule_tasks (
  id, project_id, phase_id, item_type, name, description,
  start_date, end_date, status, progress_percent,
  assigned_user_id, assigned_user_name, sort_order,
  created_at, updated_at, created_by, created_by_name
)
select
  pti.id, pti.project_id,
  coalesce(
    (select parent.id from public.project_timeline_items parent where parent.id = pti.parent_id and parent.type = 'phase'),
    (select sp.id from public.schedule_phases sp where sp.project_id = pti.project_id and sp.name = 'Uncategorized (from migration)')
  ),
  case when pti.type = 'milestone' then 'milestone' else 'task' end,
  pti.title, pti.description,
  case when pti.type = 'milestone' then null else coalesce(pti.start_date, pti.end_date) end,
  coalesce(pti.end_date, pti.start_date),
  case pti.status when 'completed' then 'complete' else coalesce(pti.status, 'not_started') end,
  coalesce(pti.progress, 0),
  pti.assigned_to, pti.assigned_to_name, pti.position,
  pti.created_at, pti.updated_at, pti.created_by_id, pti.created_by_name
from public.project_timeline_items pti
where pti.type in ('task', 'milestone')
  and coalesce(pti.end_date, pti.start_date) is not null
on conflict (id) do nothing;

do $$
declare
  skipped integer;
begin
  select count(*) into skipped
  from public.project_timeline_items pti
  where pti.type in ('task', 'milestone') and pti.start_date is null and pti.end_date is null;

  if skipped > 0 then
    raise notice '% old timeline item(s) had no start_date or end_date at all and were NOT migrated — find them with: select * from project_timeline_items where type in (''task'',''milestone'') and start_date is null and end_date is null;', skipped;
  end if;
end $$;

insert into public.schedule_dependencies (project_id, predecessor_task_id, successor_task_id, dependency_type)
select pti.project_id, pti.depends_on_id, pti.id, 'finish_to_start'
from public.project_timeline_items pti
where pti.depends_on_id is not null
  and exists (select 1 from public.schedule_tasks st where st.id = pti.depends_on_id)
  and exists (select 1 from public.schedule_tasks st where st.id = pti.id)
on conflict (predecessor_task_id, successor_task_id, dependency_type) do nothing;

