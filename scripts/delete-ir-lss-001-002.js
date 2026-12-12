// One-off (2026-12-12): delete IR-LSS-001 and IR-LSS-002 — table row, filed PDF,
// and raw attachments. Paste into the browser console on any portal page while
// signed in as IT / Super Admin.
(async () => {
  const sb = window.supabaseClient;
  const IR_NUMBERS = ["IR-LSS-001", "IR-LSS-002"];

  const { data: irs, error } = await sb.from("incident_reports")
    .select("id, ir_number, project_file_id, attachments").in("ir_number", IR_NUMBERS);
  if (error) return console.error(error);
  if (!irs.length) return console.warn("No matching IRs found.");

  for (const ir of irs) {
    // Stop if a VPO/BC still uses this IR (deleting the IR would wipe it too).
    const [{ count: v }, { count: b }] = await Promise.all([
      sb.from("vpos").select("id", { count: "exact", head: true }).eq("incident_report_id", ir.id),
      sb.from("back_charges").select("id", { count: "exact", head: true }).eq("incident_report_id", ir.id),
    ]);
    if (v || b) { console.warn(`${ir.ir_number}: skipped — still linked to ${v} VPO / ${b} BC.`); continue; }

    // 1) filed PDF in Project Files
    if (ir.project_file_id) {
      const { data: f } = await sb.from("project_files").select("bucket, storage_path").eq("id", ir.project_file_id).maybeSingle();
      if (f?.storage_path) await sb.storage.from(f.bucket || "project-documents").remove([f.storage_path]);
    }
    // 2) raw attachments
    const paths = (ir.attachments || []).map(a => a.path).filter(Boolean);
    if (paths.length) await sb.storage.from("incident-report-attachments").remove(paths);

    // 3) the row (+ its project_files row, + number reclaim)
    const { error: delErr } = await sb.rpc("delete_incident_report_with_cleanup", { p_id: ir.id });
    console.log(delErr ? `${ir.ir_number}: FAILED — ${delErr.message}` : `${ir.ir_number}: deleted`);
  }
})();
