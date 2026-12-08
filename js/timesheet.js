// ============================================================
// COMBINED DASHBOARD SCRIPT
// Merged from two source files:
//   - Timesheet / payroll schedule / announcements logic
//   - Header profile / nav access / sign-out / notifications logic
// Plus: My Documents (Supabase-backed upload/list/delete)
// ============================================================

// ---- UI only — no backend calls beyond what's already wired below. ----

/* ===========================
   ANNOUNCEMENTS FROM ACCOUNTING (Supabase)
   Uses window.supabaseClient, exposed globally by supabase-auth.js.
   Reads the same `announcements` table that payroll-tools.html writes to.
=========================== */

// Temporary announcements (see payroll-tools.html) carry an expires_at 24h
// out; long-term ones have expires_at = null and never expire on their own.
// There's no server-side cron for this — every reader opportunistically
// deletes anything past its expires_at before selecting, so an expired
// temporary announcement disappears the next time anyone loads a page that
// shows announcements.
async function getAnnouncements() {
  if (!window.supabaseClient) { console.error('Supabase client not ready yet'); return []; }
  const { error: purgeError } = await window.supabaseClient
    .from('announcements')
    .delete()
    .lt('expires_at', new Date().toISOString());
  if (purgeError) console.error('Failed to purge expired announcements:', purgeError);

  const { data, error } = await window.supabaseClient
    .from('announcements')
    .select('*')
    .order('created_at', { ascending: false });
  if (error) { console.error('Failed to load announcements:', error); return []; }
  return data;
}

// Renders the announcements card. Call on load and whenever announcements might have changed.
async function renderAnnouncements() {
  const items = await getAnnouncements();
  const wrap = document.getElementById('announcementsWrap');
  const container = document.getElementById('announcementsList');
  if (!items || items.length === 0) { wrap.style.display = 'none'; return; }

  wrap.style.display = 'block';
  container.innerHTML = '';
  items.forEach(item => {
    const div = document.createElement('div');
    div.className = 'announcement-item';
    div.innerHTML = `
      <h3>${escapeHtml(item.title)}</h3>
      <p>${escapeHtml(item.message)}</p>
      <div class="announcement-date">${new Date(item.created_at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</div>
    `;
    container.appendChild(div);
  });
}

/* ============================================================================
   TIME CLOCK (Supabase) — redesign 2026-12-07
   Tables: payroll_employees, timesheets, timesheet_entries, timesheet_events
   (supabase-timesheet-workflow-setup.sql) + timesheet_punches
   (supabase-timesheet-punches-setup.sql). Pay period helpers
   (loadPayPeriods, getCurrentPayPeriod, ppParseDate, ppFormatLong) come from
   pay-periods-shared.js.

   Punches are stretches of time (kind 'work' or 'break', started_at,
   ended_at = null while running). After any change, rollupDay() writes that
   day's clock_in / clock_out / regular_hours / break_minutes into
   timesheet_entries, so Manage Employees, Payroll Tools and the PDF keep
   reading the same columns. Overtime, PTO and the note stay typed by the
   employee in the day popup.

   The timesheet row is created (status 'In Progress') the first time the
   employee punches or saves a day.
============================================================================ */

let myPayrollEmployeeId = null;
let myCurrentTimesheet = null; // row from `timesheets`, or null if not created yet this period
let myEntriesByDate = {};      // 'YYYY-MM-DD' -> timesheet_entries row
let myPunches = [];            // this timesheet's timesheet_punches rows
let myOpenPunch = null;        // the running punch (may belong to an earlier timesheet)
let tcPeriod = null;
let tcRange = 'period';
let tcPunchesReady = true;     // false when timesheet_punches doesn't exist yet
let tcTimer = null;
let tcBusy = false;

const STATUS_LABEL_TO_CLASS = {
  'Not Started': 'ts-not-started',
  'In Progress': 'ts-in-progress',
  'Submitted': 'ts-submitted',
  'Needs Corrections': 'ts-needs-corrections',
  'Sent to Accounting': 'ts-sent-to-accounting',
  'Processed': 'ts-processed',
  'Complete': 'ts-complete'
};

function timesheetIsEditable() {
  const status = myCurrentTimesheet ? myCurrentTimesheet.status : 'Not Started';
  return status === 'Not Started' || status === 'In Progress' || status === 'Needs Corrections';
}

/* ---------- small date/time helpers ---------- */

