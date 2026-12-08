// 2026–27 League Leaders: the full interactive board (per game / per 36 / totals × 8 stats × conference), opened in a
// sheet from the NBA Wikipedia quick-links. Data: /api/players (ESPN season stats). Rows carry [data-player], so the app
// shell's global delegation opens the player's Quick-View.
import { avatar, esc } from "./avatar.js";
import { advanced, inMode } from "../service/advanced.js";
import { CONF_OF } from "../service/allstar.js";

const LD = { cat: "pts", conf: "All", mode: "pergame" };
try { Object.assign(LD, JSON.parse(localStorage.getItem("live:leaders") || "{}")); } catch {}
const saveLd = () => { try { localStorage.setItem("live:leaders", JSON.stringify(LD)); } catch {} };
export const LD_CATS = [["pts", "PPG", "PTS"], ["reb", "RPG", "REB"], ["ast", "APG", "AST"], ["stl", "SPG", "STL"], ["blk", "BPG", "BLK"], ["tpm", "3PM", "3PM"], ["ts", "TS%", "TS%"], ["gmsc", "Game Score", "GmSc"]];
const LD_MODES = [["pergame", "Per Game"], ["per36", "Per 36"], ["totals", "Totals"]];
export function leaderValue(p, cat, mode) {
  const s = p.stats; if (!s) return null;
  if (cat === "ts") { const a = advanced(s); return a?.ts != null ? a.ts * 100 : null; }
  if (cat === "gmsc") { const g = advanced(s)?.gmsc; if (g == null) return null; return mode === "totals" ? g * s.gp : mode === "per36" ? (s.min ? g * 36 / s.min : null) : g; }
  const m = inMode(s, mode); return m?.[cat] ?? null;
}
let dataP = null;
const loadPlayers = () => (dataP ||= fetch("/api/players").then((r) => r.json()).then((j) => j.data).catch(() => { dataP = null; return null; }));

/** Render the board into `el` (re-renders itself on every control change). */
export function renderLeaderboard(el, data) {
  if (!el) return;
  const head = `<div class="ld-head">
      <div class="seg ld-modes" style="--n:3"><span class="thumb" style="transform:translateX(${LD_MODES.findIndex(([k]) => k === LD.mode) * 100}%)"></span>${LD_MODES.map(([k, l]) => `<button type="button" data-ldmode="${k}" aria-pressed="${LD.mode === k}">${l}</button>`).join("")}</div></div>
    <div class="pills" data-ldk="cat">${LD_CATS.map(([k, l]) => `<button type="button" data-v="${k}" aria-pressed="${LD.cat === k}">${l}</button>`).join("")}</div>
    <div class="pills" data-ldk="conf" style="margin-top:.4rem">${["All", "East", "West"].map((c) => `<button type="button" data-v="${c}" aria-pressed="${LD.conf === c}">${c}</button>`).join("")}</div>`;
  if (!data) { el.innerHTML = head + `<div class="ld-panel">${Array.from({ length: 6 }, () => `<div class="sk-row" style="padding:.6rem 1rem"><div class="sk c"></div><div class="sk-l"><div class="sk t"></div><div class="sk t s"></div></div><div class="sk n"></div></div>`).join("")}</div>`; }
  else {
    const maxGp = Math.max(1, ...data.players.map((p) => p.stats?.gp || 0));
    const cat = LD_CATS.find(([k]) => k === LD.cat) || LD_CATS[0];
    const qualified = data.players.filter((p) => {
      const s = p.stats; if (!s?.gp) return false;
      if (LD.conf !== "All" && CONF_OF[p.teamAbbr] !== LD.conf) return false;
      if (LD.mode === "totals") return true;
      if (s.gp < Math.max(2, Math.ceil(maxGp * 0.5))) return false;                      // half the games, like a qualifier
      if (LD.mode === "per36" && s.min < 15) return false;
      if (LD.cat === "ts" && (s.fga || 0) < 6) return false;
      return true;
    });
    const rows = qualified.map((p) => ({ p, v: leaderValue(p, LD.cat, LD.mode) })).filter((r) => r.v != null).sort((a, b) => b.v - a.v).slice(0, 25);
    const fmtv = (v) => (LD.mode === "totals" && LD.cat !== "ts" ? Math.round(v).toLocaleString() : v.toFixed(1));
    el.innerHTML = head + `<div class="ld-panel"><ol class="ld-list">${rows.map(({ p, v }, i) => `<li><button class="ld-row" type="button" data-player="${esc(p.id)}">
        <span class="ld-rank num">${i + 1}</span>${avatar(p, { size: "2.25rem", color: "#64748B" })}
        <span class="ld-who"><b>${esc(p.name)}</b><span>${esc(p.teamAbbr)} · ${p.stats.gp} GP · ${p.stats.min.toFixed(1)} MIN</span></span>
        <span class="ld-v num">${fmtv(v)}<small>${LD.mode === "per36" ? `${cat[2]}/36` : LD.mode === "totals" ? cat[2] : cat[1]}</small></span></button></li>`).join("") || `<li class="empty">No qualified players yet.</li>`}</ol>
      <p class="fine ld-fine">Qualified: half of the max games played${LD.mode === "per36" ? ", 15+ MIN" : ""}${LD.cat === "ts" ? ", 6+ FGA" : ""}. TS% = PTS ÷ (2 × (FGA + 0.44 × FTA)). Game Score is Hollinger's, with total rebounds weighted 0.4 (ESPN's feed has no OREB/DREB split per player).</p></div>`;
  }
  el.querySelectorAll("[data-ldmode]").forEach((b) => b.addEventListener("click", () => { LD.mode = b.dataset.ldmode; saveLd(); renderLeaderboard(el, data); }));
  el.querySelectorAll("[data-ldk] [data-v]").forEach((b) => b.addEventListener("click", () => { LD[b.parentElement.dataset.ldk] = b.dataset.v; saveLd(); renderLeaderboard(el, data); }));
}

/** Open the full board in a sheet: skeleton first, then live data. */
export function openLeagueLeaders(sheet) {
  sheet.open({ title: "2026–27 League Leaders", render(body) {
    renderLeaderboard(body, null);
    loadPlayers().then((d) => { if (sheet.isOpen) renderLeaderboard(body, d); });
  } });
}
