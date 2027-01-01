-- Cost Codes page and the New Project questions.
-- Run supabase-cost-code-and-payment-permissions.sql first. Safe to run again: it never changes a link you edited.

create table if not exists public.new_project_questions (
  key text primary key check (key ~ '^[a-z_]{2,30}$'),
  label text not null,
  kind text not null default 'many' check (kind in ('one', 'many', 'stories', 'buy')),
  section text not null default 'The buildings',
  sort_order int not null default 0
);

create table if not exists public.new_project_answers (
  id uuid primary key default gen_random_uuid(),
  question_key text not null references public.new_project_questions(key) on delete cascade,
  label text not null check (length(btrim(label)) between 1 and 60),
  sort_order int not null default 0
);
create unique index if not exists new_project_answers_label_idx on public.new_project_answers (question_key, lower(btrim(label)));

create table if not exists public.cost_code_rules (
  vendor_tag_id uuid primary key references public.vendor_tags(id) on delete cascade,
  all_types boolean not null default false,
  building_types uuid[] not null default '{}',
  answer_id uuid references public.new_project_answers(id) on delete set null,
  part text not null default 'building' check (part in ('building', 'site_work', 'hardscape', 'amenities', 'general')),
  is_misc boolean not null default false,
  turned_off boolean not null default false,
  updated_at timestamptz not null default now(),
  updated_by uuid
);

alter table public.new_project_questions enable row level security;
alter table public.new_project_answers enable row level security;
alter table public.cost_code_rules enable row level security;
revoke all on public.new_project_questions, public.new_project_answers, public.cost_code_rules from anon, authenticated;
grant select on public.new_project_questions, public.new_project_answers, public.cost_code_rules to authenticated;
grant all on public.new_project_questions, public.new_project_answers, public.cost_code_rules to service_role;

do $$
declare t text;
begin
  foreach t in array array['new_project_questions', 'new_project_answers', 'cost_code_rules'] loop
    execute format('drop policy if exists %I on public.%I', t || '_select', t);
    execute format('create policy %I on public.%I for select to authenticated using (public.is_active_staff())', t || '_select', t);
  end loop;
end $$;

-- Projects that already use a cost code number.
create or replace function public.cost_code_projects(p_code text)
returns table (project_id uuid, project_name text)
language plpgsql stable security definer set search_path = public as $$
declare ids uuid[] := '{}'; more uuid[];
begin
  if not public.has_permission('cost_codes.view') then raise exception 'You don''t have permission to see cost codes.'; end if;
  if to_regclass('public.bid_lines') is not null then
    execute 'select array_agg(distinct l.project_id) from public.bid_lines l where l.cost_code = $1' into more using p_code; ids := ids || coalesce(more, '{}');
  end if;
  if to_regclass('public.bid_packages') is not null then
    execute 'select array_agg(distinct k.project_id) from public.bid_packages k where $1 = any (k.cost_codes)' into more using p_code; ids := ids || coalesce(more, '{}');
  end if;
  if to_regclass('public.po_lines') is not null and to_regclass('public.purchase_orders') is not null then
    execute 'select array_agg(distinct o.project_id) from public.po_lines l join public.purchase_orders o on o.id = l.po_id where l.cost_code = $1' into more using p_code; ids := ids || coalesce(more, '{}');
  end if;
  if to_regclass('public.project_cost_codes') is not null then
    execute 'select array_agg(distinct c.project_id) from public.project_cost_codes c where c.cost_code = $1' into more using p_code; ids := ids || coalesce(more, '{}');
  end if;
  return query select p.id, p.name::text from public.projects p where p.id = any (ids) order by p.name;
end $$;

-- Add or change a cost code. The Trade tag is the cost code, so both stay in step.
create or replace function public.cost_code_save(
  p_tag uuid, p_code text, p_name text, p_all_types boolean, p_types uuid[],
  p_question text, p_answer uuid, p_new_answer text, p_part text, p_misc boolean)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_code text := btrim(coalesce(p_code, '')); v_name text := btrim(coalesce(p_name, '')); v_trade uuid; v_tag uuid := p_tag;
  v_old_code text; v_old_name text; v_found boolean := false; v_twin text; v_answer uuid := p_answer; r public.cost_code_rules; v_types uuid[]; v_links_changed boolean; v_used text;
