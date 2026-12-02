-- ============================================================================
-- All-vendors COI coverage report: once a day, company-wide (2026-12-01)
--
-- Only one person can run the mass report per calendar day (New York time),
-- for the whole company. Each run gets a run_day; a unique index allows one
-- 'coi_coverage_all' row per day, so two people clicking at the same moment
-- can't both get in.
--
-- The project reports (one project at a time) are not limited.
--
-- Safe to run more than once.
-- ============================================================================

-- 1. The day each report was run, in New York time.
alter table public.generated_reports add column if not exists run_day date;

-- 2. Fill it in for mass reports already run: only the first run of each day
--    gets the day, so the index in step 4 can be created.
update public.generated_reports g
   set run_day = (g.generated_at at time zone 'America/New_York')::date
 where g.report_type = 'coi_coverage_all'
   and g.run_day is null
   and g.id = (select min(x.id) from public.generated_reports x
                where x.report_type = 'coi_coverage_all'
                  and (x.generated_at at time zone 'America/New_York')::date
                      = (g.generated_at at time zone 'America/New_York')::date)
   and not exists (select 1 from public.generated_reports y
                    where y.report_type = 'coi_coverage_all'
                      and y.run_day = (g.generated_at at time zone 'America/New_York')::date);

-- 3. New rows get today's date automatically.
alter table public.generated_reports
  alter column run_day set default ((now() at time zone 'America/New_York')::date);

-- 4. One mass report per day.
create unique index if not exists generated_reports_coi_all_once_a_day
  on public.generated_reports (run_day)
  where report_type = 'coi_coverage_all';


-- ---------- Reset today (if a run got stuck, e.g. the browser was closed) ----------
-- delete from public.generated_reports
--  where report_type = 'coi_coverage_all'
--    and run_day = (now() at time zone 'America/New_York')::date
--    and file_path is null;

-- ---------- Undo ----------
-- drop index if exists public.generated_reports_coi_all_once_a_day;
