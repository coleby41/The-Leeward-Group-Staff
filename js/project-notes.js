/* ===========================================================
   PROJECT NOTES + PROJECT CONTACTS — Project Overview (pages/projects.html)

   Two sections, both "Shown to vendors", both saved on the project's one
   project_notes row:
     - Project notes (2026-12-10): tagged notes — Hours, Door code, Parking …
       column `notes` [{ tag, text }]
     - Project contacts (2026-12-13): role, name, email or phone —
       column `contacts` [{ role, name, reach }]
       (sql/supabase-project-notes-contacts.sql)

   Every vendor awarded on the project sees them on their project Overview in
   the Vendor Portal (vendor-api "project" -> notes.items / notes.contacts),
   in matching "Project notes" and "Project contacts" sections.

   The cards only read. "Edit" opens a corporate popup (navy letterhead)
   with the rows and Save / Cancel.
=========================================================== */
(function () {
    "use strict";

    const TAGS = ["Hours", "Door code", "Parking", "Staging", "Safety", "Deliveries", "Restrooms", "Other"];
    const QUICK = ["Hours", "Door code", "Parking", "Staging", "Safety"];
    const ROLES = ["Project manager", "Superintendent", "Site lead", "Accounting", "Office"];
    const $ = id => document.getElementById(id);
    const db = () => window.supabaseClient;
    const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

    let project = null;
    let notes = [];          // [{ tag, text }]
    let contacts = [];       // [{ role, name, reach }]
    let meta = null;         // { updated_at, updated_by_name }
    let setupMissing = false;
    let contactsMissing = false; // the contacts column isn't there yet (SQL not run)

    let mode = null;         // "notes" | "contacts" while the popup is open
    let draft = [];

    function staffName() {
        const p = window.currentSupabaseProfile;
        return p?.full_name || p?.username || "Staff";
    }
    const day = iso => iso ? new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "";
    const isEmail = v => String(v || "").includes("@");
    const ICON_MAIL = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/></svg>`;
    const ICON_PHONE = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 16.9v3a2 2 0 01-2.2 2 19.8 19.8 0 01-8.6-3.1 19.5 19.5 0 01-6-6A19.8 19.8 0 012.1 4.2 2 2 0 014.1 2h3a2 2 0 012 1.7c.1.9.4 1.8.7 2.7a2 2 0 01-.5 2.1L8 9.8a16 16 0 006 6l1.3-1.3a2 2 0 012.1-.4c.9.3 1.8.6 2.7.7a2 2 0 011.7 2z"/></svg>`;
    const ICON_PEN = `<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M3 17.25V21h3.75L17.8 9.94l-3.75-3.75L3 17.25zm17.7-10.2a1 1 0 000-1.41l-2.34-2.34a1 1 0 00-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z"/></svg>`;
    function reachHtml(reach) {
        const r = String(reach || "").trim();
        if (!r) return "";
        return isEmail(r)
            ? `<a class="pinfo-link" href="mailto:${esc(r)}">${ICON_MAIL}<span>${esc(r)}</span></a>`
            : `<a class="pinfo-link" href="tel:${esc(r.replace(/[^\d+]/g, ""))}">${ICON_PHONE}<span>${esc(r)}</span></a>`;
    }

    async function load() {
        let res = await db().from("project_notes").select("notes, contacts, updated_at, updated_by_name").eq("project_id", project.id).maybeSingle();
        contactsMissing = false;
        if (res.error) {
            contactsMissing = true;
            res = await db().from("project_notes").select("notes, updated_at, updated_by_name").eq("project_id", project.id).maybeSingle();
        }
        const { data, error } = res;
        setupMissing = !!error;
        if (error) console.warn("project_notes:", error.message);
        notes = Array.isArray(data?.notes) ? data.notes.filter(n => n && n.text) : [];
        contacts = Array.isArray(data?.contacts) ? data.contacts.filter(c => c && (c.name || c.reach)) : [];
        meta = data ? { updated_at: data.updated_at, updated_by_name: data.updated_by_name } : null;
        renderNotes();
        renderContacts();
    }

    // 2026-12-13 mockup: "Last updated … by …" on the left, an outlined
    // pencil button on the right.
    function footHtml(id, label) {
        return `
            <div class="pinfo-foot">
                <span>${meta?.updated_at ? `Last updated ${esc(day(meta.updated_at))}${meta.updated_by_name ? ` by ${esc(meta.updated_by_name)}` : ""}` : ""}</span>
                <button type="button" class="pinfo-edit" id="${id}">${ICON_PEN}${label}</button>
            </div>`;
    }

    function renderNotes(message) {
        const box = $("povNotesBody");
        if (!box) return;
        if (setupMissing) { box.innerHTML = `<p class="pov-empty">Project notes aren't set up yet. Ask IT to run sql/supabase-vendor-project-tabs.sql.</p>`; return; }
        box.innerHTML = `
            ${notes.length
                ? `<div class="pinfo-notes">${notes.map(n => `
                    <div class="pinfo-note${String(n.text).length > 24 ? " pinfo-note--long" : ""}">
                        <span class="pinfo-note-label">${esc(n.tag)}</span>
                        <span class="pinfo-note-value">${esc(n.text)}</span>
                    </div>`).join("")}</div>`
                : `<p class="pov-empty">No notes yet. Add site hours, the door code, parking and anything else vendors need before they show up.</p>`}
            ${footHtml("pnotesEdit", notes.length ? "Edit notes" : "Add notes")}
            ${message ? `<p class="pnotes-msg">${esc(message)}</p>` : ""}`;
        $("pnotesEdit").addEventListener("click", () => openEditor("notes"));
    }

    function renderContacts(message) {
        const box = $("povContactsBody");
        if (!box) return;
        if (setupMissing || contactsMissing) { box.innerHTML = `<p class="pov-empty">Project contacts aren't set up yet. Ask IT to run sql/supabase-project-notes-contacts.sql.</p>`; return; }
        box.innerHTML = `
            ${contacts.length
                ? `<div class="pinfo-contacts">${contacts.map(c => `
                    <div class="pinfo-contact">
                        <div class="pinfo-contact-who"><strong>${esc(c.name || "—")}</strong>${c.role ? `<span class="pinfo-contact-role">${esc(c.role)}</span>` : ""}</div>
                        ${reachHtml(c.reach) || `<span class="pov-empty">No email or phone</span>`}
                    </div>`).join("")}</div>`
                : `<p class="pov-empty">No contacts yet. Add who vendors should call or email about this project.</p>`}
            ${footHtml("pcontactsEdit", contacts.length ? "Edit contacts" : "Add contacts")}
            ${message ? `<p class="pnotes-msg">${esc(message)}</p>` : ""}`;
        $("pcontactsEdit").addEventListener("click", () => openEditor("contacts"));
    }

    /* ---------- edit popup (shared by both sections) ---------- */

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
                        <h2 id="pnotesPopupTitle"></h2>
                        <p class="aa-files-popup-subtitle" id="pnotesPopupSub"></p>
                    </div>
                    <button type="button" class="file-preview-close-btn" id="pnotesCloseBtn" aria-label="Close">✕</button>
                </div>
                <div class="pnotes-popup-body" id="pnotesPopupBody"></div>
                <div class="pnotes-popup-foot">
                    <p class="pnotes-msg is-error" id="pnotesPopupMsg" hidden></p>
                    <button type="button" class="auth-button auth-button--secondary" id="pnotesCancel">Cancel</button>
                    <button type="button" class="auth-button" id="pnotesSave">Save</button>
                </div>
            </div>`;
        document.body.appendChild(overlay);
        $("pnotesCloseBtn").addEventListener("click", closeEditor);
        $("pnotesCancel").addEventListener("click", closeEditor);
        $("pnotesSave").addEventListener("click", save);
        overlay.addEventListener("click", e => { if (e.target === overlay) closeEditor(); });
        document.addEventListener("keydown", e => { if (mode && e.key === "Escape") closeEditor(); });
    }

    function openEditor(which) {
        ensurePopup();
        mode = which;
        const who = `Every vendor awarded on ${project?.name || "this project"} sees these on their Overview in the Vendor Portal.`;
        if (mode === "notes") {
            draft = notes.map(n => ({ ...n }));
            if (!draft.length) draft.push({ tag: "Hours", text: "" });
            $("pnotesPopupTitle").textContent = "Edit project notes";
        } else {
            draft = contacts.map(c => ({ ...c }));
            if (!draft.length) draft.push({ role: "Project manager", name: "", reach: "" });
            $("pnotesPopupTitle").textContent = "Edit project contacts";
        }
        $("pnotesPopupSub").textContent = who;
        setPopupMsg("");
        const btn = $("pnotesSave"); btn.disabled = false; btn.textContent = mode === "notes" ? "Save notes" : "Save contacts";
        renderEditor();
        $("pnotesOverlay").classList.remove("hidden");
        document.body.classList.add("popup-active");
        $("pnotesPopupBody").querySelector("input, textarea")?.focus();
    }

    function closeEditor() {
        mode = null;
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

    function notesRowsHtml() {
        return draft.map((n, i) => `
            <div class="pnotes-edit-row">
                <label class="pnotes-field pnotes-field--tag">
                    <span>Tag</span>
                    <select class="pnotes-select" data-i="${i}" data-f="tag">${TAGS.concat(TAGS.includes(n.tag) ? [] : [n.tag]).map(t => `<option${t === n.tag ? " selected" : ""}>${esc(t)}</option>`).join("")}</select>
                </label>
                <label class="pnotes-field pnotes-field--text">
                    <span>Note</span>
                    <textarea class="pnotes-input" data-i="${i}" data-f="text" rows="3" maxlength="300" placeholder="Write the note">${esc(n.text)}</textarea>
                </label>
                <button type="button" class="pnotes-remove" data-remove="${i}" aria-label="Remove ${esc(n.tag)} note">✕</button>
            </div>`).join("");
    }

    function contactRowsHtml() {
        return draft.map((c, i) => `
            <div class="pnotes-edit-row pcontacts-edit-row">
                <label class="pnotes-field pcontacts-field--role">
                    <span>Project role</span>
                    <input class="pnotes-input pnotes-input--line" data-i="${i}" data-f="role" list="pcontactsRoles" maxlength="60" value="${esc(c.role)}" placeholder="e.g. Superintendent">
                </label>
                <label class="pnotes-field pcontacts-field--name">
                    <span>Name</span>
                    <input class="pnotes-input pnotes-input--line" data-i="${i}" data-f="name" maxlength="80" value="${esc(c.name)}" placeholder="Full name">
                </label>
                <label class="pnotes-field pcontacts-field--reach">
                    <span>Email or phone</span>
                    <input class="pnotes-input pnotes-input--line" data-i="${i}" data-f="reach" maxlength="120" value="${esc(c.reach)}" placeholder="name@company.com or 910-555-0100">
                </label>
                <button type="button" class="pnotes-remove" data-remove="${i}" aria-label="Remove ${esc(c.name || "contact")}">✕</button>
            </div>`).join("") + `<datalist id="pcontactsRoles">${ROLES.map(r => `<option value="${esc(r)}"></option>`).join("")}</datalist>`;
    }

    function renderEditor() {
        const body = $("pnotesPopupBody");
        const empty = `<p class="pov-empty">Nothing here yet. Add one below.</p>`;
        const quick = mode === "notes"
            ? `<div class="pnotes-quick"><span>Add a note</span>${QUICK.filter(t => !draft.some(n => n.tag === t)).concat(["Other"]).map(t => `<button type="button" data-add="${esc(t)}">+ ${esc(t)}</button>`).join("")}</div>`
            : `<div class="pnotes-quick"><button type="button" data-add="contact">+ Add contact</button></div>`;
        body.innerHTML = `<div class="pnotes-edit">${draft.length ? (mode === "notes" ? notesRowsHtml() : contactRowsHtml()) : empty}</div>${quick}`;

        body.querySelectorAll("[data-f]").forEach(el => {
            const evt = el.tagName === "SELECT" ? "change" : "input";
            if (el.tagName === "TEXTAREA") autoGrow(el);
            el.addEventListener(evt, () => {
                draft[el.dataset.i][el.dataset.f] = el.value;
                if (el.tagName === "TEXTAREA") autoGrow(el);
            });
        });
        body.querySelectorAll("[data-remove]").forEach(el => el.addEventListener("click", () => { draft.splice(Number(el.dataset.remove), 1); renderEditor(); }));
        body.querySelectorAll("[data-add]").forEach(el => el.addEventListener("click", () => {
            draft.push(mode === "notes" ? { tag: el.dataset.add, text: "" } : { role: "", name: "", reach: "" });
            renderEditor();
            const rows = body.querySelectorAll(".pnotes-edit-row");
            rows[rows.length - 1]?.querySelector("input, textarea")?.focus();
        }));
    }

    async function save() {
        const btn = $("pnotesSave");
        const label = btn.textContent;
        const now = new Date().toISOString();
        const row = { project_id: project.id, updated_at: now, updated_by_name: staffName() };
        let cleanNotes, cleanContacts;
        if (mode === "notes") {
            cleanNotes = draft.map(n => ({ tag: String(n.tag || "Other").trim(), text: String(n.text || "").trim() })).filter(n => n.text);
            row.notes = cleanNotes;
        } else {
            cleanContacts = draft.map(c => ({ role: String(c.role || "").trim(), name: String(c.name || "").trim(), reach: String(c.reach || "").trim() })).filter(c => c.name || c.reach);
            if (cleanContacts.some(c => !c.name)) { setPopupMsg("Every contact needs a name."); return; }
            if (cleanContacts.some(c => !c.reach)) { setPopupMsg("Every contact needs an email or phone number."); return; }
            row.contacts = cleanContacts;
        }
        btn.disabled = true; btn.textContent = "Saving…";
        setPopupMsg("");
        const { error } = await db().from("project_notes").upsert(row, { onConflict: "project_id" });
        if (error) { console.error("project_notes save failed:", error); btn.disabled = false; btn.textContent = label; setPopupMsg(error.message || "Couldn't save."); return; }
        meta = { updated_at: now, updated_by_name: staffName() };
        const saved = mode;
        closeEditor();
        if (saved === "notes") { notes = cleanNotes; renderNotes("Saved. Vendors on this project see these now."); renderContacts(); }
        else { contacts = cleanContacts; renderContacts("Saved. Vendors on this project see these now."); renderNotes(); }
    }

    window.addEventListener("project-shell:ready", e => {
        project = e.detail && e.detail.project;
        if (!project || !$("povNotesBody")) return;
        (function wait(n) { if (db()) load(); else if (n < 50) setTimeout(() => wait(n + 1), 100); })(0);
    });
})();
