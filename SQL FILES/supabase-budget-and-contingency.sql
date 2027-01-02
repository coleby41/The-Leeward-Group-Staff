-- The new Budget: accepted bids replace our numbers, contingency keeps a log, codes can be added mid-project,
-- and staff can save their own Summary views.
-- Run after supabase-budget-from-bids.sql and the cost code files. Safe to run again.

alter table public.budget_lines add column if not exists is_contingency boolean not null default false;
alter table public.budget_lines add column if not exists price_from text;
alter table public.budget_lines add column if not exists vendor_name text;
alter table public.budget_lines add column if not exists vpo_total numeric(14, 2) not null default 0;
alter table public.budget_lines add column if not exists bc_total numeric(14, 2) not null default 0;  -- back charges in (+) or out (-)
-- What the bank holds back on its draws. Every bank is different, so it's set on each project. Vendor retainage is separate.
alter table public.projects add column if not exists bank_retainage_pct numeric(5, 2);
alter table public.projects drop constraint if exists projects_bank_retainage_check;
alter table public.projects add constraint projects_bank_retainage_check check (bank_retainage_pct between 0 and 100);
alter table public.budget_lines drop constraint if exists budget_lines_price_from_check;
alter table public.budget_lines add constraint budget_lines_price_from_check check (price_from is null or price_from in ('our', 'bid'));
create unique index if not exists budget_lines_one_contingency on public.budget_lines (project_id) where is_contingency;

-- Every dollar in or out of contingency, with its reason. Money out is negative.
create table if not exists public.contingency_log (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity,
  project_id uuid not null references public.projects(id) on delete cascade,
  kind text not null check (kind in ('start', 'adjust', 'bid', 'code', 'vpo', 'owner')),
  what text not null,
  amount numeric(14, 2) not null default 0,
  area_id uuid,
  cost_code text,
  ref_id uuid,
  by_name text,
  created_at timestamptz not null default now()
);
create index if not exists contingency_log_project_idx on public.contingency_log (project_id, seq);

create table if not exists public.budget_views (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid(),
  owner_name text,
  name text not null check (length(btrim(name)) between 1 and 40),
  shared boolean not null default false,
  layout jsonb not null check (jsonb_typeof(layout) = 'array' and length(layout::text) < 5000),
  updated_at timestamptz not null default now()
);

alter table public.contingency_log enable row level security;
alter table public.budget_views enable row level security;
revoke all on public.contingency_log, public.budget_views from anon, authenticated;
grant select on public.contingency_log to authenticated;
grant select, insert, update, delete on public.budget_views to authenticated;
grant all on public.contingency_log, public.budget_views to service_role;
drop policy if exists contingency_log_select on public.contingency_log;
create policy contingency_log_select on public.contingency_log for select to authenticated using (public.draws_can(project_id, 'view'));
drop policy if exists budget_views_select on public.budget_views;
create policy budget_views_select on public.budget_views for select to authenticated using (public.is_active_staff() and (owner_id = auth.uid() or shared));
drop policy if exists budget_views_write on public.budget_views;
create policy budget_views_write on public.budget_views for all to authenticated using (owner_id = auth.uid()) with check (owner_id = auth.uid() and public.is_active_staff());

-- The contingency line always equals its log, so it can't be typed over.
create or replace function public.guard_contingency_line()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'DELETE' then
    if old.is_contingency then delete from public.contingency_log where project_id = old.project_id; end if;
    return old;
  end if;
  if (old.is_contingency or new.is_contingency) and (new.total_budget is distinct from old.total_budget or new.is_contingency is distinct from old.is_contingency)
     and coalesce(current_setting('app.contingency', true), '') <> 'on' then
    raise exception 'Contingency is changed from its own log, so every dollar has a reason.';
  end if;
  return new;
end $$;
drop trigger if exists budget_lines_guard_contingency on public.budget_lines;
create trigger budget_lines_guard_contingency before update or delete on public.budget_lines for each row execute function public.guard_contingency_line();

create or replace function public.budget_staff_name()
returns text language sql stable security definer set search_path = public as $$
  select coalesce((select coalesce(nullif(btrim(full_name), ''), username) from public.staff_users where auth_user_id = auth.uid() limit 1), 'Staff') $$;

