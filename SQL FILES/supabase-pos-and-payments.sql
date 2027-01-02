-- POs (one per building per cost code), draws, pay requests, VPOs and draw templates.
-- Run after supabase-bid-sheet.sql. Safe to run again.

-- 1. Switches
do $$
begin
  -- The first time only, so turning one off later sticks.
  if not exists (select 1 from public.permissions where key = 'po.void') then
    insert into public.permissions (key, category, page_label, label, description, governed_by, sort_order) values
      ('po.void', 'Purchase Orders', 'Accounting', 'Void POs', 'Void a posted PO that hasn''t been billed, or put it back', 'workgroup', 98),
      ('po.undo_paid', 'Purchase Orders', 'Accounting', 'Undo a Payment', 'Undo a payment marked paid by mistake, within 48 hours', 'workgroup', 99);
    insert into public.workgroup_permissions (workgroup_id, permission_key)
    select workgroup_id, case permission_key when 'po.manage' then 'po.void' else 'po.undo_paid' end from public.workgroup_permissions where permission_key in ('po.manage', 'po.mark_paid') on conflict do nothing;
  end if;
end $$;
insert into public.permissions (key, category, page_label, label, description, governed_by, sort_order) values
  ('po.templates', 'Purchase Orders', 'Draw Templates', 'Set Up Draw Templates', 'Say how each cost code''s price splits into draws', 'workgroup', 97)
on conflict (key) do update set category = excluded.category, page_label = excluded.page_label, label = excluded.label, description = excluded.description, governed_by = excluded.governed_by, sort_order = excluded.sort_order;
do $$
begin
  -- Groups that manage POs get it the first time only, so turning it off later sticks.
  if to_regclass('public.draw_templates') is null then
    insert into public.workgroup_permissions (workgroup_id, permission_key)
    select workgroup_id, 'po.templates' from public.workgroup_permissions where permission_key = 'po.manage' on conflict do nothing;
  end if;
end $$;
update public.permissions set description = replace(replace(replace(replace(description, ' Takes effect when the new bid sheet goes live.', ''), ' Takes effect when the new Budget goes live.', ''), ' Takes effect when the new POs go live.', ''), ' Takes effect when the Cost Codes page goes live.', '') where description like '%Takes effect when%';

-- 2. Draw templates: one for each cost code
create table if not exists public.draw_templates (
  cost_code text primary key references public.bid_cost_codes(code) on update cascade on delete cascade,
  steps jsonb not null check (jsonb_typeof(steps) = 'array'),
  updated_by_name text,
  updated_at timestamptz not null default now()
);
alter table public.draw_templates enable row level security;
revoke all on public.draw_templates from anon, authenticated;
grant select on public.draw_templates to authenticated;
grant all on public.draw_templates to service_role;
drop policy if exists draw_templates_select on public.draw_templates;
create policy draw_templates_select on public.draw_templates for select to authenticated using (public.is_active_staff());

-- p_list: [{code, steps: [{name, pct}]}]. An empty steps list removes the template.
create or replace function public.draw_templates_save(p_list jsonb)
returns integer language plpgsql security definer set search_path = public as $$
declare t jsonb; s jsonb; v_sum numeric; n int := 0; v_steps jsonb;
begin
  if not public.has_permission('po.templates') then raise exception 'You don''t have permission to change draw templates.'; end if;
  if jsonb_typeof(coalesce(p_list, 'null')) <> 'array' then raise exception 'Nothing to save.'; end if;
  for t in select * from jsonb_array_elements(p_list) loop
    if not exists (select 1 from public.bid_cost_codes where code = t->>'code') then raise exception 'There''s no cost code %.', t->>'code'; end if;
    if jsonb_array_length(coalesce(t->'steps', '[]')) = 0 then delete from public.draw_templates where cost_code = t->>'code'; n := n + 1; continue; end if;
    if jsonb_array_length(t->'steps') > 12 then raise exception '% has too many draws. 12 is the most.', t->>'code'; end if;
    v_sum := 0; v_steps := '[]';
    for s in select * from jsonb_array_elements(t->'steps') loop
      if btrim(coalesce(s->>'name', '')) = '' then raise exception 'Every draw on % needs a name.', t->>'code'; end if;
      if coalesce(s->>'pct', '') !~ '^\d+(\.\d{1,4})?$' or (s->>'pct')::numeric <= 0 then raise exception 'Every draw on % needs a percent.', t->>'code'; end if;
      if btrim(s->>'name') ~* '^(retainage|retention)$' then raise exception 'Retainage is added for you. Take it off %.', t->>'code'; end if;
      v_sum := v_sum + (s->>'pct')::numeric; v_steps := v_steps || jsonb_build_object('name', left(btrim(s->>'name'), 80), 'pct', (s->>'pct')::numeric);
    end loop;
    if v_sum <> 100 then raise exception 'The draws on % add up to %, not 100%%.', t->>'code', trim_scale(v_sum)::text || '%'; end if;
    insert into public.draw_templates (cost_code, steps, updated_by_name) values (t->>'code', v_steps, public.budget_staff_name())
    on conflict (cost_code) do update set steps = excluded.steps, updated_by_name = excluded.updated_by_name, updated_at = now();
    n := n + 1;
  end loop;
  return n;
end $$;

-- 3. POs for one building, and the draws on them
do $$
declare c record;
begin
  for c in select conname, conrelid::regclass as t from pg_constraint where contype = 'c'
     and ((conrelid = 'public.purchase_orders'::regclass and (pg_get_constraintdef(oid) like '%draft_sov%' or pg_get_constraintdef(oid) like '%manual%'))
       or (conrelid = 'public.pay_requests'::regclass and pg_get_constraintdef(oid) like '%pm_approved%')) loop
    execute format('alter table %s drop constraint %I', c.t, c.conname);
  end loop;
