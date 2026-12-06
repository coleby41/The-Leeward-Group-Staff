/* ===========================================================
   VPO / back charge → purchase order line (2026-12-06)
   plan: Project doc claude/purchase-orders-sov-plan.md

   POApply.vpo(vpo)   After a VPO is filed (Account Activity › incident
                      report), or from the PO page: adjust one of the
                      vendor's PO lines by the VPO amount. The line keeps
                      its original amount and shows the change + note.
   POApply.bc(bc)     A back charge moves money from the charged vendor's
                      line to whoever did the fix: their PO line, or the
                      category's Miscellaneous line when they have no PO.
                      The budget doesn't change (po_apply_back_charge()).
   POApply.pick(projectId, kind)  list filed VPOs / BCs not applied yet.
   All of it is optional: "Skip" leaves the PO alone.
=========================================================== */
(function () {
    "use strict";
    const sb = () => window.supabaseClient;
    function esc(s) { const d = document.createElement("div"); d.textContent = s ?? ""; return d.innerHTML; }
    const money = n => (Number(n) || 0).toLocaleString("en-US", { style: "currency", currency: "USD" });
    const num = v => { const n = parseFloat(String(v ?? "").replace(/[^0-9.\-]/g, "")); return isFinite(n) ? n : 0; };
    function me() { const p = window.currentSupabaseProfile || (() => { try { return JSON.parse(localStorage.getItem("staffProfile")); } catch (e) { return null; } })(); return p || {}; }
    function toast(t, type) { if (window.showToast) window.showToast(t, { type: type || "success" }); else alert(t); }

    // Billable lines on a vendor's open POs on this project.
    async function vendorLines(projectId, companyId) {
        if (companyId == null) return [];
        const { data: pos, error } = await sb().from("purchase_orders").select("id, po_number, title, status, company_id")
            .eq("project_id", projectId).eq("company_id", companyId).in("status", ["active", "sov_sent", "draft_sov"]);
        if (error || !pos || !pos.length) return [];
        const { data: lines } = await sb().from("po_lines").select("id, po_id, description, group_name, building_type, step_no, is_retention, original_amount, budget_line_id")
            .in("po_id", pos.map(p => p.id)).order("sort_order");
        const poById = new Map(pos.map(p => [p.id, p]));
        return (lines || []).filter(l => !l.is_retention).map(l => ({ ...l, po: poById.get(l.po_id),
            label: `${poById.get(l.po_id).po_number} · ${[l.group_name, l.building_type].filter(Boolean).join(" — ") || "Line"} · ${l.step_no ? "Draw " + l.step_no + " " : ""}${l.description}` }));
    }

    function dialog(title, html) {
        return new Promise(resolve => {
            const el = document.createElement("div");
            el.className = "popup-overlay";
            el.innerHTML = `<div class="popup po-popup--wide" role="dialog" aria-modal="true"><div class="po-pop-head"><h2>${esc(title)}</h2></div><div class="po-pop-body">${html}
                <p class="auth-message" data-msg></p>
                <div class="popup-buttons"><button type="button" class="auth-button auth-button--secondary" data-skip>Skip</button><button type="button" class="auth-button" data-ok>Apply</button></div></div></div>`;
            document.body.appendChild(el);
            document.body.classList.add("popup-active");
            const done = v => { el.remove(); if (!document.querySelector(".popup-overlay:not(.hidden)")) document.body.classList.remove("popup-active"); resolve(v); };
            el.addEventListener("click", e => { if (e.target.closest("[data-skip]")) done(null); });
            el._finish = done;
            el._ok = fn => el.querySelector("[data-ok]").addEventListener("click", () => fn(el));
            resolve.el = el;
            setTimeout(() => el.querySelector("select, input") && el.querySelector("select, input").focus(), 50);
            dialog.last = el;
        });
    }

    /* ---------- VPO ---------- */
    async function vpo(v) {
        if (!v || !v.vendor_id) return false;   // a client VPO has no vendor PO
        const lines = await vendorLines(v.project_id, v.vendor_id);
        if (!lines.length) return false;
        const amount = num(v.price);
        const p = dialog(`Apply ${v.vpo_number || "this VPO"} to ${v.vendor_name || "the vendor"}'s PO?`, `
            <p class="auth-inline-copy">A VPO adjusts an existing line. The line keeps its original amount and shows this change with its note.</p>
            <form class="auth-form" onsubmit="return false">
                <label class="auth-field">PO line<select data-line>${lines.map(l => `<option value="${l.id}">${esc(l.label)}</option>`).join("")}</select></label>
                <label class="auth-field">Amount ($) <small>— a minus sign lowers the line</small><input type="text" inputmode="decimal" data-amt value="${esc(amount || "")}"></label>
                <label class="auth-field">Note<textarea rows="2" maxlength="500" data-note>${esc(String(v.change_in_scope || v.reason_for_report || "").trim().slice(0, 500))}</textarea></label>
            </form>`);
        const el = dialog.last;
        el._ok(async () => {
            const lineId = el.querySelector("[data-line]").value, amt = Math.round(num(el.querySelector("[data-amt]").value) * 100) / 100, note = el.querySelector("[data-note]").value.trim();
            const msg = el.querySelector("[data-msg]");
            if (!amt) { msg.textContent = "Enter an amount."; return; }
            const line = lines.find(l => l.id === lineId);
            const { error } = await sb().from("po_line_changes").insert({ po_line_id: lineId, po_id: line.po_id, kind: "vpo", vpo_id: v.id, ref_number: v.vpo_number || null,
                amount: amt, note: note || null, created_by: me().id || null, created_by_name: me().full_name || me().username || "Staff" });
            if (error) { msg.textContent = /row-level|permission/i.test(error.message) ? "You don't have permission to change this PO. Ask the PM or Accounting to apply it from the PO page." : "Couldn't apply it. " + error.message; return; }
            el._finish(true);
            toast(`${v.vpo_number || "VPO"} applied to ${line.po.po_number}.`);
            window.ProjectPO && window.ProjectPO.reload();
        });
        return p;
    }

    /* ---------- back charge ---------- */
    async function bc(b) {
        if (!b || !b.vendor_to_charge_id) return false;
        const from = await vendorLines(b.project_id, b.vendor_to_charge_id);
        if (!from.length) return false;
        const to = b.vendor_to_cr_back_id ? await vendorLines(b.project_id, b.vendor_to_cr_back_id) : [];
        const p = dialog(`Apply ${b.bc_number || "this back charge"} to the POs?`, `
            <p class="auth-inline-copy">The money moves from ${esc(b.vendor_to_charge_name || "the charged vendor")} to whoever did the fix. The project budget doesn't change. If they've already billed past the new amount, the difference comes off their next payment.</p>
            <form class="auth-form" onsubmit="return false">
                <label class="auth-field">Take it from (${esc(b.vendor_to_charge_name || "")})<select data-from>${from.map(l => `<option value="${l.id}">${esc(l.label)}</option>`).join("")}</select></label>
                <label class="auth-field">Give it to (${esc(b.vendor_to_cr_back_name || "who did the fix")})<select data-to>
                    ${to.map(l => `<option value="${l.id}">${esc(l.label)}</option>`).join("")}
                    <option value="">Miscellaneous line in the same category (no PO / Leeward crew)</option></select></label>
                <label class="auth-field">Amount ($)<input type="text" inputmode="decimal" data-amt value="${esc(Math.abs(num(b.price)) || "")}"></label>
                <label class="auth-field">Note<textarea rows="2" maxlength="500" data-note>${esc(String(b.change_in_scope || b.reason_for_report || "").trim().slice(0, 500))}</textarea></label>
            </form>`);
        const el = dialog.last;
        el._ok(async () => {
            const amt = Math.abs(num(el.querySelector("[data-amt]").value)), msg = el.querySelector("[data-msg]");
            if (!amt) { msg.textContent = "Enter an amount."; return; }
            const { error } = await sb().rpc("po_apply_back_charge", {
                p_back_charge_id: b.id, p_from_line: el.querySelector("[data-from]").value, p_to_line: el.querySelector("[data-to]").value || null,
                p_amount: amt, p_note: el.querySelector("[data-note]").value.trim() || null });
            if (error) { msg.textContent = /not_allowed/.test(error.message) ? "You don't have permission to change these POs. Ask the PM or Accounting to apply it from the PO page." : "Couldn't apply it. " + error.message; return; }
            el._finish(true);
            toast(`${b.bc_number || "Back charge"} applied.`);
            window.ProjectPO && window.ProjectPO.reload();
        });
        return p;
    }

    /* ---------- pick a filed VPO / BC that isn't on a PO yet ---------- */
    async function pick(projectId, kind) {
        const table = kind === "bc" ? "back_charges" : "vpos";
        const [{ data: rows }, { data: used }] = await Promise.all([
            sb().from(table).select("*").eq("project_id", projectId).order("created_at", { ascending: false }),
            sb().from("po_line_changes").select(kind === "bc" ? "back_charge_id" : "vpo_id").not(kind === "bc" ? "back_charge_id" : "vpo_id", "is", null)
        ]);
        const done = new Set((used || []).map(u => u.back_charge_id || u.vpo_id));
        const open = (rows || []).filter(r => !done.has(r.id) && (kind === "bc" ? r.vendor_to_charge_id : r.vendor_id));
        if (!open.length) { toast(kind === "bc" ? "No back charges waiting to be applied on this project." : "No vendor VPOs waiting to be applied on this project.", "info"); return; }
        dialog(kind === "bc" ? "Apply a back charge" : "Apply a VPO", `<div class="po-pick">${open.map(r => `<button type="button" class="po-pick-row" data-pick="${r.id}">
            <span><strong>${esc(r.bc_number || r.vpo_number || "")}</strong><br><small class="dr-muted">${esc(kind === "bc" ? `${r.vendor_to_charge_name || ""} → ${r.vendor_to_cr_back_name || ""}` : r.vendor_name || "")}</small></span>
            <span class="acct-num">${money(r.price)}</span></button>`).join("")}</div>`);
        const el = dialog.last;
        el.querySelector("[data-ok]").hidden = true;
        el.addEventListener("click", async e => {
            const b = e.target.closest("[data-pick]"); if (!b) return;
            const row = open.find(r => r.id === b.dataset.pick);
            el._finish(null);
            const res = kind === "bc" ? await bc(row) : await vpo(row);
            if (res === false) toast("That vendor has no open PO on this project.", "info");
        });
    }

    window.POApply = { vpo, bc, pick };
})();
