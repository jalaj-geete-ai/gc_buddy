import { sb } from "./supabaseClient.js";

// ---------- helpers ----------------------------------------------------------
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const today = () => new Date().toISOString().slice(0, 10);
const WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const fmtDate = (d) => { const [, m, day] = d.split("-"); return `${day}/${m}`; };
const weekday = (d) => WD[new Date(d + "T00:00:00").getDay()];

// PostgREST caps a response at 1000 rows, so a batch with more attendance than that
// comes back silently truncated. Page through with .range() and return every row.
const PAGE = 1000;
async function fetchAllRows(build) {
  const out = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await build().range(from, from + PAGE - 1);
    if (error) return { data: null, error };
    out.push(...(data || []));
    if (!data || data.length < PAGE) return { data: out, error: null };
  }
}

let toastTimer;
function toast(msg, isErr = false) {
  const t = $("#toast"); t.textContent = msg; t.className = "toast show" + (isErr ? " err" : "");
  clearTimeout(toastTimer); toastTimer = setTimeout(() => (t.className = "toast"), 2600);
}

// ---------- faculty session (stored on device; admin also needs a password) --
let ME = null;
try { ME = JSON.parse(localStorage.getItem("gc_faculty") || "null"); } catch { ME = null; }

// The password is checked by a Postgres function (verify_admin_password), so the
// password itself never ships in this bundle and the hash is unreadable via the
// anon key. This gate keeps other faculty out of the admin view; it is not a
// hard security boundary -- the page is static and anyone can edit localStorage.
async function checkAdminPassword(pw) {
  const { data, error } = await sb.rpc("verify_admin_password", { pw });
  if (error) { toast(error.message, true); return false; }
  return data === true;
}

async function boot() {
  if (ME && ME.name) {
    // an admin session is only valid if the password was actually entered
    if (ME.is_admin && !ME.pw_ok) { localStorage.removeItem("gc_faculty"); ME = null; return showLogin(); }
    return showApp();
  }
  return showLogin();
}

async function showLogin() {
  $("#topbar").hidden = true; $("#tabsbar").hidden = true;
  $("#tab-mark").hidden = true; $("#tab-report").hidden = true;
  const box = $("#login");
  box.hidden = false;
  box.innerHTML = `<div class="login"><div class="card">
    <h2>🇩🇪 GC Attendance</h2>
    <p>Select your name to start marking attendance.</p>
    <select id="loginSel"><option value="">Loading…</option></select>
    <div id="loginPwWrap" hidden>
      <input id="loginPw" type="password" placeholder="Admin password" autocomplete="current-password">
      <div id="loginErr" class="login-err" hidden></div>
    </div>
    <button class="btn" id="loginGo" disabled>Continue</button>
  </div></div>`;
  const { data, error } = await sb.from("faculty").select("id,name,is_admin").eq("is_active", true).order("name");
  const sel = $("#loginSel");
  if (error || !data?.length) { sel.innerHTML = `<option value="">No faculty found</option>`; return; }
  sel.innerHTML = `<option value="">— choose your name —</option>` +
    data.map(f => `<option value="${f.id}">${esc(f.name)}</option>`).join("");

  const pwWrap = $("#loginPwWrap"), pwBox = $("#loginPw"), errBox = $("#loginErr"), go = $("#loginGo");
  const picked = () => data.find(x => String(x.id) === sel.value);
  const showErr = m => { errBox.textContent = m; errBox.hidden = !m; };

  sel.addEventListener("change", () => {
    const f = picked();
    const needsPw = !!f?.is_admin;
    pwWrap.hidden = !needsPw;
    pwBox.value = ""; showErr("");
    go.disabled = !sel.value;
    if (needsPw) pwBox.focus();
  });
  pwBox.addEventListener("keydown", e => { if (e.key === "Enter") go.click(); });
  pwBox.addEventListener("input", () => showErr(""));

  go.addEventListener("click", async () => {
    const f = picked();
    if (!f) return;
    let pwOk = false;
    if (f.is_admin) {
      if (!pwBox.value) { showErr("Enter the admin password."); pwBox.focus(); return; }
      go.disabled = true; const label = go.textContent; go.textContent = "Checking…";
      pwOk = await checkAdminPassword(pwBox.value);
      go.textContent = label; go.disabled = false;
      if (!pwOk) { showErr("Incorrect password."); pwBox.select(); return; }
    }
    ME = { id: f.id, name: f.name, is_admin: !!f.is_admin, pw_ok: pwOk };
    localStorage.setItem("gc_faculty", JSON.stringify(ME));
    showApp();
  });
}

