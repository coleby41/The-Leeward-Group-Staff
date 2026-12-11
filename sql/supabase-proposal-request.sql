-- Request proposal (Contract Builder › Exhibit E) — Coleby, 2026-12-11
-- Staff ask the vendor for their proposal from the Generate contract popup.
-- The vendor's point of contact is emailed a sign-in link; the vendor uploads
-- the PDF on their project page in the Vendor Portal and it becomes Exhibit E.
-- Manual reminders only ("Remind again"). Safe to re-run.

alter table public.project_vendor_contracts
  add column if not exists proposal_requested_at      timestamptz,   -- first request
  add column if not exists proposal_reminded_at       timestamptz,   -- latest request / reminder
  add column if not exists proposal_request_count     integer not null default 0,
  add column if not exists proposal_requested_by      uuid,          -- staff_users.id (bell when it comes in)
  add column if not exists proposal_requested_by_name text,
  add column if not exists proposal_requested_to      text,          -- email it went to
  add column if not exists proposal_received_at       timestamptz;   -- vendor uploaded it

-- Sanity check
select column_name, data_type
from information_schema.columns
where table_schema = 'public' and table_name = 'project_vendor_contracts' and column_name like 'proposal_%'
order by column_name;
