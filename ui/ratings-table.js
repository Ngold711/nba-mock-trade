// NBA Wikipedia › 2K27 Ratings: a clean, searchable table of NBA 2K27 OVRs from /api/2k27-ratings (the ratings sync in
// service/ratings2k.js). Quick filters: Top 100, Rating Movers, By Team, By Position, 2026 Draft Class. Tapping a row
// opens the player's NBA Wikipedia profile. Only players with a rating from the feed are listed; nothing is estimated.
import { esc } from "./avatar.js";

const FILTERS = [["top", "Top 100 Current"], ["movers", "Rating Movers"], ["team", "By Team"], ["pos", "By Position"], ["rookies", "2026 Draft Class"]];
const POS = ["PG", "SG", "SF", "PF", "C"];
const ESPN = { GSW: "gs", NOP: "no", NYK: "ny", SAS: "sa", UTA: "utah", WAS: "wsh" };
const logo = (abbr) => `https://a.espncdn.com/i/teamlogos/nba/500/${ESPN[abbr] || String(abbr).toLowerCase()}.png`;
const pref = { get(k, d) { try { return localStorage.getItem(k) ?? d; } catch { return d; } }, set(k, v) { try { localStorage.setItem(k, v); } catch {} } };
const norm = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
let dataP = null;
const load = () => (dataP ||= fetch("/api/2k27-ratings").then((r) => (r.ok ? r.json() : Promise.reject(new Error(r.status)))).then((j) => j.data).catch((e) => { dataP = null; throw e; }));

const S = { filter: pref.get("htx:2kFilter", "top"), team: pref.get("htx:2kTeam", ""), pos: pref.get("htx:2kPos", "PG"), q: "" };
let host = null, onOpen = null;

/** Mount (or re-render) the tab into `el`. `openProfile(id)` opens the player's NBA Wikipedia profile. */
export function mountRatingsTab(el, { q = "", openProfile } = {}) {
  host = el; onOpen = openProfile; S.q = q;
  el.innerHTML = `<div class="r2k"><div class="r2k-head"><h2 class="group-h">NBA 2K27 Ratings</h2><p class="r2k-src" id="r2kSrc"></p></div>
    <div class="r2k-filters" role="tablist" aria-label="2K27 filters">${FILTERS.map(([k, l]) => `<button type="button" role="tab" data-r2k="${k}" aria-selected="${k === S.filter}">${l}</button>`).join("")}</div>
    <div class="r2k-sub" id="r2kSub"></div><div id="r2kBody"><ul class="r2k-list">${Array.from({ length: 8 }, () => `<li class="r2k-row sk-row"><span class="sk" style="height:2.2rem;width:100%"></span></li>`).join("")}</ul></div></div>`;
  el.querySelector(".r2k-filters").addEventListener("click", (e) => {
    const b = e.target.closest("[data-r2k]"); if (!b) return;
    S.filter = b.dataset.r2k; pref.set("htx:2kFilter", S.filter);
    el.querySelectorAll("[data-r2k]").forEach((x) => x.setAttribute("aria-selected", String(x === b)));
    draw();
  });
  if (!el.dataset.r2kBound) { el.dataset.r2kBound = "1";
  el.addEventListener("click", (e) => {
    const r = e.target.closest("[data-r2k-id]"); if (r) { onOpen?.(r.dataset.r2kId); return; }
    const p = e.target.closest("[data-r2k-pos]"); if (p) { S.pos = p.dataset.r2kPos; pref.set("htx:2kPos", S.pos); draw(); }
  });
  el.addEventListener("change", (e) => { if (e.target.id === "r2kTeam") { S.team = e.target.value; pref.set("htx:2kTeam", S.team); draw(); } });
  }
  draw();
}
/** The NBA Wikipedia search box filters this table by player or team while the tab is open. */
export function setRatingsQuery(q) { S.q = q; if (host?.isConnected) draw(); }