end $$;
alter table public.purchase_orders add constraint purchase_orders_kind_check check (kind in ('contract', 'manual', 'building'));
alter table public.purchase_orders add constraint purchase_orders_status_check check (status in ('draft_sov', 'sov_sent', 'active', 'posted', 'closed', 'void'));
alter table public.pay_requests add constraint pay_requests_status_check check (status in ('submitted', 'pm_approved', 'approved', 'rejected', 'paid', 'withdrawn', 'wrong_amount', 'answered'));
alter table public.purchase_orders add column if not exists sov_id uuid references public.purchase_orders(id) on delete restrict;
alter table public.purchase_orders add column if not exists group_key text;
alter table public.purchase_orders add column if not exists cost_code text;
alter table public.purchase_orders add column if not exists area_id uuid;
alter table public.purchase_orders add column if not exists building_label text;
alter table public.purchase_orders add column if not exists part_name text;
alter table public.purchase_orders add column if not exists voided_at timestamptz;
alter table public.purchase_orders add column if not exists voided_by_name text;
alter table public.purchase_orders add column if not exists void_note text;
create unique index if not exists purchase_orders_one_per_building on public.purchase_orders (sov_id, group_key, building_label) where kind = 'building' and status <> 'void';
alter table public.pay_requests add column if not exists po_line_id uuid references public.po_lines(id) on delete cascade;
alter table public.pay_requests add column if not exists vendor_note text;
alter table public.pay_requests add column if not exists override_by_name text;
create unique index if not exists pay_requests_one_live on public.pay_requests (po_line_id) where po_line_id is not null and status in ('submitted', 'pm_approved', 'approved', 'paid', 'wrong_amount');
create index if not exists pay_requests_line_idx on public.pay_requests (po_line_id);

-- Voids and undone payments, so nothing disappears.
create table if not exists public.po_log (
  id uuid primary key default gen_random_uuid(),
  po_id uuid not null references public.purchase_orders(id) on delete cascade,
  po_line_id uuid references public.po_lines(id) on delete cascade,
  pay_request_id uuid references public.pay_requests(id) on delete cascade,
  what text not null check (what in ('unpaid', 'voided', 'restored')),
  amount numeric(14, 2),
  note text,
  by_name text,
  created_at timestamptz not null default now()
);
create index if not exists po_log_po_idx on public.po_log (po_id);
alter table public.po_log enable row level security;
revoke all on public.po_log from anon, authenticated;
grant all on public.po_log to service_role;

-- 4. VPOs on one draw of one building's PO
create table if not exists public.po_vpos (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  po_id uuid not null references public.purchase_orders(id) on delete cascade,
  po_line_id uuid not null references public.po_lines(id) on delete cascade,
  number integer not null,
  what text not null,
  amount numeric(14, 2) not null check (amount <> 0),
  money text not null check (money in ('contingency', 'owner')),
  status text not null default 'sent' check (status in ('sent', 'signed', 'declined', 'canceled')),
  made_by_name text,
  made_at timestamptz not null default now(),
  answered_by_name text,
  answered_at timestamptz,
  answer_note text,
  unique (project_id, number)
);
alter table public.po_vpos enable row level security;
revoke all on public.po_vpos from anon, authenticated;
grant select on public.po_vpos to authenticated;
grant all on public.po_vpos to service_role;
drop policy if exists po_vpos_select on public.po_vpos;
create policy po_vpos_select on public.po_vpos for select to authenticated using (public.po_can(project_id, 'view') or public.po_can(project_id, 'acct_approve') or public.draws_can(project_id, 'view'));

-- 5. Every PO with its draws and where each one stands. The one place these amounts are worked out.
create or replace function public.building_pos_raw(p_project uuid, p_company bigint default null, p_po uuid default null)
returns jsonb language sql stable security definer set search_path = public as $$
  with pos as (
    select p.* from public.purchase_orders p
     where p.project_id = p_project and p.kind = 'building' and p.status <> 'void' and (p_company is null or p.company_id = p_company) and (p_po is null or p.id = p_po)
  ), ln as (
    select l.id, l.po_id, l.step_no, l.description, l.is_retention, l.budget_line_id, l.original_amount as original,
           l.original_amount + coalesce((select sum(c.amount) from public.po_line_changes c where c.po_line_id = l.id), 0) as full_amount,
           coalesce(l.retainage_pct, pos.retainage_pct, 0) as pct
      from public.po_lines l join pos on pos.id = l.po_id
  ), amt as (
    select ln.*, case when is_retention then 0 else round(full_amount * pct / 100, 2) end as held from ln
  ), last as (
    select distinct on (r.po_line_id) r.* from public.pay_requests r join ln on ln.id = r.po_line_id where r.status <> 'withdrawn' order by r.po_line_id, r.request_number desc
  ), d as (
    select a.po_id, a.step_no, a.is_retention, a.budget_line_id, a.original, a.pct, a.id, a.description, r.id as pr_id, r.status as pr_status, r,
           case when a.is_retention then (select coalesce(sum(x.held), 0) from amt x where x.po_id = a.po_id) else a.full_amount end as full_amount,
           a.held, case when a.is_retention then (select coalesce(sum(x.held), 0) from amt x where x.po_id = a.po_id) else a.full_amount - a.held end as net,
           (select bool_and(coalesce(k.status, '') = 'paid') from amt x left join last k on k.po_line_id = x.id where x.po_id = a.po_id and not x.is_retention and x.full_amount > 0) as others_paid
      from amt a left join last r on r.po_line_id = a.id
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', p.id, 'po_number', p.po_number, 'company_id', p.company_id, 'vendor', p.vendor_name, 'sov_id', p.sov_id, 'cost_code', p.cost_code, 'area_id', p.area_id,
      'code_name', coalesce((select description from public.bid_cost_codes c where c.code = p.cost_code), p.title), 'building', p.building_label, 'part', p.part_name, 'status', p.status,
      'retainage_pct', p.retainage_pct, 'posted_at', p.created_at, 'posted_by', p.created_by_name,
      'total', (select sum(case when d.is_retention then 0 else d.full_amount end) from d where d.po_id = p.id),
      'original', (select sum(case when d.is_retention then 0 else d.original end) from d where d.po_id = p.id),
      'draws', (select jsonb_agg(jsonb_build_object('id', d.id, 'step', d.step_no, 'name', case when d.is_retention then 'Retainage' else d.description end, 'retention', d.is_retention, 'budget_line_id', d.budget_line_id,
          'full', d.full_amount, 'held', d.held, 'net', d.net, 'pct', d.pct,
          'state', case when d.pr_status is not null then d.pr_status when d.net <= 0 then 'none' when d.is_retention and not coalesce(d.others_paid, false) then 'later' else 'ready' end,
          'request_id', d.pr_id, 'note', (d.r).reject_note, 'vendor_note', (d.r).vendor_note, 'check', (d.r).check_number,
          'asked_at', (d.r).submitted_at, 'asked_by', (d.r).submitted_by_name, 'pm_at', (d.r).pm_decided_at, 'pm_by', (d.r).pm_decided_by_name, 'acct_at', (d.r).acct_decided_at, 'acct_by', (d.r).acct_decided_by_name, 'paid_at', (d.r).paid_at, 'sent_back_at', (d.r).rejected_at,
          'asked_net', (d.r).net_amount, 'asked_full', (d.r).gross_amount, 'draw_id', (d.r).draw_id) order by d.is_retention, d.step_no) from d where d.po_id = p.id),
      'vpos', (select coalesce(jsonb_agg(jsonb_build_object('id', v.id, 'number', v.number, 'line_id', v.po_line_id, 'what', v.what, 'amount', v.amount, 'money', v.money, 'status', v.status, 'made_at', v.made_at, 'made_by', v.made_by_name, 'answered_at', v.answered_at, 'answered_by', v.answered_by_name, 'answer_note', v.answer_note) order by v.number), '[]') from public.po_vpos v where v.po_id = p.id)
    ) order by p.po_number), '[]')
  from pos p;
