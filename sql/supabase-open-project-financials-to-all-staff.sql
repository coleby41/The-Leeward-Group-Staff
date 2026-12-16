drop view if exists public.projects_overview cascade;
create view public.projects_overview
with (security_invoker = true)
as
select
  id, name, is_active, created_at, updated_at, created_by_id, created_by_name,
  owner_name, owner_phone, owner_email, owner_address,
  site_address, site_city, site_state, site_zip,
  gc_name, gc_phone, gc_email,
  poc_name, poc_role, poc_phone, poc_email,
  site_plans_status, site_plans_notes, site_plans_file_path,
  permit_number, permit_plans_status, permit_plans_notes, permit_plans_file_path,
  electric_provider, water_provider, other_utilities_notes,
  trash_vendor, porta_potty_vendor, temp_services_notes,
  county_city_office_name, county_city_contact_name, county_city_phone, county_city_email,
  status, project_manager_name, progress_percent, due_date,
  updated_by_id, updated_by_name, cover_photo_url,
  contract_value, electric_account_number, water_account_number,
  trash_account_number, porta_potty_account_number,
  committed_amount, spent_to_date
from public.projects;

grant select on public.projects_overview to authenticated;


do $$
begin
  if to_regclass('public.change_orders') is not null then
    execute 'drop policy if exists "change_orders_select_members" on public.change_orders';
    execute 'drop policy if exists "change_orders_select_authenticated" on public.change_orders';
    execute $p$create policy "change_orders_select_authenticated" on public.change_orders for select to authenticated using (true)$p$;

    execute $v$create or replace view public.change_orders_overview
      with (security_invoker = true)
      as
      select
        id, project_id, number, title, description, status,
        requested_by, requested_by_name, approved_by, approved_by_name, approved_at,
        created_at, updated_at,
        amount
      from public.change_orders$v$;

    execute 'grant select on public.change_orders_overview to authenticated';
  else
    raise notice 'public.change_orders not found — skipped (supabase-project-dashboard-schema.sql not run yet).';
  end if;
end $$;
