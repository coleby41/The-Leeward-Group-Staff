alter table public.form_templates
  add column if not exists pdf_path text,
  add column if not exists page_count integer;

comment on column public.form_templates.pdf_path is
  'Path in the form-template-sources bucket to the uploaded source PDF. Null for legacy (non-PDF) forms.';
comment on column public.form_templates.page_count is
  'Number of pages in the uploaded source PDF. Null for legacy forms.';

insert into storage.buckets (id, name, public)
values ('form-template-sources', 'form-template-sources', false)
on conflict (id) do nothing;

drop policy if exists "form_template_sources_bucket_anon_all" on storage.objects;
drop policy if exists "form_template_sources_bucket_authenticated" on storage.objects;
create policy "form_template_sources_bucket_authenticated"
on storage.objects
for all
to authenticated
using (bucket_id = 'form-template-sources')
with check (bucket_id = 'form-template-sources');
