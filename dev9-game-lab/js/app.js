// dev9 Game Lab — the page: routing, rendering and actions.
import * as store from "./store.js";
import { sql, listDatasets, listTables, setBigQueryAccess } from "./bq.js";
import { queries, shiftRows, pickVersions, ok } from "./queries.js";
import { ask, systemPrompt, REPORT_SHAPE, parseReport } from "./claude.js";
import { models, ownerEmails } from "./config.js";

const S = { user: null, role: null, games: [], gid: null, snap: null, reports: [], rep: null, chat: [], members: [], busy: false, un: {} };
const $ = s => document.querySelector(s);
const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const num = x => x == null || isNaN(x) ? "–" : Number(x).toLocaleString(undefined, { maximumFractionDigits: Math.abs(x) < 10 ? 1 : 0 });
const pct = x => x == null || isNaN(x) ? "–" : (x * 100).toFixed(1) + "%";
const usd = x => x == null || isNaN(x) ? "–" : "$" + Number(x).toFixed(Math.abs(x) < 1 ? 3 : 2);
const game = () => S.games.find(g => g.id === S.gid);
const isAdmin = () => S.role === "owner" || S.role === "admin";
const status = (t, busy) => { const el = $("#status"); el.textContent = t || ""; el.classList.toggle("busy", !!busy); };
const msg = e => (e && (e.message || e.code)) ? String(e.message || e.code).replace(/^Firebase: /, "").slice(0, 400) : "Something went wrong.";
const lsGet = k => { try { return localStorage.getItem(k) || ""; } catch (e) { return ""; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} };
const fmtDay = v => v ? new Date(+v.slice(0, 4), +v.slice(4, 6) - 1, +v.slice(6, 8)).toLocaleDateString(undefined, { month: "short", day: "numeric" }) : "–";
let teamKeyCache = null;
async function claudeKey() { const k = lsGet("gl.key"); if (k) return k; if (teamKeyCache == null) teamKeyCache = await store.teamKey(); return teamKeyCache; }
const model = () => lsGet("gl.model") || models[0];

/* ---------------- views & routing ---------------- */
function show(view) {
  for (const v of document.querySelectorAll(".view")) v.classList.toggle("hide", v.id !== view);
  const inGame = view === "vGame" && game();
  $("#actions").classList.toggle("hide", !inGame);
  if (!inGame) { $("#kpis").innerHTML = ""; $("#verdict").textContent = ""; }
}
function route() {
  if (!S.user) return show("vSignin");
  if (!S.role) return show("vNoAccess");
  const h = location.hash.slice(1);
  renderRail(h);
  // Live updates re-run route(): don't wipe a form someone is typing in.
  const open = (v, same) => !$("#" + v).classList.contains("hide") && same;
  if (h === "team") { setHead("Team", "Who can open this dashboard"); renderTeam(); return show("vTeam"); }
  if (h === "settings") { setHead("Settings", S.user.email); if (!open("vSettings", true)) renderSettings(); return show("vSettings"); }
  if (h === "add") { setHead("Add a game", ""); if (!open("vSetup", !$("#setup").dataset.editing)) fillSetup(null); return show("vSetup"); }
  if (h === "edit" && game()) { setHead(game().name, "Game settings"); if (!open("vSetup", $("#setup").dataset.editing === S.gid)) fillSetup(game()); return show("vSetup"); }
  const id = h.startsWith("game-") ? h.slice(5) : (lsGet("gl.game") || "");
  const g = S.games.find(x => x.id === id) || S.games[0];
  if (!g) { setHead("Game analytics, read by Claude", "Add your first game to start."); if (!open("vSetup", !$("#setup").dataset.editing)) fillSetup(null); return show("vSetup"); }
  if (g.id !== S.gid) selectGame(g.id);
  if (location.hash !== "#game-" + g.id) history.replaceState(null, "", "#game-" + g.id);
  renderRail("game-" + g.id); show("vGame"); renderGame();
}
window.addEventListener("hashchange", route);
function setHead(t, m) { $("#gName").textContent = t; $("#gMeta").textContent = m || ""; }

function renderRail(h) {
  const r = $("#rail");
  if (!S.role) { r.innerHTML = `<span class="brand">dev9 Game Lab</span>`; return; }
  r.innerHTML = `<span class="brand">dev9 Game Lab</span>` +
    S.games.map(g => `<a class="chip" href="#game-${esc(g.id)}" aria-current="${h === "game-" + g.id}">${esc(g.name)}</a>`).join("") +
    `<a class="chip add" href="#add" aria-current="${h === "add"}">+ Add game</a><span class="spacer"></span>` +
    `<a class="chip" href="#team" aria-current="${h === "team"}">Team</a><a class="chip" href="#settings" aria-current="${h === "settings"}">Settings</a><span class="who">${esc(S.user.email)}</span>`;
}

