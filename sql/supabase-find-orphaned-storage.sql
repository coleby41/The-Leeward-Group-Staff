with objs as (
  select
    bucket_id,
    split_part(name, '/', 1) as folder,
    coalesce((metadata->>'size')::bigint, 0) as bytes
  from storage.objects
  where bucket_id in ('project-documents', 'project-covers', 'incident-report-attachments')
    and split_part(name, '/', 1) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
),
orphans as (
  select o.*
  from objs o
  where
    (o.bucket_id in ('project-documents', 'project-covers')
      and not exists (select 1 from public.projects p where p.id::text = o.folder))
    or
    (o.bucket_id = 'incident-report-attachments'
      and not exists (select 1 from public.incident_reports r where r.id::text = o.folder))
)
select
  bucket_id                        as bucket,
  folder                           as folder_to_delete,
  count(*)                         as files,
  pg_size_pretty(sum(bytes))       as size
from orphans
group by bucket_id, folder
order by sum(bytes) desc;
