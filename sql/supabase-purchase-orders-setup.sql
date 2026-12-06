-- ============================================================================
-- supabase-purchase-orders-setup.sql  (2026-12-05)
--
-- Purchase orders + schedules of values (SOV) + vendor pay requests.
-- Plan: Project doc claude/purchase-orders-sov-plan.md
-- Design: https://claude.ai/artifact/WrYWHCGNfLfRkhHVQwBKWJ
--
--   purchase_orders      one per vendor per scope. kind 'contract' (made from an
--                        awarded bid, carries an SOV) or 'manual' (staff-made,
--                        QuickBooks-style line items, no contract).
--   po_lines             SOV lines / manual items. current amount =
--                        original_amount + sum(po_line_changes.amount).
--   po_line_changes      every VPO / back charge / edit on a line: never
--                        overwritten, so the line always shows original -> new.
--   pay_requests         a vendor bill against a PO (vendor uploads their own
--                        invoice PDF). PM, then Accounting: approve or reject.
--   pay_request_lines    what was billed per line, as % or $.
--   "Companies"."CanBillWithoutPO"  set when Leeward approves the vendor.
--
-- Vendors never touch these tables directly: the vendor-api Edge Function
-- (service role) reads/writes them for the signed-in vendor's company only.
--
-- PREREQUISITES: supabase-draws-setup.sql, supabase-bc-vpo-setup.sql,
-- supabase-bids-v2-setup.sql, supabase-permissions-system-setup.sql.
-- Safe to re-run. Run in Supabase -> SQL Editor.
-- ============================================================================


-- ----------------------------------------------------------------------------
-- 0. project_files: allow source = 'pay_request' (vendor invoice PDFs)
-- ----------------------------------------------------------------------------
do $$
declare
  allowed text;
begin
  select string_agg(quote_literal(v), ', ' order by v) into allowed
  from (
    select unnest(array['upload', 'form_submission', 'incident_report', 'back_charge', 'vpo', 'invoice', 'pay_request']) as v
    union
    select distinct source from public.project_files where source is not null
  ) s;
  alter table public.project_files drop constraint if exists project_files_source_check;
  execute format('alter table public.project_files add constraint project_files_source_check check (source in (%s))', allowed);
end $$;


-- ----------------------------------------------------------------------------
-- 1. Vendors: may this vendor bill without a PO?
-- ----------------------------------------------------------------------------
alter table public."Companies" add column if not exists "CanBillWithoutPO" boolean not null default false;
alter table public."Companies" add column if not exists "CanBillWithoutPOSetBy" text;
alter table public."Companies" add column if not exists "CanBillWithoutPOSetAt" timestamptz;


-- ----------------------------------------------------------------------------
-- 2. Tables
-- ----------------------------------------------------------------------------
create table if not exists public.po_counters (
  project_id uuid primary key references public.projects(id) on delete cascade,
  next_number integer not null default 1
);

create table if not exists public.purchase_orders (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  po_number text not null,                       -- 'WBP-PO-0012'
  kind text not null default 'contract' check (kind in ('contract', 'manual')),
  company_id bigint references public."Companies"(id) on delete set null,
  vendor_name text not null,                     -- name when the PO was made
  title text,                                    -- '03-100 Foundations' / 'Framing lumber'
  bid_invite_id uuid references public.bid_invites(id) on delete set null,
  contract_id uuid references public.project_vendor_contracts(id) on delete set null,
  -- draft_sov   staff are building the SOV / items
  -- sov_sent    waiting on the vendor to accept or comment (contract POs)
  -- active      vendor accepted (contract) or PO sent (manual): billable
  -- closed      done; void = cancelled
  status text not null default 'draft_sov' check (status in ('draft_sov', 'sov_sent', 'active', 'closed', 'void')),
  retainage_pct numeric(5, 2) not null default 0 check (retainage_pct >= 0 and retainage_pct <= 100),
  tax_pct numeric(5, 2) not null default 0 check (tax_pct >= 0 and tax_pct <= 100),   -- manual POs
  needed_by date,
  ship_to text,
  notes text,                                    -- shown to the vendor
  sov_sent_at timestamptz,
  sov_sent_by_name text,
  sov_accepted_at timestamptz,
  sov_accepted_by_name text,                     -- vendor user who accepted
  vendor_comment text,                           -- overall comment sent with line comments
  vendor_commented_at timestamptz,
  created_by uuid references public.staff_users(id),
  created_by_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (project_id, po_number)
);
create index if not exists purchase_orders_project_idx on public.purchase_orders (project_id);
create index if not exists purchase_orders_company_idx on public.purchase_orders (company_id);