/* ---------------- games ---------------- */
function selectGame(id) {
  if (S.un.snap) S.un.snap(); if (S.un.rep) S.un.rep();
  S.gid = id; S.snap = null; S.reports = []; S.rep = null; S.chat = []; lsSet("gl.game", id);
  S.un.snap = store.watchSnap(id, d => { if (S.busy) return; S.snap = d ? JSON.parse(JSON.stringify(d)) : null; if (S.snap && !S.snap.errors) S.snap.errors = {}; if (S.gid === id) renderGame(); }, e => status("Saved data can’t be read: " + msg(e)));
  S.un.rep = store.watchReports(id, list => { S.reports = list; if (!S.rep || !list.some(x => x.created === S.rep.created)) S.rep = list[0] || null; if (S.gid === id) renderReport(); }, () => {});
}
function renderGame() {
  const g = game(); if (!g || $("#vGame").classList.contains("hide") && location.hash !== "#game-" + g.id) return;
  setHead(g.name, g.project + " · " + g.dataset + (g.crash ? " · Crashlytics on" : " · no Crashlytics"));
  const s = S.snap;
  if (!s) {
    $("#kpis").innerHTML = ""; $("#chart").innerHTML = ""; $("#chartSub").textContent = "";
    $("#builds").innerHTML = `<div class="empty">No data yet. Press <b>Fetch data</b>.</div>`;
    for (const id of ["#shifts", "#health", "#crashes"]) $(id).innerHTML = ""; $("#shiftSub").textContent = "";
    renderReport(); renderChat(); return;
  }
  const d = s.daily || [], sum = k => d.reduce((a, r) => a + (r[k] || 0), 0), last = d[d.length - 1] || {};
  const inst = sum("installs"), rev = sum("ad_rev"), pd = sum("dau");
  const k = [[num(last.dau), "players on " + fmtDay(last.d)], [num(inst), "installs"], [pct(inst ? sum("removes") / inst : null), "uninstalls per install"], [num(pd ? sum("minutes") / pd : null) + "m", "play time per player-day"], [usd(rev), "ad revenue"], [usd(pd ? rev / pd : null), "ad revenue per player-day"]];
  $("#kpis").innerHTML = k.map(x => `<div class="kpi"><b>${esc(x[0])}</b><span>${esc(x[1])}</span></div>`).join("");
  $("#chartSub").textContent = s.errors.daily || ("Last " + s.days + " days, test devices left out. Fetched " + new Date(s.fetchedAt).toLocaleString() + (s.by ? " by " + s.by : "") + ".");
  draw(); renderBuilds(); renderShifts(); renderHealth(); renderCrashes(); renderReport(); renderChat();
}

function lock(on) { for (const id of ["#bFetch", "#bAnalyze", "#bCompare", "#bAsk"]) $(id).disabled = on; }

