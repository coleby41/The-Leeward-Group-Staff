alter table public.staff_users enable row level security;

drop policy if exists "staff_users_insert_anon" on public.staff_users;
create policy "staff_users_insert_anon"
  on public.staff_users
  for insert
  to anon
  with check (true);

drop policy if exists "staff_users_update_anon" on public.staff_users;
create policy "staff_users_update_anon"
  on public.staff_users
  for update
  to anon
  using (true)
  with check (true);

create or replace function public.verify_staff_login(
  p_username text,
  p_entered_hash text,
  p_raw_password text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.staff_users;
  v_stored_hash text;
  v_matches boolean;
begin
  select * into v_row from public.staff_users where username = p_username limit 1;
  if not found then
    return null;
  end if;

  v_stored_hash := lower(trim(coalesce(v_row.password_hash, '')));
  v_matches := (
    v_stored_hash = lower(trim(coalesce(p_entered_hash, '')))
    or v_stored_hash = lower(coalesce(p_raw_password, ''))
    or v_stored_hash = coalesce(p_raw_password, '')
  );

  if not v_matches then
    return null;
  end if;

  return to_jsonb(v_row) - 'password_hash';
end;
$$;

revoke all on function public.verify_staff_login(text, text, text) from public;
grant execute on function public.verify_staff_login(text, text, text) to anon;


create or replace view public.staff_users_directory as
select
  id,
  username,
  full_name,
  workgroup,
  role,
  manager_id,
  employee_code,
  account_notes,
  active,
  created_at
from public.staff_users;

grant select on public.staff_users_directory to anon;


drop policy if exists "staff_users_select_anon" on public.staff_users;
create policy "staff_users_select_anon"
  on public.staff_users
  for select
  to anon
  using (true);

revoke select on public.staff_users from anon;
grant select (
  id, username, full_name, workgroup, role, manager_id,
  employee_code, account_notes, active, created_at
) on public.staff_users to anon;
