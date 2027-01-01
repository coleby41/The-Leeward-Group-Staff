-- The new bid sheet: split a cost code by building type, send a bid back, turn-key or labor + material,
-- and a "Whole job" part for costs like portolets and trash.
-- Run after supabase-budget-and-contingency.sql. Safe to run again.

-- 1. Whole job costs get their own part, so they reach the budget like everything else.
do $$
declare c text;
begin
  for c in select conname from pg_constraint where conrelid = 'public.bid_areas'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%site_work%' loop
    execute format('alter table public.bid_areas drop constraint %I', c);
  end loop;
  alter table public.bid_areas add constraint bid_areas_kind_check check (kind in ('building', 'site_work', 'hardscape', 'amenities', 'general'));
end $$;

create or replace function public.ensure_whole_job_part(p_project uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_on boolean; v_id uuid;
begin
  v_on := exists (select 1 from public.project_cost_codes where project_id = p_project and included and source <> 'misc' and part = 'general')
    -- Projects from before the New Project questions go by which cost codes they show.
    or (not exists (select 1 from public.project_cost_codes where project_id = p_project) and exists (
      select 1 from public.bid_cost_codes c join public.cost_code_rules r on r.vendor_tag_id = c.vendor_tag_id and r.part = 'general' and not coalesce(r.is_misc, false)
       where c.active and not exists (select 1 from public.bid_project_hidden_codes h where h.project_id = p_project and h.cost_code = c.code)));
  update public.bid_areas set enabled = v_on where project_id = p_project and kind = 'general' and enabled is distinct from v_on;
  if v_on and not exists (select 1 from public.bid_areas where project_id = p_project and kind = 'general') then
    insert into public.bid_areas (project_id, kind, name, building_count, enabled, sort_order) values (p_project, 'general', 'Whole job', 1, true, 103);
  end if;
  select id into v_id from public.bid_areas where project_id = p_project and kind = 'general' and enabled;
  if v_id is null then return; end if;
  -- Invites that went out asking for one total now count under Whole job.
  insert into public.bid_invite_prices (invite_id, area_id, cost_code, amount)
  select i.id, v_id, k.cost_codes[1], i.bid_amount from public.bid_packages k join public.bid_invites i on i.package_id = k.id
   where k.project_id = p_project and cardinality(k.cost_codes) = 1 and coalesce(cardinality(k.area_ids), 0) = 0 and i.bid_amount > 0
     and exists (select 1 from public.bid_cost_codes c join public.cost_code_rules r on r.vendor_tag_id = c.vendor_tag_id where c.code = k.cost_codes[1] and r.part = 'general')
  on conflict (invite_id, area_id, cost_code) do nothing;
  update public.bid_packages k set area_ids = array[v_id] where k.project_id = p_project and cardinality(k.cost_codes) = 1 and coalesce(cardinality(k.area_ids), 0) = 0
     and exists (select 1 from public.bid_cost_codes c join public.cost_code_rules r on r.vendor_tag_id = c.vendor_tag_id where c.code = k.cost_codes[1] and r.part = 'general');
end $$;
create or replace function public.project_setup_whole_job()
returns trigger language plpgsql security definer set search_path = public as $$
begin if new.status = 'done' then perform public.ensure_whole_job_part(new.project_id); end if; return new; end $$;
drop trigger if exists project_setups_whole_job on public.project_setups;
create trigger project_setups_whole_job after insert or update on public.project_setups for each row execute function public.project_setup_whole_job();
select count(public.ensure_whole_job_part(x.project_id)::text) as projects_checked from (select distinct project_id from public.bid_areas) x;

-- 2. Sending a bid back.
alter table public.bid_invites add column if not exists sent_back_at timestamptz;
alter table public.bid_invites add column if not exists sent_back_note text;
alter table public.bid_invites add column if not exists sent_back_by_name text;

-- 3. Asking vendors if their price still works for just their part of a split.
create table if not exists public.bid_split_asks (
  id uuid primary key default gen_random_uuid(),
  round_id uuid not null,
  project_id uuid not null references public.projects(id) on delete cascade,
  package_id uuid not null references public.bid_packages(id) on delete cascade,
  invite_id uuid not null references public.bid_invites(id) on delete cascade,
  lines jsonb not null check (jsonb_typeof(lines) = 'array'),
  new_lines jsonb,
  status text not null default 'asked' check (status in ('asked', 'works', 'new_price', 'done', 'canceled')),
  trade text,
  way jsonb,
  note text,
  asked_by_name text,
  asked_at timestamptz not null default now(),
  answered_by_name text,
  answered_at timestamptz
);
create index if not exists bid_split_asks_project_idx on public.bid_split_asks (project_id, status);
create unique index if not exists bid_split_asks_one_live on public.bid_split_asks (invite_id) where status in ('asked', 'works', 'new_price');

-- 4. Priced both ways: which way we're buying it, for each part. Until someone picks, the budget uses turn-key.
create table if not exists public.bid_way_picks (
  project_id uuid not null references public.projects(id) on delete cascade,
  trade text not null,
  area_id uuid not null references public.bid_areas(id) on delete cascade,
  way text not null check (way in ('tk', 'lm')),
  picked_by_name text,
  picked_at timestamptz not null default now(),
  primary key (project_id, trade, area_id)
);

alter table public.bid_split_asks enable row level security;
alter table public.bid_way_picks enable row level security;
revoke all on public.bid_split_asks, public.bid_way_picks from anon, authenticated;
grant select on public.bid_split_asks, public.bid_way_picks to authenticated;
grant all on public.bid_split_asks, public.bid_way_picks to service_role;
drop policy if exists bid_split_asks_select on public.bid_split_asks;
create policy bid_split_asks_select on public.bid_split_asks for select to authenticated using (public.can_view_bid_invites() and public.can_see_project(project_id));
drop policy if exists bid_way_picks_select on public.bid_way_picks;
create policy bid_way_picks_select on public.bid_way_picks for select to authenticated using (public.can_see_project(project_id) and (public.can_view_bid_invites() or public.draws_can(project_id, 'view')));

-- 5. What each cost code costs in one building: the accepted bid when there is one, our number until then.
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
         -- No winner saved means one vendor won all of it. On a split, a part nobody won stays at our number.
         and (l.winner_invite_id = i.id or (l.winner_invite_id is null and not exists (
               select 1 from public.bid_lines o join public.bid_invites oi on oi.id = o.winner_invite_id where o.project_id = p_project and oi.package_id = k.id)))
       order by (l.winner_invite_id = i.id) desc nulls last, k.awarded_at desc nulls last limit 1
    ) w on true
   where a.project_id = p_project and a.enabled and (a.kind <> 'building' or a.building_count > 0)
     and not exists (select 1 from public.bid_project_hidden_codes h where h.project_id = p_project and h.cost_code = l.cost_code and w.price is null)
     -- Turn-key or labor + material, never both.
     and not exists (select 1 from public.project_cost_codes c left join public.bid_way_picks g on g.project_id = p_project and g.trade = c.both_ways and g.area_id = a.id
                      where c.project_id = p_project and c.cost_code = l.cost_code and c.included and c.both_ways is not null
                        and coalesce(g.way, 'tk') <> case when c.name ~* 'turn' then 'tk' else 'lm' end);
