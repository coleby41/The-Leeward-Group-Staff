-- Cost code categories: make your own, and pick which one each cost code is in.
-- Run after supabase-cost-codes-and-project-setup.sql. Safe to run again.

create table if not exists public.cost_code_categories (
  number int primary key check (number between 1 and 99),
  name text not null check (length(btrim(name)) between 1 and 60),
  updated_at timestamptz not null default now(),
  updated_by uuid
);
create unique index if not exists cost_code_categories_name_idx on public.cost_code_categories (lower(btrim(name)));

-- Empty means the code follows its own number: 3002 is in category 3.
alter table public.cost_code_rules add column if not exists category int references public.cost_code_categories(number) on delete set null;

alter table public.cost_code_categories enable row level security;
revoke all on public.cost_code_categories from anon, authenticated;
grant select on public.cost_code_categories to authenticated;
grant all on public.cost_code_categories to service_role;
drop policy if exists cost_code_categories_select on public.cost_code_categories;
create policy cost_code_categories_select on public.cost_code_categories for select to authenticated using (public.is_active_staff());

-- The starting list. Only the first time, so one you delete doesn't come back.
do $$
begin
  if not exists (select 1 from public.cost_code_categories) then
    insert into public.cost_code_categories (number, name) values
      (1, 'General Conditions'), (2, 'Site Work'), (3, 'Concrete'), (4, 'Masonry'), (5, 'Structural Steel'), (6, 'Wood & Framing'),
      (7, 'Thermal & Moisture'), (8, 'Doors & Windows'), (9, 'Finishes'), (10, 'Specialties'), (11, 'Equipment'), (12, 'Furnishings'),
      (22, 'Plumbing'), (23, 'HVAC'), (24, 'Electrical')
    on conflict do nothing;
  end if;
end $$;

-- The new switch on Workgroups. Groups that can edit cost codes start with it.
do $$
begin
  if not exists (select 1 from public.permissions where key = 'cost_codes.categories') then
    insert into public.permissions (key, category, page_label, label, description, governed_by, sort_order) values
      ('cost_codes.categories', 'Cost Codes', 'Cost Codes', 'Add and Edit Categories', 'Add, rename or delete a cost code category.', 'workgroup', 205);
    insert into public.workgroup_permissions (workgroup_id, permission_key)
    select workgroup_id, 'cost_codes.categories' from public.workgroup_permissions where permission_key = 'cost_codes.edit'
    on conflict (workgroup_id, permission_key) do nothing;
  end if;
end $$;

create or replace function public.cost_code_leading_number(p_code text)
returns int language sql immutable as $$ select nullif(left(p_code, greatest(length(p_code) - 3, 0)), '')::int $$;

-- Bids, bid packages and new budgets read the category from bid_cost_codes, so keep it in step.
create or replace function public.sync_cost_code_categories()
returns void
language sql security definer set search_path = public as $$
  update public.bid_cost_codes b
     set division_code = x.dc, division_name = x.dn, sort_order = x.pos
    from (
      select c.code, lpad(n.num::text, 2, '0') as dc, coalesce(k.name, 'Other') as dn, n.num * 10000000 + c.code::int * 10 as pos
        from public.bid_cost_codes c
        left join public.cost_code_rules r on r.vendor_tag_id = c.vendor_tag_id
        cross join lateral (select coalesce(r.category, public.cost_code_leading_number(c.code)) as num) n
        left join public.cost_code_categories k on k.number = n.num
       where c.code ~ '^[0-9]{4,5}$'
    ) x
   where x.code = b.code and (b.division_code, b.division_name, b.sort_order) is distinct from (x.dc, x.dn, x.pos);
$$;

-- Runs after the trigger that copies Trade tags into the cost codes (they fire in name order).
create or replace function public.trg_sync_cost_code_categories()
returns trigger
language plpgsql security definer set search_path = public as $$
begin perform public.sync_cost_code_categories(); return null; end $$;
drop trigger if exists vendor_tags_sync_categories on public.vendor_tags;
create trigger vendor_tags_sync_categories after insert or update or delete on public.vendor_tags
  for each statement execute function public.trg_sync_cost_code_categories();