async function showApp() {
  $("#login").hidden = true;
  $("#topbar").hidden = false; $("#tabsbar").hidden = false;
  // refresh admin flag (handles sessions saved before is_admin existed) + validate faculty
  try {
    const { data } = await sb.from("faculty").select("name,is_admin,is_active").eq("id", ME.id).single();
    if (data) {
      ME.is_admin = !!data.is_admin; ME.name = data.name;
      // promoted to admin since this session was saved? the password is still required
      if (ME.is_admin && !ME.pw_ok) { localStorage.removeItem("gc_faculty"); ME = null; return showLogin(); }
      localStorage.setItem("gc_faculty", JSON.stringify(ME));
    }
  } catch {}
  $("#whoName").textContent = ME.name;
  document.querySelectorAll("nav.tabs button").forEach(b => b.classList.toggle("active", b.dataset.tab === "mark"));
  $("#tab-mark").hidden = false; $("#tab-report").hidden = true;
  renderMark();
}

$("#switchBtn").addEventListener("click", () => {
  localStorage.removeItem("gc_faculty"); ME = null;
  $("#tab-mark").hidden = true; $("#tab-report").hidden = true;
  showLogin();
});

const tabs = { mark: renderMark, report: renderReport };
document.querySelectorAll("nav.tabs button").forEach(btn => btn.addEventListener("click", () => {
  document.querySelectorAll("nav.tabs button").forEach(b => b.classList.remove("active"));
  btn.classList.add("active");
  Object.keys(tabs).forEach(k => $("#tab-" + k).hidden = (k !== btn.dataset.tab));
  tabs[btn.dataset.tab]();
}));

// batches this faculty may mark. Admins (Jahanavi) see all; everyone else only their own.
async function myBatches() {
  if (!ME.is_admin) {
    const { data } = await sb.from("faculty_batches").select("batch_name").eq("faculty_id", ME.id);
    const mine = (data || []).map(r => r.batch_name);
    const { data: b } = await sb.from("batches").select("batch_name")
      .in("batch_name", mine.length ? mine : ["__none__"])
      .order("start_year").order("start_month").order("seq");
    return (b || []).map(x => x.batch_name);
  }
  const { data } = await sb.from("batches").select("batch_name").order("start_year").order("start_month").order("seq");
  return (data || []).map(x => x.batch_name);
}

// ============================================================================
// ATTENDANCE GRID
// ============================================================================
const G = { batch: null, roster: [], dates: [], marks: new Map(), topics: new Map(), levels: new Map(), changed: new Set(), showAll: false };
const LEVELS = ["A1", "A2", "B1", "B2"];
const key = (roll, d) => `${roll}|${d}`;

