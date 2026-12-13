/* ===========================================================
   PROJECT NOTES — Project Overview (pages/projects.html), 2026-12-10

   Tagged notes for vendors: Hours, Door code, Parking, Staging … Saved in
   project_notes (sql/supabase-vendor-project-tabs.sql). Every vendor
   awarded on the project sees them on their project Overview in the
   Vendor Portal (vendor-api "project").

   Reads first; "Edit notes" opens a corporate popup (navy letterhead)
   with the rows (tag + note + remove), quick-add buttons and Save / Cancel.
=========================================================== */
(function () {
    "use strict";

    const TAGS = ["Hours", "Door code", "Parking", "Staging", "Safety", "Deliveries", "Restrooms", "Contact", "Other"];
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
    let staffList = null;  // active staff_users, loaded the first time the popup opens
    let picking = false;   // staff picker open inside the popup

    // 2026-12-13: Leeward staff can be added as "Contact" notes so vendors
    // know who to call. Picked from active staff (name, job title, phone,
    // email from Account Settings) and saved as a snapshot line of text, so
    // the Vendor Portal shows them with no changes there. A later change to
    // that person's phone doesn't update the note — re-add them.
    function contactLine(c) {
        const who = [c.full_name || c.username, c.job_title && `(${c.job_title})`, "— The Leeward Group"].filter(Boolean).join(" ");
        return [who, c.phone, c.email].filter(Boolean).join(" · ").slice(0, 300);
    }
    async function loadStaff() {
        if (staffList) return;
        const base = "id, full_name, username, job_title, phone";
        let res = await db().from("staff_users").select(`${base}, email`).eq("active", true).order("full_name");
        if (res.error) res = await db().from("staff_users").select(base).eq("active", true).order("full_name");
        if (res.error) console.warn("staff_users:", res.error.message);
        staffList = res.data || [];
    }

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
        box.innerHTML = `
            ${notes.length
                ? `<div class="pnotes-list">${notes.map(n => `<div class="pnotes-row"><span class="pnotes-tag">${esc(n.tag)}</span><span class="pnotes-text">${esc(n.text)}</span></div>`).join("")}</div>`
                : `<p class="pov-empty">No notes yet. Add site hours, the door code, parking and anything else vendors need before they show up.</p>`}
            <div class="pnotes-foot">
                <button type="button" class="pnotes-link" id="pnotesEdit">${notes.length ? "Edit notes" : "Add notes"}</button>
                ${meta?.updated_at ? `<span>Updated ${esc(day(meta.updated_at))}${meta.updated_by_name ? ` by ${esc(meta.updated_by_name)}` : ""}</span>` : ""}
            </div>
            ${message ? `<p class="pnotes-msg">${esc(message)}</p>` : ""}`;
        $("pnotesEdit").addEventListener("click", openEditor);
    }

    /* ---------- edit popup (2026-12-13: edits moved out of the card into a
       corporate popup — the inline editor was too cramped) ---------- */

    function ensurePopup() {
        if ($("pnotesOverlay")) return;
        const overlay = document.createElement("div");
        overlay.className = "popup-overlay hidden";
        overlay.id = "pnotesOverlay";
        overlay.innerHTML = `
            <div class="popup popup--corporate pnotes-popup" role="dialog" aria-modal="true" aria-labelledby="pnotesPopupTitle">
                <div class="aa-files-popup-header">
                    <div>
                        <p class="aa-files-popup-eyebrow">The Leeward Group</p>
                        <h2 id="pnotesPopupTitle">Edit project notes</h2>
                        <p class="aa-files-popup-subtitle" id="pnotesPopupSub"></p>
                    </div>
                    <button type="button" class="file-preview-close-btn" id="pnotesCloseBtn" aria-label="Close">✕</button>
                </div>
                <div class="pnotes-popup-body" id="pnotesPopupBody"></div>
                <div class="pnotes-popup-foot">
                    <p class="pnotes-msg is-error" id="pnotesPopupMsg" hidden></p>
                    <button type="button" class="auth-button auth-button--secondary" id="pnotesCancel">Cancel</button>
                    <button type="button" class="auth-button" id="pnotesSave">Save notes</button>
                </div>
            </div>`;
        document.body.appendChild(overlay);
        $("pnotesCloseBtn").addEventListener("click", closeEditor);
        $("pnotesCancel").addEventListener("click", closeEditor);
        $("pnotesSave").addEventListener("click", save);
        overlay.addEventListener("click", e => { if (e.target === overlay) closeEditor(); });
        document.addEventListener("keydown", e => { if (editing && e.key === "Escape") closeEditor(); });
    }

    function openEditor() {
        ensurePopup();
        editing = true;
        draft = notes.map(n => ({ ...n }));
        if (!draft.length) draft.push({ tag: "Hours", text: "" });
        $("pnotesPopupSub").textContent = `Every vendor awarded on ${project?.name || "this project"} sees these on their Overview in the Vendor Portal.`;
        setPopupMsg("");
        const btn = $("pnotesSave"); btn.disabled = false; btn.textContent = "Save notes";
        picking = false;
        renderEditor();
        loadStaff().then(() => { if (editing) renderEditor(); });
        $("pnotesOverlay").classList.remove("hidden");
        document.body.classList.add("popup-active");
        $("pnotesPopupBody").querySelector(".pnotes-input")?.focus();
    }

    function closeEditor() {
        editing = false;
        $("pnotesOverlay")?.classList.add("hidden");
        document.body.classList.remove("popup-active");
    }

    function setPopupMsg(text) {
        const el = $("pnotesPopupMsg");
        if (!el) return;
        el.textContent = text || "";
        el.hidden = !text;
    }

    function autoGrow(el) { el.style.height = "auto"; el.style.height = `${el.scrollHeight + 2}px`; }

    function contactPickerHtml() {
        if (!staffList) return `<div class="pnotes-picker"><p class="pov-empty">Loading staff…</p></div>`;
        const added = new Set(draft.map(n => String(n.staff_id || "")).filter(Boolean));
        const list = staffList.filter(c => !added.has(String(c.id)));
        if (!list.length) return `<div class="pnotes-picker"><p class="pov-empty">${staffList.length ? "Every staff member is already added." : "No staff found."}</p></div>`;
        return `<div class="pnotes-picker" role="list" aria-label="Staff">${list.map(c => `
            <button type="button" class="pnotes-picker-item" data-pick-contact="${esc(c.id)}">
                <span class="pnotes-picker-name">${esc(c.full_name || c.username)}</span>
                <span class="pnotes-picker-meta">${esc(c.job_title || "No job title")}</span>
                <span class="pnotes-picker-meta">${esc([c.phone, c.email].filter(Boolean).join(" · ") || "No phone on file")}</span>
            </button>`).join("")}</div>`;
    }

    function renderEditor() {
        const body = $("pnotesPopupBody");
        body.innerHTML = `
            <div class="pnotes-edit">${draft.length ? draft.map((n, i) => `
                <div class="pnotes-edit-row">
                    <label class="pnotes-field pnotes-field--tag">
                        <span>Tag</span>
                        <select class="pnotes-select" data-i="${i}">${TAGS.concat(TAGS.includes(n.tag) ? [] : [n.tag]).map(t => `<option${t === n.tag ? " selected" : ""}>${esc(t)}</option>`).join("")}</select>
                    </label>
                    <label class="pnotes-field pnotes-field--text">
                        <span>Note</span>
                        <textarea class="pnotes-input" data-i="${i}" rows="2" maxlength="300" placeholder="Write the note">${esc(n.text)}</textarea>
                    </label>
                    <button type="button" class="pnotes-remove" data-remove="${i}" aria-label="Remove ${esc(n.tag)} note">✕</button>
                </div>`).join("") : `<p class="pov-empty">No notes. Add one below.</p>`}
            </div>
            <div class="pnotes-quick"><span>Add a note</span>${QUICK.filter(t => !draft.some(n => n.tag === t)).concat(["Other"]).map(t => `<button type="button" data-add="${esc(t)}">+ ${esc(t)}</button>`).join("")}<button type="button" class="pnotes-quick-contact" id="pnotesPickContact" aria-expanded="${picking}">+ Staff contact</button></div>
            ${picking ? contactPickerHtml() : ""}`;
        body.querySelectorAll(".pnotes-select").forEach(el => el.addEventListener("change", () => { draft[el.dataset.i].tag = el.value; }));
        body.querySelectorAll(".pnotes-input").forEach(el => {
            autoGrow(el);
            el.addEventListener("input", () => { draft[el.dataset.i].text = el.value; autoGrow(el); });
        });
        body.querySelectorAll("[data-remove]").forEach(el => el.addEventListener("click", () => { draft.splice(Number(el.dataset.remove), 1); renderEditor(); }));
        $("pnotesPickContact")?.addEventListener("click", () => { picking = !picking; renderEditor(); });
        body.querySelectorAll("[data-pick-contact]").forEach(el => el.addEventListener("click", () => {
            const c = (staffList || []).find(x => String(x.id) === el.dataset.pickContact);
            if (!c) return;
            draft.push({ tag: "Contact", text: contactLine(c), staff_id: c.id });
            picking = false;
            renderEditor();
        }));
        body.querySelectorAll("[data-add]").forEach(el => el.addEventListener("click", () => {
            draft.push({ tag: el.dataset.add, text: "" });
            renderEditor();
            const inputs = body.querySelectorAll(".pnotes-input"); inputs[inputs.length - 1]?.focus();
        }));
    }

    async function save() {
        const btn = $("pnotesSave");
        const clean = draft.map(n => ({ tag: String(n.tag || "Other").trim(), text: String(n.text || "").trim(), ...(n.staff_id ? { staff_id: n.staff_id } : {}) })).filter(n => n.text);
        btn.disabled = true; btn.textContent = "Saving…";
        setPopupMsg("");
        const now = new Date().toISOString();
        const { error } = await db().from("project_notes").upsert({ project_id: project.id, notes: clean, updated_at: now, updated_by_name: staffName() }, { onConflict: "project_id" });
        if (error) { console.error("project_notes save failed:", error); btn.disabled = false; btn.textContent = "Save notes"; setPopupMsg(error.message || "Couldn't save the notes."); return; }
        notes = clean; meta = { updated_at: now, updated_by_name: staffName() };
        closeEditor();
        render("Saved. Vendors on this project see these now.");
    }

    window.addEventListener("project-shell:ready", e => {
        project = e.detail && e.detail.project;
        if (!project || !$("povNotesBody")) return;
        (function wait(n) { if (db()) load(); else if (n < 50) setTimeout(() => wait(n + 1), 100); })(0);
    });
})();
