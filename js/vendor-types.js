(function () {
    "use strict";

    const $ = id => document.getElementById(id);
    const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
    const db = () => window.supabaseClient;
    const may = k => !!(window.Permissions && window.Permissions.hasPermission(k));
    const TYPES = [["Vendor", "Vendors"], ["Utility", "Utilities"], ["Supplier", "Suppliers"]];
    const say = (n, one, many) => `${n} ${n === 1 ? one : many || one + "s"}`;

    let rows = [], filter = "all", busy = false, undo = null;
    const picked = new Set();

    async function all(build) {
        const out = [];
        for (let from = 0; ; from += 1000) {
            const { data, error } = await build().range(from, from + 999);
            if (error) throw error;
            out.push(...(data || []));
            if (!data || data.length < 1000) return out;
        }
    }

    const cleanEmail = e => { const x = String(e || "").trim().toLowerCase(); return /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/.test(x) ? x : ""; };

    async function load() {
        const [companies, contacts, logins, links, tags] = await Promise.all([
            all(() => db().from("Companies").select("id, Name, FriendlyName, CompanyType").order("id")),
            all(() => db().from("Contacts").select("id, company_id, Name, Email, Email2").order("id")),
            all(() => db().from("vendor_users").select("id, company_id, name, email, last_sign_in_at").eq("status", "active").order("id")),
            all(() => db().from("company_tags").select("company_id, tag_id").order("tag_id").order("company_id")),
            all(() => db().from("vendor_tags").select("id, name").order("id")),
        ]);
        const by = new Map(companies.map(c => [String(c.id), { id: c.id, name: String(c.FriendlyName || c.Name || "Unnamed company").trim(), legal: c.Name || "", type: c.CompanyType || "", people: new Map(), portal: false, tags: [] }]));
        contacts.forEach(c => {
            const r = by.get(String(c.company_id)), e = cleanEmail(c.Email) || cleanEmail(c.Email2);
            if (r && e && !r.people.has(e)) r.people.set(e, c.Name || "");
        });
        logins.forEach(u => {
            const r = by.get(String(u.company_id)), e = cleanEmail(u.email);
            if (!r) return;
            if (u.last_sign_in_at) r.portal = true;
            if (e && !r.people.has(e)) r.people.set(e, u.name || "");
        });
        const tagName = new Map(tags.map(t => [t.id, t.name]));
        links.forEach(l => { const r = by.get(String(l.company_id)), n = tagName.get(l.tag_id); if (r && n) r.tags.push(n); });
        rows = [...by.values()].sort((a, b) => a.name.localeCompare(b.name));
        rows.forEach(r => { r.tags.sort(); r.find = [r.name, r.legal, ...r.tags, ...r.people.keys(), ...r.people.values()].join(" ").toLowerCase(); });
    }

    const inFilter = (r, k) => k === "all" || (k === "none" ? !r.type : r.type === k);
    function shown() {
        const q = $("vtSearch").value.trim().toLowerCase(), p = $("vtPortal").value;
        return rows.filter(r => inFilter(r, filter) && (!q || r.find.includes(q))
            && (!p || (p === "none" ? !r.people.size : p === "on" ? r.portal : !r.portal)));
    }

    function render() {
        const list = shown(), edit = may("vendors.add_edit_vendor");
        [...picked].forEach(id => { if (!list.some(r => r.id === id)) picked.delete(id); }); // Only what's on screen can be checked.
        $("vtFilters").innerHTML = [["all", "All"], ...TYPES, ["none", "Not sorted"]].map(([k, l]) => `<button type="button" class="cc-pill" data-filter="${k}" aria-pressed="${filter === k}">${l} ${rows.filter(r => inFilter(r, k)).length}</button>`).join("");
        $("vtBulk").innerHTML = list.length ? `<label class="cc-check"><input type="checkbox" id="vtAll" ${picked.size === list.length ? "checked" : ""}>${picked.size ? `${picked.size} selected` : `Select all ${list.length}`}</label>${edit && picked.size ? `<span class="vt-set"><span>Mark as</span>${TYPES.map(([k]) => `<button type="button" class="vt-type" data-bulk="${k}">${k}</button>`).join("")}</span>` : ""}` : "";
        const box = $("vtAll");
        if (box) box.indeterminate = picked.size > 0 && picked.size < list.length;
        $("vtRows").innerHTML = list.map(r => `<div class="vt-row${picked.has(r.id) ? " is-on" : ""}">
                <input type="checkbox" data-pick="${esc(r.id)}" ${picked.has(r.id) ? "checked" : ""} aria-label="Select ${esc(r.name)}">
                <div class="vt-name"><a href="/pages/vendor.html?id=${encodeURIComponent(r.id)}">${esc(r.name)}</a><small>${esc(r.tags.slice(0, 2).join(", ") || "No tags")}${r.tags.length > 2 ? ` and ${r.tags.length - 2} more` : ""}</small></div>
                <div class="vt-mail ${r.people.size ? "" : "cc-warn"}">${r.people.size ? say(r.people.size, "email") : "No email"}<small>${r.portal ? "On the portal" : "Not on the portal"}</small></div>
                <div class="vt-set" role="group" aria-label="Type for ${esc(r.name)}">${edit ? TYPES.map(([k]) => `<button type="button" class="vt-type" data-type="${k}" data-id="${esc(r.id)}" aria-pressed="${r.type === k}">${k}</button>`).join("") : `<span>${esc(r.type || "Not sorted")}</span>`}</div>
            </div>`).join("");
        $("vtNone").hidden = list.length > 0;
        renderSide(list);
    }

    const chosen = () => { const list = shown(); return picked.size ? list.filter(r => picked.has(r.id)) : list; };
    function emails(list) { const m = new Map(); list.forEach(r => r.people.forEach((name, e) => { if (!m.has(e)) m.set(e, { email: e, name, row: r }); })); return [...m.values()]; }
    function renderSide() {
        const list = chosen(), mail = emails(list), none = list.filter(r => !r.people.size).length;
        $("vtWho").textContent = picked.size ? "For the companies you checked." : filter === "all" && !$("vtSearch").value.trim() && !$("vtPortal").value ? "For every company. Pick Vendors in the list to get only vendors." : "For the companies showing in the list.";
        $("vtFacts").innerHTML = `<p><span>Companies</span><b>${list.length}</b></p><p><span>Emails</span><b>${mail.length}</b></p><p><span>No email on file</span><b class="${none ? "cc-warn" : ""}">${none}</b></p>`;
        $("vtCopy").disabled = $("vtDownload").disabled = !mail.length;
    }
    function msg(text, bad, back) {
        const el = $("vtMsg");
        el.className = `cc-msg ${bad ? "cc-bad" : "cc-good"}`;
        el.textContent = text;
        undo = back || null;
        if (back) el.insertAdjacentHTML("beforeend", ` <button type="button" class="cc-link" id="vtUndo">Undo</button>`);
    }

    // changes = [{ id, type }]; "" clears it.
    async function save(changes, text, canUndo) {
        if (busy || !changes.length) return;
        busy = true;
        const before = changes.map(c => ({ id: c.id, type: rows.find(r => r.id === c.id).type }));
        const groups = new Map();
        changes.forEach(c => { if (!groups.has(c.type)) groups.set(c.type, []); groups.get(c.type).push(c.id); });
        const saved = new Set();
        let failed = null;
        try {
            for (const [type, ids] of groups) for (let i = 0; i < ids.length; i += 100) {
                const { data, error } = await db().from("Companies").update({ CompanyType: type || null }).in("id", ids.slice(i, i + 100)).select("id");
                if (error) throw error;
                (data || []).forEach(d => { saved.add(d.id); rows.find(r => r.id === d.id).type = type; });
            }
            if (saved.size < changes.length) failed = new Error("Not every company saved.");
        } catch (err) { failed = err; }
        busy = false;
        if (!failed) changes.forEach(c => picked.delete(c.id));
        render();
        if (failed) { console.error("Vendor types:", failed); msg(saved.size ? `Saved ${saved.size} of ${changes.length}. Try the rest again.` : "Couldn't save. You may not have permission to edit vendors.", true); }
        else msg(text, false, canUndo ? before : null);
        if (window.showToast && window.matchMedia("(max-width: 900px)").matches) window.showToast(failed ? "Couldn't save everything" : text, { type: failed ? "error" : "success" });
    }

    async function copy() {
        const mail = emails(chosen()), text = mail.map(m => m.email).join(", ");
        try { await navigator.clipboard.writeText(text); }
        catch (err) {
            const t = document.createElement("textarea");
            t.value = text; document.body.appendChild(t); t.select();
            const ok = document.execCommand("copy"); t.remove();
            if (!ok) return msg("Couldn't copy. Use Download the list.", true);
        }
        msg(`Copied ${say(mail.length, "email")}.`);
    }
    function download() {
        // A leading = + - or @ would run as a formula in Excel.
        const cell = v => { let s = String(v ?? ""); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return `"${s.replace(/"/g, '""')}"`; };
        const mail = emails(chosen());
        const csv = [["Company", "Type", "Name", "Email", "On the portal"], ...mail.map(m => [m.row.name, m.row.type || "Not sorted", m.name, m.email, m.row.portal ? "Yes" : "No"])].map(r => r.map(cell).join(",")).join("\r\n");
        const a = document.createElement("a");
        a.href = URL.createObjectURL(new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8" }));
        a.download = `Leeward ${filter === "all" ? "company" : filter === "none" ? "unsorted company" : filter.toLowerCase()} emails.csv`;
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 1000);
        msg(`Downloaded ${say(mail.length, "email")}.`);
    }

    function wire() {
        const again = () => { msg(""); render(); };
        $("vtFilters").addEventListener("click", e => { const b = e.target.closest("[data-filter]"); if (b) { filter = b.dataset.filter; picked.clear(); again(); } });
        $("vtSearch").addEventListener("input", again);
        $("vtPortal").addEventListener("change", again);
        $("vtBulk").addEventListener("change", e => { if (e.target.id === "vtAll") { const on = e.target.checked; picked.clear(); if (on) shown().forEach(r => picked.add(r.id)); render(); $("vtAll").focus(); } });
        $("vtBulk").addEventListener("click", e => { const b = e.target.closest("[data-bulk]"); if (b) save([...picked].map(id => ({ id, type: b.dataset.bulk })), `Marked ${say(picked.size, "company", "companies")} as ${b.dataset.bulk}.`, true); });
        const find = id => rows.find(r => String(r.id) === id);
        $("vtRows").addEventListener("change", e => {
            const k = e.target.dataset.pick;
            if (!k) return;
            const r = find(k);
            if (e.target.checked) picked.add(r.id); else picked.delete(r.id);
            render();
            const again = $("vtRows").querySelector(`[data-pick="${CSS.escape(k)}"]`);
            if (again) again.focus({ preventScroll: true });
        });
        $("vtRows").addEventListener("click", async e => {
            const b = e.target.closest("[data-type]");
            if (!b) return;
            const r = find(b.dataset.id), type = b.dataset.type;
            if (r.type === type) return;
            await save([{ id: r.id, type }], `${r.name} is a ${type}.`, true);
            const n = $("vtRows").querySelector(`[data-id="${CSS.escape(b.dataset.id)}"][data-type="${type}"]`);
            if (n) n.focus({ preventScroll: true });
        });
        $("vtCopy").addEventListener("click", copy);
        $("vtDownload").addEventListener("click", download);
        $("vtMsg").addEventListener("click", e => { if (e.target.id === "vtUndo" && undo) save(undo, "Put back the way it was.", false); });
    }

    async function start(tries) {
        if ((!db() || !window.Permissions || !window.currentSupabaseProfile) && tries < 40) return setTimeout(() => start(tries + 1), 150);
        await window.Permissions.initPermissions();
        if (!may("general.view_vendor_contacts")) return;
        try { await load(); }
        catch (err) {
            console.error("Vendor types:", err);
            $("vtLoading").textContent = /CompanyType/.test(String(err && err.message)) ? "This page isn't set up yet. Run SQL FILES/supabase-vendor-types.sql in Supabase, then reload." : "Couldn't load the vendors. Check your connection and reload.";
            $("vtLoading").classList.add("cc-bad");
            return;
        }
        if (rows.some(r => !r.type)) filter = "none"; // Start on the ones that still need sorting.
        $("vtLoading").hidden = true; $("vtBody").hidden = false;
        wire(); render();
    }
    start(0);
})();