function tcIso(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function tcToday() { return tcIso(new Date()); }
function tcFmtTime(d) {
  return d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}
// 'HH:MM' or 'HH:MM:SS' -> "7:02 AM"
function tcFmtClock(t) {
  if (!t) return '—';
  const [h, m] = t.split(':').map(Number);
  return tcFmtTime(new Date(2000, 0, 1, h, m));
}
function tcHHMM(d) {
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
// minutes -> "3:41"
function tcFmtDur(min) {
  const m = Math.max(0, Math.floor(min));
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
}
function tcMinutes(p, now) {
  const end = p.ended_at ? new Date(p.ended_at) : (now || new Date());
  return Math.max(0, (end - new Date(p.started_at)) / 60000);
}
function tcRound2(n) { return Math.round(n * 100) / 100; }
function tcDayLabel(iso, opts) {
  return ppParseDate(iso).toLocaleDateString(undefined, opts || { weekday: 'short', month: 'short', day: 'numeric' });
}
// date 'YYYY-MM-DD' + time 'HH:MM' -> Date (local)
function tcAt(iso, hhmm) {
  const [y, mo, d] = iso.split('-').map(Number);
  const [h, mi] = hhmm.split(':').map(Number);
  return new Date(y, mo - 1, d, h, mi);
}

function dateRangeForPeriod(period) {
  const dates = [];
  let cur = ppParseDate(period.start_date);
  const end = ppParseDate(period.end_date);
  while (cur <= end) {
    dates.push(tcIso(cur));
    cur = new Date(cur.getFullYear(), cur.getMonth(), cur.getDate() + 1);
  }
  return dates;
}

/* ---------- load ---------- */

async function initMyTimesheet() {
  const wrap = document.getElementById('timesheetGridWrap');
  const noPayrollMsg = document.getElementById('timesheetNoPayrollMsg');
  const noPeriodMsg = document.getElementById('timesheetNoPeriodMsg');
  if (!wrap) return;

  wrap.style.display = 'none';
  noPayrollMsg.style.display = 'none';
  noPeriodMsg.style.display = 'none';

  const profile = getAvailableProfile();
  const staffId = profile?.id || profile?.uid;
  if (!staffId || !window.supabaseClient) return; // pollForProfile calls this again once ready

  await loadPayPeriods();
  tcPeriod = getCurrentPayPeriod();
  if (!tcPeriod) { noPeriodMsg.style.display = 'block'; return; }

  const { data: payrollRow, error: payrollError } = await window.supabaseClient
    .from('payroll_employees')
    .select('*')
    .eq('staff_id', staffId)
    .maybeSingle();
  if (payrollError) console.error('Failed to load payroll record:', payrollError);
  if (!payrollRow) { noPayrollMsg.style.display = 'block'; return; }
  myPayrollEmployeeId = payrollRow.id;
  myPayrollRow = payrollRow;

  await reloadTimesheetData();
  wrap.style.display = 'block';
  await renderCorrectionsBanner();
  renderTimeClock();
  if (!tcTimer) tcTimer = setInterval(renderClockLive, 5000);
  loadTimeOff();
}

async function reloadTimesheetData() {
  const { data: ts, error: tsError } = await window.supabaseClient
    .from('timesheets')
    .select('*')
    .eq('payroll_employee_id', myPayrollEmployeeId)
    .eq('pay_period_id', tcPeriod.id)
    .maybeSingle();
  if (tsError) console.error('Failed to load timesheet:', tsError);
  myCurrentTimesheet = ts || null;

  myEntriesByDate = {};
  myPunches = [];
  if (myCurrentTimesheet) {
    const { data: entries, error: entriesError } = await window.supabaseClient
      .from('timesheet_entries')
      .select('*')
      .eq('timesheet_id', myCurrentTimesheet.id);
    if (entriesError) console.error('Failed to load timesheet entries:', entriesError);
    (entries || []).forEach(e => { myEntriesByDate[e.work_date] = e; });

    const { data: punches, error: punchError } = await window.supabaseClient
      .from('timesheet_punches')
      .select('*')
      .eq('timesheet_id', myCurrentTimesheet.id)
      .order('started_at', { ascending: true });
    if (punchError) {
      tcPunchesReady = false;
      console.error('Failed to load punches (run sql/supabase-timesheet-punches-setup.sql?):', punchError);
    } else {
      tcPunchesReady = true;
      myPunches = punches || [];
    }
  }

  // A shift left running can belong to an earlier pay period's timesheet.
  myOpenPunch = myPunches.find(p => !p.ended_at) || null;
  if (!myOpenPunch && tcPunchesReady) {
    const { data: myTs } = await window.supabaseClient
      .from('timesheets').select('id').eq('payroll_employee_id', myPayrollEmployeeId);
    const ids = (myTs || []).map(t => t.id);
    if (ids.length) {
      const { data: open, error } = await window.supabaseClient
        .from('timesheet_punches').select('*').in('timesheet_id', ids).is('ended_at', null).limit(1);
      if (error) tcPunchesReady = false;
      myOpenPunch = (open && open[0]) || null;
    }
  }
  const note = document.getElementById('tcSetupNote');
  if (note) note.style.display = tcPunchesReady ? 'none' : 'block';
}

async function ensureTimesheet() {
  if (myCurrentTimesheet) return myCurrentTimesheet;
  const { data, error } = await window.supabaseClient
    .from('timesheets')
    .insert({ payroll_employee_id: myPayrollEmployeeId, pay_period_id: tcPeriod.id, status: 'In Progress' })
    .select()
    .single();
  if (error) { console.error('Failed to start timesheet:', error); return null; }
  myCurrentTimesheet = data;
  return data;
}

function renderTimesheetStatusChip() {
  const chip = document.getElementById('timesheetStatusChip');
  if (!chip) return;
  const status = myCurrentTimesheet ? myCurrentTimesheet.status : 'Not Started';
  chip.textContent = status;
  chip.className = `status ${STATUS_LABEL_TO_CLASS[status] || 'ts-not-started'}`;
}

// The manager's latest rejection comment when the timesheet was sent back.
async function renderCorrectionsBanner() {
  const banner = document.getElementById('timesheetCorrectionsBanner');
  if (!banner) return;
  if (!myCurrentTimesheet || myCurrentTimesheet.status !== 'Needs Corrections') {
    banner.style.display = 'none';
    return;
  }
  const { data, error } = await window.supabaseClient
    .from('timesheet_events')
    .select('*')
    .eq('timesheet_id', myCurrentTimesheet.id)
    .eq('event_type', 'rejected')
    .order('created_at', { ascending: false })
    .limit(1);
  if (error) console.error('Failed to load correction note:', error);
  const note = data && data[0];
  banner.innerHTML = `<strong>Your manager sent this back for corrections.</strong>${note && note.comment ? escapeHtml(note.comment) : 'Fix your hours on the timecard and resubmit.'}`;
  banner.style.display = 'block';
}

/* ---------- roll a day's punches into timesheet_entries ---------- */

async function rollupDay(dateIso, timesheetId) {
  const tsId = timesheetId || myCurrentTimesheet?.id;
  if (!tsId) return;
  const { data: segs, error } = await window.supabaseClient
    .from('timesheet_punches').select('*')
    .eq('timesheet_id', tsId).eq('work_date', dateIso)
    .order('started_at', { ascending: true });
  if (error) { console.error('Failed to read punches for rollup:', error); return; }

  const work = (segs || []).filter(s => s.kind === 'work');
  const closedWork = work.filter(s => s.ended_at);
  const workMin = closedWork.reduce((sum, s) => sum + tcMinutes(s), 0);
  const breakMin = (segs || []).filter(s => s.kind === 'break' && s.ended_at).reduce((sum, s) => sum + tcMinutes(s), 0);
  const stillOpen = (segs || []).some(s => !s.ended_at);
  const lastEnd = closedWork.length ? new Date(Math.max(...closedWork.map(s => new Date(s.ended_at)))) : null;

  const { error: upErr } = await window.supabaseClient.from('timesheet_entries').upsert({
    timesheet_id: tsId,
    work_date: dateIso,
    clock_in: work.length ? tcHHMM(new Date(work[0].started_at)) : null,
    clock_out: !stillOpen && lastEnd ? tcHHMM(lastEnd) : null,
    regular_hours: tcRound2(workMin / 60),
    break_minutes: Math.round(breakMin)
  }, { onConflict: 'timesheet_id,work_date' });
  if (upErr) console.error('Failed to roll up day:', upErr);
}

/* ---------- punch buttons ---------- */

async function tcPunch(action) {
  if (tcBusy) return;
  if (!timesheetIsEditable()) return;
  tcBusy = true;
  renderClockActions();
  try {
    const now = new Date().toISOString();
    const today = tcToday();
    const open = myOpenPunch;
    const closeOpen = async () => {
      if (!open) return true;
      const { error } = await window.supabaseClient.from('timesheet_punches')
        .update({ ended_at: now }).eq('id', open.id);
      if (error) { console.error('Failed to close punch:', error); return false; }
      return true;
    };
    const openNew = async (kind) => {
      const ts = await ensureTimesheet();
      if (!ts) return false;
      const { error } = await window.supabaseClient.from('timesheet_punches')
        .insert({ timesheet_id: ts.id, work_date: today, kind, started_at: now });
      if (error) { console.error('Failed to punch:', error); return false; }
      return true;
    };

    let ok = true;
    if (action === 'in') ok = await openNew('work');
    else if (action === 'break') ok = (await closeOpen()) && (await openNew('break'));
    else if (action === 'endbreak') ok = (await closeOpen()) && (await openNew('work'));
    else if (action === 'out') ok = await closeOpen();

    if (!ok) { window.showToast?.('That punch didn\'t save — check your connection and try again.'); return; }

    if (open && open.work_date !== today) await rollupDay(open.work_date, open.timesheet_id);
    await rollupDay(today);
    await reloadTimesheetData();
    renderTimeClock();
    const words = { in: 'Punched in', break: 'Break started', endbreak: 'Back from break', out: 'Punched out' };
    window.showToast?.(`${words[action]} at ${tcFmtTime(new Date(now))}.`);
  } finally {
    tcBusy = false;
    renderClockActions();
  }
}

/* ---------- render ---------- */

function renderTimeClock() {
  renderTimesheetStatusChip();
  const dateEl = document.getElementById('tcDate');
  if (dateEl) dateEl.textContent = new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
  const short = document.getElementById('tcPeriodShort');
  const longLabel = document.getElementById('timesheetPeriodLabel');
  if (tcPeriod) {
    const s = ppParseDate(tcPeriod.start_date), e = ppParseDate(tcPeriod.end_date);
    const f = (d) => d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    if (short) short.textContent = `${f(s)} – ${f(e)}`;
    if (longLabel) longLabel.textContent = `Pay period ${ppFormatLong(s)} – ${ppFormatLong(e)}`;
  }
  renderClockLive();
  renderClockActions();
  renderTimecard();
}

// Parts that change with the clock (called every few seconds).
function renderClockLive() {
  const now = new Date();
  const today = tcToday();
  const todays = myPunches.filter(p => p.work_date === today);
  const todayWork = todays.filter(p => p.kind === 'work');
  const workedToday = todayWork.reduce((sum, p) => sum + tcMinutes(p, now), 0);

  const startEl = document.getElementById('tcStart');
  const durEl = document.getElementById('tcDuration');
  const statusEl = document.getElementById('tcStatus');
  const statusText = document.getElementById('tcStatusText');
  if (startEl) startEl.textContent = todayWork.length ? tcFmtTime(new Date(todayWork[0].started_at)) : '—';
  if (durEl) durEl.textContent = tcFmtDur(workedToday);

  const state = !myOpenPunch ? 'out' : (myOpenPunch.kind === 'break' ? 'break' : 'in');
  if (statusEl) statusEl.dataset.state = state;
  if (statusText) statusText.textContent = state === 'out' ? 'Out' : state === 'break' ? 'On break' : 'In';

  // Stale shift from an earlier day
  const stale = document.getElementById('tcStale');
  if (stale) {
    if (myOpenPunch && myOpenPunch.work_date !== today) {
      stale.innerHTML = `You're still punched in from <strong>${escapeHtml(tcDayLabel(myOpenPunch.work_date))}</strong> (since ${tcFmtTime(new Date(myOpenPunch.started_at))}). <button type="button" class="tc-link" id="tcFixOpen">Set punch-out time</button>`;
      stale.style.display = 'block';
    } else {
      stale.style.display = 'none';
    }
  }

  // Ring
  const live = myOpenPunch && myOpenPunch.kind === 'work' ? tcMinutes(myOpenPunch, now) / 60 : 0;
  let reg = 0, ot = 0, pto = 0;
  if (tcRange === 'day') {
    const e = myEntriesByDate[today] || {};
    reg = Number(e.regular_hours || 0) + (myOpenPunch && myOpenPunch.work_date === today ? live : 0);
    ot = Number(e.overtime_hours || 0);
    pto = Number(e.pto_hours || 0);
  } else {
    Object.values(myEntriesByDate).forEach(e => {
      reg += Number(e.regular_hours || 0);
      ot += Number(e.overtime_hours || 0);
      pto += Number(e.pto_hours || 0);
    });
    if (myOpenPunch && myCurrentTimesheet && myOpenPunch.timesheet_id === myCurrentTimesheet.id) reg += live;
  }
  renderRing(reg, ot, pto);
}

function renderRing(reg, ot, pto) {
  const C = 2 * Math.PI * 80;
  const total = reg + ot + pto;
  const set = (id, val, offset) => {
    const el = document.getElementById(id);
    if (!el) return;
    const len = total > 0 ? (val / total) * C : 0;
    el.style.strokeDasharray = `${len} ${C}`;
    el.style.strokeDashoffset = String(-offset);
  };
  const regLen = total > 0 ? (reg / total) * C : 0;
  const otLen = total > 0 ? (ot / total) * C : 0;
  set('tcRingReg', reg, 0);
  set('tcRingOt', ot, regLen);
  set('tcRingPto', pto, regLen + otLen);
  const t = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
  t('tcRingTotal', `${total.toFixed(total >= 100 ? 0 : 1)}h`);
  t('tcLegReg', reg.toFixed(2));
  t('tcLegOt', ot.toFixed(2));
  t('tcLegPto', pto.toFixed(2));
}

function renderClockActions() {
  const box = document.getElementById('tcActions');
  const hint = document.getElementById('tcHint');
  if (!box) return;
  const dis = tcBusy || !tcPunchesReady ? 'disabled' : '';
  if (!timesheetIsEditable()) {
    box.innerHTML = `<button type="button" class="tc-punch" disabled>Punch In</button>`;
    if (hint) hint.textContent = `Your timesheet is ${myCurrentTimesheet.status.toLowerCase()}, so punches are locked until it's sent back or the next pay period starts.`;
    return;
  }
  if (!myOpenPunch) {
    box.innerHTML = `<button type="button" class="tc-punch" data-punch="in" ${dis}>Punch In</button>`;
    if (hint) hint.textContent = 'Ready to punch';
  } else if (myOpenPunch.kind === 'break') {
    box.innerHTML = `
      <button type="button" class="tc-punch tc-punch--ghost" data-punch="out" ${dis}>Punch Out</button>
      <button type="button" class="tc-punch" data-punch="endbreak" ${dis}>End break</button>`;
    if (hint) hint.textContent = `On break since ${tcFmtTime(new Date(myOpenPunch.started_at))}`;
  } else {
    box.innerHTML = `
      <button type="button" class="tc-punch tc-punch--ghost" data-punch="break" ${dis}>Start break</button>
      <button type="button" class="tc-punch tc-punch--out" data-punch="out" ${dis}>Punch Out</button>`;
    if (hint) hint.textContent = `Punched in at ${tcFmtTime(new Date(myOpenPunch.started_at))}`;
  }
}

function renderTimecard() {
  const body = document.getElementById('timesheetGridBody');
  const totalEl = document.getElementById('timesheetGridTotal');
  if (!body || !tcPeriod) return;
  const today = tcToday();
  const editable = timesheetIsEditable();
  const dates = dateRangeForPeriod(tcPeriod).filter(d => d <= today).reverse();

  let reg = 0, ot = 0, pto = 0;
  Object.values(myEntriesByDate).forEach(e => {
    reg += Number(e.regular_hours || 0); ot += Number(e.overtime_hours || 0); pto += Number(e.pto_hours || 0);
  });
  if (totalEl) totalEl.innerHTML = `<span>Regular <b>${reg.toFixed(2)}</b></span> · <span>Overtime <b>${ot.toFixed(2)}</b></span> · <span>PTO <b>${pto.toFixed(2)}</b></span> · <span>Total <b>${(reg + ot + pto).toFixed(2)}</b></span>`;

  if (!dates.length) { body.innerHTML = '<p class="tc-muted tc-empty">The pay period hasn\'t started yet.</p>'; return; }

  body.innerHTML = dates.map(iso => {
    const e = myEntriesByDate[iso] || {};
    const segs = myPunches.filter(p => p.work_date === iso);
    const openHere = myOpenPunch && myOpenPunch.work_date === iso && myOpenPunch.timesheet_id === myCurrentTimesheet?.id;
    const edited = segs.some(p => p.source === 'manual');
    const r = Number(e.regular_hours || 0), o = Number(e.overtime_hours || 0), t = Number(e.pto_hours || 0);
    const brk = Number(e.break_minutes || 0);
    const firstWork = segs.find(p => p.kind === 'work');
    const inT = firstWork ? tcFmtTime(new Date(firstWork.started_at)) : (e.clock_in ? tcFmtClock(e.clock_in) : '—');
    const outT = openHere ? 'Now' : (e.clock_out ? tcFmtClock(e.clock_out) : '—');
    const tags = [
      openHere ? `<span class="tc-tag tc-tag--live">${myOpenPunch.kind === 'break' ? 'On break' : 'Clocked in'}</span>` : '',
      edited ? '<span class="tc-tag">Edited</span>' : '',
      t > 0 ? '<span class="tc-tag tc-tag--pto">PTO</span>' : '',
      o > 0 ? '<span class="tc-tag tc-tag--ot">Overtime</span>' : ''
    ].join('');
    const summary = inT !== '—' ? `${inT} – ${outT}` : (t > 0 ? 'PTO day' : 'No time');
    return `
      <button type="button" class="tc-day" data-edit-day="${iso}" ${editable ? '' : 'disabled'}>
        <span class="tc-day-date"><span class="tc-muted">${escapeHtml(tcDayLabel(iso, { weekday: 'short' }))}</span><b>${escapeHtml(tcDayLabel(iso, { month: 'short', day: 'numeric' }))}</b></span>
        <span class="tc-only-desk">${inT}</span>
        <span class="tc-only-desk">${outT}</span>
        <span class="tc-only-desk tc-muted">${brk ? `${brk} min` : '—'}</span>
        <span class="tc-only-desk tc-r tc-num"><b>${r.toFixed(2)}</b></span>
        <span class="tc-only-desk tc-r tc-num">${o.toFixed(2)}</span>
        <span class="tc-only-desk tc-r tc-num">${t.toFixed(2)}</span>
        <span class="tc-only-desk tc-day-note">${escapeHtml(e.notes || '')}${tags}</span>
        <span class="tc-only-desk tc-r tc-edit">${editable ? 'Edit' : ''}</span>
        <span class="tc-only-phone tc-day-mid"><span>${summary}</span><span class="tc-tags">${tags}</span></span>
        <span class="tc-only-phone tc-day-total tc-num">${(r + o + t).toFixed(2)}</span>
      </button>`;
  }).join('');
}

/* ---------- day popup ---------- */

let tcDayIso = null;
let tcDraft = []; // [{ id, kind, start:'HH:MM', end:'HH:MM'|'', open, orig }]

function openDayPopup(iso) {
  if (!timesheetIsEditable()) return;
  if (!tcPunchesReady) { window.showToast?.('The Time Clock isn\'t set up yet — ask IT to run the setup SQL.'); return; }
  const today = tcToday();
  const sel = document.getElementById('tcDayDate');
  const dateWrap = document.getElementById('tcDayDateWrap');
  const dates = dateRangeForPeriod(tcPeriod).filter(d => d <= today).reverse();
  if (!iso) {
    sel.innerHTML = dates.map(d => `<option value="${d}">${escapeHtml(tcDayLabel(d, { weekday: 'long', month: 'short', day: 'numeric' }))}</option>`).join('');
    sel.value = dates.includes(today) ? today : dates[0];
    dateWrap.style.display = '';
    document.getElementById('tcDayTitle').textContent = 'Add hours';
  } else {
    dateWrap.style.display = 'none';
    document.getElementById('tcDayTitle').textContent = tcDayLabel(iso, { weekday: 'long', month: 'long', day: 'numeric' });
  }
  loadDayDraft(iso || sel.value);
  document.getElementById('tcDayMsg').textContent = '';
  document.getElementById('tcDayOverlay').classList.remove('hidden');
}

function loadDayDraft(iso) {
  tcDayIso = iso;
  const e = myEntriesByDate[iso] || {};
  const segs = myPunches.filter(p => p.work_date === iso);
  tcDraft = segs.map(p => ({
    id: p.id, kind: p.kind, open: !p.ended_at,
    start: tcHHMM(new Date(p.started_at)),
    end: p.ended_at ? tcHHMM(new Date(p.ended_at)) : '',
    orig: p
  }));
  // Older typed entries (before punches) become one editable stretch.
  if (!segs.length && e.clock_in) {
    tcDraft.push({ id: null, kind: 'work', open: false, start: e.clock_in.slice(0, 5), end: (e.clock_out || '').slice(0, 5) });
  }
  document.getElementById('tcDayOt').value = e.overtime_hours ? Number(e.overtime_hours) : '';
  document.getElementById('tcDayPto').value = e.pto_hours ? Number(e.pto_hours) : '';
  document.getElementById('tcDayNote').value = e.notes || '';
  renderSegList();
}

function draftMinutes(seg) {
  if (!seg.start) return 0;
  if (seg.open) return tcMinutes({ started_at: tcAt(tcDayIso, seg.start).toISOString() });
  if (!seg.end) return 0;
  let m = (tcAt(tcDayIso, seg.end) - tcAt(tcDayIso, seg.start)) / 60000;
  if (m < 0) m += 24 * 60; // past midnight
  return m;
}

function renderSegList() {
  const list = document.getElementById('tcSegList');
  if (!list) return;
  if (!tcDraft.length) {
    list.innerHTML = '<p class="tc-muted tc-seg-empty">No time yet for this day.</p>';
  } else {
    list.innerHTML = tcDraft.map((s, i) => `
      <div class="tc-seg" data-seg="${i}">
        <span class="tc-seg-kind tc-seg-kind--${s.kind}">${s.kind === 'break' ? 'Break' : 'Work'}</span>
        <input class="tc-seg-time" type="time" value="${s.start}" data-seg-field="start" aria-label="Start time">
        <span class="tc-muted">–</span>
        ${s.open
          ? '<span class="tc-seg-running">Running</span>'
          : `<input class="tc-seg-time" type="time" value="${s.end}" data-seg-field="end" aria-label="End time">`}
        ${s.open ? '' : `<button type="button" class="tc-seg-remove" data-seg-remove="${i}" aria-label="Remove this time">×</button>`}
      </div>`).join('');
  }
  const work = tcDraft.filter(s => s.kind === 'work').reduce((sum, s) => sum + draftMinutes(s), 0);
  const brk = tcDraft.filter(s => s.kind === 'break').reduce((sum, s) => sum + draftMinutes(s), 0);
  const w = document.getElementById('tcDayWorked');
  if (w) w.textContent = `${(work / 60).toFixed(2)} hrs worked${brk ? ` · ${Math.round(brk)} min break` : ''}`;
}

function closeDayPopup() {
  document.getElementById('tcDayOverlay').classList.add('hidden');
  tcDraft = [];
  tcDayIso = null;
}

async function saveDayPopup() {
  const msg = document.getElementById('tcDayMsg');
  const iso = tcDayIso;
  for (const s of tcDraft) {
    if (!s.start || (!s.open && !s.end)) { msg.textContent = 'Every time needs a start and an end.'; msg.className = 'auth-message error'; return; }
  }
  const ot = parseFloat(document.getElementById('tcDayOt').value) || 0;
  const pto = parseFloat(document.getElementById('tcDayPto').value) || 0;
  if (ot < 0 || pto < 0 || ot > 24 || pto > 24) { msg.textContent = 'Overtime and PTO must be between 0 and 24 hours.'; msg.className = 'auth-message error'; return; }
  const note = document.getElementById('tcDayNote').value.trim();

  const btn = document.getElementById('tcDaySave');
  btn.disabled = true;
  try {
    const ts = await ensureTimesheet();
    if (!ts) { msg.textContent = 'Something went wrong saving that.'; msg.className = 'auth-message error'; return; }

    const toTimes = (s) => {
      const start = tcAt(iso, s.start);
      let end = s.open ? null : tcAt(iso, s.end);
      if (end && end < start) end = new Date(end.getTime() + 24 * 3600000); // past midnight
      return { started_at: start.toISOString(), ended_at: end ? end.toISOString() : null };
    };

    // Removed
    const keptIds = new Set(tcDraft.filter(s => s.id).map(s => s.id));
    const removed = myPunches.filter(p => p.work_date === iso && !keptIds.has(p.id)).map(p => p.id);
    if (removed.length) {
      const { error } = await window.supabaseClient.from('timesheet_punches').delete().in('id', removed);
      if (error) throw error;
    }
    // Changed / new
    for (const s of tcDraft) {
      const times = toTimes(s);
      if (s.id) {
        const o = s.orig;
        const changed = tcHHMM(new Date(o.started_at)) !== s.start ||
          (!s.open && (!o.ended_at || tcHHMM(new Date(o.ended_at)) !== s.end));
        if (!changed) continue;
        const upd = { started_at: times.started_at, source: 'manual' };
        if (!s.open) upd.ended_at = times.ended_at;
        const { error } = await window.supabaseClient.from('timesheet_punches').update(upd).eq('id', s.id);
        if (error) throw error;
      } else {
        const { error } = await window.supabaseClient.from('timesheet_punches').insert({
          timesheet_id: ts.id, work_date: iso, kind: s.kind, source: 'manual', ...times
        });
        if (error) throw error;
      }
    }

    const { error: entryErr } = await window.supabaseClient.from('timesheet_entries').upsert({
      timesheet_id: ts.id, work_date: iso, overtime_hours: ot, pto_hours: pto, notes: note
    }, { onConflict: 'timesheet_id,work_date' });
    if (entryErr) throw entryErr;

    await rollupDay(iso);
    await reloadTimesheetData();
    closeDayPopup();
    renderTimeClock();
    window.showToast?.('Saved.');
  } catch (err) {
    console.error('Failed to save day:', err);
    msg.textContent = 'Something went wrong saving that day.';
    msg.className = 'auth-message error';
  } finally {
    btn.disabled = false;
  }
}

/* ---------- forgotten punch-out ---------- */

function openFixPopup() {
  if (!myOpenPunch) return;
  document.getElementById('tcFixText').textContent =
    `You punched ${myOpenPunch.kind === 'break' ? 'into a break' : 'in'} on ${tcDayLabel(myOpenPunch.work_date, { weekday: 'long', month: 'short', day: 'numeric' })} at ${tcFmtTime(new Date(myOpenPunch.started_at))} and never punched out.`;
  document.getElementById('tcFixTime').value = '';
  document.getElementById('tcFixMsg').textContent = '';
  document.getElementById('tcFixOverlay').classList.remove('hidden');
}

async function saveFixPopup() {
  const msg = document.getElementById('tcFixMsg');
  const t = document.getElementById('tcFixTime').value;
  if (!t || !myOpenPunch) { msg.textContent = 'Pick a time.'; msg.className = 'auth-message error'; return; }
  const start = new Date(myOpenPunch.started_at);
  let end = tcAt(myOpenPunch.work_date, t);
  if (end < start) end = new Date(end.getTime() + 24 * 3600000);
  if (end > new Date()) { msg.textContent = 'That time is in the future.'; msg.className = 'auth-message error'; return; }
  const { error } = await window.supabaseClient.from('timesheet_punches')
    .update({ ended_at: end.toISOString(), source: 'manual' }).eq('id', myOpenPunch.id);
  if (error) { console.error(error); msg.textContent = 'Something went wrong saving that.'; msg.className = 'auth-message error'; return; }
  await rollupDay(myOpenPunch.work_date, myOpenPunch.timesheet_id);
  document.getElementById('tcFixOverlay').classList.add('hidden');
  await reloadTimesheetData();
  renderTimeClock();
  window.showToast?.('Punch-out time saved.');
}

/* ---------- submit ---------- */

async function submitTimesheet() {
  const msg = document.getElementById('timesheetMsg');
  const say = (text, cls) => { if (msg) { msg.textContent = text; msg.className = `auth-message ${cls}`; } window.showToast?.(text); };
  if (!timesheetIsEditable()) { say(`This timesheet is already ${myCurrentTimesheet.status.toLowerCase()}.`, 'error'); return; }
  if (myOpenPunch && myCurrentTimesheet && myOpenPunch.timesheet_id === myCurrentTimesheet.id) { say('Punch out before you submit.', 'error'); return; }

  const total = Object.values(myEntriesByDate).reduce((sum, e) =>
    sum + Number(e.regular_hours || 0) + Number(e.overtime_hours || 0) + Number(e.pto_hours || 0), 0);
  if (total <= 0) { say('Add some hours before submitting.', 'error'); return; }
  if (!confirm(`Submit ${total.toFixed(2)} hours for manager approval? You can't punch on this pay period until it's sent back.`)) return;

  const ts = await ensureTimesheet();
  if (!ts) return;
  const profile = getAvailableProfile();
  const actorId = profile?.id || profile?.uid || null;

  const { error } = await window.supabaseClient
    .from('timesheets')
    .update({ status: 'Submitted', submitted_at: new Date().toISOString() })
    .eq('id', ts.id);
  if (error) { console.error('Failed to submit timesheet:', error); say('Something went wrong submitting that.', 'error'); return; }

  await window.supabaseClient.from('timesheet_events').insert({
    timesheet_id: ts.id, event_type: 'submitted', actor_id: actorId
  });

  // No PDF here — it's only produced once Accounting finishes processing
  // (payroll-pdf-stub.js / markTimesheetComplete() in payroll-tools.js).
  await window.supabaseClient.from('notifications').insert({
    user_id: actorId,
    title: 'Timesheet submitted',
    message: 'Your timesheet was submitted and is awaiting your manager\'s approval. No PDF is generated until it\'s fully processed.',
    type: 'timesheet'
  });
  if (profile?.manager_id) {
    await window.supabaseClient.from('notifications').insert({
      user_id: profile.manager_id,
      title: 'Timesheet awaiting your review',
      message: `${profile.full_name || profile.username || 'An employee'} submitted a timesheet for approval.`,
      type: 'timesheet'
    });
  }

  myCurrentTimesheet.status = 'Submitted';
  say('Submitted — awaiting manager approval.', 'success');
  document.getElementById('timesheetCorrectionsBanner').style.display = 'none';
  renderTimeClock();
}

/* ---------- page wiring ---------- */

function tcSetTab(tab) {
  const page = document.getElementById('tcPage');
  if (!page) return;
  if (!['clock', 'timecard', 'timeoff', 'info'].includes(tab)) tab = 'clock';
  page.dataset.tab = tab;
  page.querySelectorAll('.tc-tab[data-tab]').forEach(b => {
    const on = b.dataset.tab === tab;
    b.classList.toggle('is-active', on);
    b.setAttribute('aria-selected', on ? 'true' : 'false');
  });
}

document.addEventListener('click', (e) => {
  const t = e.target;
  const punch = t.closest('[data-punch]');
  if (punch) { tcPunch(punch.dataset.punch); return; }
  // Page tabs only (the PTO / Unpaid buttons in the request popup share the
  // .tc-tab look but have data-kind, not data-tab).
  const tab = t.closest('.tc-tab[data-tab]');
  if (tab) { tcSetTab(tab.dataset.tab); return; }
  const go = t.closest('[data-go-tab]');
  if (go) { tcSetTab(go.dataset.goTab); return; }
  const range = t.closest('[data-range]');
  if (range) {
    tcRange = range.dataset.range;
    document.querySelectorAll('.tc-subtab').forEach(b => b.classList.toggle('is-active', b === range));
    renderClockLive();
    return;
  }
  if (t.closest('[data-add-hours]')) { openDayPopup(null); return; }
  if (t.closest('[data-request-timeoff]')) { openRequestPopup(); return; }
  const kindBtn = t.closest('.tc-kind [data-kind]');
  if (kindBtn) { setReqKind(kindBtn.dataset.kind); return; }
  if (t.closest('#tcReqClose') || t.closest('#tcReqCancel')) { closeRequestPopup(); return; }
  const cancelReq = t.closest('[data-cancel-request]');
  if (cancelReq) { cancelRequest(cancelReq.dataset.cancelRequest); return; }
  if (t.closest('#tcYearEndBanner')) { tcSetTab('info'); document.getElementById('tcYearEndList')?.scrollIntoView({ behavior: 'smooth', block: 'center' }); return; }
  if (t.closest('[data-submit-timesheet]')) { submitTimesheet(); return; }
  const day = t.closest('[data-edit-day]');
  if (day) { openDayPopup(day.dataset.editDay); return; }
  if (t.closest('#tcFixOpen')) { openFixPopup(); return; }
  if (t.closest('#tcAddWork') || t.closest('#tcAddBreak')) {
    const kind = t.closest('#tcAddBreak') ? 'break' : 'work';
    tcDraft.push({ id: null, kind, open: false, start: '', end: '' });
    renderSegList();
    return;
  }
  const rm = t.closest('[data-seg-remove]');
  if (rm) { tcDraft.splice(Number(rm.dataset.segRemove), 1); renderSegList(); return; }
  if (t.closest('#tcDayClose') || t.closest('#tcDayCancel')) { closeDayPopup(); return; }
  if (t.closest('#tcDaySave')) { saveDayPopup(); return; }
  if (t.closest('#tcFixClose') || t.closest('#tcFixCancel')) { document.getElementById('tcFixOverlay').classList.add('hidden'); return; }
  if (t.closest('#tcFixSave')) { saveFixPopup(); return; }
});

document.addEventListener('change', (e) => {
  const input = e.target.closest('[data-seg-field]');
  if (input) {
    const i = Number(input.closest('[data-seg]').dataset.seg);
    tcDraft[i][input.dataset.segField] = input.value;
    renderSegList();
    return;
  }
  if (e.target.id === 'tcDayDate') loadDayDraft(e.target.value);
  if (['tcReqFrom', 'tcReqTo', 'tcReqHours'].includes(e.target.id)) renderReqSum();
  if (e.target.matches('[data-payroll-form]')) uploadPayrollForm(e.target);
});
document.addEventListener('input', (e) => {
  if (['tcReqFrom', 'tcReqTo', 'tcReqHours'].includes(e.target.id)) renderReqSum();
});
document.addEventListener('submit', (e) => {
  if (e.target.id === 'tcReqForm') sendRequest(e);
  if (e.target.id === 'tcInfoForm') saveMyInfo(e);
});
window.addEventListener('DOMContentLoaded', () => {
  const tab = new URLSearchParams(location.search).get('tab');
  if (tab) tcSetTab(tab);
});

// Coming back to the tab after a while: refresh so a punch from another
// device shows up.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && myPayrollEmployeeId && tcPeriod) {
    reloadTimesheetData().then(renderTimeClock);
  }
});

