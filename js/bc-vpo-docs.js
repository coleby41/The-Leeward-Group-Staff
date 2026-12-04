/* ===========================================================
   BC / VPO — TEMPLATE FILL + FILING (Phase 2)

   Shared by pages/account-activity.html's BC and VPO popups. The two
   templates turned out to be structurally identical (see
   claude/incident-report-feature.md-style notes in
   sql/supabase-bc-vpo-setup.sql) -- same info table, same Building
   Number/Unit Number/Amount line-items table -- just tagged with their
   own {FIELD} names. So this is one kind-parameterized module rather than
   two near-duplicate ones.

   Fill mechanism: docxtemplater + pizzip (loaded before this file, see
   pages/account-activity.html) -- reads the uploaded .docx template as a
   zip, replaces every {FIELD_NAME} tag with real data, keeping every bit
   of the template's own formatting/logo/layout untouched (this is text
   substitution inside the existing Word XML, not a redraw). Confirmed
   against Coleby's actual templates -- see the filled-demo files sent
   earlier in this project's history.

   Template resolution: a project-specific template (bc_project_templates
   / vpo_project_templates) if one's been uploaded for this project,
   otherwise the company default (bc_default_template /
   vpo_default_template). Uploading either is also handled here (see
   uploadTemplate()) so the BC/VPO popups can offer "replace the template
   for this project" inline rather than needing a separate settings page.

   Filing: the filled .docx goes into the SAME project-documents bucket
   the rest of the app already uses (not a new bucket -- only the raw,
   pre-fill templates get their own private buckets), and gets indexed in
   project_files same as everything else project Files shows. Both BC and
   VPO now file into their own nested folder under 05 Contracts &
   Procurement -- BC under Back Charges - BC / BC Without Signature, VPO
   under Variance Purchase Order - VPO / VPO Without Signature (Coleby's
   explicit instruction; BC used to file under 06 Construction -> Incident
   Report, same folder as the IR itself -- see
   claude/incident-report-feature.md for that history). Both "Without
   Signature" folders are where a freshly auto-generated document lands by
   default; the "With Signature" folder alongside it is for the signed
   copy to be uploaded into by hand afterward.
=========================================================== */