$$;

create or replace function public.building_pos(p_project uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not (public.po_can(p_project, 'view') or public.po_can(p_project, 'acct_approve') or public.draws_can(p_project, 'view')) then raise exception 'You don''t have permission to see POs.'; end if;
  return public.building_pos_raw(p_project);
end $$;

-- What has happened on one PO, newest first.
create or replace function public.po_history_raw(p_po uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('at', at, 'who', who, 'side', side, 'what', what, 'draw', draw, 'amount', amount, 'note', note) order by at desc, ord desc), '[]') from (
    select p.created_at as at, p.created_by_name as who, 'leeward' as side, 'posted' as what, null::text as draw, null::numeric as amount, null::text as note, 0 as ord from public.purchase_orders p where p.id = p_po
    union all
    select x.at, x.who, x.side, x.what, case when l.is_retention then 'Retainage' else l.step_no || ', ' || l.description end, r.net_amount, x.note, x.ord
      from public.pay_requests r join public.po_lines l on l.id = r.po_line_id
      cross join lateral (values
        (r.submitted_at, r.submitted_by_name, 'vendor', case when r.vendor_note is not null then 'wrong' else 'asked' end, r.vendor_note, 1),
        (case when r.status <> 'answered' and not (r.status = 'rejected' and r.acct_decided_at is null) then r.pm_decided_at end, r.pm_decided_by_name, 'leeward', 'pm_ok', null, 2),
        (case when r.acct_decided_at is not null and r.status <> 'rejected' then r.acct_decided_at end, r.acct_decided_by_name, 'leeward', 'acct_ok', null, 3),
        (case when r.status in ('rejected', 'answered') then r.rejected_at end, coalesce(r.acct_decided_by_name, r.pm_decided_by_name), 'leeward', case when r.status = 'answered' then 'answered' else 'rejected' end, r.reject_note, 4),
        (r.paid_at, null, 'leeward', 'paid', 'check ' || r.check_number, 5)) x(at, who, side, what, note, ord)
     where r.po_id = p_po and x.at is not null
    union all
    select v.made_at, v.made_by_name, 'leeward', 'vpo_sent', l.step_no || ', ' || l.description, v.amount, 'VPO-' || lpad(v.number::text, 2, '0') || ': ' || v.what, 6 from public.po_vpos v join public.po_lines l on l.id = v.po_line_id where v.po_id = p_po
    union all
    select v.answered_at, v.answered_by_name, case when v.status = 'canceled' then 'leeward' else 'vendor' end, 'vpo_' || v.status, l.step_no || ', ' || l.description, v.amount, 'VPO-' || lpad(v.number::text, 2, '0') || coalesce(': ' || v.answer_note, ''), 7 from public.po_vpos v join public.po_lines l on l.id = v.po_line_id where v.po_id = p_po and v.answered_at is not null
    union all
    select c.created_at, c.created_by_name, 'leeward', 'change', l.step_no || ', ' || l.description, c.amount, coalesce(c.ref_number, 'Change') || ': ' || coalesce(c.note, ''), 8 from public.po_line_changes c join public.po_lines l on l.id = c.po_line_id where c.po_id = p_po and c.kind <> 'vpo'
    union all
    select g.created_at, g.by_name, 'leeward', g.what, case when l.is_retention then 'Retainage' else l.step_no || ', ' || l.description end, g.amount, g.note, 9 from public.po_log g left join public.po_lines l on l.id = g.po_line_id where g.po_id = p_po
  ) h;
