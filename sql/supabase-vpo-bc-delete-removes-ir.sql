-- ============================================================================
-- Two-way delete: VPO/BC <-> Incident Report (2026-12-12)
-- Run once in the Supabase SQL Editor. Safe to re-run.
--
-- Before: deleting a VPO/BC only removed its IR if that IR was a migrated
-- "Legacy" shell. Now it removes the linked IR every time, unless another
-- VPO/BC still uses that same IR. The IR's number is reclaimed like a
-- normal IR delete, and the IR's filed PDF path is handed back to the page
-- so it can remove the file from Storage.
-- Also: deleting an IR now deletes every VPO/BC made from it (+ their filed
-- documents). Its return type changes, so it is dropped and re-created.
-- Same copy as sql/supabase-bc-vpo-setup.sql (sections 11 + 12).
-- ============================================================================

drop function if exists public.delete_bc_with_cleanup(uuid);
create function public.delete_bc_with_cleanup(p_id uuid)
returns table(deleted_shell_ir_bucket text, deleted_shell_ir_storage_path text)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.back_charges;
  v_ir public.incident_reports;
  v_ir_file public.project_files;
begin
  select * into v_row from public.back_charges where id = p_id for update;
  if v_row.id is null then
    raise exception 'Back Charge not found.';
  end if;
  if not (v_row.created_by_id = public.current_staff_id() or public.is_workgroup('IT') or public.is_super_admin()) then
    raise exception 'Only whoever created this Back Charge, or IT/Super Admin, can delete it.';
  end if;

  if v_row.project_file_id is not null then
    delete from public.project_files where id = v_row.project_file_id;
  end if;

  if v_row.incident_report_id is not null then
    select * into v_ir from public.incident_reports where id = v_row.incident_report_id for update;
    if v_ir.id is not null
       and not exists (select 1 from public.vpos where incident_report_id = v_ir.id and id <> p_id)
       and not exists (select 1 from public.back_charges where incident_report_id = v_ir.id and id <> p_id)
    then
      if v_ir.project_file_id is not null then
        select * into v_ir_file from public.project_files where id = v_ir.project_file_id;
      end if;
      -- back_charges.incident_report_id is "on delete cascade" (section 3),
      -- so deleting the IR takes this back_charges row with it too.
      delete from public.incident_reports where id = v_ir.id;
      if v_ir_file.id is not null then
        delete from public.project_files where id = v_ir_file.id;
        return query select v_ir_file.bucket, v_ir_file.storage_path;
      end if;
      return;
    end if;
  end if;

  delete from public.back_charges where id = p_id;
end;
$$;

grant execute on function public.delete_bc_with_cleanup(uuid) to authenticated;

drop function if exists public.delete_vpo_with_cleanup(uuid);
create function public.delete_vpo_with_cleanup(p_id uuid)
returns table(deleted_shell_ir_bucket text, deleted_shell_ir_storage_path text)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.vpos;
  v_ir public.incident_reports;
  v_ir_file public.project_files;
begin
  select * into v_row from public.vpos where id = p_id for update;
  if v_row.id is null then
    raise exception 'VPO not found.';
  end if;
  if not (v_row.created_by_id = public.current_staff_id() or public.is_workgroup('IT') or public.is_super_admin()) then
    raise exception 'Only whoever created this VPO, or IT/Super Admin, can delete it.';
  end if;

  if v_row.project_file_id is not null then
    delete from public.project_files where id = v_row.project_file_id;
  end if;

  if v_row.incident_report_id is not null then
    select * into v_ir from public.incident_reports where id = v_row.incident_report_id for update;
    if v_ir.id is not null
       and not exists (select 1 from public.vpos where incident_report_id = v_ir.id and id <> p_id)
       and not exists (select 1 from public.back_charges where incident_report_id = v_ir.id and id <> p_id)
    then
      if v_ir.project_file_id is not null then
        select * into v_ir_file from public.project_files where id = v_ir.project_file_id;
      end if;
      -- vpos.incident_report_id is "on delete cascade" (section 5), so
      -- deleting the IR takes this vpos row with it too.
      delete from public.incident_reports where id = v_ir.id;
      if v_ir_file.id is not null then
        delete from public.project_files where id = v_ir_file.id;
        return query select v_ir_file.bucket, v_ir_file.storage_path;
      end if;
      return;
    end if;
  end if;

  delete from public.vpos where id = p_id;
end;
$$;

grant execute on function public.delete_vpo_with_cleanup(uuid) to authenticated;

-- ---- IR -> VPO/BC ----
drop function if exists public.delete_incident_report_with_cleanup(uuid);
create function public.delete_incident_report_with_cleanup(p_id uuid)
returns table(bucket text, storage_path text)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.incident_reports;
  v_file_ids uuid[];
begin
  select * into v_row from public.incident_reports where id = p_id for update;
  if v_row.id is null then
    raise exception 'Incident report not found.';
  end if;
  if not (v_row.assigned_approver_id = public.current_staff_id() or public.is_workgroup('IT') or public.is_super_admin()) then
    raise exception 'Only this report''s assigned approver can delete it.';
  end if;

  -- the IR's own filed PDF + every linked VPO/BC's filed document
  select array_agg(fid) into v_file_ids from (
    select v_row.project_file_id as fid
    union all select project_file_id from public.vpos where incident_report_id = p_id
    union all select project_file_id from public.back_charges where incident_report_id = p_id
  ) f where fid is not null;

  return query
    select pf.bucket, pf.storage_path from public.project_files pf
    where pf.id = any(coalesce(v_file_ids, '{}'));

  delete from public.project_files where id = any(coalesce(v_file_ids, '{}'));
  delete from public.incident_reports where id = p_id;  -- cascades to its vpos/back_charges
end;
$$;

grant execute on function public.delete_incident_report_with_cleanup(uuid) to authenticated;

-- Check: both should be gone from the function text
--   select proname from pg_proc where proname in ('delete_bc_with_cleanup','delete_vpo_with_cleanup')
--     and prosrc like '%is_legacy_migration%';   -- expect 0 rows
