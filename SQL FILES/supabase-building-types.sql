-- Building types (the Asset Specialty tags) are managed on the Cost Codes page now, in place of Manage Tags.
-- Run after supabase-cost-codes-and-project-setup.sql. Safe to run again.

-- Th7e old "manage tags" switch becomes the building types switch, so the same groups keep it.
insert into public.permissions (key, category, page_label, label, description, governed_by, sort_order) values
  ('vendors.manage_tags', 'Cost Codes', 'Cost Codes', 'Add and Edit Building Types', 'Add, rename or delete a building type, like Flex Space or Multi Family.', 'workgroup', 207)
on conflict (key) do update set category = excluded.category, page_label = excluded.page_label, label = excluded.label,
  description = excluded.description, sort_order = excluded.sort_order;

-- Those groups also need to be able to open the page.
insert into public.workgroup_permissions (workgroup_id, permission_key)
select workgroup_id, 'cost_codes.view' from public.workgroup_permissions where permission_key = 'vendors.manage_tags'
on conflict (workgroup_id, permission_key) do nothing;

-- Add a building type (no p_id), or rename one.
create or replace function public.building_type_save(p_id uuid, p_name text)
returns uuid
language plpgsql security definer set search_path = public as $$
declare v_name text := btrim(coalesce(p_name, '')); v_cat uuid; v_id uuid := p_id;
begin
  if not public.has_permission('vendors.manage_tags') then raise exception 'You don''t have permission to change building types.'; end if;
  if v_name = '' then raise exception 'Enter a building type.'; end if;
  if length(v_name) > 60 then raise exception 'Keep the building type under 60 characters.'; end if;
  perform pg_advisory_xact_lock(hashtext('building_type_save'));
  select id into v_cat from public.vendor_tag_categories where lower(btrim(name)) like 'asset special%' order by id limit 1;
  if v_cat is null then raise exception 'The Asset Specialty tags are missing.'; end if;
  if exists (select 1 from public.vendor_tags where category_id = v_cat and lower(btrim(name)) = lower(v_name) and id is distinct from p_id) then raise exception 'There''s already a building type named %.', v_name; end if;
  if p_id is null then
    insert into public.vendor_tags (category_id, name) values (v_cat, v_name) returning id into v_id;
  else
    update public.vendor_tags set name = v_name where id = p_id and category_id = v_cat;
    if not found then raise exception 'That building type is gone. Reload the page.'; end if;
    update public.project_setups s set building_type = v_name from public.projects p
     where s.building_type_id = p_id and p.id = s.project_id and p.status is distinct from 'archived';
  end if;
  return v_id;
end $$;

-- Only a building type no project uses can be deleted. It comes off the vendors and cost codes that have it.
create or replace function public.building_type_delete(p_id uuid)
returns void
language plpgsql security definer set search_path = public as $$
declare v_count int; v_names text;
begin
  if not public.has_permission('vendors.manage_tags') then raise exception 'You don''t have permission to change building types.'; end if;
  perform pg_advisory_xact_lock(hashtext('building_type_save'));
  perform 1 from public.vendor_tags t join public.vendor_tag_categories c on c.id = t.category_id and lower(btrim(c.name)) like 'asset special%' where t.id = p_id for update of t;
  if not found then raise exception 'That building type is gone. Reload the page.'; end if;
  select count(*), string_agg(name, ', ' order by name) filter (where n <= 3) into v_count, v_names
    from (select p.name, row_number() over (order by p.name) n from public.project_setups s join public.projects p on p.id = s.project_id where s.building_type_id = p_id) x;
  if v_count > 0 then
    raise exception 'This building type is used on %, so it can''t be deleted. You can rename it.', v_names || case when v_count > 3 then ' and ' || (v_count - 3) || ' more' else '' end;
  end if;
  update public.cost_code_rules set building_types = array_remove(building_types, p_id), updated_at = now(), updated_by = auth.uid() where p_id = any (building_types);
  delete from public.vendor_tags where id = p_id;
end $$;

revoke all on function public.building_type_save(uuid, text), public.building_type_delete(uuid) from public, anon;
grant execute on function public.building_type_save(uuid, text), public.building_type_delete(uuid) to authenticated;
notify pgrst, 'reload schema';

-- Check: tags that are neither a cost code nor a building type. "No rows" is what you want.
select c.name as tag_category, t.name as tag, (select count(*) from public.company_tags ct where ct.tag_id = t.id) as vendors
from public.vendor_tags t
join public.vendor_tag_categories c on c.id = t.category_id
where lower(btrim(c.name)) not like 'asset special%'
  and not (lower(btrim(c.name)) = 'trade' and exists (select 1 from public.bid_code_from_tag(t.name)))
order by 1, 2;
