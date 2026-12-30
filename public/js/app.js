import { sb } from "./supabaseClient.js";

// ---------- helpers ----------------------------------------------------------
const $ = (s, el = document) => el.querySelector(s);
// approved_students.name can be null, and null.localeCompare() throws -- which
// blanked a whole roster the moment one such student was added to a batch.
const byName = (a, b) => String(a?.name ?? "").localeCompare(String(b?.name ?? ""));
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

// The password is checked by a Postgres function, so it never ships in this
// bundle and the hash is unreadable via the anon key.
//
// admin_login returns a session token (12 hours) rather than just true/false.
// Nothing in the app needs the token now that the finance view is gone, but it
// stays as the admin session marker: it is issued only by the server for a
// correct password, so it is a better one than a self-set `pw_ok` flag. Which
// tabs are shown is still a client-side convenience -- anyone can edit
// localStorage -- so it is not a security boundary.
async function checkAdminPassword(pw) {
  const { data, error } = await sb.rpc("admin_login", { pw });
  if (error) { toast(error.message, true); return null; }
  return data || null;   // uuid token, or null when the password is wrong
}

async function boot() {
  if (ME && ME.name) {
    // an admin session is only valid if the password was actually entered
    if (ME.is_admin && !ME.token) { localStorage.removeItem("gc_faculty"); ME = null; return showLogin(); }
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
    let token = null;
    if (f.is_admin) {
      if (!pwBox.value) { showErr("Enter the admin password."); pwBox.focus(); return; }
      go.disabled = true; const label = go.textContent; go.textContent = "Checking…";
      token = await checkAdminPassword(pwBox.value);
      go.textContent = label; go.disabled = false;
      if (!token) { showErr("Incorrect password."); pwBox.select(); return; }
    }
    ME = { id: f.id, name: f.name, is_admin: !!f.is_admin, token };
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
      if (ME.is_admin && !ME.token) { localStorage.removeItem("gc_faculty"); ME = null; return showLogin(); }
      localStorage.setItem("gc_faculty", JSON.stringify(ME));
    }
  } catch {}
  $("#whoName").textContent = ME.name;
  document.querySelectorAll("nav.tabs button[data-admin]").forEach(b => b.hidden = !ME.is_admin);
  document.querySelectorAll("nav.tabs button").forEach(b => b.classList.toggle("active", b.dataset.tab === "mark"));
  $("#tab-mark").hidden = false; $("#tab-report").hidden = true;
  renderMark();
}

$("#switchBtn").addEventListener("click", () => {
  localStorage.removeItem("gc_faculty"); ME = null;
  $("#tab-mark").hidden = true; $("#tab-report").hidden = true;
  showLogin();
});

// ---------- confirm dialog --------------------------------------------------
// Resolves true only if the user presses the confirm button.
function confirmDialog({ title, body, confirmLabel = "Confirm", danger = false }) {
  return new Promise(resolve => {
    const back = $("#modalBack"), box = $("#modal");
    box.innerHTML = `<h3>${esc(title)}</h3><div class="mbody">${body}</div>
      <div class="mactions">
        <button class="btn ghost" id="mCancel">Cancel</button>
        <button class="btn ${danger ? "danger" : ""}" id="mOk">${esc(confirmLabel)}</button>
      </div>`;
    back.hidden = false;
    const done = v => {
      back.hidden = true; box.innerHTML = "";
      document.removeEventListener("keydown", onKey);
      back.removeEventListener("mousedown", onBack);
      resolve(v);
    };
    const onKey = e => { if (e.key === "Escape") done(false); };
    const onBack = e => { if (e.target === back) done(false); };
    $("#mOk").addEventListener("click", () => done(true));
    $("#mCancel").addEventListener("click", () => done(false));
    document.addEventListener("keydown", onKey);
    back.addEventListener("mousedown", onBack);
    $("#mOk").focus();
  });
}

const tabs = { mark: renderMark, report: renderReport, students: renderStudents, batches: renderBatches };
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
      <span>Click a cell to cycle <b>P → A → blank</b>. Column buttons: ✓ all present · ✗ all absent · – clear. Attending morning <i>or</i> evening counts present. % counts every class since the student joined, so a blank counts against them.</span>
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
    .sort(byName);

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

