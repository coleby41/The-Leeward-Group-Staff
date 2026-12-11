-- Vendor "Request an update" (Coleby, 2026-12-10)
--
-- A vendor waiting on Leeward for their paperwork can tap "Request an update"
-- on a locked project in the Vendor Portal (vendor-api "request_update").
-- It rings the bell for the staff who set them up on the project and shows
-- on the project's Accounts page, where staff can now "Release to vendor"
-- (bid-invites "paperwork_release").
--
-- Safe to run more than once.

alter table public.project_vendor_reviews add column if not exists update_requested_at timestamptz;
alter table public.project_vendor_reviews add column if not exists update_requested_by_name text;

-- Sanity check: should return 2 rows.
select column_name from information_schema.columns
 where table_schema = 'public' and table_name = 'project_vendor_reviews'
   and column_name in ('update_requested_at', 'update_requested_by_name');
