select 'Mass reports'    as what, count(*) from public.company_files
 where folder = 'company_insurance' and subfolder = 'coi_vendor_mass_report'
union all
select 'Project reports', count(*) from public.project_files
 where source = 'coi_report' or (category = 'contracts_procurement' and subfolder = 'coi_vendor_report')
union all
select 'Report log rows', count(*) from public.generated_reports
 where report_type in ('coi_coverage_project', 'coi_coverage_all');


begin;

set local storage.allow_delete_query = 'true';

delete from storage.objects
 where bucket_id = 'company-files'
   and name in (select storage_path from public.company_files
                 where folder = 'company_insurance' and subfolder = 'coi_vendor_mass_report');

delete from public.company_files
 where folder = 'company_insurance' and subfolder = 'coi_vendor_mass_report';

delete from storage.objects
 where bucket_id = 'project-documents'
   and name in (select storage_path from public.project_files
                 where source = 'coi_report' or (category = 'contracts_procurement' and subfolder = 'coi_vendor_report'));

delete from public.project_files
 where source = 'coi_report' or (category = 'contracts_procurement' and subfolder = 'coi_vendor_report');

delete from public.generated_reports
 where report_type in ('coi_coverage_project', 'coi_coverage_all');

commit;
