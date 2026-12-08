/* ============================================================================
   payroll-tools.js — "Set Timesheet Period" card + Accounting Employee
   Dashboard (roster, Add Employee, timesheet detail, approved queue) on
   payroll-tools.html.

   Pay period date helpers (ppParseDate, ppFormatLong, loadPayPeriods,
   getNextPayPeriod, getCurrentPayPeriod, allPayPeriods) now live in
   pay-periods-shared.js, loaded before this file — see that file for docs.

   Uses window.supabaseClient, exposed globally by supabase-auth.js.
   initPayrollToolsCard() is called from payroll-tools.html's updateNavAccess()
   once we know the signed-in staff member actually has Payroll Tools access.
============================================================================ */

let calendarViewDate = new Date(); // month currently shown in the View Calendar popup

function payrollCan(permissionKey) {
  return window.Permissions ? window.Permissions.hasPermission(permissionKey) : true;
}

// Also used by the Announcements block in payroll-tools.html's own inline
// script, which loads after this file so payrollCan() is already global.
async function applyPayrollPermissionsToUI() {
  if (window.Permissions) {
    try { await window.Permissions.initPermissions(); } catch { /* hasPermission() fails open regardless */ }
  }
  const newPayPeriodBtn = document.getElementById('newPayPeriodBtn');
  if (newPayPeriodBtn) newPayPeriodBtn.classList.toggle('hidden', !payrollCan('payroll.manage_pay_periods'));

  const addEmployeeBtn = document.getElementById('addEmployeeBtn');
  if (addEmployeeBtn) addEmployeeBtn.classList.toggle('hidden', !payrollCan('payroll.add_remove_employee'));

  const sendAnnouncementBtn = document.getElementById('sendAnnouncementBtn');
  if (sendAnnouncementBtn) sendAnnouncementBtn.classList.toggle('hidden', !payrollCan('payroll.post_announcement'));
}

const PP_MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const PP_DAY_NAMES_SHORT = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];

/* ------------------------- Next-payday summary ------------------------- */

function renderNextPayday() {
  const el = document.getElementById('nextPaydayValue');
  if (!el) return;
  const next = getNextPayPeriod();
  el.textContent = next ? ppFormatMmDdDay(ppParseDate(next.end_date)) : 'No pay period scheduled yet';
}

async function initPayrollToolsCard() {
  applyPayrollPermissionsToUI();
  await loadPayPeriods();
  renderNextPayday();
  await initAccountingDashboard();
}

/* -------------------------- Popup outside-click-to-close -------------------------- */
/* ppOpenOverlay/ppCloseOverlay themselves now live in pay-periods-shared.js. */

document.addEventListener('DOMContentLoaded', function () {
  ['payPeriodCalendarOverlay', 'newPayPeriodOverlay', 'addEmployeeOverlay', 'employeeDetailOverlay'].forEach(id => {
    const overlay = document.getElementById(id);
    if (!overlay) return;
    overlay.addEventListener('click', function (event) {
      if (event.target === overlay) ppCloseOverlay(id);
    });
  });
});

/* ------------------------------- View Calendar popup ------------------------------- */

function openPayPeriodCalendar() {
  const next = getNextPayPeriod();
  const anchor = next ? ppParseDate(next.end_date) : new Date();
  calendarViewDate = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
  renderCalendarMonth();
  renderPayPeriodList();
  ppOpenOverlay('payPeriodCalendarOverlay');
}

function shiftCalendarMonth(delta) {
  calendarViewDate = new Date(calendarViewDate.getFullYear(), calendarViewDate.getMonth() + delta, 1);
  renderCalendarMonth();
}

function renderCalendarMonth() {
  const label = document.getElementById('calendarMonthLabel');
  const grid = document.getElementById('calendarGrid');
  if (!label || !grid) return;

  const year = calendarViewDate.getFullYear();
  const month = calendarViewDate.getMonth();
  label.textContent = `${PP_MONTH_NAMES[month]} ${year}`;

  const startMarks = new Set(allPayPeriods.map(p => p.start_date));
  const endMarks = new Set(allPayPeriods.map(p => p.end_date));

  const firstOfMonth = new Date(year, month, 1);
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const leadingBlanks = firstOfMonth.getDay();

  let html = PP_DAY_NAMES_SHORT.map(d => `<div class="pp-day pp-day-heading">${d}</div>`).join('');
  for (let i = 0; i < leadingBlanks; i++) html += `<div class="pp-day pp-day-empty"></div>`;

  for (let day = 1; day <= daysInMonth; day++) {
    const iso = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    const isStart = startMarks.has(iso);
    const isEnd = endMarks.has(iso);
    let cls = 'pp-day';
    if (isStart) cls += ' pp-day-start';
    if (isEnd) cls += ' pp-day-end';
    const label = isStart && isEnd ? 'Start &amp; payday' : isStart ? 'Period start' : isEnd ? 'Payday' : '';
    html += `<div class="${cls}"${label ? ` title="${label.replace('&amp;', '&')}"` : ''}><span>${day}</span></div>`;
  }

  grid.innerHTML = html;
}