async function fetchAll() {
  const g = game(); if (!g || S.busy) return;
  const N = +$("#days").value, Q = queries(g, N);
  S.busy = true; lock(true); status("Reading " + N + " days from BigQuery…", true);
  const snap = { days: N, fetchedAt: Date.now(), by: S.user.email, errors: {} };
  const run = async (k, q) => { try { snap[k] = await sql(g.project, q); } catch (e) { snap.errors[k] = msg(e); } };
  try {
    await run("daily", Q.daily); // first on its own, so a sign-in popup only opens once
    if (snap.errors.daily && /popup|closed|cancel/i.test(snap.errors.daily)) throw new Error(snap.errors.daily);
    await Promise.all([run("builds", Q.builds), run("health", Q.health), run("top", Q.top)]);
    if (snap.errors.daily && snap.errors.builds) throw new Error(snap.errors.daily);
    const [a, b] = pickVersions(snap.builds || []);
    if (a && b) { status("Comparing build " + a + " with " + b + "…", true); try { snap.shifts = shiftRows(await sql(g.project, Q.shifts(a, b))); snap.vA = a; snap.vB = b; } catch (e) { snap.errors.shifts = msg(e); } }
    if (g.crash) { status("Reading Crashlytics…", true); await run("crashBy", Q.crashBy); await run("crashTop", Q.crashTop); }
    S.snap = snap; renderGame();
    try { await store.saveSnap(g.id, snap); status("Updated just now and saved for the team."); } catch (e) { status("Updated, but not saved for the team: " + msg(e)); }
  } catch (e) { status(msg(e)); }
  S.busy = false; lock(false);
}
async function compare() {
  const g = game(); if (!g || !S.snap || S.busy) return;
  const a = $("#vA").value, b = $("#vB").value; if (!a || !b || a === b) return status("Pick two different builds.");
  S.busy = true; lock(true); status("Comparing " + a + " with " + b + "…", true);
  try { S.snap.shifts = shiftRows(await sql(g.project, queries(g, S.snap.days).shifts(a, b))); S.snap.vA = a; S.snap.vB = b; delete S.snap.errors.shifts; renderGame(); status(""); await store.saveSnap(g.id, S.snap).catch(() => {}); }
  catch (e) { status(msg(e)); }
  S.busy = false; lock(false);
}
async function analyze() {
  const g = game(); if (!g || S.busy) return;
  const key = await claudeKey(); if (!key) { status("Add a Claude API key in Settings first."); location.hash = "settings"; return; }
  if (!S.snap) { await fetchAll(); if (!S.snap) return; }
  S.busy = true; lock(true); status("Claude is reading the numbers…", true);
  $("#report").innerHTML = `<div class="empty busy">Claude is working through builds, retention, events and crashes. This takes about a minute.</div>`;
  try {
    const text = await ask({ key, model: model(), game: g, system: systemPrompt(g, S.snap), messages: [{ role: "user", content: REPORT_SHAPE }], onStep: t => status("Claude: " + t, true) });
    const rep = parseReport(text);
    Object.assign(rep, { created: Date.now(), days: S.snap.days, vA: S.snap.vA || "", vB: S.snap.vB || "", by: S.user.email, model: model() });
    S.rep = rep; renderReport();
    try { await store.addReport(g.id, rep); status("Report saved for the team."); } catch (e) { status("Report ready, but not saved: " + msg(e)); }
  } catch (e) { $("#report").innerHTML = `<div class="empty">${esc(msg(e))}</div>`; status(""); }
  S.busy = false; lock(false);
}
async function chat(text) {
  const g = game(); text = (text || "").trim(); if (!g || !text || S.busy) return;
  const key = await claudeKey(); if (!key) { status("Add a Claude API key in Settings first."); return; }
  S.busy = true; lock(true); $("#q").value = "";
  S.chat.push({ role: "user", content: text }, { role: "assistant", content: "Thinking…" }); renderChat();
  const history = S.chat.slice(0, -1).map((m, i) => i === 0 ? { role: "user", content: "Answer the team's questions in plain words, short, with numbers. Question: " + m.content } : m);
  try { S.chat[S.chat.length - 1].content = await ask({ key, model: model(), game: g, system: systemPrompt(g, S.snap), messages: history, onStep: t => { S.chat[S.chat.length - 1].content = t; renderChat(); } }) || "(no answer)"; }
  catch (e) { S.chat[S.chat.length - 1].content = msg(e); }
  renderChat(); S.busy = false; lock(false);
}

/* ---------------- drawing ---------------- */
function draw() {
  const sv = $("#chart"), d = (S.snap && S.snap.daily) || []; if (!d.length || !sv.clientWidth) { sv.innerHTML = ""; return; }
  const W = sv.clientWidth, H = sv.clientHeight, P = { l: 44, r: 10, t: 12, b: 28 }, w = W - P.l - P.r, h = H - P.t - P.b;
  const max = Math.max(1, ...d.map(r => Math.max(r.dau, r.installs, r.removes))) * 1.1;
  const x = i => P.l + (d.length === 1 ? w / 2 : i * w / (d.length - 1)), y = v => P.t + h - v / max * h, bw = Math.max(2, w / d.length * .5);
  const every = Math.ceil(d.length / Math.max(2, Math.floor(w / 70)));
  let o = [0, .25, .5, .75, 1].map(t => Math.round(max * t)).map(t => `<line x1="${P.l}" x2="${W - P.r}" y1="${y(t)}" y2="${y(t)}" stroke="var(--line)"/><text x="${P.l - 6}" y="${y(t) + 4}" text-anchor="end" font-size="11" fill="var(--mute)">${esc(num(t))}</text>`).join("");
  o += d.map((r, i) => `<rect x="${x(i) - bw / 2}" y="${y(r.installs)}" width="${bw}" height="${P.t + h - y(r.installs)}" fill="#9fd36a" rx="2"><title>${esc(fmtDay(r.d))}: ${esc(num(r.installs))} installs</title></rect>`).join("");
  const line = (k, c, sw) => `<polyline fill="none" stroke="${c}" stroke-width="${sw}" stroke-linejoin="round" points="${d.map((r, i) => x(i) + "," + y(r[k])).join(" ")}"/>`;
  o += line("removes", "var(--coral)", 2) + line("dau", "var(--deep)", 3);
  o += d.map((r, i) => `<circle cx="${x(i)}" cy="${y(r.dau)}" r="3" fill="var(--deep)"><title>${esc(fmtDay(r.d))}: ${esc(num(r.dau))} players, ${esc(num(r.removes))} uninstalls</title></circle>`).join("");
  if (W > 520) o += d.map((r, i) => i % every ? "" : `<text x="${x(i)}" y="${H - 8}" text-anchor="${i === d.length - 1 ? "end" : i === 0 ? "start" : "middle"}" font-size="11" fill="var(--mute)">${esc(fmtDay(r.d))}</text>`).join("");
  sv.innerHTML = o;
}
new ResizeObserver(() => draw()).observe($("#chart"));

