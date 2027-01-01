-- Delete a cost code, and delete a category by moving its codes to another one.
-- Run after supabase-cost-code-categories.sql. Safe to run again.

-- The new switch on Workgroups. Groups that can turn codes off start with it.
do $$
begin
  if not exists (select 1 from public.permissions where key = 'cost_codes.delete') then
    insert into public.permissions (key, category, page_label, label, description, governed_by, sort_order) values
      ('cost_codes.delete', 'Cost Codes', 'Cost Codes', 'Delete Cost Codes', 'Delete a cost code that no project uses. It comes off every vendor too.', 'workgroup', 206);
    insert into public.workgroup_permissions (workgroup_id, permission_key)
    select workgroup_id, 'cost_codes.delete' from public.workgroup_permissions where permission_key = 'cost_codes.turn_off'
    on conflict (workgroup_id, permission_key) do nothing;
  end if;
end $$;

-- Deletes a cost code no project uses. If two codes share a number, the other one keeps that number's bids.
create or replace function public.cost_code_delete(p_tag uuid)
returns void
language plpgsql security definer set search_path = public as $$
declare v_trade uuid; v_code text; v_twin boolean; ids uuid[] := '{}'; more uuid[]; v_names text; v_count int; s record;
begin
  if not public.has_permission('cost_codes.delete') then raise exception 'You don''t have permission to delete cost codes.'; end if;
  perform pg_advisory_xact_lock(hashtext('cost_code_save'));
  select id into v_trade from public.vendor_tag_categories where lower(btrim(name)) = 'trade' limit 1;
  select c.code into v_code from public.vendor_tags t cross join lateral public.bid_code_from_tag(t.name) c where t.id = p_tag and t.category_id = v_trade for update of t;
  if v_code is null then raise exception 'That cost code is gone. Reload the page.'; end if;
  v_twin := exists (select 1 from public.vendor_tags t cross join lateral public.bid_code_from_tag(t.name) c where t.category_id = v_trade and t.id <> p_tag and c.code = v_code);

  select coalesce(array_agg(distinct project_id), '{}') into ids from public.project_cost_codes where vendor_tag_id = p_tag and included;
  if not v_twin then
    for s in select * from (values
      ('bid_lines', 'cost_code', 'select array_agg(distinct project_id) from public.bid_lines where cost_code = $1'),
      ('bid_packages', 'cost_codes', 'select array_agg(distinct project_id) from public.bid_packages where $1 = any (cost_codes)'),
      ('budget_lines', 'bid_cost_code', 'select array_agg(distinct project_id) from public.budget_lines where bid_cost_code = $1'),
      ('po_lines', 'cost_code', 'select array_agg(distinct o.project_id) from public.po_lines l join public.purchase_orders o on o.id = l.po_id where l.cost_code = $1')
    ) v(tbl, col, q) loop
      if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = s.tbl and column_name = s.col) then
        execute s.q into more using v_code; ids := ids || coalesce(more, '{}');
      end if;
    end loop;
  end if;
  select count(*), string_agg(name, ', ' order by name) filter (where n <= 3) into v_count, v_names
    from (select p.name, row_number() over (order by p.name) n from public.projects p where p.id = any (ids)) x;
  if v_count > 0 then
    raise exception 'This code is used on %. Turn it off instead, so those projects keep it.', v_names || case when v_count > 3 then ' and ' || (v_count - 3) || ' more' else '' end;
  end if;

  delete from public.project_cost_codes c using public.projects p
   where c.vendor_tag_id = p_tag and not c.included and p.id = c.project_id and p.status is distinct from 'archived';
  delete from public.vendor_tags where id = p_tag;
end $$;

-- Deletes a category. If it has cost codes, they move to p_move_to first.
drop function if exists public.cost_code_category_delete(int);
create or replace function public.cost_code_category_delete(p_number int, p_move_to int default null)
returns void
language plpgsql security definer set search_path = public as $$
declare v_tags uuid[];
begin
  if not public.has_permission('cost_codes.categories') then raise exception 'You don''t have permission to change categories.'; end if;
  perform pg_advisory_xact_lock(hashtext('cost_code_save'));
  if not exists (select 1 from public.cost_code_categories where number = p_number) then raise exception 'That category is gone. Reload the page.'; end if;
  select array_agg(t.id) into v_tags
    from public.vendor_tags t
    join public.vendor_tag_categories c on c.id = t.category_id and lower(btrim(c.name)) = 'trade'
    cross join lateral public.bid_code_from_tag(t.name) n
    left join public.cost_code_rules r on r.vendor_tag_id = t.id
   where coalesce(r.category, public.cost_code_leading_number(n.code)) = p_number;
  if v_tags is not null then
    if not public.has_permission('cost_codes.edit') then raise exception 'You don''t have permission to move cost codes to another category.'; end if;
    if p_move_to is null or p_move_to = p_number or not exists (select 1 from public.cost_code_categories where number = p_move_to) then
      raise exception 'Pick the category its cost codes should move to.'; end if;
    insert into public.cost_code_rules (vendor_tag_id, category, updated_by)
    select t.id, nullif(p_move_to, public.cost_code_leading_number(n.code)), auth.uid()
      from public.vendor_tags t cross join lateral public.bid_code_from_tag(t.name) n where t.id = any (v_tags)
    on conflict (vendor_tag_id) do update set category = excluded.category, updated_at = now(), updated_by = auth.uid();
  end if;
  delete from public.cost_code_categories where number = p_number;
  perform public.sync_cost_code_categories();
end $$;

-- Deleting a cost code from Manage Tags follows the same switch.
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
    if v_old and not public.has_permission('cost_codes.delete') then raise exception 'This tag is a cost code. You don''t have permission to delete cost codes.'; end if;
    return old;
  end if;
  if v_new and not v_old and not public.has_permission('cost_codes.add') then raise exception 'A Trade tag with a number is a cost code. You don''t have permission to add cost codes.'; end if;
  if v_old and (new.name, new.category_id) is distinct from (old.name, old.category_id) and not public.has_permission('cost_codes.edit') then
    raise exception 'This tag is a cost code. You don''t have permission to change cost codes.'; end if;
  return new;
end $$;
revoke all on function public.guard_cost_code_tags() from public, anon, authenticated;

revoke all on function public.cost_code_delete(uuid), public.cost_code_category_delete(int, int) from public, anon;
grant execute on function public.cost_code_delete(uuid), public.cost_code_category_delete(int, int) to authenticated;
notify pgrst, 'reload schema';

-- Check: one row, with the groups that can delete cost codes.
select p.label, string_agg(w.name, ', ' order by w.name) as groups
from public.permissions p
left join public.workgroup_permissions wp on wp.permission_key = p.key
left join public.workgroups w on w.id = wp.workgroup_id
where p.key = 'cost_codes.delete' group by p.label;