function renderPayPeriodList() {
  const list = document.getElementById('payPeriodList');
  const empty = document.getElementById('payPeriodListEmpty');
  if (!list) return;

  if (!allPayPeriods.length) {
    list.innerHTML = '';
    if (empty) empty.style.display = 'block';
    return;
  }
  if (empty) empty.style.display = 'none';

  const sorted = [...allPayPeriods].sort((a, b) => ppParseDate(b.start_date) - ppParseDate(a.start_date));

  list.innerHTML = sorted.map(p => `
    <div class="info-item">
      <div>
        <h3>${ppFormatLong(ppParseDate(p.start_date))} &ndash; ${ppFormatLong(ppParseDate(p.end_date))}</h3>
        <p>Payday: ${ppFormatMmDdDay(ppParseDate(p.end_date))}</p>
      </div>
      <button type="button" class="auth-button auth-button--red auth-button--sm ${payrollCan('payroll.manage_pay_periods') ? '' : 'hidden'}" onclick="deletePayPeriod('${p.id}')">Delete</button>
    </div>
  `).join('');
}

async function deletePayPeriod(id) {
  if (!payrollCan('payroll.manage_pay_periods')) return;
  if (!confirm('Delete this pay period? This cannot be undone.')) return;
  const { error } = await supabaseClient.from('pay_periods').delete().eq('id', id);
  if (error) { console.error('Failed to delete pay period:', error); alert('Could not delete that pay period.'); return; }
  await loadPayPeriods();
  renderNextPayday();
  renderCalendarMonth();
  renderPayPeriodList();
}

/* --------------------------- Make a New Pay Period popup --------------------------- */

function openNewPayPeriodModal() {
  // Defense in depth -- newPayPeriodBtn is already hidden without this
  // permission, so this silently no-ops rather than showing an error
  // against a modal that isn't open yet.
  if (!payrollCan('payroll.manage_pay_periods')) return;
  document.getElementById('newPayPeriodStart').value = '';
  document.getElementById('newPayPeriodEnd').value = '';
  const msg = document.getElementById('newPayPeriodMsg');
  if (msg) { msg.textContent = ''; msg.className = 'auth-message'; }
  ppOpenOverlay('newPayPeriodOverlay');
}

async function submitNewPayPeriod(event) {
  event.preventDefault();
  const startVal = document.getElementById('newPayPeriodStart').value;
  const endVal = document.getElementById('newPayPeriodEnd').value;
  const msg = document.getElementById('newPayPeriodMsg');

  if (!payrollCan('payroll.manage_pay_periods')) {
    msg.textContent = "You don't have permission to do this.";
    msg.className = 'auth-message error';
    return;
  }

  if (!startVal || !endVal) {
    msg.textContent = 'Both a start and end date are required.';
    msg.className = 'auth-message error';
    return;
  }
  if (endVal < startVal) {
    msg.textContent = 'End date must be on or after the start date.';
    msg.className = 'auth-message error';
    return;
  }

  const { error } = await supabaseClient.from('pay_periods').insert({
    start_date: startVal,
    end_date: endVal,
    created_by: window.currentSupabaseProfile?.id || null
  });

  if (error) {
    console.error('Failed to save pay period:', error);
    msg.textContent = 'Something went wrong saving that pay period.';
    msg.className = 'auth-message error';
    return;
  }

  await loadPayPeriods();
  renderNextPayday();
  ppCloseOverlay('newPayPeriodOverlay');
}

/* ============================================================================
   ACCOUNTING EMPLOYEE DASHBOARD
   Roster (payroll_employees), Add Employee, per-employee timesheet detail
   review, and the Approved Queue. All joins are done client-side against a
   flat staff_users fetch (staffDirectoryById) rather than PostgREST embeds,
   matching how the rest of this app avoids relying on FK-name-dependent
   embed syntax.
============================================================================ */

let staffDirectory = [];              // every staff_users row
let staffDirectoryById = new Map();   // id -> staff_users row
let payrollEmployees = [];            // every payroll_employees row
let currentPeriodTimesheets = [];     // timesheets for the open pay period (sparse — not every employee has one yet)
let approvedQueueTimesheets = [];     // timesheets with status Sent to Accounting / Processed, any period
let approvedQueueHoursByTimesheet = new Map(); // timesheet_id -> total hours
let activeEmployeeDetailId = null;    // payroll_employees.id currently open in the detail modal

const STATUS_PILL_CLASS = {
  'Not Started': 'ts-not-started',
  'In Progress': 'ts-in-progress',
  'Submitted': 'ts-submitted',
  'Needs Corrections': 'ts-needs-corrections',
  'Sent to Accounting': 'ts-sent-to-accounting',
  'Processed': 'ts-processed',
  'Complete': 'ts-complete'
};

function statusPillHtml(status) {
  const cls = STATUS_PILL_CLASS[status] || 'ts-not-started';
  return `<span class="status ${cls}">${escapeHtml(status || 'Not Started')}</span>`;
}

