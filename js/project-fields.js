window.ProjectFields = (function () {

    const PROJECTS_TABLE = "projects";
    const PROJECTS_READ_VIEW = "projects_overview";
    const PROJECT_DOCS_BUCKET = "project-documents";

    const WIZARD_STATUS_OPTIONS = ["Not started", "In progress", "Submitted", "Approved"];

    const PROJECT_FILE_CATEGORIES = [
        {
            key: "acquisition_due_diligence", number: "01", label: "Acquisition & Due Diligence",
            subfolders: [
                { key: "purchase_sale", label: "Purchase & Sale" },
                { key: "title", label: "Title" },
                { key: "surveys", label: "Surveys" },
                { key: "environmental", label: "Environmental" },
                { key: "geotechnical", label: "Geotechnical" },
                { key: "property_research", label: "Property Research" },
                { key: "due_diligence_reports", label: "Due Diligence Reports" }
            ]
        },
        {
            key: "development_entitlements", number: "02", label: "Development & Entitlements",
            subfolders: [
                { key: "zoning", label: "Zoning" },
                { key: "land_use", label: "Land Use" },
                { key: "planning", label: "Planning" },
                { key: "government_approvals", label: "Government Approvals" },
                { key: "hoa_community_approvals", label: "HOA / Community Approvals" },
                { key: "entitlements", label: "Entitlements" }
            ]
        },
        {
            key: "design_engineering", number: "03", label: "Design & Engineering",
            subfolders: [
                { key: "architecture", label: "Architecture" },
                { key: "civil", label: "Civil" },
                { key: "structural", label: "Structural" },
                { key: "mep", label: "MEP" },
                { key: "landscape", label: "Landscape" },
                { key: "interior_design", label: "Interior Design" },
                { key: "specifications", label: "Specifications" },
                { key: "design_reviews", label: "Design Reviews" }
            ]
        },
        {
            key: "permits_inspections", number: "04", label: "Permits & Inspections",
            subfolders: [
                { key: "building_permits", label: "Building Permits" },
                { key: "trade_permits", label: "Trade Permits" },
                { key: "inspections", label: "Inspections" },
                { key: "certificates", label: "Certificates" },
                { key: "government_correspondence", label: "Government Correspondence" }
            ]
        },
        {
            key: "contracts_procurement", number: "05", label: "Contracts & Procurement",
            subfolders: [
                { key: "Project Forms Downloadable", label: "Project Form Downloadable" },
                { key: "general_contractor", label: "General Contractor" },
                { key: "subcontractors", label: "Subcontractors" },
                { key: "vendors", label: "Vendors" },
                { key: "coi", label: "COI" },
                { key: "coi_vendor_report", label: "COI Vendor Report" },
                { key: "purchase_orders", label: "Purchase Orders" },
                { key: "contracts", label: "Contracts" },
                {
                    key: "back_charges", label: "Back Charges - BC",
                    subfolders: [
                        { key: "bc_without_signature", label: "BC Without Signature" },
                        { key: "bc_with_signature", label: "BC With Signature" }
                    ]
                },
                {
                    key: "vpo", label: "Variance Purchase Order - VPO",
                    subfolders: [
                        { key: "vpo_with_signature", label: "VPO With Signature" },
                        { key: "vpo_without_signature", label: "VPO Without Signature" }
                    ]
                },
                { key: "insurance_bonds", label: "Insurance & Bonds" },
                { key: "bids", label: "Bids" }
            ]
        },
        {
            key: "construction", number: "06", label: "Construction",
            subfolders: [
                { key: "daily_reports", label: "Daily Reports" },
                { key: "site_photos", label: "Site Photos" },
                { key: "field_reports", label: "Field Reports" },
                { key: "rfis", label: "RFIs" },
                { key: "submittals", label: "Submittals" },
                { key: "inspections", label: "Inspections" },
                { key: "safety", label: "Safety" },
                { key: "quality_control", label: "Quality Control" },
                { key: "progress_reports", label: "Progress Reports" },
                { key: "incident_report", label: "Incident Report" }
            ]
        },
        {
            key: "financial", number: "07", label: "Financial",
            subfolders: [
                { key: "project_budget", label: "Project Budget" },
                { key: "cost_tracking", label: "Cost Tracking" },
                { key: "pay_applications", label: "Pay Applications" },
                { key: "draws", label: "Draws" },
                { key: "invoices", label: "Invoices" },
                { key: "lien_waivers", label: "Lien Waivers" },
                { key: "forecasts", label: "Forecasts" },
                { key: "financial_reports", label: "Financial Reports" }
            ]
        },
        
        {
            key: "marketing", number: "09", label: "Marketing",
            subfolders: [
                { key: "branding", label: "Branding" },
                { key: "logo_brand_assets", label: "Logo & Brand Assets" },
                { key: "photography", label: "Photography" },
                { key: "renderings", label: "Renderings" },
                { key: "video", label: "Video" },
                { key: "website", label: "Website" },
                { key: "social_media", label: "Social Media" },
                { key: "advertising", label: "Advertising" },
                { key: "brochures_flyers", label: "Brochures & Flyers" },
                { key: "signage", label: "Signage" },
                { key: "press_public_relations", label: "Press & Public Relations" },
                { key: "marketing_campaigns", label: "Marketing Campaigns" }
            ]
        },
        {
            key: "communications", number: "10", label: "Communications",
            subfolders: [
                { key: "owner", label: "Owner" },
                { key: "architect", label: "Architect" },
                { key: "contractor", label: "Contractor" },
                { key: "subcontractors", label: "Subcontractors" },
                { key: "vendors", label: "Vendors" },
                { key: "government", label: "Government" },
                { key: "public_community", label: "Public / Community" }
            ]
        },
        {
            key: "closeout", number: "11", label: "Closeout",
            subfolders: [
                { key: "punch_list", label: "Punch List" },
                { key: "as_builts", label: "As-Builts" },
                { key: "warranties", label: "Warranties" },
                { key: "om_manuals", label: "O&M Manuals" },
                { key: "final_inspections", label: "Final Inspections" },
                { key: "certificates", label: "Certificates" },
                { key: "certificate_of_occupancy", label: "Certificate of Occupancy" }
            ]
        }
    ];

    function findFileCategory(categoryKey) {
        return PROJECT_FILE_CATEGORIES.find(c => c.key === categoryKey) || null;
    }

    function findFileSubfolder(categoryKey, subfolderKey) {
        const category = findFileCategory(categoryKey);
        if (!category) return null;
        return category.subfolders.find(s => s.key === subfolderKey) || null;
    }

    function findFileSubSubfolder(categoryKey, subfolderKey, subSubfolderKey) {
        const subfolder = findFileSubfolder(categoryKey, subfolderKey);
        if (!subfolder || !subfolder.subfolders) return null;
        return subfolder.subfolders.find(s => s.key === subSubfolderKey) || null;
    }

    function fileCategoryLabel(categoryKey) {
        const category = findFileCategory(categoryKey);
        return category ? category.label : categoryKey;
    }

    function fileSubfolderLabel(categoryKey, subfolderKey) {
        const subfolder = findFileSubfolder(categoryKey, subfolderKey);
        return subfolder ? subfolder.label : subfolderKey;
    }

    function fileSubSubfolderLabel(categoryKey, subfolderKey, subSubfolderKey) {
        const subSubfolder = findFileSubSubfolder(categoryKey, subfolderKey, subSubfolderKey);
        return subSubfolder ? subSubfolder.label : subSubfolderKey;
    }

    const FILE_TYPE_META = {
        doc: { type: "word", kind: "Word Document" },
        docx: { type: "word", kind: "Word Document" },
        xls: { type: "excel", kind: "Excel Spreadsheet" },
        xlsx: { type: "excel", kind: "Excel Spreadsheet" },
        csv: { type: "excel", kind: "CSV Document" },
        ppt: { type: "powerpoint", kind: "PowerPoint Presentation" },
        pptx: { type: "powerpoint", kind: "PowerPoint Presentation" },
        pdf: { type: "pdf", kind: "PDF Document" },
        png: { type: "image", kind: "PNG Image" },
        jpg: { type: "image", kind: "JPEG Image" },
        jpeg: { type: "image", kind: "JPEG Image" },
        gif: { type: "image", kind: "GIF Image" },
        webp: { type: "image", kind: "WEBP Image" },
        heic: { type: "image", kind: "HEIC Image" },
    };

    function getFileTypeMeta(fileName) {
        const ext = String(fileName || "").split(".").pop().toLowerCase();
        return FILE_TYPE_META[ext] || { type: "generic", kind: ext ? `${ext.toUpperCase()} File` : "Document" };
    }

    const PROJECT_STATUSES = [
        { value: "active", label: "Active", chip: "chip--success" },
        { value: "onboarding", label: "Onboarding", chip: "chip--info" },
        { value: "on_hold", label: "On Hold", chip: "chip--muted" },
        { value: "completed", label: "Completed", chip: "chip--completed" },
        { value: "archived", label: "Archived", chip: "chip--muted" }
    ];

    const CONTACT_TYPES = [
        { key: "property_owner", label: "Property Owner", wizardStep: "owner_contact", icon: "person", color: "accent" },
        { key: "general_contractor", label: "General Contractor", wizardStep: "gc", icon: "building", color: "info" },
        { key: "point_of_contact", label: "Project Point of Contact", wizardStep: "poc", icon: "badge", color: "success" },
        { key: "utilities", label: "Utilities", wizardStep: "utilities", icon: "droplet", color: "info" },
        { key: "trash_porta_potties", label: "Trash / Porta Potties", wizardStep: "temp_services", icon: "trash", color: "completed" },
        { key: "county_city_office", label: "County / City Office", wizardStep: "county_city", icon: "bank", color: "accent" },
        { key: "other", label: "Other", wizardStep: null, icon: "person", color: "completed" }
    ];

    function contactTypeMeta(key) {
        return CONTACT_TYPES.find(t => t.key === key) || CONTACT_TYPES[CONTACT_TYPES.length - 1];
    }

    const WIZARD_STEPS = [
        {
            key: "job_name",
            title: "Job Name",
            hint: "This becomes the project's display name across the portal.",
            page: "/pages/projects.html",
            fields: [
                { name: "name", label: "Project / job name", type: "text", placeholder: "e.g. Wilmington Riverfront Renovation" },
                { name: "project_code", label: "Project Code", type: "text", maxlength: 12, uppercase: true, placeholder: "e.g. TP" }
            ]
        },
        {
            key: "site_address",
            title: "Job Site Address",
            hint: "Where the work is actually happening.",
            page: "/pages/projects.html",
            fields: [
                { name: "site_address", label: "Street address", type: "text", placeholder: "e.g. 123 Main St" },
                { name: "site_city", label: "City", type: "text" },
                { name: "site_state", label: "State", type: "text", maxlength: 2, uppercase: true, placeholder: "e.g. NC" },
                { name: "site_zip", label: "Zip", type: "text" }
            ]
        },
        {
            key: "owner_lender",
            title: "Owner & Lender",
            hint: "Used on vendor contracts and lien waivers. Use the owner's exact legal name.",
            page: "/pages/projects.html",
            fields: [
                { name: "owner_entity", label: "Legal owner entity (project-owning entity)", type: "text", placeholder: "e.g. 6828 Market St., LLC" },
                { name: "owner_name", label: "Owner contact name", type: "text" },
                { name: "owner_phone", label: "Owner contact phone", type: "tel" },
                { name: "owner_email", label: "Owner contact email", type: "email" },
                { name: "site_county", label: "County", type: "text", placeholder: "e.g. New Hanover" },
                { name: "lender_name", label: "Lender", type: "text", placeholder: "e.g. Dogwood Bank" }
            ]
        },
        {
            key: "setup",
            title: "Contract & Start",
            hint: "The original contract and start date. VPOs add to the contract automatically, and progress comes from the Project Timeline.",
            page: "/pages/projects.html",
            fields: [
                { name: "cover_photo", label: "Cover photo", type: "file", pathField: "cover_photo_url", accept: "image/*", bucket: "project-covers", publicBucket: true },
                { name: "contract_value", label: "Original contract value ($)", type: "number", placeholder: "e.g. 4200000", default: null },
                { name: "start_date", label: "Start date", type: "date" },
                { name: "permit_number", label: "Permit number (optional)", type: "text" }
            ]
        }
    ];

    function isBlank(value) {
        return value === null || value === undefined || String(value).trim() === "";
    }

    function storagePathFromPublicUrl(url, bucket) {
        if (!url) return null;
        const marker = `/${bucket}/`;
        const idx = url.indexOf(marker);
        return idx === -1 ? null : url.slice(idx + marker.length);
    }

    async function uploadFile(projectId, file, existingValue, options = {}) {
        const bucket = options.bucket || PROJECT_DOCS_BUCKET;
        const isPublic = !!options.publicBucket;
        const extraSegments = Array.isArray(options.pathSegments) ? options.pathSegments.filter(Boolean) : [];

        const safeName = file.name.replace(/[^a-zA-Z0-9_.-]/g, "_");
        const prefix = [projectId, ...extraSegments].join("/");
        const path = `${prefix}/${Date.now()}-${safeName}`;

        const { error: uploadError } = await window.supabaseClient
            .storage
            .from(bucket)
            .upload(path, file, { upsert: false });

        if (uploadError) throw uploadError;

        const oldPath = isPublic ? storagePathFromPublicUrl(existingValue, bucket) : existingValue;
        if (oldPath) {
            window.supabaseClient
                .storage
                .from(bucket)
                .remove([oldPath])
                .catch(err => console.warn("Couldn't remove old project file:", err));
        }

        if (isPublic) {
            const { data } = window.supabaseClient.storage.from(bucket).getPublicUrl(path);
            return data.publicUrl;
        }

        return path;
    }

    function computeCompleteness(project) {
        let complete = 0;
        WIZARD_STEPS.forEach(step => {
            const hasValue = step.fields.some(field => {
                const key = field.type === "file" ? field.pathField : field.name;
                return !isBlank(project[key]);
            });
            if (hasValue) complete++;
        });
        return { complete, total: WIZARD_STEPS.length };
    }

    return {
        PROJECTS_TABLE,
        PROJECTS_READ_VIEW,
        PROJECT_DOCS_BUCKET,
        WIZARD_STATUS_OPTIONS,
        PROJECT_STATUSES,
        PROJECT_FILE_CATEGORIES,
        CONTACT_TYPES,
        contactTypeMeta,
        WIZARD_STEPS,
        isBlank,
        computeCompleteness,
        findFileCategory,
        findFileSubfolder,
        findFileSubSubfolder,
        fileCategoryLabel,
        fileSubfolderLabel,
        fileSubSubfolderLabel,
        getFileTypeMeta,
        uploadFile,
        storagePathFromPublicUrl
    };

})();