begin
  if v_code !~ '^[0-9]{4,5}$' then raise exception 'Enter a 4 or 5 digit number.'; end if;
  if v_name = '' then raise exception 'Enter a name.'; end if;
  if length(v_name) > 80 then raise exception 'Keep the name under 80 characters.'; end if;
  if coalesce(p_part, '') not in ('building', 'site_work', 'hardscape', 'amenities', 'general') then raise exception 'Pick where the cost goes.'; end if;
  perform pg_advisory_xact_lock(hashtext('cost_code_save'));

  select id into v_trade from public.vendor_tag_categories where lower(btrim(name)) = 'trade' limit 1;
  if v_trade is null then raise exception 'The Trade tag category is missing.'; end if;

  if p_tag is not null then
    select true, c.code, c.description into v_found, v_old_code, v_old_name
      from public.vendor_tags t left join lateral public.bid_code_from_tag(t.name) c on true
     where t.id = p_tag and t.category_id = v_trade;
    if not coalesce(v_found, false) then raise exception 'That cost code is gone. Reload the page.'; end if;
  end if;

  if p_tag is null or v_old_code is distinct from v_code then
    select t.name into v_twin from public.vendor_tags t cross join lateral public.bid_code_from_tag(t.name) c
     where t.category_id = v_trade and c.code = v_code and t.id is distinct from p_tag limit 1;
    if v_twin is not null then raise exception '% is already used by "%". Pick another number.', v_code, v_twin; end if;
  end if;

  if coalesce(p_misc, false) then v_answer := null;
  elsif coalesce(p_question, '') = '' then v_answer := null;
  elsif btrim(coalesce(p_new_answer, '')) <> '' then
    if not (public.has_permission('cost_codes.link') or (p_tag is null and public.has_permission('cost_codes.add'))) then raise exception 'You don''t have permission to change what brings a cost code in.'; end if;
    if p_question in ('frame', 'stories', 'buy') then raise exception 'That question can''t take a new answer.'; end if;
    select id into v_answer from public.new_project_answers where question_key = p_question and lower(btrim(label)) = lower(btrim(p_new_answer));
    if v_answer is null then
      insert into public.new_project_answers (question_key, label, sort_order)
      values (p_question, btrim(p_new_answer), (select coalesce(max(sort_order), 0) + 1 from public.new_project_answers where question_key = p_question)) returning id into v_answer;
    end if;
  else
    if not exists (select 1 from public.new_project_answers where id = v_answer and question_key = p_question) then raise exception 'Pick the answer that brings it in.'; end if;
  end if;

  select coalesce(array_agg(t.id order by t.id), '{}') into v_types from public.vendor_tags t
    join public.vendor_tag_categories c on c.id = t.category_id and lower(btrim(c.name)) like 'asset special%'
   where t.id = any (coalesce(p_types, '{}')) and not coalesce(p_all_types, false) and not coalesce(p_misc, false);

  if p_tag is null then
    if not public.has_permission('cost_codes.add') then raise exception 'You don''t have permission to add cost codes.'; end if;
    insert into public.vendor_tags (category_id, name) values (v_trade, v_code || ' - ' || v_name) returning id into v_tag;
  else
    if (v_old_code, v_old_name) is distinct from (v_code, v_name) then
      if not public.has_permission('cost_codes.edit') then raise exception 'You don''t have permission to change a cost code''s number or name.'; end if;
      -- Bids and POs are filed by number, so a number in use can't move to a new one.
      if v_old_code is not null and v_old_code <> v_code and exists (select 1 from public.bid_cost_codes b where b.code = v_old_code and b.vendor_tag_id = p_tag) then
        select string_agg(x.project_name, ', ') into v_used from (select project_name from public.cost_code_projects(v_old_code) limit 3) x;
        if v_used is not null then raise exception 'You can''t change number % because it''s used on %. Turn it off and add a new code instead.', v_old_code, v_used; end if;
      end if;
      update public.vendor_tags set name = v_code || ' - ' || v_name where id = p_tag;
    end if;
    select * into r from public.cost_code_rules where vendor_tag_id = p_tag;
    v_links_changed := not found or (r.all_types, r.building_types, r.answer_id, r.part, r.is_misc)
      is distinct from (coalesce(p_all_types, false) and not coalesce(p_misc, false), v_types, v_answer, p_part, coalesce(p_misc, false));
    if v_links_changed and not public.has_permission('cost_codes.link') then
      if r.vendor_tag_id is null then return v_tag; end if;
      raise exception 'You don''t have permission to change what brings a cost code in.';
    end if;
  end if;

  insert into public.cost_code_rules (vendor_tag_id, all_types, building_types, answer_id, part, is_misc, updated_at, updated_by)
  values (v_tag, coalesce(p_all_types, false) and not coalesce(p_misc, false), v_types, v_answer, p_part, coalesce(p_misc, false), now(), auth.uid())
  on conflict (vendor_tag_id) do update set all_types = excluded.all_types, building_types = excluded.building_types, answer_id = excluded.answer_id,
    part = excluded.part, is_misc = excluded.is_misc, updated_at = now(), updated_by = auth.uid();
  return v_tag;