async function loadStaffDirectory() {
  // Reads go through staff_users_directory (a view that omits password_hash)
  // now that the base table's RLS no longer grants anon a direct SELECT —
  // see supabase-staff-users-rls-setup.sql.
  const { data, error } = await supabaseClient
    .from('staff_users_directory')
    .select('id, full_name, username, manager_id, role, workgroup');
  if (error) { console.error('Failed to load staff directory:', error); staffDirectory = []; staffDirectoryById = new Map(); return; }
  staffDirectory = data || [];
  staffDirectoryById = new Map(staffDirectory.map(s => [s.id, s]));
}

function staffName(staffId) {
  const s = staffDirectoryById.get(staffId);
  return s ? (s.full_name || s.username || 'Unnamed') : '—';
}

async function initAccountingDashboard() {
  await loadStaffDirectory();
  await loadPayrollEmployees();
  await loadCurrentPeriodTimesheets();
  renderEmployeeCards();
  await loadApprovedQueue();
  renderApprovedQueue();
}

/* ------------------------------- Roster loading ------------------------------- */

async function loadPayrollEmployees() {
  const { data, error } = await supabaseClient.from('payroll_employees').select('*');
  if (error) { console.error('Failed to load payroll employees:', error); payrollEmployees = []; return; }
  payrollEmployees = (data || []).sort((a, b) => staffName(a.staff_id).localeCompare(staffName(b.staff_id)));
}

async function loadCurrentPeriodTimesheets() {
  const period = getCurrentPayPeriod();
  if (!period) { currentPeriodTimesheets = []; return; }
  const { data, error } = await supabaseClient
    .from('timesheets')
    .select('*')
    .eq('pay_period_id', period.id);
  if (error) { console.error('Failed to load current period timesheets:', error); currentPeriodTimesheets = []; return; }
  currentPeriodTimesheets = data || [];
}

function timesheetForEmployee(payrollEmployeeId) {
  return currentPeriodTimesheets.find(t => t.payroll_employee_id === payrollEmployeeId) || null;
}

/* ------------------------------- Employee cards ------------------------------- */

function renderEmployeeCards() {
  const grid = document.getElementById('employeeCardGrid');
  const empty = document.getElementById('employeeCardEmpty');
  if (!grid) return;

  if (!payrollEmployees.length) {
    grid.innerHTML = '';
    if (empty) empty.style.display = 'block';
    return;
  }
  if (empty) empty.style.display = 'none';

  grid.innerHTML = payrollEmployees.map(emp => {
    const staff = staffDirectoryById.get(emp.staff_id);
    const managerName = staff && staff.manager_id ? staffName(staff.manager_id) : '—';
    const ts = timesheetForEmployee(emp.id);
    const status = ts ? ts.status : 'Not Started';
    const rate = emp.hourly_rate != null ? `$${Number(emp.hourly_rate).toFixed(2)}/hr` : 'Rate not set';
    return `
      <div class="employee-card ${emp.active ? '' : 'is-inactive'}" onclick="openEmployeeDetailModal('${emp.id}')">
        <h3>${escapeHtml(staffName(emp.staff_id))}${emp.active ? '' : ' (Inactive)'}</h3>
        <p>${escapeHtml(emp.department || 'No department set')}</p>
        <p>Manager: ${escapeHtml(managerName)}</p>
        <p>${rate}</p>
        ${statusPillHtml(status)}
      </div>
    `;
  }).join('');
}

/* ------------------------------- Add Employee popup ------------------------------- */

async function openAddEmployeeModal() {
  // Defense in depth -- addEmployeeBtn is already hidden without this
  // permission, so this silently no-ops.
  if (!payrollCan('payroll.add_remove_employee')) return;
  await loadStaffDirectory();
  const existingStaffIds = new Set(payrollEmployees.map(e => e.staff_id));
  const available = staffDirectory.filter(s => !existingStaffIds.has(s.id));

  const select = document.getElementById('addEmployeeStaffSelect');
  if (select) {
    select.innerHTML = available.length
      ? available.map(s => `<option value="${s.id}">${escapeHtml(s.full_name || s.username || 'Unnamed')}</option>`).join('')
      : '<option value="">No staff accounts left to add</option>';
  }

  document.getElementById('addEmployeeDepartment').value = '';
  document.getElementById('addEmployeeRate').value = '';
  document.getElementById('addEmployeeType').value = 'Full-time';
  document.getElementById('addEmployeeOvertimeExempt').checked = false;
  const msg = document.getElementById('addEmployeeMsg');
  if (msg) { msg.textContent = ''; msg.className = 'auth-message'; }

  ppOpenOverlay('addEmployeeOverlay');
}

