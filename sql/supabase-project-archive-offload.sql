alter table public.projects
  add column if not exists archived_at timestamptz,
  add column if not exists offload_notified_at timestamptz,
  add column if not exists offloaded_at timestamptz,
  add column if not exists offloaded_by_name text;

update public.projects
   set archived_at = coalesce(updated_at, created_at, now())
 where status = 'archived' and archived_at is null;

create or replace function public.projects_track_archived_at()
returns trigger
language plpgsql
as $$
begin
  if new.status = 'archived' and (tg_op = 'INSERT' or old.status is distinct from 'archived') then
    new.archived_at := now();
    new.offload_notified_at := null;
  elsif new.status is distinct from 'archived' then
    new.archived_at := null;
    new.offload_notified_at := null;
  end if;
  return new;
end $$;

drop trigger if exists projects_track_archived_at on public.projects;
create trigger projects_track_archived_at
  before insert or update of status on public.projects
  for each row execute function public.projects_track_archived_at();

create or replace function public.notify_projects_ready_to_offload()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  p record;
  v_count integer := 0;
begin
  for p in
    select id, name, archived_at
      from public.projects
     where status = 'archived'
       and archived_at <= now() - interval '1 year'
       and offloaded_at is null
       and offload_notified_at is null
  loop
    insert into public.notifications (user_id, title, message, type, link_url, link_label)
    select su.id,
           'Project ready to offload',
           format('%s has been archived since %s. Download its archive zip and save it to the hard drive.',
                  p.name, to_char(p.archived_at, 'Mon DD, YYYY')),
           'project_ready_to_offload',
           '/pages/projects.html?id=' || p.id,
           'Open project'
      from public.staff_users su
     where su.active is not false
       and exists (select 1 from unnest(su.workgroup) g where lower(trim(g)) = 'it');

    update public.projects set offload_notified_at = now() where id = p.id;
    v_count := v_count + 1;
  end loop;
  return v_count;
end $$;

revoke all on function public.notify_projects_ready_to_offload() from public, anon, authenticated;

create extension if not exists pg_cron;
select cron.unschedule('notify-projects-ready-to-offload')
 where exists (select 1 from cron.job where jobname = 'notify-projects-ready-to-offload');
select cron.schedule(
  'notify-projects-ready-to-offload',
  '15 11 * * *',
  $$ select public.notify_projects_ready_to_offload(); $$
);

drop view if exists public.projects_overview cascade;
create view public.projects_overview
with (security_invoker = true)
as
select * from public.projects;
grant select on public.projects_overview to authenticated;
