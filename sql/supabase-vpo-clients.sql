-- ============================================================================
-- VPO: "Client / Vendor to adjust budget" (2026-12-03)
--
-- A VPO now names who the budget is adjusted for: a client or a vendor.
--   - Clients: a simple company-wide list of legal names. Anyone who makes
--     VPOs can add one straight from the VPO popup (Coleby: anyone, no
--     separate manage screen).
--   - Vendors: picked from the project's own vendors (the Accounts page
--     list, project_vendors()); new vendors go through vendor onboarding.
--
-- vpos gains budget_party_type ('client' | 'vendor') and client_id. For a
-- vendor the existing vendor_id / vendor_name are used as before; for a
-- client, vendor_id is null and vendor_name holds the client's legal name
-- so older screens and the VPO template still show a name.
--
-- Safe to run more than once.
-- ============================================================================

create table if not exists public.clients (
  id uuid primary key default gen_random_uuid(),
  legal_name text not null check (length(btrim(legal_name)) > 0),
  created_by_id uuid,
  created_by_name text,
  created_at timestamptz not null default now()
);

-- One row per legal name, ignoring case and extra spaces.
create unique index if not exists clients_legal_name_unique on public.clients (lower(btrim(legal_name)));

alter table public.clients enable row level security;

drop policy if exists "clients_select" on public.clients;
create policy "clients_select" on public.clients for select to authenticated using (public.is_active_staff());

drop policy if exists "clients_insert" on public.clients;
create policy "clients_insert" on public.clients for insert to authenticated with check (public.is_active_staff());

revoke all on public.clients from anon;
grant select, insert on public.clients to authenticated;

alter table public.vpos add column if not exists budget_party_type text;
alter table public.vpos add column if not exists client_id uuid references public.clients(id) on delete set null;

alter table public.vpos drop constraint if exists vpos_budget_party_type_check;
alter table public.vpos add constraint vpos_budget_party_type_check
  check (budget_party_type is null or budget_party_type in ('client', 'vendor'));

-- Check:  select count(*) from public.clients;   -- 0 to start
