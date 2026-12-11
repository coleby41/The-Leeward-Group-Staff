-- Vendor Portal settings (Coleby, 2026-12-11). Staff portal › IT Tools ›
-- Vendor settings (pages/vendor-settings.html). First setting: a banner
-- message shown under the Vendor Portal's header -- its text, colour, and
-- which pages it shows on (every page, or chosen ones).
--
--   vendor_portal_settings: one row per setting, value is JSON.
--     key 'banner' -> { enabled, text, color, pages: "all" | ["home", "projects", ...] }
--   Staff with vendors.manage_portal_settings read and change it (IT and
--   Super Admin to start). Vendors never read the table: the portal asks
--   vendor-auth { action: "banner" }, which returns only the banner.
--
-- Safe to re-run. Run in Supabase -> SQL Editor.

create table if not exists public.vendor_portal_settings (
  key text primary key,
  value jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  updated_by_name text
);

alter table public.vendor_portal_settings enable row level security;
revoke all on public.vendor_portal_settings from anon;
grant select, insert, update on public.vendor_portal_settings to authenticated;
grant all on public.vendor_portal_settings to service_role;

drop policy if exists vendor_portal_settings_staff on public.vendor_portal_settings;
create policy vendor_portal_settings_staff on public.vendor_portal_settings
  for all to authenticated
  using (public.has_permission('vendors.manage_portal_settings'))
  with check (public.has_permission('vendors.manage_portal_settings'));

insert into public.permissions (key, category, page_label, label, description, governed_by, sort_order) values
  ('vendors.manage_portal_settings', 'Vendors & Companies', 'Vendor Settings', 'Manage Vendor Portal Settings',
   'See the Vendor settings page under IT Tools and change Vendor Portal settings, like the banner message vendors see', 'workgroup', 94)
on conflict (key) do update set
  category = excluded.category, page_label = excluded.page_label, label = excluded.label,
  description = excluded.description, governed_by = excluded.governed_by, sort_order = excluded.sort_order;

insert into public.workgroup_permissions (workgroup_id, permission_key)
select id, 'vendors.manage_portal_settings' from public.workgroups where name in ('IT', 'Super Admin')
on conflict (workgroup_id, permission_key) do nothing;

insert into public.vendor_portal_settings (key, value)
values ('banner', '{"enabled": false, "text": "", "color": "#1A5F9E", "pages": "all"}'::jsonb)
on conflict (key) do nothing;

-- Sanity check
select key, value, updated_at, updated_by_name from public.vendor_portal_settings;