end $$;

-- Turned off codes stay on projects that already have them. New projects don't get them.
create or replace function public.cost_code_turn_off(p_tag uuid, p_off boolean)
returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.has_permission('cost_codes.turn_off') then raise exception 'You don''t have permission to turn cost codes off.'; end if;
  if not exists (select 1 from public.vendor_tags t join public.vendor_tag_categories c on c.id = t.category_id and lower(btrim(c.name)) = 'trade' where t.id = p_tag) then
    raise exception 'That cost code is gone. Reload the page.'; end if;
  insert into public.cost_code_rules (vendor_tag_id, turned_off, updated_by) values (p_tag, coalesce(p_off, false), auth.uid())
  on conflict (vendor_tag_id) do update set turned_off = excluded.turned_off, updated_at = now(), updated_by = auth.uid();
end $$;

revoke all on function public.cost_code_projects(text), public.cost_code_turn_off(uuid, boolean),
  public.cost_code_save(uuid, text, text, boolean, uuid[], text, uuid, text, text, boolean) from public, anon;
grant execute on function public.cost_code_projects(text), public.cost_code_turn_off(uuid, boolean),
  public.cost_code_save(uuid, text, text, boolean, uuid[], text, uuid, text, text, boolean) to authenticated;

-- Numbered Trade tags are cost codes, so Manage Tags follows the cost code permissions too.
create or replace function public.guard_cost_code_tags()
returns trigger
language plpgsql security definer set search_path = public as $$
declare v_trade uuid; v_old boolean := false; v_new boolean := false;
begin
  if auth.uid() is null then return coalesce(new, old); end if;
  select id into v_trade from public.vendor_tag_categories where lower(btrim(name)) = 'trade' limit 1;
  if tg_op <> 'INSERT' then v_old := old.category_id = v_trade and exists (select 1 from public.bid_code_from_tag(old.name)); end if;
  if tg_op <> 'DELETE' then v_new := new.category_id = v_trade and exists (select 1 from public.bid_code_from_tag(new.name)); end if;
  if tg_op = 'DELETE' then
    if v_old and not public.has_permission('cost_codes.turn_off') then raise exception 'This tag is a cost code. You don''t have permission to remove cost codes.'; end if;
    return old;
  end if;
  if v_new and not v_old and not public.has_permission('cost_codes.add') then raise exception 'A Trade tag with a number is a cost code. You don''t have permission to add cost codes.'; end if;
  if v_old and (new.name, new.category_id) is distinct from (old.name, old.category_id) and not public.has_permission('cost_codes.edit') then
    raise exception 'This tag is a cost code. You don''t have permission to change cost codes.'; end if;
  return new;
end $$;
revoke all on function public.guard_cost_code_tags() from public, anon, authenticated;
drop trigger if exists vendor_tags_guard_cost_codes on public.vendor_tags;
create trigger vendor_tags_guard_cost_codes before insert or update or delete on public.vendor_tags
  for each row execute function public.guard_cost_code_tags();

-- New Project questions: each project's answers and its own copy of the cost codes.
create table if not exists public.project_setups (
  project_id uuid primary key references public.projects(id) on delete cascade,
  building_type_id uuid,
  building_type text,
  answers jsonb not null default '{}',
  status text not null default 'draft' check (status in ('draft', 'done')),
  updated_at timestamptz not null default now(),
  updated_by uuid
);

create table if not exists public.project_cost_codes (
  project_id uuid not null references public.projects(id) on delete cascade,
  vendor_tag_id uuid not null,
  cost_code text not null,
  name text not null,
  part text not null check (part in ('building', 'site_work', 'hardscape', 'amenities', 'general')),
  included boolean not null default true,
  source text not null default 'rule' check (source in ('rule', 'added', 'removed', 'owner', 'misc')),
  both_ways text,
  why text,
  created_at timestamptz not null default now(),
  primary key (project_id, vendor_tag_id)
);
create index if not exists project_cost_codes_code_idx on public.project_cost_codes (cost_code);

