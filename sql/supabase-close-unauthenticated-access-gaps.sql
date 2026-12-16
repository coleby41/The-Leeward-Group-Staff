drop policy if exists "Allow all access to generated_reports" on public.generated_reports;
drop policy if exists "generated_reports_authenticated" on public.generated_reports;

create policy "generated_reports_authenticated"
  on public.generated_reports for select
  to authenticated
  using (true);

create policy "generated_reports_insert_authenticated"
  on public.generated_reports for insert
  to authenticated
  with check (true);

revoke all on public.generated_reports from anon;
revoke all on public.generated_reports from public;
grant select, insert on public.generated_reports to authenticated;


drop policy if exists "notification_reads_select_anon" on public.notification_reads;
drop policy if exists "notification_reads_insert_anon" on public.notification_reads;
drop policy if exists "notification_reads_select_own" on public.notification_reads;
drop policy if exists "notification_reads_insert_own" on public.notification_reads;

create policy "notification_reads_select_own"
  on public.notification_reads for select
  to authenticated
  using (
    staff_user_id in (
      select id from public.staff_users where auth_user_id = auth.uid()
    )
  );

create policy "notification_reads_insert_own"
  on public.notification_reads for insert
  to authenticated
  with check (
    staff_user_id in (
      select id from public.staff_users where auth_user_id = auth.uid()
    )
  );

revoke all on public.notification_reads from anon;
grant select, insert on public.notification_reads to authenticated;


drop policy if exists "form_template_sources_bucket_anon_all" on storage.objects;
drop policy if exists "form_template_sources_bucket_authenticated" on storage.objects;

create policy "form_template_sources_bucket_authenticated"
  on storage.objects for all
  to authenticated
  using (bucket_id = 'form-template-sources')
  with check (bucket_id = 'form-template-sources');


drop policy if exists "form_submissions_delete_anon" on public.form_submissions;
drop policy if exists "form_submissions_update_anon" on public.form_submissions;
