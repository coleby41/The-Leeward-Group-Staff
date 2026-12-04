-- Account Settings (Coleby, 2026-12-04) — pages/account-settings.html
--
--   1. Profile: profile picture, job title and mobile phone on staff_users,
--      changed only through update_my_profile() / set_my_avatar() (staff can't
--      update staff_users directly — that stays IT / Super Admin).
--   2. avatars bucket: public read (photos show in headers everywhere),
--      each person can only write inside their own folder (<staff id>/...).
--   3. account_settings: which kinds of notifications push to your phone,
--      quiet hours, start page, new sign-in alerts. push-send reads it.
--   4. Signed-in devices: read from Supabase Auth's own sessions. You can
--      see and sign out only your own. auth-guard.js asks my_session_ok()
--      on page load so a signed-out device goes to the login page.
--
-- Safe to run more than once.

-- 1. Profile ---------------------------------------------------------------------------

alter table public.staff_users add column if not exists job_title text;
alter table public.staff_users add column if not exists phone text;
alter table public.staff_users add column if not exists avatar_path text;
alter table public.staff_users add column if not exists avatar_updated_at timestamptz;

grant select (job_title, phone, avatar_path, avatar_updated_at) on public.staff_users to authenticated;

create or replace function public.update_my_profile(p_full_name text, p_job_title text, p_phone text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare v_name text := nullif(btrim(coalesce(p_full_name, '')), '');
begin
  if auth.uid() is null then raise exception 'Please sign in again.'; end if;
  if v_name is null then raise exception 'Your name can''t be blank.'; end if;
  if length(v_name) > 120 then raise exception 'That name is too long.'; end if;
  update public.staff_users
     set full_name = v_name,
         job_title = nullif(left(btrim(coalesce(p_job_title, '')), 120), ''),
         phone     = nullif(left(btrim(coalesce(p_phone, '')), 40), '')
   where auth_user_id = auth.uid();
end;
$$;
revoke all on function public.update_my_profile(text, text, text) from public, anon;
grant execute on function public.update_my_profile(text, text, text) to authenticated;

-- p_path null = remove the photo. The path must be inside your own folder.
create or replace function public.set_my_avatar(p_path text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare v_me uuid := public.current_staff_id();
begin
  if v_me is null then raise exception 'Please sign in again.'; end if;
  if p_path is not null and split_part(p_path, '/', 1) <> v_me::text then
    raise exception 'That photo isn''t yours.';
  end if;
  update public.staff_users set avatar_path = p_path, avatar_updated_at = now() where id = v_me;
end;
$$;
revoke all on function public.set_my_avatar(text) from public, anon;
grant execute on function public.set_my_avatar(text) to authenticated;


-- 2. avatars bucket ---------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
select 'avatars', 'avatars', true, 2097152, array['image/jpeg', 'image/png', 'image/webp']
where not exists (select 1 from storage.buckets where id = 'avatars');

drop policy if exists avatars_insert_own on storage.objects;
create policy avatars_insert_own on storage.objects
  for insert to authenticated
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = public.current_staff_id()::text);
drop policy if exists avatars_update_own on storage.objects;
create policy avatars_update_own on storage.objects
  for update to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = public.current_staff_id()::text);
drop policy if exists avatars_delete_own on storage.objects;
create policy avatars_delete_own on storage.objects
  for delete to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = public.current_staff_id()::text);


-- 3. account_settings ------------------------------------------------------------------

create table if not exists public.account_settings (
  staff_id uuid primary key default public.current_staff_id() references public.staff_users(id) on delete cascade,
  push_off text[] not null default '{}',          -- kinds NOT pushed to the phone (the bell still gets them)
  quiet_on boolean not null default false,
  quiet_start time not null default '21:00',
  quiet_end time not null default '07:00',
  start_page text not null default 'dashboard',   -- dashboard | projects | calendar | my-tasks
  new_signin_alert boolean not null default true,
  updated_at timestamptz not null default now()
);
alter table public.account_settings enable row level security;
revoke all on public.account_settings from anon, authenticated;
grant select, insert, update on public.account_settings to authenticated;
grant all on public.account_settings to service_role;
drop policy if exists account_settings_own on public.account_settings;
create policy account_settings_own on public.account_settings
  for all to authenticated
  using (staff_id = public.current_staff_id())
  with check (staff_id = public.current_staff_id());


-- 4. Signed-in devices -----------------------------------------------------------------

-- This browser's session id comes from its sign-in token.
create or replace function public.my_session_id()
returns uuid
language sql
stable
as $$ select nullif(auth.jwt() ->> 'session_id', '')::uuid $$;

create or replace function public.my_sessions()
returns table (id uuid, user_agent text, ip text, signed_in_at timestamptz, last_active_at timestamptz, is_current boolean)
language sql
stable
security definer
set search_path = public, auth
as $$
  select s.id, s.user_agent, host(s.ip), s.created_at,
         greatest(s.created_at, s.updated_at, s.refreshed_at::timestamptz),
         s.id = public.my_session_id()
    from auth.sessions s
   where s.user_id = auth.uid()
     and (s.not_after is null or s.not_after > now())
   order by (s.id = public.my_session_id()) desc, greatest(s.created_at, s.updated_at, s.refreshed_at::timestamptz) desc;
$$;
revoke all on function public.my_sessions() from public, anon;
grant execute on function public.my_sessions() to authenticated;

-- Sign out one of your other devices (not this one: use Sign out for that).
create or replace function public.sign_out_my_session(p_session_id uuid)
returns void
language sql
security definer
set search_path = public, auth
as $$
  delete from auth.sessions
   where id = p_session_id and user_id = auth.uid() and id <> public.my_session_id();
$$;
revoke all on function public.sign_out_my_session(uuid) from public, anon;
grant execute on function public.sign_out_my_session(uuid) to authenticated;

create or replace function public.sign_out_my_other_sessions()
returns integer
language plpgsql
security definer
set search_path = public, auth
as $$
declare n integer;
begin
  delete from auth.sessions where user_id = auth.uid() and id <> public.my_session_id();
  get diagnostics n = row_count;
  return n;
end;
$$;
revoke all on function public.sign_out_my_other_sessions() from public, anon;
grant execute on function public.sign_out_my_other_sessions() to authenticated;

-- false = this device was signed out from another device.
create or replace function public.my_session_ok()
returns boolean
language sql
stable
security definer
set search_path = public, auth
as $$
  select public.my_session_id() is null
      or exists (select 1 from auth.sessions where id = public.my_session_id() and user_id = auth.uid());
$$;
revoke all on function public.my_session_ok() from public, anon;
grant execute on function public.my_session_ok() to authenticated;