/* ============================================================================
   TIME OFF + MY INFO (2026-12-07) — see sql/supabase-time-off-setup.sql
   Time off: requests go to your manager (manage-employees.html approves via
   decide_time_off()). Accounting types your PTO balance (Payroll Tools);
   approved PTO comes off it and is written into your timecard.
   My info: phone (staff_users via update_my_profile), address + emergency
   contact (staff_personal_info), W-4 / direct deposit forms (uploaded to
   My documents, Accounting is notified), year-end forms from Accounting.
============================================================================ */

let myPayrollRow = null;
let myTimeOff = [];
let tcReqKind = 'PTO';

const TO_STATUS = {
  Pending: ['#7a4a12', '#fff3e5'], Approved: ['#0d5c4e', '#e3f3ef'],
  Declined: ['#b24b4b', '#fdeceb'], Canceled: ['#5f6e7d', '#eef1f4']
};

function tcWeekdays(fromIso, toIso) {
  if (!fromIso || !toIso || toIso < fromIso) return 0;
  let n = 0;
  let d = ppParseDate(fromIso);
  const end = ppParseDate(toIso);
  while (d <= end) { const w = d.getDay(); if (w !== 0 && w !== 6) n++; d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1); }
  return n;
}
function tcRangeLabel(a, b) {
  const f = (iso) => ppParseDate(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  return a === b ? f(a) : `${f(a)} – ${f(b)}`;
}

async function loadTimeOff() {
  const me = getAvailableProfile()?.id;
  if (!me || !window.supabaseClient) return;
  const { data, error } = await window.supabaseClient
    .from('time_off_requests').select('*').eq('staff_id', me)
    .order('start_date', { ascending: false }).limit(50);
  if (error) { console.error('Failed to load time off (run sql/supabase-time-off-setup.sql?):', error); myTimeOff = []; }
  else myTimeOff = data || [];
  renderTimeOff();
}

function tcBalance() {
  const avail = Number(myPayrollRow?.pto_balance_hours || 0);
  const year = String(new Date().getFullYear());
  const pending = myTimeOff.filter(r => r.status === 'Pending' && r.kind === 'PTO').reduce((s, r) => s + Number(r.hours || 0), 0);
  const used = myTimeOff.filter(r => r.status === 'Approved' && r.kind === 'PTO' && r.start_date.startsWith(year)).reduce((s, r) => s + Number(r.hours || 0), 0);
  return { avail, pending, used };
}

function renderTimeOff() {
  const b = tcBalance();
  const t = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
  t('tcBalAvail', b.avail.toFixed(1)); t('tcBalPending', b.pending.toFixed(1)); t('tcBalUsed', b.used.toFixed(1));
  t('tcBalanceYear', String(new Date().getFullYear()));
  const list = document.getElementById('tcRequestList');
  if (!list) return;
  if (!myTimeOff.length) { list.innerHTML = '<p class="tc-muted tc-empty">No requests yet.</p>'; return; }
  list.innerHTML = myTimeOff.map(r => {
    const [c, bg] = TO_STATUS[r.status] || TO_STATUS.Canceled;
    const sent = new Date(r.created_at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    return `<div class="tc-req">
      <span class="tc-req-main"><b>${escapeHtml(tcRangeLabel(r.start_date, r.end_date))}</b>
        <span class="tc-muted">${escapeHtml(r.kind)} · ${Number(r.hours).toFixed(1)} hrs · sent ${sent}</span>
        ${r.decline_reason ? `<span class="tc-muted">“${escapeHtml(r.decline_reason)}”</span>` : ''}
        ${r.note ? `<span class="tc-muted">Your note: ${escapeHtml(r.note)}</span>` : ''}</span>
      <span class="tc-req-side"><span class="tc-pill" style="color:${c};background:${bg}">${r.status}</span>
        ${r.status === 'Pending' ? `<button type="button" class="tc-link" data-cancel-request="${r.id}">Cancel</button>` : ''}</span>
    </div>`;
  }).join('');
}

function openRequestPopup() {
  if (!myPayrollEmployeeId) { window.showToast?.('You haven\'t been added to payroll yet — contact Accounting.'); return; }
  const today = tcToday();
  document.getElementById('tcReqFrom').value = today;
  document.getElementById('tcReqTo').value = today;
  document.getElementById('tcReqHours').value = 8;
  document.getElementById('tcReqNote').value = '';
  document.getElementById('tcReqMsg').textContent = '';
  setReqKind('PTO');
  document.getElementById('tcReqOverlay').classList.remove('hidden');
}
function closeRequestPopup() { document.getElementById('tcReqOverlay').classList.add('hidden'); }
function setReqKind(kind) {
  tcReqKind = kind;
  document.querySelectorAll('.tc-kind [data-kind]').forEach(b => {
    const on = b.dataset.kind === kind;
    b.classList.toggle('is-active', on); b.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
  renderReqSum();
}
function reqTotals() {
  const from = document.getElementById('tcReqFrom').value;
  const to = document.getElementById('tcReqTo').value;
  const per = parseFloat(document.getElementById('tcReqHours').value) || 0;
  const days = tcWeekdays(from, to);
  return { from, to, per, days, hours: Math.round(days * per * 100) / 100 };
}
function renderReqSum() {
  const el = document.getElementById('tcReqSum');
  if (!el) return;
  const r = reqTotals();
  if (!r.from || !r.to || r.to < r.from) { el.textContent = 'Pick the days you\'ll be out.'; return; }
  if (!r.days) { el.textContent = 'Those days are a weekend — nothing to request.'; return; }
  const b = tcBalance();
  const left = b.avail - b.pending - r.hours;
  el.innerHTML = `<span>${r.days} work ${r.days === 1 ? 'day' : 'days'}</span><b>${r.hours.toFixed(1)} hrs${tcReqKind === 'PTO' ? ` · ${left.toFixed(1)} left after` : ''}</b>`;
}

async function sendRequest(e) {
  e.preventDefault();
  const msg = document.getElementById('tcReqMsg');
  const err = (t) => { msg.textContent = t; msg.className = 'auth-message error'; };
  const r = reqTotals();
  if (!r.from || !r.to || r.to < r.from) return err('The end date has to be on or after the start date.');
  if (r.per <= 0 || r.per > 24) return err('Hours each day must be between 0.5 and 24.');
  if (!r.days) return err('Pick at least one weekday.');
  const b = tcBalance();
  if (tcReqKind === 'PTO' && r.hours > b.avail - b.pending) {
    return err(`That's more PTO than you have (${Math.max(0, b.avail - b.pending).toFixed(1)} hrs after pending requests). Ask Accounting if your balance looks wrong, or request Unpaid.`);
  }
  const profile = getAvailableProfile();
  const btn = document.getElementById('tcReqSend');
  btn.disabled = true;
  try {
    const note = document.getElementById('tcReqNote').value.trim() || null;
    const { error } = await window.supabaseClient.from('time_off_requests').insert({
      staff_id: profile.id, kind: tcReqKind, start_date: r.from, end_date: r.to,
      hours_per_day: r.per, hours: r.hours, note
    });
    if (error) { console.error('Failed to send request:', error); return err('Something went wrong sending that.'); }
    if (profile?.manager_id) {
      await window.supabaseClient.from('notifications').insert({
        user_id: profile.manager_id,
        title: 'Time off request',
        message: `${profile.full_name || 'An employee'} asked for ${tcReqKind} ${tcRangeLabel(r.from, r.to)} (${r.hours.toFixed(1)} hrs). Review it on Manage Employees.`,
        type: 'timesheet'
      });
    }
    closeRequestPopup();
    window.showToast?.(profile?.manager_id ? 'Request sent to your manager.' : 'Request saved — you don\'t have a manager set, so ask IT to add one.');
    await loadTimeOff();
  } finally { btn.disabled = false; }
}

async function cancelRequest(id) {
  if (!confirm('Cancel this time off request?')) return;
  const { error } = await window.supabaseClient.from('time_off_requests').update({ status: 'Canceled' }).eq('id', id);
  if (error) { console.error(error); window.showToast?.('Couldn\'t cancel that.'); return; }
  window.showToast?.('Request canceled.');
  loadTimeOff();
}

/* ---------- My info ---------- */

async function loadMyInfo() {
  const me = getAvailableProfile()?.id;
  if (!me || !window.supabaseClient) return;
  const [staff, info] = await Promise.all([
    window.supabaseClient.from('staff_users').select('full_name, job_title, phone').eq('id', me).maybeSingle(),
    window.supabaseClient.from('staff_personal_info').select('*').eq('staff_id', me).maybeSingle()
  ]);
  window.__tcStaffRow = staff.data || {};
  const set = (id, v) => { const el = document.getElementById(id); if (el) el.value = v || ''; };
  set('tcInfoPhone', staff.data?.phone);
  set('tcInfoAddress', info.data?.home_address);
  set('tcInfoEmName', info.data?.emergency_name);
  set('tcInfoEmPhone', info.data?.emergency_phone);
  if (info.error) console.error('Failed to load personal info (run sql/supabase-time-off-setup.sql?):', info.error);
}

async function saveMyInfo(e) {
  e.preventDefault();
  const msg = document.getElementById('tcInfoMsg');
  const me = getAvailableProfile()?.id;
  const row = window.__tcStaffRow || {};
  const v = (id) => document.getElementById(id).value.trim();
  const { error: e1 } = await window.supabaseClient.rpc('update_my_profile', {
    p_full_name: row.full_name || getAvailableProfile()?.full_name || '', p_job_title: row.job_title || '', p_phone: v('tcInfoPhone')
  });
  const { error: e2 } = await window.supabaseClient.from('staff_personal_info').upsert({
    staff_id: me, home_address: v('tcInfoAddress') || null, emergency_name: v('tcInfoEmName') || null,
    emergency_phone: v('tcInfoEmPhone') || null, updated_at: new Date().toISOString()
  }, { onConflict: 'staff_id' });
  if (e1 || e2) { console.error(e1 || e2); msg.textContent = (e1 && e1.message) || 'Something went wrong saving that.'; msg.className = 'auth-message error'; return; }
  msg.textContent = ''; window.showToast?.('Your info is saved.');
}

// W-4 / direct deposit: upload to My documents, tell Accounting.
async function uploadPayrollForm(input) {
  const file = input.files[0];
  input.value = '';
  if (!file) return;
  if (!ALLOWED_DOC_TYPES.includes(file.type)) { window.showToast?.('Only PDF or image files (JPG, PNG, HEIC).'); return; }
  if (file.size > MAX_DOC_SIZE_BYTES) { window.showToast?.('File is too large (10MB max).'); return; }
  const kind = input.dataset.payrollForm;
  const profile = getAvailableProfile();
  const filePath = `${profile.id}/${crypto.randomUUID()}-${file.name}`;
  const { error: upErr } = await window.supabaseClient.storage.from('staff-documents').upload(filePath, file);
  if (upErr) { console.error(upErr); window.showToast?.('Upload failed. Please try again.'); return; }
  const { error } = await window.supabaseClient.from('staff_documents').insert({ user_id: profile.id, file_name: file.name, file_path: filePath, category: kind });
  if (error) { console.error(error); await window.supabaseClient.storage.from('staff-documents').remove([filePath]); window.showToast?.('Upload failed. Please try again.'); return; }
  const label = kind === 'w4' ? 'a new W-4' : 'a direct deposit form';
  await window.supabaseClient.rpc('notify_accounting', { p_title: 'New payroll form', p_message: `${profile.full_name || 'An employee'} uploaded ${label}. It's in their documents on Payroll Tools.` });
  window.showToast?.('Sent to Accounting.');
  loadDocuments();
}

async function markFormViewed(id) {
  await window.supabaseClient.from('staff_documents').update({ viewed_at: new Date().toISOString() }).eq('id', id);
  loadDocuments();
}

/* ===========================
   MY DOCUMENTS (Supabase)
   Table: staff_documents (RLS: user_id = auth.uid())
   Bucket: staff-documents (private; path = {user_id}/{uuid}-{filename})
=========================== */

const ALLOWED_DOC_TYPES = ['application/pdf', 'image/jpeg', 'image/png', 'image/heic'];
const MAX_DOC_SIZE_BYTES = 10 * 1024 * 1024; // 10MB
const CATEGORY_LABELS = { w2: 'W-2 Tax Form', w4: 'W-4 Tax Form', '1099': '1099 Tax Form', other: 'Other Form', timesheet: 'Timesheet', direct_deposit: 'Direct deposit form' };

async function loadDocuments() {
  if (!window.supabaseClient) { console.error('Supabase client not ready yet'); return; }

  const profile = getAvailableProfile();
  const userId = profile?.id || profile?.uid;
  if (!userId) { console.warn('No user id yet — skipping document load'); return; }

  const { data, error } = await window.supabaseClient
    .from('staff_documents')
    .select('*')
    .eq('user_id', userId)
    .order('uploaded_at', { ascending: false });

  if (error) { console.error('Failed to load documents:', error); return; }

  await renderDocuments(data || []);
}

async function uploadDoc() {
  const fileInput = document.getElementById('docFile');
  const category = document.getElementById('docCategory').value;
  const msg = document.getElementById('docMsg');
  const file = fileInput.files[0];

  if (!file) { msg.textContent = 'Choose a file first.'; msg.className = 'msg error'; return; }
  if (!ALLOWED_DOC_TYPES.includes(file.type)) {
    msg.textContent = 'Only PDF or image files (JPG, PNG, HEIC) are allowed.';
    msg.className = 'msg error';
    return;
  }
  if (file.size > MAX_DOC_SIZE_BYTES) {
    msg.textContent = 'File is too large (10MB max).';
    msg.className = 'msg error';
    return;
  }

  const profile = getAvailableProfile();
  const userId = profile?.id || profile?.uid;
  if (!userId) { msg.textContent = 'Still loading your profile — try again in a moment.'; msg.className = 'msg error'; return; }

  msg.textContent = 'Uploading...';
  msg.className = 'msg';

  const filePath = `${userId}/${crypto.randomUUID()}-${file.name}`;

  const { error: uploadError } = await window.supabaseClient
    .storage
    .from('staff-documents')
    .upload(filePath, file);

  if (uploadError) {
    console.error('Storage upload failed:', uploadError);
    msg.textContent = 'Upload failed. Please try again.';
    msg.className = 'msg error';
    return;
  }

  const { error: insertError } = await window.supabaseClient
    .from('staff_documents')
    .insert({
      user_id: userId,
      file_name: file.name,
      file_path: filePath,
      category
    });

  if (insertError) {
    console.error('Failed to save document record:', insertError);
    // Clean up the orphaned storage file since the DB row failed
    await window.supabaseClient.storage.from('staff-documents').remove([filePath]);
    msg.textContent = 'Upload failed. Please try again.';
    msg.className = 'msg error';
    return;
  }

  fileInput.value = '';
  msg.textContent = 'Uploaded successfully.';
  msg.className = 'msg success';
  window.showToast?.('Uploaded successfully.'); // shared bottom-right popup (js/toast.js)
  loadDocuments();
}

async function deleteDoc(id, filePath) {
  if (!confirm('Delete this document? This cannot be undone.')) return;

  const { error: storageError } = await window.supabaseClient
    .storage
    .from('staff-documents')
    .remove([filePath]);

  if (storageError) { console.error('Failed to delete file from storage:', storageError); }

  const { error: dbError } = await window.supabaseClient
    .from('staff_documents')
    .delete()
    .eq('id', id);

  if (dbError) {
    console.error('Failed to delete document record:', dbError);
    return;
  }

  loadDocuments();
}

async function renderDocuments(docs) {
  const list = document.getElementById('docList');
  const empty = document.getElementById('docEmpty');
  const yearList = document.getElementById('tcYearEndList');
  list.innerHTML = '';

  // Signed links (60s) for every file, made once.
  const urls = new Map();
  await Promise.all((docs || []).map(async (doc) => {
    const { data, error } = await window.supabaseClient.storage.from('staff-documents').createSignedUrl(doc.file_path, 60);
    urls.set(doc.id, error ? '#' : data.signedUrl);
  }));

  const forms = (docs || []).filter(d => d.from_accounting);
  const mine = (docs || []).filter(d => !d.from_accounting);

  // Year-end forms + the banner (newest unopened one)
  if (yearList) {
    yearList.innerHTML = forms.length ? forms.map(doc => `
      <div class="tc-info-row">
        <span><b>${escapeHtml(doc.tax_year ? `${doc.tax_year} ` : '')}${escapeHtml(CATEGORY_LABELS[doc.category] || doc.category)}</b>
          <span class="tc-muted">From Accounting · ${new Date(doc.uploaded_at).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}${doc.viewed_at ? '' : ' · <b class="tc-new">New</b>'}</span></span>
        <button type="button" class="tc-link" data-preview-url="${escapeHtml(urls.get(doc.id))}" data-preview-name="${escapeHtml(doc.file_name)}" ${doc.viewed_at ? '' : `data-viewed-id="${doc.id}"`}>View</button>
      </div>`).join('') : '<p class="tc-muted tc-empty">Nothing yet. Accounting sends these each January.</p>';
  }
  const banner = document.getElementById('tcYearEndBanner');
  const unopened = forms.find(d => !d.viewed_at);
  if (banner) {
    if (unopened) {
      const name = `${unopened.tax_year ? `${unopened.tax_year} ` : ''}${(CATEGORY_LABELS[unopened.category] || 'form').replace(' Tax Form', '')}`;
      banner.innerHTML = `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h4"/></svg>
        <span class="tc-banner-text"><b>Your ${escapeHtml(name)} is ready.</b> <span>Accounting sent it ${new Date(unopened.uploaded_at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}.</span></span>
        <span class="tc-banner-cta">View</span>`;
      banner.style.display = 'flex';
    } else banner.style.display = 'none';
  }

  // Payroll form status lines
  const latest = (cat) => mine.find(d => d.category === cat);
  const st = (id, doc) => { const el = document.getElementById(id); if (el) el.textContent = doc ? `Sent to Accounting ${new Date(doc.uploaded_at).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}` : 'None on file'; };
  st('tcW4Status', latest('w4'));
  st('tcDdStatus', latest('direct_deposit'));

  if (!mine.length) { empty.style.display = 'block'; updateMetrics({ docCount: 0 }); return; }
  empty.style.display = 'none';
  for (const doc of mine) {
    const div = document.createElement('div');
    div.className = 'tc-info-row';
    div.innerHTML = `
      <span><b>${escapeHtml(doc.file_name)}</b><span class="tc-muted">${escapeHtml(CATEGORY_LABELS[doc.category] || doc.category)} · ${new Date(doc.uploaded_at).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}</span></span>
      <button type="button" class="tc-link" data-preview-url="${escapeHtml(urls.get(doc.id))}" data-preview-name="${escapeHtml(doc.file_name)}">Open</button>
      <button type="button" class="tc-link tc-link--danger" onclick="deleteDoc('${doc.id}', '${doc.file_path}')">Delete</button>
    `;
    list.appendChild(div);
  }
  updateMetrics({ docCount: mine.length });
}

/* ===========================
   METRICS (merges instead of overwriting, since hours/docs/pending
   are updated independently by different loaders)
=========================== */

// The old metric cards are gone with the Time Clock redesign; document
// loading still reports its count here, so keep this as a safe no-op.
let metricsState = { docCount: 0 };
function updateMetrics(partial = {}) {
  metricsState = { ...metricsState, ...partial };
}

// Shared HTML-escaping helper (used by draft/timesheet/document/announcement/notification renderers)
function escapeHtml(str) {
  const d = document.createElement('div');
  d.textContent = str ?? '';
  return d.innerHTML;
}

/* ===========================
   SIGN OUT
=========================== */

const signOutButton = document.getElementById('signOutButton');

if (signOutButton) {
  signOutButton.addEventListener('click', function (event) {
    event.stopPropagation();
    if (typeof window.signOutUser === 'function') {
      window.signOutUser();
    } else {
      console.error('signOutUser() is not available');
    }
  });
}

/* ===========================
   ELEMENTS - header/profile
=========================== */

const userNameElement = document.getElementById('headerUserName');
const welcomeHeading = document.getElementById('welcomeHeading');
const adminNavGroup = document.getElementById('adminNavGroup');
const brandInitials = document.getElementById('brandInitials');

/* ===========================
   UPDATE STAFF NAME
=========================== */

function updateStaffName(profile) {
  if (!profile) return;

  const name = profile.full_name || profile.username || 'Staff';

  // Update only the text so the bell does not disappear
  if (userNameElement) {
    userNameElement.textContent = name;
  }

  if (welcomeHeading) {
    welcomeHeading.textContent = `Welcome, ${name}`;
  }

  if (brandInitials) {
    const words = String(name).trim().split(/\s+/).filter(Boolean);
    const initials = words.length >= 2
      ? `${words[0][0]}${words[words.length - 1][0]}`.toUpperCase()
      : words[0]?.substring(0, 2).toUpperCase() || 'ST';
    brandInitials.textContent = initials;
  }

  const sidebarGroupPill = document.getElementById('sidebarGroupPill');
  if (sidebarGroupPill) {
    const groups = window.getSupabaseUserGroups ? window.getSupabaseUserGroups(profile) : [];
    sidebarGroupPill.textContent = groups.length
      ? groups.map(g => g.charAt(0).toUpperCase() + g.slice(1)).join(', ')
      : 'No Group';
  }
}

/* ===========================
   NAV ACCESS
=========================== */

function updateNavAccess(profile) {
  const shouldShowAdminNav = window.isSupabaseUserInGroup
    ? (window.isSupabaseUserInGroup(profile, 'IT') || window.isSupabaseUserInGroup(profile, 'Super Admin'))
    : false;

  if (adminNavGroup) {
    adminNavGroup.style.display = shouldShowAdminNav ? 'block' : 'none';
  }

  const payrollToolsNavItem = document.getElementById('payrollToolsNavItem');

  // Payroll Tools is visible to the Office and Accounting workgroups (plus Super Admin).
  const shouldShowPayrollTools = window.isSupabaseUserInGroup
    ? (
        window.isSupabaseUserInGroup(profile, 'Office') ||
        window.isSupabaseUserInGroup(profile, 'Accounting') ||
        window.isSupabaseUserInGroup(profile, 'Super Admin')
      )
    : false;

  if (payrollToolsNavItem) {
    payrollToolsNavItem.style.display = shouldShowPayrollTools ? 'flex' : 'none';
  }
}

/* ===========================
   LOAD PROFILE (with retry/poll)
   window.currentSupabaseProfile is only populated by supabase-auth.js during
   an active sign-in — on a normal page load/reload it's undefined, so the
   fallback is whatever was cached in localStorage.staffProfile at sign-in
   time. That fallback is normally enough by itself, but if auth-guard.js (or
   anything else validating the session) writes/refreshes that value slightly
   after this script's DOMContentLoaded check runs, a single check can still
   miss it. To be safe regardless of that timing, we poll for a few seconds
   instead of checking exactly once.
=========================== */

let profileInitDone = false;

function getStoredProfile() {
  try {
    return JSON.parse(localStorage.getItem('staffProfile') || 'null');
  } catch (error) {
    console.warn('Unable to parse stored profile:', error);
    return null;
  }
}

function getAvailableProfile() {
  return window.currentSupabaseProfile || getStoredProfile();
}

function applyProfileIfAvailable() {
  const profile = getAvailableProfile();
  if (profile) {
    updateStaffName(profile);
    updateNavAccess(profile);
    profileInitDone = true;
  }
  return profile;
}

// Tries immediately, then retries every 200ms for up to ~5s (25 attempts).
function pollForProfile(maxAttempts = 25, intervalMs = 200) {
  if (applyProfileIfAvailable()) {
    loadDocuments();    // profile was already available — safe to load docs now
    initMyTimesheet();  // ...and to load this employee's timesheet
    loadMyInfo();
    return;
  }

  let attempts = 0;
  const timer = setInterval(() => {
    attempts++;
    const profile = applyProfileIfAvailable();
    if (profile || attempts >= maxAttempts) {
      clearInterval(timer);
      if (profile) {
        loadDocuments();    // profile just became available — load docs now
        initMyTimesheet();  // ...and this employee's timesheet
        loadMyInfo();
      } else if (!profileInitDone) {
        console.warn('No staff profile found after waiting — name/nav may not reflect the signed-in user. Check that localStorage.staffProfile is being set (e.g. by auth-guard.js) on this page.');
      }
    }
  }, intervalMs);
}

/* ===========================
   NOTIFICATIONS
   Now handled by the shared notifications.js (loaded via <script src> in
   time sheet.html), which self-initializes and persists read state to
   Supabase instead of localStorage. See notifications.js.
=========================== */

/* ===========================
   PAGE INIT
=========================== */

window.addEventListener('DOMContentLoaded', function () {
  pollForProfile();        // retries for a few seconds until the profile shows up; loads docs + timesheet once found
  renderAnnouncements();   // shows any messages Accounting has sent
});
// Document "Open" buttons preview in the portal (never a new tab).
document.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-preview-url]');
  if (!btn || btn.dataset.previewUrl === '#') return;
  if (btn.dataset.viewedId) markFormViewed(btn.dataset.viewedId);
  window.FilePreview.open({ name: btn.dataset.previewName, url: btn.dataset.previewUrl });
});