alter table public.project_setups enable row level security;
alter table public.project_cost_codes enable row level security;
revoke all on public.project_setups, public.project_cost_codes from anon, authenticated;
grant select on public.project_setups, public.project_cost_codes to authenticated;
grant all on public.project_setups, public.project_cost_codes to service_role;
do $$
declare t text;
begin
  foreach t in array array['project_setups', 'project_cost_codes'] loop
    execute format('drop policy if exists %I on public.%I', t || '_select', t);
    execute format('create policy %I on public.%I for select to authenticated using (public.is_active_staff() and public.can_see_project(project_id))', t || '_select', t);
    if to_regprocedure('public.block_archived_project_writes()') is not null then
      execute format('drop trigger if exists zz_archived_readonly on public.%I', t);
      execute format('create trigger zz_archived_readonly before insert or update or delete on public.%I for each row execute function public.block_archived_project_writes()', t);
    end if;
  end loop;
end $$;

-- True once bids, prices or budgets exist. After that, buildings and codes are changed on the Bids page.
create or replace function public.project_bids_started(p_project uuid)
returns boolean
language sql stable security definer set search_path = public as $$
  select public.can_see_project(p_project) and (
    exists (select 1 from public.bid_packages where project_id = p_project)
    or exists (select 1 from public.bid_lines where project_id = p_project));
$$;