async function renderMark() {
  const root = $("#tab-mark");
  root.innerHTML = `<div class="card">
    <div class="row">
      <div class="field"><label>Batch</label><select id="gBatch"></select></div>
      <div class="field"><label>New class — date</label><input type="date" id="gDate" value="${today()}"></div>
      <div class="field"><label>Level</label><select id="gLevel">${LEVELS.map(l => `<option>${l}</option>`).join("")}</select></div>
      <div class="field"><label>Topic (optional)</label><input type="text" id="gTopic" placeholder="e.g. Dative prepositions"></div>
      <div class="field"><label>&nbsp;</label><button class="btn ghost" id="gAdd">+ Add class</button></div>
      <div style="flex:1"></div>
      <div class="field"><label>&nbsp;</label><button class="btn ghost" id="gExport">⭳ Excel</button></div>
      <button class="btn" id="gSave" disabled>Save changes</button>
    </div>
    <div class="legend">
      <span><span class="sw" style="background:var(--ok)"></span>Present</span>
      <span><span class="sw" style="background:var(--no)"></span>Absent</span>
      <span><span class="sw" style="background:#e3e6ea"></span>Not marked (blank)</span>
      <span><span class="sw" style="background:repeating-linear-gradient(45deg,#e9ebee,#e9ebee 3px,#f6f7f8 3px,#f6f7f8 6px)"></span>Not yet in batch</span>
      <span>Click a cell to cycle <b>P → A → blank</b>. Column buttons: ✓ all present · ✗ all absent · – clear. Attending morning <i>or</i> evening counts as present.</span>
    </div>
    <div class="legend">
      <span>Name highlight = absent in a row:</span>
      <span><span class="sw" style="background:#e6a70e"></span>2 classes</span>
      <span><span class="sw" style="background:#e8730a"></span>3 classes</span>
      <span><span class="sw" style="background:var(--no)"></span>4+ classes</span>
      <span>Hover the <b>&#9432;</b> on a date to see its topic.</span>
    </div>
  </div>
  <div id="gGrid"><div class="spinner">Loading…</div></div>`;

  const sel = $("#gBatch");
  const fill = async () => {
    const batches = await myBatches();
    sel.innerHTML = batches.map(b => `<option>${esc(b)}</option>`).join("") || `<option>—</option>`;
    if (batches.length) loadGrid(sel.value); else $("#gGrid").innerHTML = `<div class="card spinner">No batches assigned to you.</div>`;
  };
  sel.addEventListener("change", () => loadGrid(sel.value));
  $("#gAdd").addEventListener("click", addClass);
  $("#gSave").addEventListener("click", saveGrid);
  $("#gExport").addEventListener("click", exportCsv);
  fill();
}

async function loadGrid(batch) {
  G.batch = batch; G.marks = new Map(); G.topics = new Map(); G.levels = new Map(); G.changed = new Set();
  $("#gSave").disabled = true;
  $("#gGrid").innerHTML = `<div class="card spinner">Loading roster…</div>`;

  const { data: enr, error } = await sb.from("batch_enrollments")
    .select("roll_number, start_date, approved_students(name)")
    .eq("batch_name", batch).eq("is_active", true);
  if (error) { $("#gGrid").innerHTML = `<div class="card spinner">${esc(error.message)}</div>`; return; }
  G.roster = (enr || []).map(e => ({ roll: e.roll_number, name: e.approved_students?.name || "(no name)", start: e.start_date }))
    .sort((a, b) => a.name.localeCompare(b.name));

  const { data: att } = await fetchAllRows(() => sb.from("attendance_records")
    .select("date, roll_number, status, topic, level, class_type")
    .eq("batch_name", batch).order("date").order("roll_number").order("class_type"));
  const dates = new Set();
  // combine Morning/Evening (and Day) per (student,date): present if present in EITHER session
  const acc = new Map();
  (att || []).forEach(r => {
    const k = key(r.roll_number, r.date);
    const cur = acc.get(k) || { p: false, a: false };
    if (r.status === "Present") cur.p = true; else if (r.status === "Absent") cur.a = true;
    acc.set(k, cur);
    dates.add(r.date);
    if (r.topic) G.topics.set(r.date, r.topic);
    if (r.level) G.levels.set(r.date, r.level);
  });
  acc.forEach((v, k) => G.marks.set(k, v.p ? "Present" : v.a ? "Absent" : null));
  G.dates = [...dates].sort();
  // default the Level picker to the batch's most recent class level
  const lastLvl = G.dates.length ? G.levels.get(G.dates[G.dates.length - 1]) : null;
  const lvlSel = $("#gLevel"); if (lvlSel && lastLvl && LEVELS.includes(lastLvl)) lvlSel.value = lastLvl;
  drawGrid({ scrollToEnd: true });
}

// CURRENT trailing run of Absents, counted backward from the most recent class.
// Trailing unmarked classes (not yet marked) are skipped; a Present stops the run,
// as does a gap (blank) once counting has started. 2=yellow, 3=orange, 4+=red.
function absentStreak(roll, start) {
  const inRange = G.dates.filter(d => !(start && d < start));
  let i = inRange.length - 1;
  // skip trailing classes that haven't been marked yet
  while (i >= 0 && G.marks.get(key(roll, inRange[i])) == null) i--;
  let run = 0;
  for (; i >= 0; i--) {
    if (G.marks.get(key(roll, inRange[i])) === "Absent") run++;
    else break;   // a Present (or an unmarked gap) ends the current streak
  }
  return run;
}
function streakCls(n) { return n >= 4 ? " streak4" : n === 3 ? " streak3" : n === 2 ? " streak2" : ""; }

