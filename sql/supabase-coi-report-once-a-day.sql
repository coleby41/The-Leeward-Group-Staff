alter table public.generated_reports add column if not exists run_day date;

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

alter table public.generated_reports
  alter column run_day set default ((now() at time zone 'America/New_York')::date);

create unique index if not exists generated_reports_coi_all_once_a_day
  on public.generated_reports (run_day)
  where report_type = 'coi_coverage_all';