-- Changing what the bank holds back changes the budget lines with it, until a draw has gone to the bank.
create or replace function public.apply_bank_retainage()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.bank_retainage_pct is not distinct from old.bank_retainage_pct then return new; end if;
  if exists (select 1 from public.draws where project_id = new.id and not is_opening_balance and status <> 'draft') then
    if old.bank_retainage_pct is not null then raise exception 'A draw already went to the bank, so what the bank holds back can''t change here. Change it on the budget lines that need it.'; end if;
    return new;
  end if;
  update public.budget_lines set retainage_pct = coalesce(new.bank_retainage_pct, 0), updated_at = now() where project_id = new.id and source in ('bid', 'vpo') and not is_contingency;
  return new;
end $$;
drop trigger if exists projects_bank_retainage on public.projects;
create trigger projects_bank_retainage after update on public.projects for each row execute function public.apply_bank_retainage();
revoke all on function public.apply_bank_retainage() from public, anon, authenticated;

create or replace function public.bank_retainage_set(p_project uuid, p_pct numeric)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.draws_can(p_project, 'manage_budget') then raise exception 'You don''t have permission to change the budget.'; end if;
  if p_pct is null or p_pct < 0 or p_pct > 100 then raise exception 'Enter a percent from 0 to 100.'; end if;
  update public.projects set bank_retainage_pct = round(p_pct, 2) where id = p_project;
end $$;
-- Read by staff who can see the budget but aren't on the project's team.
create or replace function public.bank_retainage(p_project uuid)
returns numeric language sql stable security definer set search_path = public as $$
  select bank_retainage_pct from public.projects where id = p_project and public.is_active_staff() $$;
revoke all on function public.bank_retainage(uuid) from public, anon;
grant execute on function public.bank_retainage(uuid) to authenticated;
revoke all on function public.bank_retainage_set(uuid, numeric) from public, anon;
grant execute on function public.bank_retainage_set(uuid, numeric) to authenticated;

-- Writes one log entry and moves the line to match. Only other functions here use it.
create or replace function public.contingency_post(p_project uuid, p_kind text, p_what text, p_amount numeric, p_area uuid default null, p_code text default null, p_ref uuid default null)
returns numeric language plpgsql security definer set search_path = public as $$
declare v_bal numeric;
begin
  insert into public.contingency_log (project_id, kind, what, amount, area_id, cost_code, ref_id, by_name)
  values (p_project, p_kind, left(p_what, 300), round(p_amount, 2), p_area, p_code, p_ref, public.budget_staff_name());
  select sum(amount) into v_bal from public.contingency_log where project_id = p_project;
  perform set_config('app.contingency', 'on', true);
  update public.budget_lines set total_budget = v_bal, updated_at = now() where project_id = p_project and is_contingency;
  perform set_config('app.contingency', '', true);
  return v_bal;
end $$;

