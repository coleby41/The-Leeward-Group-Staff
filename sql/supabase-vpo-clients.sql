create table if not exists public.clients (
  id uuid primary key default gen_random_uuid(),
  legal_name text not null check (length(btrim(legal_name)) > 0),
  created_by_id uuid,
  created_by_name text,
  created_at timestamptz not null default now()
);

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
