// Daily Gauntlet: today's HoopGrids, Shot Clock: Deep Bench and McConnell (Mystery Player) in one card, with a
// combined streak (days on which all three were finished) and a shareable recap. Reads each game's own saved state.
import { gameNumber } from "../service/mcconnell.js";
import { esc } from "./avatar.js";

const read = (k) => { try { return JSON.parse(localStorage.getItem(k) || "null"); } catch { return null; } };
const et = (d) => d.toLocaleDateString("en-CA", { timeZone: "America/New_York" });

/** One day's status across the three games (YYYY-MM-DD, US Eastern). */
export function dayStatus(date) {
  const g = read(`grids:state:daily:${date}`), db = read(`db:daily:${date}`), mc = read(`mc:daily:${gameNumber(date)}`);
  const filled = g ? Object.keys(g.cells || {}).length : 0;
  const rarity = g ? Math.round(Object.values(g.cells || {}).reduce((s, c) => s + c.pct, 0) + (9 - filled) * 100) : 0;
  const mcDone = !!(mc && (mc.done || mc.won || mc.over || (mc.guesses || []).length >= 8));
  return {
    grids: { done: !!g?.done, label: g?.done ? `${filled}/9 · rarity ${rarity}` : g ? `${filled}/9 so far` : "Not started" },
    deep: { done: !!db, label: db ? `${db.score}/700` : "Not started" },
    mc: { done: mcDone, label: mc ? (mc.won ? `Solved in ${(mc.guesses || []).length}` : mcDone ? "Missed" : `${(mc.guesses || []).length} guesses so far`) : "Not started" },
  };
}
/** Consecutive days (ending today, or yesterday if today isn't finished yet) with all three games completed. */
export function gauntletStreak(today = new Date()) {
  let n = 0;
  const d = new Date(today);
  for (let i = 0; i < 366; i++, d.setDate(d.getDate() - 1)) {
    const s = dayStatus(et(d));
    if (s.grids.done && s.deep.done && s.mc.done) n++;
    else if (i > 0 || n) break;                        // today may still be in progress
  }
  return n;
}
export function renderGauntlet(el) {
  const date = et(new Date()), s = dayStatus(date), done = [s.grids, s.deep, s.mc].filter((x) => x.done).length, streak = gauntletStreak();
  const tile = (href, name, x) => `<a class="gx-tile press${x.done ? " done" : ""}" href="${href}"><span class="gx-check">${x.done ? "✓" : ""}</span><b>${name}</b><small>${esc(x.label)}</small></a>`;
  el.innerHTML = `<section class="gauntlet"><div class="gx-head"><b>Daily Gauntlet</b><span class="gx-meta">${done}/3 today · 🔥 ${streak}-day streak</span></div>
    <div class="gx-grid">${tile("grids.html", "HoopGrids", s.grids)}${tile("deepbench.html", "Deep Bench", s.deep)}${tile("mcconnell.html", "Mystery Player", s.mc)}</div>
    ${done === 3 ? `<button class="btn ghost press gx-share" type="button">Share today's recap</button>` : ""}</section>`;
  el.querySelector(".gx-share")?.addEventListener("click", async () => {
    const t = `Hooptrax Daily Gauntlet ${date} ✅✅✅\nHoopGrids ${s.grids.label}\nDeep Bench ${s.deep.label}\nMystery Player ${s.mc.label}\n🔥 ${streak}-day streak · Hooptrax.com`;
    try { if (navigator.share) await navigator.share({ text: t }); else { await navigator.clipboard.writeText(t); el.querySelector(".gx-share").textContent = "Copied!"; } } catch {}
  });
}
