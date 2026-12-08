// <AmbientTickerBackdrop />: a fixed, full-screen layer of 8 slow ticker lanes behind every page.
// Lanes alternate direction (odd →, even ←) at 50–80s per cycle; content is live (GET /api/ambient-ticker:
// scores, nightly and season leaders, cap/apron lines, ESPN news), refreshed every 2 minutes and cached in
// localStorage so the next page paints it instantly.
//
// It sits underneath all content (z-index −1 under the root stacking context, pointer-events: none, aria-hidden),
// so cards, tables, bars and buttons keep their own solid surfaces on top. It pauses with prefers-reduced-motion,
// when the tab is hidden, and when a sheet or chat covers the page.
import { esc } from "./avatar.js";

const LS = "htx:ambient";
const SPEEDS = [62, 74, 55, 80, 66, 50, 71, 58];          // seconds per cycle, per lane
const CSS = `
.amb { position: fixed; inset: 0; z-index: -1; pointer-events: none; overflow: hidden; contain: strict;
  display: flex; flex-direction: column; justify-content: space-evenly; padding: 3.5rem 0 4.5rem; user-select: none; }
.amb-lane { position: relative; height: 1.6rem; overflow: hidden; border-top: 1px solid var(--amb-line); border-bottom: 1px solid var(--amb-line); }
.amb-track { position: absolute; left: 0; top: 0; height: 100%; display: flex; align-items: center; white-space: nowrap; will-change: transform;
  animation: ambL var(--d, 60s) linear infinite; }
.amb-lane.rev .amb-track { animation-name: ambR; }
@keyframes ambL { from { transform: translate3d(-50%, 0, 0); } to { transform: translate3d(0, 0, 0); } }
@keyframes ambR { from { transform: translate3d(0, 0, 0); } to { transform: translate3d(-50%, 0, 0); } }
.amb-i { padding: 0 1.6rem; font: 600 13px/1 var(--font-mono, ui-monospace, Menlo, monospace); font-variant-numeric: tabular-nums;
  letter-spacing: 0.06em; color: var(--amb-navy); }
.amb-i::after { content: "•"; margin-left: 3.2rem; color: var(--amb-line-strong); }
.amb-i.k-up, .amb-i.k-cap { color: var(--amb-green); } .amb-i.k-news { color: var(--amb-orange); } .amb-i.k-court { color: var(--amb-line-strong); letter-spacing: 0.4em; }
.amb-lane:nth-child(3n) .amb-i.k-score { color: var(--amb-orange); }
.amb.paused .amb-track, html.chat-open .amb-track { animation-play-state: paused; }
@media (prefers-reduced-motion: reduce) { .amb-track { animation-play-state: paused !important; } }
@media print { .amb { display: none; } }
:root, :root[data-theme="dark"] { --amb-navy: rgba(255,255,255,.075); --amb-green: rgba(52,211,153,.09); --amb-orange: rgba(240,128,72,.09); --amb-line: rgba(255,255,255,.025); --amb-line-strong: rgba(255,255,255,.06); }
:root[data-theme="light"] { --amb-navy: rgba(19,34,56,.065); --amb-green: rgba(27,67,50,.07); --amb-orange: rgba(217,93,36,.07); --amb-line: rgba(27,67,50,.035); --amb-line-strong: rgba(19,34,56,.07); }
`;

const read = () => { try { return JSON.parse(localStorage.getItem(LS) || "null"); } catch { return null; } };
const write = (v) => { try { localStorage.setItem(LS, JSON.stringify(v)); } catch {} };

/** Repeat a lane's items until one copy is wider than the screen, then render two copies for a seamless loop. */
function laneHtml(items) {
  const one = items.length ? items : [{ t: "◯", k: "court" }];
  const approx = (list) => list.reduce((w, x) => w + String(x.t).length * 8.4 + 64, 0);
  let copy = [...one]; while (approx(copy) < Math.max(1400, (typeof innerWidth === "number" ? innerWidth : 1400) * 1.2)) copy = copy.concat(one);
  const html = copy.map((x) => `<span class="amb-i k-${esc(x.k || "score")}">${esc(x.t)}</span>`).join("");
  return html + html;
}

let el = null;
export function mountAmbient() {
  if (el || typeof document === "undefined") return el;
  const style = document.createElement("style"); style.textContent = CSS; document.head.append(style);
  el = document.createElement("div"); el.className = "amb"; el.setAttribute("aria-hidden", "true");
  el.innerHTML = SPEEDS.map((s, i) => `<div class="amb-lane${i % 2 ? " rev" : ""}" style="--d:${s}s"><div class="amb-track"></div></div>`).join("");
  document.body.prepend(el);
  const paint = (lanes) => { if (!Array.isArray(lanes)) return; el.querySelectorAll(".amb-track").forEach((t, i) => { const h = laneHtml(lanes[i % lanes.length] || []); if (t.dataset.h !== h) { t.innerHTML = h; t.dataset.h = h; } }); };
  paint(read()?.lanes || Array.from({ length: 8 }, () => []));
  const load = () => fetch("/api/ambient-ticker").then((r) => (r.ok ? r.json() : null)).then((j) => { if (j?.data?.lanes) { paint(j.data.lanes); write({ lanes: j.data.lanes, at: Date.now() }); } }).catch(() => {});
  const fresh = read(); if (!fresh || Date.now() - (fresh.at || 0) > 60e3) load();
  setInterval(() => { if (!document.hidden) load(); }, 120e3);
  // pause while hidden or while a sheet covers the page (saves battery; nothing to see)
  const sync = () => el.classList.toggle("paused", document.hidden || !!document.querySelector(".scrim.on"));
  document.addEventListener("visibilitychange", sync);
  new MutationObserver(sync).observe(document.body, { subtree: true, attributes: true, attributeFilter: ["class"] });
  return el;
}