$$;

-- 6. Accepting bids. Checks everything first, then saves it all at once or not at all.
-- p_lines: [{package_id, invite_id, area_id, cost_code}]. p_way: {trade, picks: {area_id: "tk" | "lm"}}.
create or replace function public.bid_lines_checked(p_project uuid, p_lines jsonb, p_way jsonb)
returns table (package_id uuid, invite_id uuid, area_id uuid, cost_code text, amount numeric, qty int, company text)
language plpgsql security definer set search_path = public as $$
declare v jsonb; i public.bid_invites; k public.bid_packages; a public.bid_areas; v_price numeric; v_seen text[] := '{}'; v_key text; v_side text;
begin
  if jsonb_typeof(coalesce(p_lines, 'null')) <> 'array' or jsonb_array_length(p_lines) = 0 then raise exception 'Pick who gets the work.'; end if;
  for v in select * from jsonb_array_elements(p_lines) loop
    select * into k from public.bid_packages where id = (v->>'package_id')::uuid and project_id = p_project;
    if k.id is null then raise exception 'That bid invite is gone. Reload the page.'; end if;
    if k.status <> 'open' then raise exception '% was already accepted or closed.', k.name; end if;
    select * into i from public.bid_invites where id = (v->>'invite_id')::uuid and bid_invites.package_id = k.id;
    if i.id is null then raise exception 'That vendor isn''t on this cost code.'; end if;
    if i.status <> 'bid_received' then raise exception '% hasn''t sent a bid yet.', i.company_name; end if;
    if i.sent_back_at is not null then raise exception '%''s bid was sent back. Wait for the new one before accepting it.', i.company_name; end if;
    select * into a from public.bid_areas where id = (v->>'area_id')::uuid and project_id = p_project and id = any (k.area_ids);
    if a.id is null or not (v->>'cost_code') = any (k.cost_codes) then raise exception 'That part isn''t on this bid invite. Reload the page.'; end if;
    v_key := a.id || '|' || (v->>'cost_code');
    if v_key = any (v_seen) then raise exception 'Only one vendor can get % for %.', v->>'cost_code', a.name; end if;
    v_seen := v_seen || v_key;
    select p.amount into v_price from public.bid_invite_prices p where p.invite_id = i.id and p.area_id = a.id and p.cost_code = v->>'cost_code';
    if coalesce(v_price, 0) <= 0 then raise exception '% didn''t give a price for %.', i.company_name, a.name; end if;
    if p_way is not null then
      select case when c.name ~* 'turn' then 'tk' else 'lm' end into v_side from public.project_cost_codes c where c.project_id = p_project and c.cost_code = v->>'cost_code' and c.both_ways = p_way->>'trade' limit 1;
      if v_side is null or v_side is distinct from p_way->'picks'->>a.id::text then raise exception 'Those prices don''t match the way you picked. Reload the page.'; end if;
    end if;
    package_id := k.id; invite_id := i.id; area_id := a.id; cost_code := v->>'cost_code'; amount := v_price; qty := case when a.kind = 'building' then a.building_count else 1 end; company := i.company_name;
    return next;
  end loop;
