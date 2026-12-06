-- ============================================================================
-- supabase-acct-templates.sql  (2026-12-06)
--
-- Accounting templates, so staff don't build everything by hand:
--   kind 'sov_group'  draw steps for one trade, e.g. "Interior Paint":
--                     { steps: [{ description, pct, retainage_pct }], retention, note }
--                     (pct = share of the group's per-building price; 100 total)
--   kind 'budget'     a project budget's groups and lines:
--                     { groups: [{ name, cost_type, subs: [name], lines: [{ sub, description,
--                       total_budget, equity_budget, retainage_pct }] }] }
--   kind 'po_items'   items for a manual PO: { items: [{ description, qty, unit, unit_cost }],
--                     tax_pct, notes }
-- Made with "Save as template" on real work, and edited in Accounting ›
-- Templates (js/acct-templates.js).
--
-- Anyone on staff can use templates and save new ones. Changing or deleting
-- someone else's needs acct.templates (Accounting / Super Admin).
-- Safe to re-run. Run in Supabase -> SQL Editor.
-- ============================================================================

create table if not exists public.acct_templates (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('sov_group', 'budget', 'po_items')),
  name text not null,
  description text,
  body jsonb not null default '{}'::jsonb,
  created_by uuid references public.staff_users(id) on delete set null,
  created_by_name text,
  updated_by_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (kind, name)
);

insert into public.permissions (key, category, page_label, label, description, governed_by, sort_order) values
  ('acct.templates', 'Purchase Orders', 'Accounting', 'Manage Accounting Templates', 'Edit and delete any SOV, budget and PO item template (everyone can use and save them)', 'workgroup', 94)
on conflict (key) do update set
  category = excluded.category, page_label = excluded.page_label, label = excluded.label,
  description = excluded.description, governed_by = excluded.governed_by, sort_order = excluded.sort_order;

insert into public.workgroup_permissions (workgroup_id, permission_key)
select w.id, 'acct.templates' from public.workgroups w where w.name in ('Accounting', 'Super Admin')
on conflict (workgroup_id, permission_key) do nothing;

alter table public.acct_templates enable row level security;

drop policy if exists acct_templates_select on public.acct_templates;
create policy acct_templates_select on public.acct_templates for select to authenticated
  using (public.is_active_staff());
drop policy if exists acct_templates_insert on public.acct_templates;
create policy acct_templates_insert on public.acct_templates for insert to authenticated
  with check (public.is_active_staff());
drop policy if exists acct_templates_update on public.acct_templates;
create policy acct_templates_update on public.acct_templates for update to authenticated
  using (public.has_permission('acct.templates')
         or created_by = (select id from public.staff_users where auth_user_id = auth.uid()))
  with check (public.has_permission('acct.templates')
         or created_by = (select id from public.staff_users where auth_user_id = auth.uid()));
drop policy if exists acct_templates_delete on public.acct_templates;
create policy acct_templates_delete on public.acct_templates for delete to authenticated
  using (public.has_permission('acct.templates')
         or created_by = (select id from public.staff_users where auth_user_id = auth.uid()));

revoke all on public.acct_templates from anon;
grant select, insert, update, delete on public.acct_templates to authenticated;

create or replace function public.acct_templates_touch()
returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end $$;
drop trigger if exists acct_templates_touch on public.acct_templates;
create trigger acct_templates_touch before update on public.acct_templates
  for each row execute function public.acct_templates_touch();

-- Starter SOV templates from Leeward's Exhibit B workbook (EMT Solutions,
-- The Groves at Hatcher Creek). Edit or delete them in Accounting › Templates.
insert into public.acct_templates (kind, name, description, body, created_by_name) values
  ('sov_group', 'Turnkey Drywall', 'Breezeway and material with no retainage', '{"retention": true, "steps": [
     {"description": "Breezeway Sheetrock", "pct": 5, "retainage_pct": 0},
     {"description": "Prerock", "pct": 9, "retainage_pct": null},
     {"description": "Drywall Material", "pct": 48, "retainage_pct": 0},
     {"description": "Drywall Hang and Finish", "pct": 38, "retainage_pct": null}]}', 'Starter template'),
  ('sov_group', 'Turnkey Interior Paint', '30 / 30 / 30 / 10', '{"retention": true, "steps": [
     {"description": "INT - Prime Coat", "pct": 30, "retainage_pct": null},
     {"description": "INT - 1st Paint", "pct": 30, "retainage_pct": null},
     {"description": "INT - 2nd Paint", "pct": 30, "retainage_pct": null},
     {"description": "INT - Touch Up / Final", "pct": 10, "retainage_pct": null}]}', 'Starter template'),
  ('sov_group', 'Turnkey Exterior Paint', '40 / 40 / 20', '{"retention": true, "steps": [
     {"description": "Ext - Prep / 1st Coat", "pct": 40, "retainage_pct": null},
     {"description": "Ext - 2nd Paint", "pct": 40, "retainage_pct": null},
     {"description": "Ext - Touch Up / Final", "pct": 20, "retainage_pct": null}]}', 'Starter template'),
  ('sov_group', 'Interior Cleaning', '40 / 40 / 20', '{"retention": true, "steps": [
     {"description": "Int - Rough Clean", "pct": 40, "retainage_pct": null},
     {"description": "Int - Final Clean", "pct": 40, "retainage_pct": null},
     {"description": "Int - Puff Clean", "pct": 20, "retainage_pct": null}]}', 'Starter template'),
  ('sov_group', 'Pressure Washing', 'One draw', '{"retention": true, "steps": [
     {"description": "Pressure Wash", "pct": 100, "retainage_pct": null}]}', 'Starter template'),
  ('sov_group', 'Site Clean Up', 'Draw by invoice, no retention', '{"retention": false, "note": "Draw by Invoice - No retention", "steps": [
     {"description": "Site Clean Up", "pct": 100, "retainage_pct": 0}]}', 'Starter template')
on conflict (kind, name) do nothing;

-- Sanity checks:
--   select kind, name from public.acct_templates order by kind, name;   -- 6 starter SOV templates
--   select key from public.permissions where key = 'acct.templates';     -- 1 row
