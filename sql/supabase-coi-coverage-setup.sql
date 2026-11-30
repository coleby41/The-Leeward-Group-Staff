-- =============================================================================
-- supabase-coi-coverage-setup.sql  (Coleby, 2026-11-30)
-- Plan: Project docs › coi-coverage-plan.md
--
-- What this adds:
--   1. vendor_cois           one row per certificate. Never deleted, so every
--                            COI stays on file for audits. Policy dates are the
--                            Commercial General Liability start and end dates.
--   2. vendor_project_work   work start / work complete for each vendor on each
--                            project (awarded through Bids or added by hand).
--   3. Companies             "COIExemptBy" / "COIExemptAt": who marked a vendor
--                            COI exempt, and when (stamped automatically).
--   4. Companies."COIExpiresOn" is now filled automatically from the vendor's
--                            newest verified certificate.
--   5. Existing COI PDFs (bid_invites / vendor_project_assignments coi_file_id)
--                            are copied into vendor_cois with blank dates
--                            ("dates needed"). New uploads keep being copied
--                            in automatically.
--   6. generated_reports.file_path + a private "generated-reports" bucket, so a
--                            saved coverage report PDF is kept in the database.
--
-- Safe to run more than once. Nothing existing is removed.
-- =============================================================================


-- 1. vendor_cois ------------------------------------------------------------------

create table if not exists public.vendor_cois (
  id uuid primary key default gen_random_uuid(),
  company_id bigint not null references public."Companies"(id) on delete cascade,
  project_id uuid references public.projects(id) on delete cascade,   -- null = not tied to one project
  file_id uuid references public.project_files(id) on delete set null,
  gl_effective_on date,                       -- General Liability policy start (from the certificate)
  gl_expires_on date,                         -- General Liability policy end
  source text not null default 'vendor_portal'
    check (source in ('vendor_portal', 'staff', 'migrated')),
  uploaded_at timestamptz not null default now(),
  uploaded_by_name text,
  status text not null default 'pending'
    check (status in ('pending', 'verified', 'rejected')),
  verified_at timestamptz,
  verified_by_name text,
  reject_reason text,
  created_at timestamptz not null default now(),
  check (gl_expires_on is null or gl_effective_on is null or gl_expires_on > gl_effective_on)
);

create unique index if not exists vendor_cois_file_uidx on public.vendor_cois (file_id) where file_id is not null;
create index if not exists vendor_cois_company_idx on public.vendor_cois (company_id);
create index if not exists vendor_cois_project_idx on public.vendor_cois (project_id);

alter table public.vendor_cois enable row level security;
revoke all on public.vendor_cois from anon, authenticated;
grant select, insert, update on public.vendor_cois to authenticated;   -- no delete: kept forever
grant all on public.vendor_cois to service_role;

drop policy if exists vendor_cois_select on public.vendor_cois;
create policy vendor_cois_select on public.vendor_cois
  for select to authenticated using (public.is_active_staff());

drop policy if exists vendor_cois_insert on public.vendor_cois;
create policy vendor_cois_insert on public.vendor_cois
  for insert to authenticated
  with check (public.has_permission('projects.manage_bid_invites') or public.has_permission('vendors.add_edit_vendor'));

drop policy if exists vendor_cois_update on public.vendor_cois;
create policy vendor_cois_update on public.vendor_cois
  for update to authenticated
  using (public.has_permission('projects.manage_bid_invites') or public.has_permission('vendors.add_edit_vendor'))
  with check (public.has_permission('projects.manage_bid_invites') or public.has_permission('vendors.add_edit_vendor'));

-- A certificate's PDF can't be deleted from Files while its project exists.
-- (Deleting the whole project still works.)
create or replace function public.protect_coi_files()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from public.vendor_cois c where c.file_id = old.id)
     and exists (select 1 from public.projects p where p.id = old.project_id) then
    raise exception 'This file is a vendor''s certificate of insurance. It''s kept for audits and can''t be deleted.'
      using errcode = 'P0001';
  end if;
  return old;
end;
$$;

drop trigger if exists project_files_protect_cois on public.project_files;
create trigger project_files_protect_cois
  before delete on public.project_files
  for each row execute function public.protect_coi_files();


