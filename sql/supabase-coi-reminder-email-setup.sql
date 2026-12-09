-- ============================================================================
-- Staff COI reminder email redesign (2026-12-08)
-- supabase/functions/send-coi-reminders now says who last asked each vendor
-- for a new COI: a staff member's name, or "Leeward Systems" when the award
-- email asked for it automatically. Older requests just show the date.
-- Safe to re-run.
-- ============================================================================
alter table public.bid_invites add column if not exists coi_requested_by_name text;
alter table public.vendor_project_assignments add column if not exists coi_requested_by_name text;

-- Sanity check
-- select column_name, table_name from information_schema.columns where column_name = 'coi_requested_by_name';