end $$;

create or replace function public.bid_split_ask(p_project uuid, p_lines jsonb, p_way jsonb, p_by text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_round uuid := gen_random_uuid();
begin
  perform pg_advisory_xact_lock(hashtext('bids:' || p_project));
  if exists (select 1 from public.bid_split_asks s join public.bid_lines_checked(p_project, p_lines, p_way) c on c.package_id = s.package_id where s.status in ('asked', 'works', 'new_price')) then
    raise exception 'The vendors were already asked about this split.'; end if;
  insert into public.bid_split_asks (round_id, project_id, package_id, invite_id, lines, trade, way, asked_by_name)
  select v_round, p_project, c.package_id, c.invite_id, jsonb_agg(jsonb_build_object('area_id', c.area_id, 'cost_code', c.cost_code, 'amount', c.amount, 'qty', c.qty)), p_way->>'trade', p_way, p_by
    from public.bid_lines_checked(p_project, p_lines, p_way) c group by c.package_id, c.invite_id;
  return v_round;
end $$;

create or replace function public.bid_accept(p_project uuid, p_lines jsonb, p_round uuid, p_way jsonb, p_by text, p_dry boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_lines jsonb := p_lines; v_way jsonb := p_way; r record; v_pk uuid[]; v_closed uuid[] := '{}'; v_win jsonb; v_lose jsonb;
begin
  perform pg_advisory_xact_lock(hashtext('bids:' || p_project));
  if p_round is not null then
    perform 1 from public.bid_split_asks where round_id = p_round and project_id = p_project for update;
    if not found then raise exception 'That split is gone. Reload the page.'; end if;
    if exists (select 1 from public.bid_split_asks where round_id = p_round and status not in ('works', 'new_price')) then raise exception 'Wait until every vendor has answered.'; end if;
    select way into v_way from public.bid_split_asks where round_id = p_round limit 1;
    -- The price they confirmed is the price that counts.
    update public.bid_invite_prices p set amount = (l->>'amount')::numeric, updated_at = now()
      from public.bid_split_asks s cross join lateral jsonb_array_elements(coalesce(s.new_lines, s.lines)) l
     where s.round_id = p_round and p.invite_id = s.invite_id and p.area_id = (l->>'area_id')::uuid and p.cost_code = l->>'cost_code' and p.amount is distinct from (l->>'amount')::numeric;
    select jsonb_agg(jsonb_build_object('package_id', s.package_id, 'invite_id', s.invite_id, 'area_id', l->>'area_id', 'cost_code', l->>'cost_code')) into v_lines
      from public.bid_split_asks s cross join lateral jsonb_array_elements(s.lines) l where s.round_id = p_round;
  end if;

  create temp table if not exists _won (package_id uuid, invite_id uuid, area_id uuid, cost_code text, amount numeric, qty int, company text) on commit drop;
  truncate _won; insert into _won select * from public.bid_lines_checked(p_project, v_lines, v_way);
  select array_agg(distinct package_id) into v_pk from _won;
  if v_way is not null then
    -- A way nobody picked for any part is finished: nobody gets that work.
    select coalesce(array_agg(k.id), '{}') into v_closed from public.bid_packages k
     where k.project_id = p_project and k.status = 'open' and k.id <> all (v_pk)
       and exists (select 1 from public.project_cost_codes c where c.project_id = p_project and c.both_ways = v_way->>'trade' and c.cost_code = any (k.cost_codes)
         and not exists (select 1 from jsonb_each_text(v_way->'picks') x where x.value = case when c.name ~* 'turn' then 'tk' else 'lm' end));
  end if;
  select jsonb_agg(jsonb_build_object('invite_id', x.invite_id, 'amount', x.total)) into v_win from (select invite_id, sum(round(amount * qty, 2)) as total from _won group by invite_id) x;
  select coalesce(jsonb_agg(i.id), '[]') into v_lose from public.bid_invites i where i.package_id = any (v_pk || v_closed) and i.status = 'bid_received' and i.id not in (select invite_id from _won);
  if p_dry then return jsonb_build_object('winners', v_win, 'losers', v_lose); end if;

  update public.bid_invites i set status = 'awarded', awarded_amount = x.total, bid_amount = coalesce((select sum(round(p.amount * case when a.kind = 'building' then a.building_count else 1 end, 2)) from public.bid_invite_prices p join public.bid_areas a on a.id = p.area_id where p.invite_id = i.id), i.bid_amount)
    from (select invite_id, sum(round(amount * qty, 2)) as total from _won group by invite_id) x where i.id = x.invite_id;
  update public.bid_invites set status = 'not_selected', sent_back_at = null where id in (select (e #>> '{}')::uuid from jsonb_array_elements(v_lose) e);
  for r in select distinct on (w.package_id) w.package_id, w.invite_id from _won w join public.bid_invites i on i.id = w.invite_id order by w.package_id, i.awarded_amount desc loop
    update public.bid_packages set status = 'awarded', awarded_invite_id = r.invite_id, awarded_at = now(), awarded_by_name = p_by where id = r.package_id;
  end loop;
  update public.bid_packages set status = 'closed' where id = any (v_closed);
  insert into public.bid_lines (project_id, area_id, cost_code, winner_invite_id, updated_by_name) select p_project, area_id, cost_code, invite_id, p_by from _won
  on conflict (area_id, cost_code) do update set winner_invite_id = excluded.winner_invite_id, updated_by_name = excluded.updated_by_name, updated_at = now();
  if v_way is not null then
    insert into public.bid_way_picks (project_id, trade, area_id, way, picked_by_name) select p_project, v_way->>'trade', x.key::uuid, x.value, p_by from jsonb_each_text(v_way->'picks') x
    on conflict (project_id, trade, area_id) do update set way = excluded.way, picked_by_name = excluded.picked_by_name, picked_at = now();
  end if;
  update public.bid_split_asks set status = case when round_id = p_round then 'done' else 'canceled' end where package_id = any (v_pk || v_closed) and status in ('asked', 'works', 'new_price');
  return jsonb_build_object('winners', v_win, 'losers', v_lose);
end $$;

revoke all on function public.ensure_whole_job_part(uuid), public.project_setup_whole_job(), public.budget_wanted(uuid),
  public.bid_lines_checked(uuid, jsonb, jsonb), public.bid_split_ask(uuid, jsonb, jsonb, text), public.bid_accept(uuid, jsonb, uuid, jsonb, text, boolean) from public, anon, authenticated;
grant execute on function public.bid_split_ask(uuid, jsonb, jsonb, text), public.bid_accept(uuid, jsonb, uuid, jsonb, text, boolean) to service_role;
notify pgrst, 'reload schema';

-- Check: should be true for all three.
select to_regclass('public.bid_split_asks') is not null as splits, to_regclass('public.bid_way_picks') is not null as both_ways,
  exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'bid_invites' and column_name = 'sent_back_at') as send_back;