$$;
create or replace function public.po_history(p_po uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_project uuid;
begin
  select project_id into v_project from public.purchase_orders where id = p_po;
  if v_project is null or not (public.po_can(v_project, 'view') or public.po_can(v_project, 'acct_approve')) then raise exception 'You don''t have permission to see this PO.'; end if;
  return public.po_history_raw(p_po);
end $$;

-- What's been accepted on a project, for making schedules of values. Accounting may not have bid access, so this checks PO access instead.
create or replace function public.accepted_bids(p_project uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not (public.po_can(p_project, 'view') or public.po_can(p_project, 'manage') or public.po_can(p_project, 'acct_approve')) then raise exception 'You don''t have permission to see POs.'; end if;
  return jsonb_build_object(
    'packages', (select coalesce(jsonb_agg(jsonb_build_object('id', k.id, 'name', k.name, 'cost_codes', k.cost_codes, 'area_ids', k.area_ids)), '[]') from public.bid_packages k where k.project_id = p_project and k.status = 'awarded'),
    'invites', (select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'package_id', i.package_id, 'company_id', i.company_id, 'company_name', i.company_name, 'bid_amount', i.bid_amount, 'awarded_amount', i.awarded_amount)), '[]') from public.bid_invites i join public.bid_packages k on k.id = i.package_id where k.project_id = p_project and k.status = 'awarded' and i.status = 'awarded'),
    'prices', (select coalesce(jsonb_agg(jsonb_build_object('invite_id', r.invite_id, 'area_id', r.area_id, 'cost_code', r.cost_code, 'amount', r.amount)), '[]') from public.bid_invite_prices r join public.bid_invites i on i.id = r.invite_id join public.bid_packages k on k.id = i.package_id where k.project_id = p_project and k.status = 'awarded' and i.status = 'awarded'),
    'areas', (select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'kind', a.kind, 'name', a.name, 'building_count', a.building_count, 'building_numbers', a.building_numbers, 'sort_order', a.sort_order)), '[]') from public.bid_areas a where a.project_id = p_project),
    'picks', (select coalesce(jsonb_agg(jsonb_build_object('area_id', l.area_id, 'cost_code', l.cost_code, 'winner_invite_id', l.winner_invite_id, 'reduction', l.reduction)), '[]') from public.bid_lines l where l.project_id = p_project),
    'signed', (select coalesce(jsonb_agg(distinct p.company_id), '[]') from public.purchase_orders p where p.project_id = p_project and p.kind = 'contract' and p.company_id is not null and public.vendor_contract_signed(p_project, p.company_id)));
end $$;
revoke all on function public.accepted_bids(uuid) from public, anon;
grant execute on function public.accepted_bids(uuid) to authenticated;

-- 6. Posting: the accepted SOV becomes one PO for each building and cost code
create or replace function public.vendor_contract_signed(p_project uuid, p_company bigint)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select "ContractExempt" from public."Companies" where id = p_company), false)
      or exists (select 1 from public.project_vendor_contracts k where k.project_id = p_project and k.company_id = p_company
                  and (to_jsonb(k)->>'signed_file_id' is not null or coalesce((to_jsonb(k)->>'not_needed')::boolean, false))) $$;

