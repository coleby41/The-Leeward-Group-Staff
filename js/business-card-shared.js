/* ===========================
   BUSINESS CARD — shared pieces (Coleby, 2026-12-09)

   Used by the studio (pages/business-card.html), the public card page
   (pages/card.html, opened from the QR code) and the Account Settings banner.
   window.LeewardCard = { COLORS, cardHtml, qrSvg, cardUrl, vcard, initials, esc }

   The QR code needs qrcode-generator (jsdelivr) on the page.
=========================== */
(function () {
    const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

    // Keep in step with business_cards_color_ok in sql/supabase-business-cards.sql.
    const COLORS = {
        blue: { label: "Leeward Blue", hex: "#085c98" },
        navy: { label: "Navy", hex: "#14263a" },
        slate: { label: "Slate", hex: "#3b4658" },
        white: { label: "White", hex: "#ffffff" },
    };

    function initials(name) {
        const w = String(name || "").trim().split(/\s+/).filter(Boolean);
        return (w.length >= 2 ? w[0][0] + w[w.length - 1][0] : (w[0] || "ST").slice(0, 2)).toUpperCase();
    }

    const cardUrl = (slug) => `${window.location.origin}/card/${encodeURIComponent(slug || "")}`;

    function qrSvg(text) {
        if (typeof window.qrcode !== "function" || !text) return "";
        const qr = window.qrcode(0, "M");
        qr.addData(text);
        qr.make();
        return qr.createSvgTag({ cellSize: 4, margin: 0, scalable: true });
    }

    const BOAT = '<svg viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16 4v18"/><path d="M16 5l9 15h-9"/><path d="M15 8l-7 12h7"/><path d="M5 24c3 2 5 2 8 0s5-2 8 0 5 2 7 0"/></svg>';
    const PHONE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2z"/></svg>';
    const MAIL = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/></svg>';

    // d = { name, title, phone, email, photo, color, slug }
    function cardHtml(d, opts) {
        opts = opts || {};
        const color = COLORS[d.color] ? d.color : "blue";
        const photo = d.photo
            ? `<img src="${esc(d.photo)}" alt="">`
            : `<span>${esc(initials(d.name))}</span>`;
        const lines = [
            d.phone ? `<span class="bcard-line">${PHONE}${esc(d.phone)}</span>` : "",
            d.email ? `<span class="bcard-line">${MAIL}${esc(d.email)}</span>` : "",
        ].join("");
        const qr = opts.qr === false ? "" : `<div class="bcard-qr"><div class="bcard-qr-code" role="img" aria-label="QR code for your card page">${qrSvg(cardUrl(d.slug))}</div><small>Scan to save contact</small></div>`;
        return `<div class="bcard bcard--${color}">
            <div class="bcard-top">${BOAT}<span>The Leeward Group</span></div>
            <div class="bcard-who">
                <div class="bcard-names"><strong>${esc(d.name || "Your name")}</strong><span>${esc(d.title || "Your title")}</span></div>
                <div class="bcard-photo">${photo}</div>
            </div>
            ${lines ? `<div class="bcard-rule"></div><div class="bcard-lines">${lines}</div>` : ""}
            ${qr}
        </div>`;
    }

    // A .vcf people can save straight into their contacts.
    function vcard(d, photoBase64) {
        const clean = (v) => String(v || "").replace(/[\r\n]+/g, " ").replace(/([,;\\])/g, "\\$1");
        const parts = String(d.name || "").trim().split(/\s+/);
        const last = parts.length > 1 ? parts.pop() : "";
        const first = parts.join(" ");
        const out = [
            "BEGIN:VCARD", "VERSION:3.0",
            `N:${clean(last)};${clean(first)};;;`,
            `FN:${clean(d.name)}`,
            "ORG:The Leeward Group",
            d.title ? `TITLE:${clean(d.title)}` : "",
            d.phone ? `TEL;TYPE=CELL:${clean(d.phone)}` : "",
            d.email ? `EMAIL;TYPE=WORK:${clean(d.email)}` : "",
            d.slug ? `URL:${cardUrl(d.slug)}` : "",
            photoBase64 ? `PHOTO;ENCODING=b;TYPE=JPEG:${photoBase64}` : "",
            "END:VCARD",
        ].filter(Boolean);
        return out.join("\r\n") + "\r\n";
    }

    window.LeewardCard = { COLORS, cardHtml, qrSvg, cardUrl, vcard, initials, esc };
})();
