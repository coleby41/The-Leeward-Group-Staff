/* ===========================================================
   PROJECT NOTES — Project Overview (pages/projects.html), 2026-12-10

   Tagged notes for vendors: Hours, Door code, Parking, Staging … Saved in
   project_notes (sql/supabase-vendor-project-tabs.sql). Every vendor
   awarded on the project sees them on their project Overview in the
   Vendor Portal (vendor-api "project").

   Reads first; "Edit" turns the list into rows (tag + text + remove),
   with quick-add buttons and Save / Cancel.
=========================================================== */
(function () {
    "use strict";

    const TAGS = ["Hours", "Door code", "Parking", "Staging", "Safety", "Deliveries", "Restrooms", "Other"];
    const QUICK = ["Hours", "Door code", "Parking", "Staging", "Safety"];
    const $ = id => document.getElementById(id);
    const db = () => window.supabaseClient;
    const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

    let project = null;
    let notes = [];        // [{ tag, text }]
    let meta = null;       // { updated_at, updated_by_name }
    let editing = false;
    let draft = [];
    let setupMissing = false;

    function staffName() {
        const p = window.currentSupabaseProfile;
        return p?.full_name || p?.username || "Staff";
    }
    const day = iso => iso ? new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "";

    async function load() {
        const { data, error } = await db().from("project_notes").select("notes, updated_at, updated_by_name").eq("project_id", project.id).maybeSingle();
        setupMissing = !!error;
        if (error) console.warn("project_notes:", error.message);
        notes = Array.isArray(data?.notes) ? data.notes.filter(n => n && n.text) : [];
        meta = data ? { updated_at: data.updated_at, updated_by_name: data.updated_by_name } : null;
        render();
    }

    function render(message) {
        const box = $("povNotesBody");
        if (!box) return;
        if (setupMissing) { box.innerHTML = `<p class="pov-empty">Project notes aren't set up yet. Ask IT to run sql/supabase-vendor-project-tabs.sql.</p>`; return; }
        if (!editing) {
            box.innerHTML = `
                ${notes.length
                    ? `<div class="pnotes-list">${notes.map(n => `<div class="pnotes-row"><span class="pnotes-tag">${esc(n.tag)}</span><span class="pnotes-text">${esc(n.text)}</span></div>`).join("")}</div>`
                    : `<p class="pov-empty">No notes yet. Add site hours, the door code, parking and anything else vendors need before they show up.</p>`}
                <div class="pnotes-foot">
                    <button type="button" class="pnotes-link" id="pnotesEdit">${notes.length ? "Edit notes" : "Add notes"}</button>
                    ${meta?.updated_at ? `<span>Updated ${esc(day(meta.updated_at))}${meta.updated_by_name ? ` by ${esc(meta.updated_by_name)}` : ""}</span>` : ""}
                </div>
                ${message ? `<p class="pnotes-msg">${esc(message)}</p>` : ""}`;
            $("pnotesEdit").addEventListener("click", () => { editing = true; draft = notes.map(n => ({ ...n })); if (!draft.length) draft.push({ tag: "Hours", text: "" }); render(); });
            return;
        }
        box.innerHTML = `
            <p class="pnotes-help">Every vendor awarded on this project sees these on their Overview in the Vendor Portal.</p>
            <div class="pnotes-edit">${draft.map((n, i) => `
                <div class="pnotes-edit-row">
                    <select class="pnotes-select" data-i="${i}" aria-label="Tag">${TAGS.concat(TAGS.includes(n.tag) ? [] : [n.tag]).map(t => `<option${t === n.tag ? " selected" : ""}>${esc(t)}</option>`).join("")}</select>
                    <input class="pnotes-input" data-i="${i}" value="${esc(n.text)}" maxlength="300" aria-label="${esc(n.tag)} note" placeholder="Write the note">
                    <button type="button" class="pnotes-remove" data-remove="${i}" aria-label="Remove ${esc(n.tag)} note">✕</button>
                </div>`).join("")}
            </div>
            <div class="pnotes-quick"><span>Add a note:</span>${QUICK.filter(t => !draft.some(n => n.tag === t)).concat(["Other"]).map(t => `<button type="button" data-add="${esc(t)}">+ ${esc(t)}</button>`).join("")}</div>
            <div class="pnotes-actions">
                <button type="button" class="auth-button" id="pnotesSave">Save notes</button>
                <button type="button" class="auth-button auth-button--secondary pnotes-cancel" id="pnotesCancel">Cancel</button>
            </div>
            ${message ? `<p class="pnotes-msg is-error">${esc(message)}</p>` : ""}`;
        box.querySelectorAll(".pnotes-select").forEach(el => el.addEventListener("change", () => { draft[el.dataset.i].tag = el.value; }));
        box.querySelectorAll(".pnotes-input").forEach(el => el.addEventListener("input", () => { draft[el.dataset.i].text = el.value; }));
        box.querySelectorAll("[data-remove]").forEach(el => el.addEventListener("click", () => { draft.splice(Number(el.dataset.remove), 1); render(); }));
        box.querySelectorAll("[data-add]").forEach(el => el.addEventListener("click", () => {
            draft.push({ tag: el.dataset.add, text: "" });
            render();
            const inputs = box.querySelectorAll(".pnotes-input"); inputs[inputs.length - 1]?.focus();
        }));
        $("pnotesCancel").addEventListener("click", () => { editing = false; render(); });
        $("pnotesSave").addEventListener("click", save);
    }

    async function save() {
        const btn = $("pnotesSave");
        const clean = draft.map(n => ({ tag: String(n.tag || "Other").trim(), text: String(n.text || "").trim() })).filter(n => n.text);
        btn.disabled = true; btn.textContent = "Saving…";
        const now = new Date().toISOString();
        const { error } = await db().from("project_notes").upsert({ project_id: project.id, notes: clean, updated_at: now, updated_by_name: staffName() }, { onConflict: "project_id" });
        if (error) { console.error("project_notes save failed:", error); btn.disabled = false; btn.textContent = "Save notes"; render(error.message || "Couldn't save the notes."); return; }
        notes = clean; meta = { updated_at: now, updated_by_name: staffName() }; editing = false;
        render("Saved. Vendors on this project see these now.");
    }

    window.addEventListener("project-shell:ready", e => {
        project = e.detail && e.detail.project;
        if (!project || !$("povNotesBody")) return;
        (function wait(n) { if (db()) load(); else if (n < 50) setTimeout(() => wait(n + 1), 100); })(0);
    });
})();
