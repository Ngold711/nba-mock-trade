// Mini UI previews for the GM Lab and Arcade cards: small, real renders of what each game / simulator looks like inside.
// Real data only: official ESPN headshots (from the live 2K27 ratings feed), today's real HoopGrids headers and the
// viewer's own solved cells, live lottery odds. Nothing here reveals a daily answer (the NBA Wordle grid shows clue
// colors only; Zoom In / Who He Play For? use players from the ratings feed, not today's puzzle).
import { esc } from "./avatar.js";
import { sneakerArt } from "./sneaker-art.js";

const ESPN = { GSW: "gs", NOP: "no", NYK: "ny", SAS: "sa", UTA: "utah", WAS: "wsh" };
export const logoUrl = (code) => `https://a.espncdn.com/i/teamlogos/nba/500/${ESPN[code] || String(code).toLowerCase()}.png`;
export const headUrl = (id) => `https://a.espncdn.com/combiner/i?img=/i/headshots/nba/players/full/${encodeURIComponent(id)}.png&w=96&h=70&scale=crop&cquality=80&location=origin`;
const initials = (n) => String(n || "").split(/\s+/).filter(Boolean).map((w) => w[0]).slice(0, 2).join("").toUpperCase();
/** Round headshot with a team-colored initials monogram underneath (shown if the photo fails). */
export const mini = (p, cls = "pv-face") => `<span class="${cls}" style="--tc:${esc(p.color || "#1B4332")}"><i>${esc(initials(p.name))}</i>${p.id ? `<img src="${esc(p.headshotSmall || headUrl(p.id))}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : ""}</span>`;
const logo = (code, cls = "pv-logo") => `<img class="${cls}" src="${esc(logoUrl(code))}" alt="" loading="lazy" referrerpolicy="no-referrer">`;

let ratingsP = null;
/** Highest-rated players from the live 2K27 feed: [{ id, name, ovr, teamAbbr, headshotSmall }] */
export const topPlayers = () => (ratingsP ||= fetch("/api/2k27-ratings").then((r) => r.json()).then((j) => (j.data?.players || []).filter((p) => p.id && p.name)).catch(() => []));

/* ---------- Arcade ---------- */
export function wordlePreview() {
  const cols = ["Conf", "Div", "Pos", "Ht", "Age", "#"];
  // clue colors only (green = match, gold = close, gray = miss); arrows show the "higher / lower" hint style
  const rows = [["x", "x", "y", "x↑", "y↓", "x↑"], ["g", "y", "g", "y↑", "g", "x↓"], ["g", "g", "g", "g", "g", "g"]];
  return `<div class="pv-wordle" aria-hidden="true"><div class="pw-row pw-head">${cols.map((c) => `<b>${c}</b>`).join("")}</div>
    ${rows.map((r, i) => `<div class="pw-row">${r.map((c) => `<i class="pw-${c[0]}${i === 2 ? " q" : ""}">${i === 2 ? "?" : c[1] || ""}</i>`).join("")}</div>`).join("")}</div>`;
}

const SHORT = { "5+ Seasons with One Team": "5+ yrs 1 team", "10+ Seasons with One Team": "10+ yrs 1 team", "Played for 5+ Franchises": "5+ teams", "Only 1 Franchise (Career)": "1 franchise",
  "Active in 2026–27": "Active", "< 500 Career Games": "<500 GP", "1,000+ Career Games": "1K GP", "20,000+ Career Points": "20K PTS", "10,000+ Career Rebounds": "10K REB", "5,000+ Career Assists": "5K AST",
  "2,000+ Career 3PM": "2K 3PM", "20+ PPG Season": "20 PPG", "25+ PPG Season": "25 PPG", "10+ RPG Season": "10 RPG", "10+ APG Season": "10 APG", "2+ BPG Season": "2 BPG", "2+ SPG Season": "2 SPG",
  "50/40/90 Club": "50/40/90", "40%+ Career 3P% (500+ 3PA)": "40% 3P", "NBA Champion": "Champ", "Defensive Player of the Year": "DPOY", "Rookie of the Year": "ROY", "Sixth Man of the Year": "6MOY",
  "Most Improved Player": "MIP", "Finals MVP": "FMVP", "#1 Overall Pick": "#1 Pick", "Top-5 Draft Pick": "Top-5 Pick", "Lottery Pick (Top 14, 1985+)": "Lottery", "2nd Round Pick": "2nd Rd" };