function renderBuilds() {
  const s = S.snap, b = s.builds || [];
  if (s.errors.builds) { $("#builds").innerHTML = `<div class="empty">${esc(s.errors.builds)}</div>`; return; }
  const ref = b.find((r, i) => i > 0 && r.installs >= 100);
  const cmp = (v, rv, hi) => v == null || rv == null || Math.abs(v - rv) < Math.abs(rv) * .1 ? "" : (v > rv) === hi ? "good" : "bad";
  const c = (i, k, hi) => i === 0 && ref && b[0].installs >= 100 ? cmp(b[0][k], ref[k], hi) : "";
  $("#builds").innerHTML = `<table><thead><tr><th>Build</th><th>Players</th><th>Installs</th><th>Day 1 back</th><th>Day 3 back</th><th>Day 7 back</th><th>Uninstalled</th><th>Play time</th><th>Ads / player</th><th>Ad $ / install</th><th>First seen</th></tr></thead><tbody>` +
    b.map((r, i) => `<tr class="${i === 0 ? "latest" : ""}"><td>${esc(r.v || "(none)")}${i === 0 ? '<span class="tag">newest</span>' : ""}${r.installs < 100 ? '<span class="tag">small</span>' : ""}</td><td>${esc(num(r.users))}</td><td>${esc(num(r.installs))}</td>` +
      `<td class="${c(i, "d1", true)}">${esc(pct(r.d1))}</td><td class="${c(i, "d3", true)}">${esc(pct(r.d3))}</td><td class="${c(i, "d7", true)}">${esc(pct(r.d7))}</td><td class="${c(i, "uninstall", false)}">${esc(pct(r.uninstall))}</td>` +
      `<td>${esc(num(r.med_min))}m</td><td>${esc(num(r.ads))}</td><td>${esc(usd(r.rev_install))}</td><td>${esc(r.first_seen)}</td></tr>`).join("") + `</tbody></table>`;
  const opts = b.map(r => `<option>${esc(r.v)}</option>`).join("");
  $("#vA").innerHTML = opts; $("#vB").innerHTML = opts;
  if (s.vA) $("#vA").value = s.vA;
  if (s.vB) $("#vB").value = s.vB;
}
function renderShifts() {
  const s = S.snap, r = s.shifts;
  if (s.errors.shifts) { $("#shiftSub").textContent = ""; $("#shifts").innerHTML = `<div class="empty">${esc(s.errors.shifts)}</div>`; return; }
  if (!r || !r.length) { $("#shiftSub").textContent = "Needs two builds with players in this period."; $("#shifts").innerHTML = ""; return; }
  const na = r[0].na, nb = r[0].nb;
  $("#shiftSub").textContent = `Share of each build’s active players who sent the event. ${s.vA}: ${num(na)} players, ${s.vB}: ${num(nb)} players.` + (na < 100 ? ` ${s.vA} is still small, so treat changes as hints.` : "");
  $("#shifts").innerHTML = `<table><thead><tr><th>Event</th><th>${esc(s.vB)}</th><th>${esc(s.vA)}</th><th>Change</th><th>Per player ${esc(s.vB)}</th><th>Per player ${esc(s.vA)}</th></tr></thead><tbody>` +
    r.map(x => `<tr><td>${esc(x.name)}${x.kind ? `<span class="tag">${x.kind === "new" ? "new in " + esc(s.vA) : "missing in " + esc(s.vA)}</span>` : ""}</td><td>${esc(pct(x.sb))}</td><td>${esc(pct(x.sa))}</td><td class="${Math.abs(x.d) < .03 ? "" : x.d > 0 ? "good" : "bad"}">${x.d > 0 ? "+" : ""}${esc((x.d * 100).toFixed(1))} pts</td><td>${esc(num(x.pb))}</td><td>${esc(num(x.pa))}</td></tr>`).join("") + `</tbody></table>`;
}
function renderHealth() {
  const s = S.snap, h = (s.health || [])[0];
  if (!h) { $("#health").innerHTML = `<li><span class="dot d-warn"></span><span>${esc(s.errors.health || "No health data.")}</span></li>`; return; }
  const lag = h.last_day ? Math.round((new Date() - new Date(+h.last_day.slice(0, 4), +h.last_day.slice(4, 6) - 1, +h.last_day.slice(6, 8))) / 864e5) : 99;
  const c = [
    [lag <= 2 ? "ok" : "bad", lag <= 2 ? `Data is current: last export ${fmtDay(h.last_day)}.` : `No new export since ${fmtDay(h.last_day)}. Check the BigQuery link in Firebase.`],
    [h.max_names_player > 500 ? "bad" : h.names > 300 ? "warn" : "ok", `${num(h.names)} different event names. Firebase drops new kinds of events once one player has sent more than 500. Most from one player: ${num(h.max_names_player)}${h.near_limit ? `; ${num(h.near_limit)} players are at 400 or more` : ""}.`],
    [h.error_events ? "bad" : "ok", h.error_events ? `${num(h.error_events)} events carry firebase_error: Firebase rejected names or parameters.` : "No Firebase logging errors."],
    [h.debug_events ? "warn" : "ok", h.debug_events ? `${num(h.debug_events)} test-device events (debug mode) found. They are left out of every number here.` : "No test-device events mixed in."],
    [h.no_version ? "warn" : "ok", h.no_version ? `${num(h.no_version)} events have no app version.` : "Every event has an app version."],
    ["ok", `${num(h.events)} events from ${num(h.users)} players on ${h.platforms || "–"}.`]];
  $("#health").innerHTML = c.map(x => `<li><span class="dot d-${x[0]}"></span><span>${esc(x[1])}</span></li>`).join("");
}
function renderCrashes() {
  const s = S.snap, g = game();
  if (!g.crash) { $("#crashes").innerHTML = `<p class="sub">Not connected. Turn on the Crashlytics export in Firebase → Project settings → Integrations → BigQuery, then add its table in Game settings. Data appears after a day.</p>`; return; }
  if (s.errors.crashBy) { $("#crashes").innerHTML = `<div class="empty">${esc(s.errors.crashBy)}</div>`; return; }
  const users = Object.fromEntries((s.builds || []).map(b => [b.v, b.users]));
  $("#crashes").innerHTML = `<div class="scroll"><table><thead><tr><th>Build</th><th>Crashes</th><th>Players hit</th><th>Share of players</th></tr></thead><tbody>` +
    (s.crashBy || []).map(r => `<tr><td>${esc(r.v)}</td><td>${esc(num(r.crashes))}</td><td>${esc(num(r.crash_users))}</td><td>${esc(users[r.v] ? pct(r.crash_users / users[r.v]) : "–")}</td></tr>`).join("") + `</tbody></table></div>` +
    ((s.crashTop || []).length ? `<h3 style="margin-top:16px">Top crashes</h3><ul class="checks">${s.crashTop.map(r => `<li><span class="dot d-bad"></span><span>${esc(r.title)} <span class="tag">${esc(r.v)} · ${esc(num(r.users))} players</span></span></li>`).join("")}</ul>` : "");
}
function renderReport() {
  const r = S.rep, box = $("#report");
  $("#repPick").innerHTML = S.reports.length ? S.reports.map((x, i) => `<option value="${i}">${esc(new Date(x.created).toLocaleString())}</option>`).join("") : "<option>No saved reports</option>";
  if (r) { const i = S.reports.findIndex(x => x.created === r.created); if (i >= 0) $("#repPick").value = String(i); }
  if (game() && !$("#vGame").classList.contains("hide")) $("#verdict").innerHTML = r ? `<span class="pill p-${esc(["healthy", "watch", "problem"].includes(r.verdict) ? r.verdict : "watch")}">${esc(r.verdict || "watch")}</span>${esc(r.headline || "")}` : "No report yet. Fetch data, then press Analyze with Claude.";
  if (!r) { box.innerHTML = `<div class="empty">Press <b>Analyze with Claude</b> for a report on the newest build, the biggest problems and what to change. Reports are saved for the whole team.</div>`; return; }
  if (r.raw) { box.innerHTML = `<div class="msg ai">${esc(r.raw)}</div>`; return; }
  const L = (a, f) => (Array.isArray(a) ? a : []).map(f).join("");
  box.innerHTML = `<p class="sub">Last ${esc(r.days)} days · ${esc(new Date(r.created).toLocaleString())}${r.vA ? " · " + esc(r.vA) + " vs " + esc(r.vB) : ""}${r.by ? " · by " + esc(r.by) : ""}</p>` +
    (r.latest_build ? `<h3>Newest build ${esc(r.latest_build.version || "")}</h3><p>${esc(r.latest_build.summary || "")}</p>` : "") +
    (r.issues && r.issues.length ? `<h3 style="margin-top:18px">Issues</h3>` + L(r.issues, x => `<div class="issue ${x.severity === "major" ? "major" : ""}"><b>${x.severity === "major" ? "Major · " : ""}${esc(x.title)}</b><p>${esc(x.evidence)}</p><p class="fix">Fix: ${esc(x.fix)}</p></div>`) : "") +
    (r.suggestions && r.suggestions.length ? `<h3 style="margin-top:18px">Suggested updates</h3>` + L(r.suggestions, x => `<div class="issue sugg"><b>${esc(x.title)}</b><p>${esc(x.why)}</p><p class="fix">${esc(x.how)}</p></div>`) : "") +
    (r.good_news && r.good_news.length ? `<h3 style="margin-top:18px">Going well</h3><ul>${L(r.good_news, x => `<li>${esc(x)}</li>`)}</ul>` : "") +
    (r.data_fixes && r.data_fixes.length ? `<h3 style="margin-top:18px">Fix the tracking</h3><ul>${L(r.data_fixes, x => `<li>${esc(x)}</li>`)}</ul>` : "");
}
function reportText(r) {
  if (!r) return ""; if (r.raw) return r.raw;
  const L = a => Array.isArray(a) ? a : [];
  return [`${game().name} · ${(r.verdict || "").toUpperCase()}: ${r.headline || ""}`, r.latest_build ? `Newest build ${r.latest_build.version}: ${r.latest_build.summary}` : "",
    "Issues:", ...L(r.issues).map(x => `- ${x.severity === "major" ? "[MAJOR] " : ""}${x.title}: ${x.evidence} Fix: ${x.fix}`),
    "Suggested updates:", ...L(r.suggestions).map(x => `- ${x.title}: ${x.why} ${x.how}`),
    ...(L(r.data_fixes).length ? ["Tracking fixes:", ...L(r.data_fixes).map(x => "- " + x)] : [])].filter(Boolean).join("\n");
}
function renderChat() {
  const g = game(), c = $("#chat");
  c.innerHTML = S.chat.map(m => `<div class="msg ${m.role === "user" ? "me" : "ai"}">${esc(m.content)}</div>`).join("") || `<div class="empty">Ask anything about ${esc(g ? g.name : "this game")}: a level, a build, ads, a country.</div>`;
  c.scrollTop = c.scrollHeight;
  $("#sugg").innerHTML = S.chat.length ? "" : ["Is the newest build worse than the one before?", "Where do new players quit in their first session?", "Which levels or days are too hard?", "Which ad formats earn the most per player?"].map(t => `<button type="button">${esc(t)}</button>`).join("");
}

