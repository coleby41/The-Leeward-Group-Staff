-- ============================================================================
-- Delete every saved COI coverage report (2026-12-01)
--
--   1. Mass reports    Company Files › 01 Company Insurance › COI Vendor Mass Report
--   2. Project reports each project's Files › 05 Contracts & Procurement › COI Vendor Report
--   3. The log of reports that were run (generated_reports, both COI types)
--
-- Only the reports are touched. The COIs themselves (vendor_cois and the
-- files in each project's 05 › COI folder) are NOT deleted.
--
-- Step 1: run the PREVIEW block alone to see what will go.
-- Step 2: run the DELETE block. It's all-or-nothing: if anything fails,
--         nothing is deleted.
-- ============================================================================


-- ---------- PREVIEW (changes nothing) ----------
select 'Mass reports'    as what, count(*) from public.company_files
 where folder = 'company_insurance' and subfolder = 'coi_vendor_mass_report'
union all
select 'Project reports', count(*) from public.project_files
 where source = 'coi_report' or (category = 'contracts_procurement' and subfolder = 'coi_vendor_report')
union all
select 'Report log rows', count(*) from public.generated_reports
 where report_type in ('coi_coverage_project', 'coi_coverage_all');


-- ---------- DELETE ----------
begin;

-- Supabase blocks deleting storage files with SQL unless this is set.
set local storage.allow_delete_query = 'true';

-- 1. Mass reports: the PDFs, then the list rows.
delete from storage.objects
 where bucket_id = 'company-files'
   and name in (select storage_path from public.company_files
                 where folder = 'company_insurance' and subfolder = 'coi_vendor_mass_report');

delete from public.company_files
 where folder = 'company_insurance' and subfolder = 'coi_vendor_mass_report';

-- 2. Project reports: the PDFs, then the file rows.
delete from storage.objects
 where bucket_id = 'project-documents'
   and name in (select storage_path from public.project_files
                 where source = 'coi_report' or (category = 'contracts_procurement' and subfolder = 'coi_vendor_report'));

delete from public.project_files
 where source = 'coi_report' or (category = 'contracts_procurement' and subfolder = 'coi_vendor_report');

-- 3. The log of COI reports that were run.
delete from public.generated_reports
 where report_type in ('coi_coverage_project', 'coi_coverage_all');

commit;