const shortLabel = (l) => SHORT[l] || String(l).replace(/^Played in the /, "");
const etDate = (offsetDays = 0) => new Date(Date.now() + offsetDays * 864e5).toLocaleDateString("en-CA", { timeZone: "America/New_York" });
const gridFace = (pl) => {          // ESPN photo first, NBA.com photo if ESPN has none, initials if neither loads
  const urls = [pl?.espn && headUrl(pl.espn), pl?.nba && `https://cdn.nba.com/headshots/nba/latest/260x190/${pl.nba}.png`].filter(Boolean);
  const img = urls.length ? `<img src="${esc(urls[0])}" ${urls[1] ? `data-alt="${esc(urls[1])}" ` : ""}alt="" loading="lazy" referrerpolicy="no-referrer" onerror="if(this.dataset.alt){this.src=this.dataset.alt;this.removeAttribute('data-alt')}else this.remove()">` : "";
  return `<span class="pg-face" style="--tc:#1B4332"><i>${esc(initials(pl?.name))}</i>${img}</span>`;
};
const pctText = (x) => `${x < 10 ? x.toFixed(1).replace(/\.0$/, "") : Math.round(x)}%`;

/**
 * HoopGrids card: a solved 3×3 grid, drawn synchronously on mount (never waits on the network):
 * server-inlined preview → last cached → bundled snapshot. Then, in the background: the viewer's own solved cells for
 * today (if any) or the fresh server preview (yesterday's daily: real answers and real share of community picks; "1/N"
 * = one of N valid answers when nobody has picked that cell yet).
 */
export function gridsPreview(el, initial) {
  const paint = (g, caption) => {
    const head = (c) => `<span class="pg-h">${c.team ? logo(c.team, "pg-logo") : `<small>${esc(shortLabel(c.label))}</small>`}</span>`;
    const cell = (c) => (c ? `<span class="pg-c solved">${gridFace(c)}${c.tag ? `<b class="num">${esc(c.tag)}</b>` : ""}</span>` : `<span class="pg-c"></span>`);
    el.innerHTML = `<div class="pv-grid" aria-hidden="true"><span class="pg-h corner">🏀</span>${g.cols.map(head).join("")}
      ${g.rows.map((r, i) => `${head(r)}${[0, 1, 2].map((j) => cell(g.cells?.[i]?.[j])).join("")}`).join("")}</div><small class="pg-cap">${esc(caption)}</small>`;
  };
  const yCap = (g) => `${g.date ? new Date(`${g.date}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" }) : "Recent"} grid · real answers`;
  if (initial?.rows) paint(initial, yCap(initial));
  (async () => {
    const get = (u) => fetch(u).then((r) => r.json()).then((j) => j.data).catch(() => null);
    const today = await get("/api/arcade/grid?mode=daily");
    let st = null; try { st = today && JSON.parse(localStorage.getItem(`grids:state:${today.seed}`) || "null"); } catch {}
    const mine = st && Object.keys(st.cells || {}).length;
    if (mine) {
      const cells = today.rows.map((r, i) => today.cols.map((c, j) => { const x = st.cells[`${i}${j}`]; return x ? { name: x.player?.name, nba: x.player?.nba, espn: x.player?.espn, tag: x.pct != null ? pctText(x.pct) : "" } : null; }));
      return paint({ rows: today.rows, cols: today.cols, cells }, `Today · ${mine}/9 solved`);
    }
    const fresh = await get("/api/arcade/grid-preview");
    if (fresh?.rows) { paint(fresh, yCap(fresh)); el.dispatchEvent(new CustomEvent("htx:preview", { detail: fresh })); }
  })();
}

export function zoomPreview(el, players) {
  const p = players[7] || players[0]; if (!p) return;
  el.innerHTML = `<div class="pv-zoom" aria-hidden="true"><span class="pz-frame" style="background-image:url('${esc(p.headshot || headUrl(p.id))}')"></span><b class="pz-x">4.5×</b><span class="pz-bar">Guess the player…</span></div>`;
}

// Whose Kicks? card: detailed sneaker render + a real question from the bank (no name or namesake brand in the
// prompt; checked by test/kicks-preview.test.js) + the multiple-choice pills, none marked as the answer.
export const KICKS_PREVIEW = { q: "Which Hornets guard wears 'LaFrancé' & 'Toxic' colorways?", answer: "LaMelo Ball", options: ["LaMelo Ball", "Anthony Edwards", "Ja Morant"] };
export function kicksPreview() {
  return `<div class="pv-kicks" aria-hidden="true"><span class="pk-stage">${sneakerArt({ seed: "lb-colors", palette: null, className: "pk-shoe" })}</span>
    <span class="pk-q">${esc(KICKS_PREVIEW.q)}</span>
    <span class="pk-pills">${KICKS_PREVIEW.options.map((o) => `<i>${esc(o)}</i>`).join("")}</span></div>`;
}

