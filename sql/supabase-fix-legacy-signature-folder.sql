select
  pf.id as project_file_id,
  pf.project_id,
  pf.file_name,
  pf.sub_subfolder as current_sub_subfolder,
  case when pf.vpo_id is not null then 'vpo_without_signature' else 'bc_without_signature' end as will_become,
  coalesce(v.vpo_number, bc.bc_number) as old_id,
  ir.ir_number
from public.project_files pf
left join public.vpos v on v.id = pf.vpo_id
left join public.back_charges bc on bc.id = pf.back_charge_id
join public.incident_reports ir
  on ir.id = coalesce(v.incident_report_id, bc.incident_report_id)
where ir.is_legacy_migration = true
  and pf.sub_subfolder in ('vpo_with_signature', 'bc_with_signature')
order by pf.project_id, old_id;

update public.project_files pf
set sub_subfolder = 'vpo_without_signature'
from public.vpos v
join public.incident_reports ir on ir.id = v.incident_report_id
where pf.vpo_id = v.id
  and ir.is_legacy_migration = true
  and pf.sub_subfolder = 'vpo_with_signature';

update public.project_files pf
set sub_subfolder = 'bc_without_signature'
from public.back_charges bc
join public.incident_reports ir on ir.id = bc.incident_report_id
where pf.back_charge_id = bc.id
  and ir.is_legacy_migration = true
  and pf.sub_subfolder = 'bc_with_signature';

select count(*) as still_misfiled
from public.project_files pf
left join public.vpos v on v.id = pf.vpo_id
left join public.back_charges bc on bc.id = pf.back_charge_id
join public.incident_reports ir
  on ir.id = coalesce(v.incident_report_id, bc.incident_report_id)
where ir.is_legacy_migration = true
  and pf.sub_subfolder in ('vpo_with_signature', 'bc_with_signature');