-- Add a category, or rename one.
create or replace function public.cost_code_category_save(p_number int, p_name text, p_new boolean)
returns void
language plpgsql security definer set search_path = public as $$
declare v_name text := btrim(coalesce(p_name, '')); v_twin text;
begin
  if not public.has_permission('cost_codes.categories') then raise exception 'You don''t have permission to change categories.'; end if;
  if p_number is null or p_number not between 1 and 99 then raise exception 'Pick a category number from 1 to 99.'; end if;
  if v_name = '' then raise exception 'Enter a category name.'; end if;
  if length(v_name) > 60 then raise exception 'Keep the category name under 60 characters.'; end if;
  perform pg_advisory_xact_lock(hashtext('cost_code_save'));
  if exists (select 1 from public.cost_code_categories where lower(btrim(name)) = lower(v_name) and number <> p_number) then raise exception 'There''s already a category named %.', v_name; end if;
  select name into v_twin from public.cost_code_categories where number = p_number;
  if coalesce(p_new, false) then
    if v_twin is not null then raise exception 'Number % is already %. Pick another number.', p_number, v_twin; end if;
    insert into public.cost_code_categories (number, name, updated_by) values (p_number, v_name, auth.uid());
  else
    if v_twin is null then raise exception 'That category is gone. Reload the page.'; end if;
    update public.cost_code_categories set name = v_name, updated_at = now(), updated_by = auth.uid() where number = p_number;
  end if;
  perform public.sync_cost_code_categories();
end $$;

-- Only an empty category can be deleted.
create or replace function public.cost_code_category_delete(p_number int)
returns void
language plpgsql security definer set search_path = public as $$
declare v_count int;
begin
  if not public.has_permission('cost_codes.categories') then raise exception 'You don''t have permission to change categories.'; end if;
  perform pg_advisory_xact_lock(hashtext('cost_code_save'));
  select count(*) into v_count
    from public.vendor_tags t
    join public.vendor_tag_categories c on c.id = t.category_id and lower(btrim(c.name)) = 'trade'
    cross join lateral public.bid_code_from_tag(t.name) n
    left join public.cost_code_rules r on r.vendor_tag_id = t.id
   where coalesce(r.category, public.cost_code_leading_number(n.code)) = p_number;
  if v_count > 0 then raise exception 'This category still has % in it. Move % to another category first.', case when v_count = 1 then '1 cost code' else v_count || ' cost codes' end, case when v_count = 1 then 'it' else 'them' end; end if;
  delete from public.cost_code_categories where number = p_number;
  perform public.sync_cost_code_categories();
end $$;

-- Saves the cost code and its category together, so it's both or neither.
-- p_category empty = follow the number. p_new_category = make that category first, with p_category as its number.
create or replace function public.cost_code_save_with_category(
  p_tag uuid, p_code text, p_name text, p_all_types boolean, p_types uuid[],
  p_question text, p_answer uuid, p_new_answer text, p_part text, p_misc boolean, p_category int, p_new_category text)
returns uuid
language plpgsql security definer set search_path = public as $$
declare v_tag uuid; v_old int; v_new int;
begin
  if btrim(coalesce(p_new_category, '')) <> '' then perform public.cost_code_category_save(p_category, p_new_category, true); end if;
  v_tag := public.cost_code_save(p_tag, p_code, p_name, p_all_types, p_types, p_question, p_answer, p_new_answer, p_part, p_misc);
  v_new := case when p_category = public.cost_code_leading_number(btrim(p_code)) then null else p_category end;
  if v_new is not null and not exists (select 1 from public.cost_code_categories where number = v_new) then raise exception 'That category is gone. Reload the page.'; end if;
  select category into v_old from public.cost_code_rules where vendor_tag_id = v_tag;
  if v_old is distinct from v_new then
    if p_tag is not null and not public.has_permission('cost_codes.edit') then raise exception 'You don''t have permission to move a cost code to another category.'; end if;
    insert into public.cost_code_rules (vendor_tag_id, category, updated_by) values (v_tag, v_new, auth.uid())
    on conflict (vendor_tag_id) do update set category = excluded.category, updated_at = now(), updated_by = auth.uid();
  end if;
  perform public.sync_cost_code_categories();
  return v_tag;
end $$;

revoke all on function public.sync_cost_code_categories(), public.trg_sync_cost_code_categories() from public, anon, authenticated;
revoke all on function public.cost_code_category_save(int, text, boolean), public.cost_code_category_delete(int),
  public.cost_code_save_with_category(uuid, text, text, boolean, uuid[], text, uuid, text, text, boolean, int, text) from public, anon;
grant execute on function public.cost_code_category_save(int, text, boolean), public.cost_code_category_delete(int),
  public.cost_code_save_with_category(uuid, text, text, boolean, uuid[], text, uuid, text, text, boolean, int, text) to authenticated;

select public.sync_cost_code_categories();
notify pgrst, 'reload schema';

-- Check: each category and how many active cost codes are in it.
select division_code as number, division_name as category, count(*) as cost_codes
from public.bid_cost_codes where active group by 1, 2 order by 1;