export function whoPreview(el, players) {
  const p = players[11] || players[1]; if (!p) return;
  // three guess pills: the player's team plus two others, in a fixed shuffled order (no pill is marked as the answer)
  const all = ["ATL", "BOS", "BKN", "CHA", "CHI", "CLE", "DAL", "DEN", "DET", "GSW", "HOU", "IND", "LAC", "LAL", "MEM", "MIA", "MIL", "MIN", "NOP", "NYK", "OKC", "ORL", "PHI", "PHX", "POR", "SAC", "SAS", "TOR", "UTA", "WAS"];
  const own = String(p.teamAbbr || p.team || "").toUpperCase();
  const others = all.filter((c) => c !== own); const pick = (k) => others[(String(p.id).length * 7 + k * 11) % others.length];
  const pills = own ? [pick(1), own, pick(2)] : [pick(1), pick(2), pick(3)];
  el.innerHTML = `<div class="pv-who" aria-hidden="true"><span class="pwh-card"><span class="pwh-photo" style="background-image:url('${esc(p.headshot || headUrl(p.id))}')"></span><span class="pwh-jersey"></span>
      <span class="pwh-clock"><b class="num">10s</b></span></span>
    <span class="pwh-pills">${pills.map((c) => `<i>${logo(c, "pwh-logo")}${esc(c)}</i>`).join("")}</span></div>`;
}

export function deepPreview() {
  return `<div class="pv-deep" aria-hidden="true"><span class="pd-round">Round 3 / 7</span><span class="pd-q">Name a player who…</span>
    <span class="pd-ring"><svg viewBox="0 0 36 36"><circle cx="18" cy="18" r="15" fill="none" stroke="rgba(255,255,255,.3)" stroke-width="3.5"/><circle cx="18" cy="18" r="15" fill="none" stroke="#fff" stroke-width="3.5" stroke-dasharray="94.2" stroke-dashoffset="20" stroke-linecap="round" transform="rotate(-90 18 18)"/></svg><b class="num">25s</b></span>
    <span class="pd-gem">💎 100 PT HIDDEN GEM</span></div>`;
}

export function tierPreview(el, players) {
  if (players.length < 9) return;
  const rows = [["S", players.slice(0, 3)], ["A", players.slice(3, 6)], ["B", players.slice(6, 8)], ["C", players.slice(8, 9)]];
  el.innerHTML = `<div class="pv-tier" aria-hidden="true">${rows.map(([t, ps]) => `<span class="pt-row"><b class="pt-${t}">${t}</b>${ps.map((p) => mini(p, "pt-face")).join("")}</span>`).join("")}</div>`;
}

export function hiloPreview(el, players) {
  const [a, b] = [players[2], players[5]]; if (!a || !b) return;
  el.innerHTML = `<div class="pv-hilo" aria-hidden="true"><span>${mini(a, "ph-face")}<b class="num">${esc(a.ovr)}</b></span><i>▲<br>▼</i><span>${mini(b, "ph-face")}<b>?</b></span></div>`;
}

/* ---------- GM Lab ---------- */
/** Top lottery rows: [{ code, p1 }] (chance at No. 1). */
export function lotteryRows(rows) {
  const top = Math.max(...rows.map((r) => r.p1), 1);
  return `<div class="pv-lot" aria-hidden="true">${rows.map((r, i) => `<span class="pl-row"><b class="num">${i + 1}</b>${logo(r.code, "pl-logo")}<span>${esc(r.code)}</span><i class="pl-bar"><i style="width:${Math.min(100, r.p1 / top * 100)}%"></i></i><b class="num">${r.p1.toFixed(1)}%</b></span>`).join("")}</div>`;
}
export function lineupPreview(players) {
  return `<div class="pv-five" aria-hidden="true">${players.slice(0, 5).map((p) => `<span class="pf-p">${mini(p, "pf-face")}<b class="pf-ovr num">${esc(p.ovr)}</b><small>${esc(String(p.name).split(" ").slice(-1)[0])}</small></span>`).join("")}</div>`;
}
