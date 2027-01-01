-- One email per vendor: project description, thank-you tracking, and invites saved for later.
-- Safe to run again.

alter table public.bid_packages add column if not exists project_description text;
alter table public.bid_invites add column if not exists thanked_at timestamptz;

create table if not exists public.bid_invite_drafts (
  project_id uuid primary key references public.projects(id) on delete cascade,
  data jsonb not null default '{}' check (jsonb_typeof(data) = 'object' and length(data::text) < 2000000),
  updated_by_name text,
  updated_at timestamptz not null default now()
);

alter table public.bid_invite_drafts enable row level security;
revoke all on public.bid_invite_drafts from anon, authenticated;
grant select, insert, update, delete on public.bid_invite_drafts to authenticated;
grant all on public.bid_invite_drafts to service_role;

drop policy if exists bid_invite_drafts_staff on public.bid_invite_drafts;
create policy bid_invite_drafts_staff on public.bid_invite_drafts for all to authenticated
  using (public.can_see_project(project_id) and (public.has_permission('vendors.send_bid_invites') or public.has_permission('projects.manage_bid_invites')))
  with check (public.can_see_project(project_id) and (public.has_permission('vendors.send_bid_invites') or public.has_permission('projects.manage_bid_invites')));

do $$
begin
  if to_regprocedure('public.block_archived_project_writes()') is not null then
    drop trigger if exists zz_archived_readonly on public.bid_invite_drafts;
    create trigger zz_archived_readonly before insert or update or delete on public.bid_invite_drafts
      for each row execute function public.block_archived_project_writes();
  end if;
end $$;

-- Check: all three should say true.
select
  exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'bid_packages' and column_name = 'project_description') as project_description,
  exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'bid_invites' and column_name = 'thanked_at') as thank_you,
  to_regclass('public.bid_invite_drafts') is not null as save_for_later;