// Measured against every class the batch has held since the student joined, so
// this agrees with the Summary tab. A class left unmarked counts against them
// rather than vanishing from the denominator -- otherwise the same student read
// 74% here and 46% there. Morning and Evening were already merged into one
// class-day when the marks were loaded, so attending either counts present.
function studentPct(roll, start) {
  let p = 0, t = 0;
  for (const d of G.dates) {
    if (start && d < start) continue;     // not yet in the batch: not their class
    if (G.marks.get(key(roll, d)) === "Present") p++;
    t++;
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
    .in("batch_name", batches).eq("is_active", true).order("batch_name").order("roll_number"));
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
      ${list.map((r, i) => `<tr><td>${i + 1}</td><td>${esc(r.name) || "(no name)"}</td>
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
  const { data, error } = await sb.from("v_student_overview").select("*")
    .eq("batch_name", batch).eq("is_active", true);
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
    return `<tr><td>${i + 1}</td><td>${esc(r.name) || "(no name)"}</td><td class="muted">${esc(r.roll_number)}</td>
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

// ============================================================================
// STUDENTS
// ============================================================================
const S = { rows: [], q: "" };

const pctPill = p => p == null ? `<span class="pill muted">no classes</span>`
  : p < 50 ? `<span class="pill no">${p}%</span>`
  : p < 70 ? `<span class="pill warn">${p}%</span>`
  : p <= 85 ? `<span class="pill info">${p}%</span>`
  : `<span class="pill ok">${p}%</span>`;

async function renderStudents() {
  const root = $("#tab-students");
  root.innerHTML = `<div class="card">
      <div class="dhead"><h3>Students</h3>
        <span class="muted">Attendance since each student joined their batch, highest first.</span></div>
      <input id="sQ" class="search" type="search" placeholder="Search by name, roll number or mobile…" autocomplete="off">
      <div id="sCount" class="muted" style="margin-top:8px"></div>
    </div>
    <div class="card" id="sBody"><div class="spinner">Loading students…</div></div>
    <div id="sDetail"></div>`;

  const batches = await myBatches();
  if (!batches.length) { $("#sBody").innerHTML = `<div class="spinner">No batches assigned.</div>`; return; }
  const { data, error } = await fetchAllRows(() => sb.from("v_student_overview")
    .select("batch_name, roll_number, name, phone, present, total, pct, absent_streak, last_present, is_active")
    .in("batch_name", batches).eq("is_active", true).order("roll_number"));
  if (error) { $("#sBody").innerHTML = `<div class="spinner">${esc(error.message)}</div>`; return; }

  // highest attendance first; students with no classes yet sink to the bottom
  S.rows = (data || []).sort((a, b) => (b.pct ?? -1) - (a.pct ?? -1) || byName(a, b));
  const q = $("#sQ");
  q.addEventListener("input", () => { S.q = q.value.trim().toLowerCase(); drawStudents(); });
  drawStudents();
}

function drawStudents() {
  const needle = S.q;
  // A number-only search is treated as a phone, ignoring spaces and a +91.
  // It must carry no letters: "GCT1606" would otherwise match any phone
  // containing 1606, burying the student actually being looked for.
  const digits = /[a-z]/.test(needle) ? "" : needle.replace(/\D/g, "");
  const list = !needle ? S.rows : S.rows.filter(r =>
    (r.name || "").toLowerCase().includes(needle) ||
    (r.roll_number || "").toLowerCase().includes(needle) ||
    (digits.length >= 4 && (r.phone || "").replace(/\D/g, "").includes(digits)));

  // a student enrolled in two batches has a row per batch, so count people too
  const people = new Set(list.map(r => r.roll_number)).size;
  $("#sCount").textContent = needle
    ? `${list.length} row${list.length === 1 ? "" : "s"} for ${people} student${people === 1 ? "" : "s"} matching “${S.q}”`
    : `${people} students · ${S.rows.length} batch enrolments across ${new Set(S.rows.map(r => r.batch_name)).size} batches`;

  $("#sBody").innerHTML = !list.length
    ? `<div class="spinner">No student matches that search.</div>`
    : `<table><thead><tr><th>#</th><th>Name</th><th>Roll no.</th><th>Mobile</th><th>Batch</th>
         <th>Present/Total</th><th>Attendance</th><th>Absent streak</th></tr></thead><tbody>
       ${list.map((r, i) => `<tr class="clickable" data-roll="${esc(r.roll_number)}">
         <td>${i + 1}</td><td>${esc(r.name) || "(no name)"}</td><td class="muted">${esc(r.roll_number)}</td>
         <td class="muted">${r.phone ? esc(r.phone) : "–"}</td><td class="muted">${esc(r.batch_name)}</td>
         <td>${r.present}/${r.total}</td><td>${pctPill(r.pct)}</td>
         <td>${r.absent_streak >= 2 ? `<span class="streakdot s${Math.min(r.absent_streak, 4)}"></span>${r.absent_streak}` : (r.absent_streak || "–")}</td>
       </tr>`).join("")}</tbody></table>`;

  $("#sBody").querySelectorAll("tr.clickable").forEach(tr =>
    tr.addEventListener("click", () => showStudent(tr.dataset.roll)));
}

async function showStudent(roll) {
  const box = $("#sDetail");
  box.innerHTML = `<div class="card"><div class="spinner">Loading student…</div></div>`;
  box.scrollIntoView({ behavior: "smooth", block: "nearest" });
  // every enrolment, including ones the student was removed from
  const { data: enr } = await sb.from("v_student_overview").select("*")
    .eq("roll_number", roll).order("start_date", { ascending: true });
  if (!enr?.length) { box.innerHTML = `<div class="card"><div class="spinner">Not found.</div></div>`; return; }
  const s = enr[0];
  const { data: recent } = await fetchAllRows(() => sb.from("attendance_records")
    .select("batch_name, date, status, class_type, topic, level")
    .eq("roll_number", roll).order("date", { ascending: false }).order("class_type"));

  // combine sessions per day: present in either counts Present
  const byDay = new Map();
  (recent || []).forEach(r => {
    const k = r.batch_name + "|" + r.date;
    const cur = byDay.get(k) || { ...r, present: false };
    if (r.status === "Present") cur.present = true;
    byDay.set(k, cur);
  });
  const days = [...byDay.values()].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 30);
  const live = enr.filter(e => e.is_active), past = enr.filter(e => !e.is_active);

  const enrTable = list => `<table><thead><tr><th>Batch</th><th>Joined</th><th>Present/Total</th>
      <th>Attendance</th><th>Absent streak</th><th>Last present</th></tr></thead><tbody>
    ${list.map(e => `<tr><td>${esc(e.batch_name)}</td>
      <td class="muted">${e.start_date ? fmtDate(e.start_date) : "–"}</td>
      <td>${e.present}/${e.total}</td><td>${pctPill(e.pct)}</td>
      <td>${e.absent_streak || "–"}</td>
      <td class="muted">${e.last_present ? fmtDate(e.last_present) : "never"}</td></tr>`).join("")}
    </tbody></table>`;

  box.innerHTML = `<div class="card">
    <div class="dhead"><h3>${esc(s.name) || "(no name)"}</h3>
      <span class="muted">${esc(s.roll_number)}${s.phone ? " · " + esc(s.phone) : ""}</span>
      <button class="btn ghost small" id="sClose" style="margin-left:auto">Close</button></div>
    <div class="dsection">Current batches</div>
    ${live.length ? enrTable(live) : `<div class="muted">Not in any batch right now.</div>`}
    ${past.length ? `<div class="dsection">Past batches <span class="muted">— removed, attendance kept</span></div>${enrTable(past)}` : ""}
    <div class="dsection">Last ${days.length} classes</div>
    <table><thead><tr><th>Date</th><th>Batch</th><th>Level</th><th>Topic</th><th>Status</th></tr></thead><tbody>
      ${days.map(d => `<tr><td>${fmtDate(d.date)} <span class="muted">${weekday(d.date)}</span></td>
        <td class="muted">${esc(d.batch_name)}</td><td class="muted">${esc(d.level || "–")}</td>
        <td class="muted">${esc(d.topic || "–")}</td>
        <td>${d.present ? `<span class="pill ok">Present</span>` : `<span class="pill no">Absent</span>`}</td></tr>`).join("")}
    </tbody></table></div>`;
  $("#sClose").addEventListener("click", () => { box.innerHTML = ""; });
}

// ============================================================================
// BATCHES (admin only)
// ============================================================================
const MONTHS = ["JAN","FEB","MAR","APR","MAY","JUN","JUL","AUG","SEP","OCT","NOV","DEC"];

async function renderBatches() {
  const root = $("#tab-batches");
  if (!ME.is_admin) { root.innerHTML = `<div class="card spinner">Admins only.</div>`; return; }
  const now = new Date();
  root.innerHTML = `
    <div class="card">
      <div class="dhead"><h3>Create a batch</h3>
        <span class="muted">Named &lt;LEVEL&gt;_&lt;MON&gt;_&lt;NN&gt; — the code stays fixed even as the level progresses.</span></div>
      <div class="row">
        <div class="field"><label>Level</label><select id="nbLevel">${LEVELS.map(l => `<option${l === "A1" ? " selected" : ""}>${l}</option>`).join("")}</select></div>
        <div class="field"><label>Month</label><select id="nbMonth">${MONTHS.map((m, i) => `<option value="${i + 1}"${i === now.getMonth() ? " selected" : ""}>${m}</option>`).join("")}</select></div>
        <div class="field"><label>Year</label><input id="nbYear" type="number" value="${now.getFullYear()}" style="width:90px"></div>
        <div class="field"><label>Number</label><input id="nbSeq" type="number" value="1" min="1" max="99" style="width:80px"></div>
        <div class="field"><label>Batch name</label><input id="nbName" type="text" style="width:160px"></div>
        <div class="field"><label>Faculty</label><select id="nbFac"></select></div>
        <div class="field"><label>Sessions</label><select id="nbSlot">
          <option value="Single">One class a day</option><option value="Dual">Morning + Evening</option></select></div>
        <div class="field"><label>&nbsp;</label><button class="btn" id="nbGo">Create batch</button></div>
      </div>
      <div id="nbMsg" class="hint"></div>
    </div>

    <div class="card">
      <div class="dhead"><h3>Faculty accounts</h3>
        <span class="muted">Faculty sign in by picking their name — no password. Each batch is taught by one faculty member.</span></div>
      <div class="row addrow">
        <div class="field grow"><label>Full name</label>
          <input id="nfName" type="text" placeholder="e.g. Umang" autocomplete="off"></div>
        <div class="field grow"><label>Email</label>
          <input id="nfEmail" type="email" placeholder="name@testbook.com" autocomplete="off"></div>
        <div class="field"><label>Batches they mark</label>
          <select id="nfBatches" multiple size="4" style="min-width:210px"></select></div>
        <div class="field"><label>&nbsp;</label><button class="btn" id="nfGo">Add faculty</button></div>
      </div>
      <div id="nfMsg" class="hint"></div>
      <div id="nfBody"><div class="spinner">Loading…</div></div>
    </div>

    <div class="card">
      <div class="dhead"><h3>Add students to a batch</h3>
        <span class="muted">Tick as many as you like, then add them all in one go.</span></div>
      <div class="row addrow">
        <div class="field"><label>Batch</label><select id="mbBatch"></select></div>
        <div class="field"><label>Joining from</label><input id="mbStart" type="date" value="${today()}"></div>
      </div>
      <div id="mbBody"><div class="spinner">Pick a batch…</div></div>
    </div>

    <div class="card">
      <div class="dhead"><h3>Remove a student from a batch</h3>
        <span class="muted">Search any student — no need to know their batch. Removing leaves them unassigned, attendance kept.</span></div>
      <div class="row addrow">
        <div class="field grow"><label>Search</label>
          <input id="rmQ" class="search" type="search" placeholder="Search name or roll number…" autocomplete="off"></div>
      </div>
      <div id="rmBody"><div class="muted hint">Type at least 2 characters of a name or roll number.</div></div>
    </div>

    <div class="card">
      <div class="dhead"><h3>Unassigned students</h3>
        <span class="muted">In no batch right now — they appear on no roster and in no average until assigned.</span></div>
      <div class="row addrow">
        <div class="field grow"><label>Search</label>
          <input id="uaQ" class="search" type="search" placeholder="Search name, roll number or mobile…" autocomplete="off"></div>
        <div class="field"><label>Assign to</label><select id="uaBatch"></select></div>
        <div class="field"><label>Joining from</label><input id="uaStart" type="date" value="${today()}"></div>
      </div>
      <div id="uaBody"><div class="spinner">Loading…</div></div>
    </div>`;

  const { data: fac } = await sb.from("faculty").select("id,name").eq("is_active", true).order("name");
  $("#nbFac").innerHTML = `<option value="">— none —</option>` +
    (fac || []).map(f => `<option value="${f.id}">${esc(f.name)}</option>`).join("");

  const suggest = () => {
    const m = MONTHS[Number($("#nbMonth").value) - 1];
    const n = String($("#nbSeq").value || 1).padStart(2, "0");
    $("#nbName").value = `${$("#nbLevel").value}_${m}_${n}`;
  };
  ["nbLevel", "nbMonth", "nbSeq"].forEach(id => $("#" + id).addEventListener("change", suggest));
  $("#nbSeq").addEventListener("input", suggest);
  suggest();
  $("#nbGo").addEventListener("click", createBatch);

  $("#nfGo").addEventListener("click", createFaculty);

  const sel = $("#mbBatch");
  const fill = async () => {
    const batches = await myBatches();
    const opts = batches.map(b => `<option>${esc(b)}</option>`).join("");
    sel.innerHTML = opts || `<option value="">—</option>`;
    $("#uaBatch").innerHTML = opts || `<option value="">—</option>`;
    FAC.batches = batches; drawFacultyBatchPicker();
    if (batches.length) loadRoster(sel.value);
    else $("#mbBody").innerHTML = `<div class="spinner">No batches yet.</div>`;
  };
  sel.addEventListener("change", () => loadRoster(sel.value));
  $("#uaQ").addEventListener("input", () => { UA.q = $("#uaQ").value.trim().toLowerCase(); drawUnassigned(); });

  let rmTimer;
  $("#rmQ").addEventListener("input", () => {
    clearTimeout(rmTimer);
    RM.q = $("#rmQ").value.trim();
    rmTimer = setTimeout(searchToRemove, 250);
  });

  fill();
  loadFaculty();
  loadUnassigned();
}

// ---------- faculty accounts (admin only) -----------------------------------
// Faculty sign in by picking their name off the login dropdown, so an account is
// just a row in `faculty` plus the batches they may mark. Email is the unique
// key, which is why a clash is reported against the email and not the name.
//
// Accounts made here are never admins: the admin account is the one that holds
// the shared password, and faculty are not given those rights.
const FAC = { batches: [], taken: new Map() };

// The picker names whoever currently has each batch, because picking a taken one
// moves it off them -- better seen before picking than in the confirmation.
function drawFacultyBatchPicker() {
  const sel = $("#nfBatches");
  if (!sel) return;
  const chosen = new Set([...sel.selectedOptions].map(o => o.value));
  sel.innerHTML = FAC.batches.map(b => {
    const who = FAC.taken.get(b);
    return `<option value="${esc(b)}"${chosen.has(b) ? " selected" : ""}>${esc(b)} — ${
      who ? esc(who) : "free"}</option>`;
  }).join("");
}

async function loadFaculty() {
  const box = $("#nfBody");
  const { data, error } = await sb.from("faculty")
    .select("id,name,email,is_admin,is_active,faculty_batches(batch_name)").order("name");
  if (error) { box.innerHTML = `<div class="spinner">${esc(error.message)}</div>`; return; }
  const rows = data || [];

  FAC.taken = new Map();
  rows.forEach(f => (f.faculty_batches || []).forEach(b => FAC.taken.set(b.batch_name, f.name)));
  drawFacultyBatchPicker();
  box.innerHTML = `
    <div class="dsection">Accounts <span class="muted">— ${rows.filter(f => f.is_active).length} active</span></div>
    <table><thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Batches they mark</th></tr></thead><tbody>
      ${rows.map(f => `<tr${f.is_active ? "" : ` class="dim"`}>
        <td>${esc(f.name) || "(no name)"}</td>
        <td class="muted">${esc(f.email)}</td>
        <td>${f.is_admin ? `<span class="pill warn">admin</span>` : `<span class="pill muted">faculty</span>`}</td>
        <td class="muted">${(f.faculty_batches || []).map(b => esc(b.batch_name)).join(", ")
            || (f.is_admin ? "every batch" : "— none yet")}</td>
      </tr>`).join("")}
    </tbody></table>`;
}

async function createFaculty() {
  const msg = $("#nfMsg");
  const name = $("#nfName").value.trim();
  const email = $("#nfEmail").value.trim().toLowerCase();
  const picked = [...$("#nfBatches").selectedOptions].map(o => o.value);
  if (name.length < 2) { msg.innerHTML = `<span class="err">Enter the faculty member's name.</span>`; return; }
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    msg.innerHTML = `<span class="err">Enter a valid email — it is the account's unique key.</span>`; return;
  }

  // A batch has one faculty member, so anything picked that already belongs to
  // somebody is a move, not an addition. Ask before taking it off them -- and ask
  // BEFORE creating the account, so saying no does not leave a half-made one.
  let moving = [];
  if (picked.length) {
    const { data: held } = await sb.from("faculty_batches")
      .select("batch_name, faculty(name)").in("batch_name", picked);
    moving = (held || []).map(h => ({ batch: h.batch_name, from: h.faculty?.name || "someone" }));
    if (moving.length) {
      const ok = await confirmDialog({
        title: moving.length > 1 ? "Move these batches?" : "Move this batch?",
        confirmLabel: "Move and add faculty",
        body: `<p>Each batch is marked by one faculty member, so these would move to
                 <b>${esc(name)}</b>:</p>
               <ul class="muted">${moving.map(m =>
                 `<li><b>${esc(m.batch)}</b> — currently ${esc(m.from)}</li>`).join("")}</ul>
               <p class="muted">Attendance already marked is not affected.</p>`,
      });
      if (!ok) { msg.innerHTML = `<span class="muted">Nothing was created.</span>`; return; }
    }
  }

  $("#nfGo").disabled = true;
  const { data: made, error } = await sb.from("faculty")
    .insert({ name, email, is_admin: false, is_active: true }).select("id").single();
  $("#nfGo").disabled = false;
  if (error) {
    msg.innerHTML = `<span class="err">${/duplicate|unique/i.test(error.message)
      ? `An account with ${esc(email)} already exists.` : esc(error.message)}</span>`;
    return;
  }
  if (picked.length) {
    // free the batches being moved first -- batch_name is unique in this table
    if (moving.length) {
      await sb.from("faculty_batches").delete().in("batch_name", moving.map(m => m.batch));
    }
    const { error: be } = await sb.from("faculty_batches")
      .insert(picked.map(b => ({ faculty_id: made.id, batch_name: b })));
    // The account itself is already created, so say what did and did not stick
    // rather than leaving the admin thinking the whole thing failed.
    if (be) toast(`${name} was added, but the batches did not save: ${be.message}`, true);
  }
  msg.innerHTML = `<span class="ok-txt">${esc(name)} can now sign in by picking their name.${
    picked.length ? ` Assigned ${picked.length} batch${picked.length > 1 ? "es" : ""}.` : ""}${
    moving.length ? ` Moved ${moving.map(m => esc(m.batch)).join(", ")}.` : ""}</span>`;
  toast(`Faculty ${name} added.`);
  $("#nfName").value = ""; $("#nfEmail").value = "";
  [...$("#nfBatches").options].forEach(o => o.selected = false);
  loadFaculty();
  // the Create-a-batch picker should offer the new person straight away
  const { data: fac } = await sb.from("faculty").select("id,name").eq("is_active", true).order("name");
  $("#nbFac").innerHTML = `<option value="">— none —</option>` +
    (fac || []).map(f => `<option value="${f.id}">${esc(f.name)}</option>`).join("");
}

// ---------- remove a student from a batch (no batch filter) -----------------
// Searching across every batch at once means the admin does not have to know
// which batch somebody is in before taking them out of it -- and a student who
// sits in two batches shows up once per batch, so the right one can be picked.
const RM = { q: "" };

async function searchToRemove() {
  const box = $("#rmBody"), q = RM.q;
  if (q.length < 2) {
    box.innerHTML = `<div class="muted hint">Type at least 2 characters of a name or roll number.</div>`; return;
  }
  box.innerHTML = `<div class="spinner">Searching…</div>`;
  const { data, error } = await sb.from("v_student_overview").select("*")
    .or(`name.ilike.%${q}%,roll_number.ilike.%${q}%`).eq("is_active", true);
  if (error) { box.innerHTML = `<div class="spinner">${esc(error.message)}</div>`; return; }
  const rows = (data || []).sort((a, b) =>
    byName(a, b) || String(a.batch_name).localeCompare(String(b.batch_name)));
  if (!rows.length) {
    box.innerHTML = `<div class="muted">Nobody in a batch matches “${esc(q)}”.
      <span class="hint">A student who is already unassigned will not show here — look in the list below.</span></div>`;
    return;
  }
  box.innerHTML = `
    <table><thead><tr><th>Name</th><th>Roll no.</th><th>Current batch</th><th>Joined</th>
      <th>Present/Total</th><th>Attendance</th><th></th></tr></thead><tbody>
      ${rows.map(r => `<tr>
        <td>${esc(r.name) || "(no name)"}</td>
        <td class="muted">${esc(r.roll_number)}</td>
        <td><span class="pill info">${esc(r.batch_name)}</span></td>
        <td class="muted">${r.start_date ? fmtDate(r.start_date) : "–"}</td>
        <td>${r.present}/${r.total}</td><td>${pctPill(r.pct)}</td>
        <td><button class="btn ghost small danger-txt" data-rmb="${esc(r.batch_name)}"
             data-rmr="${esc(r.roll_number)}" data-rmn="${esc(r.name) || "(no name)"}">Remove</button></td>
      </tr>`).join("")}
    </tbody></table>`;
  box.querySelectorAll("[data-rmr]").forEach(b =>
    b.addEventListener("click", () => removeStudent(b.dataset.rmb, b.dataset.rmr, b.dataset.rmn)));
}

// ---------- unassigned students (admin only) --------------------------------
// Fed by v_unassigned_students: anyone with no active enrolment. Removing a
// student from their only batch drops them in here rather than out of sight.
const UA = { rows: [], q: "", demo: 0 };

async function loadUnassigned() {
  const box = $("#uaBody");
  const { data, error } = await fetchAllRows(() => sb.from("v_unassigned_students")
    .select("roll_number, name, phone, is_demo, last_batch, was_enrolled, present, marks"));
  if (error) { box.innerHTML = `<div class="spinner">${esc(error.message)}</div>`; return; }
  const all = data || [];
  UA.demo = all.filter(r => r.is_demo).length;          // seed accounts, not people
  UA.rows = all.filter(r => !r.is_demo).sort(byName);
  drawUnassigned();
}

function drawUnassigned() {
  const box = $("#uaBody");
  const needle = UA.q;
  const digits = /[a-z]/.test(needle) ? "" : needle.replace(/\D/g, "");
  const list = !needle ? UA.rows : UA.rows.filter(r =>
    (r.name || "").toLowerCase().includes(needle) ||
    (r.roll_number || "").toLowerCase().includes(needle) ||
    (digits.length >= 4 && (r.phone || "").replace(/\D/g, "").includes(digits)));

  if (!UA.rows.length) {
    box.innerHTML = `<div class="muted">Every student is in a batch.${UA.demo ? ` <span class="hint">${UA.demo} demo accounts not counted.</span>` : ""}</div>`;
    return;
  }
  box.innerHTML = `
    <div class="dsection">${needle ? `${list.length} of ${UA.rows.length}` : `${UA.rows.length}`} unassigned
      <span class="muted">${UA.demo ? `— ${UA.demo} demo accounts hidden` : ""}</span></div>
    ${!list.length ? `<div class="muted">No unassigned student matches “${esc(UA.q)}”.</div>` : `
    <table><thead><tr><th>Name</th><th>Roll no.</th><th>Mobile</th><th>Status</th><th>Attendance</th><th></th></tr></thead><tbody>
      ${list.map(r => `<tr>
        <td>${esc(r.name) || "(no name)"}</td>
        <td class="muted">${esc(r.roll_number)}</td>
        <td class="muted">${r.phone ? esc(r.phone) : "–"}</td>
        <td>${r.was_enrolled
              ? `<span class="pill warn">removed from ${esc(r.last_batch)}</span>`
              : `<span class="pill muted">never placed</span>`}</td>
        <td>${r.marks ? `${r.present}/${r.marks}` : `<span class="muted">no classes</span>`}</td>
        <td><button class="btn ghost small" data-as="${esc(r.roll_number)}"
             data-nm="${esc(r.name) || "(no name)"}">Assign</button></td>
      </tr>`).join("")}
    </tbody></table>`}`;

  box.querySelectorAll("[data-as]").forEach(b =>
    b.addEventListener("click", () => assignStudent(b.dataset.as, b.dataset.nm)));
}

async function assignStudent(roll, name) {
  const batch = $("#uaBatch")?.value;
  if (!batch) { toast("Create a batch first.", true); return; }
  const { error } = await enrol(batch, roll, $("#uaStart")?.value || today());
  if (error) { toast(error.message, true); return; }
  toast(`${name} assigned to ${batch}.`);
  loadUnassigned();
  if ($("#mbBatch")?.value === batch) loadRoster(batch);
}

async function createBatch() {
  const msg = $("#nbMsg");
  const name = $("#nbName").value.trim().toUpperCase();
  const level = $("#nbLevel").value, year = Number($("#nbYear").value);
  const month = Number($("#nbMonth").value), seq = Number($("#nbSeq").value);
  if (!/^[A-Z0-9]+_[A-Z]{3}_\d{2}$/.test(name)) {
    msg.innerHTML = `<span class="err">Name must look like A1_OCT_02.</span>`; return;
  }
  if (!year || year < 2020 || year > 2100) { msg.innerHTML = `<span class="err">Check the year.</span>`; return; }
  const { data: dupe } = await sb.from("batches").select("batch_name").eq("batch_name", name).maybeSingle();
  if (dupe) { msg.innerHTML = `<span class="err">${esc(name)} already exists.</span>`; return; }

  $("#nbGo").disabled = true;
  const { error } = await sb.from("batches").insert({
    batch_name: name, level, start_year: year, start_month: month, seq,
    is_dual_slot: $("#nbSlot").value === "Dual",
  });
  $("#nbGo").disabled = false;
  if (error) { msg.innerHTML = `<span class="err">${esc(error.message)}</span>`; return; }

  const facId = $("#nbFac").value;
  if (facId) await sb.from("faculty_batches").insert({ faculty_id: Number(facId), batch_name: name });
  msg.innerHTML = `<span class="ok-txt">Created ${esc(name)}. Add students to it below.</span>`;
  toast(`Batch ${name} created.`);
  // Refresh BOTH batch pickers -- a new batch is usually created precisely in
  // order to put unassigned students into it, so it has to show up there too.
  const batches = await myBatches();
  const opts = batches.map(b => `<option>${esc(b)}</option>`).join("");
  const sel = $("#mbBatch"), ua = $("#uaBatch");
  sel.innerHTML = opts; sel.value = name;
  if (ua) { ua.innerHTML = opts; ua.value = name; }
  FAC.batches = batches;
  if (facId) FAC.taken.set(name, $("#nbFac").selectedOptions[0]?.text || "");
  drawFacultyBatchPicker();
  loadRoster(name);
}

// Students ticked for adding, kept in a Map so the admin can search, tick a few,
// search again, tick a few more and add the lot in one go. Switching batch drops
// the selection -- it was made with a particular batch in mind.
const AB = { sel: new Map(), batch: null };

async function loadRoster(batch) {
  const box = $("#mbBody");
  if (!batch) { box.innerHTML = `<div class="spinner">Pick a batch…</div>`; return; }
  if (AB.batch !== batch) { AB.sel.clear(); AB.batch = batch; }
  box.innerHTML = `<div class="spinner">Loading roster…</div>`;
  const { data, error } = await sb.from("v_student_overview").select("*").eq("batch_name", batch);
  if (error) { box.innerHTML = `<div class="spinner">${esc(error.message)}</div>`; return; }
  const live = (data || []).filter(r => r.is_active).sort(byName);
  const past = (data || []).filter(r => !r.is_active).sort(byName);

  box.innerHTML = `
    <div class="row addrow">
      <div class="field grow"><label>Find students</label>
        <input id="mbSearch" class="search" type="search" placeholder="Search name or roll number…" autocomplete="off"></div>
    </div>
    <div id="mbResults"></div>
    <div id="mbPick"></div>
    <div class="dsection">In this batch <span class="muted">— ${live.length}</span></div>
    ${live.length ? `<table><thead><tr><th>Name</th><th>Roll no.</th><th>Joined</th>
        <th>Present/Total</th><th>Attendance</th></tr></thead><tbody>
      ${live.map(r => `<tr><td>${esc(r.name) || "(no name)"}</td><td class="muted">${esc(r.roll_number)}</td>
        <td class="muted">${r.start_date ? fmtDate(r.start_date) : "–"}</td>
        <td>${r.present}/${r.total}</td><td>${pctPill(r.pct)}</td>
      </tr>`).join("")}</tbody></table>`
      : `<div class="muted">No students in this batch yet.</div>`}
    ${past.length ? `<div class="dsection">Removed <span class="muted">— attendance kept</span></div>
      <table><thead><tr><th>Name</th><th>Roll no.</th><th>Present/Total</th><th>Attendance</th><th></th></tr></thead><tbody>
      ${past.map(r => `<tr class="dim"><td>${esc(r.name) || "(no name)"}</td><td class="muted">${esc(r.roll_number)}</td>
        <td>${r.present}/${r.total}</td><td>${pctPill(r.pct)}</td>
        <td><button class="btn ghost small" data-re="${esc(r.roll_number)}">Put back</button></td></tr>`).join("")}
      </tbody></table>` : ""}`;

  box.querySelectorAll("[data-re]").forEach(b =>
    b.addEventListener("click", () => addStudent(batch, b.dataset.re)));

  const search = $("#mbSearch");
  const inBatch = new Set(live.map(r => r.roll_number));
  let hits = [];

  // The selection bar and the result list are drawn separately because ticking a
  // box must not re-run the search, and clearing a chip must re-tick the list.
  const drawPick = () => {
    const n = AB.sel.size;
    $("#mbPick").innerHTML = !n ? "" : `
      <div class="pickbar">
        <div class="chips">${[...AB.sel].map(([roll, nm]) =>
          `<span class="chip">${esc(nm)}<button data-un="${esc(roll)}" title="Take off the list">×</button></span>`).join("")}</div>
        <button class="btn" id="mbAdd">Add ${n} student${n > 1 ? "s" : ""} to ${esc(batch)}</button>
      </div>`;
    $("#mbPick").querySelectorAll("[data-un]").forEach(b =>
      b.addEventListener("click", () => { AB.sel.delete(b.dataset.un); drawPick(); drawHits(); }));
    const add = $("#mbAdd");
    if (add) add.addEventListener("click", () => addSelected(batch));
  };

  const drawHits = () => {
    const free = hits.filter(h => !inBatch.has(h.roll_number));
    $("#mbResults").innerHTML = !hits.length ? ""
      : !free.length ? `<div class="muted hint">No matching student outside this batch.</div>`
      : `<div class="hits">${free.map(h => `
          <label class="hit">
            <input type="checkbox" data-pk="${esc(h.roll_number)}"${AB.sel.has(h.roll_number) ? " checked" : ""}>
            <b>${esc(h.name) || "(no name)"}</b>
            <span class="muted">${esc(h.roll_number)}${h.phone ? " · " + esc(h.phone) : ""}</span>
            ${h.cur ? `<span class="pill warn">already in ${esc(h.cur)}</span>` : ""}
          </label>`).join("")}</div>`;
    $("#mbResults").querySelectorAll("[data-pk]").forEach(cb =>
      cb.addEventListener("change", () => {
        const roll = cb.dataset.pk;
        if (cb.checked) AB.sel.set(roll, hits.find(h => h.roll_number === roll)?.name || roll);
        else AB.sel.delete(roll);
        drawPick();
      }));
  };

  let timer;
  search.addEventListener("input", () => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      const q = search.value.trim();
      if (q.length < 2) { hits = []; drawHits(); return; }
      const { data: found } = await sb.from("approved_students").select("roll_number,name,phone")
        .or(`name.ilike.%${q}%,roll_number.ilike.%${q}%`).limit(20);
      hits = found || [];
      // Flag anyone already placed, so nobody ends up in two batches unnoticed.
      if (hits.length) {
        const { data: enr } = await sb.from("batch_enrollments").select("roll_number,batch_name")
          .in("roll_number", hits.map(h => h.roll_number)).eq("is_active", true);
        const by = new Map();
        (enr || []).forEach(e => by.set(e.roll_number, [...(by.get(e.roll_number) || []), e.batch_name]));
        hits.forEach(h => { h.cur = (by.get(h.roll_number) || []).join(", "); });
      }
      drawHits();
    }, 250);
  });

  drawPick();
}