function studentPct(roll, start) {
  let p = 0, t = 0;
  for (const d of G.dates) {
    if (start && d < start) continue;
    const s = G.marks.get(key(roll, d));
    if (s === "Present") { p++; t++; } else if (s === "Absent") t++;
  }
  return t ? Math.round(100 * p / t) : null;
}

function drawGrid(opts = {}) {
  const head = `<thead><tr>
    <th class="c-idx">#</th><th class="c-name">Student (${G.roster.length})</th>
    ${G.dates.map(d => { const tp = G.topics.get(d), lv = G.levels.get(d);
        const tip = (lv ? lv + " · " : "") + (tp || "No topic set");
        return `<th class="datehdr">${fmtDate(d)}<span class="dc">${weekday(d)}${lv ? ` <span class="lvl">${esc(lv)}</span>` : ""} <span class="tpc${tp ? "" : " empty"}" title="${esc(tip)}" aria-label="${esc(tip)}">&#9432;</span></span>
      <div class="colbtns"><button class="p" data-all="Present" data-d="${d}" title="All present">✓</button><button class="a" data-all="Absent" data-d="${d}" title="All absent">✗</button><button class="c" data-all="clear" data-d="${d}" title="Clear column">–</button></div></th>`; }).join("")}
    <th class="c-pct">%</th></tr></thead>`;

  const body = G.roster.map((st, i) => {
    const cells = G.dates.map(d => {
      if (st.start && d < st.start) return `<td class="cell na">–</td>`;
      const s = G.marks.get(key(st.roll, d));
      const cls = s === "Present" ? "p" : s === "Absent" ? "a" : "empty";
      const ch = G.changed.has(key(st.roll, d)) ? " changed" : "";
      const label = s === "Present" ? "P" : s === "Absent" ? "A" : "·";
      return `<td class="cell ${cls}${ch}" data-roll="${esc(st.roll)}" data-date="${d}">${label}</td>`;
    }).join("");
    const pct = studentPct(st.roll, st.start);
    const pctColor = pct == null ? "" : pct < 75 ? "color:var(--no)" : pct < 85 ? "color:var(--warn)" : "color:var(--ok)";
    const streak = absentStreak(st.roll, st.start);
    const scls = streakCls(streak);
    const stitle = streak >= 2 ? ` title="${streak} classes absent in a row"` : "";
    return `<tr><td class="c-idx">${i + 1}</td><td class="c-name${scls}"${stitle} data-roll="${esc(st.roll)}">${esc(st.name)}<span class="rollno">${esc(st.roll)}</span></td>${cells}
      <td class="c-pct" style="${pctColor}">${pct == null ? "–" : pct + "%"}</td></tr>`;
  }).join("");

  const note = G.dates.length ? "" : `<div class="hint" style="padding:14px">No classes yet. Pick a date and press <b>+ Add class</b>.</div>`;

  // preserve horizontal scroll across re-renders (marking shouldn't jump to the left)
  const oldWrap = document.querySelector("#gGrid .gridwrap");
  const savedLeft = oldWrap ? oldWrap.scrollLeft : null;
  const savedTop = oldWrap ? oldWrap.scrollTop : null;

  $("#gGrid").innerHTML = `<div class="gridwrap"><table class="grid">${head}<tbody>${body}</tbody></table></div>${note}`;

  const wrap = document.querySelector("#gGrid .gridwrap");
  if (wrap) {
    if (opts.scrollToEnd || savedLeft === null) wrap.scrollLeft = wrap.scrollWidth; // open on the latest class
    else { wrap.scrollLeft = savedLeft; wrap.scrollTop = savedTop; }
  }

  $("#gGrid").querySelectorAll("td.cell:not(.na)").forEach(td => td.addEventListener("click", () => cycleCell(td)));
  $("#gGrid").querySelectorAll(".colbtns button").forEach(b => b.addEventListener("click", () => markColumn(b.dataset.d, b.dataset.all)));
}

function setMark(roll, d, status) { G.marks.set(key(roll, d), status); G.changed.add(key(roll, d)); }