window.BcVpoDocs = (function () {
    "use strict";

    const PROJECT_DOCS_BUCKET = "project-documents";

    const KIND = {
        bc: {
            templatesBucket: "bc-templates",
            defaultTemplateTable: "bc_default_template",
            projectTemplateTable: "bc_project_templates",
            recordTable: "back_charges",
            idTagName: "ID_HERE",
            fileLabel: "Back Charge",
            category: "contracts_procurement",
            subfolder: "back_charges",
            // Was "construction" / "incident_report" (filed alongside the
            // IR itself) -- Coleby asked for BC to file into its own
            // nested folder instead, same as VPO already does, now that
            // that folder exists: "BC gose Contracts & Procurement / Back
            // Charges - BC / BC Without Signature". A freshly auto-filed
            // BC has no signature yet, so it lands here by default; "BC
            // With Signature" is for the signed copy to be uploaded into
            // by hand afterward, same manual-filing role as VPO's pair.
            subSubfolder: "bc_without_signature",
            source: "back_charge",
            recordIdColumn: "back_charge_id",
            // Shipped with the app itself (see assets/templates/) -- the
            // actual tagged template built and confirmed against Coleby's
            // real BC template earlier in this project. Used automatically
            // whenever nobody's uploaded a project-specific or company
            // default template yet, so a BC/VPO never hard-fails with "no
            // template uploaded" -- Coleby's explicit call: "it should use
            // the default one that was given before ... dont remake it
            // jsut use the form [that was already given]."
            bundledPath: "/assets/templates/bc-default-template.docx",
            bundledFileName: "BC Default Template.docx",
        },
        vpo: {
            templatesBucket: "vpo-templates",
            defaultTemplateTable: "vpo_default_template",
            projectTemplateTable: "vpo_project_templates",
            recordTable: "vpos",
            idTagName: "VPO_ID",
            fileLabel: "VPO",
            category: "contracts_procurement",
            subfolder: "vpo",
            // "vpo" now has its own children (Coleby: "Variance Purchase
            // Order - VPO" / "VPO With Signature" / "VPO Without
            // Signature" -- see PROJECT_FILE_CATEGORIES) and, like Back
            // Charges - BC, no longer accepts a file filed loose in it
            // (project-files.js's folderAcceptsFiles()). A freshly filled
            // VPO has no signature yet, so this fills that in automatically
            // -- Without Signature is where every auto-generated VPO lands;
            // the signed copy is expected to get uploaded into With
            // Signature by hand afterward. This session's own call, not
            // separately confirmed with Coleby.
            subSubfolder: "vpo_without_signature",
            source: "vpo",
            recordIdColumn: "vpo_id",
            bundledPath: "/assets/templates/vpo-default-template.docx",
            bundledFileName: "VPO Template.docx",
        },
    };

    function kindConfig(kind) {
        const cfg = KIND[kind];
        if (!cfg) throw new Error(`Unknown BC/VPO kind: ${kind}`);
        return cfg;
    }

    /* ---------- shared tag data (everything that comes off the IR) ---------- */

    function plainText(html) {
        if (!html) return "";
        try {
            return window.IncidentReportPdf.richTextToPlainText(html) || "";
        } catch {
            return String(html);
        }
    }

    function money(value) {
        if (value === null || value === undefined || value === "") return "";
        try {
            return window.IncidentReportPdf.formatIncidentReportCurrency(value) || "";
        } catch {
            return String(value);
        }
    }

    function dateStr(value) {
        if (!value) return "";
        try {
            return window.IncidentReportPdf.formatIncidentReportDate(value) || "";
        } catch {
            return String(value);
        }
    }

    // report: the incident_reports row (or a back_charges/vpos row, which
    // carries the same field names -- both are snapshots of the IR).
    function buildCommonTags(report, project) {
        return {
            PROJECT_NAME: project?.name || "",
            EFFECTIVE_DATE: dateStr(report.report_date),
            REQUESTED_BY: report.person_making_report || "",
            REASON: plainText(report.reason_for_report),
            CHANGE_IN_SCOPE: plainText(report.change_in_scope) || "None",
            ITEM_1_BUILDING: report.buildings || "",
            ITEM_1_UNIT: report.unit_numbers || "",
            ITEM_1_AMOUNT: money(report.price),
            ITEM_2_BUILDING: "",
            ITEM_2_UNIT: "",
            ITEM_2_AMOUNT: "",
            TOTAL_AMOUNT: money(report.price),
        };
    }

    /* ---------- template resolution ---------- */

    // Returns { source: 'project' | 'default' | 'bundled', fileName, storagePath }.
    // There's no "none" case any more -- a project template wins, then the
    // company default (once Coleby uploads one via "Replace template"),
    // and failing both, the bundled template shipped with the app itself.
    // A BC/VPO can always be created; it just says which template it used.
    async function getTemplateStatus(kind, projectId) {
        const cfg = kindConfig(kind);

        if (projectId) {
            const { data: projectRow, error: projectErr } = await window.supabaseClient
                .from(cfg.projectTemplateTable)
                .select("storage_path, file_name")
                .eq("project_id", projectId)
                .maybeSingle();
            if (projectErr) console.warn(`Couldn't check for a project ${kind} template:`, projectErr);
            if (projectRow?.storage_path) {
                return { source: "project", fileName: projectRow.file_name, storagePath: projectRow.storage_path };
            }
        }

        const { data: defaultRow, error: defaultErr } = await window.supabaseClient
            .from(cfg.defaultTemplateTable)
            .select("storage_path, file_name")
            .eq("id", true)
            .maybeSingle();
        if (defaultErr) console.warn(`Couldn't check for the default ${kind} template:`, defaultErr);
        if (defaultRow?.storage_path) {
            return { source: "default", fileName: defaultRow.file_name, storagePath: defaultRow.storage_path };
        }

        return { source: "bundled", fileName: cfg.bundledFileName, storagePath: cfg.bundledPath };
    }

    // Loads the actual template bytes for whatever getTemplateStatus()
    // resolved to -- a Supabase Storage download for 'project'/'default',
    // or a plain same-origin fetch of the static asset for 'bundled'
    // (bundledPath is a real file under assets/templates/, not a Storage
    // path, so it can't go through the Storage API).
    async function loadTemplateBytes(kind, templateStatus) {
        if (templateStatus.source === "bundled") {
            const res = await fetch(templateStatus.storagePath);
            if (!res.ok) throw new Error(`Couldn't load the built-in ${kind.toUpperCase()} template.`);
            return new Uint8Array(await res.arrayBuffer());
        }
        const cfg = kindConfig(kind);
        const { data, error } = await window.supabaseClient.storage.from(cfg.templatesBucket).download(templateStatus.storagePath);
        if (error) throw error;
        return new Uint8Array(await data.arrayBuffer());
    }

    // projectId null/undefined -> replaces the company default. Otherwise
    // replaces (upserts) this project's own template.
    async function uploadTemplate(kind, projectId, file, staffId, staffName) {
        const cfg = kindConfig(kind);
        if (!file) throw new Error("No file selected.");
        if (!/\.docx$/i.test(file.name)) throw new Error("Templates must be a .docx file.");

        const storagePath = projectId
            ? `${projectId}/${Date.now()}-${file.name}`
            : `default/${Date.now()}-${file.name}`;

        const { error: uploadError } = await window.supabaseClient.storage
            .from(cfg.templatesBucket)
            .upload(storagePath, file, { cacheControl: "3600", upsert: true, contentType: file.type || "application/vnd.openxmlformats-officedocument.wordprocessingml.document" });
        if (uploadError) throw uploadError;

        if (projectId) {
            const { error } = await window.supabaseClient
                .from(cfg.projectTemplateTable)
                .upsert({
                    project_id: projectId,
                    storage_path: storagePath,
                    file_name: file.name,
                    uploaded_by_id: staffId || null,
                    uploaded_by_name: staffName || null,
                    uploaded_at: new Date().toISOString(),
                }, { onConflict: "project_id" });
            if (error) throw error;
        } else {
            const { error } = await window.supabaseClient
                .from(cfg.defaultTemplateTable)
                .update({
                    storage_path: storagePath,
                    file_name: file.name,
                    uploaded_by_id: staffId || null,
                    uploaded_by_name: staffName || null,
                    updated_at: new Date().toISOString(),
                })
                .eq("id", true);
            if (error) throw error;
        }
    }

    /* ---------- fill ---------- */

    function fillTemplate(templateBytes, tagData) {
        const zip = new PizZip(templateBytes);
        let doc;
        try {
            doc = new window.docxtemplater(zip, {
                paragraphLoop: true,
                linebreaks: true,
                nullGetter: () => "",
            });
        } catch (err) {
            throw new Error("This template couldn't be read as a .docx file — it may be corrupted or in the wrong format.");
        }
        try {
            doc.render(tagData);
        } catch (err) {
            const detail = err?.properties?.errors?.map(e => e.properties?.explanation).filter(Boolean).join("; ");
            throw new Error(detail ? `Template has a problem: ${detail}` : "Couldn't fill this template — check its {FIELD_NAME} tags for typos.");
        }
        return doc.getZip().generate({ type: "uint8array" });
    }

    /* ---------- file the filled document into Project Files ---------- */

    async function fileFilledDocument(kind, { projectId, recordId, filledBytes, fileName, staffName, contentType }) {
        const type = contentType || "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
        const cfg = kindConfig(kind);
        const folderPath = cfg.subSubfolder ? `${cfg.subfolder}/${cfg.subSubfolder}` : cfg.subfolder;
        const storagePath = `${projectId}/${cfg.category}/${folderPath}/${Date.now()}-${fileName}`;

        const { error: uploadError } = await window.supabaseClient.storage
            .from(PROJECT_DOCS_BUCKET)
            .upload(storagePath, new Blob([filledBytes], { type }), {
                cacheControl: "3600",
                upsert: true,
                contentType: type,
            });
        if (uploadError) throw uploadError;

        const fileRow = {
            project_id: projectId,
            category: cfg.category,
            subfolder: cfg.subfolder,
            sub_subfolder: cfg.subSubfolder || null,
            bucket: PROJECT_DOCS_BUCKET,
            storage_path: storagePath,
            file_name: fileName,
            source: cfg.source,
            uploaded_by_name: staffName || null,
        };
        fileRow[cfg.recordIdColumn] = recordId;

        const { data: filedRow, error: fileError } = await window.supabaseClient
            .from("project_files")
            .insert(fileRow)
            .select()
            .single();
        if (fileError) throw fileError;

        return filedRow;
    }

    // Files an already-existing document (raw bytes, e.g. an uploaded PDF)
    // as-is -- no template resolution/fill step at all. Used by the
    // "Submit Old Forms" legacy migration flow (js/legacy-forms-import.js
    // + js/project-form-logs.js) to file the actual old signed PDF itself
    // as the record's document, rather than generating a new one. Mirrors
    // fileFilledDocument()'s storage-path/project_files shape exactly so a
    // migrated record shows up identically to a normally-filed one;
    // subSubfolderOverride lets the caller land it in "With Signature"
    // instead of this kind's normal "Without Signature" default, since a
    // migrated old form is already a finished, historical document.
    async function fileExistingDocument(kind, { projectId, recordId, fileBytes, fileName, contentType, staffName, subSubfolderOverride }) {
        const cfg = kindConfig(kind);
        const subSubfolder = subSubfolderOverride !== undefined ? subSubfolderOverride : cfg.subSubfolder;
        const folderPath = subSubfolder ? `${cfg.subfolder}/${subSubfolder}` : cfg.subfolder;
        const storagePath = `${projectId}/${cfg.category}/${folderPath}/${Date.now()}-${fileName}`;

        const { error: uploadError } = await window.supabaseClient.storage
            .from(PROJECT_DOCS_BUCKET)
            .upload(storagePath, new Blob([fileBytes], { type: contentType || "application/pdf" }), {
                cacheControl: "3600",
                upsert: true,
                contentType: contentType || "application/pdf",
            });
        if (uploadError) throw uploadError;

        const fileRow = {
            project_id: projectId,
            category: cfg.category,
            subfolder: cfg.subfolder,
            sub_subfolder: subSubfolder || null,
            bucket: PROJECT_DOCS_BUCKET,
            storage_path: storagePath,
            file_name: fileName,
            source: cfg.source,
            uploaded_by_name: staffName || null,
        };
        fileRow[cfg.recordIdColumn] = recordId;

        const { data: filedRow, error: fileError } = await window.supabaseClient
            .from("project_files")
            .insert(fileRow)
            .select()
            .single();
        if (fileError) throw fileError;

        const nowIso = new Date().toISOString();
        const { error: updateError } = await window.supabaseClient
            .from(cfg.recordTable)
            .update({ project_file_id: filedRow.id, filed_at: nowIso })
            .eq("id", recordId);
        if (updateError) throw updateError;

        return { projectFileId: filedRow.id, filedAt: nowIso, fileName };
    }

    // The one call the popups make: resolve the template, fill it, file
    // it, and update the back_charges/vpos row with where it landed.
    // `extraTags` carries whatever the kind-specific popup collected
    // (BC's two vendors, or VPO's one) plus the ID tag itself.
    // `toPdf` (2026-12-04): optional async (docxBytes) => pdfBytes. When given,
    // the finalized BC/VPO is filed as a PDF only. If the conversion fails the
    // Word file is filed instead, so the record still gets its document.
    async function fillAndFile(kind, { report, project, recordId, docNumber, extraTags, staffName, toPdf }) {
        const cfg = kindConfig(kind);

        const templateStatus = await getTemplateStatus(kind, project?.id);
        const templateBytes = await loadTemplateBytes(kind, templateStatus);

        const tagData = Object.assign(
            { [cfg.idTagName]: docNumber },
            buildCommonTags(report, project),
            extraTags || {}
        );

        const filledBytes = fillTemplate(templateBytes, tagData);
        let fileName = `${cfg.fileLabel} - ${docNumber}.docx`;
        let fileBytes = filledBytes, contentType, pdfFailed = false;
        if (toPdf) {
            try {
                fileBytes = await toPdf(filledBytes);
                fileName = `${cfg.fileLabel} - ${docNumber}.pdf`;
                contentType = "application/pdf";
            } catch (err) {
                console.error(`Couldn't turn ${docNumber} into a PDF, filing the Word file instead:`, err);
                fileBytes = filledBytes; pdfFailed = true;
            }
        }

        const filedRow = await fileFilledDocument(kind, {
            projectId: report.project_id,
            recordId,
            filledBytes: fileBytes,
            fileName,
            staffName,
            contentType,
        });

        const nowIso = new Date().toISOString();
        const { error: updateError } = await window.supabaseClient
            .from(cfg.recordTable)
            .update({
                project_file_id: filedRow.id,
                filed_at: nowIso,
                template_source: templateStatus.source,
                template_storage_path: templateStatus.storagePath,
            })
            .eq("id", recordId);
        if (updateError) throw updateError;

        return { projectFileId: filedRow.id, filedAt: nowIso, fileName, templateSource: templateStatus.source, pdfFailed };
    }

    // Mockup only (2026-12-03): fills the template the same way fillAndFile()
    // does but files nothing, saves nothing and uses no number. Used by the
    // approver's "Preview VPO / Preview BC" in Account Activity.
    async function fillOnly(kind, { report, project, docNumber, extraTags }) {
        const cfg = kindConfig(kind);
        const templateStatus = await getTemplateStatus(kind, project?.id);
        const templateBytes = await loadTemplateBytes(kind, templateStatus);
        const tagData = Object.assign(
            { [cfg.idTagName]: docNumber },
            buildCommonTags(report, project),
            extraTags || {}
        );
        return { bytes: fillTemplate(templateBytes, tagData), templateStatus };
    }

    /* ---------- MOCKUP marks for a downloaded Word file (2026-12-03) ----------
       Adds a real Word watermark (gray "MOCKUP", behind the text, the same
       VML shape Word's Design › Watermark makes) to every header the page
       uses, and "Not for official use." to every footer. Headers/footers
       that exist are edited; missing ones are created and linked. */
    const MOCK_SHAPETYPE = '<v:shapetype id="_x0000_t136" coordsize="21600,21600" o:spt="136" adj="10800" path="m@7,l@8,m@5,21600l@6,21600e"><v:formulas><v:f eqn="sum #0 0 10800"/><v:f eqn="prod #0 2 1"/><v:f eqn="sum 21600 0 @1"/><v:f eqn="sum 0 0 @2"/><v:f eqn="sum 21600 0 @3"/><v:f eqn="if @0 @3 0"/><v:f eqn="if @0 21600 @1"/><v:f eqn="if @0 0 @2"/><v:f eqn="if @0 @4 21600"/><v:f eqn="mid @5 @6"/><v:f eqn="mid @8 @5"/><v:f eqn="mid @7 @8"/><v:f eqn="mid @6 @7"/><v:f eqn="sum @6 0 @5"/></v:formulas><v:path textpathok="t" o:connecttype="custom" o:connectlocs="@9,0;@10,10800;@11,21600;@12,10800" o:connectangles="270,180,90,0"/><v:textpath on="t" fitshape="t"/><v:handles><v:h position="#0,bottomRight" xrange="6629,14971"/></v:handles><o:lock v:ext="edit" text="t" shapetype="t"/></v:shapetype>';
    const W_NS = {
        "xmlns:v": "urn:schemas-microsoft-com:vml",
        "xmlns:o": "urn:schemas-microsoft-com:office:office",
        "xmlns:w10": "urn:schemas-microsoft-com:office:word",
        "xmlns:r": "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
    };

    function addMockupMarks(bytes, opts) {
        const text = (opts && opts.watermark) || "MOCKUP";
        const footerText = (opts && opts.footer) || "Not for official use.";
        const esc = (t) => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
        const zip = new PizZip(bytes);
        let doc = zip.file("word/document.xml").asText();
        let rels = zip.file("word/_rels/document.xml.rels").asText();
        let ct = zip.file("[Content_Types].xml").asText();

        const relTarget = {};
        (rels.match(/<Relationship\b[^>]*>/g) || []).forEach(tag => {
            const id = (/\bId="([^"]+)"/.exec(tag) || [])[1];
            const target = (/\bTarget="([^"]+)"/.exec(tag) || [])[1];
            if (id && target) relTarget[id] = target.replace(/^\/?word\//, "");
        });
        let relSeq = 0;
        const usedNames = new Set(Object.keys(zip.files));
        const newPartName = (kind) => { let n = 1; while (usedNames.has(`word/${kind}${n}.xml`)) n++; usedNames.add(`word/${kind}${n}.xml`); return `${kind}${n}.xml`; };
        const addRel = (kind, target) => {
            let id; do { id = `rIdMockup${++relSeq}`; } while (relTarget[id]);
            relTarget[id] = target;
            rels = rels.replace("</Relationships>", `<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${kind}" Target="${target}"/></Relationships>`);
            ct = ct.replace("</Types>", `<Override PartName="/word/${target}" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.${kind}+xml"/></Types>`);
            return id;
        };
        const withNs = (xml, root) => xml.replace(new RegExp(`<w:${root}\\b([^>]*)>`), (m, attrs) => {
            let a = attrs;
            Object.entries(W_NS).forEach(([k, v]) => { if (!new RegExp(`\\b${k}=`).test(a)) a += ` ${k}="${v}"`; });
            return `<w:${root}${a}>`;
        });
        let shapeSeq = 0;
        const wmRun = () => `<w:r><w:rPr><w:noProof/></w:rPr><w:pict>${MOCK_SHAPETYPE}<v:shape id="MockupWaterMark${++shapeSeq}" o:spid="_x0000_s${2048 + shapeSeq}" type="#_x0000_t136" style="position:absolute;margin-left:0;margin-top:0;width:468pt;height:117pt;rotation:315;z-index:-251654144;mso-position-horizontal:center;mso-position-horizontal-relative:margin;mso-position-vertical:center;mso-position-vertical-relative:margin" o:allowincell="f" fillcolor="#c0c0c0" stroked="f"><v:fill opacity=".5"/><v:textpath style="font-family:&quot;Arial&quot;;font-size:1pt" string="${esc(text)}"/><w10:wrap anchorx="margin" anchory="margin"/></v:shape></w:pict></w:r>`;
        const footP = `<w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial"/><w:color w:val="8A96A3"/><w:sz w:val="16"/></w:rPr><w:t xml:space="preserve">${esc(footerText)}</w:t></w:r></w:p>`;

        const done = new Set();
        const markHeader = (file) => {
            if (done.has(file)) return; done.add(file);
            let xml = withNs(zip.file(`word/${file}`).asText(), "hdr");
            // Put the watermark inside the header's first paragraph (no layout shift).
            const firstP = /<w:p\b[^>]*\/>|<w:p\b[^>]*>(?:\s*<w:pPr>[\s\S]*?<\/w:pPr>)?/.exec(xml);
            if (firstP && !firstP[0].endsWith("/>")) xml = xml.slice(0, firstP.index + firstP[0].length) + wmRun() + xml.slice(firstP.index + firstP[0].length);
            else if (firstP) xml = xml.slice(0, firstP.index) + `<w:p>${wmRun()}</w:p>` + xml.slice(firstP.index + firstP[0].length);
            else xml = xml.replace("</w:hdr>", `<w:p>${wmRun()}</w:p></w:hdr>`);
            zip.file(`word/${file}`, xml);
        };
        const markFooter = (file) => {
            if (done.has(file)) return; done.add(file);
            const xml = withNs(zip.file(`word/${file}`).asText(), "ftr").replace("</w:ftr>", `${footP}</w:ftr>`);
            zip.file(`word/${file}`, xml);
        };
        const newHeader = () => { const name = newPartName("header"); zip.file(`word/${name}`, withNs(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:p>${wmRun()}</w:p></w:hdr>`, "hdr")); done.add(name); return name; };
        const newFooter = () => { const name = newPartName("footer"); zip.file(`word/${name}`, withNs(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:ftr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">${footP}</w:ftr>`, "ftr")); done.add(name); return name; };

        doc = doc.replace(/<w:sectPr\b([^>]*)\/>|<w:sectPr\b([^>]*)>([\s\S]*?)<\/w:sectPr>/g, (m, a1, a2, inner) => {
            const attrs = a1 !== undefined ? a1 : a2;
            let body = inner || "";
            const types = new Set(["default"]);
            if (/<w:titlePg\b(?![^>]*w:val="(?:0|false)")/.test(body)) types.add("first");
            (body.match(/<w:(?:header|footer)Reference\b[^>]*w:type="(\w+)"/g) || []).forEach(t => types.add(/w:type="(\w+)"/.exec(t)[1]));
            let refs = "";
            types.forEach(type => {
                const h = new RegExp(`<w:headerReference\\b[^>]*w:type="${type}"[^>]*r:id="([^"]+)"|<w:headerReference\\b[^>]*r:id="([^"]+)"[^>]*w:type="${type}"`).exec(body);
                if (h && relTarget[h[1] || h[2]]) markHeader(relTarget[h[1] || h[2]]);
                else refs += `<w:headerReference w:type="${type}" r:id="${addRel("header", newHeader())}"/>`;
                const f = new RegExp(`<w:footerReference\\b[^>]*w:type="${type}"[^>]*r:id="([^"]+)"|<w:footerReference\\b[^>]*r:id="([^"]+)"[^>]*w:type="${type}"`).exec(body);
                if (f && relTarget[f[1] || f[2]]) markFooter(relTarget[f[1] || f[2]]);
                else refs += `<w:footerReference w:type="${type}" r:id="${addRel("footer", newFooter())}"/>`;
            });
            // Header/footer references come first inside a section.
            return `<w:sectPr${attrs}>${refs}${body}</w:sectPr>`;
        });
        doc = withNs(doc, "document");
        zip.file("word/document.xml", doc);
        zip.file("word/_rels/document.xml.rels", rels);
        zip.file("[Content_Types].xml", ct);
        return zip.generate({ type: "uint8array" });
    }

    // Files a COPY of a just-uploaded project-specific BC/VPO Word template
    // into Project Files (Contracts & Procurement > Project Form
    // Downloadable), so staff can browse to and download the current
    // template without opening Form Settings. Called right after
    // uploadTemplate() succeeds (js/incident-report.js's Form Settings
    // popup); independent of it on purpose -- a failure here is non-fatal
    // to the caller (the real template upload already succeeded and is
    // what BC/VPO creation actually resolves against; this copy is only
    // for visibility). Always replaces any previous copy for this kind
    // under a fixed file name, rather than accumulating one per upload, so
    // there's always exactly one current BC and one current VPO template
    // showing in that folder.
    async function fileTemplateCopyIntoProjectFiles(kind, projectId, file, staffName) {
        const label = kind === "bc" ? "BC" : "VPO";
        const fileName = `${label} Word Template.docx`;
        const category = "contracts_procurement";
        // Matches the subfolder key already present in js/project-fields.js's
        // PROJECT_FILE_CATEGORIES taxonomy for Contracts & Procurement.
        const subfolder = "Project Forms Downloadable";
        const storagePath = `${projectId}/${category}/${subfolder}/${Date.now()}-${fileName}`;
        const contentType = file.type || "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

        const fileBytes = new Uint8Array(await file.arrayBuffer());
        const { error: uploadError } = await window.supabaseClient.storage
            .from(PROJECT_DOCS_BUCKET)
            .upload(storagePath, new Blob([fileBytes], { type: contentType }), {
                cacheControl: "3600",
                upsert: true,
                contentType,
            });
        if (uploadError) throw uploadError;

        // Replace rather than accumulate -- remove any prior filed copy for
        // this project/kind before inserting the new project_files row.
        const { error: deleteError } = await window.supabaseClient
            .from("project_files")
            .delete()
            .eq("project_id", projectId)
            .eq("category", category)
            .eq("subfolder", subfolder)
            .eq("file_name", fileName);
        if (deleteError) console.warn(`Couldn't remove the previous filed ${label} template copy:`, deleteError);

        const { error: fileError } = await window.supabaseClient
            .from("project_files")
            .insert({
                project_id: projectId,
                category,
                subfolder,
                bucket: PROJECT_DOCS_BUCKET,
                storage_path: storagePath,
                file_name: fileName,
                source: "upload",
                uploaded_by_name: staffName || null,
            });
        if (fileError) throw fileError;
    }

    return {
        getTemplateStatus,
        uploadTemplate,
        fillAndFile,
        fillOnly,
        addMockupMarks,
        fileExistingDocument,
        fileTemplateCopyIntoProjectFiles,
    };
})();