async function submitAddEmployee(event) {
  event.preventDefault();
  const staffId = document.getElementById('addEmployeeStaffSelect').value;
  const msg = document.getElementById('addEmployeeMsg');

  if (!payrollCan('payroll.add_remove_employee')) {
    msg.textContent = "You don't have permission to do this.";
    msg.className = 'auth-message error';
    return;
  }

  if (!staffId) { msg.textContent = 'Pick a staff member first.'; msg.className = 'auth-message error'; return; }

  const department = document.getElementById('addEmployeeDepartment').value.trim();
  const rateVal = document.getElementById('addEmployeeRate').value;
  const employmentType = document.getElementById('addEmployeeType').value;
  const overtimeExempt = document.getElementById('addEmployeeOvertimeExempt').checked;

  const { error } = await supabaseClient.from('payroll_employees').insert({
    staff_id: staffId,
    department: department || null,
    hourly_rate: rateVal ? Number(rateVal) : null,
    employment_type: employmentType,
    overtime_exempt: overtimeExempt,
    active: true,
    created_by: window.currentSupabaseProfile?.id || null
  });

  if (error) {
    console.error('Failed to add employee to payroll:', error);
    msg.textContent = 'Something went wrong adding that employee.';
    msg.className = 'auth-message error';
    return;
  }

  ppCloseOverlay('addEmployeeOverlay');
  await loadPayrollEmployees();
  renderEmployeeCards();
}

/* ------------------------------- Employee detail popup ------------------------------- */

async function openEmployeeDetailModal(payrollEmployeeId) {
  activeEmployeeDetailId = payrollEmployeeId;
  const emp = payrollEmployees.find(e => e.id === payrollEmployeeId);
  if (!emp) return;

  document.getElementById('employeeDetailName').textContent = staffName(emp.staff_id);
  const staff = staffDirectoryById.get(emp.staff_id);
  const managerName = staff && staff.manager_id ? staffName(staff.manager_id) : 'No manager assigned';
  document.getElementById('employeeDetailSubtitle').textContent = `Manager: ${managerName} · Added ${emp.date_added}`;

  document.getElementById('editEmployeeDepartment').value = emp.department || '';
  document.getElementById('editEmployeeRate').value = emp.hourly_rate != null ? emp.hourly_rate : '';
  document.getElementById('editEmployeeType').value = emp.employment_type || 'Full-time';
  const ptoEl = document.getElementById('editEmployeePto');
  if (ptoEl) ptoEl.value = emp.pto_balance_hours != null ? Number(emp.pto_balance_hours) : 0;
  document.getElementById('editEmployeeOvertimeExempt').checked = !!emp.overtime_exempt;
  document.getElementById('employeeDetailToggleActiveBtn').textContent = emp.active ? 'Deactivate' : 'Reactivate';
  const detailMsg = document.getElementById('employeeDetailMsg');
  if (detailMsg) { detailMsg.textContent = ''; detailMsg.className = 'auth-message'; }

  const canEditDetails = payrollCan('payroll.edit_employee_details');
  const saveBtn = document.getElementById('employeeDetailSaveBtn');
  if (saveBtn) saveBtn.classList.toggle('hidden', !canEditDetails);
  const toggleActiveBtn = document.getElementById('employeeDetailToggleActiveBtn');
  if (toggleActiveBtn) toggleActiveBtn.classList.toggle('hidden', !canEditDetails);

  const removeBtn = document.getElementById('employeeDetailRemoveBtn');
  if (removeBtn) removeBtn.classList.toggle('hidden', !payrollCan('payroll.add_remove_employee'));

  await renderEmployeeDetailTimesheet(emp);
  ppOpenOverlay('employeeDetailOverlay');
}

async function saveEmployeeDetails(event) {
  event.preventDefault();
  if (!activeEmployeeDetailId) return;
  const msg = document.getElementById('employeeDetailMsg');

  if (!payrollCan('payroll.edit_employee_details')) {
    if (msg) { msg.textContent = "You don't have permission to do this."; msg.className = 'auth-message error'; }
    return;
  }

  const rateVal = document.getElementById('editEmployeeRate').value;
  const { error } = await supabaseClient.from('payroll_employees').update({
    department: document.getElementById('editEmployeeDepartment').value.trim() || null,
    hourly_rate: rateVal ? Number(rateVal) : null,
    employment_type: document.getElementById('editEmployeeType').value,
    overtime_exempt: document.getElementById('editEmployeeOvertimeExempt').checked,
    // Accounting types the PTO balance; approved PTO requests take hours off it.
    pto_balance_hours: Number(document.getElementById('editEmployeePto')?.value) || 0
  }).eq('id', activeEmployeeDetailId);

  if (error) {
    console.error('Failed to save employee details:', error);
    if (msg) { msg.textContent = 'Something went wrong saving that.'; msg.className = 'auth-message error'; }
    return;
  }

  if (msg) { msg.textContent = 'Saved.'; msg.className = 'auth-message success'; }
  window.showToast?.(); // shared bottom-right popup (js/toast.js)
  await loadPayrollEmployees();
  renderEmployeeCards();
}

async function toggleEmployeeActive() {
  if (!activeEmployeeDetailId) return;
  if (!payrollCan('payroll.edit_employee_details')) return;
  const emp = payrollEmployees.find(e => e.id === activeEmployeeDetailId);
  if (!emp) return;
  const { error } = await supabaseClient.from('payroll_employees')
    .update({ active: !emp.active }).eq('id', activeEmployeeDetailId);
  if (error) { console.error('Failed to toggle active status:', error); return; }
  await loadPayrollEmployees();
  renderEmployeeCards();
  const refreshed = payrollEmployees.find(e => e.id === activeEmployeeDetailId);
  if (refreshed) {
    document.getElementById('employeeDetailToggleActiveBtn').textContent = refreshed.active ? 'Deactivate' : 'Reactivate';
  }
}

