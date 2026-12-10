/* ===========================
   PUBLIC BUSINESS CARD — pages/card.html, served at /card/<slug> (Coleby, 2026-12-09)

   What someone sees after scanning a staff member's QR code: photo, name,
   title, Call, Email and Save Contact (.vcf). Reads only get_business_card()
   (sql/supabase-business-cards.sql) with the public key — never signs in.
=========================== */
(function () {
    const box = document.getElementById("bcPublic");
    const { esc, initials, vcard, COLORS } = window.LeewardCard;

    function slugFromUrl() {
        const m = window.location.pathname.match(/\/card\/([^/?#]+)/);
        const raw = m ? m[1] : new URLSearchParams(window.location.search).get("u");
        return decodeURIComponent(raw || "").toLowerCase().replace(/[^a-z0-9-]/g, "");
    }

    function missing(text) {
        box.innerHTML = `<div class="bcard-public-card bcard-public-card--empty"><h1>Card not found</h1><p>${esc(text)}</p><a href="https://theleewardgroup.com">theleewardgroup.com</a></div>`;
    }

    // Load the photo now so Save Contact can include it without waiting on tap.
    async function photoBase64(url) {
        try {
            const res = await fetch(url);
            if (!res.ok) return "";
            const blob = await res.blob();
            return await new Promise((resolve) => {
                const r = new FileReader();
                r.onload = () => resolve(String(r.result).split(",")[1] || "");
                r.onerror = () => resolve("");
                r.readAsDataURL(blob);
            });
        } catch (_) { return ""; }
    }

    async function load() {
        const slug = slugFromUrl();
        if (!slug) { missing("This link is missing the card name."); return; }
        const cfg = window.SUPABASE_CONFIG;
        const client = window.supabase.createClient(cfg.url, cfg.anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
        const { data, error } = await client.rpc("get_business_card", { p_slug: slug });
        const row = Array.isArray(data) ? data[0] : data;
        if (error || !row) { if (error) console.error(error); missing("This card isn't available. Check the link or contact The Leeward Group."); return; }

        let photo = "";
        if (row.avatar_path) {
            const { data: pub } = client.storage.from("avatars").getPublicUrl(row.avatar_path);
            photo = pub?.publicUrl ? `${pub.publicUrl}?v=${encodeURIComponent(row.avatar_updated_at || "1")}` : "";
        }
        const d = { name: row.full_name, title: row.job_title, phone: row.phone, email: row.email, photo, color: COLORS[row.color] ? row.color : "blue", slug };
        document.title = `${d.name} | The Leeward Group`;
        const meta = document.querySelector('meta[name="theme-color"]');
        if (meta && d.color !== "white") meta.setAttribute("content", COLORS[d.color].hex);
        const tel = String(d.phone || "").replace(/[^\d+]/g, "");

        box.innerHTML = `
            <div class="bcard-public-band bcard--${d.color}"><span class="bcard-top">${'<svg viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16 4v18"/><path d="M16 5l9 15h-9"/><path d="M15 8l-7 12h7"/><path d="M5 24c3 2 5 2 8 0s5-2 8 0 5 2 7 0"/></svg>'}<span>The Leeward Group</span></span></div>
            <div class="bcard-public-card">
                <div class="bcard-public-photo">${photo ? `<img src="${esc(photo)}" alt="">` : `<span>${esc(initials(d.name))}</span>`}</div>
                <h1>${esc(d.name)}</h1>
                ${d.title ? `<p class="bcard-public-title">${esc(d.title)}</p>` : ""}
                <p class="bcard-public-co">The Leeward Group · Wilmington, NC</p>
                <div class="bcard-public-actions">
                    ${tel ? `<a class="auth-button auth-button--secondary" href="tel:${esc(tel)}">Call</a>` : ""}
                    ${d.email ? `<a class="auth-button auth-button--secondary" href="mailto:${esc(d.email)}">Email</a>` : ""}
                </div>
                <button type="button" class="auth-button bcard-public-save" id="bcSave">Save contact</button>
            </div>
            <dl class="bcard-public-info">
                ${d.phone ? `<div><dt>Phone</dt><dd><a href="tel:${esc(tel)}">${esc(d.phone)}</a></dd></div>` : ""}
                ${d.email ? `<div><dt>Email</dt><dd><a href="mailto:${esc(d.email)}">${esc(d.email)}</a></dd></div>` : ""}
                <div><dt>Company</dt><dd>The Leeward Group</dd></div>
            </dl>`;

        let photoData = "";
        if (photo) photoBase64(photo).then((b) => { photoData = b; });

        document.getElementById("bcSave").addEventListener("click", () => {
            const blob = new Blob([vcard(d, photoData)], { type: "text/vcard;charset=utf-8" });
            const a = document.createElement("a");
            a.href = URL.createObjectURL(blob);
            a.download = `${String(d.name || "contact").replace(/[^\w\- ]+/g, "").trim() || "contact"}.vcf`;
            document.body.appendChild(a); a.click(); a.remove();
            setTimeout(() => URL.revokeObjectURL(a.href), 4000);
        });
    }

    load();
})();
