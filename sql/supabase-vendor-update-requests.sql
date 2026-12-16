alter table public.project_vendor_reviews add column if not exists update_requested_at timestamptz;
alter table public.project_vendor_reviews add column if not exists update_requested_by_name text;

select column_name from information_schema.columns
 where table_schema = 'public' and table_name = 'project_vendor_reviews'
   and column_name in ('update_requested_at', 'update_requested_by_name');