-- What each cost code costs in one building: the accepted bid when there is one, our number until then.
-- (supabase-bid-sheet.sql has the newer version of this one, so it's left alone once that file has run.)
do $do$ begin if to_regclass('public.bid_way_picks') is null then
create or replace function public.budget_wanted(p_project uuid)
returns table (area_id uuid, cost_code text, our numeric, accepted numeric, vendor text, qty int)
language sql stable security definer set search_path = public as $$
  select a.id, l.cost_code, nullif(l.budget, 0), w.price, w.vendor, case when a.kind = 'building' then a.building_count else 1 end
    from public.bid_areas a
    join lateral (
      select b.cost_code, b.budget, b.winner_invite_id, b.reduction from public.bid_lines b where b.area_id = a.id
      union all
      select distinct on (c.code) c.code, null::numeric, null::uuid, null::numeric
        from public.bid_packages k cross join lateral unnest(k.cost_codes) c(code)
       where k.project_id = p_project and k.status = 'awarded' and a.id = any (k.area_ids)
         and not exists (select 1 from public.bid_lines b where b.area_id = a.id and b.cost_code = c.code)
    ) l on true
    left join lateral (
      select greatest(p.amount - coalesce(l.reduction, 0), 0) as price, i.company_name as vendor
        from public.bid_packages k
        join public.bid_invites i on i.package_id = k.id and i.status = 'awarded'
        join public.bid_invite_prices p on p.invite_id = i.id and p.area_id = a.id and p.cost_code = l.cost_code
       where k.project_id = p_project and k.status = 'awarded' and l.cost_code = any (k.cost_codes) and a.id = any (k.area_ids)
         and (l.winner_invite_id is null or l.winner_invite_id = i.id)
       order by (l.winner_invite_id = i.id) desc nulls last, k.awarded_at desc nulls last limit 1
    ) w on true
   where a.project_id = p_project and a.enabled and (a.kind <> 'building' or a.building_count > 0)
     and not exists (select 1 from public.bid_project_hidden_codes h where h.project_id = p_project and h.cost_code = l.cost_code and w.price is null);
$$;
end if; end $do$;

-- The parts of the project, for people who can see the budget but not the bids.
create or replace function public.budget_parts(p_project uuid)
returns setof public.bid_areas language sql stable security definer set search_path = public as $$
  select * from public.bid_areas where project_id = p_project and public.draws_can(p_project, 'view') order by sort_order $$;

create or replace function public.budget_building_labels(p_numbers text, p_qty int)
returns text[] language sql immutable as $$
  with n as (select array_agg(m[1]) as x from regexp_matches(coalesce(p_numbers, ''), '[^,;.\s]+', 'g') m)
  select case when cardinality(x) = p_qty then (select array_agg('Bldg ' || v order by o) from unnest(x) with ordinality u(v, o))
              when p_qty <= 1 then array['']
              else (select array_agg('Bldg #' || g order by g) from generate_series(1, p_qty) g) end from n $$;

-- Builds the budget from the bid sheet and keeps it current. Runs when Accounting opens.
create or replace function public.budget_sync_from_bids(p_project uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  a record; w record; v_label text; v_top uuid; v_sec uuid; v_line public.budget_lines; v_amount numeric; v_from text; v_order int := 0; v_locked boolean; v_cont boolean;
  v_added int := 0; v_updated int := 0; v_removed int := 0; v_ret numeric; v_keep uuid[] := '{}'; v_drawn numeric; v_me uuid;
begin
  -- Accepting a bid or adding a cost code updates the budget too, for people who can do those.
  if not (public.draws_can(p_project, 'manage_budget') or public.has_permission('bids.accept') or public.has_permission('budget.add_cost_code')) then return jsonb_build_object('skipped', 'permission'); end if;
  perform pg_advisory_xact_lock(hashtext('budget:' || p_project));
  if exists (select 1 from public.budget_lines where project_id = p_project and source = 'import') then return jsonb_build_object('skipped', 'import'); end if;
  create temp table if not exists _want (area_id uuid, cost_code text, our numeric, accepted numeric, vendor text, qty int) on commit drop;
  create temp table if not exists _moved (area_id uuid, cost_code text, diff numeric, why text) on commit drop; truncate _moved;
  truncate _want; insert into _want select * from public.budget_wanted(p_project) x where coalesce(x.accepted, x.our, 0) > 0;
  if not exists (select 1 from _want) and not exists (select 1 from public.budget_lines where project_id = p_project and source = 'bid') then return jsonb_build_object('skipped', 'no-bids'); end if;

  v_locked := exists (select 1 from public.draws where project_id = p_project and not is_opening_balance and status <> 'draft');
  v_cont := exists (select 1 from public.budget_lines where project_id = p_project and is_contingency);
  select coalesce(bank_retainage_pct, 0) into v_ret from public.projects where id = p_project;
  select id into v_me from public.staff_users where auth_user_id = auth.uid() limit 1;

  for a in select * from public.bid_areas where project_id = p_project and enabled and id in (select area_id from _want) order by case kind when 'building' then 0 when 'site_work' then 1 when 'hardscape' then 2 else 3 end, sort_order loop
    foreach v_label in array (case when a.kind = 'building' then public.budget_building_labels(a.building_numbers, greatest(a.building_count, 1)) else array[''] end) loop
      v_top := null;
      for w in select x.*, c.description, c.division_code, c.division_name from _want x join public.bid_cost_codes c on c.code = x.cost_code where x.area_id = a.id order by c.sort_order, c.code loop
        v_order := v_order + 1; v_amount := round(coalesce(w.accepted, w.our), 2); v_from := case when w.accepted is null then 'our' else 'bid' end;
        select * into v_line from public.budget_lines where project_id = p_project and bid_area_id = a.id and bid_building = v_label and bid_cost_code = w.cost_code;
        if found then
          v_keep := v_keep || v_line.id; v_amount := v_amount + v_line.vpo_total + v_line.bc_total;  -- VPOs and back charges stay on top of the price
          if v_line.total_budget <> v_amount then
            -- After a draw goes to the bank our own numbers are locked. An accepted bid still counts when contingency absorbs the difference.
            select coalesce(sum(equity_this_period + loan_this_period), 0) into v_drawn from public.draw_lines where budget_line_id = v_line.id;
            if (not v_locked or (v_from = 'bid' and v_cont)) and v_amount >= v_drawn then
              if v_from = 'bid' or v_line.price_from = 'bid' then
                insert into _moved values (a.id, w.cost_code, v_line.total_budget - v_amount, case when v_from <> 'bid' then ': the bid isn''t accepted anymore' when v_line.price_from = 'bid' then ': the accepted price changed' when v_line.total_budget > v_amount then ': the bid came in under our number' else ': the bid came in over our number' end);
              end if;
              update public.budget_lines set total_budget = v_amount, price_from = v_from, vendor_name = w.vendor, updated_at = now() where id = v_line.id; v_updated := v_updated + 1;
            end if;
          elsif (v_line.price_from, v_line.vendor_name) is distinct from (v_from, w.vendor) then
            update public.budget_lines set price_from = v_from, vendor_name = w.vendor where id = v_line.id;
          end if;
          continue;
        end if;
        if v_top is null then
          insert into public.budget_sections (project_id, name, cost_type, sort_order, bid_key)
          values (p_project, case when v_label = '' then a.name when v_label like 'Bldg #%' then a.name || ' – Building ' || substr(v_label, 7) else 'Building ' || substr(v_label, 6) end, 'hard', v_order, 'b:' || a.id || ':' || v_label)
          on conflict (project_id, bid_key) where bid_key is not null do update set bid_key = excluded.bid_key returning id into v_top;
        end if;
        insert into public.budget_sections (project_id, parent_id, name, cost_type, sort_order, bid_key)
        values (p_project, v_top, btrim(w.division_code || ' ' || w.division_name), 'hard', v_order, 'd:' || a.id || ':' || v_label || ':' || w.division_code)
        on conflict (project_id, bid_key) where bid_key is not null do update set bid_key = excluded.bid_key returning id into v_sec;
        insert into public.budget_lines (project_id, section_id, description, total_budget, equity_budget, retainage_pct, sort_order, source, bid_area_id, bid_building, bid_cost_code, price_from, vendor_name, created_by, created_by_name)
        values (p_project, v_sec, w.description, v_amount, 0, v_ret, v_order, 'bid', a.id, v_label, w.cost_code, v_from, w.vendor, v_me, public.budget_staff_name()) returning * into v_line;
        v_keep := v_keep || v_line.id; v_added := v_added + 1;
      end loop;
    end loop;
    -- Each part has one Miscellaneous line to tag small costs onto.
    if not exists (select 1 from public.budget_lines where project_id = p_project and bid_area_id = a.id and bid_cost_code = 'MISC') then
      insert into public.budget_sections (project_id, name, cost_type, sort_order, bid_key) values (p_project, a.name || ' – Miscellaneous', 'hard', 5000 + v_order, 'm:' || a.id)
      on conflict (project_id, bid_key) where bid_key is not null do update set bid_key = excluded.bid_key returning id into v_sec;
      insert into public.budget_lines (project_id, section_id, description, total_budget, sort_order, source, bid_area_id, bid_building, bid_cost_code, created_by, created_by_name)
      values (p_project, v_sec, 'Miscellaneous', 0, 5000 + v_order, 'bid', a.id, '', 'MISC', v_me, public.budget_staff_name());
    end if;
  end loop;

  if not v_locked then
    with gone as (delete from public.budget_lines l where l.project_id = p_project and l.source = 'bid' and l.bid_cost_code is distinct from 'MISC' and l.id <> all (v_keep)
      and not exists (select 1 from public.draw_lines d where d.budget_line_id = l.id) returning l.bid_area_id, l.bid_cost_code, l.total_budget),
    -- A code that contingency paid for gives its money back when it's taken off.
    back as (insert into _moved select g.bid_area_id, g.bid_cost_code, g.total_budget, ': taken off the job' from gone g
      where exists (select 1 from public.contingency_log c where c.project_id = p_project and c.area_id = g.bid_area_id and c.cost_code = g.bid_cost_code and c.kind = 'code') returning 1)
    select count(*) into v_removed from gone;
  end if;

  -- Contingency moves by exactly what the lines moved: a bid under our number gives money back, a bid over it takes some.
  -- So accepting a bid never changes the total hard cost.
  if v_cont then
    for w in select m.area_id, m.cost_code, m.why, sum(m.diff) as diff, c.description, ar.name as part from _moved m join public.bid_cost_codes c on c.code = m.cost_code left join public.bid_areas ar on ar.id = m.area_id
       group by 1, 2, 3, 5, 6, c.sort_order having sum(m.diff) <> 0 order by c.sort_order loop
      perform public.contingency_post(p_project, 'bid', w.cost_code || ' ' || w.description || coalesce(', ' || w.part, '') || w.why, w.diff, w.area_id, w.cost_code);
    end loop;
  end if;
  return jsonb_build_object('added', v_added, 'updated', v_updated, 'removed', v_removed, 'skipped', '');
end $$;

-- Set the contingency the first time, or point it at a contingency line the budget already has.
create or replace function public.contingency_start(p_project uuid, p_amount numeric, p_line uuid default null)
returns void language plpgsql security definer set search_path = public as $$
declare v_sec uuid; v_total numeric := round(p_amount, 2);
begin
  if not public.draws_can(p_project, 'manage_budget') then raise exception 'You don''t have permission to change the budget.'; end if;
  perform pg_advisory_xact_lock(hashtext('budget:' || p_project));
  if exists (select 1 from public.budget_lines where project_id = p_project and is_contingency) then raise exception 'This project already has contingency.'; end if;
  perform public.budget_sync_from_bids(p_project);
  perform set_config('app.contingency', 'on', true);
  if p_line is not null then
    update public.budget_lines set is_contingency = true where id = p_line and project_id = p_project returning total_budget into v_total;
    if not found then raise exception 'That budget line is gone. Reload the page.'; end if;
  else
    if v_total is null or v_total <= 0 then raise exception 'Enter the contingency amount.'; end if;
    insert into public.budget_sections (project_id, name, cost_type, sort_order, bid_key) values (p_project, 'Contingency', 'hard', 9000, 'contingency')
    on conflict (project_id, bid_key) where bid_key is not null do update set bid_key = excluded.bid_key returning id into v_sec;
    insert into public.budget_lines (project_id, section_id, description, total_budget, sort_order, source, is_contingency, created_by_name) values (p_project, v_sec, 'Hard cost contingency', v_total, 9000, 'manual', true, public.budget_staff_name());
  end if;
  perform set_config('app.contingency', '', true);
  delete from public.contingency_log where project_id = p_project;
  perform public.contingency_post(p_project, 'start', 'Start', v_total);
end $$;

create or replace function public.contingency_adjust(p_project uuid, p_balance numeric, p_why text)
returns numeric language plpgsql security definer set search_path = public as $$
declare v_now numeric;
begin
  if not public.draws_can(p_project, 'manage_budget') then raise exception 'You don''t have permission to change the budget.'; end if;
  if btrim(coalesce(p_why, '')) = '' then raise exception 'Say why it''s changing.'; end if;
  if p_balance is null or p_balance < 0 then raise exception 'Enter the new contingency amount.'; end if;
  perform pg_advisory_xact_lock(hashtext('budget:' || p_project));
  select total_budget into v_now from public.budget_lines where project_id = p_project and is_contingency;
  if v_now is null then raise exception 'Set the contingency first.'; end if;
  if round(p_balance, 2) = v_now then raise exception 'That''s already the amount.'; end if;
  return public.contingency_post(p_project, 'adjust', btrim(p_why), round(p_balance, 2) - v_now);
end $$;

-- Adds a cost code after the job is underway. The money comes from contingency, or the owner adds it.
create or replace function public.budget_add_code(p_project uuid, p_code text, p_area uuid, p_each numeric, p_why text, p_money text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare a public.bid_areas; c public.bid_cost_codes; v_total numeric; v_left numeric;
begin
  if not (public.has_permission('budget.add_cost_code') and public.draws_can(p_project, 'view')) then raise exception 'You don''t have permission to add a cost code.'; end if;
  perform pg_advisory_xact_lock(hashtext('budget:' || p_project));
  if exists (select 1 from public.budget_lines where project_id = p_project and source = 'import') then raise exception 'This budget came from a workbook. Add the line with Add other line.'; end if;
  select * into a from public.bid_areas where id = p_area and project_id = p_project and enabled;
  if a.id is null then raise exception 'Pick which part of the project it''s for.'; end if;
  select * into c from public.bid_cost_codes where code = p_code and active;
  if c.code is null then raise exception 'Pick a cost code.'; end if;
  if p_each is null or p_each <= 0 then raise exception 'Enter our number.'; end if;
  if btrim(coalesce(p_why, '')) = '' then raise exception 'Say why it''s needed.'; end if;
  if coalesce(p_money, '') not in ('contingency', 'owner') then raise exception 'Pick where the money comes from.'; end if;
  if exists (select 1 from public.budget_wanted(p_project) w where w.area_id = p_area and w.cost_code = p_code and coalesce(w.accepted, w.our, 0) > 0) then raise exception '% % is already in the budget for %.', c.code, c.description, a.name; end if;
  v_total := round(p_each, 2) * case when a.kind = 'building' then greatest(a.building_count, 1) else 1 end;
  if p_money = 'contingency' then
    select total_budget into v_left from public.budget_lines where project_id = p_project and is_contingency;
    if v_left is null then raise exception 'Set the contingency first, or pick "The owner adds money".'; end if;
    if v_left < v_total then raise exception 'Contingency only has $% left. This needs $%.', to_char(v_left, 'FM999,999,999,990.00'), to_char(v_total, 'FM999,999,999,990.00'); end if;
  end if;
  insert into public.bid_lines (project_id, area_id, cost_code, budget, notes, updated_by_name) values (p_project, p_area, p_code, round(p_each, 2), btrim(p_why), public.budget_staff_name())
  on conflict (area_id, cost_code) do update set budget = excluded.budget, notes = excluded.notes, updated_by_name = excluded.updated_by_name, updated_at = now();
  delete from public.bid_project_hidden_codes where project_id = p_project and cost_code = p_code;
  if to_regclass('public.project_cost_codes') is not null and c.vendor_tag_id is not null then
    insert into public.project_cost_codes (project_id, vendor_tag_id, cost_code, name, part, included, source, why)
    values (p_project, c.vendor_tag_id, c.code, c.description, a.kind, true, 'added', left('Added mid-project: ' || btrim(p_why), 120))
    on conflict (project_id, vendor_tag_id) do update set included = true, source = 'added', why = excluded.why;
  end if;
  if exists (select 1 from public.budget_lines where project_id = p_project and is_contingency) then
    perform public.contingency_post(p_project, case when p_money = 'owner' then 'owner' else 'code' end,
      'New code: ' || c.code || ' ' || c.description || ', ' || a.name || '. ' || btrim(p_why) || case when p_money = 'owner' then ' (the owner added $' || to_char(v_total, 'FM999,999,999,990.00') || ')' else '' end,
      case when p_money = 'owner' then 0 else -v_total end, p_area, p_code);
  end if;
  return public.budget_sync_from_bids(p_project) || jsonb_build_object('total', v_total);
end $$;

-- "Type Our Own Number" is its own switch.
create or replace function public.guard_own_number()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and (case when tg_op = 'INSERT' then new.budget is not null else new.budget is distinct from old.budget end)
     and not (public.has_permission('bids.own_number') or public.has_permission('budget.add_cost_code')) then raise exception 'You don''t have permission to change our number.'; end if;
  return new;
end $$;
drop trigger if exists bid_lines_guard_own_number on public.bid_lines;
create trigger bid_lines_guard_own_number before insert or update on public.bid_lines for each row execute function public.guard_own_number();

revoke all on function public.guard_own_number(), public.guard_contingency_line(), public.contingency_post(uuid, text, text, numeric, uuid, text, uuid), public.budget_wanted(uuid) from public, anon, authenticated;
revoke all on function public.budget_staff_name(), public.budget_parts(uuid), public.budget_sync_from_bids(uuid), public.contingency_start(uuid, numeric, uuid), public.contingency_adjust(uuid, numeric, text), public.budget_add_code(uuid, text, uuid, numeric, text, text) from public, anon;
grant execute on function public.budget_staff_name(), public.budget_parts(uuid), public.budget_sync_from_bids(uuid), public.contingency_start(uuid, numeric, uuid), public.contingency_adjust(uuid, numeric, text), public.budget_add_code(uuid, text, uuid, numeric, text, text) to authenticated;
notify pgrst, 'reload schema';

-- Check: should say yes for all three.
select to_regclass('public.contingency_log') is not null as contingency_log, to_regclass('public.budget_views') is not null as saved_views, to_regprocedure('public.budget_sync_from_bids(uuid)') is not null as budget_builder;