function rowsFor(d) {
  const all = d.players || [];
  const q = norm(S.q.trim());
  const match = (p) => !q || norm(`${p.name} ${p.teamAbbr}`).includes(q);
  let list;
  if (S.filter === "movers") list = all.filter((p) => p.delta).sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta) || b.delta - a.delta || b.ovr - a.ovr);
  else if (S.filter === "team") list = all.filter((p) => !S.team || p.teamAbbr === S.team);
  else if (S.filter === "pos") list = all.filter((p) => p.pos === S.pos);
  else if (S.filter === "rookies") list = all.filter((p) => p.rookie);
  else list = all.slice(0, 100);
  return list.filter(match);
}

async function draw() {
  const body = host.querySelector("#r2kBody"), sub = host.querySelector("#r2kSub"), src = host.querySelector("#r2kSrc");
  let d;
  try { d = await load(); } catch { body.innerHTML = `<p class="empty">2K27 ratings are unavailable right now. Try again in a moment.</p>`; return; }
  if (!host.isConnected) return;
  const when = d.syncedAt ? new Date(d.syncedAt).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "";
  src.innerHTML = `Updated via ${esc(d.source?.name || "the ratings feed")}${when ? ` · ${esc(when)}` : ""}<br>${esc(String(d.coverage?.official ?? d.players.length))} of ${esc(String(d.coverage?.roster || "—"))} active players have a rating in the current feed.`;
  const teams = [...new Set(d.players.map((p) => p.teamAbbr).filter(Boolean))].sort();
  sub.innerHTML = S.filter === "team"
    ? `<label class="r2k-sel"><span class="sr-only">Team</span><select id="r2kTeam"><option value="">All teams</option>${teams.map((t) => `<option ${t === S.team ? "selected" : ""}>${esc(t)}</option>`).join("")}</select></label>`
    : S.filter === "pos" ? `<div class="r2k-pos" role="group" aria-label="Position">${POS.map((p) => `<button type="button" data-r2k-pos="${p}" aria-pressed="${p === S.pos}">${p}</button>`).join("")}</div>` : "";
  const list = rowsFor(d);
  const empty = S.filter === "rookies" ? "No 2026 draft-class rookies have a rating in the current feed yet."
    : S.filter === "movers" ? "No rating changes in the current feed." : "No players match.";
  body.innerHTML = list.length ? `<div class="r2k-table" role="table" aria-label="NBA 2K27 ratings">
      <div class="r2k-th" role="row"><span role="columnheader">#</span><span role="columnheader">Player</span><span role="columnheader" class="c">+/−</span><span role="columnheader" class="c">OVR</span></div>
      ${list.map((p, i) => `<button class="r2k-row press" type="button" role="row" data-r2k-id="${esc(p.id)}" aria-label="${esc(p.name)}, ${p.ovr} overall">
        <span class="r2k-rk num">${i + 1}</span>
        <span class="r2k-who"><span class="r2k-face">${p.headshotSmall ? `<img src="${esc(p.headshotSmall)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : ""}<i>${esc(p.initials || "")}</i></span>
          <span class="r2k-nm"><b>${esc(p.name)}</b><small>${p.teamAbbr ? `<img src="${esc(logo(p.teamAbbr))}" alt="" width="14" height="14" loading="lazy" referrerpolicy="no-referrer">${esc(p.teamAbbr)} · ` : ""}${esc(p.pos || "")}${p.badges != null ? ` · ${p.badges} badges` : ""}${p.rookie ? ` · Rookie` : ""}</small></span></span>
        <span class="r2k-d c num ${p.delta > 0 ? "up" : p.delta < 0 ? "down" : ""}">${p.delta > 0 ? `▲${p.delta}` : p.delta < 0 ? `▼${Math.abs(p.delta)}` : "–"}</span>
        <span class="c"><span class="ovr t-${esc(p.tier)}">${p.ovr}</span></span></button>`).join("")}</div>`
    : `<p class="empty">${empty}</p>`;
}
