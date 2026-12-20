-- Budget lines built from the bid sheet (one line per cost code per building).
-- Run once in the Supabase SQL editor. Safe to run again.

alter table public.budget_lines add column if not exists bid_area_id uuid references public.bid_areas(id) on delete set null;
alter table public.budget_lines add column if not exists bid_building text;
alter table public.budget_lines add column if not exists bid_cost_code text;

alter table public.budget_lines drop constraint if exists budget_lines_source_check;
alter table public.budget_lines add constraint budget_lines_source_check
  check (source in ('import', 'vpo', 'manual', 'bid'));

create unique index if not exists budget_lines_bid_key
  on public.budget_lines (project_id, bid_area_id, bid_building, bid_cost_code)
  where bid_area_id is not null;

alter table public.budget_sections add column if not exists bid_key text;
create unique index if not exists budget_sections_bid_key
  on public.budget_sections (project_id, bid_key)
  where bid_key is not null;
