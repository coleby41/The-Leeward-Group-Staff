/* ===========================
   BUSINESS CARD STUDIO — pages/business-card.html (Coleby, 2026-12-09)

   Staff style their digital business card and get a QR code that opens
   their public card page (/card/<slug>, pages/card.html). With iOS 27 they
   add it to Apple Wallet themselves: screenshot the QR code (Add Pass to
   Wallet) or Wallet › + › Create a Pass. No Apple developer account needed.

   Name, job title, phone and photo are the same ones as Account Settings
   (update_my_profile). Work email, color and the link live in business_cards.
   Database: sql/supabase-business-cards.sql
=========================== */
(function () {
    const $ = (sel, root = document) => root.querySelector(sel);
    const sb = () => window.supabaseClient;
    const C = () => window.LeewardCard;

    const state = { me: null, extra: {}, card: null, setupMissing: false };

    async function waitForProfile() {
        for (let i = 0; i < 50; i++) {
            if (sb() && window.currentSupabaseProfile && window.LeewardCard) return window.currentSupabaseProfile;
            await new Promise((r) => setTimeout(r, 100));
        }
        return window.currentSupabaseProfile || null;
    }

    async function load() {
        const me = await waitForProfile();
        const box = $("#bcardPage");
        if (!me) { box.innerHTML = `<p class="cal-soft">Please sign in again.</p>`; return; }
        state.me = me;
        const [extra, card] = await Promise.all([
            sb().from("staff_users").select("job_title, phone, avatar_path, avatar_updated_at").eq("id", me.id).maybeSingle(),
            sb().rpc("ensure_my_business_card"),
        ]);
        state.extra = extra.data || {};
        state.setupMissing = !!card.error;
        if (card.error) console.error("ensure_my_business_card failed:", card.error);
        state.card = card.data || { slug: "", email: "", color: "blue" };
        render();
    }

    function photoUrl() {
        const x = state.extra;
        if (!x.avatar_path) return "";
        const { data } = sb().storage.from("avatars").getPublicUrl(x.avatar_path);
        return data?.publicUrl ? `${data.publicUrl}?v=${encodeURIComponent(x.avatar_updated_at || "1")}` : "";
    }

    function data() {
        return {
            name: $("#bcName")?.value.trim() ?? state.me.full_name,
            title: $("#bcTitle")?.value.trim() ?? state.extra.job_title,
            phone: $("#bcPhone")?.value.trim() ?? state.extra.phone,
            email: $("#bcEmail")?.value.trim() ?? state.card.email,
            photo: photoUrl(),
            color: state.card.color,
            slug: state.card.slug,
        };
    }

    let savedTimer;
    function saved(text, isError) {
        const el = $("#bcSaved");
        if (!el) return;
        el.textContent = text;
        el.classList.toggle("is-error", !!isError);
        clearTimeout(savedTimer);
        if (!isError) savedTimer = setTimeout(() => { el.textContent = "Changes save on their own."; }, 2500);
    }

    function render() {
        const { esc, COLORS } = C();
        const me = state.me, x = state.extra, card = state.card;
        const link = card.slug ? C().cardUrl(card.slug) : "";
        const color = COLORS[card.color] || COLORS.blue;
        $("#bcardPage").innerHTML = `
        <div class="cal-set-head bcard-head">
            <div>
                <a href="/pages/account-settings.html" class="nc-back-link">← Back to Account settings</a>
                <h1>My business card</h1>
                <p class="cal-soft cal-small" id="bcSaved" aria-live="polite">Changes save on their own.</p>
            </div>
            ${link ? `<a class="auth-button auth-button--secondary bcard-head-btn" href="${esc(link)}" target="_blank" rel="noopener">Open my card page</a>` : ""}
        </div>
        ${state.setupMissing ? `<div class="acct-setup-note">Business cards aren't set up yet. Ask IT to run <code>sql/supabase-business-cards.sql</code>.</div>` : ""}
        <div class="bcard-layout">
            <section class="cal-sec cal-set-card bcard-editor">
                <h3>Card details</h3>
                <p class="cal-soft cal-small">Name, title, phone and photo are the same as your profile.</p>
                <div class="bcard-photo-row">
                    <div class="bcard-photo bcard-photo--edit">${photoUrl() ? `<img src="${esc(photoUrl())}" alt="Your photo">` : `<span>${esc(C().initials(me.full_name || me.username))}</span>`}</div>
                    <div>
                        <strong>Card photo</strong>
                        <span class="cal-soft cal-small">Uses your profile picture.</span>
                        <a href="/pages/account-settings.html#acctProfile" class="cal-text-btn">${x.avatar_path ? "Change photo" : "Add a photo"} →</a>
                    </div>
                </div>
                <div class="acct-fields">
                    <label class="auth-field">Full name<input id="bcName" value="${esc(me.full_name || "")}" maxlength="120" autocomplete="name"></label>
                    <label class="auth-field">Job title<input id="bcTitle" value="${esc(x.job_title || "")}" maxlength="120" placeholder="e.g. Project Manager"></label>
                    <label class="auth-field">Mobile phone<input id="bcPhone" value="${esc(x.phone || "")}" maxlength="40" inputmode="tel" autocomplete="tel" placeholder="(910) 555-0100"></label>
                    <label class="auth-field">Work email<input id="bcEmail" type="email" value="${esc(card.email || "")}" maxlength="160" autocomplete="email" placeholder="you@theleewardgroup.com"></label>
                </div>
                <div class="bcard-colors">
                    <strong>Card color</strong>
                    <div class="bcard-swatches" role="radiogroup" aria-label="Card color">
                        ${Object.entries(COLORS).map(([key, c]) => `<button type="button" role="radio" aria-checked="${key === card.color}" class="bcard-swatch bcard-swatch--${key}${key === card.color ? " is-on" : ""}" data-color="${key}">${esc(c.label)}</button>`).join("")}
                    </div>
                    <span class="cal-soft cal-small">In Wallet, pick the color closest to <strong>${esc(color.label)}</strong> (${esc(color.hex)}).</span>
                </div>
                <div class="bcard-link">
                    <strong>Your QR code opens</strong>
                    <div class="bcard-link-row">
                        <span class="bcard-link-text">${esc(link || "Not set up yet")}</span>
                        <button type="button" class="cal-btn" id="bcCopy" ${link ? "" : "disabled"}>Copy</button>
                    </div>
                    <span class="cal-soft cal-small">It always shows your latest details, so the Wallet pass never goes out of date.</span>
                </div>
            </section>

            <section class="bcard-side">
                <div class="bcard-preview" id="bcPreview">${C().cardHtml(data())}</div>
                <div class="cal-sec cal-set-card bcard-steps">
                    <h3>Add it to Apple Wallet <em class="acct-badge">iOS 27</em></h3>
                    <ol>
                        <li>On your iPhone, open this page and take a screenshot of the card. Tap <strong>Add Pass to Wallet</strong>. Or open Wallet, tap <strong>+</strong>, then <strong>Create a Pass</strong> and scan the code.</li>
                        <li>Choose the <strong>Standard</strong> template.</li>
                        <li>Set the color to <strong>${esc(color.label)}</strong>, then add your name and title.</li>
                    </ol>
                    <button type="button" class="auth-button" id="bcDownload" ${link ? "" : "disabled"}>Download QR code</button>
                </div>
            </section>
        </div>`;
        wire();
    }

    function refreshPreview() { const p = $("#bcPreview"); if (p) p.innerHTML = C().cardHtml(data()); }

    async function saveProfile() {
        const name = $("#bcName").value.trim();
        if (!name) { saved("Your name can't be blank.", true); $("#bcName").value = state.me.full_name || ""; refreshPreview(); return; }
        const title = $("#bcTitle").value.trim(), phone = $("#bcPhone").value.trim();
        if (name === (state.me.full_name || "") && title === (state.extra.job_title || "") && phone === (state.extra.phone || "")) return;
        const { error } = await sb().rpc("update_my_profile", { p_full_name: name, p_job_title: title, p_phone: phone });
        if (error) { console.error("update_my_profile failed:", error); saved(error.message || "Couldn't save that.", true); return; }
        state.me.full_name = name; state.extra.job_title = title || null; state.extra.phone = phone || null;
        try { localStorage.setItem("staffProfile", JSON.stringify(state.me)); } catch (_) { /* fine */ }
        const head = document.getElementById("headerUserName"); if (head) head.textContent = name;
        saved("Saved.");
    }

    async function saveCard(patch) {
        Object.assign(state.card, patch);
        const { error } = await sb().from("business_cards").update({ ...patch, updated_at: new Date().toISOString() }).eq("staff_id", state.me.id);
        saved(error ? "Couldn't save that. Please try again." : "Saved.", !!error);
        if (error) console.error("business_cards save failed:", error);
    }

    function wire() {
        ["#bcName", "#bcTitle", "#bcPhone", "#bcEmail"].forEach((sel) => {
            const el = $(sel);
            el.addEventListener("input", refreshPreview);
            el.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); el.blur(); } });
        });
        ["#bcName", "#bcTitle", "#bcPhone"].forEach((sel) => $(sel).addEventListener("change", saveProfile));
        $("#bcEmail").addEventListener("change", (e) => {
            const v = e.target.value.trim();
            if (v && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) { saved("That email doesn't look right.", true); return; }
            saveCard({ email: v || null });
        });
        document.querySelectorAll("[data-color]").forEach((b) => b.addEventListener("click", async () => {
            await saveCard({ color: b.dataset.color });
            render();
        }));
        $("#bcCopy")?.addEventListener("click", async () => {
            try { await navigator.clipboard.writeText(C().cardUrl(state.card.slug)); saved("Link copied."); }
            catch (_) { saved("Couldn't copy. Press and hold the link to copy it.", true); }
        });
        $("#bcDownload")?.addEventListener("click", downloadQr);
    }

    // The QR code as a PNG with a white edge, named after the person.
    function downloadQr() {
        const svg = C().qrSvg(C().cardUrl(state.card.slug));
        if (!svg) { saved("The QR code didn't load. Refresh and try again.", true); return; }
        const img = new Image();
        img.onload = () => {
            const S = 1024, pad = 64;
            const canvas = document.createElement("canvas"); canvas.width = canvas.height = S;
            const ctx = canvas.getContext("2d");
            ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, S, S);
            ctx.imageSmoothingEnabled = false;
            ctx.drawImage(img, pad, pad, S - pad * 2, S - pad * 2);
            canvas.toBlob((blob) => {
                const a = document.createElement("a");
                a.href = URL.createObjectURL(blob);
                a.download = `${state.card.slug || "my"}-card-qr.png`;
                document.body.appendChild(a); a.click(); a.remove();
                setTimeout(() => URL.revokeObjectURL(a.href), 2000);
            }, "image/png");
        };
        img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg.replace("<svg ", '<svg width="1000" height="1000" '));
    }

    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", load);
    else load();
})();
