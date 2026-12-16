create table if not exists public.calendar_providers (
  id text primary key,
  label text not null,
  auth_type text not null,
  is_active boolean not null default true,
  sort_order integer not null default 0
);
alter table public.calendar_providers add column if not exists is_active boolean not null default true;
alter table public.calendar_providers add column if not exists sort_order integer not null default 0;
alter table public.calendar_providers add column if not exists icon_class text;

do $$
declare c record;
begin
  for c in select conname from pg_constraint
           where conrelid = 'public.calendar_providers'::regclass and contype = 'c'
             and pg_get_constraintdef(oid) ilike '%auth_type%'
  loop
    execute format('alter table public.calendar_providers drop constraint %I', c.conname);
  end loop;
end $$;
alter table public.calendar_providers add constraint calendar_providers_auth_type_check
  check (auth_type in ('ics', 'oauth2', 'caldav'));

insert into public.calendar_providers (id, label, auth_type, icon_class, is_active, sort_order) values
  ('microsoft', 'Outlook / Microsoft 365', 'ics', 'microsoft', true, 1),
  ('google',    'Google Calendar',         'ics', 'google',    true, 2),
  ('icloud',    'Apple iCloud Calendar',   'ics', 'icloud',    true, 3)
on conflict (id) do update set label = excluded.label, auth_type = excluded.auth_type,
  icon_class = excluded.icon_class, is_active = true, sort_order = excluded.sort_order;

update public.calendar_providers set is_active = false where id not in ('microsoft', 'google', 'icloud');

alter table public.calendar_providers enable row level security;
drop policy if exists calendar_providers_read on public.calendar_providers;
create policy calendar_providers_read on public.calendar_providers for select to authenticated using (true);
grant select on public.calendar_providers to authenticated;

create table if not exists public.calendar_accounts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.staff_users(id) on delete cascade,
  provider_id text not null references public.calendar_providers(id),
  status text not null default 'connected' check (status in ('connected', 'error')),
  external_account_email text,
  secret_enc text,
  token_expires_at timestamptz,
  caldav_calendars jsonb,
  last_synced_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.calendar_accounts add column if not exists id uuid default gen_random_uuid();
update public.calendar_accounts set id = gen_random_uuid() where id is null;
alter table public.calendar_accounts alter column id set not null;
alter table public.calendar_accounts alter column id set default gen_random_uuid();
do $$
declare pk record;
begin
  select c.conname, array_agg(a.attname::text) as cols into pk
    from pg_constraint c
    join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any (c.conkey)
   where c.conrelid = 'public.calendar_accounts'::regclass and c.contype = 'p'
   group by c.conname;
  if pk.conname is not null and pk.cols <> array['id'] then
    execute format('alter table public.calendar_accounts drop constraint %I cascade', pk.conname);
    pk.conname := null;
  end if;
  if pk.conname is null then
    alter table public.calendar_accounts add primary key (id);
  end if;
end $$;
create index if not exists calendar_accounts_user_idx on public.calendar_accounts (user_id);

alter table public.calendar_accounts enable row level security;
revoke all on public.calendar_accounts from anon, authenticated;

drop view if exists public.calendar_connections_status cascade;
create view public.calendar_connections_status as
  select a.id, a.user_id, a.provider_id, p.label as provider_label, a.status,
         a.external_account_email, a.last_synced_at, a.last_error, a.created_at
    from public.calendar_accounts a
    join public.calendar_providers p on p.id = a.provider_id
   where a.user_id = public.current_staff_id();
grant select on public.calendar_connections_status to authenticated;

drop table if exists public.calendar_events_cache cascade;
create table if not exists public.calendar_events_cache (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.staff_users(id) on delete cascade,
  title text,
  start_time timestamptz not null,
  end_time timestamptz,
  location text
);
alter table public.calendar_events_cache add column if not exists provider_id text;
alter table public.calendar_events_cache add column if not exists external_id text;
alter table public.calendar_events_cache add column if not exists all_day boolean not null default false;
alter table public.calendar_events_cache add column if not exists account_id uuid references public.calendar_accounts(id) on delete cascade;
create index if not exists calendar_events_cache_account_idx on public.calendar_events_cache (account_id);
create index if not exists calendar_events_cache_user_start_idx on public.calendar_events_cache (user_id, start_time);

alter table public.calendar_events_cache enable row level security;
do $$
declare pol record;
begin
  for pol in select policyname from pg_policies where schemaname = 'public' and tablename = 'calendar_events_cache' loop
    execute format('drop policy %I on public.calendar_events_cache', pol.policyname);
  end loop;
end $$;
create policy calendar_events_cache_own on public.calendar_events_cache
  for select to authenticated using (user_id = public.current_staff_id());
revoke insert, update, delete on public.calendar_events_cache from anon, authenticated;
grant select on public.calendar_events_cache to authenticated;