create or replace function public.po_post(p_sov uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.purchase_orders; g record; v_label text; v_po uuid; l record; n int := 0; v_total numeric := 0; v_want numeric; v_no text; v_bl uuid;
begin
  select * into s from public.purchase_orders where id = p_sov for update;
  if s.id is null or s.kind <> 'contract' then raise exception 'That schedule of values is gone. Reload the page.'; end if;
  if not public.po_can(s.project_id, 'manage') then raise exception 'You don''t have permission to post POs.'; end if;
  if s.status = 'posted' then raise exception 'These POs were already posted.'; end if;
  if s.status <> 'active' then raise exception 'The vendor has to accept the schedule of values first.'; end if;
  if not public.vendor_contract_signed(s.project_id, s.company_id) then raise exception 'The contract has to be signed before POs are posted.'; end if;
  if exists (select 1 from public.pay_requests where po_id = s.id) then raise exception 'This vendor already billed on the old kind of PO, so it has to finish that way.'; end if;
  if exists (select 1 from public.po_lines where po_id = s.id and not is_retention and (cost_code is null or group_key is null)) then raise exception 'Every part of the schedule of values needs a cost code first.'; end if;
  perform pg_advisory_xact_lock(hashtext('budget:' || s.project_id));
  select sum(round(coalesce(per_building_amount, original_amount / building_qty), 2) * building_qty) into v_want from public.po_lines where po_id = s.id and not is_retention;

  for g in select group_key, min(sort_order) as ord, min(cost_code) as code, (array_agg(area_id) filter (where area_id is not null))[1] as area, min(group_name) as name, min(building_type) as part, min(building_numbers) as numbers, max(building_qty) as qty
             from public.po_lines where po_id = s.id group by group_key order by 2 loop
    foreach v_label in array public.budget_building_labels(g.numbers, g.qty) loop
      v_no := public.next_po_number(s.project_id);
      insert into public.purchase_orders (project_id, po_number, kind, company_id, vendor_name, title, contract_id, status, retainage_pct, sov_id, group_key, cost_code, area_id, building_label, part_name, created_by, created_by_name)
      values (s.project_id, v_no, 'building', s.company_id, s.vendor_name, g.name, s.contract_id, 'active', s.retainage_pct, s.id, g.group_key, g.code, g.area, v_label, g.part,
        (select id from public.staff_users where auth_user_id = auth.uid() limit 1), public.budget_staff_name()) returning id into v_po;
      select id into v_bl from public.budget_lines where project_id = s.project_id and bid_area_id = g.area and bid_building = v_label and bid_cost_code = g.code;
      for l in select * from public.po_lines where po_id = s.id and group_key = g.group_key order by is_retention, step_no, sort_order loop
        insert into public.po_lines (po_id, sort_order, description, cost_code, area_id, building_label, budget_line_id, group_key, group_name, building_type, building_numbers, building_qty, step_no, per_building_amount, retainage_pct, is_retention, original_amount)
        values (v_po, l.sort_order, l.description, g.code, g.area, v_label, coalesce(v_bl, l.budget_line_id), g.group_key, g.name, g.part, nullif(regexp_replace(v_label, '^Bldg #?', ''), ''), 1, l.step_no, case when l.is_retention then 0 else round(coalesce(l.per_building_amount, l.original_amount / l.building_qty), 2) end, l.retainage_pct, l.is_retention,
          case when l.is_retention then 0 else round(coalesce(l.per_building_amount, l.original_amount / l.building_qty), 2) end);
        if not l.is_retention then v_total := v_total + round(coalesce(l.per_building_amount, l.original_amount / l.building_qty), 2); end if;
      end loop;
      n := n + 1;
    end loop;
  end loop;
  if v_total is distinct from v_want then raise exception 'The POs add up to $%, but the schedule of values is $%. Nothing was posted.', v_total, v_want; end if;
  update public.purchase_orders set status = 'posted' where id = s.id;
  return jsonb_build_object('count', n, 'total', v_total);
end $$;

-- 7. Vendor: Approve a draw, or say the amount is wrong. Called only by the vendor portal's server.
create or replace function public.draw_ask(p_line uuid, p_company bigint, p_user uuid, p_by text, p_wrong text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_po public.purchase_orders; d jsonb; v_id uuid; v_n int; v_wrong text := nullif(btrim(coalesce(p_wrong, '')), '');
begin
  select p.* into v_po from public.purchase_orders p join public.po_lines l on l.po_id = p.id where l.id = p_line and p.company_id = p_company and p.kind = 'building' for update of p;
  if v_po.id is null then raise exception 'not_found'; end if;
  if v_po.status <> 'active' then raise exception 'closed'; end if;
  select x into d from jsonb_array_elements(public.building_pos_raw(v_po.project_id, p_company, v_po.id)->0->'draws') x where x->>'id' = p_line::text;
  if d->>'state' not in ('ready', 'rejected', 'answered') then raise exception 'not_ready'; end if;
  if exists (select 1 from public.po_vpos where po_line_id = p_line and status = 'sent') then raise exception 'vpo_first'; end if;
  select coalesce(max(request_number), 0) + 1 into v_n from public.pay_requests where po_id = v_po.id;
  insert into public.pay_requests (po_id, project_id, request_number, status, po_line_id, vendor_note, gross_amount, retainage_amount, net_amount, submitted_by_vendor_user, submitted_by_name)
  values (v_po.id, v_po.project_id, v_n, case when v_wrong is null then 'submitted' else 'wrong_amount' end, p_line, left(v_wrong, 1000), (d->>'full')::numeric, (d->>'held')::numeric, (d->>'net')::numeric, p_user, p_by) returning id into v_id;
  insert into public.pay_request_lines (pay_request_id, po_line_id, building_label, entered_as, entered_value, amount, retainage_amount)
  values (v_id, p_line, coalesce(v_po.building_label, ''), case when (d->>'retention')::boolean then 'retention' else 'amount' end, (d->>'full')::numeric, (d->>'full')::numeric, (d->>'held')::numeric);
  return jsonb_build_object('id', v_id, 'po_id', v_po.id, 'po_number', v_po.po_number, 'project_id', v_po.project_id, 'net', d->'net', 'draw', d->>'name', 'building', v_po.building_label, 'part', v_po.part_name, 'cost_code', v_po.cost_code);
end $$;

-- 8. Leeward: project manager, then Accounting, then paid
create or replace function public.draw_decide(p_id uuid, p_decision text, p_note text default null, p_override boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r public.pay_requests; c record; v_name text := public.budget_staff_name(); v_me uuid; v_note text := nullif(btrim(coalesce(p_note, '')), ''); v_bad boolean;
begin
  select * into r from public.pay_requests where id = p_id and po_line_id is not null for update;
  if r.id is null then raise exception 'That request is gone. Reload the page.'; end if;
  select id into v_me from public.staff_users where auth_user_id = auth.uid() and active is not false limit 1;
  if v_me is null then raise exception 'You don''t have permission to do that.'; end if;
  if p_decision in ('reject', 'explain') and v_note is null then raise exception 'Write a note. The vendor sees it.'; end if;

  if p_decision = 'explain' and r.status = 'wrong_amount' then
    if not (public.po_can(r.project_id, 'pm_approve') or public.po_can(r.project_id, 'acct_approve') or public.po_can(r.project_id, 'manage')) then raise exception 'You don''t have permission to do that.'; end if;
    update public.pay_requests set status = 'answered', reject_note = left(v_note, 1000), rejected_at = now(), pm_decided_by = v_me, pm_decided_by_name = v_name, updated_at = now() where id = p_id;
  elsif p_decision in ('approve', 'reject') and r.status = 'submitted' then
    if not public.po_can(r.project_id, 'pm_approve') then raise exception 'Only this project''s manager can do that.'; end if;
    update public.pay_requests set status = case when p_decision = 'approve' then 'pm_approved' else 'rejected' end, pm_decided_by = v_me, pm_decided_by_name = v_name, pm_decided_at = now(),
      reject_note = case when p_decision = 'reject' then left(v_note, 1000) end, rejected_at = case when p_decision = 'reject' then now() end, updated_at = now() where id = p_id;
  elsif p_decision in ('approve', 'reject') and r.status = 'pm_approved' then
    if not public.po_can(r.project_id, 'acct_approve') then raise exception 'Only Accounting can do that.'; end if;
    update public.pay_requests set status = case when p_decision = 'approve' then 'approved' else 'rejected' end, acct_decided_by = v_me, acct_decided_by_name = v_name, acct_decided_at = now(),
      reject_note = case when p_decision = 'reject' then left(v_note, 1000) end, rejected_at = case when p_decision = 'reject' then now() end, updated_at = now() where id = p_id;
  elsif p_decision = 'paid' and r.status = 'approved' then
    if not public.has_permission('po.mark_paid') then raise exception 'You don''t have permission to mark draws paid.'; end if;
    if v_note is null then raise exception 'Enter the check number.'; end if;
    select x."COIExempt" as exempt, x."COIExpiresOn" as until into c from public.purchase_orders p join public."Companies" x on x.id = p.company_id where p.id = r.po_id;
    v_bad := not coalesce(c.exempt, false) and (c.until is null or c.until < (now() at time zone 'America/New_York')::date);
    if v_bad and not coalesce(p_override, false) then raise exception 'The vendor''s insurance has expired, so this can''t be paid yet.'; end if;
    if v_bad and not public.has_permission('po.override_insurance') then raise exception 'You don''t have permission to pay a vendor whose insurance has expired.'; end if;
    update public.pay_requests set status = 'paid', paid_at = now(), check_number = left(v_note, 40), override_by_name = case when v_bad then v_name end, updated_at = now() where id = p_id;
  else raise exception 'Someone already handled this one. Reload the page.';
  end if;
  select * into r from public.pay_requests where id = p_id;
  return to_jsonb(r);
end $$;

-- A payment marked paid by mistake goes back to "ready to pay". After 48 hours it's final.
create or replace function public.pay_undo_paid(p_id uuid, p_note text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r public.pay_requests; v_po uuid; v_ret boolean;
begin
  if not public.has_permission('po.undo_paid') then raise exception 'You don''t have permission to undo a payment.'; end if;
  select po_id into v_po from public.pay_requests where id = p_id;
  perform 1 from public.purchase_orders where id = v_po for update;
  select * into r from public.pay_requests where id = p_id for update;
  if r.id is null or not (public.po_can(r.project_id, 'view') or public.po_can(r.project_id, 'acct_approve')) then raise exception 'That payment is gone. Reload the page.'; end if;
  if r.status <> 'paid' then raise exception 'Someone already changed this one. Reload the page.'; end if;
  if r.paid_at is null or r.paid_at < now() - interval '48 hours' then raise exception 'It''s been more than 48 hours, so this payment is final.'; end if;
  if btrim(coalesce(p_note, '')) = '' then raise exception 'Say why you''re undoing it.'; end if;
  if r.po_line_id is not null then
    select is_retention into v_ret from public.po_lines where id = r.po_line_id;
    if not v_ret and exists (select 1 from public.pay_requests x join public.po_lines l on l.id = x.po_line_id where x.po_id = r.po_id and l.is_retention and x.status in ('submitted', 'pm_approved', 'approved', 'paid')) then
      raise exception 'The vendor already asked for retainage on this PO. Send that back first, then undo this one.';
    end if;
  end if;
  insert into public.po_log (po_id, po_line_id, pay_request_id, what, amount, note, by_name)
  values (r.po_id, r.po_line_id, r.id, 'unpaid', r.net_amount, left('check ' || coalesce(r.check_number, 'with no number') || ', ' || btrim(p_note), 1000), public.budget_staff_name());
  update public.pay_requests set status = 'approved', paid_at = null, check_number = null, override_by_name = null, updated_at = now() where id = p_id;
  return jsonb_build_object('id', p_id);
end $$;

-- Voids one posted PO, or every PO from the same schedule of values. Only when nothing on it has been billed.
-- Its VPOs come off and their money goes back where it came from. The accepted bid stays in the budget.
create or replace function public.po_void(p_po uuid, p_note text, p_all boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.purchase_orders; p public.purchase_orders; v record; l public.po_lines; v_note text := left(btrim(coalesce(p_note, '')), 1000); n int := 0; v_closed boolean := false; v_name text := public.budget_staff_name(); v_sov uuid;
begin
  select sov_id into v_sov from public.purchase_orders where id = p_po and kind = 'building';
  select * into s from public.purchase_orders where id = v_sov for update;
  if s.id is null then raise exception 'That PO is gone. Reload the page.'; end if;
  if not (public.has_permission('po.void') and (public.po_can(s.project_id, 'view') or public.po_can(s.project_id, 'acct_approve'))) then raise exception 'You don''t have permission to void a PO.'; end if;
  if v_note = '' then raise exception 'Say why you''re voiding it.'; end if;
  perform pg_advisory_xact_lock(hashtext('budget:' || s.project_id));
  for p in select * from public.purchase_orders where sov_id = s.id and kind = 'building' and status <> 'void' and (p_all or id = p_po) order by po_number for update loop
    if exists (select 1 from public.pay_requests where po_id = p.id and status in ('submitted', 'pm_approved', 'approved', 'paid')) then raise exception '% has a draw that''s been billed or paid, so it can''t be voided. Nothing was changed.', p.po_number; end if;
    if exists (select 1 from public.po_line_changes where po_id = p.id and kind in ('bc', 'bc_credit')) then raise exception '% has a back charge on it, so it can''t be voided. Nothing was changed.', p.po_number; end if;
    update public.pay_requests set status = 'withdrawn', updated_at = now() where po_id = p.id and status = 'wrong_amount';
    for v in select * from public.po_vpos where po_id = p.id and status in ('sent', 'signed') order by number for update loop
      if v.status = 'signed' then
        select * into l from public.po_lines where id = v.po_line_id;
        insert into public.po_line_changes (po_line_id, po_id, kind, ref_number, amount, note, created_by_name) values (l.id, p.id, 'vpo', 'VPO-' || lpad(v.number::text, 2, '0'), -v.amount, 'Taken off, the PO was voided', v_name);
        update public.budget_lines set vpo_total = vpo_total - v.amount, total_budget = total_budget - v.amount, updated_at = now() where id = l.budget_line_id;
        if exists (select 1 from public.budget_lines where project_id = s.project_id and is_contingency) then
          perform public.contingency_post(s.project_id, case when v.money = 'owner' then 'owner' else 'vpo' end, 'VPO-' || lpad(v.number::text, 2, '0') || ' taken off: ' || p.po_number || ' was voided'
            || case when v.money = 'owner' then ' (the owner''s $' || to_char(v.amount, 'FM999,999,999,990.00') || ' came off too)' else '' end, case when v.money = 'owner' then 0 else v.amount end, p.area_id, p.cost_code, v.id);
        end if;
      end if;
      update public.po_vpos set status = 'canceled', answered_at = now(), answered_by_name = v_name, answer_note = 'The PO was voided' where id = v.id;
    end loop;
    update public.purchase_orders set status = 'void', voided_at = now(), voided_by_name = v_name, void_note = v_note where id = p.id;
    insert into public.po_log (po_id, what, note, by_name) values (p.id, 'voided', v_note, v_name);
    n := n + 1;
  end loop;
  if n = 0 then raise exception 'That PO was already voided. Reload the page.'; end if;
  -- With every PO gone, the schedule of values is done too, so a new one can be made.
  if not exists (select 1 from public.purchase_orders where sov_id = s.id and kind = 'building' and status <> 'void') then
    update public.purchase_orders set status = 'void', voided_at = now(), voided_by_name = v_name, void_note = v_note where id = s.id; v_closed := true;
  end if;
  return jsonb_build_object('count', n, 'closed', v_closed);
end $$;

create or replace function public.po_unvoid(p_po uuid)
returns void language plpgsql security definer set search_path = public as $$
declare p public.purchase_orders; v_sov text;
begin
  select * into p from public.purchase_orders where id = p_po and kind = 'building' for update;
  if p.id is null or p.status <> 'void' then raise exception 'That PO isn''t voided anymore. Reload the page.'; end if;
  if not (public.has_permission('po.void') and (public.po_can(p.project_id, 'view') or public.po_can(p.project_id, 'acct_approve'))) then raise exception 'You don''t have permission to do that.'; end if;
  select status into v_sov from public.purchase_orders where id = p.sov_id for update;
  if v_sov is distinct from 'posted' then raise exception 'All of these POs were voided. Make a new schedule of values.'; end if;
  update public.purchase_orders set status = 'active', voided_at = null, voided_by_name = null, void_note = null where id = p.id;
  insert into public.po_log (po_id, what, by_name) values (p.id, 'restored', public.budget_staff_name());
end $$;

-- 9. VPOs
create or replace function public.vpo_make(p_line uuid, p_amount numeric, p_what text, p_money text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_po public.purchase_orders; l public.po_lines; d jsonb; v_amt numeric := round(p_amount, 2); v_left numeric; v_n int; v_id uuid;
begin
  select * into l from public.po_lines where id = p_line;
  select * into v_po from public.purchase_orders where id = l.po_id and kind = 'building' and status = 'active' for update;
  if v_po.id is null then raise exception 'Pick an open PO.'; end if;
  if not (public.has_permission('po.make_vpo') or public.po_can(v_po.project_id, 'manage')) then raise exception 'You don''t have permission to make VPOs.'; end if;
  if l.is_retention then raise exception 'Pick one of the work draws. Retainage follows it.'; end if;
  if v_amt is null or v_amt = 0 then raise exception 'Enter the amount.'; end if;
  if btrim(coalesce(p_what, '')) = '' then raise exception 'Say what changed.'; end if;
  if coalesce(p_money, '') not in ('contingency', 'owner') then raise exception 'Pick where the money comes from.'; end if;
  select x into d from jsonb_array_elements(public.building_pos_raw(v_po.project_id, null, v_po.id)->0->'draws') x where x->>'id' = p_line::text;
  if d->>'state' in ('submitted', 'pm_approved', 'approved', 'paid') then raise exception 'That draw is already billed. Pick a draw that isn''t.'; end if;
  if exists (select 1 from public.po_vpos where po_line_id = p_line and status = 'sent') then raise exception 'There''s already a VPO on this draw waiting to be signed.'; end if;
  if (d->>'full')::numeric + v_amt < 0 then raise exception 'That takes off more than the draw is worth.'; end if;
  perform pg_advisory_xact_lock(hashtext('budget:' || v_po.project_id));
  if p_money = 'contingency' then
    select total_budget into v_left from public.budget_lines where project_id = v_po.project_id and is_contingency;
    if v_left is null then raise exception 'Set the contingency on the Budget tab first.'; end if;
    v_left := v_left - coalesce((select sum(amount) from public.po_vpos where project_id = v_po.project_id and status = 'sent' and money = 'contingency'), 0);
    if v_amt > v_left then raise exception 'Contingency only has $% left, counting VPOs waiting to be signed.', to_char(v_left, 'FM999,999,999,990.00'); end if;
  end if;
  select coalesce(max(number), 0) + 1 into v_n from public.po_vpos where project_id = v_po.project_id;
  insert into public.po_vpos (project_id, po_id, po_line_id, number, what, amount, money, made_by_name) values (v_po.project_id, v_po.id, p_line, v_n, left(btrim(p_what), 1000), v_amt, p_money, public.budget_staff_name()) returning id into v_id;
  -- A "wrong amount" from the vendor is answered by the VPO.
  update public.pay_requests set status = 'answered', rejected_at = now(), pm_decided_by_name = public.budget_staff_name(), reject_note = 'We sent you VPO-' || lpad(v_n::text, 2, '0') || ' for this. Sign it and the draw updates.', updated_at = now() where po_line_id = p_line and status = 'wrong_amount';
  return jsonb_build_object('id', v_id, 'number', v_n);
end $$;

create or replace function public.vpo_cancel(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v public.po_vpos;
begin
  select * into v from public.po_vpos where id = p_id for update;
  if v.id is null or v.status <> 'sent' then raise exception 'That VPO was already answered. Reload the page.'; end if;
  if not (public.has_permission('po.make_vpo') or public.po_can(v.project_id, 'manage')) then raise exception 'You don''t have permission to do that.'; end if;
  update public.po_vpos set status = 'canceled', answered_at = now(), answered_by_name = public.budget_staff_name() where id = p_id;
end $$;

-- The vendor signs. The draw, the budget and contingency all change together.
create or replace function public.vpo_answer(p_id uuid, p_company bigint, p_by text, p_sign boolean, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v public.po_vpos; v_po public.purchase_orders; l public.po_lines; v_name text; v_tag text;
begin
  select * into v from public.po_vpos where id = p_id for update;
  select * into v_po from public.purchase_orders where id = v.po_id and company_id = p_company for update;
  if v.id is null or v_po.id is null then raise exception 'not_found'; end if;
  if v.status <> 'sent' then raise exception 'closed'; end if;
  if not p_sign and btrim(coalesce(p_note, '')) = '' then raise exception 'missing_fields'; end if;
  select * into l from public.po_lines where id = v.po_line_id; v_tag := 'VPO-' || lpad(v.number::text, 2, '0');
  update public.po_vpos set status = case when p_sign then 'signed' else 'declined' end, answered_at = now(), answered_by_name = p_by, answer_note = nullif(left(btrim(coalesce(p_note, '')), 1000), '') where id = p_id;
  if p_sign then
    if exists (select 1 from public.pay_requests where po_line_id = l.id and status in ('submitted', 'pm_approved', 'approved', 'paid')) then raise exception 'closed'; end if;
    perform pg_advisory_xact_lock(hashtext('budget:' || v.project_id));
    insert into public.po_line_changes (po_line_id, po_id, kind, ref_number, amount, note, created_by_name) values (l.id, v_po.id, 'vpo', v_tag, v.amount, v.what, v.made_by_name);
    update public.budget_lines set vpo_total = vpo_total + v.amount, total_budget = total_budget + v.amount where id = l.budget_line_id;
    select description into v_name from public.bid_cost_codes where code = v_po.cost_code;
    if exists (select 1 from public.budget_lines where project_id = v.project_id and is_contingency) then
      perform public.contingency_post(v.project_id, case when v.money = 'owner' then 'owner' else 'vpo' end, v_tag || ': ' || coalesce(nullif(concat_ws(' - ', v_po.part_name, nullif(replace(v_po.building_label, 'Bldg ', 'Building '), '')), '') || ', ', '') || concat_ws(' ', v_po.cost_code, v_name) || '. ' || v.what
        || case when v.money = 'owner' then ' (the owner added $' || to_char(v.amount, 'FM999,999,999,990.00') || ')' else '' end, case when v.money = 'owner' then 0 else -v.amount end, v_po.area_id, v_po.cost_code, v.id);
    end if;
  end if;
  return jsonb_build_object('number', v.number, 'project_id', v.project_id, 'po_number', v_po.po_number, 'made_by', v.made_by_name, 'amount', v.amount);
end $$;

-- Back charges: the money moves from one vendor's PO to the other's, in the POs and in the budget.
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
  v_moved boolean;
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

  -- The same money moves between the two vendors' budget lines, so the total budget never changes.
  if from_line.budget_line_id is not null and to_line.budget_line_id is not null and from_line.budget_line_id <> to_line.budget_line_id then
    perform pg_advisory_xact_lock(hashtext('budget:' || bc.project_id));
    update public.budget_lines b set total_budget = total_budget - v_amt, bc_total = bc_total - v_amt, updated_at = now()
     where b.id = from_line.budget_line_id and not b.is_contingency and not exists (select 1 from public.budget_lines t where t.id = to_line.budget_line_id and t.is_contingency)
       and b.total_budget - v_amt >= greatest(b.equity_budget, (select coalesce(sum(d.equity_this_period + d.loan_this_period), 0) from public.draw_lines d where d.budget_line_id = b.id));
    v_moved := found;
    if v_moved then update public.budget_lines set total_budget = total_budget + v_amt, bc_total = bc_total + v_amt, updated_at = now() where id = to_line.budget_line_id; end if;
  end if;

  return jsonb_build_object('from_line', from_line.id, 'to_line', to_line.id, 'amount', v_amt, 'budget_moved', v_moved);
end $$;
revoke all on function public.po_apply_back_charge(uuid, uuid, uuid, numeric, text) from public, anon;
grant execute on function public.po_apply_back_charge(uuid, uuid, uuid, numeric, text) to authenticated;

-- A building's draw can't change once it's being paid, and it can't go under zero.
create or replace function public.guard_building_change()
returns trigger language plpgsql security definer set search_path = public as $$
declare l public.po_lines;
begin
  if not exists (select 1 from public.purchase_orders where id = new.po_id and kind = 'building') then return new; end if;
  select * into l from public.po_lines where id = new.po_line_id for update;
  if l.is_retention or exists (select 1 from public.pay_requests where po_line_id = l.id and status in ('submitted', 'pm_approved', 'approved', 'paid', 'wrong_amount')) then raise exception 'line_billed'; end if;
  if l.original_amount + coalesce((select sum(amount) from public.po_line_changes where po_line_id = l.id), 0) + new.amount < 0 then raise exception 'below_zero'; end if;
  return new;
end $$;
drop trigger if exists po_line_changes_building on public.po_line_changes;
create trigger po_line_changes_building before insert on public.po_line_changes for each row execute function public.guard_building_change();
revoke all on function public.guard_building_change() from public, anon, authenticated;

revoke all on function public.building_pos_raw(uuid, bigint, uuid), public.po_history_raw(uuid), public.draw_ask(uuid, bigint, uuid, text, text), public.vpo_answer(uuid, bigint, text, boolean, text), public.vendor_contract_signed(uuid, bigint) from public, anon, authenticated;
grant execute on function public.building_pos_raw(uuid, bigint, uuid), public.po_history_raw(uuid), public.draw_ask(uuid, bigint, uuid, text, text), public.vpo_answer(uuid, bigint, text, boolean, text) to service_role;
revoke all on function public.pay_undo_paid(uuid, text), public.po_void(uuid, text, boolean), public.po_unvoid(uuid) from public, anon;
grant execute on function public.pay_undo_paid(uuid, text), public.po_void(uuid, text, boolean), public.po_unvoid(uuid) to authenticated;
revoke all on function public.draw_templates_save(jsonb), public.building_pos(uuid), public.po_history(uuid), public.po_post(uuid), public.draw_decide(uuid, text, text, boolean), public.vpo_make(uuid, numeric, text, text), public.vpo_cancel(uuid) from public, anon;
grant execute on function public.draw_templates_save(jsonb), public.building_pos(uuid), public.po_history(uuid), public.po_post(uuid), public.draw_decide(uuid, text, text, boolean), public.vpo_make(uuid, numeric, text, text), public.vpo_cancel(uuid) to authenticated;
notify pgrst, 'reload schema';

-- Check: should be true for all three.
select to_regclass('public.draw_templates') is not null as draw_templates, to_regclass('public.po_vpos') is not null as vpos, to_regprocedure('public.po_post(uuid)') is not null as posting;