async function removeEmployeeFromPayroll() {
  if (!activeEmployeeDetailId) return;
  if (!payrollCan('payroll.add_remove_employee')) return;
  if (!confirm('Remove this employee from payroll? This also deletes their timesheets, entries, and history. This cannot be undone.')) return;
  const { error } = await supabaseClient.from('payroll_employees').delete().eq('id', activeEmployeeDetailId);
  if (error) { console.error('Failed to remove employee from payroll:', error); alert('Could not remove that employee.'); return; }
  ppCloseOverlay('employeeDetailOverlay');
  await loadPayrollEmployees();
  await loadCurrentPeriodTimesheets();
  renderEmployeeCards();
  await loadApprovedQueue();
  renderApprovedQueue();
}

async function renderEmployeeDetailTimesheet(emp) {
  const period = getCurrentPayPeriod();
  const periodLabelEl = document.getElementById('employeeDetailPeriodLabel');
  const entriesBody = document.getElementById('employeeDetailEntriesBody');
  const entriesEmpty = document.getElementById('employeeDetailEntriesEmpty');
  const totalEl = document.getElementById('employeeDetailTotal');
  const actionsEl = document.getElementById('employeeDetailActions');
  const eventsList = document.getElementById('employeeDetailEvents');
  const eventsEmpty = document.getElementById('employeeDetailEventsEmpty');

  if (!period) {
    if (periodLabelEl) periodLabelEl.textContent = 'No pay period has been created yet.';
    if (entriesBody) entriesBody.innerHTML = '';
    if (entriesEmpty) entriesEmpty.style.display = 'block';
    if (totalEl) totalEl.textContent = '';
    if (actionsEl) actionsEl.innerHTML = '';
    if (eventsList) eventsList.innerHTML = '';
    if (eventsEmpty) eventsEmpty.style.display = 'block';
    return;
  }

  if (periodLabelEl) {
    periodLabelEl.textContent = `${ppFormatLong(ppParseDate(period.start_date))} – ${ppFormatLong(ppParseDate(period.end_date))}`;
  }

  const ts = timesheetForEmployee(emp.id);

  if (!ts) {
    if (entriesBody) entriesBody.innerHTML = '';
    if (entriesEmpty) entriesEmpty.style.display = 'block';
    if (totalEl) totalEl.textContent = 'Status: Not Started';
    if (actionsEl) actionsEl.innerHTML = '';
    if (eventsList) eventsList.innerHTML = '';
    if (eventsEmpty) eventsEmpty.style.display = 'block';
    return;
  }

  const [{ data: entries, error: entriesError }, { data: events, error: eventsError }] = await Promise.all([
    supabaseClient.from('timesheet_entries').select('*').eq('timesheet_id', ts.id).order('work_date', { ascending: true }),
    supabaseClient.from('timesheet_events').select('*').eq('timesheet_id', ts.id).order('created_at', { ascending: false })
  ]);
  if (entriesError) console.error('Failed to load timesheet entries:', entriesError);
  if (eventsError) console.error('Failed to load timesheet events:', eventsError);

  const rows = entries || [];
  if (!rows.length) {
    if (entriesBody) entriesBody.innerHTML = '';
    if (entriesEmpty) entriesEmpty.style.display = 'block';
  } else {
    if (entriesEmpty) entriesEmpty.style.display = 'none';
    if (entriesBody) {
      entriesBody.innerHTML = rows.map(r => `
        <tr>
          <td>${r.work_date}</td>
          <td>${r.clock_in || '—'}</td>
          <td>${r.clock_out || '—'}</td>
          <td>${Number(r.regular_hours || 0).toFixed(2)}</td>
          <td>${Number(r.overtime_hours || 0).toFixed(2)}</td>
          <td>${Number(r.pto_hours || 0).toFixed(2)}</td>
          <td>${escapeHtml(r.notes || '')}</td>
        </tr>
      `).join('');
    }
  }

  const totalHours = rows.reduce((sum, r) => sum + Number(r.regular_hours || 0) + Number(r.overtime_hours || 0) + Number(r.pto_hours || 0), 0); // PTO counts toward the total (Time Clock, 2026-12-07)
  if (totalEl) totalEl.textContent = `Status: ${ts.status} · Total hours: ${totalHours.toFixed(2)}`;

  if (actionsEl) {
    const buttons = [];
    const canMarkProcessedComplete = payrollCan('payroll.mark_processed_complete');
    const canUnapprove = payrollCan('payroll.unapprove_timesheet');
    if (canMarkProcessedComplete) {
      if (ts.status === 'Sent to Accounting') {
        buttons.push(`<button type="button" class="auth-button auth-button--secondary auth-button--sm" onclick="markTimesheetProcessed('${ts.id}')">Mark Processed</button>`);
      } else if (ts.status === 'Processed') {
        buttons.push(`<button type="button" class="auth-button auth-button--secondary auth-button--sm" onclick="markTimesheetComplete('${ts.id}')">Mark Complete</button>`);
      }
    }
    // Unapprove is available any time after manager approval — including
    // after Accounting has processed or fully completed it — since Coleby
    // confirmed Accounting should be able to send a timesheet back even
    // that late in the workflow.
    if (canUnapprove && ['Sent to Accounting', 'Processed', 'Complete'].includes(ts.status)) {
      buttons.push(`<button type="button" class="auth-button auth-button--red auth-button--sm" onclick="unapproveTimesheet('${ts.id}')">Unapprove</button>`);
    }
    actionsEl.innerHTML = buttons.length
      ? buttons.join('')
      : `<p class="card-subtitle">This timesheet is still with the employee or their manager — no Accounting action yet.</p>`;
  }

  const eventRows = events || [];
  if (!eventRows.length) {
    if (eventsList) eventsList.innerHTML = '';
    if (eventsEmpty) eventsEmpty.style.display = 'block';
  } else {
    if (eventsEmpty) eventsEmpty.style.display = 'none';
    if (eventsList) {
      eventsList.innerHTML = eventRows.map(ev => `
        <div class="info-item">
          <div>
            <h3>${escapeHtml(eventTypeLabel(ev.event_type))} — ${escapeHtml(staffName(ev.actor_id))}</h3>
            ${ev.comment ? `<p>${escapeHtml(ev.comment)}</p>` : ''}
            <p>${new Date(ev.created_at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</p>
          </div>
        </div>
      `).join('');
    }
  }
}

