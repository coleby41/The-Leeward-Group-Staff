/* ===========================================================
   IT TOOLS › VENDOR HELP CENTER BUILDER (Coleby, 2026-12-14)

   Staff write the articles the Vendor Portal's Help Center shows.
   Tables: help_topics / help_articles, pictures in the public
   "help-center" bucket (sql/supabase-help-center-setup.sql). Needs
   help.manage; nav-access.js shows / hides the page.

   - Left: topics with their articles. Drag a topic or an article to
     reorder it (articles can also be dragged into another topic).
   - Right: the article editor. Title, topic, a one-line summary for
     search, status (Draft = staff only, Coming soon = title only,
     Published = live), and the body: headings, bold / italic /
     underline / strikethrough, lists, quotes, links, pictures, yellow
     warning and blue tip boxes, FAQ-style dropdowns and divider lines.
   - Spanish: written in English, translated to Spanish on save with the
     translator built into Google Chrome (runs on the computer, free, no
     API key). The Spanish tab can be edited by hand, which turns the
     automatic translation off for that article. Where the translator
     isn't available (Safari, Firefox, phones) the Spanish is left empty
     and vendors see the English until someone saves it from Chrome.

   The Vendor Portal reads it through vendor-auth { action: "help" } and
   { action: "help_article" } and cleans the HTML again before showing it.
=========================================================== */
(function () {
    "use strict";

    const $ = id => document.getElementById(id);
    const db = () => window.supabaseClient;
    const esc = s => { const d = document.createElement("div"); d.textContent = s ?? ""; return d.innerHTML; };
    const VENDOR_PORTAL = "https://the-leeward-group-vendor.vercel.app";
    const BUCKET = "help-center";

    const ICONS = {
        start: '<path d="M5 12h14M12 5l7 7-7 7"></path>',
        bid: '<path d="M9 11l3 3L22 4"></path><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"></path>',
        paper: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"></path><path d="M14 3v5h5M9 13h6M9 17h4"></path>',
        pay: '<rect x="2" y="6" width="20" height="13" rx="2"></rect><path d="M2 10h20M6 15h4"></path>',
        proj: '<path d="M3 21h18M5 21V7l7-4 7 4v14M9 21v-6h6v6"></path>',
        help: '<circle cx="12" cy="12" r="9"></circle><path d="M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6V14M12 17h.01"></path>',
    };
    const ICON_NAMES = { start: "Arrow", bid: "Checkmark", paper: "Document", pay: "Card", proj: "Building", help: "Question" };
    const STATUS_LABEL = { draft: "Draft", soon: "Coming soon", published: "Published" };
    const svg = (key, size = 18) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[key] || ICONS.start}</svg>`;

    let topics = [];          // [{ id, slug, name, name_es, summary, summary_es, icon, sort_order }]
    let articles = [];        // [{ id, topic_id, slug, title, status, sort_order, ... }] (no bodies)
    let current = null;       // full row of the article open in the editor
    let dirty = false;
    let lang = "en";
    let editingTopic = null;  // topic row in the popup, or null for a new one
    let confirmAction = null;
    let pictureSpot = null;   // cursor spot saved while the file picker is open

    /* ---------- who's signed in ---------- */
    function profile() {
        return window.currentSupabaseProfile || (() => { try { return JSON.parse(localStorage.getItem("staffProfile") || "null"); } catch { return null; } })();
    }
    function staffName() { const p = profile(); return (p && (p.full_name || p.username)) || "Staff"; }
    async function staffAvatarUrl() {
        const p = profile();
        if (!p || !p.id) return null;
        try {
            const { data } = await db().from("staff_users").select("avatar_path, avatar_updated_at").eq("id", p.id).maybeSingle();
            if (!data || !data.avatar_path) return null;
            const url = db().storage.from("avatars").getPublicUrl(data.avatar_path).data.publicUrl;
            return data.avatar_updated_at ? `${url}?v=${encodeURIComponent(data.avatar_updated_at)}` : url;
        } catch { return null; }
    }

    /* ---------- cleaning the HTML (same rules as the Vendor Portal) ---------- */
    const ALLOWED = {
        P: [], H2: [], H3: [], STRONG: [], B: [], EM: [], I: [], U: [], S: [], STRIKE: [], BR: [], HR: [],
        UL: [], OL: [], LI: [], BLOCKQUOTE: [], A: ["href"], IMG: ["src", "alt"], FIGURE: [],
        DIV: ["class"], DETAILS: ["class", "id"], SUMMARY: [], SPAN: [],
    };
    const OK_CLASSES = ["hc-callout", "hc-callout--warn", "hc-callout--tip", "hc-dropdown", "hc-dropdown__body"];
    function cleanHtml(html) {
        const doc = new DOMParser().parseFromString(`<div>${html || ""}</div>`, "text/html");
        const root = doc.body.firstElementChild;
        (function walk(node) {
            [...node.childNodes].forEach(child => {
                if (child.nodeType === 3) return;
                if (child.nodeType !== 1) { child.remove(); return; }
                let el = child;
                if (el.tagName === "H1") { const h = doc.createElement("h2"); h.innerHTML = el.innerHTML; el.replaceWith(h); el = h; }
                if (el.tagName === "H4" || el.tagName === "H5" || el.tagName === "H6") { const h = doc.createElement("h3"); h.innerHTML = el.innerHTML; el.replaceWith(h); el = h; }
                const keep = ALLOWED[el.tagName];
                if (!keep) {
                    if (["SCRIPT", "STYLE", "IFRAME", "OBJECT", "EMBED", "SVG", "MATH", "TEMPLATE"].includes(el.tagName)) { el.remove(); return; }
                    walk(el);
                    el.replaceWith(...el.childNodes); // unwrap unknown tags, keep their text
                    return;
                }
                [...el.attributes].forEach(a => { if (!keep.includes(a.name)) el.removeAttribute(a.name); });
                if (el.hasAttribute("class")) {
                    const cls = el.getAttribute("class").split(/\s+/).filter(c => OK_CLASSES.includes(c));
                    if (cls.length) el.setAttribute("class", cls.join(" ")); else el.removeAttribute("class");
                }
                if (el.hasAttribute("id") && !/^[a-z][a-z0-9-]{0,40}$/i.test(el.getAttribute("id"))) el.removeAttribute("id");
                if (el.tagName === "A") {
                    const href = (el.getAttribute("href") || "").trim();
                    if (!/^(https?:|mailto:|tel:|#|\/|[a-z0-9-]+\.html)/i.test(href)) el.removeAttribute("href");
                }
                if (el.tagName === "IMG") {
                    const src = (el.getAttribute("src") || "").trim();
                    if (!/^https:\/\//i.test(src)) { el.remove(); return; }
                }
                walk(el);
            });
        })(root);
        root.querySelectorAll("details").forEach(d => d.removeAttribute("open"));
        // Drop empty paragraphs left at the very end.
        while (root.lastElementChild && root.lastElementChild.tagName === "P" && !root.lastElementChild.textContent.trim() && !root.lastElementChild.querySelector("img")) root.lastElementChild.remove();
        return root.innerHTML.trim();
    }
    // In the editor every dropdown stays open, so its answer can be edited.
    function forEditor(html) {
        const box = document.createElement("div");
        box.innerHTML = html || "";
        box.querySelectorAll("details").forEach(d => d.setAttribute("open", ""));
        return box.innerHTML;
    }

    /* ---------- Spanish (Chrome's built-in translator) ---------- */
    function translatorSupported() { return "Translator" in self; }
    let translator = null;
    async function getTranslator() {
        if (!translatorSupported()) return null;
        if (translator) return translator;
        try {
            const opts = { sourceLanguage: "en", targetLanguage: "es" };
            const availability = await self.Translator.availability(opts);
            if (availability === "unavailable") return null;
            translator = await self.Translator.create(opts);
            return translator;
        } catch (e) {
            console.warn("Help Center: translator not available", e);
            return null;
        }
    }
    async function translateText(tr, text) {
        const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(text);
        if (!m[2]) return text;
        const out = await tr.translate(m[2]);
        return m[1] + out + m[3];
    }
    async function translateHtml(tr, html) {
        const box = document.createElement("div");
        box.innerHTML = html || "";
        const walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
        const nodes = [];
        while (walker.nextNode()) if (walker.currentNode.nodeValue.trim()) nodes.push(walker.currentNode);
        for (const n of nodes) n.nodeValue = await translateText(tr, n.nodeValue);
        for (const img of box.querySelectorAll("img[alt]")) if (img.alt.trim()) img.alt = await translateText(tr, img.alt);
        return box.innerHTML;
    }

    /* ---------- loading ---------- */
    async function load() {
        const [t, a] = await Promise.all([
            db().from("help_topics").select("*").order("sort_order"),
            db().from("help_articles").select("id, topic_id, slug, title, status, sort_order, updated_at").order("sort_order"),
        ]);
        if (t.error || a.error) {
            console.error("Help Center load:", t.error || a.error);
            $("hcbSetupNote").classList.remove("hidden");
            $("hcbTopics").innerHTML = "";
            return false;
        }
        topics = t.data || [];
        articles = a.data || [];
        renderSide();
        renderTopicSelect();
        return true;
    }

    /* ---------- left side: topics and articles ---------- */
    function articlesIn(topicId) { return articles.filter(a => a.topic_id === topicId).sort((x, y) => x.sort_order - y.sort_order); }

    function renderSide() {
        if (!topics.length) {
            $("hcbTopics").innerHTML = `<p class="auth-inline-copy">No topics yet. Add one with <b>New topic</b>.</p>`;
            return;
        }
        $("hcbTopics").innerHTML = topics.map(t => `
            <section class="hcb-topic" draggable="true" data-topic="${t.id}">
                <div class="hcb-topic-head">
                    <span class="hcb-grip" aria-hidden="true" title="Drag to move">⋮⋮</span>
                    <span class="hcb-topic-icon">${svg(t.icon)}</span>
                    <span class="hcb-topic-name">${esc(t.name)}</span>
                    <button type="button" class="hcb-topic-edit" data-edit-topic="${t.id}" aria-label="Edit ${esc(t.name)}">Edit</button>
                </div>
                <ul class="hcb-arts" data-drop-topic="${t.id}">
                    ${articlesIn(t.id).map(a => `
                        <li class="hcb-art${current && current.id === a.id ? " is-open" : ""}" draggable="true" data-article="${a.id}">
                            <span class="hcb-grip" aria-hidden="true" title="Drag to move">⋮⋮</span>
                            <button type="button" class="hcb-art-btn" data-open="${a.id}">
                                <span class="hcb-art-title">${esc(a.title)}</span>
                                <span class="hcb-pill hcb-pill--${a.status}">${STATUS_LABEL[a.status]}</span>
                            </button>
                        </li>`).join("")}
                </ul>
                <button type="button" class="hcb-add" data-add="${t.id}">+ Add article</button>
            </section>`).join("");
    }

    function renderTopicSelect() {
        $("hcbTopic").innerHTML = topics.map(t => `<option value="${t.id}">${esc(t.name)}</option>`).join("");
        if (current) $("hcbTopic").value = current.topic_id;
    }

    /* ---------- drag to reorder ---------- */
    let drag = null; // { kind: "topic" | "article", id }
    function wireDrag() {
        const box = $("hcbTopics");
        box.addEventListener("dragstart", e => {
            const art = e.target.closest("[data-article]");
            const top = e.target.closest("[data-topic]");
            if (art) drag = { kind: "article", id: art.dataset.article };
            else if (top) drag = { kind: "topic", id: top.dataset.topic };
            else return;
            e.dataTransfer.effectAllowed = "move";
            try { e.dataTransfer.setData("text/plain", drag.id); } catch { /* ignore */ }
            (art || top).classList.add("is-dragging");
            e.stopPropagation();
        });
        box.addEventListener("dragend", () => {
            box.querySelectorAll(".is-dragging, .is-drop-before, .is-drop-after, .is-drop-into").forEach(el => el.classList.remove("is-dragging", "is-drop-before", "is-drop-after", "is-drop-into"));
            drag = null;
        });
        box.addEventListener("dragover", e => {
            if (!drag) return;
            e.preventDefault();
            box.querySelectorAll(".is-drop-before, .is-drop-after, .is-drop-into").forEach(el => el.classList.remove("is-drop-before", "is-drop-after", "is-drop-into"));
            const t = dropTarget(e);
            if (t && t.el) t.el.classList.add(t.where === "into" ? "is-drop-into" : t.where === "before" ? "is-drop-before" : "is-drop-after");
        });
        box.addEventListener("drop", async e => {
            if (!drag) return;
            e.preventDefault();
            const t = dropTarget(e);
            const d = drag;
            drag = null;
            if (!t) return;
            if (d.kind === "topic") await moveTopic(d.id, t);
            else await moveArticle(d.id, t);
        });
    }
    function half(e, el) { const r = el.getBoundingClientRect(); return e.clientY < r.top + r.height / 2 ? "before" : "after"; }
    function dropTarget(e) {
        if (drag.kind === "topic") {
            const top = e.target.closest("[data-topic]");
            return top && top.dataset.topic !== drag.id ? { el: top, id: top.dataset.topic, where: half(e, top) } : null;
        }
        const art = e.target.closest("[data-article]");
        if (art && art.dataset.article !== drag.id) return { el: art, articleId: art.dataset.article, where: half(e, art) };
        const list = e.target.closest("[data-topic]");
        return list ? { el: list.querySelector(".hcb-arts"), topicId: list.dataset.topic, where: "into" } : null;
    }
    async function moveTopic(id, t) {
        const order = topics.filter(x => x.id !== id);
        const moving = topics.find(x => x.id === id);
        const at = order.findIndex(x => x.id === t.id) + (t.where === "after" ? 1 : 0);
        order.splice(at, 0, moving);
        topics = order.map((x, i) => ({ ...x, sort_order: i + 1 }));
        renderSide();
        await saveOrder("help_topics", topics);
    }
    async function moveArticle(id, t) {
        const moving = articles.find(a => a.id === id);
        let topicId, at;
        if (t.articleId) {
            const target = articles.find(a => a.id === t.articleId);
            topicId = target.topic_id;
            const list = articlesIn(topicId).filter(a => a.id !== id);
            at = list.findIndex(a => a.id === t.articleId) + (t.where === "after" ? 1 : 0);
        } else {
            topicId = t.topicId;
            at = articlesIn(topicId).filter(a => a.id !== id).length;
        }
        const from = moving.topic_id;
        moving.topic_id = topicId;
        const list = articlesIn(topicId).filter(a => a.id !== id);
        list.splice(at, 0, moving);
        list.forEach((a, i) => { a.sort_order = i + 1; });
        const changed = [...list];
        if (from !== topicId) articlesIn(from).forEach((a, i) => { a.sort_order = i + 1; changed.push(a); });
        if (current && current.id === id) { current.topic_id = topicId; $("hcbTopic").value = topicId; }
        renderSide();
        await saveOrder("help_articles", changed, true);
    }
    async function saveOrder(table, rows, withTopic) {
        const results = await Promise.all(rows.map(r => db().from(table)
            .update(withTopic ? { sort_order: r.sort_order, topic_id: r.topic_id } : { sort_order: r.sort_order }).eq("id", r.id)));
        const bad = results.find(r => r.error);
        if (bad) { console.error(bad.error); window.showToast?.("Couldn't save the new order.", { type: "error" }); await load(); }
        else window.showToast?.("Order saved.");
    }

    /* ---------- the editor ---------- */
    function bodyEl() { return lang === "es" ? $("hcbBodyEs") : $("hcbBodyEn"); }
    function setMessage(text, isError) { const m = $("hcbMessage"); m.textContent = text || ""; m.classList.toggle("error", Boolean(isError)); }

    function confirmLeave() {
        return !dirty || window.confirm("You have changes that aren't saved. Leave this article without saving?");
    }

    async function openArticle(id) {
        if (current && current.id === id) return;
        if (!confirmLeave()) return;
        const { data, error } = await db().from("help_articles").select("*").eq("id", id).maybeSingle();
        if (error || !data) { window.showToast?.("Couldn't open that article.", { type: "error" }); return; }
        current = data;
        fillForm();
    }

    function fillForm() {
        $("hcbEmpty").classList.add("hidden");
        $("hcbForm").classList.remove("hidden");
        $("hcbTitle").value = current.title || "";
        $("hcbTitleEs").value = current.title_es || "";
        $("hcbSummary").value = current.summary || "";
        $("hcbStatus").value = current.status;
        $("hcbTopic").value = current.topic_id;
        $("hcbAuto").checked = current.auto_translate !== false;
        $("hcbBodyEn").innerHTML = forEditor(current.body_html);
        $("hcbBodyEs").innerHTML = forEditor(current.body_es_html);
        setLang("en");
        setMessage("");
        renderMeta();
        dirty = false;
        document.querySelectorAll(".hcb-art").forEach(li => li.classList.toggle("is-open", li.dataset.article === current.id));
        emptyState();
    }

    function renderMeta() {
        const when = current.updated_at ? new Date(current.updated_at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "";
        const live = current.status === "published";
        const by = live && current.author_name ? ` · Published by ${current.author_name}` : "";
        $("hcbMeta").textContent = (when ? `Saved ${when}${current.updated_by_name ? ` by ${current.updated_by_name}` : ""}` : "Not saved yet") + by;
        $("hcbOpenLive").classList.toggle("hidden", !live);
        $("hcbOpenLive").href = `${VENDOR_PORTAL}/article.html?a=${encodeURIComponent(current.slug)}`;
        $("hcbEsState").textContent = current.body_es_html ? "" : "· not translated";
    }

    function setLang(next) {
        lang = next;
        document.querySelectorAll(".hcb-lang").forEach(b => { const on = b.dataset.lang === next; b.classList.toggle("is-on", on); b.setAttribute("aria-selected", String(on)); });
        $("hcbBodyEn").classList.toggle("hidden", next !== "en");
        $("hcbBodyEs").classList.toggle("hidden", next !== "es");
        $("hcbEsBar").classList.toggle("hidden", next !== "es");
        emptyState();
    }

    function emptyState() {
        [$("hcbBodyEn"), $("hcbBodyEs")].forEach(b => b.classList.toggle("is-empty", !b.textContent.trim() && !b.querySelector("img, hr")));
    }

    function slugify(s) {
        return String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "")
            .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80) || "article";
    }
    async function freeSlug(base) {
        const { data } = await db().from("help_articles").select("slug").like("slug", `${base}%`);
        const taken = new Set((data || []).map(r => r.slug));
        if (!taken.has(base)) return base;
        for (let i = 2; i < 500; i++) if (!taken.has(`${base}-${i}`)) return `${base}-${i}`;
        return `${base}-${Date.now()}`;
    }

    async function addArticle(topicId) {
        if (!confirmLeave()) return;
        const title = "New article";
        const slug = await freeSlug("new-article");
        const sort = articlesIn(topicId).length + 1;
        const { data, error } = await db().from("help_articles").insert({
            topic_id: topicId, slug, title, status: "draft", sort_order: sort, updated_by_name: staffName(),
        }).select("*").single();
        if (error) { console.error(error); window.showToast?.("Couldn't add the article.", { type: "error" }); return; }
        articles.push({ id: data.id, topic_id: data.topic_id, slug: data.slug, title: data.title, status: data.status, sort_order: data.sort_order, updated_at: data.updated_at });
        current = data;
        renderSide();
        fillForm();
        $("hcbTitle").select();
        $("hcbTitle").focus();
    }

    async function save(e) {
        e?.preventDefault();
        if (!current) return;
        const title = $("hcbTitle").value.trim();
        if (!title) { setMessage("Give the article a title.", true); $("hcbTitle").focus(); return; }
        const btn = $("hcbSave");
        btn.disabled = true;
        btn.textContent = "Saving…";
        setMessage("");

        const status = $("hcbStatus").value;
        const bodyEn = cleanHtml($("hcbBodyEn").innerHTML);
        let bodyEs = cleanHtml($("hcbBodyEs").innerHTML);
        let titleEs = $("hcbTitleEs").value.trim();
        const auto = $("hcbAuto").checked;
        let note = "";

        if (auto) {
            const tr = await getTranslator();
            if (tr) {
                try {
                    titleEs = await translateText(tr, title);
                    bodyEs = cleanHtml(await translateHtml(tr, bodyEn));
                } catch (err) {
                    console.warn("Help Center: translation failed", err);
                    note = "Saved, but the Spanish couldn't be translated this time. Vendors see the English until it is.";
                    titleEs = ""; bodyEs = "";
                }
            } else {
                note = "Saved. Spanish wasn't translated: automatic translation works in Google Chrome on a computer. Vendors see the English until it's saved from Chrome.";
                titleEs = ""; bodyEs = "";
            }
        }

        // First save with a real title: give it a link that matches the title.
        let slug = current.slug;
        if (/^new-article(-\d+)?$/.test(slug) && title !== "New article") slug = await freeSlug(slugify(title));

        const row = {
            title, title_es: titleEs || null, summary: $("hcbSummary").value.trim(),
            topic_id: $("hcbTopic").value, status, slug,
            body_html: bodyEn, body_es_html: bodyEs, auto_translate: auto,
            updated_at: new Date().toISOString(), updated_by_name: staffName(),
        };
        // The byline is whoever publishes it: set when it goes from Draft /
        // Coming soon to Published (or when a published one has no author yet).
        if (status === "published" && (current.status !== "published" || !current.author_id)) {
            const p = profile();
            if (!current.published_at) row.published_at = new Date().toISOString();
            row.author_id = p?.id || null;
            row.author_name = staffName();
            row.author_avatar_url = await staffAvatarUrl();
        }
        if (row.topic_id !== current.topic_id) row.sort_order = articlesIn(row.topic_id).length + 1;

        const { data, error } = await db().from("help_articles").update(row).eq("id", current.id).select("*").single();
        btn.disabled = false;
        btn.textContent = "Save";
        if (error) { console.error(error); setMessage("Couldn't save. Check your connection and try again.", true); return; }
        current = data;
        const i = articles.findIndex(a => a.id === data.id);
        articles[i] = { id: data.id, topic_id: data.topic_id, slug: data.slug, title: data.title, status: data.status, sort_order: data.sort_order, updated_at: data.updated_at };
        $("hcbTitleEs").value = data.title_es || "";
        $("hcbBodyEs").innerHTML = forEditor(data.body_es_html);
        dirty = false;
        renderSide();
        renderMeta();
        emptyState();
        setMessage(note, Boolean(note));
        window.showToast?.(status === "published" ? "Article saved. It's live in the Vendor Portal." : "Article saved.");
    }

    async function translateNow() {
        const tr = await getTranslator();
        if (!tr) { setMessage("Automatic translation works in Google Chrome on a computer. Open this page there to translate.", true); return; }
        $("hcbTranslateNow").disabled = true;
        setMessage("Translating…");
        try {
            $("hcbTitleEs").value = await translateText(tr, $("hcbTitle").value.trim());
            $("hcbBodyEs").innerHTML = forEditor(cleanHtml(await translateHtml(tr, cleanHtml($("hcbBodyEn").innerHTML))));
            dirty = true;
            setMessage("Translated. Save to keep it.");
        } catch (err) {
            console.warn(err);
            setMessage("Couldn't translate right now. Try again in a minute.", true);
        }
        $("hcbTranslateNow").disabled = false;
        emptyState();
    }

    function askDeleteArticle() {
        if (!current) return;
        $("hcbConfirmTitle").textContent = "Delete this article?";
        $("hcbConfirmBody").textContent = `"${current.title}" will be removed from the Help Center for good, in English and Spanish. This can't be undone.`;
        confirmAction = async () => {
            const { error } = await db().from("help_articles").delete().eq("id", current.id);
            if (error) { console.error(error); window.showToast?.("Couldn't delete the article.", { type: "error" }); return; }
            articles = articles.filter(a => a.id !== current.id);
            current = null;
            dirty = false;
            $("hcbForm").classList.add("hidden");
            $("hcbEmpty").classList.remove("hidden");
            renderSide();
            window.showToast?.("Article deleted.");
        };
        openPopup("hcbConfirmOverlay");
    }

    /* ---------- toolbar ---------- */
    function insertHtml(html) {
        bodyEl().focus();
        document.execCommand("insertHTML", false, html);
        dirty = true;
        emptyState();
    }
    // Right after a box is added its sample text is selected, so typing
    // replaces it. If another button is clicked instead, keep that text
    // (just move the cursor to its end) rather than treating it as a selection.
    let placeholder = null;
    function keepPlaceholder() {
        const s = window.getSelection();
        if (!placeholder || !s || !s.rangeCount) return;
        const r = s.getRangeAt(0);
        if (placeholder.isConnected && placeholder.contains(r.startContainer) && r.toString() === placeholder.textContent) {
            r.collapse(false);
            s.removeAllRanges();
            s.addRange(r);
        }
        placeholder = null;
    }
    function selectedText() { const s = window.getSelection(); return s && s.rangeCount ? s.toString() : ""; }
    // Boxes, dropdowns, lines and pictures go in as their own block, right
    // after the block the cursor is in (typing them into a paragraph would
    // flatten them). Selected text moves into the new block.
    function insertBlock(html) {
        const body = bodyEl();
        body.focus();
        const sel = window.getSelection();
        let node = sel && sel.rangeCount ? sel.getRangeAt(0).startContainer : null;
        if (node && !body.contains(node)) node = null;
        if (node && sel.toString()) sel.deleteFromDocument();
        let block = node;
        while (block && block.parentNode !== body) block = block.parentNode;
        const tpl = document.createElement("template");
        tpl.innerHTML = html;
        const nodes = [...tpl.content.childNodes];
        if (block && block !== body) block.after(...nodes); else body.append(...nodes);
        if (block && block !== body && block.nodeType === 1 && block.tagName === "P" && !block.textContent.trim() && !block.querySelector("img")) block.remove();
        const first = nodes.find(n => n.nodeType === 1);
        const target = first && (first.querySelector("summary, p") || first);
        if (target && sel) {
            const r = document.createRange();
            r.selectNodeContents(target);
            sel.removeAllRanges();
            sel.addRange(r);
            placeholder = target;
        }
        dirty = true;
        emptyState();
    }

    function wireToolbar() {
        const bar = document.querySelector(".hcb-toolbar");
        bar.addEventListener("mousedown", e => { if (e.target.closest(".hcb-tb")) e.preventDefault(); });
        bar.addEventListener("click", e => {
            const b = e.target.closest(".hcb-tb");
            if (!b) return;
            const cmd = b.dataset.cmd;
            const body = bodyEl();
            body.focus();
            keepPlaceholder();
            const sel = esc(selectedText());
            if (cmd === "link") {
                const url = window.prompt("Link address (a web address, or an email address):", "https://");
                if (!url || url === "https://") return;
                const href = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(url.trim()) ? `mailto:${url.trim()}` : url.trim();
                if (sel) document.execCommand("createLink", false, href);
                else insertHtml(`<a href="${esc(href)}">${esc(url.trim())}</a>`);
            } else if (cmd === "quote") {
                document.execCommand("formatBlock", false, "blockquote");
            } else if (cmd === "image") {
                // Remember where the cursor was; the file picker takes focus away.
                const s = window.getSelection();
                pictureSpot = s && s.rangeCount && bodyEl().contains(s.getRangeAt(0).startContainer) ? s.getRangeAt(0).cloneRange() : null;
                $("hcbImageInput").click();
                return;
            } else if (cmd === "warn" || cmd === "tip") {
                const text = sel || (cmd === "warn" ? "Write the warning here." : "Write the tip here.");
                insertBlock(`<div class="hc-callout hc-callout--${cmd}"><p>${text}</p></div><p><br></p>`);
            } else if (cmd === "dropdown") {
                insertBlock(`<details class="hc-dropdown" open><summary>${sel || "Write the question here"}</summary><div class="hc-dropdown__body"><p>Write the answer here.</p></div></details><p><br></p>`);
            } else if (cmd === "divider") {
                insertBlock("<hr><p><br></p>");
            } else {
                document.execCommand(cmd, false, null);
            }
            dirty = true;
            emptyState();
        });
        const block = bar.querySelector(".hcb-tb-block");
        block.addEventListener("change", () => {
            bodyEl().focus();
            document.execCommand("formatBlock", false, block.value);
            dirty = true;
        });
        const sync = () => {
            let tag = "p";
            try { tag = (document.queryCommandValue("formatBlock") || "p").toLowerCase(); } catch { /* ignore */ }
            block.value = ["h2", "h3"].includes(tag) ? tag : "p";
            bar.querySelectorAll(".hcb-tb[data-cmd]").forEach(btn => {
                const c = btn.dataset.cmd;
                if (!["bold", "italic", "underline", "strikeThrough", "insertUnorderedList", "insertOrderedList"].includes(c)) return;
                let on = false;
                try { on = document.queryCommandState(c); } catch { /* ignore */ }
                btn.classList.toggle("is-on", on);
            });
        };
        [$("hcbBodyEn"), $("hcbBodyEs")].forEach(b => {
            b.addEventListener("keyup", sync);
            b.addEventListener("mouseup", sync);
            b.addEventListener("input", () => { dirty = true; emptyState(); });
            // Keep pasted text plain-ish: paste as HTML but cleaned.
            b.addEventListener("paste", e => {
                const html = e.clipboardData?.getData("text/html");
                if (!html) return;
                e.preventDefault();
                document.execCommand("insertHTML", false, cleanHtml(html));
            });
        });
        // Editing the Spanish by hand turns automatic translation off, so it isn't overwritten.
        const manual = () => { if ($("hcbAuto").checked) { $("hcbAuto").checked = false; setMessage("Automatic translation is off for this article, so your Spanish edits are kept."); } };
        $("hcbBodyEs").addEventListener("input", manual);
        $("hcbTitleEs").addEventListener("input", () => { manual(); dirty = true; });

        $("hcbImageInput").addEventListener("change", async e => {
            const file = e.target.files && e.target.files[0];
            e.target.value = "";
            if (!file || !current) return;
            if (file.size > 5 * 1024 * 1024) { setMessage("That picture is over 5 MB. Try a smaller screenshot.", true); return; }
            setMessage("Uploading picture…");
            const ext = (file.name.split(".").pop() || "png").toLowerCase().replace(/[^a-z0-9]/g, "");
            const path = `${current.id}/${Date.now()}.${ext}`;
            const { error } = await db().storage.from(BUCKET).upload(path, file, { contentType: file.type, upsert: false });
            if (error) { console.error(error); setMessage("Couldn't upload the picture.", true); return; }
            const url = db().storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
            const alt = file.name.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ").trim();
            if (pictureSpot) { const s = window.getSelection(); s.removeAllRanges(); s.addRange(pictureSpot); pictureSpot = null; }
            insertBlock(`<figure><img src="${esc(url)}" alt="${esc(alt)}"></figure><p><br></p>`);
            setMessage("Picture added. Save to keep it.");
        });
    }

    /* ---------- topics popup ---------- */
    function openPopup(id) { $(id).classList.remove("hidden"); document.body.classList.add("popup-active"); }
    function closePopup(id) { $(id).classList.add("hidden"); document.body.classList.remove("popup-active"); }

    function renderIconChoices(picked) {
        $("hcbIcons").innerHTML = Object.keys(ICONS).map(k => `
            <button type="button" class="hcb-icon-choice${k === picked ? " is-on" : ""}" role="radio" aria-checked="${k === picked}" aria-label="${ICON_NAMES[k]}" title="${ICON_NAMES[k]}" data-icon="${k}">${svg(k, 20)}</button>`).join("");
    }
    function openTopic(topic) {
        editingTopic = topic || null;
        $("hcbTopicTitle").textContent = topic ? "Edit topic" : "New topic";
        $("hcbTopicName").value = topic?.name || "";
        $("hcbTopicSummary").value = topic?.summary || "";
        renderIconChoices(topic?.icon || "start");
        $("hcbTopicDelete").classList.toggle("hidden", !topic);
        $("hcbTopicMessage").textContent = "";
        openPopup("hcbTopicOverlay");
        $("hcbTopicName").focus();
    }
    async function saveTopic(e) {
        e.preventDefault();
        const name = $("hcbTopicName").value.trim();
        if (!name) { $("hcbTopicMessage").textContent = "Give the topic a name."; return; }
        const summary = $("hcbTopicSummary").value.trim();
        const icon = document.querySelector(".hcb-icon-choice.is-on")?.dataset.icon || "start";
        let name_es = null, summary_es = null;
        const tr = await getTranslator();
        if (tr) {
            try { name_es = await translateText(tr, name); summary_es = summary ? await translateText(tr, summary) : null; } catch { /* English is shown */ }
        }
        const row = { name, summary, icon, name_es, summary_es, updated_at: new Date().toISOString() };
        let res;
        if (editingTopic) res = await db().from("help_topics").update(row).eq("id", editingTopic.id).select("*").single();
        else {
            const taken = new Set(topics.map(t => t.slug));
            let slug = slugify(name), i = 2;
            while (taken.has(slug)) slug = `${slugify(name)}-${i++}`;
            res = await db().from("help_topics").insert({ ...row, slug, sort_order: topics.length + 1 }).select("*").single();
        }
        if (res.error) { console.error(res.error); $("hcbTopicMessage").textContent = "Couldn't save the topic."; return; }
        if (editingTopic) topics = topics.map(t => (t.id === res.data.id ? res.data : t));
        else topics.push(res.data);
        closePopup("hcbTopicOverlay");
        renderSide();
        renderTopicSelect();
        window.showToast?.("Topic saved.");
    }
    function askDeleteTopic() {
        const topic = editingTopic;
        if (!topic) return;
        if (articlesIn(topic.id).length) {
            $("hcbTopicMessage").textContent = "Move or delete this topic's articles first.";
            return;
        }
        closePopup("hcbTopicOverlay");
        $("hcbConfirmTitle").textContent = "Delete this topic?";
        $("hcbConfirmBody").textContent = `"${topic.name}" will be removed from the Help Center. This can't be undone.`;
        confirmAction = async () => {
            const { error } = await db().from("help_topics").delete().eq("id", topic.id);
            if (error) { console.error(error); window.showToast?.("Couldn't delete the topic.", { type: "error" }); return; }
            topics = topics.filter(t => t.id !== topic.id);
            renderSide();
            renderTopicSelect();
            window.showToast?.("Topic deleted.");
        };
        openPopup("hcbConfirmOverlay");
    }

    /* ---------- wiring ---------- */
    function wire() {
        $("hcbTopics").addEventListener("click", e => {
            const open = e.target.closest("[data-open]");
            const add = e.target.closest("[data-add]");
            const edit = e.target.closest("[data-edit-topic]");
            if (open) openArticle(open.dataset.open);
            else if (add) addArticle(add.dataset.add);
            else if (edit) openTopic(topics.find(t => t.id === edit.dataset.editTopic));
        });
        wireDrag();
        wireToolbar();
        $("hcbForm").addEventListener("submit", save);
        ["hcbTitle", "hcbSummary", "hcbStatus", "hcbTopic"].forEach(id => $(id).addEventListener("input", () => { dirty = true; }));
        $("hcbAuto").addEventListener("change", () => { dirty = true; });
        document.querySelectorAll(".hcb-lang").forEach(b => b.addEventListener("click", () => setLang(b.dataset.lang)));
        $("hcbTranslateNow").addEventListener("click", translateNow);
        $("hcbDelete").addEventListener("click", askDeleteArticle);
        $("hcbNewTopic").addEventListener("click", () => openTopic(null));
        $("hcbTopicForm").addEventListener("submit", saveTopic);
        $("hcbTopicDelete").addEventListener("click", askDeleteTopic);
        $("hcbIcons").addEventListener("click", e => {
            const b = e.target.closest("[data-icon]");
            if (b) renderIconChoices(b.dataset.icon);
        });
        $("hcbConfirmYes").addEventListener("click", async () => {
            const act = confirmAction;
            confirmAction = null;
            closePopup("hcbConfirmOverlay");
            if (act) await act();
        });
        document.querySelectorAll("#hcbTopicOverlay [data-close], #hcbConfirmOverlay [data-close]").forEach(b =>
            b.addEventListener("click", () => closePopup(b.closest(".popup-overlay").id)));
        window.addEventListener("beforeunload", e => { if (dirty) { e.preventDefault(); e.returnValue = ""; } });
        document.addEventListener("keydown", e => {
            if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s" && current && !$("hcbForm").classList.contains("hidden")) { e.preventDefault(); save(); }
        });
    }

    async function start() {
        // Wait for the Supabase client and profile (same polling as other pages).
        for (let i = 0; i < 50 && !(window.supabaseClient && profile()); i++) await new Promise(r => setTimeout(r, 100));
        if (!window.supabaseClient) { $("hcbTopics").innerHTML = `<p class="auth-message error">Couldn't connect. Reload the page.</p>`; return; }
        try { document.execCommand("styleWithCSS", false, false); } catch { /* ignore */ }
        try { document.execCommand("defaultParagraphSeparator", false, "p"); } catch { /* ignore */ }
        wire();
        await load();
        const want = new URLSearchParams(location.search).get("article");
        if (want && articles.some(a => a.id === want)) openArticle(want);
    }

    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
    else start();
})();
