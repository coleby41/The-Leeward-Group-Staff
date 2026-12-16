alter table public.project_vendor_contracts
  add column if not exists proposal_requested_at      timestamptz,
  add column if not exists proposal_reminded_at       timestamptz,
  add column if not exists proposal_request_count     integer not null default 0,
  add column if not exists proposal_requested_by      uuid,
  add column if not exists proposal_requested_by_name text,
  add column if not exists proposal_requested_to      text,
  add column if not exists proposal_received_at       timestamptz;

select column_name, data_type
from information_schema.columns
where table_schema = 'public' and table_name = 'project_vendor_contracts' and column_name like 'proposal_%'
order by column_name;
