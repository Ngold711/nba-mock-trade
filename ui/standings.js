// Standings hub for the Live tab: a collapsed summary card that opens into three competitions
// (Regular Season / NBA Cup / Playoffs), each with a [Standings | Bracket] toggle.
// Data: GET /api/standings-hub (ESPN standings + scoreboard days). The competition is pre-selected
// from the server's calendar phase; the viewer can switch freely.
import { teamLogo, esc } from "./avatar.js";

const MODES = [["regular", "Regular Season"], ["cup", "NBA Cup"], ["playoffs", "Playoffs"]];
const VIEWS = [["table", "Standings"], ["bracket", "Bracket"]];
const PHASE_LABEL = { regular: "Regular Season", cup: "NBA Cup", playoffs: "Playoffs" };

const logo = (t, size = "1.4rem") => (t && t.abbr && t.abbr !== "TBD" ? teamLogo(t, { size }) : `<span class="sh-tbd" style="width:${size};height:${size}"></span>`);
const when = (iso) => { try { return new Date(iso).toLocaleString([], { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }); } catch { return ""; } };
const day = (iso) => { try { return new Date(iso).toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" }); } catch { return ""; } };
const signed = (n) => (n > 0 ? `+${n}` : String(n));
const seg = (id, items, cur, label) => `<div class="seg sh-seg" role="tablist" aria-label="${label}" data-seg="${id}" style="--n:${items.length}">
  <span class="thumb" style="transform:translateX(${Math.max(0, items.findIndex(([k]) => k === cur)) * 100}%)"></span>
  ${items.map(([k, t]) => `<button type="button" role="tab" data-k="${k}" aria-pressed="${k === cur}" aria-selected="${k === cur}">${t}</button>`).join("")}</div>`;
const statusLine = (g) => g.state === "in" ? `<span class="sh-live"><i></i>${esc(g.detail || "Live")}</span>` : g.state === "post" ? esc(g.detail || "Final") : /TBD/i.test(g.detail || "") ? `${esc(day(g.date))} · Time TBD` : esc(when(g.date));

/** Conference of each team from the regular-season standings. */
function confMap(d) {
  const m = new Map();
  for (const c of d.regular?.conferences || []) for (const t of c.teams) m.set(t.team.abbr, /east/i.test(c.name) ? "East" : "West");
  return m;
}

/* ---------------- summary card ---------------- */
function summary(d) {
  const confs = d.regular?.conferences || [];
  const top = confs.map((c) => { const t = [...c.teams].sort((a, b) => (a.seed ?? 99) - (b.seed ?? 99))[0]; return t ? `${/east/i.test(c.name) ? "East" : "West"} #1 ${esc(t.team.abbr)}` : ""; }).filter(Boolean).join(" • ");
  let badge = PHASE_LABEL[d.phase] || "Standings", live = false;
  if (d.phase === "cup" && d.cup) {
    const k = d.cup.knockout, ko = [...k.qf, ...k.sf, ...(k.final ? [k.final] : [])];
    live = ko.some((g) => g.state === "in");
    const done = (l) => l.length > 0 && l.every((g) => g.state === "post");
    badge = k.final?.state === "post" ? "NBA Cup · Champion crowned" : done(k.sf) ? "NBA Cup · Championship" : done(k.qf) ? "NBA Cup · Semifinals" : k.qf.length ? "NBA Cup · Quarterfinals" : "NBA Cup · Group play";
  } else if (d.phase === "playoffs" && d.playoffs?.real) {
    const s = d.playoffs.series; const r = s.length ? Math.max(...s.map((x) => x.round)) : 0;
    badge = r ? `Playoffs · ${["", "First Round", "Conf. Semis", "Conf. Finals", "NBA Finals"][r]}` : "Play-In Tournament";
    live = s.some((x) => x.next?.state === "in");
  }
  return { top, badge, live };
}

/* ---------------- Regular Season ---------------- */
function regularTable(d) {
  const confs = d.regular?.conferences || [];
  if (!confs.length) return `<div class="empty">Standings aren't available right now.</div>`;
  return `<div class="standings">${confs.map((c) => {
    const teams = [...c.teams].sort((a, b) => (a.seed ?? 99) - (b.seed ?? 99));
    const rows = teams.map((t, i) => {
      const seed = t.seed ?? i + 1;
      const line = seed === 7 ? `<tr class="sh-line pi"><td colspan="7"><span>Play-In · 7–10</span></td></tr>` : seed === 11 ? `<tr class="sh-line out"><td colspan="7"><span>Lottery</span></td></tr>` : "";
      const zone = seed <= 6 ? "z-po" : seed <= 10 ? "z-pi" : "z-out";
      return `${line}<tr class="${zone}"><td><div class="who" data-team-hub="${esc(t.team.abbr)}" role="button" tabindex="0"><span class="seed">${seed}</span>${teamLogo(t.team, { size: "1.5rem" })}<span class="nm">${esc(t.team.name || t.team.displayName)}</span><span class="ab">${esc(t.team.abbr)}</span></div></td>
        <td>${t.wins}</td><td>${t.losses}</td><td>${esc(t.pctText)}</td><td>${esc(t.gb)}</td><td>${esc(t.lastTen)}</td><td class="${/^W/.test(t.streak) ? "pos" : /^L/.test(t.streak) ? "neg" : ""}">${esc(t.streak)}</td></tr>`;
    }).join("");
    return `<section class="panel"><h3>${esc(c.name)}</h3><p class="note"><span class="sh-key z-po"></span>Playoffs 1–6 <span class="sh-key z-pi"></span>Play-In 7–10</p>
      <div class="scroll-x"><table class="sh-table sh-reg"><thead><tr><th>Team</th><th>W</th><th>L</th><th>Pct</th><th>GB</th><th>L10</th><th>Strk</th></tr></thead>
      <tbody><tr class="sh-line po"><td colspan="7"><span>Playoffs · 1–6</span></td></tr>${rows}</tbody></table></div></section>`;
  }).join("")}</div>`;
}

const seedTeam = (t, extra = "") => t ? `<div class="sh-tm" data-team-hub="${esc(t.abbr)}" role="button" tabindex="0"><span class="seed">${t.seed}</span>${logo(t)}<b>${esc(t.abbr)}</b><small>${t.w}-${t.l}</small>${extra}</div>` : `<div class="sh-tm tbd"><span class="seed"></span>${logo(null)}<b>TBD</b></div>`;
function projectedBracket(p, { title = "Projected bracket", note = "If the season ended today. Updates with every result." } = {}) {
  if (!p) return `<div class="empty">Bracket isn't available right now.</div>`;
  return `<p class="sh-note"><b>${esc(title)}</b> · ${esc(note)}</p><div class="sh-confs">${["East", "West"].map((k) => {
    const c = p[k]; if (!c) return "";
    return `<section class="panel sh-br"><h3>${k}</h3>
      <h4 class="sh-rnd">Play-In Tournament</h4>
      <div class="sh-grid2">${c.playIn.map((m) => `<div class="sh-match"><div class="sh-mh">${esc(m.label)}</div>${seedTeam(m.a)}${seedTeam(m.b)}<p class="sh-mf">${esc(m.note)}</p></div>`).join("")}</div>
      <h4 class="sh-rnd">First Round</h4>
      <div class="sh-grid2">${c.firstRound.map(([a, b]) => `<div class="sh-match">${seedTeam(a)}${b?.tbd ? `<div class="sh-tm tbd"><span class="seed">${b.seed ?? ""}</span>${logo(null)}<b>${esc(b.tbd)}</b></div>` : seedTeam(b)}</div>`).join("")}</div>
    </section>`;
  }).join("")}</div>`;
}

/* ---------------- NBA Cup ---------------- */
function cupTable(d) {
  const cup = d.cup;
  if (!cup?.groups?.length) return `<div class="empty">NBA Cup group play hasn't started yet.</div>`;
  const groups = cup.groups.map((g) => `<section class="panel sh-cupg"><h3>${esc(g.name)}<small>${g.complete ? "Final" : `${g.played}/${g.scheduled} games`}</small></h3>
    <table class="sh-table"><thead><tr><th>Team</th><th>W-L</th><th>Diff</th><th></th></tr></thead><tbody>
    ${g.teams.map((t) => `<tr class="${t.groupWinner ? "z-po" : t.wildCard ? "z-pi" : ""}"><td><div class="who" data-team-hub="${esc(t.abbr)}" role="button" tabindex="0"><span class="seed">${t.rank}</span>${logo(t, "1.5rem")}<span class="nm">${esc(t.name)}</span></div></td>
      <td>${t.w}-${t.l}</td><td class="${t.diff > 0 ? "pos" : t.diff < 0 ? "neg" : ""}">${signed(t.diff)}</td>
      <td>${t.groupWinner ? `<span class="sh-badge win" title="${cup.groupPlayComplete ? "Group winner" : "Leads group"}">${cup.groupPlayComplete ? "Won group" : "1st"}</span>` : t.wildCard ? `<span class="sh-badge wc">Wild card</span>` : ""}</td></tr>`).join("")}
    </tbody></table></section>`).join("");
  const race = ["East", "West"].map((conf) => {
    const pool = cup.groups.filter((g) => g.conf === conf).flatMap((g) => g.teams.filter((t) => !t.groupWinner)).sort((a, b) => a.wcRank - b.wcRank).slice(0, 4);
    if (!pool.length) return "";
    return `<section class="panel sh-cupg"><h3>${conf} wild card${cup.groupPlayComplete ? "" : " race"}</h3><table class="sh-table"><thead><tr><th>Team</th><th>W-L</th><th>Diff</th><th>PF</th></tr></thead><tbody>
      ${pool.map((t) => `<tr class="${t.wildCard ? "z-pi" : ""}"><td><div class="who" data-team-hub="${esc(t.abbr)}" role="button" tabindex="0"><span class="seed">${t.wcRank}</span>${logo(t, "1.5rem")}<span class="nm">${esc(t.name)}</span></div></td><td>${t.w}-${t.l}</td><td class="${t.diff > 0 ? "pos" : t.diff < 0 ? "neg" : ""}">${signed(t.diff)}</td><td>${t.pf}</td></tr>`).join("")}
    </tbody></table></section>`;
  }).join("");
  return `<p class="sh-note">Group winners and one wild card per conference reach the knockouts. Ties: record, head-to-head (two-team ties), point differential, points scored. Groups come from the group-play schedule; ESPN doesn't publish group letters, so they're numbered within each conference.</p>
    <div class="sh-cupgrid">${groups}</div><div class="sh-confs">${race}</div>`;
}

const koTeam = (s, done, pre = false) => s && s.abbr !== "TBD" ? `<div class="sh-tm${done && s.winner ? " won" : done ? " lost" : ""}" data-team-hub="${esc(s.abbr)}" role="button" tabindex="0">${logo(s)}<b>${esc(s.abbr)}</b><span class="sh-sc">${pre ? "" : s.score ?? ""}</span></div>` : `<div class="sh-tm tbd">${logo(null)}<b>TBD</b></div>`;
const koGame = (g, head = "") => `<div class="sh-match${g?.state === "in" ? " is-live" : ""}">${head ? `<div class="sh-mh">${head}</div>` : ""}${g ? `${koTeam(g.away, g.state === "post", g.state === "pre")}${koTeam(g.home, g.state === "post", g.state === "pre")}<p class="sh-mf">${statusLine(g)}</p>` : `${koTeam(null)}${koTeam(null)}<p class="sh-mf">To be decided</p>`}</div>`;
function cupBracket(d) {
  const cup = d.cup, cm = confMap(d);
  if (!cup) return `<div class="empty">NBA Cup knockouts haven't been scheduled yet.</div>`;
  const { qf, sf, final } = cup.knockout;
  const confOfGame = (g) => cm.get(g.home.abbr !== "TBD" ? g.home.abbr : g.away.abbr) || "";
  const byConf = (list, c) => list.filter((g) => confOfGame(g) === c);
  if (!qf.length) return `<div class="empty">Quarterfinals are set once group play ends${cup.groupPlayComplete ? "" : " — see the group tables for the race"}.</div>`;
  const col = (title, items) => `<div class="sh-col"><h4 class="sh-rnd">${title}</h4>${items.join("")}</div>`;
  const sfFor = (c) => byConf(sf, c)[0] || sf.find((g) => !confOfGame(g) && c === (sf.indexOf(g) === 0 ? "East" : "West")) || null;
  return `<p class="sh-note">Single elimination. Quarterfinals at higher-seeded teams; Semifinals and the Championship in Las Vegas.</p>
  <div class="sh-ko">
    ${col("Quarterfinals", ["East", "West"].flatMap((c) => byConf(qf, c).map((g) => koGame(g, c))))}
    ${col("Semifinals · Las Vegas", ["East", "West"].map((c) => koGame(sfFor(c), c)))}
    ${col("Championship · Las Vegas", [koGame(final, "NBA Cup Final")])}
  </div>`;
}

/* ---------------- Playoffs ---------------- */
function teamSeries(p, abbr) {
  const s = p.series.filter((x) => x.teams.some((t) => t.abbr === abbr)).sort((a, b) => b.round - a.round)[0];
  if (!s) return "";
  const me = s.teams.find((t) => t.abbr === abbr), op = s.teams.find((t) => t.abbr !== abbr);
  const rd = ["", "R1", "Semis", "Conf. Finals", "Finals"][s.round];
  if (s.winner) return s.winner === abbr ? (s.round === 4 ? `Champions ${me.wins}-${op.wins}` : `Won ${rd} ${me.wins}-${op.wins}`) : `Lost ${rd} ${me.wins}-${op.wins}`;
  return `${rd}: ${me.wins === op.wins ? "Tied" : me.wins > op.wins ? "Leads" : "Trails"} ${me.wins}-${op.wins}`;
}
function playoffTable(d, lastBtn) {
  const p = d.playoffs; if (!p?.seeds) return `<div class="empty">Playoff seeds aren't available right now.</div>`;
  const head = p.real ? `<p class="sh-note"><b>${esc(d.season)} postseason</b> · seeds, Play-In results and series records.</p>` : `<p class="sh-note"><b>Projected</b> · the ${esc(d.season)} postseason starts in April. Seeds as of today. ${lastBtn}</p>`;
  const confs = ["East", "West"].map((k) => {
    const seeds = p.seeds[k] || [];
    return `<section class="panel"><h3>${k}</h3><table class="sh-table"><thead><tr><th>Team</th><th>W-L</th><th>${p.real ? "Postseason" : "Path"}</th></tr></thead><tbody>
      ${seeds.map((t) => `${t.seed === 7 ? `<tr class="sh-line pi"><td colspan="3"><span>Play-In · 7–10</span></td></tr>` : ""}<tr class="${t.seed <= 6 ? "z-po" : "z-pi"}"><td><div class="who" data-team-hub="${esc(t.abbr)}" role="button" tabindex="0"><span class="seed">${t.seed}</span>${logo(t, "1.5rem")}<span class="nm">${esc(t.name)}</span></div></td>
        <td>${t.w}-${t.l}</td><td class="sh-path">${esc(p.real ? [t.playIn, teamSeries(p, t.abbr)].filter(Boolean).join(" · ") || (t.seed <= 6 ? "Clinched" : "") : t.seed <= 6 ? "Playoffs" : "Play-In")}</td></tr>`).join("")}
    </tbody></table></section>`;
  }).join("");
  const pi = p.playIn.length ? `<section class="panel sh-br"><h3>Play-In results</h3><div class="sh-grid2">${p.playIn.map((g) => koGame(g, `${esc(g.conf)} · ${esc(g.label)}`)).join("")}</div></section>` : "";
  return `${head}<div class="standings">${confs}</div>${pi}`;
}
function seriesCard(s, seedOf) {
  const done = !!s.winner;
  const row = (t) => `<div class="sh-tm${done && s.winner === t.abbr ? " won" : done ? " lost" : ""}" data-team-hub="${esc(t.abbr)}" role="button" tabindex="0"><span class="seed">${seedOf(t.abbr) ?? ""}</span>${logo(t)}<b>${esc(t.abbr)}</b><span class="sh-sc">${t.wins}</span></div>`;
  const foot = done ? esc(s.summary || `${s.winner} wins series`) : s.next ? (s.next.state === "in" ? `<span class="sh-live"><i></i>Game ${s.gamesPlayed + 1} · ${esc(s.next.detail)}</span>` : `Game ${s.gamesPlayed + 1} · ${esc(when(s.next.date))}`) : esc(s.summary || "Series tied 0-0");
  return `<div class="sh-match${s.next?.state === "in" ? " is-live" : ""}">${row(s.teams[0])}${row(s.teams[1])}<p class="sh-mf">${foot}</p></div>`;
}
function playoffBracket(d, lastBtn) {
  const p = d.playoffs; if (!p) return `<div class="empty">Bracket isn't available right now.</div>`;
  if (!p.real) return projectedBracket(p.projected, { title: "Projected playoff bracket", note: `The ${d.season} postseason starts in April. Seeds as of today.` }) + `<p class="sh-note">${lastBtn}</p>`;
  const seedOf = (abbr) => { for (const k of ["East", "West"]) { const t = (p.seeds[k] || []).find((x) => x.abbr === abbr); if (t) return t.finalSeed ?? t.seed; } return null; };
  const ORDER = [1, 8, 4, 5, 3, 6, 2, 7]; const pos = (s) => Math.min(...s.teams.map((t) => { const i = ORDER.indexOf(seedOf(t.abbr)); return i < 0 ? 9 : i; }));
  const rounds = [1, 2, 3].map((r) => `<div class="sh-col"><h4 class="sh-rnd">${["", "First Round", "Conference Semifinals", "Conference Finals"][r]}</h4>
    ${["East", "West"].map((c) => { const list = p.series.filter((s) => s.round === r && s.conf === c).sort((a, b) => pos(a) - pos(b)); return list.length ? `<div class="sh-sub">${c}</div>${list.map((s) => seriesCard(s, seedOf)).join("")}` : ""; }).join("") || `<p class="sh-mf">Not started</p>`}</div>`).join("");
  const fin = p.series.find((s) => s.round === 4);
  const piCol = p.playIn.length ? `<div class="sh-col"><h4 class="sh-rnd">Play-In</h4>${["East", "West"].map((c) => { const l = p.playIn.filter((g) => g.conf === c); return l.length ? `<div class="sh-sub">${c}</div>${l.map((g) => koGame(g, esc(g.label))).join("")}` : ""; }).join("")}</div>` : "";
  return `<p class="sh-note"><b>${esc(d.season)} postseason</b> · series scores and next game times. ${lastBtn}</p>
    <div class="sh-ko sh-ko5">${piCol}${rounds}<div class="sh-col"><h4 class="sh-rnd">NBA Finals</h4>${fin ? seriesCard(fin, seedOf) : `<div class="sh-match">${koTeam(null)}${koTeam(null)}<p class="sh-mf">To be decided</p></div>`}</div></div>`;
}

/* ---------------- mount ---------------- */
export function mountStandings(el, { onError } = {}) {
  const st = { open: false, mode: null, view: "table", last: false, data: null, lastData: null };
  let timer = 0, alive = true;
  const load = async (last = false) => {
    const r = await fetch(`/api/standings-hub${last ? "?season=last" : ""}`);
    if (!r.ok) throw new Error(`Standings ${r.status}`);
    return (await r.json()).data;
  };
  const cur = () => (st.mode === "playoffs" && st.last ? st.lastData : st.data);
  function render() {
    const d = st.data;
    if (!d) { el.innerHTML = `<button class="sh-card press" type="button" disabled><span class="sh-t">Standings</span><span class="sh-pill">Loading…</span></button>`; return; }
    st.mode ||= d.phase;
    const s = summary(d);
    const card = `<button class="sh-card press" type="button" aria-expanded="${st.open}" aria-controls="shBody" data-act="toggle">
      <span class="sh-t">Standings<small>${esc(d.season)}</small></span>
      <span class="sh-pills"><span class="sh-pill">${s.top || "—"}</span><span class="sh-pill phase${s.live ? " live" : ""}">${s.live ? "<i></i>" : ""}${esc(s.badge)}</span></span>
      <svg class="sh-chev" viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 4.5L6 8l3.5-3.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg></button>`;
    if (!st.open) { el.innerHTML = card; return; }
    const lastBtn = st.mode === "playoffs" ? `<button class="sh-link" type="button" data-act="last">${st.last ? `Back to ${esc(d.season)}` : `View ${Number(d.year) - 2}–${String(Number(d.year) - 1).slice(2)} playoffs`}</button>` : "";
    const v = cur();
    let body;
    if (!v) body = `<div class="skeleton"></div>`;
    else if (st.mode === "regular") body = st.view === "table" ? regularTable(v) : projectedBracket(v.playoffs?.projected || null, {});
    else if (st.mode === "cup") body = st.view === "table" ? cupTable(v) : cupBracket(v);
    else body = st.view === "table" ? playoffTable(v, lastBtn) : playoffBracket(v, lastBtn);
    el.innerHTML = `${card}<div class="sh-body" id="shBody">
      ${seg("mode", MODES, st.mode, "Competition")}
      <div class="sh-sub-row">${seg("view", VIEWS, st.view, "Display")}${st.mode === d.phase && !st.last ? `<span class="sh-auto">Auto-selected for today</span>` : ""}</div>
      <div class="sh-content">${body}</div></div>`;
  }
  el.addEventListener("click", async (e) => {
    const act = e.target.closest("[data-act]")?.dataset.act;
    if (act === "toggle") { st.open = !st.open; render(); return; }
    if (act === "last") {
      st.last = !st.last; render();
      if (st.last && !st.lastData) { try { st.lastData = await load(true); } catch (err) { st.last = false; onError?.(err); } if (alive) render(); }
      return;
    }
    const b = e.target.closest("[data-seg] button"); if (!b) return;
    const which = b.closest("[data-seg]").dataset.seg;
    if (which === "mode") { st.mode = b.dataset.k; if (st.mode !== "playoffs") st.last = false; } else st.view = b.dataset.k;
    render();
  });
  const tick = async () => {
    try { st.data = await load(); if (alive) render(); } catch (err) { if (!st.data) el.innerHTML = `<div class="empty">Standings couldn't load. Pull to refresh or try again shortly.</div>`; onError?.(err); }
    if (alive) timer = setTimeout(tick, 60e3);
  };
  render(); tick();
  return () => { alive = false; clearTimeout(timer); };
}