create or replace function public.project_setup_save(p_project uuid, p_type uuid, p_answers jsonb, p_buildings jsonb, p_codes jsonb, p_done boolean)
returns void
language plpgsql security definer set search_path = public as $$
declare v_type text; v_trade uuid; b jsonb; i int := 0; v_keep uuid[] := '{}'; v_id uuid; v_nums text[]; v_all text[] := '{}'; v_dup text; k record; v_on boolean;
begin
  if not (public.has_permission('projects.create') or public.has_permission('projects.edit')) then raise exception 'You don''t have permission to set up projects.'; end if;
  if p_project is null or not exists (select 1 from public.projects where id = p_project) or not public.can_see_project(p_project) then raise exception 'That project wasn''t found.'; end if;
  perform 1 from public.projects where id = p_project for update;
  if public.project_bids_started(p_project) then raise exception 'Bids have started on this project. Change its buildings and cost codes on the Bids page.'; end if;
  if jsonb_typeof(coalesce(p_answers, '{}')) <> 'object' or length(p_answers::text) > 60000 then raise exception 'Those answers couldn''t be read.'; end if;

  select t.name into v_type from public.vendor_tags t join public.vendor_tag_categories c on c.id = t.category_id and lower(btrim(c.name)) like 'asset special%' where t.id = p_type;
  if coalesce(p_done, false) and v_type is null then raise exception 'Pick what we''re building.'; end if;

  if not coalesce(p_done, false) then
    insert into public.project_setups (project_id, building_type_id, building_type, answers, status, updated_by) values (p_project, p_type, v_type, p_answers, 'draft', auth.uid())
    on conflict (project_id) do update set answers = excluded.answers, building_type_id = excluded.building_type_id, building_type = excluded.building_type, updated_at = now(), updated_by = auth.uid(), status = 'draft';
    return;
  end if;

  if jsonb_typeof(coalesce(p_buildings, 'null')) <> 'array' or jsonb_array_length(p_buildings) = 0 then raise exception 'Add at least one building type.'; end if;
  for b in select * from jsonb_array_elements(p_buildings) loop
    if btrim(coalesce(b->>'name', '')) = '' then raise exception 'Every building type needs a name.'; end if;
    select array_agg(x[1]) into v_nums from regexp_matches(coalesce(b->>'numbers', ''), '[A-Za-z0-9]+', 'g') x;
    if v_nums is null then raise exception '% needs its building numbers.', b->>'name'; end if;
    v_all := v_all || v_nums;
  end loop;
  select upper(x) into v_dup from unnest(v_all) x group by upper(x) having count(*) > 1 limit 1;
  if v_dup is not null then raise exception 'Building % is listed more than once.', v_dup; end if;

  select id into v_trade from public.vendor_tag_categories where lower(btrim(name)) = 'trade' limit 1;
  if jsonb_typeof(coalesce(p_codes, 'null')) <> 'array' then raise exception 'The cost codes couldn''t be read.'; end if;

  delete from public.project_cost_codes where project_id = p_project;
  insert into public.project_cost_codes (project_id, vendor_tag_id, cost_code, name, part, included, source, both_ways, why)
  select p_project, t.id, n.code, coalesce(n.description, n.code), coalesce(r.part, 'building'),
         case when coalesce(r.is_misc, false) then true else coalesce((x.v->>'included')::boolean, false) end,
         case when coalesce(r.is_misc, false) then 'misc' when x.v->>'source' in ('rule', 'added', 'removed', 'owner') then x.v->>'source' else 'rule' end,
         left(x.v->>'both', 40), left(x.v->>'why', 120)
    from public.vendor_tags t
    cross join lateral public.bid_code_from_tag(t.name) n
    left join public.cost_code_rules r on r.vendor_tag_id = t.id
    left join lateral (select e as v from jsonb_array_elements(p_codes) e where e->>'tag' = t.id::text limit 1) x on true
   where t.category_id = v_trade and (x.v is not null or (coalesce(r.is_misc, false) and not r.turned_off));

  if not exists (select 1 from public.project_cost_codes where project_id = p_project and included and source <> 'misc') then raise exception 'Pick at least one cost code.'; end if;
  select cost_code into v_dup from public.project_cost_codes where project_id = p_project and included group by cost_code having count(*) > 1 limit 1;
  if v_dup is not null then raise exception 'Two cost codes on this project share number %. Give one of them a new number on the Cost Codes page first.', v_dup; end if;

  -- Buildings and site sections used by Bids and the Budget.
  for b in select * from jsonb_array_elements(p_buildings) loop
    select array_agg(x[1]) into v_nums from regexp_matches(b->>'numbers', '[A-Za-z0-9]+', 'g') x;
    v_id := null;
    if coalesce(b->>'id', '') <> '' then
      update public.bid_areas set name = left(btrim(b->>'name'), 80), building_count = cardinality(v_nums), building_numbers = array_to_string(v_nums, ', '), enabled = true, sort_order = i
       where id = (b->>'id')::uuid and project_id = p_project and kind = 'building' returning id into v_id;
    end if;
    if v_id is null then
      insert into public.bid_areas (project_id, kind, name, building_count, building_numbers, enabled, sort_order)
      values (p_project, 'building', left(btrim(b->>'name'), 80), cardinality(v_nums), array_to_string(v_nums, ', '), true, i) returning id into v_id;
    end if;
    v_keep := v_keep || v_id; i := i + 1;
  end loop;
  delete from public.bid_areas where project_id = p_project and kind = 'building' and id <> all (v_keep);
  for k in select * from (values ('site_work', 'Site Work', 100), ('hardscape', 'Hardscape & Landscape', 101), ('amenities', 'Amenities', 102)) s(kind, name, pos) loop
    v_on := exists (select 1 from public.project_cost_codes where project_id = p_project and included and source <> 'misc' and part = k.kind);
    update public.bid_areas set enabled = v_on where project_id = p_project and kind = k.kind;
    if not found and v_on then insert into public.bid_areas (project_id, kind, name, building_count, enabled, sort_order) values (p_project, k.kind, k.name, 1, true, k.pos); end if;
  end loop;

  -- The Bids page only shows this project's cost codes.
  delete from public.bid_project_hidden_codes where project_id = p_project;
  insert into public.bid_project_hidden_codes (project_id, cost_code, hidden_by_name)
  select p_project, c.code, 'New project setup' from public.bid_cost_codes c
   where c.active and not exists (select 1 from public.project_cost_codes p where p.project_id = p_project and p.cost_code = c.code and p.included and p.source <> 'misc');

  insert into public.project_setups (project_id, building_type_id, building_type, answers, status, updated_by) values (p_project, p_type, v_type, p_answers, 'done', auth.uid())
  on conflict (project_id) do update set answers = excluded.answers, building_type_id = excluded.building_type_id, building_type = excluded.building_type, status = 'done', updated_at = now(), updated_by = auth.uid();
end $$;

revoke all on function public.project_bids_started(uuid), public.project_setup_save(uuid, uuid, jsonb, jsonb, jsonb, boolean) from public, anon;
grant execute on function public.project_bids_started(uuid), public.project_setup_save(uuid, uuid, jsonb, jsonb, jsonb, boolean) to authenticated;

insert into public.new_project_questions (key, label, kind, section, sort_order) values
  ('frame', 'Wood frame or steel?', 'one', 'The buildings', 1),
  ('stories', 'How many stories? Is there an elevator?', 'stories', 'The buildings', 2),
  ('porch', 'Any porches or breezeways?', 'many', 'The buildings', 3),
  ('outside', 'What is on the outside?', 'many', 'The buildings', 4),
  ('buy', 'How are we buying these?', 'buy', 'The buildings', 5),
  ('alarm', 'Fire alarm or security system?', 'many', 'The buildings', 6),
  ('site', 'Which site work are we doing?', 'many', 'The site', 7),
  ('hard', 'Paving, fencing, gates or sidewalks?', 'many', 'The site', 8),
  ('extra', 'Which extras?', 'many', 'The site', 9),
  ('job', 'Does the jobsite need any of these?', 'many', 'The job', 10)
