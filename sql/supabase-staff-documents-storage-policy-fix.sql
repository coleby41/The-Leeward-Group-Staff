drop policy if exists "staff_documents_anon_all" on storage.objects;

create policy "staff_documents_anon_all"
on storage.objects
for all
to anon
using (bucket_id = 'staff-documents')
with check (bucket_id = 'staff-documents');