create table if not exists public.po_lines (
  id uuid primary key default gen_random_uuid(),
  po_id uuid not null references public.purchase_orders(id) on delete cascade,
  sort_order integer not null default 0,
  description text not null,                     -- 'Footings — Bldg 2' / '2x6x16 studs'
  cost_code text,                                -- from the bid (bid_cost_codes.code)
  area_id uuid references public.bid_areas(id) on delete set null,
  building_label text,                           -- 'Bldg 2', 'Site'
  budget_line_id uuid references public.budget_lines(id) on delete set null,
  is_misc boolean not null default false,        -- a category's Miscellaneous line (back-charge credits)
  -- SOV groups (2026-12-06, like the Exhibit B workbook): a group is one scope
  -- for one building type, e.g. "Turnkey Drywall" / "Building Type One" /
  -- buildings "3, 7, 8, 11, 12" (qty 5). Its lines are the numbered draw
  -- steps, priced PER BUILDING; the line total = per building x qty.
  group_key text,                                -- lines with the same key are one group
  group_name text,                               -- 'Turnkey Drywall'
  building_type text,                            -- 'Building Type One'
  building_numbers text,                         -- '3, 7, 8, 11, 12' (blank = one site-wide unit)
  building_qty integer not null default 1 check (building_qty >= 1),
  group_note text,                               -- 'Draw by invoice - No retention'
  step_no integer,                               -- Draw 1, Draw 2 ...
  per_building_amount numeric(14, 2),            -- the step's price for ONE building
  retainage_pct numeric(5, 2) check (retainage_pct is null or (retainage_pct >= 0 and retainage_pct <= 100)),  -- null = the PO's %
  is_retention boolean not null default false,   -- the "Retention" draw: billable per building once its steps are 100%
  qty numeric(14, 3),                            -- manual PO items
  unit text,
  unit_cost numeric(14, 4),
  original_amount numeric(14, 2) not null default 0,
  vendor_comment text,                           -- vendor's comment on this line during SOV review
  vendor_commented_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists po_lines_po_idx on public.po_lines (po_id);
create index if not exists po_lines_budget_line_idx on public.po_lines (budget_line_id);

create table if not exists public.po_line_changes (
  id uuid primary key default gen_random_uuid(),
  po_line_id uuid not null references public.po_lines(id) on delete cascade,
  po_id uuid not null references public.purchase_orders(id) on delete cascade,
  kind text not null check (kind in ('vpo', 'bc', 'bc_credit', 'adjust')),
  vpo_id uuid references public.vpos(id) on delete set null,
  back_charge_id uuid references public.back_charges(id) on delete set null,
  ref_number text,                               -- 'VPO-HC-1-2-7' / 'BC-004'
  amount numeric(14, 2) not null,                -- + raises the line, - lowers it
  note text,
  created_by uuid references public.staff_users(id),
  created_by_name text,
  created_at timestamptz not null default now()
);
create index if not exists po_line_changes_line_idx on public.po_line_changes (po_line_id);
create index if not exists po_line_changes_po_idx on public.po_line_changes (po_id);

create table if not exists public.pay_requests (
  id uuid primary key default gen_random_uuid(),
  po_id uuid not null references public.purchase_orders(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  request_number integer not null,               -- #1, #2 per PO
  -- submitted -> pm_approved -> approved -> paid ; rejected (back to the vendor)
  status text not null default 'submitted' check (status in ('submitted', 'pm_approved', 'approved', 'rejected', 'paid', 'withdrawn')),
  invoice_number text,
  invoice_file_id uuid references public.project_files(id) on delete set null,
  gross_amount numeric(14, 2) not null default 0,     -- billed this period
  retainage_amount numeric(14, 2) not null default 0,
  deduction_amount numeric(14, 2) not null default 0, -- back charges taken off this payment
  deduction_note text,
  net_amount numeric(14, 2) not null default 0,        -- what Leeward pays
  pay_method text not null default 'check' check (pay_method in ('check')),
  submitted_by_vendor_user uuid,
  submitted_by_name text,
  submitted_at timestamptz not null default now(),
  pm_decided_by uuid references public.staff_users(id),
  pm_decided_by_name text,
  pm_decided_at timestamptz,
  acct_decided_by uuid references public.staff_users(id),
  acct_decided_by_name text,
  acct_decided_at timestamptz,
  reject_note text,
  rejected_at timestamptz,
  paid_at timestamptz,
  check_number text,
  draw_id uuid references public.draws(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (po_id, request_number)
);
create index if not exists pay_requests_project_idx on public.pay_requests (project_id, status);
create index if not exists pay_requests_po_idx on public.pay_requests (po_id);

create table if not exists public.pay_request_lines (
  id uuid primary key default gen_random_uuid(),
  pay_request_id uuid not null references public.pay_requests(id) on delete cascade,
  po_line_id uuid not null references public.po_lines(id) on delete cascade,
  building_label text not null default '',      -- which building ('Bldg 7'); '' = the whole line
  entered_as text not null check (entered_as in ('pct', 'amount', 'retention')),
  entered_value numeric(14, 4) not null,         -- % of ONE building's step, or $ for ONE building
  amount numeric(14, 2) not null,                -- for this building
  retainage_amount numeric(14, 2) not null default 0,   -- held back on this row (0 on a retention release)
  unique (pay_request_id, po_line_id, building_label)
);
create index if not exists pay_request_lines_line_idx on public.pay_request_lines (po_line_id);


-- ----------------------------------------------------------------------------
-- 3. PO numbers: <project code>-PO-0001, counting up per project
-- ----------------------------------------------------------------------------
create or replace function public.next_po_number(p_project_id uuid)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_n integer;
  v_code text;
begin
  insert into public.po_counters (project_id, next_number) values (p_project_id, 2)
  on conflict (project_id) do update set next_number = po_counters.next_number + 1
  returning next_number - 1 into v_n;
  select nullif(trim(coalesce(project_code, '')), '') into v_code from public.projects where id = p_project_id;
  return upper(coalesce(v_code, 'PRJ')) || '-PO-' || lpad(v_n::text, 4, '0');
end $$;
revoke all on function public.next_po_number(uuid) from public, anon;
grant execute on function public.next_po_number(uuid) to authenticated, service_role;


-- ----------------------------------------------------------------------------
-- 4. Permissions
--   po.view     see Purchase orders + Pay requests
--   po.manage   create / edit POs and SOVs, send to vendor, apply VPOs / BCs
--   po.approve  Accounting approval of pay requests (after the PM), mark paid
--   The project's PM / project admin: view + manage + the PM approval.
-- ----------------------------------------------------------------------------
insert into public.permissions (key, category, page_label, label, description, governed_by, sort_order) values
  ('po.view',    'Purchase Orders', 'Accounting', 'View Purchase Orders',   'See purchase orders, schedules of values and pay requests', 'workgroup', 90),
  ('po.manage',  'Purchase Orders', 'Accounting', 'Manage Purchase Orders', 'Create and edit POs and SOVs, send SOVs to vendors, apply VPOs and back charges', 'workgroup', 91),
  ('po.approve', 'Purchase Orders', 'Accounting', 'Approve Pay Requests',   'Accounting approval of vendor pay requests (after the PM) and marking them paid', 'workgroup', 92),
  ('vendors.no_po', 'Purchase Orders', 'Vendors', 'Change "Can bill without a PO"', 'Turn a vendor''s "Can bill without a PO" setting on or off after approval', 'workgroup', 93)
on conflict (key) do update set
  category = excluded.category, page_label = excluded.page_label, label = excluded.label,
  description = excluded.description, governed_by = excluded.governed_by, sort_order = excluded.sort_order;

insert into public.workgroup_permissions (workgroup_id, permission_key)
select w.id, p.key
from public.workgroups w
cross join (values ('po.view'), ('po.manage'), ('po.approve'), ('vendors.no_po')) as p(key)
where w.name in ('Accounting', 'Super Admin')
on conflict (workgroup_id, permission_key) do nothing;

create or replace function public.po_access(p_project_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with pm as (
    select exists (
      select 1 from public.project_members m
       where m.project_id = p_project_id
         and m.user_id = auth.uid()
         and m.role in ('project_manager', 'project_admin')
    ) as is_pm
  )
  select jsonb_build_object(
    'view',         public.has_permission('po.view')   or pm.is_pm,
    'manage',       public.has_permission('po.manage') or pm.is_pm,
    'pm_approve',   pm.is_pm or public.is_super_admin(),
    'acct_approve', public.has_permission('po.approve')
  )
  from pm;
$$;
revoke all on function public.po_access(uuid) from public, anon;
grant execute on function public.po_access(uuid) to authenticated;

create or replace function public.po_can(p_project_id uuid, p_what text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((public.po_access(p_project_id) ->> p_what)::boolean, false);
$$;
revoke all on function public.po_can(uuid, text) from public, anon;
grant execute on function public.po_can(uuid, text) to authenticated;


-- ----------------------------------------------------------------------------
-- 5. Row level security. Pay request decisions go through
--    pay_request_decide() below, not direct updates.
-- ----------------------------------------------------------------------------
alter table public.po_counters       enable row level security;
alter table public.purchase_orders   enable row level security;
alter table public.po_lines          enable row level security;
alter table public.po_line_changes   enable row level security;
alter table public.pay_requests      enable row level security;
alter table public.pay_request_lines enable row level security;

drop policy if exists purchase_orders_select on public.purchase_orders;
create policy purchase_orders_select on public.purchase_orders for select to authenticated
  using (public.po_can(project_id, 'view') or public.po_can(project_id, 'acct_approve'));
drop policy if exists purchase_orders_write on public.purchase_orders;
create policy purchase_orders_write on public.purchase_orders for all to authenticated
  using (public.po_can(project_id, 'manage'))
  with check (public.po_can(project_id, 'manage'));

drop policy if exists po_lines_select on public.po_lines;
create policy po_lines_select on public.po_lines for select to authenticated
  using (exists (select 1 from public.purchase_orders p where p.id = po_id
                  and (public.po_can(p.project_id, 'view') or public.po_can(p.project_id, 'acct_approve'))));
drop policy if exists po_lines_write on public.po_lines;
create policy po_lines_write on public.po_lines for all to authenticated
  using (exists (select 1 from public.purchase_orders p where p.id = po_id and public.po_can(p.project_id, 'manage')))
  with check (exists (select 1 from public.purchase_orders p where p.id = po_id and public.po_can(p.project_id, 'manage')));

drop policy if exists po_line_changes_select on public.po_line_changes;
create policy po_line_changes_select on public.po_line_changes for select to authenticated
  using (exists (select 1 from public.purchase_orders p where p.id = po_id
                  and (public.po_can(p.project_id, 'view') or public.po_can(p.project_id, 'acct_approve'))));
-- Changes are history: insert only (no update / delete), and only by managers.
drop policy if exists po_line_changes_insert on public.po_line_changes;
create policy po_line_changes_insert on public.po_line_changes for insert to authenticated
  with check (exists (select 1 from public.purchase_orders p where p.id = po_id and public.po_can(p.project_id, 'manage')));

drop policy if exists pay_requests_select on public.pay_requests;
create policy pay_requests_select on public.pay_requests for select to authenticated
  using (public.po_can(project_id, 'view') or public.po_can(project_id, 'acct_approve'));
drop policy if exists pay_request_lines_select on public.pay_request_lines;
create policy pay_request_lines_select on public.pay_request_lines for select to authenticated
  using (exists (select 1 from public.pay_requests r where r.id = pay_request_id
                  and (public.po_can(r.project_id, 'view') or public.po_can(r.project_id, 'acct_approve'))));

revoke all on public.po_counters, public.purchase_orders, public.po_lines, public.po_line_changes,
              public.pay_requests, public.pay_request_lines from anon;
grant select, insert, update, delete on public.purchase_orders, public.po_lines to authenticated;
grant select, insert on public.po_line_changes to authenticated;
grant select on public.pay_requests, public.pay_request_lines to authenticated;


-- ----------------------------------------------------------------------------
-- 6. Pay request decisions: PM first, then Accounting. Approve or reject
--    only -- amounts can't be edited. A rejection needs a note (sent to
--    the vendor).
-- ----------------------------------------------------------------------------
create or replace function public.pay_request_decide(p_id uuid, p_decision text, p_note text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  r public.pay_requests;
  me public.staff_users;
  v_name text;
begin
  select * into r from public.pay_requests where id = p_id for update;
  if not found then raise exception 'not_found'; end if;
  select * into me from public.staff_users where auth_user_id = auth.uid() and active is not false;
  if not found then raise exception 'not_allowed'; end if;
  v_name := coalesce(nullif(trim(me.full_name), ''), me.username, 'Staff');

  if p_decision = 'reject' and coalesce(trim(p_note), '') = '' then raise exception 'note_required'; end if;

  if r.status = 'submitted' then
    if not public.po_can(r.project_id, 'pm_approve') then raise exception 'not_allowed'; end if;
    if p_decision = 'approve' then
      update public.pay_requests set status = 'pm_approved', pm_decided_by = me.id, pm_decided_by_name = v_name, pm_decided_at = now(), updated_at = now() where id = p_id;
    elsif p_decision = 'reject' then
      update public.pay_requests set status = 'rejected', pm_decided_by = me.id, pm_decided_by_name = v_name, pm_decided_at = now(),
             reject_note = trim(p_note), rejected_at = now(), updated_at = now() where id = p_id;
    else raise exception 'bad_decision'; end if;
  elsif r.status = 'pm_approved' then
    if not public.po_can(r.project_id, 'acct_approve') then raise exception 'not_allowed'; end if;
    if p_decision = 'approve' then
      update public.pay_requests set status = 'approved', acct_decided_by = me.id, acct_decided_by_name = v_name, acct_decided_at = now(), updated_at = now() where id = p_id;
    elsif p_decision = 'reject' then
      update public.pay_requests set status = 'rejected', acct_decided_by = me.id, acct_decided_by_name = v_name, acct_decided_at = now(),
             reject_note = trim(p_note), rejected_at = now(), updated_at = now() where id = p_id;
    else raise exception 'bad_decision'; end if;
  elsif r.status = 'approved' and p_decision = 'paid' then
    if not public.po_can(r.project_id, 'acct_approve') then raise exception 'not_allowed'; end if;
    update public.pay_requests set status = 'paid', paid_at = now(), check_number = nullif(trim(coalesce(p_note, '')), ''), updated_at = now() where id = p_id;
  else
    raise exception 'wrong_status';
  end if;

  select * into r from public.pay_requests where id = p_id;
  return to_jsonb(r);
end $$;
revoke all on function public.pay_request_decide(uuid, text, text) from public, anon;
grant execute on function public.pay_request_decide(uuid, text, text) to authenticated;


-- ----------------------------------------------------------------------------
-- 7. Back charges: move money from one vendor's line to whoever did the fix,
--    in one step. The overall budget doesn't change.
--      p_from_line   the charged vendor's SOV line (goes down)
--      p_to_line     the fixer's PO line (goes up). Null = the category's
--                    Miscellaneous line (made if it doesn't exist) for a fixer
--                    with no PO (a no-PO vendor or Leeward's own crew).
-- ----------------------------------------------------------------------------
create or replace function public.po_apply_back_charge(
  p_back_charge_id uuid, p_from_line uuid, p_to_line uuid, p_amount numeric, p_note text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  bc public.back_charges;
  from_line public.po_lines;
  from_po public.purchase_orders;
  to_line public.po_lines;
  misc_po public.purchase_orders;
  me public.staff_users;
  v_name text;
  v_amt numeric(14, 2) := round(abs(p_amount), 2);
begin
  if v_amt <= 0 then raise exception 'bad_amount'; end if;
  select * into bc from public.back_charges where id = p_back_charge_id;
  if not found then raise exception 'not_found'; end if;
  select * into from_line from public.po_lines where id = p_from_line;
  select * into from_po from public.purchase_orders where id = from_line.po_id;
  if from_po.project_id is distinct from bc.project_id then raise exception 'wrong_project'; end if;
  if not public.po_can(from_po.project_id, 'manage') then raise exception 'not_allowed'; end if;
  select * into me from public.staff_users where auth_user_id = auth.uid();
  v_name := coalesce(nullif(trim(me.full_name), ''), me.username, 'Staff');

  if p_to_line is not null then
    select * into to_line from public.po_lines where id = p_to_line;
    if not exists (select 1 from public.purchase_orders p where p.id = to_line.po_id and p.project_id = from_po.project_id) then
      raise exception 'wrong_project';
    end if;
  else
    -- The project's "Miscellaneous" holder PO (manual, no vendor) and a Misc
    -- line for this category (same budget line / cost code as the charged line).
    select * into misc_po from public.purchase_orders
     where project_id = from_po.project_id and kind = 'manual' and company_id is null and title = 'Miscellaneous'
     limit 1;
    if not found then
      insert into public.purchase_orders (project_id, po_number, kind, vendor_name, title, status, created_by, created_by_name)
      values (from_po.project_id, public.next_po_number(from_po.project_id), 'manual', 'Miscellaneous', 'Miscellaneous', 'active', me.id, v_name)
      returning * into misc_po;
    end if;
    select * into to_line from public.po_lines
     where po_id = misc_po.id and is_misc
       and budget_line_id is not distinct from from_line.budget_line_id
       and cost_code is not distinct from from_line.cost_code
     limit 1;
    if not found then
      insert into public.po_lines (po_id, description, cost_code, budget_line_id, is_misc, original_amount, sort_order)
      values (misc_po.id, 'Miscellaneous' || coalesce(' — ' || from_line.cost_code, ''), from_line.cost_code, from_line.budget_line_id, true, 0,
              (select coalesce(max(sort_order), 0) + 1 from public.po_lines where po_id = misc_po.id))
      returning * into to_line;
    end if;
  end if;

  insert into public.po_line_changes (po_line_id, po_id, kind, back_charge_id, ref_number, amount, note, created_by, created_by_name)
  values (from_line.id, from_line.po_id, 'bc', bc.id, bc.bc_number, -v_amt, p_note, me.id, v_name);
  insert into public.po_line_changes (po_line_id, po_id, kind, back_charge_id, ref_number, amount, note, created_by, created_by_name)
  values (to_line.id, to_line.po_id, 'bc_credit', bc.id, bc.bc_number, v_amt,
          'From ' || from_po.vendor_name || coalesce(': ' || p_note, ''), me.id, v_name);

  return jsonb_build_object('from_line', from_line.id, 'to_line', to_line.id, 'amount', v_amt);
end $$;
revoke all on function public.po_apply_back_charge(uuid, uuid, uuid, numeric, text) from public, anon;
grant execute on function public.po_apply_back_charge(uuid, uuid, uuid, numeric, text) to authenticated;


-- ----------------------------------------------------------------------------
-- 8. updated_at stamps
-- ----------------------------------------------------------------------------
create or replace function public.po_touch_updated_at()
returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end $$;

drop trigger if exists purchase_orders_touch on public.purchase_orders;
create trigger purchase_orders_touch before update on public.purchase_orders
  for each row execute function public.po_touch_updated_at();
drop trigger if exists po_lines_touch on public.po_lines;
create trigger po_lines_touch before update on public.po_lines
  for each row execute function public.po_touch_updated_at();


-- ----------------------------------------------------------------------------
-- 9. "Can bill without a PO" -- set at vendor approval (vendor-admin), changed
--    later only by people with vendors.no_po (Accounting / Super Admin).
-- ----------------------------------------------------------------------------
create or replace function public.set_vendor_no_po(p_company_id bigint, p_on boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare v_name text;
begin
  if not public.has_permission('vendors.no_po') then raise exception 'not_allowed'; end if;
  select coalesce(nullif(trim(full_name), ''), username, 'Staff') into v_name from public.staff_users where auth_user_id = auth.uid();
  update public."Companies" set "CanBillWithoutPO" = coalesce(p_on, false), "CanBillWithoutPOSetBy" = v_name, "CanBillWithoutPOSetAt" = now()
   where id = p_company_id;
end $$;
revoke all on function public.set_vendor_no_po(bigint, boolean) from public, anon;
grant execute on function public.set_vendor_no_po(bigint, boolean) to authenticated;


-- ----------------------------------------------------------------------------
-- 10. Invoices with no PO (Accounting › Invoices): PM, then Accounting, like
--     pay requests. Existing invoices count as approved; new ones start
--     'submitted'. A budget line is required before Accounting approves.
-- ----------------------------------------------------------------------------
alter table public.project_invoices add column if not exists approval_status text not null default 'approved';
alter table public.project_invoices drop constraint if exists project_invoices_approval_status_check;
alter table public.project_invoices add constraint project_invoices_approval_status_check
  check (approval_status in ('submitted', 'pm_approved', 'approved', 'rejected'));
alter table public.project_invoices add column if not exists pm_decided_by_name text;
alter table public.project_invoices add column if not exists pm_decided_at timestamptz;
alter table public.project_invoices add column if not exists acct_decided_by_name text;
alter table public.project_invoices add column if not exists acct_decided_at timestamptz;
alter table public.project_invoices add column if not exists reject_note text;
alter table public.project_invoices add column if not exists source text not null default 'staff';   -- 'staff' | 'vendor_portal'
alter table public.project_invoices add column if not exists submitted_by_vendor_user uuid;
alter table public.project_invoices add column if not exists submitted_by_name text;

create or replace function public.invoice_decide(p_id uuid, p_decision text, p_note text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  r public.project_invoices;
  v_name text;
begin
  select * into r from public.project_invoices where id = p_id for update;
  if not found then raise exception 'not_found'; end if;
  select coalesce(nullif(trim(full_name), ''), username, 'Staff') into v_name from public.staff_users where auth_user_id = auth.uid() and active is not false;
  if v_name is null then raise exception 'not_allowed'; end if;
  if p_decision = 'reject' and coalesce(trim(p_note), '') = '' then raise exception 'note_required'; end if;

  if r.approval_status = 'submitted' then
    if not public.po_can(r.project_id, 'pm_approve') then raise exception 'not_allowed'; end if;
    if p_decision = 'approve' then
      update public.project_invoices set approval_status = 'pm_approved', pm_decided_by_name = v_name, pm_decided_at = now(), updated_at = now() where id = p_id;
    elsif p_decision = 'reject' then
      update public.project_invoices set approval_status = 'rejected', pm_decided_by_name = v_name, pm_decided_at = now(), reject_note = trim(p_note), updated_at = now() where id = p_id;
    else raise exception 'bad_decision'; end if;
  elsif r.approval_status = 'pm_approved' then
    if not public.po_can(r.project_id, 'acct_approve') then raise exception 'not_allowed'; end if;
    if p_decision = 'approve' then
      if r.budget_line_id is null and exists (select 1 from public.budget_lines b where b.project_id = r.project_id) then raise exception 'budget_line_required'; end if;
      update public.project_invoices set approval_status = 'approved', acct_decided_by_name = v_name, acct_decided_at = now(), updated_at = now() where id = p_id;
    elsif p_decision = 'reject' then
      update public.project_invoices set approval_status = 'rejected', acct_decided_by_name = v_name, acct_decided_at = now(), reject_note = trim(p_note), updated_at = now() where id = p_id;
    else raise exception 'bad_decision'; end if;
  else
    raise exception 'wrong_status';
  end if;
  select * into r from public.project_invoices where id = p_id;
  return to_jsonb(r);
end $$;
revoke all on function public.invoice_decide(uuid, text, text) from public, anon;
grant execute on function public.invoice_decide(uuid, text, text) to authenticated;


-- ----------------------------------------------------------------------------
-- 11. Draws: approved / paid pay requests fill "this period" by budget line
--     (js/draws-core.js). When a draw is submitted, they're stamped with it.
-- ----------------------------------------------------------------------------
create or replace function public.pay_requests_stamp_draw(p_draw_id uuid, p_ids uuid[])
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  d public.draws;
  n integer;
begin
  select * into d from public.draws where id = p_draw_id;
  if not found then raise exception 'not_found'; end if;
  if not (public.draws_can(d.project_id, 'edit') or public.draws_can(d.project_id, 'submit')) then raise exception 'not_allowed'; end if;
  update public.pay_requests set draw_id = p_draw_id, updated_at = now()
   where id = any(p_ids) and project_id = d.project_id and draw_id is null and status in ('approved', 'paid');
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.pay_requests_stamp_draw(uuid, uuid[]) from public, anon;
grant execute on function public.pay_requests_stamp_draw(uuid, uuid[]) to authenticated;

-- People who prepare draws can read approved pay requests (to fill the draw).
drop policy if exists pay_requests_select_draws on public.pay_requests;
create policy pay_requests_select_draws on public.pay_requests for select to authenticated
  using (status in ('approved', 'paid') and public.draws_can(project_id, 'view'));
drop policy if exists pay_request_lines_select_draws on public.pay_request_lines;
create policy pay_request_lines_select_draws on public.pay_request_lines for select to authenticated
  using (exists (select 1 from public.pay_requests r where r.id = pay_request_id and r.status in ('approved', 'paid') and public.draws_can(r.project_id, 'view')));
drop policy if exists po_lines_select_draws on public.po_lines;
create policy po_lines_select_draws on public.po_lines for select to authenticated
  using (exists (select 1 from public.purchase_orders p where p.id = po_id and public.draws_can(p.project_id, 'view')));
drop policy if exists purchase_orders_select_draws on public.purchase_orders;
create policy purchase_orders_select_draws on public.purchase_orders for select to authenticated
  using (public.draws_can(project_id, 'view'));


-- ============================================================================
-- Sanity checks (run after):
--   select key from public.permissions where key like 'po.%' or key = 'vendors.no_po';   -- 4 rows
--   select column_name from information_schema.columns
--    where table_name = 'project_invoices' and column_name = 'approval_status';   -- 1 row
--   select public.po_access('<a project id>');                -- {"view": true, ...}
--   select public.next_po_number('<a test project id>');      -- e.g. WBP-PO-0001 (uses a number)
--   select column_name from information_schema.columns
--    where table_name = 'Companies' and column_name = 'CanBillWithoutPO';     -- 1 row
-- ============================================================================
