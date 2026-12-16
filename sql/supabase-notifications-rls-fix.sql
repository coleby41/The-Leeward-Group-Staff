alter table public.notifications enable row level security;

do $$
declare p record;
begin
  for p in
    select policyname from pg_policies
    where schemaname = 'public' and tablename = 'notifications'
  loop
    execute format('drop policy if exists %I on public.notifications', p.policyname);
  end loop;
end $$;

create policy "notifications_select_own"
  on public.notifications for select
  to authenticated
  using (user_id is null or user_id = public.current_staff_id());

create policy "notifications_insert_authenticated"
  on public.notifications for insert
  to authenticated
  with check (true);

create policy "notifications_all_it_admin"
  on public.notifications for all
  to authenticated
  using (public.is_workgroup('IT') or public.is_super_admin())
  with check (public.is_workgroup('IT') or public.is_super_admin());

revoke all on public.notifications from anon;
grant select, insert, update, delete on public.notifications to authenticated;

select policyname, roles, cmd from pg_policies
where schemaname = 'public' and tablename = 'notifications';