on conflict (key) do nothing;

insert into public.new_project_answers (question_key, label, sort_order) values
  ('frame', 'Wood frame', 1),
  ('frame', 'Steel building', 2),
  ('stories', 'More than one story', 1),
  ('stories', 'Elevator', 2),
  ('porch', 'Porches', 1),
  ('porch', 'Breezeways', 2),
  ('outside', 'Brick', 1),
  ('outside', 'Block', 2),
  ('outside', 'Stone', 3),
  ('outside', 'Siding', 4),
  ('buy', 'Plumbing: turn-key', 1),
  ('buy', 'Plumbing: labor + material', 2),
  ('buy', 'Flooring: turn-key', 3),
  ('buy', 'Flooring: labor + material', 4),
  ('buy', 'Interior Trim: turn-key', 5),
  ('buy', 'Interior Trim: labor + material', 6),
  ('buy', 'Cabinets: turn-key', 7),
  ('buy', 'Cabinets: labor + material', 8),
  ('alarm', 'Fire alarm', 1),
  ('alarm', 'Security system', 2),
  ('site', 'Erosion control', 1),
  ('site', 'Grading', 2),
  ('site', 'Storm drain', 3),
  ('site', 'Water', 4),
  ('site', 'Sewer', 5),
  ('hard', 'Paving', 1),
  ('hard', 'Fencing', 2),
  ('hard', 'Gates', 3),
  ('hard', 'Sidewalks', 4),
  ('extra', 'Pool deck', 1),
  ('extra', 'Dog wash', 2),
  ('extra', 'Mailboxes', 3),
  ('extra', 'Rent drop box', 4),
  ('extra', 'Trash compactor', 5),
  ('extra', 'Electrical corral', 6),
  ('extra', 'Flag pole', 7),
  ('extra', 'Furnishings', 8),
  ('job', 'Security', 1),
  ('job', 'Temporary storage', 2),
  ('job', 'Generator', 3),
  ('stories', 'Wood frame, more than one story', 3)
on conflict do nothing;

