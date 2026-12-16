(function () {
    "use strict";

    const TODO_ITEMS_TABLE = "project_todo_items";
    const TODO_SUBITEMS_TABLE = "project_todo_subitems";

    let currentProject = null;
    let todoItems = [];
    let subitemsByItemId = {};
    let staffDirectory = [];
    let openPanelItem = null;

    function escapeHtmlTodo(str) {
        const d = document.createElement("div");
        d.textContent = str ?? "";
        return d.innerHTML;
    }

    function getTodoStaffProfile() {
        return window.currentSupabaseProfile
            || (() => { try { return JSON.parse(localStorage.getItem("staffProfile") || "null"); } catch { return null; } })();
    }

    function getTodoStaffName() {
        const profile = getTodoStaffProfile();
        return (profile && (profile.full_name || profile.username)) || "Staff";
    }

    function getTodoStaffId() {
        const profile = getTodoStaffProfile();
        return profile?.id || profile?.uid || null;
    }

    function formatSubitemDueLabel(dueDateStr) {
        if (!dueDateStr) return { text: "No date", cls: "due-none" };

        const due = new Date(dueDateStr + "T00:00:00");
        const today = new Date();
        today.setHours(0, 0, 0, 0);

        const diffDays = Math.round((due - today) / 86400000);

        if (diffDays < 0) return { text: "Overdue", cls: "due-overdue" };
        if (diffDays === 0) return { text: "Today", cls: "due-today" };
        if (diffDays === 1) return { text: "Tomorrow", cls: "due-tomorrow" };
        return {
            text: due.toLocaleDateString("en-US", { month: "short", day: "numeric" }),
            cls: "due-upcoming",
        };
    }

    function setTodoPageMessage(text, type) {
        const el = document.getElementById("todoPageMessage");
        if (!el) return;
        if (!text) { el.style.display = "none"; return; }
        el.textContent = text;
        el.className = `workbook-page-message ${type || ""}`.trim();
        el.style.display = "block";
        if (type === "success") setTimeout(() => { el.style.display = "none"; }, 4000);
    }

    function setTodoPanelMessage(text, type) {
        const el = document.getElementById("todoPanelMessage");
        if (!el) return;
        el.textContent = text || "";
        el.className = `auth-message ${type || ""}`.trim();
    }

    async function loadStaffDirectory() {
        if (!window.supabaseClient) return;
        const { data, error } = await window.supabaseClient
            .from("staff_users_directory")
            .select("id, full_name, active")
            .eq("active", true)
            .order("full_name", { ascending: true });

        if (error) {
            console.error("Failed to load staff directory:", error);
            return;
        }
        staffDirectory = data || [];
    }

    function assigneeSelectOptionsHtml(selectedId) {
        const options = [`<option value="">Unassigned</option>`];
        staffDirectory.forEach(person => {
            const selected = String(person.id) === String(selectedId) ? "selected" : "";
            options.push(`<option value="${person.id}" ${selected}>${escapeHtmlTodo(person.full_name || "Staff")}</option>`);
        });
        return options.join("");
    }

    function staffNameById(id) {
        const match = staffDirectory.find(p => String(p.id) === String(id));
        return match ? (match.full_name || "Staff") : null;
    }

    async function loadTodoData(projectId) {
        const loadingEl = document.getElementById("todoLoadingState");
        const emptyEl = document.getElementById("todoEmptyState");
        if (loadingEl) loadingEl.style.display = "block";
        if (emptyEl) emptyEl.style.display = "none";

        const [itemsResult, subitemsResult] = await Promise.all([
            window.supabaseClient
                .from(TODO_ITEMS_TABLE)
                .select("*")
                .eq("project_id", projectId)
                .order("position", { ascending: true })
                .order("created_at", { ascending: true }),
            window.supabaseClient
                .from(TODO_SUBITEMS_TABLE)
                .select("*")
                .eq("project_id", projectId)
                .order("position", { ascending: true })
                .order("created_at", { ascending: true })
        ]);

        if (loadingEl) loadingEl.style.display = "none";

        if (itemsResult.error || subitemsResult.error) {
            console.error("Failed to load project to-do:", itemsResult.error || subitemsResult.error);
            setTodoPageMessage("Couldn't load this project's to-do list. Please try again.", "error");
            return;
        }

        todoItems = itemsResult.data || [];
        subitemsByItemId = {};
        (subitemsResult.data || []).forEach(sub => {
            (subitemsByItemId[sub.todo_item_id] = subitemsByItemId[sub.todo_item_id] || []).push(sub);
        });

        renderTodoItemList();
    }

    function renderTodoItemList() {
        const listEl = document.getElementById("todoItemList");
        const emptyEl = document.getElementById("todoEmptyState");
        if (!listEl) return;

        if (todoItems.length === 0) {
            listEl.innerHTML = "";
            if (emptyEl) emptyEl.style.display = "block";
            return;
        }
        if (emptyEl) emptyEl.style.display = "none";

        listEl.innerHTML = todoItems.map(item => {
            const isOpen = openPanelItem && String(openPanelItem.id) === String(item.id);
            return `
                <div class="todo-item-row ${item.completed ? "is-completed" : ""} ${isOpen ? "is-open" : ""}" data-item-id="${item.id}">
                    <input type="checkbox" class="todo-item-checkbox" data-action="toggle-complete" ${item.completed ? "checked" : ""} aria-label="Mark complete">
                    <span class="todo-item-row-title" data-action="open">${escapeHtmlTodo(item.title)}</span>
                </div>
            `;
        }).join("");

        listEl.querySelectorAll('[data-action="open"]').forEach(el => {
            el.addEventListener("click", () => {
                const item = todoItems.find(i => String(i.id) === el.closest(".todo-item-row").dataset.itemId);
                if (item) openTodoPanel(item);
            });
        });

        listEl.querySelectorAll('[data-action="toggle-complete"]').forEach(checkbox => {
            checkbox.addEventListener("click", (e) => e.stopPropagation());
            checkbox.addEventListener("change", () => {
                toggleTodoItemCompleted(checkbox.closest(".todo-item-row").dataset.itemId, checkbox.checked);
            });
        });
    }

    async function toggleTodoItemCompleted(itemId, completed) {
        const item = todoItems.find(i => String(i.id) === String(itemId));
        if (!item) return;

        const { error } = await window.supabaseClient
            .from(TODO_ITEMS_TABLE)
            .update({ completed })
            .eq("id", itemId);

        if (error) {
            console.error("Failed to update item:", error);
            setTodoPageMessage("Couldn't update that item. Please try again.", "error");
            renderTodoItemList();
            return;
        }

        item.completed = completed;
        renderTodoItemList();
    }

    function openTodoPanel(item) {
        openPanelItem = item;
        renderTodoItemList();
        setTodoPanelMessage("");

        const titleEl = document.getElementById("todoPanelTitle");
        if (titleEl) titleEl.textContent = item.title;

        renderPanelChecklist();

        const assigneeSelect = document.getElementById("newSubitemAssigneeSelect");
        if (assigneeSelect) assigneeSelect.innerHTML = assigneeSelectOptionsHtml(null);
        const labelInput = document.getElementById("newSubitemLabelInput");
        if (labelInput) labelInput.value = "";
        const dueDateInput = document.getElementById("newSubitemDueDateInput");
        if (dueDateInput) dueDateInput.value = "";

        const panel = document.getElementById("todoPanel");
        if (!panel) return;
        panel.classList.remove("hidden");
        void panel.offsetWidth;
        panel.classList.add("is-open");
        document.body.classList.add("todo-panel-open");
    }

    function closeTodoPanel() {
        const panel = document.getElementById("todoPanel");
        if (!panel || !panel.classList.contains("is-open")) return;
        panel.classList.remove("is-open");
        document.body.classList.remove("todo-panel-open");
        openPanelItem = null;
        renderTodoItemList();
        setTimeout(() => {
            panel.classList.add("hidden");
        }, 250);
    }

    function renderPanelChecklist() {
        const container = document.getElementById("todoPanelChecklist");
        if (!container || !openPanelItem) return;

        const subs = subitemsByItemId[openPanelItem.id] || [];

        if (!subs.length) {
            container.innerHTML = `<p class="auth-inline-copy">No checklist items yet — add one below.</p>`;
            return;
        }

        container.innerHTML = subs.map(sub => {
            const due = formatSubitemDueLabel(sub.due_date);
            return `
            <div class="todo-subitem-row ${sub.completed ? "is-completed" : ""}" data-subitem-id="${sub.id}">
                <button type="button" class="todo-subitem-check ${sub.completed ? "is-checked" : ""}" data-action="toggle" aria-label="Mark complete"></button>
                <span class="todo-subitem-label">${escapeHtmlTodo(sub.label)}</span>
                <div class="todo-subitem-due-wrap ${due.cls}" data-action="due-wrap">
                    <button type="button" class="todo-subitem-due-pill" data-action="due-pill">${due.text}</button>
                    <input type="date" class="todo-subitem-due-input hidden" data-action="due-input" value="${sub.due_date || ""}" aria-label="Due date">
                </div>
                <select class="todo-subitem-assignee" data-action="assign">${assigneeSelectOptionsHtml(sub.assigned_to)}</select>
                <button type="button" class="todo-subitem-remove" data-action="delete" aria-label="Delete item">✕</button>
            </div>
        `;
        }).join("");

        container.querySelectorAll('[data-action="toggle"]').forEach(btn => {
            btn.addEventListener("click", () => toggleSubitem(btn.closest(".todo-subitem-row").dataset.subitemId));
        });
        container.querySelectorAll('[data-action="assign"]').forEach(select => {
            select.addEventListener("change", () => reassignSubitem(select.closest(".todo-subitem-row").dataset.subitemId, select.value));
        });
        container.querySelectorAll('[data-action="delete"]').forEach(btn => {
            btn.addEventListener("click", () => deleteSubitem(btn.closest(".todo-subitem-row").dataset.subitemId));
        });

        container.querySelectorAll('[data-action="due-pill"]').forEach(pill => {
            pill.addEventListener("click", () => {
                const wrap = pill.closest(".todo-subitem-due-wrap");
                const input = wrap.querySelector('[data-action="due-input"]');
                pill.classList.add("hidden");
                input.classList.remove("hidden");
                input.focus();
                if (typeof input.showPicker === "function") {
                    try { input.showPicker(); } catch (_) {  }
                }
            });
        });

        container.querySelectorAll('[data-action="due-input"]').forEach(input => {
            const subitemId = input.closest(".todo-subitem-row").dataset.subitemId;
            input.addEventListener("change", () => {
                input.dataset.savingDue = "1";
                setSubitemDueDate(subitemId, input.value || null);
            });
            input.addEventListener("blur", () => {
                if (input.dataset.savingDue === "1") return;
                if (document.body.contains(input)) renderPanelChecklist();
            });
        });
    }

    function findSubitem(subitemId) {
        for (const list of Object.values(subitemsByItemId)) {
            const match = list.find(s => String(s.id) === String(subitemId));
            if (match) return match;
        }
        return null;
    }

    async function toggleSubitem(subitemId) {
        const sub = findSubitem(subitemId);
        if (!sub) return;
        const nextCompleted = !sub.completed;

        const { error } = await window.supabaseClient
            .from(TODO_SUBITEMS_TABLE)
            .update({ completed: nextCompleted })
            .eq("id", subitemId);

        if (error) {
            console.error("Failed to update checklist item:", error);
            setTodoPanelMessage("Couldn't update that item. Please try again.", "error");
            return;
        }

        sub.completed = nextCompleted;
        renderPanelChecklist();
        renderTodoItemList();
    }

    async function reassignSubitem(subitemId, newAssigneeId) {
        const sub = findSubitem(subitemId);
        if (!sub) return;

        const newAssigneeName = newAssigneeId ? staffNameById(newAssigneeId) : null;

        const { error } = await window.supabaseClient
            .from(TODO_SUBITEMS_TABLE)
            .update({ assigned_to: newAssigneeId || null, assigned_to_name: newAssigneeName })
            .eq("id", subitemId);

        if (error) {
            console.error("Failed to reassign checklist item:", error);
            setTodoPanelMessage("Couldn't reassign that item. Please try again.", "error");
            return;
        }

        sub.assigned_to = newAssigneeId || null;
        sub.assigned_to_name = newAssigneeName;

        if (newAssigneeId) {
            notifyAssignee(newAssigneeId, sub.label);
        }
    }

    async function setSubitemDueDate(subitemId, dueDateValue) {
        const sub = findSubitem(subitemId);
        if (!sub) return;

        const { error } = await window.supabaseClient
            .from(TODO_SUBITEMS_TABLE)
            .update({ due_date: dueDateValue })
            .eq("id", subitemId);

        if (error) {
            console.error("Failed to update due date:", error);
            setTodoPanelMessage("Couldn't update that due date. Please try again.", "error");
            renderPanelChecklist();
            return;
        }

        sub.due_date = dueDateValue;
        renderPanelChecklist();
    }

    async function deleteSubitem(subitemId) {
        const { error } = await window.supabaseClient
            .from(TODO_SUBITEMS_TABLE)
            .delete()
            .eq("id", subitemId);

        if (error) {
            console.error("Failed to delete checklist item:", error);
            setTodoPanelMessage("Couldn't delete that item. Please try again.", "error");
            return;
        }

        if (openPanelItem) {
            subitemsByItemId[openPanelItem.id] = (subitemsByItemId[openPanelItem.id] || []).filter(s => String(s.id) !== String(subitemId));
        }
        renderPanelChecklist();
        renderTodoItemList();
    }

    async function addSubitem() {
        if (!openPanelItem || !currentProject) return;

        const labelInput = document.getElementById("newSubitemLabelInput");
        const assigneeSelect = document.getElementById("newSubitemAssigneeSelect");
        const dueDateInput = document.getElementById("newSubitemDueDateInput");
        const label = labelInput?.value.trim();

        if (!label) {
            setTodoPanelMessage("Give the checklist item some text first.", "error");
            labelInput?.focus();
            return;
        }

        const assigneeId = assigneeSelect?.value || null;
        const assigneeName = assigneeId ? staffNameById(assigneeId) : null;
        const dueDate = dueDateInput?.value || null;
        const position = (subitemsByItemId[openPanelItem.id] || []).length;

        const { data: inserted, error } = await window.supabaseClient
            .from(TODO_SUBITEMS_TABLE)
            .insert({
                todo_item_id: openPanelItem.id,
                project_id: currentProject.id,
                label,
                assigned_to: assigneeId,
                assigned_to_name: assigneeName,
                due_date: dueDate,
                position
            })
            .select()
            .single();

        if (error) {
            console.error("Failed to add checklist item:", error);
            setTodoPanelMessage("Couldn't add that item. Please try again.", "error");
            return;
        }

        (subitemsByItemId[openPanelItem.id] = subitemsByItemId[openPanelItem.id] || []).push(inserted);
        renderPanelChecklist();
        renderTodoItemList();
        setTodoPanelMessage("");

        if (labelInput) labelInput.value = "";
        if (assigneeSelect) assigneeSelect.value = "";
        if (dueDateInput) dueDateInput.value = "";
        labelInput?.focus();

        if (assigneeId) notifyAssignee(assigneeId, label);
    }

    async function notifyAssignee(assigneeId, itemLabel) {
        if (!currentProject) return;
        try {
            await window.supabaseClient.from("notifications").insert({
                user_id: assigneeId,
                title: "New project to-do",
                message: `You were assigned "${itemLabel}" on ${currentProject.name || "a project"}.`,
                type: "project_todo_assignment",
                link_url: `/pages/project-todo.html?id=${encodeURIComponent(currentProject.id)}`,
                link_label: "View it here"
            });
        } catch (error) {
            console.error("Failed to send assignment notification:", error);
        }
    }

    async function createTodoItemInline() {
        if (!currentProject) return;

        const input = document.getElementById("newTodoItemInlineInput");
        const messageEl = document.getElementById("todoAddItemMessage");
        const title = input?.value.trim();

        if (!title) return;

        if (messageEl) { messageEl.textContent = ""; messageEl.className = "auth-message"; }
        if (input) input.disabled = true;

        const { data: inserted, error } = await window.supabaseClient
            .from(TODO_ITEMS_TABLE)
            .insert({
                project_id: currentProject.id,
                title,
                position: todoItems.length,
                created_by_id: getTodoStaffId(),
                created_by_name: getTodoStaffName()
            })
            .select()
            .single();

        if (input) input.disabled = false;

        if (error) {
            console.error("Failed to create item:", error);
            if (messageEl) { messageEl.textContent = "Something went wrong creating that item. Please try again."; messageEl.className = "auth-message error"; }
            return;
        }

        todoItems.push(inserted);
        subitemsByItemId[inserted.id] = [];
        renderTodoItemList();

        if (input) { input.value = ""; input.focus(); }
    }

    let pendingDeleteItemId = null;
    let pendingDeleteItemName = "";

    function deleteTodoItemConfirmNameMatches() {
        const typed = document.getElementById("deleteTodoItemConfirmNameInput").value;
        return pendingDeleteItemName.length > 0 && typed.trim() === pendingDeleteItemName;
    }

    function deleteTodoItemConfirmReady() {
        return deleteTodoItemConfirmNameMatches()
            && document.getElementById("deleteTodoItemConfirmUnderstandCheckbox").checked;
    }

    function updateDeleteTodoItemConfirmBtnState() {
        document.getElementById("confirmDeleteTodoItemBtn").disabled = !deleteTodoItemConfirmReady();
    }

    function openDeleteTodoItemConfirm() {
        if (!openPanelItem) return;
        pendingDeleteItemId = openPanelItem.id;
        pendingDeleteItemName = openPanelItem.title || "";
        document.getElementById("deleteTodoItemConfirmName").textContent = pendingDeleteItemName || "this item";
        const input = document.getElementById("deleteTodoItemConfirmNameInput");
        input.value = "";
        document.getElementById("deleteTodoItemConfirmUnderstandCheckbox").checked = false;
        const messageEl = document.getElementById("deleteTodoItemConfirmMessage");
        if (messageEl) messageEl.textContent = "";
        document.getElementById("deleteTodoItemConfirmOverlay")?.classList.remove("hidden");
        updateDeleteTodoItemConfirmBtnState();
        input.focus();
    }

    function closeDeleteTodoItemConfirm() {
        document.getElementById("deleteTodoItemConfirmOverlay")?.classList.add("hidden");
        pendingDeleteItemId = null;
        pendingDeleteItemName = "";
    }

    async function confirmDeleteTodoItem() {
        if (!pendingDeleteItemId) return;
        if (!deleteTodoItemConfirmReady()) return;
        const itemId = pendingDeleteItemId;
        const confirmBtn = document.getElementById("confirmDeleteTodoItemBtn");
        const messageEl = document.getElementById("deleteTodoItemConfirmMessage");
        if (confirmBtn) confirmBtn.disabled = true;

        const { error } = await window.supabaseClient
            .from(TODO_ITEMS_TABLE)
            .delete()
            .eq("id", itemId);

        if (confirmBtn) confirmBtn.disabled = false;

        if (error) {
            console.error("Failed to delete item:", error);
            if (messageEl) messageEl.textContent = "Something went wrong deleting this item. Please try again.";
            return;
        }

        todoItems = todoItems.filter(i => String(i.id) !== String(itemId));
        delete subitemsByItemId[itemId];

        closeDeleteTodoItemConfirm();
        closeTodoPanel();
        renderTodoItemList();
        setTodoPageMessage("Item deleted.", "success");
    }

    const TODO_PANEL_WIDTH_KEY = "todoPanelWidth";
    const TODO_PANEL_DEFAULT_WIDTH = 460;
    const TODO_PANEL_MIN_WIDTH = 340;
    const TODO_PANEL_MAX_WIDTH = 900;

    function applyTodoPanelWidth(width) {
        const clamped = Math.min(TODO_PANEL_MAX_WIDTH, Math.max(TODO_PANEL_MIN_WIDTH, Math.round(width)));
        document.documentElement.style.setProperty("--todo-panel-width", `${clamped}px`);
        return clamped;
    }

    function initTodoPanelResize() {
        const handle = document.getElementById("todoPanelResizeHandle");
        if (!handle) return;

        const savedWidth = parseInt(localStorage.getItem(TODO_PANEL_WIDTH_KEY), 10);
        applyTodoPanelWidth(Number.isFinite(savedWidth) ? savedWidth : TODO_PANEL_DEFAULT_WIDTH);

        let dragging = false;

        function updateWidthFromPointer(clientX) {
            applyTodoPanelWidth(window.innerWidth - clientX);
        }

        function startDragging(e) {
            dragging = true;
            document.body.classList.add("todo-panel-resizing");
            e.preventDefault();
        }

        function stopDragging() {
            if (!dragging) return;
            dragging = false;
            document.body.classList.remove("todo-panel-resizing");
            const current = parseInt(getComputedStyle(document.documentElement).getPropertyValue("--todo-panel-width"), 10);
            if (Number.isFinite(current)) localStorage.setItem(TODO_PANEL_WIDTH_KEY, String(current));
        }

        handle.addEventListener("mousedown", startDragging);
        window.addEventListener("mousemove", (e) => { if (dragging) updateWidthFromPointer(e.clientX); });
        window.addEventListener("mouseup", stopDragging);

        handle.addEventListener("touchstart", startDragging, { passive: false });
        window.addEventListener("touchmove", (e) => {
            if (!dragging || !e.touches[0]) return;
            updateWidthFromPointer(e.touches[0].clientX);
        }, { passive: true });
        window.addEventListener("touchend", stopDragging);

        handle.addEventListener("dblclick", () => {
            applyTodoPanelWidth(TODO_PANEL_DEFAULT_WIDTH);
            localStorage.setItem(TODO_PANEL_WIDTH_KEY, String(TODO_PANEL_DEFAULT_WIDTH));
        });
    }

    window.addEventListener("project-shell:ready", async (event) => {
        const { project, error } = event.detail;
        currentProject = project;

        const addRowInput = document.getElementById("newTodoItemInlineInput");
        const heroNameEl = document.getElementById("todoHeroName");

        if (error || !project) {
            setTodoPageMessage("No project selected. Pick one from Project Overview.", "error");
            document.getElementById("todoLoadingState").style.display = "none";
            if (addRowInput) addRowInput.disabled = true;
            return;
        }

        if (heroNameEl) heroNameEl.textContent = `Project To-Do — ${project.name || "Untitled project"}`;
        if (addRowInput) addRowInput.disabled = false;

        await loadStaffDirectory();
        await loadTodoData(project.id);

        const openItemId = new URLSearchParams(window.location.search).get("openItem");
        if (openItemId) {
            const item = todoItems.find(i => String(i.id) === openItemId);
            if (item) openTodoPanel(item);
        }
    });

    document.addEventListener("DOMContentLoaded", () => {
        initTodoPanelResize();

        document.getElementById("newTodoItemInlineInput")?.addEventListener("keydown", (e) => {
            if (e.key === "Enter") { e.preventDefault(); createTodoItemInline(); }
        });

        document.getElementById("closeTodoPanelBtn")?.addEventListener("click", closeTodoPanel);
        document.addEventListener("keydown", (e) => {
            if (e.key === "Escape") closeTodoPanel();
        });

        document.getElementById("addSubitemBtn")?.addEventListener("click", addSubitem);
        document.getElementById("newSubitemLabelInput")?.addEventListener("keydown", (e) => {
            if (e.key === "Enter") { e.preventDefault(); addSubitem(); }
        });

        document.getElementById("deleteTodoItemFromPanelBtn")?.addEventListener("click", openDeleteTodoItemConfirm);
        document.getElementById("cancelDeleteTodoItemBtn")?.addEventListener("click", closeDeleteTodoItemConfirm);
        document.getElementById("confirmDeleteTodoItemBtn")?.addEventListener("click", confirmDeleteTodoItem);
        document.getElementById("deleteTodoItemConfirmOverlay")?.addEventListener("click", (e) => {
            if (e.target === e.currentTarget) closeDeleteTodoItemConfirm();
        });
        document.getElementById("deleteTodoItemConfirmNameInput")?.addEventListener("input", updateDeleteTodoItemConfirmBtnState);
        document.getElementById("deleteTodoItemConfirmUnderstandCheckbox")?.addEventListener("change", updateDeleteTodoItemConfirmBtnState);
    });
})();