/* ---------------- game setup ---------------- */
function fillSetup(g) {
  $("#setupTitle").textContent = g ? "Settings for " + g.name : "Add a game";
  $("#fName").value = g ? g.name : ""; $("#fProject").value = g ? g.project : ""; $("#fDataset").value = g ? g.dataset : "";
  $("#fCrash").value = g ? g.crash || "" : ""; $("#fNotes").value = g ? g.notes || "" : "";
  $("#bDelete").classList.toggle("hide", !g || !isAdmin()); $("#bDelete").textContent = "Delete game";
  $("#setupErr").textContent = ""; $("#dsPicks").innerHTML = ""; $("#crPicks").innerHTML = "";
  $("#setup").dataset.editing = g ? g.id : ""; $("#bCancel").href = g ? "#game-" + g.id : "#";
}
async function saveGame(ev) {
  ev.preventDefault();
  const g = { name: $("#fName").value.trim(), project: $("#fProject").value.trim(), dataset: $("#fDataset").value.trim(), crash: $("#fCrash").value.trim(), notes: $("#fNotes").value.trim() };
  const err = $("#setupErr");
  if (!ok.project.test(g.project)) return err.textContent = "That doesn’t look like a Google Cloud project ID (lowercase letters, digits and dashes).";
  if (!ok.dataset.test(g.dataset)) return err.textContent = "The dataset name can only have letters, digits and underscores.";
  if (g.crash && !ok.table.test(g.crash)) return err.textContent = "Write the Crashlytics table as dataset.table.";
  const editing = $("#setup").dataset.editing, old = S.games.find(x => x.id === editing);
  const id = editing || (g.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "game") + "-" + Math.random().toString(36).slice(2, 7);
  try {
    await store.saveGame(id, { ...g, created: old ? old.created : Date.now(), createdBy: old ? old.createdBy || "" : S.user.email });
    location.hash = "game-" + id;
    if (!old || old.project !== g.project || old.dataset !== g.dataset) setTimeout(fetchAll, 300);
  } catch (e) { err.textContent = "Couldn’t save: " + msg(e); }
}
async function find(kind) {
  const p = $("#fProject").value.trim(), box = kind === "ds" ? $("#dsPicks") : $("#crPicks");
  if (!ok.project.test(p)) return $("#setupErr").textContent = "Fill in the project ID first.";
  box.textContent = "Looking…";
  try {
    const ids = await listDatasets(p);
    let list = kind === "ds" ? ids.filter(x => /^analytics_/.test(x)) : [];
    if (kind === "cr") for (const ds of ids.filter(x => /crashlytics/.test(x))) list = list.concat((await listTables(p, ds)).filter(t => !/REALTIME/.test(t)).map(t => ds + "." + t));
    box.innerHTML = list.length ? list.map(x => `<button type="button" data-pick="${kind}" data-v="${esc(x)}">${esc(x)}</button>`).join("")
      : `<span class="sub">${kind === "ds" ? "No analytics_ dataset. Turn on the BigQuery link in Firebase." : "No Crashlytics export found yet."} Found: ${esc(ids.join(", ") || "nothing")}</span>`;
  } catch (e) { box.textContent = msg(e); }
}

