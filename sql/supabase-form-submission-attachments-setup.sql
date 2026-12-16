alter table public.form_templates
  add column if not exists allow_attachments boolean not null default false;

comment on column public.form_templates.allow_attachments is
  'Optional. When true, the fill-out form shows an "Attach files" section letting the submitter add PDFs (reordered by drag) that get merged onto the end of this submission''s own generated PDF.';

alter table public.form_submissions
  add column if not exists attachments jsonb not null default '[]'::jsonb;

comment on column public.form_submissions.attachments is
  'Ordered array of the original attachment PDFs kept in storage for this submission (see form_templates.allow_attachments). Empty for every submission made before this feature existed, and for any form that never turned it on.';

drop policy if exists "form_submissions_update_authenticated" on public.form_submissions;
create policy "form_submissions_update_authenticated"
  on public.form_submissions for update
  to authenticated
  using (true)
  with check (true);

drop policy if exists "form_submissions_delete_authenticated" on public.form_submissions;
create policy "form_submissions_delete_authenticated"
  on public.form_submissions for delete
  to authenticated
  using (true);

grant update, delete on public.form_submissions to authenticated;
