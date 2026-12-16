window.LegacyFormsImport = (function () {
    "use strict";

    const PDFJS_VERSION = "3.11.174";
    let pdfjsReadyPromise = null;

    function ensurePdfJsLoaded() {
        if (window.pdfjsLib) return Promise.resolve(window.pdfjsLib);
        if (pdfjsReadyPromise) return pdfjsReadyPromise;

        pdfjsReadyPromise = new Promise((resolve, reject) => {
            const script = document.createElement("script");
            script.src = `https://cdn.jsdelivr.net/npm/pdfjs-dist@${PDFJS_VERSION}/build/pdf.min.js`;
            script.onload = () => {
                try {
                    window.pdfjsLib.GlobalWorkerOptions.workerSrc = `https://cdn.jsdelivr.net/npm/pdfjs-dist@${PDFJS_VERSION}/build/pdf.worker.min.js`;
                    resolve(window.pdfjsLib);
                } catch (err) {
                    reject(err);
                }
            };
            script.onerror = () => reject(new Error("Couldn't load the PDF reader library — check your connection and try again."));
            document.head.appendChild(script);
        });
        return pdfjsReadyPromise;
    }

    async function getPageItems(pdfDoc, pageNum) {
        const page = await pdfDoc.getPage(pageNum);
        const viewport = page.getViewport({ scale: 1 });
        const content = await page.getTextContent();
        return content.items
            .map(item => ({ str: item.str, x: item.transform[4], y: viewport.height - item.transform[5] }))
            .filter(it => it.str && it.str.trim());
    }

    function findKindAndId(fullText) {
        const match = /\b(VPO|BC)\s*-\s*[A-Za-z0-9]+(?:\s*-\s*[A-Za-z0-9]+)*\b/.exec(fullText);
        if (!match) return { kind: null, id: null };
        return { kind: match[1].toLowerCase(), id: match[0].replace(/\s+/g, "") };
    }

    const ALL_LABEL_PATTERNS = [
        /^Vendor$/,
        /^Name$/,
        /^Project Name:$/,
        /^E.+ec.+ve$/i,
        /^Date(\(s\))?:?$/i,
        /^Requested By:$/i,
        /^Reason$/i,
        /^Reason.{0,3}Explan/i,
        /^\/Explan/i,
        /^Vend$/,
        /^or$/,
        /^\/Trade to$/,
        /^Be Ba$/,
        /^ck$/,
        /^d$/,
    ];

    function isLabelItem(item) {
        const str = item.str.trim();
        if (/^[:;,.\-_]+$/.test(str)) return true;
        return ALL_LABEL_PATTERNS.some(p => p.test(str));
    }

    function findOne(items, pattern) {
        return items.find(it => pattern.test(it.str.trim())) || null;
    }

    function valueNear(items, label, { xMin = 15, xMax = 450, aboveMin = -5, aboveMax = 16, maxLines = 1 } = {}) {
        const candidates = items.filter(it =>
            it !== label && !isLabelItem(it) &&
            it.x > label.x + xMin && it.x <= label.x + xMax &&
            (label.y - it.y) >= aboveMin && (label.y - it.y) <= aboveMax
        );
        if (!candidates.length) return "";

        candidates.sort((a, b) => Math.abs(label.y - a.y) - Math.abs(label.y - b.y));
        const anchor = candidates[0];

        const row = candidates
            .filter(it => Math.abs(it.y - anchor.y) <= 2)
            .sort((a, b) => a.x - b.x);
        let firstLineStr = "";
        row.forEach((it, i) => {
            const str = it.str.trim();
            if (i > 0 && /^[A-Za-z]/.test(str)) firstLineStr += " ";
            firstLineStr += str;
        });

        const collected = [firstLineStr.trim()];
        let cursorY = anchor.y;
        for (let i = 1; i < maxLines; i++) {
            const nextLine = items.find(it =>
                !isLabelItem(it) &&
                it.x > label.x - 10 && it.x <= label.x + xMax &&
                (it.y - cursorY) > 6 && (it.y - cursorY) <= 20
            );
            if (!nextLine) break;
            collected.push(nextLine.str.trim());
            cursorY = nextLine.y;
        }
        return collected.join(" ").trim();
    }

    function findTotalsAmount(items) {
        const totals = findOne(items, /^Totals$/);
        if (!totals) return "";
        const rowText = items
            .filter(it => (totals.y - it.y) >= -5 && (totals.y - it.y) <= 12)
            .sort((a, b) => a.x - b.x)
            .map(it => it.str.trim())
            .join("");
        const match = /\$[\d,]+\.\d{2}/.exec(rowText);
        return match ? match[0] : "";
    }

    function findBuildingNumbers(items, headerPattern = /^Building No\.?$/) {
        const header = findOne(items, headerPattern);
        const totals = findOne(items, /^Totals$/);
        if (!header) return "";
        const yCeiling = totals ? totals.y - 5 : header.y + 300;
        const values = items.filter(it =>
            it.y > header.y + 5 && it.y < yCeiling &&
            it.x >= header.x - 15 && it.x <= header.x + 60 &&
            /^[A-Za-z0-9.\-]+$/.test(it.str.trim())
        );
        const unique = [...new Set(values.map(it => it.str.trim()))];
        return unique.join(", ");
    }

    function parseMoney(str) {
        if (!str) return null;
        const n = parseFloat(str.replace(/[^0-9.]/g, ""));
        return Number.isFinite(n) ? n : null;
    }

    function parseDateGuess(str) {
        const m = /(\d{1,2})\/(\d{1,2})\/(\d{2,4})/.exec(str || "");
        if (!m) return "";
        let [, mo, day, yr] = m;
        if (yr.length === 2) yr = `20${yr}`;
        return `${yr}-${mo.padStart(2, "0")}-${day.padStart(2, "0")}`;
    }

    function parseLegacyVpoPage(items, fullText) {
        const { id } = findKindAndId(fullText);

        const vendorLabel = findOne(items, /^Name$/);
        const vendorName = vendorLabel ? valueNear(items, vendorLabel, { xMin: 20, xMax: 450, aboveMin: -5, aboveMax: 40 }) : "";

        const projectLabel = findOne(items, /^Project Name:$/);
        const projectNameGuess = projectLabel ? valueNear(items, projectLabel, { xMax: 140, maxLines: 2 }) : "";

        const effectiveLabel = findOne(items, /^E.+ec.+ve$/i);
        const effectiveRaw = effectiveLabel ? valueNear(items, effectiveLabel, { xMax: 300 }) : "";

        const reasonLabel = findOne(items, /^Reason$/i) || findOne(items, /^Reason.{0,3}Explan/i);
        const reasonRaw = reasonLabel ? valueNear(items, reasonLabel, { maxLines: 3 }) : "";

        const buildings = findBuildingNumbers(items);
        const totalRaw = findTotalsAmount(items);

        return {
            oldId: id || "",
            vendorName: vendorName || "",
            projectNameGuess: projectNameGuess || "",
            reportDate: parseDateGuess(effectiveRaw),
            reasonForReport: reasonRaw || "",
            buildings: buildings || "",
            price: parseMoney(totalRaw),
        };
    }

    function parseLegacyBcPage(items, fullText) {
        const { id } = findKindAndId(fullText);

        const chargeLabel = findOne(items, /^Charge$/);
        const vendorToChargeName = chargeLabel ? valueNear(items, chargeLabel) : "";

        const creditLabel = findOne(items, /^Credit:$/i);
        const vendorToCrBackName = creditLabel ? valueNear(items, creditLabel) : "";

        const projectLabel = findOne(items, /^Project Name:$/);
        const projectNameGuess = projectLabel ? valueNear(items, projectLabel, { xMax: 220 }) : "";

        const effectiveLabel = findOne(items, /ective\s+Date/i);
        const effectiveRaw = effectiveLabel ? valueNear(items, effectiveLabel, { xMax: 200 }) : "";

        const requestedByLabel = findOne(items, /^Requested By:$/i);
        const buildingHeader = findOne(items, /^Building$/);
        const reasonRaw = (requestedByLabel && buildingHeader)
            ? items
                .filter(it => it.x > 150 && it.y > requestedByLabel.y && it.y < buildingHeader.y)
                .sort((a, b) => a.y - b.y)
                .map(it => it.str.trim())
                .join(" ")
            : "";

        const buildings = findBuildingNumbers(items, /^Building$/);
        const totalRaw = findTotalsAmount(items);

        return {
            oldId: id || "",
            vendorToChargeName: vendorToChargeName || "",
            vendorToCrBackName: vendorToCrBackName || "",
            projectNameGuess: projectNameGuess || "",
            reportDate: parseDateGuess(effectiveRaw),
            reasonForReport: reasonRaw || "",
            buildings: buildings || "",
            price: parseMoney(totalRaw),
        };
    }

    async function parseLegacyForm(file) {
        try {
            const pdfjsLib = await ensurePdfJsLoaded();
            const buffer = await file.arrayBuffer();
            const pdfDoc = await pdfjsLib.getDocument({ data: new Uint8Array(buffer) }).promise;
            const items = await getPageItems(pdfDoc, 1);
            const fullText = items.map(it => it.str).join(" ");

            const { kind } = findKindAndId(fullText);
            if (!kind) {
                return { fileName: file.name, file, kind: null, error: "Couldn't find a VPO-/BC- id on this PDF — is it one of the old forms?" };
            }

            const parsed = kind === "vpo" ? parseLegacyVpoPage(items, fullText) : parseLegacyBcPage(items, fullText);
            return { fileName: file.name, file, kind, pageCount: pdfDoc.numPages, ...parsed };
        } catch (err) {
            console.error("Failed to parse", file.name, err);
            return { fileName: file.name, file, kind: null, error: err.message || "Couldn't read this PDF." };
        }
    }

    return { parseLegacyForm };
})();