/* ---------------- team ---------------- */
function renderTeam() {
  const admin = isAdmin();
  $("#addMember").classList.toggle("hide", !admin);
  const projects = [...new Set(S.games.map(g => g.project))];
  $("#mProjects").innerHTML = projects.length ? projects.map(p => `<label><input type="checkbox" value="${esc(p)}" checked>${esc(p)} <span class="tag">${esc(S.games.filter(g => g.project === p).map(g => g.name).join(", "))}</span></label>`).join("") : `<span class="sub">No games yet.</span>`;
  const owners = ownerEmails.map(e => ({ email: e.toLowerCase(), role: "owner", addedBy: "config.js" }));
  const rows = [...owners, ...S.members.filter(m => !owners.some(o => o.email === m.email))];
  $("#members").innerHTML = rows.map(m => `<tr><td>${esc(m.email)}</td><td>${esc(m.role)}</td><td>${esc(m.addedBy || "")}</td><td>${admin && m.role !== "owner" && m.email !== S.user.email.toLowerCase() ? `<button class="btn danger" data-remove="${esc(m.email)}">Remove</button>` : ""}</td></tr>`).join("");
}
async function addMember(ev) {
  ev.preventDefault();
  const email = $("#mEmail").value.trim().toLowerCase(), role = $("#mRole").value, err = $("#teamErr");
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return err.textContent = "Enter a valid email.";
  err.textContent = "";
  try { await store.addMember(email, role, S.user.email); } catch (e) { return err.textContent = "Couldn’t add: " + msg(e); }
  const projects = [...document.querySelectorAll("#mProjects input:checked")].map(i => i.value);
  const fails = [];
  for (const p of projects) { status("Giving " + email + " BigQuery access to " + p + "…", true); try { await setBigQueryAccess(p, email, true); } catch (e) { fails.push(p + ": " + msg(e)); } }
  status(""); $("#mEmail").value = "";
  err.textContent = fails.length ? "Added to the team, but BigQuery access failed for " + fails.join(" · ") : "";
  if (!fails.length) status(email + " added" + (projects.length ? " with BigQuery access to " + projects.join(", ") : "") + ". Send them this page’s link.");
}
async function removeMember(email, btn) {
  if (btn.textContent !== "Click again") { btn.textContent = "Click again"; return; }
  try {
    await store.removeMember(email);
    const projects = [...new Set(S.games.map(g => g.project))], fails = [];
    for (const p of projects) { status("Removing BigQuery access on " + p + "…", true); try { await setBigQueryAccess(p, email, false); } catch (e) { fails.push(p); } }
    status(email + " removed." + (fails.length ? " Couldn’t remove BigQuery access on " + fails.join(", ") + "; do it in Google Cloud IAM." : ""));
  } catch (e) { status("Couldn’t remove: " + msg(e)); }
}