async function addSelected(batch) {
  const picks = [...AB.sel];
  if (!picks.length) return;
  const btn = $("#mbAdd");
  if (btn) { btn.disabled = true; btn.textContent = "Adding…"; }
  const start = $("#mbStart")?.value || today();
  const done = [], failed = [];
  for (const [roll, nm] of picks) {
    const { error } = await enrol(batch, roll, start);
    (error ? failed : done).push(nm || roll);
  }
  AB.sel.clear();
  toast(failed.length
    ? `Added ${done.length}; ${failed.length} failed (${failed.join(", ")}).`
    : `Added ${done.length} student${done.length > 1 ? "s" : ""} to ${batch}.`, !!failed.length);
  loadRoster(batch);
  loadUnassigned();
}

// Puts a student into a batch. Returning someone to a batch they were in before
// keeps their original joining date -- overwriting it with today's would
// silently change the number of classes they are measured against.
async function enrol(batch, roll, startDate) {
  const { data: existing } = await sb.from("batch_enrollments")
    .select("id, start_date").eq("batch_name", batch).eq("roll_number", roll).maybeSingle();
  const error = existing
    ? (await sb.from("batch_enrollments").update({ is_active: true }).eq("id", existing.id)).error
    : (await sb.from("batch_enrollments").insert({
        batch_name: batch, roll_number: roll, slot: "Single",
        start_date: startDate || today(), is_active: true })).error;
  return { error, rejoined: !!existing };
}