function eventTypeLabel(type) {
  const labels = {
    submitted: 'Submitted',
    approved: 'Approved by manager',
    rejected: 'Sent back for corrections',
    comment: 'Comment',
    sent_to_accounting: 'Sent to Accounting',
    processed: 'Marked processed',
    completed: 'Marked complete'
  };
  return labels[type] || type;
}

async function markTimesheetProcessed(timesheetId) {
  if (!payrollCan('payroll.mark_processed_complete')) return;
  const actorId = window.currentSupabaseProfile?.id || null;
  const { error } = await supabaseClient.from('timesheets').update({
    status: 'Processed', processed_by: actorId, processed_at: new Date().toISOString()
  }).eq('id', timesheetId);
  if (error) { console.error('Failed to mark timesheet processed:', error); alert('Could not update that timesheet.'); return; }

  await supabaseClient.from('timesheet_events').insert({ timesheet_id: timesheetId, event_type: 'processed', actor_id: actorId });

  await refreshAccountingDashboardAfterAction();
}

async function markTimesheetComplete(timesheetId) {
  if (!payrollCan('payroll.mark_processed_complete')) return;
  const actorId = window.currentSupabaseProfile?.id || null;
  const { error } = await supabaseClient.from('timesheets').update({
    status: 'Complete', completed_at: new Date().toISOString()
  }).eq('id', timesheetId);
  if (error) { console.error('Failed to mark timesheet complete:', error); alert('Could not update that timesheet.'); return; }

  await supabaseClient.from('timesheet_events').insert({ timesheet_id: timesheetId, event_type: 'completed', actor_id: actorId });

  // The timesheet's own status update above already succeeded regardless of
  // what happens here, so a PDF failure shouldn't look like the whole action
  // failed — just surface it separately so it's not silently lost.
  try {
    const filePath = await generateFinalPdf(timesheetId);
    if (!filePath) {
      console.warn('generateFinalPdf() did not return a file path — check the console for the underlying error.');
      alert('Timesheet marked complete, but the PDF could not be generated. Check the browser console for details.');
    }
  } catch (pdfError) {
    console.error('generateFinalPdf() threw:', pdfError);
    alert('Timesheet marked complete, but generating the PDF failed. Check the browser console for details.');
  }

  await refreshAccountingDashboardAfterAction();
}

// Accounting can send a timesheet back to the employee for corrections even
// after manager approval — including after it's been Processed or fully
// Complete. Requires a comment (same rule as a manager's rejection) so the
// employee knows what to fix. If a final PDF already exists (timesheet was
// Complete), it gets invalidated first since it reflected numbers that are
// about to change.
async function unapproveTimesheet(timesheetId) {
  if (!payrollCan('payroll.unapprove_timesheet')) return;
  const commentEl = document.getElementById('employeeDetailComment');
  const comment = commentEl ? commentEl.value.trim() : '';
  if (!comment) { alert('A comment is required so the employee knows what to fix.'); return; }
  if (!confirm('Send this timesheet back to the employee for corrections? This clears its approval/processing/completion status, and removes its PDF if one was already generated.')) return;

  const actorId = window.currentSupabaseProfile?.id || null;

  await invalidateFinalPdf(timesheetId); // no-op if no final PDF exists yet — see payroll-pdf-stub.js

  const { error } = await supabaseClient.from('timesheets').update({
    status: 'Needs Corrections',
    approved_by: null,
    approved_at: null,
    processed_by: null,
    processed_at: null,
    completed_at: null
  }).eq('id', timesheetId);
  if (error) { console.error('Failed to unapprove timesheet:', error); alert('Could not unapprove that timesheet.'); return; }

  await supabaseClient.from('timesheet_events').insert({
    timesheet_id: timesheetId, event_type: 'rejected', actor_id: actorId, comment: `Unapproved by Accounting: ${comment}`
  });

  if (commentEl) commentEl.value = '';
  await refreshAccountingDashboardAfterAction();
}