/* ---------------- settings ---------------- */
async function renderSettings() {
  $("#sKey").value = lsGet("gl.key");
  $("#sModel").innerHTML = models.map(m => `<option ${m === model() ? "selected" : ""}>${esc(m)}</option>`).join("");
  $("#bTeamKey").classList.toggle("hide", !isAdmin());
  const tk = await store.teamKey(); teamKeyCache = tk;
  $("#teamKeyNote").textContent = tk ? (lsGet("gl.key") ? "A team key is also set; this browser uses your own key." : "Using the key an admin shared with the team. Add your own to use it instead.") : "No team key is shared yet. Each person can add their own, or an admin can share one.";
}

/* ---------------- events ---------------- */
document.addEventListener("click", e => {
  const t = e.target.closest("button"); if (!t) return;
  if (t.dataset.act === "signout") store.signOutNow();
  else if (t.dataset.pick) $(t.dataset.pick === "ds" ? "#fDataset" : "#fCrash").value = t.dataset.v;
  else if (t.dataset.remove) removeMember(t.dataset.remove, t);
  else if (t.parentElement && t.parentElement.id === "sugg") chat(t.textContent);
});
$("#bSignin").onclick = async () => { $("#signinErr").textContent = ""; try { await store.signIn(); } catch (e) { $("#signinErr").textContent = msg(e); } };
$("#bFetch").onclick = fetchAll; $("#bAnalyze").onclick = analyze; $("#bCompare").onclick = compare;
$("#bFind").onclick = () => find("ds"); $("#bFindCrash").onclick = () => find("cr");
$("#setup").addEventListener("submit", saveGame);
$("#addMember").addEventListener("submit", addMember);
$("#askForm").addEventListener("submit", e => { e.preventDefault(); chat($("#q").value); });
$("#q").addEventListener("keydown", e => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); chat($("#q").value); } });
$("#repPick").onchange = () => { S.rep = S.reports[+$("#repPick").value] || S.rep; renderReport(); };
$("#bCopy").onclick = async () => { try { await navigator.clipboard.writeText(reportText(S.rep)); status("Report copied. Paste it in Slack or anywhere."); } catch (e) { status("Copy was blocked by the browser."); } };
$("#settingsForm").addEventListener("submit", e => { e.preventDefault(); lsSet("gl.key", $("#sKey").value.trim()); lsSet("gl.model", $("#sModel").value); $("#settingsMsg").textContent = "Saved in this browser."; renderSettings(); });
$("#bTeamKey").onclick = async () => { const k = $("#sKey").value.trim(); if (!k) return $("#settingsMsg").textContent = "Paste a key first.";
  try { await store.setTeamKey(k); teamKeyCache = k; $("#settingsMsg").textContent = "Shared. Everyone on the team can now use Claude without their own key (they can also read it)."; } catch (e) { $("#settingsMsg").textContent = msg(e); } };
