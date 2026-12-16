alter table public.bid_invites add column if not exists coi_requested_by_name text;
alter table public.vendor_project_assignments add column if not exists coi_requested_by_name text;