function cycleCell(td) {
  const roll = td.dataset.roll, d = td.dataset.date;
  const cur = G.marks.get(key(roll, d));
  // cycle Present -> Absent -> blank -> Present
  const next = cur === "Present" ? "Absent" : cur === "Absent" ? null : "Present";
  setMark(roll, d, next);
  // update only this cell — no full re-render, so the scroll position stays put
  td.classList.remove("p", "a", "empty");
  td.classList.add(next === "Present" ? "p" : next === "Absent" ? "a" : "empty", "changed");
  td.textContent = next === "Present" ? "P" : next === "Absent" ? "A" : "·";
  const st = G.roster.find(s => s.roll === roll);
  const tr = td.closest("tr");
  const pct = studentPct(roll, st && st.start);
  const pctCell = tr.querySelector(".c-pct");
  if (pctCell) {
    pctCell.textContent = pct == null ? "–" : pct + "%";
    pctCell.style.color = pct == null ? "" : pct < 75 ? "var(--no)" : pct < 85 ? "var(--warn)" : "var(--ok)";
  }
  const nameCell = tr.querySelector(".c-name");
  if (nameCell) {
    const streak = absentStreak(roll, st && st.start);
    nameCell.classList.remove("streak2", "streak3", "streak4");
    const c = streakCls(streak).trim();
    if (c) nameCell.classList.add(c);
    if (streak >= 2) nameCell.title = `${streak} classes absent in a row`; else nameCell.removeAttribute("title");
  }
  $("#gSave").disabled = G.changed.size === 0;
}

function markColumn(d, status) {
  const val = status === "clear" ? null : status;   // "clear" wipes the column to blank
  for (const st of G.roster) { if (st.start && d < st.start) continue; setMark(st.roll, d, val); }
  $("#gSave").disabled = G.changed.size === 0; drawGrid();
}

function addClass() {
  const d = $("#gDate").value;
  if (!d) { toast("Pick a date first.", true); return; }
  const topic = $("#gTopic").value.trim();
  const level = $("#gLevel").value;
  if (!G.dates.includes(d)) { G.dates.push(d); G.dates.sort(); }
  if (topic) G.topics.set(d, topic);
  if (level) G.levels.set(d, level);
  for (const st of G.roster) {
    if (st.start && d < st.start) continue;
    if (!G.marks.has(key(st.roll, d))) setMark(st.roll, d, "Present");
  }
  // ensure the class is saved even if no cell is flipped (records level/topic for the date)
  for (const st of G.roster) { if (!(st.start && d < st.start)) G.changed.add(key(st.roll, d)); }
  $("#gTopic").value = "";
  $("#gSave").disabled = G.changed.size === 0; drawGrid({ scrollToEnd: true });
  toast(`Class ${fmtDate(d)} added — everyone Present, flip absentees then Save.`);
}

async function saveGrid() {
  if (!G.changed.size) return;
  const byName = Object.fromEntries(G.roster.map(s => [s.roll, s.name]));
  const rows = [], clears = [];
  for (const k of G.changed) {
    const [roll, d] = k.split("|");
    const st = G.marks.get(k);
    if (st === "Present" || st === "Absent")
      rows.push({ batch_name: G.batch, date: d, roll_number: roll, name: byName[roll],
                  status: st, class_type: "Day", topic: G.topics.get(d) || null,
                  level: G.levels.get(d) || null, marked_by: ME.name });
    else
      clears.push({ d, roll });   // blank -> remove any saved mark
  }
  $("#gSave").disabled = true;
  if (rows.length) {
    const { error } = await sb.from("attendance_records").upsert(rows, { onConflict: "batch_name,date,roll_number,class_type" });
    if (error) { toast(error.message, true); $("#gSave").disabled = false; return; }
  }
  for (const c of clears) {
    const { error } = await sb.from("attendance_records").delete()
      .eq("batch_name", G.batch).eq("date", c.d).eq("roll_number", c.roll).eq("class_type", "Day");
    if (error) { toast(error.message, true); $("#gSave").disabled = false; return; }
  }
  // audit log (timestamped) — best-effort, never blocks the save
  try {
    const touchedDates = [...new Set([...rows.map(r => r.date), ...clears.map(c => c.d)])].sort().join(", ");
    await sb.from("attendance_save_log").insert({
      faculty: ME.name, batch_name: G.batch, slot: "Day",
      marked: rows.length, cleared: clears.length, dates: touchedDates,
    });
  } catch (e) { /* logging failure shouldn't affect marking */ }
  G.changed.clear(); drawGrid();
  toast(`Saved ✓ ${rows.length} marked${clears.length ? ", " + clears.length + " cleared" : ""}`);
}