async function refreshAccountingDashboardAfterAction() {
  await loadCurrentPeriodTimesheets();
  renderEmployeeCards();
  await loadApprovedQueue();
  renderApprovedQueue();
  if (activeEmployeeDetailId) {
    const emp = payrollEmployees.find(e => e.id === activeEmployeeDetailId);
    if (emp) await renderEmployeeDetailTimesheet(emp);
  }
}

/* ------------------------------- Approved queue ------------------------------- */

function switchDashboardTab(tab) {
  const tabs = { employees: ['dashTabEmployees', 'dashPanelEmployees'], queue: ['dashTabQueue', 'dashPanelQueue'], yearend: ['dashTabYearEnd', 'dashPanelYearEnd'] };
  Object.entries(tabs).forEach(([key, [tabId, panelId]]) => {
    const on = key === tab;
    document.getElementById(tabId)?.classList.toggle('active', on);
    const panel = document.getElementById(panelId);
    if (panel) panel.style.display = on ? 'block' : 'none';
  });
  if (tab === 'yearend') loadYearEndForms();
}

async function loadApprovedQueue() {
  const { data, error } = await supabaseClient
    .from('timesheets')
    .select('*')
    .in('status', ['Sent to Accounting', 'Processed'])
    .order('approved_at', { ascending: false });
  if (error) { console.error('Failed to load approved queue:', error); approvedQueueTimesheets = []; approvedQueueHoursByTimesheet = new Map(); return; }
  approvedQueueTimesheets = data || [];

  approvedQueueHoursByTimesheet = new Map();
  if (approvedQueueTimesheets.length) {
    const ids = approvedQueueTimesheets.map(t => t.id);
    const { data: entries, error: entriesError } = await supabaseClient
      .from('timesheet_entries')
      .select('*') // includes pto_hours once the Time Clock SQL has run
      .in('timesheet_id', ids);
    if (entriesError) {
      console.error('Failed to load queue entry totals:', entriesError);
    } else {
      (entries || []).forEach(e => {
        const prior = approvedQueueHoursByTimesheet.get(e.timesheet_id) || 0;
        approvedQueueHoursByTimesheet.set(
          e.timesheet_id,
          prior + Number(e.regular_hours || 0) + Number(e.overtime_hours || 0) + Number(e.pto_hours || 0)
        );
      });
    }
  }
}

function renderApprovedQueue() {
  const body = document.getElementById('approvedQueueBody');
  const empty = document.getElementById('approvedQueueEmpty');
  if (!body) return;

  if (!approvedQueueTimesheets.length) {
    body.innerHTML = '';
    if (empty) empty.style.display = 'block';
    return;
  }
  if (empty) empty.style.display = 'none';

  const periodById = new Map(allPayPeriods.map(p => [p.id, p]));

  body.innerHTML = approvedQueueTimesheets.map(ts => {
    const emp = payrollEmployees.find(e => e.id === ts.payroll_employee_id);
    const employeeName = emp ? staffName(emp.staff_id) : 'Removed employee';
    const period = periodById.get(ts.pay_period_id);
    const periodLabel = period ? `${ppFormatLong(ppParseDate(period.start_date))} – ${ppFormatLong(ppParseDate(period.end_date))}` : '—';
    const totalHours = (approvedQueueHoursByTimesheet.get(ts.id) || 0).toFixed(2);
    const approvalDate = ts.approved_at ? new Date(ts.approved_at).toLocaleDateString() : '—';
    const actionBtn = payrollCan('payroll.mark_processed_complete')
      ? (ts.status === 'Sent to Accounting'
          ? `<button type="button" class="auth-button auth-button--secondary auth-button--sm" onclick="markTimesheetProcessed('${ts.id}')">Mark Processed</button>`
          : `<button type="button" class="auth-button auth-button--secondary auth-button--sm" onclick="markTimesheetComplete('${ts.id}')">Mark Complete</button>`)
      : '';

    return `
      <tr>
        <td>${escapeHtml(employeeName)}</td>
        <td>${periodLabel}</td>
        <td>${totalHours}</td>
        <td>${approvalDate}</td>
        <td>${statusPillHtml(ts.status)}</td>
        <td>${actionBtn}</td>
      </tr>
    `;
  }).join('');
}


/* ===========================
   YEAR-END FORMS (2026-12-07)
   One W-2 (employees) or 1099-NEC (contractors) per person per tax year,
   stored as a staff_documents row in their folder with from_accounting =
   true. Their Time Clock shows a banner until viewed_at is set.
=========================== */
let yearEndDocs = [];

