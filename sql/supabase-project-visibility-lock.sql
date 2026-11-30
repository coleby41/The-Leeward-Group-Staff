-- =============================================================================
-- supabase-project-visibility-lock.sql  (Coleby, 2026-11-27)
--
-- You only see projects you're on. A project is visible to:
--   - Super Admin and IT (every project)
--   - anyone on the project's team (public.project_members)
--   - whoever created it (they're also added to its team automatically)
-- Everyone else gets nothing back from the database for that project: not
-- the project, not its files, bids, invoices, schedule, to-dos, and so on.
--
-- How: RESTRICTIVE policies. They sit on top of the existing open policies
-- (supabase-flatten-project-permissions-to-all-staff.sql) and narrow them,
-- so nothing already in place has to be rewritten. Every table in `public`
-- with a uuid `project_id` column gets one, plus the bid tables that hang
-- off a package, draw lines, and the project-documents storage bucket.
-- Edge Functions use the service role and aren't affected.
--
-- Who can change a project's team: Super Admin, IT, and that project's
-- Project Admin or Project Manager.
--
-- BEFORE YOU RUN THIS: if supabase-project-members-backfill.sql was run, every
-- staff member is still on every old project, so nothing will disappear until
-- people are taken off. Click the project manager's name on a project card to
-- see and change who's on it.
--
-- Safe to run more than once. Undo: run the "UNDO" block at the bottom.
-- =============================================================================

-- 1. Helpers ------------------------------------------------------------------

create or replace function public.sees_all_projects()
returns boolean language sql stable security definer set search_path = public as $$
  select public.is_super_admin() or exists (
    select 1 from public.staff_users su
    where su.auth_user_id = auth.uid() and su.active is not false and 'IT' = any(su.workgroup));
$$;

create or replace function public.can_see_project(p_project_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select p_project_id is null
      or public.sees_all_projects()
      or exists (select 1 from public.project_members pm where pm.project_id = p_project_id and pm.user_id = auth.uid())
      or exists (select 1 from public.projects p where p.id = p_project_id and p.created_by_id::text = public.current_staff_id()::text);
$$;

create or replace function public.can_manage_project_team(p_project_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.sees_all_projects() or exists (
    select 1 from public.project_members pm
    where pm.project_id = p_project_id and pm.user_id = auth.uid()
      and pm.role in ('project_admin', 'project_manager'));
$$;

-- "<project id>/..." storage paths. Anything that isn't a project id passes.
create or replace function public.can_see_project_path(p_name text)
returns boolean language plpgsql stable security definer set search_path = public as $$
declare seg text := split_part(coalesce(p_name, ''), '/', 1);
begin
  if seg !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then return true; end if;
  return public.can_see_project(seg::uuid);
end;
$$;

-- 2. Whoever creates a project is on its team ---------------------------------

create or replace function public.add_project_creator_to_team()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null then
    insert into public.project_members (project_id, user_id, role, can_view_financials, created_by)
    values (new.id, auth.uid(), 'project_admin', true, public.current_staff_id())
    on conflict (project_id, user_id) do nothing;
  end if;
  return new;
end;
$$;

drop trigger if exists projects_add_creator_to_team on public.projects;
create trigger projects_add_creator_to_team
  after insert on public.projects
  for each row execute function public.add_project_creator_to_team();

-- 3. The projects table itself ------------------------------------------------

drop policy if exists "projects_visibility" on public.projects;
create policy "projects_visibility" on public.projects
  as restrictive for all to authenticated
  using (public.can_see_project(id) or created_by_id::text = public.current_staff_id()::text)
  with check (true);

-- 4. Project team: see it if you can see the project; change it if you run it --

drop policy if exists "project_members_visibility" on public.project_members;
create policy "project_members_visibility" on public.project_members
  as restrictive for select to authenticated
  using (public.can_see_project(project_id));

drop policy if exists "project_members_manage_insert" on public.project_members;
create policy "project_members_manage_insert" on public.project_members
  as restrictive for insert to authenticated
  with check (public.can_manage_project_team(project_id));
drop policy if exists "project_members_manage_update" on public.project_members;
create policy "project_members_manage_update" on public.project_members
  as restrictive for update to authenticated
  using (public.can_manage_project_team(project_id))
  with check (public.can_manage_project_team(project_id));
drop policy if exists "project_members_manage_delete" on public.project_members;
create policy "project_members_manage_delete" on public.project_members
  as restrictive for delete to authenticated
  using (public.can_manage_project_team(project_id));

-- 5. Every other table with a project_id --------------------------------------

do $$
declare r record;
begin
  for r in
    select c.table_name
    from information_schema.columns c
    join pg_class t on t.relname = c.table_name and t.relkind = 'r'
    join pg_namespace n on n.oid = t.relnamespace and n.nspname = 'public'
    where c.table_schema = 'public' and c.column_name = 'project_id' and c.data_type = 'uuid'
      and c.table_name not in ('projects', 'project_members')
  loop
    execute format('alter table public.%I enable row level security', r.table_name);
    execute format('drop policy if exists %I on public.%I', 'project_visibility', r.table_name);
    execute format('create policy %I on public.%I as restrictive for all to authenticated using (public.can_see_project(project_id)) with check (public.can_see_project(project_id))', 'project_visibility', r.table_name);
  end loop;
end $$;

-- Tables that belong to a project through another row.
do $$
begin
  if to_regclass('public.bid_packages') is not null then
    if to_regclass('public.bid_invites') is not null then
      drop policy if exists "project_visibility" on public.bid_invites;
      create policy "project_visibility" on public.bid_invites as restrictive for all to authenticated
        using (exists (select 1 from public.bid_packages p where p.id = package_id and public.can_see_project(p.project_id)))
        with check (exists (select 1 from public.bid_packages p where p.id = package_id and public.can_see_project(p.project_id)));
    end if;
    if to_regclass('public.bid_package_files') is not null then
      drop policy if exists "project_visibility" on public.bid_package_files;
      create policy "project_visibility" on public.bid_package_files as restrictive for all to authenticated
        using (exists (select 1 from public.bid_packages p where p.id = package_id and public.can_see_project(p.project_id)))
        with check (exists (select 1 from public.bid_packages p where p.id = package_id and public.can_see_project(p.project_id)));
    end if;
    if to_regclass('public.bid_invite_prices') is not null then
      drop policy if exists "project_visibility" on public.bid_invite_prices;
      create policy "project_visibility" on public.bid_invite_prices as restrictive for all to authenticated
        using (exists (select 1 from public.bid_invites i join public.bid_packages p on p.id = i.package_id where i.id = invite_id and public.can_see_project(p.project_id)))
        with check (exists (select 1 from public.bid_invites i join public.bid_packages p on p.id = i.package_id where i.id = invite_id and public.can_see_project(p.project_id)));
    end if;
  end if;
  if to_regclass('public.draw_lines') is not null and to_regclass('public.draws') is not null then
    drop policy if exists "project_visibility" on public.draw_lines;
    create policy "project_visibility" on public.draw_lines as restrictive for all to authenticated
      using (exists (select 1 from public.draws d where d.id = draw_id and public.can_see_project(d.project_id)))
      with check (exists (select 1 from public.draws d where d.id = draw_id and public.can_see_project(d.project_id)));
  end if;
end $$;

-- 6. Project files in storage (paths start with the project id) ----------------

drop policy if exists "project_documents_visibility" on storage.objects;
create policy "project_documents_visibility" on storage.objects
  as restrictive for all to authenticated
  using (bucket_id <> 'project-documents' or public.can_see_project_path(name))
  with check (bucket_id <> 'project-documents' or public.can_see_project_path(name));

-- 7. Check (read-only): who is on each project
--   select p.name, su.full_name, pm.role
--   from public.project_members pm
--   join public.projects p on p.id = pm.project_id
--   left join public.staff_users su on su.auth_user_id = pm.user_id
--   order by p.name, pm.role;

-- UNDO (puts everything back to "every staff member sees every project"):
--   drop policy if exists "projects_visibility" on public.projects;
--   drop policy if exists "project_members_visibility" on public.project_members;
--   drop policy if exists "project_members_manage_insert" on public.project_members;
--   drop policy if exists "project_members_manage_update" on public.project_members;
--   drop policy if exists "project_members_manage_delete" on public.project_members;
--   drop policy if exists "project_documents_visibility" on storage.objects;
--   do $$ declare r record; begin
--     for r in select tablename from pg_policies where schemaname = 'public' and policyname = 'project_visibility' loop
--       execute format('drop policy %I on public.%I', 'project_visibility', r.tablename);
--     end loop; end $$;
