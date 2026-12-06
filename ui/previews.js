// Mini UI previews for the GM Lab and Arcade cards: small, real renders of what each game / simulator looks like inside.
// Real data only: official ESPN headshots (from the live 2K27 ratings feed), today's real HoopGrids headers and the
// viewer's own solved cells, live lottery odds. Nothing here reveals a daily answer (the NBA Wordle grid shows clue
// colors only; Zoom In / Who He Play For? use players from the ratings feed, not today's puzzle).
import { esc } from "./avatar.js";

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

export async function gridsPreview(el) {
  const g = (await fetch("/api/arcade/grid?mode=daily").then((r) => r.json()).catch(() => null))?.data;
  if (!g) { el.innerHTML = ""; return; }
  let st = null; try { st = JSON.parse(localStorage.getItem(`grids:state:${g.seed}`) || "null"); } catch {}
  const head = (c) => `<span class="pg-h">${c.team ? logo(c.team, "pg-logo") : `<small>${esc(c.label.split(/[\s(]/)[0])}</small>`}</span>`;
  const cell = (i, j) => { const c = st?.cells?.[`${i}${j}`]; return c ? `<span class="pg-c solved">${mini({ id: c.player?.nba || c.player?.espn, name: c.player?.name, headshotSmall: c.player?.nba ? `https://cdn.nba.com/headshots/nba/latest/260x190/${c.player.nba}.png` : c.player?.espn ? headUrl(c.player.espn) : null }, "pg-face")}<b class="num">${Math.round(c.pct)}%</b></span>` : `<span class="pg-c"></span>`; };
  el.innerHTML = `<div class="pv-grid" aria-hidden="true"><span class="pg-h corner"><b class="num">${st ? Object.keys(st.cells || {}).length : 0}</b>/9</span>${g.cols.map(head).join("")}
    ${g.rows.map((r, i) => `${head(r)}${[0, 1, 2].map((j) => cell(i, j)).join("")}`).join("")}</div>`;
}

export function zoomPreview(el, players) {
  const p = players[7] || players[0]; if (!p) return;
  el.innerHTML = `<div class="pv-zoom" aria-hidden="true"><span class="pz-frame" style="background-image:url('${esc(p.headshot || headUrl(p.id))}')"></span><b class="pz-x">4.5×</b><span class="pz-bar">Guess the player…</span></div>`;
}

export function kicksPreview() {
  return `<div class="pv-kicks" aria-hidden="true"><svg viewBox="0 0 120 54" class="pk-shoe"><path d="M6 38c0-12 6-24 16-24 8 0 11 8 21 10l28 6c16 3 28 6 36 12v8H6z" fill="#FDFBF7"/><path d="M6 46h107v6H6z" fill="#132238"/><path d="M42 29h26M45 34h26M48 39h26" stroke="#D95D24" stroke-width="3" stroke-linecap="round"/><circle cx="24" cy="24" r="3" fill="#D95D24"/></svg>
    <span class="pk-pills"><i>Signature #3</i><i class="on">Signature #4</i><i>Team model</i></span></div>`;
}

export function whoPreview(el, players) {
  const p = players[11] || players[1]; if (!p) return;
  el.innerHTML = `<div class="pv-who" aria-hidden="true">${mini(p, "pwh-face")}<span class="pwh-mask">?</span><span class="pwh-clock"><svg viewBox="0 0 36 36"><circle cx="18" cy="18" r="15" fill="none" stroke="rgba(246,243,235,.25)" stroke-width="3.5"/><circle cx="18" cy="18" r="15" fill="none" stroke="#D95D24" stroke-width="3.5" stroke-dasharray="94.2" stroke-dashoffset="28" stroke-linecap="round" transform="rotate(-90 18 18)"/></svg><b class="num">10</b></span></div>`;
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
