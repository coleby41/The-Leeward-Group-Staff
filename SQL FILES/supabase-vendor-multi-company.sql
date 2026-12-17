-- =====================================================================
-- Vendor Portal: one login, many companies (2026-12-17)
-- Design canvas: "Vendor Portal — multiple companies".
--
-- A vendor_users row is now ONE PERSON'S MEMBERSHIP IN ONE COMPANY.
-- The same email can have a row for each company it belongs to
-- (account holder in some, member in others). The person signs in with
-- their email; their session points at one membership at a time, and
-- "My Dashboard" reads every membership with that email.
--
-- Safe to re-run.
-- =====================================================================

-- 1) Same email may now be on several companies, but only once per company.
drop index if exists public.vendor_users_email_key;
create unique index if not exists vendor_users_email_company_key
  on public.vendor_users (lower(email), company_id);
create index if not exists vendor_users_email_idx on public.vendor_users (lower(email));

-- 2) Who added this person to the company, and whether they've seen the
--    "<name> added you to <company>" notice on My Dashboard yet.
alter table public.vendor_users add column if not exists added_by_name text;
alter table public.vendor_users add column if not exists welcomed_at timestamptz;
-- Everyone who already has a login has nothing new to be told about.
update public.vendor_users set welcomed_at = coalesce(welcomed_at, now()) where welcomed_at is null and last_sign_in_at is not null;

-- 3) My Dashboard layout, one per person (by email), the same on every device.
create table if not exists public.vendor_dashboard_layouts (
  email text primary key,
  widgets jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now()
);
alter table public.vendor_dashboard_layouts enable row level security;
-- Only the vendor Edge Functions (service role) touch it; no anon/staff access.
revoke all on public.vendor_dashboard_layouts from anon, authenticated;

-- Sanity checks (run after):
-- Should be 0 rows: the same email twice on one company.
-- select lower(email), company_id, count(*) from public.vendor_users group by 1, 2 having count(*) > 1;
-- People who are on more than one company:
-- select lower(email), count(*) from public.vendor_users where status in ('active','pending') group by 1 having count(*) > 1;