-- Starting links, matched to your Trade tags by number (and by name where a number is used twice).
with seed (code, pat, types, question, answer, part, misc) as (values
  ('1001', null, null, null, null, 'general', false),
  ('1002', null, null, null, null, 'general', false),
  ('1003', null, null, null, null, 'general', false),
  ('1004', null, null, null, null, 'general', false),
  ('1005', null, null, null, null, 'general', false),
  ('1006', null, null, null, null, 'general', false),
  ('1007', null, null, null, null, 'general', false),
  ('1008', null, null, null, null, 'general', false),
  ('1009', null, null, null, null, 'general', false),
  ('1010', null, null, null, null, 'general', false),
  ('1011', null, null, null, null, 'general', false),
  ('1012', null, null, null, null, 'general', false),
  ('1013', null, null, null, null, 'general', false),
  ('1014', null, null, 'job', 'Security', 'general', false),
  ('1015', null, null, null, null, 'general', false),
  ('1016', null, null, null, null, 'general', false),
  ('1017', null, null, null, null, 'general', false),
  ('1018', null, null, 'job', 'Temporary storage', 'general', false),
  ('1019', null, null, null, null, 'general', true),
  ('2001', '%fenc%', null, 'hard', 'Fencing', 'hardscape', false),
  ('2002', '%erosion%', null, 'site', 'Erosion control', 'site_work', false),
  ('2003', null, null, 'site', 'Grading', 'site_work', false),
  ('2004', null, null, 'site', 'Storm drain', 'site_work', false),
  ('2005', null, null, 'hard', 'Paving', 'hardscape', false),
  ('2006', null, null, 'site', 'Water', 'site_work', false),
  ('2007', null, null, 'site', 'Sewer', 'site_work', false),
  ('2008', '%sidewalk%', null, 'hard', 'Sidewalks', 'hardscape', false),
  ('3001', null, null, null, null, 'building', false),
  ('3002', null, null, null, null, 'building', false),
  ('3003', null, null, 'extra', 'Pool deck', 'amenities', false),
  ('3004', null, null, null, null, 'building', false),
  ('3005', null, null, null, null, 'building', true),
  ('4001', null, null, 'outside', 'Brick', 'building', false),
  ('4002', null, null, 'outside', 'Block', 'building', false),
  ('4003', null, null, 'outside', 'Stone', 'building', false),
  ('4004', null, null, null, null, 'building', true),
  ('5001', null, null, 'stories', 'More than one story', 'building', false),
  ('5002', null, null, 'stories', 'More than one story', 'building', false),
  ('5003', null, null, 'hard', 'Gates', 'hardscape', false),
  ('5004', null, null, 'extra', 'Dog wash', 'amenities', false),
  ('5005', null, null, 'extra', 'Trash compactor', 'amenities', false),
  ('5006', null, null, 'extra', 'Electrical corral', 'amenities', false),
  ('5007', null, null, null, null, 'building', true),
  ('5008', null, null, 'frame', 'Steel building', 'building', false),
  ('5009', null, null, 'frame', 'Steel building', 'building', false),
  ('6001', null, null, 'frame', 'Wood frame', 'building', false),
  ('6002', null, null, 'frame', 'Wood frame', 'building', false),
  ('6004', null, null, 'frame', 'Wood frame', 'building', false),
  ('6005', null, null, 'frame', 'Wood frame', 'building', false),
  ('6006', null, null, 'frame', 'Wood frame', 'building', false),
  ('6007', null, null, 'stories', 'Wood frame, more than one story', 'building', false),
  ('6011', null, null, 'frame', 'Wood frame', 'building', false),
  ('6012', null, null, 'outside', 'Siding', 'building', false),
  ('6013', null, null, 'porch', 'Porches', 'building', false),
  ('6014', null, null, null, null, 'building', true),
  ('7001', null, null, null, null, 'building', false),
  ('7002', null, null, null, null, 'building', false),
  ('7003', null, null, null, null, 'building', false),
  ('7004', null, null, null, null, 'building', true),
  ('8001', null, null, null, null, 'building', false),
  ('8002', null, null, null, null, 'building', false),
  ('8003', null, null, null, null, 'building', false),
  ('8004', null, null, null, null, 'building', false),
  ('8005', null, null, null, null, 'building', false),
  ('8006', null, '{1,2}'::int[], null, null, 'building', false),
  ('8007', null, '{1}'::int[], null, null, 'building', false),
  ('8008', null, null, 'frame', 'Wood frame', 'building', false),
  ('8009', null, null, 'frame', 'Wood frame', 'building', false),
  ('8010', null, '{1,2}'::int[], null, null, 'building', false),
  ('8011', null, null, null, null, 'building', true),
  ('9001', null, null, null, null, 'building', false),
  ('9002', null, null, 'porch', 'Breezeways', 'building', false),
  ('9003', null, '{1,2}'::int[], null, null, 'building', false),
  ('9004', null, null, null, null, 'building', false),
  ('9005', null, null, null, null, 'building', false),
  ('9006', null, '{3,4}'::int[], null, null, 'building', false),
  ('9007', null, '{3,4}'::int[], null, null, 'building', false),
  ('9008', null, null, 'buy', 'Flooring: turn-key', 'building', false),
  ('9009', null, null, 'buy', 'Interior Trim: turn-key', 'building', false),
  ('9010', null, null, 'buy', 'Interior Trim: labor + material', 'building', false),
  ('9011', null, null, 'buy', 'Interior Trim: labor + material', 'building', false),
  ('9012', null, '{3,4}'::int[], 'buy', 'Cabinets: turn-key', 'building', false),
  ('9013', null, '{3,4}'::int[], 'buy', 'Cabinets: labor + material', 'building', false),
  ('9014', null, '{3,4}'::int[], 'buy', 'Cabinets: labor + material', 'building', false),
  ('9015', null, '{3,4}'::int[], null, null, 'building', false),
  ('9016', null, '{3,4}'::int[], null, null, 'building', false),
  ('9017', null, '{3,4}'::int[], null, null, 'building', false),
  ('9018', null, '{3,4}'::int[], null, null, 'building', false),
  ('9019', null, '{3,4}'::int[], null, null, 'building', false),
  ('9020', null, '{3,4}'::int[], null, null, 'building', false),
  ('9021', null, null, null, null, 'building', false),
  ('9022', null, null, null, null, 'building', false),
  ('9023', null, null, null, null, 'building', false),
  ('9024', null, null, null, null, 'building', false),
  ('9025', null, null, 'buy', 'Flooring: labor + material', 'building', false),
  ('9026', null, null, 'buy', 'Flooring: labor + material', 'building', false),
  ('9027', null, null, null, null, 'building', true),
  ('10001', null, '{1}'::int[], null, null, 'building', false),
  ('10002', null, null, 'extra', 'Flag pole', 'amenities', false),
  ('10003', null, null, 'extra', 'Mailboxes', 'amenities', false),
  ('10004', null, null, 'extra', 'Rent drop box', 'amenities', false),
  ('10005', null, null, 'extra', 'Dog wash', 'amenities', false),
  ('10006', null, null, null, null, 'building', false),
  ('10007', null, '{1,2}'::int[], null, null, 'building', false),
  ('10008', null, null, null, null, 'building', false),
  ('10009', null, null, null, null, 'building', false),
  ('10010', null, null, null, null, 'building', true),
  ('11001', null, null, null, null, 'general', false),
  ('11002', null, null, 'job', 'Generator', 'general', false),
  ('11003', null, null, null, null, 'general', false),
  ('11004', null, null, null, null, 'general', true),
  ('11005', null, null, 'stories', 'Elevator', 'building', false),
  ('12001', null, '{3,4}'::int[], null, null, 'building', false),
  ('12002', null, null, 'extra', 'Furnishings', 'amenities', false),
  ('12004', null, null, null, null, 'building', true),
  ('22001', '%turn%', null, 'buy', 'Plumbing: turn-key', 'building', false),
  ('22002', '%labor%', null, 'buy', 'Plumbing: labor + material', 'building', false),
  ('22003', '%material%', null, 'buy', 'Plumbing: labor + material', 'building', false),
  ('23001', null, null, null, null, 'building', false),
  ('24001', null, null, null, null, 'building', false),
  ('24002', null, null, null, null, 'building', false),
  ('24003', null, null, 'alarm', 'Security system', 'building', false),
  ('24004', null, null, 'alarm', 'Fire alarm', 'building', false),
  ('24005', null, null, null, null, 'building', false),
  ('2001', '%sidewalk%', null, 'hard', 'Sidewalks', 'hardscape', false),
  ('2002', '%fenc%', null, 'hard', 'Fencing', 'hardscape', false),
  ('22001', '%labor%', null, 'buy', 'Plumbing: labor + material', 'building', false),
  ('22001', '%material%', null, 'buy', 'Plumbing: labor + material', 'building', false),
  ('22002', '%material%', null, 'buy', 'Plumbing: labor + material', 'building', false),
  ('22003', '%labor%', null, 'buy', 'Plumbing: labor + material', 'building', false)
), kinds as (
  select array_agg(t.id) filter (where t.name ilike 'flex%space%') as a, array_agg(t.id) filter (where t.name ilike 'general construction%') as b,
         array_agg(t.id) filter (where t.name ilike 'multi%family%') as c, array_agg(t.id) filter (where t.name ilike 'residential%') as d
    from public.vendor_tags t join public.vendor_tag_categories k on k.id = t.category_id and lower(btrim(k.name)) like 'asset special%'
)
insert into public.cost_code_rules (vendor_tag_id, all_types, building_types, answer_id, part, is_misc)
select distinct on (t.id) t.id, s.types is null and not s.misc,
       case when s.types is null then '{}'::uuid[] else (select coalesce(array_agg(x order by x), '{}') from unnest(
         case when 1 = any (s.types) then kinds.a else '{}' end || case when 2 = any (s.types) then kinds.b else '{}' end ||
         case when 3 = any (s.types) then kinds.c else '{}' end || case when 4 = any (s.types) then kinds.d else '{}' end) x where x is not null) end,
       a.id, s.part, s.misc
from public.vendor_tags t
join public.vendor_tag_categories c on c.id = t.category_id and lower(btrim(c.name)) = 'trade'
cross join lateral public.bid_code_from_tag(t.name) n
join seed s on s.code = n.code and (s.pat is null or t.name ilike s.pat)
cross join kinds
left join public.new_project_answers a on a.question_key = s.question and a.label = s.answer
order by t.id, (s.pat is null)
on conflict (vendor_tag_id) do nothing;

update public.permissions set description = regexp_replace(description, ' Takes effect when (that|the Cost Codes) page goes live\.$', '') where key like 'cost\_codes.%';

-- Check 1: your Trade tags, how many are linked, and how many still aren't.
select count(*) as trade_tags, count(r.vendor_tag_id) as linked, count(*) - count(r.vendor_tag_id) as not_linked
from public.vendor_tags t
join public.vendor_tag_categories c on c.id = t.category_id and lower(btrim(c.name)) = 'trade'
left join public.cost_code_rules r on r.vendor_tag_id = t.id;