-- 2. vendor_project_work ------------------------------------------------------------

create table if not exists public.vendor_project_work (
  company_id bigint not null references public."Companies"(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  work_started_on date,
  work_completed_on date,
  updated_by_name text,
  updated_at timestamptz not null default now(),
  primary key (company_id, project_id),
  check (work_completed_on is null or work_started_on is null or work_completed_on >= work_started_on)
);

create index if not exists vendor_project_work_project_idx on public.vendor_project_work (project_id);

alter table public.vendor_project_work enable row level security;
revoke all on public.vendor_project_work from anon, authenticated;
grant select, insert, update on public.vendor_project_work to authenticated;
grant all on public.vendor_project_work to service_role;

-- Anyone on staff can read and set work dates. (If the project visibility
-- lock is on, they also have to be on the project — added below.)
drop policy if exists vendor_project_work_select on public.vendor_project_work;
create policy vendor_project_work_select on public.vendor_project_work
  for select to authenticated using (public.is_active_staff());
drop policy if exists vendor_project_work_write on public.vendor_project_work;
create policy vendor_project_work_write on public.vendor_project_work
  for all to authenticated using (public.is_active_staff()) with check (public.is_active_staff());

create or replace function public.touch_vendor_project_work()
returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists vendor_project_work_touch on public.vendor_project_work;
create trigger vendor_project_work_touch
  before update on public.vendor_project_work
  for each row execute function public.touch_vendor_project_work();


-- Project visibility lock (supabase-project-visibility-lock.sql): if it's on,
-- the two new tables get the same "only your projects" rule.
do $$
begin
  if to_regprocedure('public.can_see_project(uuid)') is not null then
    execute 'drop policy if exists "project_visibility" on public.vendor_cois';
    execute 'create policy "project_visibility" on public.vendor_cois as restrictive for all to authenticated
               using (public.can_see_project(project_id)) with check (public.can_see_project(project_id))';
    execute 'drop policy if exists "project_visibility" on public.vendor_project_work';
    execute 'create policy "project_visibility" on public.vendor_project_work as restrictive for all to authenticated
               using (public.can_see_project(project_id)) with check (public.can_see_project(project_id))';
  end if;
end $$;


-- 3. Who marked a vendor COI exempt, and when ---------------------------------------

alter table public."Companies" add column if not exists "COIExemptBy" text;
alter table public."Companies" add column if not exists "COIExemptAt" timestamptz;

create or replace function public.stamp_coi_exempt()
returns trigger language plpgsql security definer set search_path = public as $$
declare who text;
begin
  if coalesce(new."COIExempt", false) and not coalesce(old."COIExempt", false) then
    if new."COIExemptBy" is not distinct from old."COIExemptBy" then
      select coalesce(su.full_name, su.username) into who
        from public.staff_users su where su.auth_user_id = auth.uid() limit 1;
      new."COIExemptBy" := who;
    end if;
    new."COIExemptAt" := now();
  elsif not coalesce(new."COIExempt", false) and coalesce(old."COIExempt", false) then
    new."COIExemptBy" := null;
    new."COIExemptAt" := null;
  end if;
  return new;
end;
$$;

drop trigger if exists companies_stamp_coi_exempt on public."Companies";
create trigger companies_stamp_coi_exempt
  before update of "COIExempt" on public."Companies"
  for each row execute function public.stamp_coi_exempt();


-- 4. Companies."COIExpiresOn" follows the newest verified certificate -------------

create or replace function public.sync_company_coi_date(p_company_id bigint)
returns void language sql security definer set search_path = public as $$
  update public."Companies" c
     set "COIExpiresOn" = x.latest
    from (select max(gl_expires_on) as latest from public.vendor_cois
           where company_id = p_company_id and status = 'verified') x
   where c.id = p_company_id and x.latest is not null
     and c."COIExpiresOn" is distinct from x.latest;
$$;

create or replace function public.vendor_cois_after_change()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform public.sync_company_coi_date(coalesce(new.company_id, old.company_id));
  return null;
end;
$$;

drop trigger if exists vendor_cois_sync_company on public.vendor_cois;
create trigger vendor_cois_sync_company
  after insert or update of status, gl_expires_on on public.vendor_cois
  for each row execute function public.vendor_cois_after_change();


-- 5. Copy COI PDFs into vendor_cois ------------------------------------------------

-- Existing ones (dates blank = "dates needed").
insert into public.vendor_cois (company_id, project_id, file_id, source, uploaded_at)
select distinct on (bi.coi_file_id)
       bi.company_id, bp.project_id, bi.coi_file_id, 'migrated', coalesce(bi.coi_received_at, now())
  from public.bid_invites bi
  join public.bid_packages bp on bp.id = bi.package_id
  join public.project_files pf on pf.id = bi.coi_file_id
 where bi.coi_file_id is not null
 order by bi.coi_file_id, bi.coi_received_at
on conflict do nothing;

insert into public.vendor_cois (company_id, project_id, file_id, source, uploaded_at)
select a.company_id, a.project_id, a.coi_file_id, 'migrated', coalesce(a.coi_received_at, now())
  from public.vendor_project_assignments a
  join public.project_files pf on pf.id = a.coi_file_id
 where a.coi_file_id is not null
on conflict do nothing;

-- New ones, whenever a COI PDF is set on a bid invite or an assignment
-- (vendor portal upload, staff upload). The vendor portal fills the dates in.
create or replace function public.capture_vendor_coi()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_project uuid;
begin
  if new.coi_file_id is null or new.coi_file_id is not distinct from old.coi_file_id then
    return new;
  end if;
  if tg_table_name = 'bid_invites' then
    select bp.project_id into v_project from public.bid_packages bp where bp.id = new.package_id;
  else
    v_project := new.project_id;
  end if;
  insert into public.vendor_cois (company_id, project_id, file_id, source, uploaded_at)
  values (new.company_id, v_project, new.coi_file_id, 'vendor_portal', coalesce(new.coi_received_at, now()))
  on conflict do nothing;
  return new;
end;
$$;

drop trigger if exists bid_invites_capture_coi on public.bid_invites;
create trigger bid_invites_capture_coi
  after insert or update of coi_file_id on public.bid_invites
  for each row execute function public.capture_vendor_coi();

drop trigger if exists vendor_project_assignments_capture_coi on public.vendor_project_assignments;
create trigger vendor_project_assignments_capture_coi
  after insert or update of coi_file_id on public.vendor_project_assignments
  for each row execute function public.capture_vendor_coi();


-- 6. Saved report PDFs ---------------------------------------------------------------

alter table public.generated_reports add column if not exists file_path text;   -- in the generated-reports bucket

insert into storage.buckets (id, name, public)
select 'generated-reports', 'generated-reports', false
where not exists (select 1 from storage.buckets where id = 'generated-reports');

drop policy if exists generated_reports_bucket_read on storage.objects;
create policy generated_reports_bucket_read on storage.objects
  for select to authenticated using (bucket_id = 'generated-reports' and public.is_active_staff());
drop policy if exists generated_reports_bucket_insert on storage.objects;
create policy generated_reports_bucket_insert on storage.objects
  for insert to authenticated with check (bucket_id = 'generated-reports' and public.is_active_staff());


-- Sanity checks -----------------------------------------------------------------------
--   select status, count(*), count(gl_expires_on) as with_dates from public.vendor_cois group by 1;
--   select count(*) from public.vendor_project_work;    -- 0 at first

-- UNDO (removes everything above; certificates copied into vendor_cois go too) ---------
-- drop trigger if exists bid_invites_capture_coi on public.bid_invites;
-- drop trigger if exists vendor_project_assignments_capture_coi on public.vendor_project_assignments;
-- drop trigger if exists project_files_protect_cois on public.project_files;
-- drop trigger if exists companies_stamp_coi_exempt on public."Companies";
-- drop table if exists public.vendor_cois;
-- drop table if exists public.vendor_project_work;
-- drop function if exists public.capture_vendor_coi(), public.protect_coi_files(), public.stamp_coi_exempt(),
--   public.vendor_cois_after_change(), public.sync_company_coi_date(bigint), public.touch_vendor_project_work();