async function addStudent(batch, roll) {
  const { error, rejoined } = await enrol(batch, roll, $("#mbStart")?.value || today());
  if (error) { toast(error.message, true); return; }
  toast(rejoined ? `${roll} put back into ${batch}, joining date kept.` : `${roll} added to ${batch}.`);
  $("#mbSearch").value = ""; $("#mbResults").innerHTML = "";
  loadRoster(batch);
  loadUnassigned();
}

async function removeStudent(batch, roll, name) {
  // Whether this is a move or an outright removal depends on something the
  // admin cannot see from the roster: whether any OTHER batch still has them.
  // Say which it is before they confirm, rather than after.
  const { data: others } = await sb.from("batch_enrollments")
    .select("batch_name").eq("roll_number", roll).eq("is_active", true).neq("batch_name", batch);
  const left = (others || []).map(o => o.batch_name);

  const ok = await confirmDialog({
    title: "Remove student from batch?",
    danger: true,
    confirmLabel: "Remove from batch",
    body: `<p>Remove <b>${esc(name)}</b> <span class="muted">(${esc(roll)})</span> from <b>${esc(batch)}</b>?</p>
      ${left.length
        ? `<p class="muted">They stay in ${left.map(b => `<b>${esc(b)}</b>`).join(", ")}.</p>`
        : `<p class="muted">This is their only batch, so they will be left in
             <b>no batch at all</b> and will drop off every roster and average.
             You will find them under <b>Unassigned students</b> below, ready to put in another batch.</p>`}
      <p class="muted">Their attendance is kept either way, and still shows on their student record.</p>`,
  });
  if (!ok) return;
  const { error } = await sb.from("batch_enrollments").update({ is_active: false })
    .eq("batch_name", batch).eq("roll_number", roll);
  if (error) { toast(error.message, true); return; }
  toast(left.length
    ? `${name} removed from ${batch}. Still in ${left.join(", ")}.`
    : `${name} removed from ${batch} — now unassigned. Attendance kept.`);
  if ($("#mbBatch")?.value === batch) loadRoster(batch);
  if ($("#rmBody") && RM.q) searchToRemove();
  loadUnassigned();
}

boot();