function exportCsv() {
  if (!G.roster.length) { toast("Nothing to export.", true); return; }
  const head = ["#", "Student", "Roll", ...G.dates.map(d => `${fmtDate(d)} (${weekday(d)})`), "Overall %"];
  const lines = [head.join(",")];
  G.roster.forEach((st, i) => {
    const cells = G.dates.map(d => (st.start && d < st.start) ? "" : ({ Present: "P", Absent: "A" }[G.marks.get(key(st.roll, d))] || ""));
    const pct = studentPct(st.roll, st.start);
    lines.push([i + 1, `"${st.name.replace(/"/g, '""')}"`, st.roll, ...cells, pct == null ? "" : pct + "%"].join(","));
  });
  const blob = new Blob([lines.join("\n")], { type: "text/csv" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = `${G.batch}_attendance.csv`;
  document.body.appendChild(a); a.click(); a.remove();
}

// ============================================================================
// SUMMARY
// ============================================================================
// Attendance bands. Edges: 85 counts as Average, 70 as Average, 50 as Poor.
const BANDS = [
  { key: "good", label: "Good", sub: "above 85%",  cls: "b-good", test: p => p > 85 },
  { key: "avg",  label: "Average", sub: "70–85%",  cls: "b-avg",  test: p => p >= 70 && p <= 85 },
  { key: "poor", label: "Poor", sub: "50–70%",     cls: "b-poor", test: p => p >= 50 && p < 70 },
  { key: "danger", label: "Danger zone", sub: "below 50%", cls: "b-danger", test: p => p < 50 },
];
// Trailing-absence zones — same thresholds as the grid's name highlight.
const ZONES = [
  { key: "yellow", label: "Yellow", sub: "2 in a row",  cls: "z-yellow", test: s => s === 2 },
  { key: "orange", label: "Orange", sub: "3 in a row",  cls: "z-orange", test: s => s === 3 },
  { key: "red",    label: "Red",    sub: "4+ in a row", cls: "z-red",    test: s => s >= 4 },
];
const INACTIVE_AFTER = 10;  // absent in more than this many consecutive classes

async function renderReport() {
  const root = $("#tab-report");
  root.innerHTML = `<div class="card" id="dashCard"><div class="spinner">Loading dashboard…</div></div>
    <div class="card"><div class="row">
      <div class="field"><label>Batch</label><select id="rBatch"></select></div>
    </div></div><div class="card" id="rBody"><div class="spinner">Pick a batch…</div></div>`;
  const sel = $("#rBatch");
  const fill = async () => {
    const batches = await myBatches();
    sel.innerHTML = batches.map(b => `<option>${esc(b)}</option>`).join("") || `<option>—</option>`;
    loadDashboard(batches);
    if (batches.length) loadReport(sel.value);
  };
  sel.addEventListener("change", () => loadReport(sel.value));
  fill();
}

// ---------- cross-batch dashboard -------------------------------------------
async function loadDashboard(batches) {
  const box = $("#dashCard");
  if (!batches.length) { box.innerHTML = `<div class="spinner">No batches to summarise.</div>`; return; }
  const { data, error } = await fetchAllRows(() => sb.from("v_student_overview")
    .select("batch_name, roll_number, name, present, total, pct, absent_streak, last_class, last_present, is_current")
    .in("batch_name", batches).order("batch_name").order("roll_number"));
  if (error) { box.innerHTML = `<div class="spinner">${esc(error.message)}</div>`; return; }

  // One row per student: a student who changed batch is judged on their current one.
  const rows = (data || []).filter(r => r.is_current);
  const withData = rows.filter(r => r.total > 0);
  const pooledP = withData.reduce((s, r) => s + r.present, 0);
  const pooledT = withData.reduce((s, r) => s + r.total, 0);
  const overall = pooledT ? Math.round(100 * pooledP / pooledT) : null;

  const bandOf = p => BANDS.find(b => b.test(Number(p)));
  const bandRows = {}; BANDS.forEach(b => bandRows[b.key] = []);
  withData.forEach(r => { const b = bandOf(r.pct); if (b) bandRows[b.key].push(r); });
  const zoneRows = {}; ZONES.forEach(z => zoneRows[z.key] = []);
  rows.forEach(r => { const z = ZONES.find(z => z.test(r.absent_streak)); if (z) zoneRows[z.key].push(r); });
  const inactive = rows.filter(r => r.absent_streak > INACTIVE_AFTER);
  const noClasses = rows.length - withData.length;

  const card = (cls, label, sub, n, key) =>
    `<button class="dstat ${cls}" data-drill="${key}" ${n ? "" : "disabled"}>
       <div class="dnum">${n}</div><div class="dlabel">${label}</div><div class="dsub">${sub}</div>
     </button>`;

  box.innerHTML = `
    <div class="dhead">
      <h3>Dashboard</h3>
      <span class="muted">${batches.length} batch${batches.length === 1 ? "" : "es"} · ${rows.length} students${noClasses ? ` · ${noClasses} with no classes yet` : ""}</span>
    </div>
    <div class="row" style="margin-bottom:16px">
      <div class="stat"><div class="muted">Overall attendance</div><div class="big">${overall == null ? "–" : overall + "%"}</div>
        <div class="dsub">${pooledP.toLocaleString()} of ${pooledT.toLocaleString()} marks, all batches</div></div>
      <div class="stat"><div class="muted">Students tracked</div><div class="big">${withData.length}</div>
        <div class="dsub">with at least one class</div></div>
    </div>
    <div class="dsection">Attendance bands</div>
    <div class="dgrid">${BANDS.map(b => card(b.cls, b.label, b.sub, bandRows[b.key].length, "band:" + b.key)).join("")}</div>
    <div class="dsection">Consecutive-absence zones <span class="muted">— counted back from each student's most recent class</span></div>
    <div class="dgrid">
      ${ZONES.map(z => card(z.cls, z.label, z.sub, zoneRows[z.key].length, "zone:" + z.key)).join("")}
      ${card("z-inactive", "Inactive", `absent ${INACTIVE_AFTER}+ in a row`, inactive.length, "inactive")}
    </div>
    <div class="muted dnote">Inactive students are also counted in Red. Click any tile for the names.</div>
    <div id="drill"></div>`;

  const pools = { inactive, ...Object.fromEntries(BANDS.map(b => ["band:" + b.key, bandRows[b.key]])),
                  ...Object.fromEntries(ZONES.map(z => ["zone:" + z.key, zoneRows[z.key]])) };
  let open = null;
  box.querySelectorAll("button.dstat").forEach(btn => btn.addEventListener("click", () => {
    const k = btn.dataset.drill;
    box.querySelectorAll("button.dstat").forEach(b => b.classList.remove("sel"));
    if (open === k) { open = null; $("#drill").innerHTML = ""; return; }
    open = k; btn.classList.add("sel");
    const list = [...pools[k]].sort((a, b) => (a.pct ?? 999) - (b.pct ?? 999) || b.absent_streak - a.absent_streak);
    $("#drill").innerHTML = `<table class="drill"><thead><tr>
        <th>#</th><th>Name</th><th>Roll no.</th><th>Batch</th><th>Present/Total</th>
        <th>Attendance</th><th>Absent streak</th><th>Last present</th></tr></thead><tbody>
      ${list.map((r, i) => `<tr><td>${i + 1}</td><td>${esc(r.name)}</td>
        <td class="muted">${esc(r.roll_number)}</td><td class="muted">${esc(r.batch_name)}</td>
        <td>${r.present}/${r.total}</td><td>${r.pct == null ? "–" : r.pct + "%"}</td>
        <td>${r.absent_streak || "–"}</td>
        <td class="muted">${r.last_present ? fmtDate(r.last_present) : "never"}</td></tr>`).join("")}
      </tbody></table>`;
  }));
}

async function loadReport(batch) {
  const box = $("#rBody");
  box.innerHTML = `<div class="spinner">Crunching…</div>`;
  // v_student_overview, not v_batch_attendance: the latter counts Morning and
  // Evening separately, so a student who reliably attends one session reads ~50%.
  const { data, error } = await sb.from("v_student_overview").select("*").eq("batch_name", batch);
  if (error) { box.innerHTML = `<div class="spinner">${esc(error.message)}</div>`; return; }
  if (!data.length) { box.innerHTML = `<div class="spinner">No students enrolled.</div>`; return; }
  // per-session (Morning/Evening) breakdown — present for dual-slot batches
  const { data: slots } = await sb.from("v_slot_attendance").select("*").eq("batch_name", batch);
  const slotMap = {}; let dual = false;
  (slots || []).forEach(s => {
    (slotMap[s.roll_number] = slotMap[s.roll_number] || {})[s.slot] = s.pct;
    if (s.slot === "Morning" || s.slot === "Evening") dual = true;
  });
  data.sort((a, b) => (a.pct ?? 999) - (b.pct ?? 999));
  const withData = data.filter(r => r.pct != null);
  const avg = withData.length ? Math.round(withData.reduce((s, r) => s + r.pct, 0) / withData.length) : 0;
  const atRisk = data.filter(r => (r.pct ?? 100) < 75).length;
  const fmtP = p => p == null ? "–" : p + "%";

  // level-wise averages: combine sessions per (student,date), tally present/total per level
  const { data: raw } = await fetchAllRows(() => sb.from("attendance_records")
    .select("date, roll_number, status, level")
    .eq("batch_name", batch).order("date").order("roll_number").order("class_type"));
  const perDate = new Map();
  (raw || []).forEach(r => {
    const k = r.roll_number + "|" + r.date;
    const cur = perDate.get(k) || { level: null, p: false, a: false };
    if (r.level) cur.level = r.level;
    if (r.status === "Present") cur.p = true; else if (r.status === "Absent") cur.a = true;
    perDate.set(k, cur);
  });
  const lvlTally = new Map();  // roll -> { A1:{p,t}, ... }
  perDate.forEach((v, k) => {
    if ((!v.p && !v.a) || !v.level) return;
    const roll = k.split("|")[0];
    const t = lvlTally.get(roll) || {};
    const L = t[v.level] = t[v.level] || { p: 0, t: 0 };
    L.t++; if (v.p) L.p++;
    lvlTally.set(roll, t);
  });
  const avgOf = a => a.length ? Math.round(a.reduce((s, x) => s + x, 0) / a.length) : null;
  const presentLevels = LEVELS.filter(L => [...lvlTally.values()].some(t => t[L]));
  const levelAvg = {};
  presentLevels.forEach(L => { levelAvg[L] = avgOf([...lvlTally.values()].filter(t => t[L]).map(t => 100 * t[L].p / t[L].t)); });
  const levelCards = presentLevels.map(L =>
    `<div class="stat"><div class="muted">${L} attendance</div><div class="big">${fmtP(levelAvg[L])}</div></div>`).join("");
  const rows = data.map((r, i) => {
    const p = r.pct;
    const pill = p == null ? `<span class="pill muted">no classes</span>`
      : p < 75 ? `<span class="pill no">${p}%</span>` : p < 85 ? `<span class="pill warn">${p}%</span>` : `<span class="pill ok">${p}%</span>`;
    const sm = slotMap[r.roll_number] || {};
    const slotCols = dual ? `<td class="muted">${fmtP(sm.Morning)}</td><td class="muted">${fmtP(sm.Evening)}</td>` : "";
    return `<tr><td>${i + 1}</td><td>${esc(r.name)}</td><td class="muted">${esc(r.roll_number)}</td>
      <td>${r.present}/${r.total}</td><td>${pill}${(p != null && p < 75) ? " ⚠️" : ""}</td>${slotCols}</tr>`;
  }).join("");
  box.innerHTML = `<div class="row" style="margin-bottom:14px">
      <div class="stat"><div class="muted">Students</div><div class="big">${data.length}</div></div>
      <div class="stat"><div class="muted">Overall attendance</div><div class="big">${avg}%</div></div>
      ${levelCards}
      <div class="stat"><div class="muted">Below 75%</div><div class="big">${atRisk}</div></div></div>
    <table><thead><tr><th>#</th><th>Name</th><th>Roll no.</th><th>Present/Total</th><th>Attendance</th>${dual ? "<th>Morning %</th><th>Evening %</th>" : ""}</tr></thead>
    <tbody>${rows}</tbody></table>
    ${dual ? `<div class="hint">Morning % / Evening % are per-session; "Attendance" combines both sessions.</div>` : ""}`;
}

boot();