function yearEndFormFor(emp) {
  return emp.employment_type === 'Contractor' ? { category: '1099', label: '1099-NEC' } : { category: 'w2', label: 'W-2' };
}

async function loadYearEndForms() {
  const sel = document.getElementById('yearEndYear');
  if (sel && !sel.options.length) {
    // In January the forms are for last year.
    const y = new Date().getFullYear() - (new Date().getMonth() < 6 ? 1 : 0);
    sel.innerHTML = [y + 1, y, y - 1, y - 2].map(v => `<option value="${v}" ${v === y ? 'selected' : ''}>${v}</option>`).join('');
    sel.addEventListener('change', loadYearEndForms);
  }
  const year = Number(sel?.value);
  const { data, error } = await supabaseClient.from('staff_documents').select('*')
    .eq('from_accounting', true).eq('tax_year', year);
  if (error) console.error('Failed to load year-end forms (run sql/supabase-time-off-setup.sql?):', error);
  yearEndDocs = data || [];
  renderYearEndForms();
}

function renderYearEndForms() {
  const body = document.getElementById('yearEndBody');
  const summary = document.getElementById('yearEndSummary');
  if (!body) return;
  const year = Number(document.getElementById('yearEndYear')?.value);
  const emps = payrollEmployees.slice().sort((a, b) => staffName(a.staff_id).localeCompare(staffName(b.staff_id)));
  let sent = 0, opened = 0;
  body.innerHTML = emps.map(emp => {
    const form = yearEndFormFor(emp);
    const doc = yearEndDocs.filter(d => d.user_id === emp.staff_id).sort((a, b) => (b.uploaded_at || '').localeCompare(a.uploaded_at || ''))[0];
    if (doc) sent++;
    if (doc?.viewed_at) opened++;
    const when = (iso) => new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    const status = !doc ? '<span class="status ts-not-started">Not sent</span>'
      : doc.viewed_at ? `<span class="status ts-complete">Opened ${when(doc.viewed_at)}</span>`
      : `<span class="status ts-in-progress">Sent ${when(doc.uploaded_at)} · not opened</span>`;
    return `<tr>
      <td>${escapeHtml(staffName(emp.staff_id))}${emp.active ? '' : ' (Inactive)'}</td>
      <td>${form.label}</td>
      <td>${status}</td>
      <td style="text-align:right;white-space:nowrap;">
        <label class="auth-button auth-button--secondary auth-button--sm ye-upload">${doc ? 'Replace PDF' : `Upload &amp; send ${form.label}`}
          <input type="file" accept="application/pdf" hidden onchange="sendYearEndForm('${emp.id}', this)">
        </label>
      </td>
    </tr>`;
  }).join('') || '<tr><td colspan="4">No one on payroll yet.</td></tr>';
  if (summary) summary.textContent = `${year}: ${sent} of ${emps.length} sent · ${opened} opened`;
}

async function sendYearEndForm(payrollEmployeeId, input) {
  const file = input.files[0];
  input.value = '';
  if (!file) return;
  if (file.type !== 'application/pdf') { window.showToast?.('Year-end forms must be a PDF.'); return; }
  if (file.size > 10 * 1024 * 1024) { window.showToast?.('File is too large (10MB max).'); return; }
  const emp = payrollEmployees.find(e => e.id === payrollEmployeeId);
  if (!emp) return;
  const year = Number(document.getElementById('yearEndYear').value);
  const form = yearEndFormFor(emp);
  const me = (window.currentSupabaseProfile || JSON.parse(localStorage.getItem('staffProfile') || 'null'))?.id || null;
  const name = `${year} ${form.label} - ${staffName(emp.staff_id)}.pdf`;
  const path = `${emp.staff_id}/${crypto.randomUUID()}-${year}-${form.category}.pdf`;

  const { error: upErr } = await supabaseClient.storage.from('staff-documents').upload(path, file, { contentType: 'application/pdf' });
  if (upErr) { console.error(upErr); window.showToast?.('Upload failed. Please try again.'); return; }

  // Replacing: take down the old copy for that year.
  const old = yearEndDocs.filter(d => d.user_id === emp.staff_id);
  const { error } = await supabaseClient.from('staff_documents').insert({
    user_id: emp.staff_id, file_name: name, file_path: path, category: form.category,
    tax_year: year, from_accounting: true, sent_by: me
  });
  if (error) { console.error(error); await supabaseClient.storage.from('staff-documents').remove([path]); window.showToast?.('Upload failed. Please try again.'); return; }
  if (old.length) {
    await supabaseClient.from('staff_documents').delete().in('id', old.map(d => d.id));
    await supabaseClient.storage.from('staff-documents').remove(old.map(d => d.file_path));
  }
  await supabaseClient.from('notifications').insert({
    user_id: emp.staff_id,
    title: `Your ${year} ${form.label} is ready`,
    message: 'Accounting sent your year-end tax form. Open it from Time Clock › My info.',
    type: 'timesheet'
  });
  window.showToast?.(`${form.label} sent to ${staffName(emp.staff_id)}.`);
  loadYearEndForms();
}
