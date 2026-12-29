import { userKey } from "./scoped.js";
// Shared pieces for the trivia games (HoopGrids): player faces (official NBA.com headshot → ESPN →
// team-colored monogram), a fast predictive player search, team logos, and zero-repeat "seen" tracking.
import { esc } from "./avatar.js";

export const TEAM_COLOR = { ATL: "#C8102E", BOS: "#007A33", BKN: "#000000", CHA: "#1D1160", CHI: "#CE1141", CLE: "#860038", DAL: "#00538C", DEN: "#0E2240", DET: "#C8102E",
  GSW: "#1D428A", HOU: "#CE1141", IND: "#002D62", LAC: "#C8102E", LAL: "#552583", MEM: "#5D76A9", MIA: "#98002E", MIL: "#00471B", MIN: "#0C2340", NOP: "#0C2340",
  NYK: "#F58426", OKC: "#007AC1", ORL: "#0077C0", PHI: "#006BB6", PHX: "#1D1160", POR: "#E03A3E", SAC: "#5A2D81", SAS: "#3A3A3A", TOR: "#CE1141", UTA: "#002B5C", WAS: "#002B5C" };
const SLUG = { GSW: "gs", NOP: "no", NYK: "ny", SAS: "sa", UTA: "utah", WAS: "wsh" };
export const logo = (code) => `https://a.espncdn.com/i/teamlogos/nba/500/${SLUG[code] || String(code).toLowerCase()}.png`;
const initials = (n) => String(n || "").replace(/\b(Jr|Sr|II|III|IV)\.?$/i, "").trim().split(/\s+/).filter(Boolean).map((w) => w[0]).slice(0, 2).join("").toUpperCase();

/** A player's face: NBA.com headshot first, ESPN second, then a monogram in his main team's color (never a placeholder image). */
export function face(c, size = "3rem") {
  const nba = c.nba ? `https://cdn.nba.com/headshots/nba/latest/260x190/${c.nba}.png` : null;
  const espn = c.espn ? `https://a.espncdn.com/i/headshots/nba/players/full/${c.espn}.png` : null;
  const src = nba || espn, alt = nba && espn ? espn : "";
  return `<span class="ak-face" style="--s:${size};--c:${TEAM_COLOR[c.teams?.[0]] || "#475569"}"><span class="ak-mono">${esc(initials(c.name))}</span>${src ? `<img src="${esc(src)}"${alt ? ` data-alt="${esc(alt)}"` : ""} alt="" loading="lazy" referrerpolicy="no-referrer" onload="this.classList.add('on')" onerror="if(this.dataset.alt){this.src=this.dataset.alt;delete this.dataset.alt}else{this.remove()}">` : ""}</span>`;
}

/**
 * Predictive player search box. onPick(card) fires when a suggestion is chosen (tap, or Enter on the highlighted row).
 * Returns { input, clear(), focus() }.
 */
export function playerSearch(root, { placeholder = "Type a player…", onPick, button = null } = {}) {
  root.innerHTML = `<div class="ak-search"><input type="search" autocomplete="off" autocapitalize="words" spellcheck="false" enterkeyhint="go" placeholder="${esc(placeholder)}" aria-label="Player name" />${button ? `<button type="button" class="ak-shoot press">${esc(button)}</button>` : ""}<ul class="ak-list" hidden></ul></div>`;
  const input = root.querySelector("input"), list = root.querySelector(".ak-list");
  let items = [], hi = 0, seq = 0, timer = 0;
  const draw = () => { list.innerHTML = items.map((c, i) => `<li><button type="button" class="ak-opt${i === hi ? " hi" : ""}" data-i="${i}">${face(c, "2rem")}<span><b>${esc(c.name)}</b><small>${esc(c.years)} · ${esc((c.teams || []).join(", "))}</small></span></button></li>`).join(""); list.hidden = !items.length; };
  const choose = (i) => { const c = items[i]; if (!c) return false; items = []; draw(); onPick?.(c); return true; };
  input.addEventListener("input", () => {
    clearTimeout(timer); const q = input.value.trim();
    if (q.length < 2) { items = []; draw(); return; }
    timer = setTimeout(async () => {
      const my = ++seq; const j = await fetch(`/api/arcade/players?q=${encodeURIComponent(q)}`).then((r) => r.json()).catch(() => null);
      if (my !== seq) return; items = j?.data || []; hi = 0; draw();
    }, 110);
  });
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") { hi = Math.min(items.length - 1, hi + 1); draw(); e.preventDefault(); }
    else if (e.key === "ArrowUp") { hi = Math.max(0, hi - 1); draw(); e.preventDefault(); }
    else if (e.key === "Enter") { e.preventDefault(); if (!choose(hi)) root.dispatchEvent(new CustomEvent("ak-nomatch", { detail: input.value })); }
  });
  list.addEventListener("click", (e) => { const b = e.target.closest("[data-i]"); if (b) choose(+b.dataset.i); });
  root.querySelector(".ak-shoot")?.addEventListener("click", () => { if (!choose(hi)) root.dispatchEvent(new CustomEvent("ak-nomatch", { detail: input.value })); });
  return { input, clear() { input.value = ""; items = []; draw(); }, focus() { input.focus({ preventScroll: true }); }, set disabled(v) { input.disabled = v; root.querySelectorAll("button").forEach((b) => (b.disabled = v)); } };
}

/** Zero-repeat tracking: localStorage list per game (guests and signed-in users; the server adds account history). */
export const seen = {
  get(game) { try { return JSON.parse(localStorage.getItem(userKey(`seen:${game}`)) || "[]"); } catch { return []; } },
  add(game, ...keys) { try { const s = new Set(seen.get(game)); keys.forEach((k) => s.add(k)); localStorage.setItem(userKey(`seen:${game}`), JSON.stringify([...s].slice(-3000))); } catch {} },
};
export const LS = { get(k, d) { try { const v = localStorage.getItem(userKey(k)); return v == null ? d : JSON.parse(v); } catch { return d; } }, set(k, v) { try { localStorage.setItem(userKey(k), JSON.stringify(v)); } catch {} } };
export async function post(url, body) {
  const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`); return j.data;
}

/* Trax reactions shared by the Arcade games: referee whistle on a miss, hype dunk on every 3-in-a-row streak. */
import { traxPop } from "./mascot.js";
const MISS = ["Whistle! Not this time.", "Foul on the guess. Try again!", "Blocked! Next one."];
export function arcadeReact(ok, streak = 0, { missText = null } = {}) {
  if (!ok) return traxPop("referee", missText || MISS[Math.floor(Math.random() * MISS.length)], { ms: 1600 });
  if (streak >= 3 && streak % 3 === 0) traxPop("hype", `${streak} in a row! Heat check!`, { ms: 2000 });
}
