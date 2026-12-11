// Standings + Playoffs for the Live tab, laid out like the NBA app's standings (dense table, no banners).
//
//   mountStandings(el)  Conference | League | Division | Emirates NBA Cup (Group Play | Knockout Bracket) | Playoffs (bracket)
//   Playoffs tab: bracket only, Official Bracket (TBD until seeds lock) | Live Playoff Bracket (projected
//                 from today's standings); real series take over automatically once the postseason starts.
//
// Data: GET /api/standings-hub (ESPN standings + scoreboard days), shared by both views and refreshed every 60s.
// Clinch codes appear only when ESPN reports one (service/standings-hub.js maps them to the NBA app's letters).
import { teamLogo, esc } from "./avatar.js";
import { conferenceTables, leagueTable, divisionTables, CLINCH_LEGEND } from "../service/standings-hub.js";

/* ---------------- shared data (one fetch for both views) ---------------- */
let cache = { at: 0, data: null, p: null };
function hub(force = false) {
  if (!force && cache.data && Date.now() - cache.at < 30e3) return Promise.resolve(cache.data);
  return (cache.p ||= fetch("/api/standings-hub").then((r) => { if (!r.ok) throw new Error(`Standings ${r.status}`); return r.json(); })
    .then((j) => { cache = { at: Date.now(), data: j.data, p: null }; return j.data; })
    .catch((e) => { cache.p = null; throw e; }));
}
function poll(el, paint, onError) {
  let alive = true, timer = 0;
  const tick = async (force) => {
    try { const d = await hub(force); if (alive) paint(d); }
    catch (err) { if (alive && !cache.data) el.innerHTML = `<div class="empty">Standings couldn't load. Try again shortly.</div>`; onError?.(err); }
    if (alive) timer = setTimeout(() => tick(true), 60e3);
  };
  tick(false);
  return () => { alive = false; clearTimeout(timer); };
}
const pref = { get: (k, d) => { try { return localStorage.getItem(k) || d; } catch { return d; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch {} } };

const logo = (t, size = "1.5rem") => (t && t.abbr && t.abbr !== "TBD" ? teamLogo(t, { size }) : `<span class="po-ghost" style="width:${size};height:${size}" aria-hidden="true"></span>`);
const when = (iso) => { try { return new Date(iso).toLocaleString([], { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }); } catch { return ""; } };
const day = (iso) => { try { return new Date(iso).toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" }); } catch { return ""; } };
const signed = (n) => (n > 0 ? `+${n}` : String(n));
const strk = (s) => `<span class="st-c st-strk ${/^W/.test(s) ? "w" : /^L/.test(s) ? "l" : ""}">${esc(s || "–")}</span>`;
const statusLine = (g) => g.state === "in" ? `<span class="po-live"><i></i>${esc(g.detail || "Live")}</span>` : g.state === "post" ? esc(g.detail || "Final") : /TBD/i.test(g.detail || "") ? `${esc(day(g.date))} · Time TBD` : esc(when(g.date));
const segHtml = (id, items, cur, label) => `<div class="seg st-seg" role="tablist" aria-label="${label}" data-seg="${id}" style="--n:${items.length}">
  <span class="thumb" style="transform:translateX(${Math.max(0, items.findIndex(([k]) => k === cur)) * 100}%)"></span>
  ${items.map(([k, t]) => `<button type="button" role="tab" data-k="${k}" aria-pressed="${k === cur}" aria-selected="${k === cur}">${t}</button>`).join("")}</div>`;

/* ================= STANDINGS ================= */
const TABS = [["conf", "Conference"], ["league", "League"], ["div", "Division"], ["cup", "Emirates NBA Cup"], ["playoffs", "Playoffs"]];
const CUP_VIEWS = [["groups", "Group Play"], ["bracket", "Knockout Bracket"]];

function teamCell(r) {
  return `<span class="st-team" data-team-hub="${esc(r.abbr)}" role="button" tabindex="0" aria-label="${esc(r.team?.displayName || r.abbr)}">
    <span class="st-rank">${r.rank}</span>${teamLogo(r.team || { abbr: r.abbr }, { size: "1.5rem" })}<b>${esc(r.abbr)}</b>${r.clinch ? `<small class="st-clinch">- ${esc(r.clinch)}</small>` : ""}</span>`;
}
function table(sec, { cuts = false } = {}) {
  const rows = sec.rows.map((r) => `<div class="st-row${cuts && r.rank === 6 ? " cut-pi" : ""}${cuts && r.rank === 10 ? " cut-end" : ""}">${teamCell(r)}
    <span class="st-c">${r.wins}</span><span class="st-c">${r.losses}</span><span class="st-c">${esc(r.pct)}</span><span class="st-c">${esc(r.gb)}</span>${strk(r.streak)}</div>`).join("");
  return `<section class="st-sec" aria-label="${esc(sec.title)}"><div class="st-head"><span class="st-h">${esc(sec.title)}</span><span class="st-c">W</span><span class="st-c">L</span><span class="st-c">PCT</span><span class="st-c">GB</span><span class="st-c">STRK</span></div>${rows}</section>`;
}
const legend = (cuts) => `<footer class="st-legend">${cuts ? `<p class="st-cutkey"><span class="k dash"></span>Play-In Tournament start (after #6) <span class="k solid"></span>Play-In Tournament end (after #10)</p>` : ""}
  <dl>${CLINCH_LEGEND.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join("")}</dl>
  <p>Clinch letters appear as soon as ESPN reports them. Records, PCT, GB and streaks update live with every final.</p></footer>`;

function cupGroups(d) {
  const cup = d.cup;
  if (!cup?.groups?.length) return `<div class="empty">Emirates NBA Cup group play hasn't started yet.</div>`;
  const secs = cup.groups.map((g) => `<section class="st-sec cup"><div class="st-head cup"><span class="st-h">${esc(g.name.toUpperCase())}<small>${g.complete ? "Final" : `${g.played}/${g.scheduled}`}</small></span><span class="st-c">W</span><span class="st-c">L</span><span class="st-c">PCT</span><span class="st-c">GB</span><span class="st-c">DIFF</span><span class="st-c">STRK</span></div>
    ${g.teams.map((t) => `<div class="st-row cup${t.groupWinner ? " lead" : t.wildCard ? " wc" : ""}"><span class="st-team" data-team-hub="${esc(t.abbr)}" role="button" tabindex="0"><span class="st-rank">${t.rank}</span>${logo(t)}<b>${esc(t.abbr)}</b>${t.groupWinner ? `<small class="st-tag lead">${cup.groupPlayComplete ? "Winner" : "1st"}</small>` : t.wildCard ? `<small class="st-tag wc">WC</small>` : ""}</span>
      <span class="st-c">${t.w}</span><span class="st-c">${t.l}</span><span class="st-c">${esc(t.pct || "")}</span><span class="st-c">${esc(t.gb || "-")}</span><span class="st-c ${t.diff > 0 ? "pos" : t.diff < 0 ? "neg" : ""}">${signed(t.diff)}</span>${strk(t.streak)}</div>`).join("")}</section>`).join("");
  return `${secs}<footer class="st-legend"><p><span class="st-tag lead">Winner</span> Green stripe: group winner · <span class="st-tag wc">WC</span> Amber stripe: wild card (best second-place record in each conference). Ties: record, head-to-head, point differential, points scored.</p></footer>`;
}
function koCard(g, seeds, head) {
  const side = (s) => s && s.abbr !== "TBD"
    ? `<div class="po-tm${g.state === "post" ? (s.winner ? " won" : " lost") : ""}"><span class="po-seed">${seeds[s.abbr] ?? ""}</span>${logo(s, "1.4rem")}<b>${esc(s.abbr)}</b><span class="po-sc">${g.state === "pre" ? "" : s.score ?? ""}</span></div>`
    : `<div class="po-tm tbd"><span class="po-seed"></span>${logo(null, "1.4rem")}<b>TBD</b></div>`;
  if (g && g.home?.abbr === "TBD" && g.away?.abbr === "TBD") return `<div class="po-card tbd">${head ? `<div class="po-mh">${head}</div>` : ""}${side(null)}${side(null)}<p class="po-mf">${statusLine(g)}</p></div>`;
  if (!g) return `<div class="po-card tbd">${head ? `<div class="po-mh">${head}</div>` : ""}${side(null)}${side(null)}<p class="po-mf">To Be Determined</p></div>`;
  return `<button type="button" class="po-card${g.state === "in" ? " live" : ""}" data-game="${esc(g.id)}" aria-label="Box score">${head ? `<div class="po-mh">${head}</div>` : ""}${side(g.away)}${side(g.home)}<p class="po-mf">${statusLine(g)} <span class="po-go">Box score ›</span></p></button>`;
}
function cupBracket(d) {
  const cup = d.cup; if (!cup) return `<div class="empty">The Emirates NBA Cup knockouts haven't been scheduled yet.</div>`;
  const seeds = cup.seeds || {}, { qf, sf, final } = cup.knockout;
  const confOf = new Map(); for (const g of cup.groups) for (const t of g.teams) confOf.set(t.abbr, g.conf);
  const cOf = (g) => confOf.get(g.home.abbr) || confOf.get(g.away.abbr) || "";
  const minSeed = (g) => Math.min(seeds[g.home.abbr] ?? 9, seeds[g.away.abbr] ?? 9);
  const qfs = (c) => { const l = qf.filter((g) => cOf(g) === c).sort((a, b) => minSeed(a) - minSeed(b)); return [l[0] || null, l[1] || null]; };
  const sfOf = (c) => sf.find((g) => cOf(g) === c) || null;
  const col = (title, cards) => `<div class="po-col"><h4>${title}</h4><div class="po-stack">${cards.join("")}</div></div>`;
  return `<p class="st-note">Single elimination. Quarterfinals at the higher seed; Semifinals and the Championship in Las Vegas. Tap a game for its box score.</p>
    <div class="po-scroll"><div class="po-bracket cup">
      ${col("Quarterfinals", ["East", "West"].flatMap((c) => qfs(c).map((g, i) => koCard(g, seeds, `${c} · ${i ? "2 vs 3" : "1 vs 4"}`))))}
      ${col("Semifinals · Las Vegas", ["East", "West"].map((c) => koCard(sfOf(c), seeds, c)))}
      ${col("Championship · Las Vegas", [koCard(final, seeds, "Emirates NBA Cup Final")])}
    </div></div>`;
}

export function mountStandings(el, { onError, onGame, tab } = {}) {
  const st = { tab: tab || pref.get("htx:stTab", "conf"), cup: pref.get("htx:stCup", "groups"), po: pref.get("htx:poMode", "official") };
  if (!PO_MODES.some(([k]) => k === st.po)) st.po = "official";
  if (!TABS.some(([k]) => k === st.tab)) st.tab = "conf";
  let data = null;
  function paint(d = data) {
    data = d; if (!d) { el.innerHTML = `<div class="skeleton"></div>`; return; }
    const confs = d.regular?.conferences || [];
    let body;
    if (st.tab === "playoffs") body = playoffsBody(d, st.po);
    else if (st.tab === "cup") body = `${segHtml("cup", CUP_VIEWS, st.cup, "NBA Cup view")}${st.cup === "bracket" ? cupBracket(d) : cupGroups(d)}`;
    else if (!confs.length) body = `<div class="empty">Standings aren't available right now.</div>`;
    else if (st.tab === "conf") body = conferenceTables(confs).map((s) => table(s, { cuts: true })).join("") + legend(true);
    else if (st.tab === "league") body = leagueTable(confs).map((s) => table(s)).join("") + legend(false);
    else body = divisionTables(confs).map((s) => table(s)).join("") + legend(false);
    el.innerHTML = `<nav class="st-tabs" role="tablist" aria-label="Standings view">${TABS.map(([k, t]) => `<button type="button" role="tab" data-tab="${k}" aria-selected="${k === st.tab}">${t}</button>`).join("")}</nav>
      <div class="st-body${st.tab === "playoffs" ? " st-po" : ""}">${body}</div><p class="st-asof">${esc(d.season)} · updated ${new Date(d.asOf || Date.now()).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</p>`;
    // the tab row scrolls on narrow phones: keep the chosen tab in view, and fade the edge while more tabs sit off to the right
    const nav = el.querySelector(".st-tabs"), on = nav?.querySelector('[aria-selected="true"]');
    if (nav) {
      nav.scrollLeft = scrollX0;
      if (on) { const r = on.getBoundingClientRect(), nr = nav.getBoundingClientRect();
        if (r.right > nr.right - 8) nav.scrollLeft += r.right - nr.right + 24; else if (r.left < nr.left) nav.scrollLeft -= nr.left - r.left + 8; }
      const fade = () => nav.classList.toggle("more", nav.scrollLeft + nav.clientWidth < nav.scrollWidth - 4);
      fade(); nav.addEventListener("scroll", () => { scrollX0 = nav.scrollLeft; fade(); }, { passive: true });
    }
  }
  let scrollX0 = 0;
  el.addEventListener("click", (e) => {
    const t = e.target.closest("[data-tab]"); if (t) { st.tab = t.dataset.tab; pref.set("htx:stTab", st.tab); return paint(); }
    const s = e.target.closest('[data-seg="cup"] button'); if (s) { st.cup = s.dataset.k; pref.set("htx:stCup", st.cup); return paint(); }
    const po = e.target.closest('[data-seg="po"] button'); if (po) { st.po = po.dataset.k; pref.set("htx:poMode", st.po); return paint(); }
    const g = e.target.closest("[data-game]"); if (g) onGame?.(g.dataset.game);
  });
  paint(null);
  const bar = document.getElementById("bar");                // section headers stick just under the app bar
  el.style.setProperty("--st-stick", `${bar?.offsetHeight || 0}px`);
  return poll(el, paint, onError);
}

/* ================= PLAYOFFS (bracket only) ================= */
const PO_MODES = [["official", "Official Bracket"], ["live", "Live Playoff Bracket"]];
const R1 = [[1, 8], [4, 5], [3, 6], [2, 7]];
const tbdTeam = (seed = "") => `<div class="po-tm tbd"><span class="po-seed">${seed}</span>${logo(null, "1.4rem")}<b>TBD</b></div>`;
const seedRow = (t, seed, extra = "") => t ? `<div class="po-tm"><span class="po-seed">${seed ?? t.seed}</span>${logo(t, "1.4rem")}<b>${esc(t.abbr)}</b><span class="po-rec">${t.w}-${t.l}</span>${extra}</div>` : tbdTeam(seed);
const tbdCard = (head = "", n = 2) => `<div class="po-card tbd">${head ? `<div class="po-mh">${head}</div>` : ""}${tbdTeam()}${n > 1 ? tbdTeam() : ""}<p class="po-mf">To Be Determined</p></div>`;

/** Bracket model for one conference: { playIn: [3 cards], r1: [4], semis: [2], finals: [1] } as HTML. */
function confBracket(conf, d, mode) {
  const p = d.playoffs || {}, seeds = p.seeds?.[conf] || [];
  const at = (n) => seeds[n - 1] || null;
  const real = !!p.real;
  if (!real && mode === "official") {
    return { playIn: ["7 vs 8", "9 vs 10", "For the #8 seed"].map((h) => tbdCard(h)), r1: R1.map(([a, b]) => tbdCard(`${a} vs ${b}`)), semis: [tbdCard(), tbdCard()], finals: [tbdCard("Conference Finals")] };
  }
  if (!real) {   // live projection: Play-In and First Round from today's standings; later rounds stay TBD
    const pi = [[7, 8, "7 vs 8 · winner is #7"], [9, 10, "9 vs 10"]].map(([a, b, h]) => `<div class="po-card proj"><div class="po-mh">${h}</div>${seedRow(at(a), a)}${seedRow(at(b), b)}<p class="po-mf">Projected</p></div>`);
    pi.push(`<div class="po-card tbd"><div class="po-mh">For the #8 seed</div>${tbdTeam()}${tbdTeam()}<p class="po-mf">7/8 loser vs 9/10 winner</p></div>`);
    const r1 = R1.map(([a, b]) => `<div class="po-card proj"><div class="po-mh">${a} vs ${b}${b >= 7 ? " · via Play-In" : ""}</div>${seedRow(at(a), a)}${seedRow(at(b), b)}<p class="po-mf">Projected</p></div>`);
    return { playIn: pi, r1, semis: [tbdCard(), tbdCard()], finals: [tbdCard("Conference Finals")] };
  }
  // real postseason: Play-In games, then series by round
  const seedOf = (abbr) => { const t = seeds.find((x) => x.abbr === abbr); return t ? t.finalSeed ?? t.seed : ""; };
  const piG = (slot) => (p.playIn || []).find((g) => g.conf === conf && g.slot === slot) || null;
  const piCard = (slot, head) => { const g = piG(slot); if (!g) return tbdCard(head);
    const side = (s) => `<div class="po-tm${g.state === "post" ? (s.winner ? " won" : " lost") : ""}"><span class="po-seed">${seedOf(s.abbr)}</span>${logo(s, "1.4rem")}<b>${esc(s.abbr)}</b><span class="po-sc">${g.state === "pre" ? "" : s.score ?? ""}</span></div>`;
    return `<button type="button" class="po-card${g.state === "in" ? " live" : ""}" data-game="${esc(g.id)}"><div class="po-mh">${head}</div>${side(g.away)}${side(g.home)}<p class="po-mf">${statusLine(g)} <span class="po-go">Box score ›</span></p></button>`; };
  const ser = (round) => (p.series || []).filter((s) => s.round === round && s.conf === conf);
  const card = (s, head = "") => { if (!s) return tbdCard(head);
    const done = !!s.winner;
    const row = (t) => `<div class="po-tm${done ? (s.winner === t.abbr ? " won" : " lost") : ""}"><span class="po-seed">${seedOf(t.abbr)}</span>${logo(t, "1.4rem")}<b>${esc(t.abbr)}</b><span class="po-sc">${t.wins}</span></div>`;
    const foot = done ? esc(s.summary || `${s.winner} wins series`) : s.next ? (s.next.state === "in" ? `<span class="po-live"><i></i>Game ${s.gamesPlayed + 1} · ${esc(s.next.detail)}</span>` : `Game ${s.gamesPlayed + 1} · ${esc(when(s.next.date))}`) : esc(s.summary || "Series tied 0-0");
    return `<button type="button" class="po-card${s.next?.state === "in" ? " live" : ""}"${s.gameId ? ` data-game="${esc(s.gameId)}"` : ""}>${head ? `<div class="po-mh">${head}</div>` : ""}${row(s.teams[0])}${row(s.teams[1])}<p class="po-mf">${foot}</p></button>`; };
  const r1s = ser(1), bySeed = (a) => r1s.find((s) => s.teams.some((t) => +seedOf(t.abbr) === a)) || null;
  const semis = ser(2), ORDER = [1, 8, 4, 5, 3, 6, 2, 7];
  const pos = (s) => Math.min(...s.teams.map((t) => { const i = ORDER.indexOf(+seedOf(t.abbr)); return i < 0 ? 9 : i; }));
  semis.sort((a, b) => pos(a) - pos(b));
  return {
    playIn: [piCard("7v8", "7 vs 8"), piCard("9v10", "9 vs 10"), piCard("8th", "For the #8 seed")],
    r1: R1.map(([a, b]) => card(bySeed(a), `${a} vs ${b}`)),
    semis: [card(semis[0] || null), card(semis[1] || null)],
    finals: [card(ser(3)[0] || null, "Conference Finals")],
  };
}
function playoffBracket(d, mode) {
  const p = d.playoffs || {};
  const col = (title, cards) => `<div class="po-col"><h4>${title}</h4><div class="po-stack">${cards.join("")}</div></div>`;
  const conf = (c) => { const b = confBracket(c, d, mode);
    return `<section class="po-conf"><h3>${c === "East" ? "Eastern" : "Western"} Conference</h3><div class="po-scroll"><div class="po-bracket">
      ${col("Play-In", b.playIn)}${col("First Round", b.r1)}${col("Conf. Semifinals", b.semis)}${col("Conf. Finals", b.finals)}</div></div></section>`; };
  const fin = p.real ? (p.series || []).find((s) => s.round === 4) : null;
  const finals = fin ? (() => { const row = (t) => `<div class="po-tm${fin.winner ? (fin.winner === t.abbr ? " won" : " lost") : ""}">${logo(t, "1.4rem")}<b>${esc(t.abbr)}</b><span class="po-sc">${t.wins}</span></div>`;
      return `<button type="button" class="po-card"${fin.gameId ? ` data-game="${esc(fin.gameId)}"` : ""}><div class="po-mh">NBA Finals</div>${row(fin.teams[0])}${row(fin.teams[1])}<p class="po-mf">${esc(fin.summary || (fin.next ? `Game ${fin.gamesPlayed + 1} · ${when(fin.next.date)}` : ""))}</p></button>`; })()
    : tbdCard("NBA Finals");
  return `${conf("East")}${conf("West")}<section class="po-conf po-finals"><h3>NBA Finals</h3>${finals}</section>`;
}
/** Playoffs tab body: mode toggle, status note, bracket. Once real playoff games exist, always the official series. */
function playoffsBody(d, mode) {
  const real = !!d.playoffs?.real;
  const note = real ? `<p class="st-note"><span class="po-badge live"><i></i>Playoffs underway</span> Official series, best-of-7 scores and box scores, live.</p>`
    : mode === "live" ? `<p class="st-note"><span class="po-badge">Projected as of Today</span> Play-In and First Round from the current ${esc(d.season)} standings. Later rounds stay TBD until series are decided.</p>`
    : `<p class="st-note">Matchups appear here once seeding is official. Switch to <b>Live Playoff Bracket</b> for today's projection.</p>`;
  return `<div class="po-top">${segHtml("po", PO_MODES, mode, "Bracket mode")}</div>${note}<div class="po-wrap">${playoffBracket(d, real ? "official" : mode)}</div>`;
}
