select
  (select count(*) from public.incident_reports)        as incident_reports,
  (select count(*) from public.incident_report_events)  as incident_report_events,
  (select count(*) from public.back_charges)            as back_charges,
  (select count(*) from public.vpos)                    as vpos,
  (select count(*) from public.project_files
     where incident_report_id is not null
        or back_charge_id is not null
        or vpo_id is not null)                          as filed_project_files;


select bucket, storage_path, source, file_name
from public.project_files
where incident_report_id is not null
   or back_charge_id is not null
   or vpo_id is not null
order by source, storage_path;


begin;

delete from public.project_files
where incident_report_id is not null
   or back_charge_id is not null
   or vpo_id is not null;

delete from public.back_charges;
delete from public.vpos;

delete from public.incident_report_events;
delete from public.incident_reports;

delete from public.incident_report_counters;
delete from public.bc_counters;
delete from public.vpo_building_counters;
delete from public.vpo_project_counters;

select
  (select count(*) from public.incident_reports)          as incident_reports,
  (select count(*) from public.incident_report_events)    as incident_report_events,
  (select count(*) from public.back_charges)              as back_charges,
  (select count(*) from public.vpos)                      as vpos,
  (select count(*) from public.project_files
     where incident_report_id is not null
        or back_charge_id is not null
        or vpo_id is not null)                             as filed_project_files,
  (select count(*) from public.incident_report_counters)  as ir_counters,
  (select count(*) from public.bc_counters)                as bc_counters,
  (select count(*) from public.vpo_building_counters)      as vpo_building_counters,
  (select count(*) from public.vpo_project_counters)       as vpo_project_counters;

commit;

