import { userKey } from "./scoped.js";
// Daily Gauntlet: today's HoopGrids, NBA Wordle (mcconnell.html) and Hoop Dive in one card, with a combined streak
// (days on which every daily game was finished; Hoop Dive counts from its launch day) and a shareable recap.
// Reads each game's own saved state.
import { gameNumber } from "../service/mcconnell.js";
import { esc } from "./avatar.js";

const read = (k) => { try { return JSON.parse(localStorage.getItem(userKey(k)) || "null"); } catch { return null; } };
const DIVE_START = "2026-12-21";                      // streak days before this only needed HoopGrids + Wordle
const allDone = (s) => s.grids.done && s.mc.done && (s.dive.done || !s.dive.needed);
const et = (d) => d.toLocaleDateString("en-CA", { timeZone: "America/New_York" });

/** One day's status across the two games (YYYY-MM-DD, US Eastern). */
export function dayStatus(date) {
  const g = read(`grids:state:daily:${date}`), mc = read(`mc:daily:${gameNumber(date)}`);
  const filled = g ? Object.keys(g.cells || {}).length : 0;
  const rarity = g ? Math.round(Object.values(g.cells || {}).reduce((s, c) => s + c.pct, 0) + (9 - filled) * 100) : 0;
  const mcDone = !!(mc && (mc.done || mc.won || mc.over || (mc.guesses || []).length >= 8));
  const dv = read(`dive:state:daily:${date}`), dvPts = dv ? (dv.res || []).reduce((a, x) => a + (x?.pts || 0), 0) : 0;
  return {
    grids: { done: !!g?.done, label: g?.done ? `${filled}/9 · rarity ${rarity}` : g ? `${filled}/9 so far` : "Not started" },
    dive: { done: !!dv?.done, needed: date >= DIVE_START, label: dv?.done ? `Depth ${dvPts}/700` : dv ? `${(dv.res || []).filter(Boolean).length}/7 so far` : "Not started" },
    mc: { done: mcDone, label: mc ? (mc.won ? `Solved in ${(mc.guesses || []).length}` : mcDone ? "Missed" : `${(mc.guesses || []).length} guesses so far`) : "Not started" },
  };
}
/** Consecutive days (ending today, or yesterday if today isn't finished yet) with both games completed. */
export function gauntletStreak(today = new Date()) {
  let n = 0;
  const d = new Date(today);
  for (let i = 0; i < 366; i++, d.setDate(d.getDate() - 1)) {
    const s = dayStatus(et(d));
    if (allDone(s)) n++;
    else if (i > 0 || n) break;                        // today may still be in progress
  }
  return n;
}
export function renderGauntlet(el) {
  const date = et(new Date()), s = dayStatus(date), done = [s.grids, s.mc, s.dive].filter((x) => x.done).length, streak = gauntletStreak();
  const tile = (href, name, x) => `<a class="gx-tile press${x.done ? " done" : ""}" href="${href}"><span class="gx-check" aria-label="${x.done ? "Done" : "Not done"}">${x.done ? "✓" : ""}</span><b>${name}</b><small>${esc(x.label)}</small></a>`;
  const flame = `<svg class="gx-flame" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2c1 4 6 6 6 12a6 6 0 0 1-12 0c0-3 2-5 3-6 0 2 1 3 2 3-1-4 1-7 1-9z" fill="#D95D24"/><path d="M12 12c.5 2 3 3 3 5a3 3 0 0 1-6 0c0-1.5 1-2.5 1.5-3 .2 1 .8 1.4 1.5 1.4-.4-1.5 0-2.5 0-3.4z" fill="#F6C453"/></svg>`;
  el.innerHTML = `<section class="gauntlet"><div class="gx-head"><span class="gx-ttl"><b>Daily Gauntlet</b><small>${done}/3 done today</small></span><span class="gx-streak" title="Days in a row with every daily game finished">${flame}<b class="num">${streak}</b><small>day streak</small></span></div>
    <div class="gx-grid">${tile("grids.html", "HoopGrids", s.grids)}${tile("mcconnell.html", "NBA Wordle", s.mc)}${tile("dive.html", "Hoop Dive", s.dive)}</div>
    ${done === 3 ? `<button class="btn ghost press gx-share" type="button">Share today's recap</button>` : ""}</section>`;
  el.querySelector(".gx-share")?.addEventListener("click", async () => {
    const t = `Hooptrax Daily Gauntlet ${date} ✅✅✅\nHoopGrids ${s.grids.label}\nNBA Wordle ${s.mc.label}\nHoop Dive ${s.dive.label}\n🔥 ${streak}-day streak · nba-mock-trade.onrender.com`;
    try { if (navigator.share) await navigator.share({ text: t }); else { await navigator.clipboard.writeText(t); el.querySelector(".gx-share").textContent = "Copied!"; } } catch {}
  });
}