$("#bDelete").onclick = async () => {
  const b = $("#bDelete"), g = game(); if (!g) return;
  if (b.textContent !== "Click again to delete") { b.textContent = "Click again to delete"; return; }
  try { await store.deleteGame(g.id); S.gid = null; location.hash = ""; } catch (e) { $("#setupErr").textContent = "Couldn’t delete: " + msg(e); }
};

/* ---------------- start ---------------- */
store.onUser(async u => {
  for (const k of ["games", "members"]) if (S.un[k]) { S.un[k](); S.un[k] = null; }
  S.user = u; S.role = null; S.games = []; S.members = [];
  if (!u) { setHead("Game analytics, read by Claude", ""); renderRail(""); status(""); return route(); }
  status("Checking your access…", true);
  try { S.role = await store.myRole(u.email); } catch (e) { S.role = null; }
  status("");
  if (!S.role) { $("#noAccessText").textContent = `${u.email} isn’t on the team. Ask an admin to add this email on the Team page, then reload.`; setHead("No access", ""); renderRail(""); return route(); }
  S.un.games = store.watchGames(list => { S.games = list; route(); }, e => status("Games can’t be loaded: " + msg(e)));
  S.un.members = store.watchMembers(list => { S.members = list; if (location.hash === "#team") renderTeam(); }, () => {});
});
