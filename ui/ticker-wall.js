// <StockTickerWall />: a full-viewport, top-to-bottom stock-exchange ticker wall behind every page (all four tabs).
//
// Layout: ~20–24 rows of 38px ledger lines from behind the header down behind the bottom nav, each row scrolling one
// pool of live quotes (scores, box-score movers vs. season average, season leaders, official 2K27 ratings, injuries,
// news, projected cap lines) at its own speed (26–44s per loop, alternating direction, GPU translate3d). The wall's own
// surface is the frosted glass (it blurs the court texture under it); the quotes stay crisp on top.
//
// Layering: the wall sits under all content (z-index −1 under the root stacking context, which paints the same as the
// spec's "wall 0 / foreground 10": every card, bar and control keeps its own solid surface above it). Its container is
// pointer-events: none and only the quote <button>s take pointer events. Because page wrappers (main, .wrap, grids)
// still cover the wall as hit targets, a capturing click handler forwards a tap that lands on exposed whitespace (no
// surface, no text, nothing interactive under the finger) to the quote underneath:
//   score → that game's box score · player → Almanac profile · injury/news → the Live Injuries / News view.
// Hover (mouse) or press (touch) over a row's exposed area pauses just that row.
//
// Rows keep their phase across page loads (animation-delay is derived from the wall clock) and the last data is cached
// in localStorage, so switching tabs never visibly resets the wall. Motion stops for prefers-reduced-motion, a hidden
// tab, or an open sheet/chat.
import { esc } from "./avatar.js";

const LS = "htx:tickerwall";
const ROW = 38;                                   // px per ledger row
const SPEEDS = [34, 28, 41, 30, 37, 26, 44, 32, 39, 29, 35, 42, 27, 38, 31, 43, 33, 40, 36, 26, 44, 30, 38, 34, 28, 41, 32, 37];
// Which pool each row shows (cycled); neighbours differ so the wall reads like a mixed exchange board.
const PATTERN = ["scores", "movers", "injuries", "leaders", "ratings", "news", "scores", "movers", "cap", "injuries", "leaders", "news", "ratings", "movers"];
const CSS = `
.tw { position: fixed; inset: 0; z-index: -1; overflow: hidden; pointer-events: none; user-select: none; -webkit-user-select: none;
  background: var(--tw-glass); -webkit-backdrop-filter: blur(10px); backdrop-filter: blur(10px); contain: layout paint; }
.tw-row { position: relative; height: ${ROW}px; overflow: hidden; border-bottom: 1px solid var(--tw-line); }
.tw-track { position: absolute; left: 0; top: 0; height: 100%; display: flex; align-items: center; white-space: nowrap;
  will-change: transform; transform: translate3d(0,0,0); backface-visibility: hidden; animation: twL var(--d, 34s) linear infinite; animation-delay: var(--p, 0s); }
.tw-row.rev .tw-track { animation-name: twR; }
@keyframes twL { from { transform: translate3d(0,0,0); } to { transform: translate3d(-50%,0,0); } }
@keyframes twR { from { transform: translate3d(-50%,0,0); } to { transform: translate3d(0,0,0); } }
.tw-i { pointer-events: auto; appearance: none; border: 0; background: none; margin: 0; padding: 0 22px; height: 100%; cursor: pointer;
  font: 600 12px/1 var(--font-mono, ui-monospace, "SF Mono", Menlo, Consolas, monospace); font-variant-numeric: tabular-nums; letter-spacing: .04em;
  color: var(--tw-ink); white-space: nowrap; position: relative; -webkit-tap-highlight-color: transparent; }
.tw-i::after { content: ""; position: absolute; right: -2px; top: 50%; width: 3px; height: 3px; margin-top: -1.5px; border-radius: 50%; background: var(--tw-line-strong); }
.tw-i.nil { cursor: default; }
.tw-i b { font-weight: 600; } .tw-i .up { color: var(--tw-up); } .tw-i .down { color: var(--tw-down); }
.tw-i.hot { color: var(--tw-ink-hot); text-decoration: underline; text-underline-offset: 3px; }
.tw-row.hold .tw-track, .tw.paused .tw-track, html.chat-open .tw-track { animation-play-state: paused; }
@media (prefers-reduced-motion: reduce) { .tw-track { animation-play-state: paused !important; } }
@media print { .tw { display: none; } }
/* Contrast safeguard: text that floats straight on the wall (page titles, view headings, ledes, footers) gets a soft halo
   in the wall's own glass colour, so the quotes behind it fade out around every letter. */
.large-title, .hub-title, #viewTitle, .toolbar h2, .hub-lede, .group-h, .nba-live, #dayLabel, .page-head h1, .page-head h2, .dk-head h2,
.fine, .app-footer-note, .mt-change, .arch-sub, .enc-lede {
  text-shadow: 0 0 1px var(--tw-halo), 0 0 5px var(--tw-halo), 0 0 10px var(--tw-halo), 0 0 16px var(--tw-halo), 0 0 22px var(--tw-halo); }
:root, :root[data-theme="dark"] { --tw-glass: rgba(18,20,24,.82); --tw-halo: #121418; --tw-line: rgba(255,255,255,.07); --tw-line-strong: rgba(255,255,255,.16);
  --tw-ink: rgba(226,232,240,.36); --tw-ink-hot: rgba(240,244,250,.9); --tw-up: rgba(76,195,138,.78); --tw-down: rgba(232,98,94,.8); }
:root[data-theme="light"] { --tw-glass: rgba(248,247,244,.78); --tw-halo: #F8F7F4; --tw-line: rgba(0,0,0,.06); --tw-line-strong: rgba(0,0,0,.14);
  --tw-ink: rgba(22,30,42,.40); --tw-ink-hot: rgba(22,30,42,.92); --tw-up: rgba(30,126,80,.82); --tw-down: rgba(200,62,59,.82); }
`;

const read = () => { try { return JSON.parse(localStorage.getItem(LS) || "null"); } catch { return null; } };
const write = (v) => { try { localStorage.setItem(LS, JSON.stringify(v)); } catch {} };

/** Split a quote into its plain part and the coloured tail (▲ +7.0 / ▼ −1.2 / (OUT) ▼). */
function quoteHtml(q) {
  const t = String(q.t || "");
  const m = q.k !== "flat" ? t.match(/^(.*?)(\s(?:\(OUT\)|[▲▼]).*)$/) : null;
  return m ? `${esc(m[1])}<b class="${q.k === "up" ? "up" : "down"}">${esc(m[2])}</b>` : esc(t);
}
const actAttr = (a) => (!a ? "" : a.g ? ` data-g="${esc(a.g)}"` : a.p ? ` data-p="${esc(a.p)}"` : a.v ? ` data-v="${esc(a.v)}"` : "");

/** The quotes for row i: its pattern pool (falling back to any pool with data), rotated so repeated pools differ by row. */
export function rowQuotes(pools, i) {
  const order = [PATTERN[i % PATTERN.length], ...PATTERN];
  const name = order.find((k) => pools?.[k]?.length);
  if (!name) return [];
  const list = pools[name], lap = Math.floor(i / PATTERN.length) + PATTERN.slice(0, i % PATTERN.length).filter((k) => k === name).length;
  const off = (lap * 5) % list.length;
  return [...list.slice(off), ...list.slice(0, off)];
}

/** One seamless loop: repeat quotes until one copy spans the screen (capped near 1.6× wide), then render two copies. */
export function rowHtml(quotes, vw = 1400) {
  if (!quotes.length) return "";
  const est = (q) => String(q.t).length * 8.2 + 44;
  const need = Math.max(720, vw * 1.15), cap = Math.max(need, vw * 1.6);
  const copy = []; let w = 0, n = 0;
  while ((w < need || (w < cap && n < quotes.length)) && n < quotes.length * 8) { const q = quotes[n % quotes.length]; copy.push(q); w += est(q); n++; }
  const html = copy.map((q) => `<button type="button" tabindex="-1" class="tw-i${q.a ? "" : " nil"}"${actAttr(q.a)}>${quoteHtml(q)}</button>`).join("");
  return html + html;
}

// ---------- taps & hover over exposed whitespace ----------
const INTERACTIVE = "a,button,input,select,textarea,label,summary,details[open]>*,[role=button],[role=tab],[role=link],[tabindex],[contenteditable],[data-player],[data-team-hub],[onclick],img,svg,canvas,video,iframe";
function isWhitespace(target) {
  if (!(target instanceof Element) || target.closest(".tw")) return false;
  if (document.querySelector(".scrim.on") || document.documentElement.classList.contains("chat-open")) return false;
  for (let el = target; el && el !== document.documentElement; el = el.parentElement) {
    if (el.matches(INTERACTIVE)) return false;
    if (el === document.body) break;                       // the body's paint (court texture) lies under the wall
    const cs = getComputedStyle(el);
    if (cs.cursor === "pointer" || cs.backgroundImage !== "none") return false;
    const bg = cs.backgroundColor.match(/[\d.]+/g);
    if (bg && (bg.length < 4 ? true : Number(bg[3]) > 0.04)) return false;
    if (el === target && [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) return false;
  }
  return true;
}
const itemAt = (x, y) => document.elementsFromPoint(x, y).find((e) => e.classList?.contains("tw-i")) || null;

function activate(item) {
  const { g, p, v } = item.dataset;
  if (p) return dispatchEvent(new CustomEvent("htx:profile", { detail: { id: String(p) } }));
  if (!g && !v) return;
  const ev = new CustomEvent("htx:ticker", { cancelable: true, detail: g ? { game: g } : { view: v } });
  if (!dispatchEvent(ev)) return;                                       // the Live page opened it in place
  location.href = g ? `live.html?game=${encodeURIComponent(g)}` : `live.html#${encodeURIComponent(v)}`;
}

let el = null;
export function mountTickerWall() {
  if (el || typeof document === "undefined") return el;
  const style = document.createElement("style"); style.textContent = CSS; document.head.append(style);
  el = document.createElement("div"); el.className = "tw"; el.setAttribute("aria-hidden", "true");
  document.body.prepend(el);
  let pools = read()?.pools || {}, rows = 0, vw = 0;
  const build = () => {
    const n = Math.max(20, Math.ceil(innerHeight / ROW) + 1), w = innerWidth;
    if (n !== rows || Math.abs(w - vw) > 80) {
      rows = n; vw = w;
      const now = Date.now() / 1000;
      el.innerHTML = Array.from({ length: n }, (_, i) => { const d = SPEEDS[i % SPEEDS.length];
        return `<div class="tw-row${i % 2 ? " rev" : ""}" style="--d:${d}s;--p:-${((now + i * 7.3) % d).toFixed(2)}s"><div class="tw-track"></div></div>`; }).join("");
    }
    el.querySelectorAll(".tw-track").forEach((t, i) => { const h = rowHtml(rowQuotes(pools, i), vw); if (t.dataset.h !== h) { t.innerHTML = h; t.dataset.h = h; } });
  };
  build();
  let rz = 0; addEventListener("resize", () => { clearTimeout(rz); rz = setTimeout(build, 200); });
  const load = () => fetch("/api/ticker-wall").then((r) => (r.ok ? r.json() : null)).then((j) => {
    if (j?.data?.pools) { pools = j.data.pools; build(); write({ pools, at: Date.now() }); } }).catch(() => {});
  const fresh = read(); if (!fresh || Date.now() - (fresh.at || 0) > 45e3) load();
  setInterval(() => { if (!document.hidden) load(); }, 90e3);

  // Taps: a quote hit directly (nothing above it) is a plain button click; a tap on exposed whitespace is forwarded.
  el.addEventListener("click", (e) => { const b = e.target.closest(".tw-i"); if (b) activate(b); });
  document.addEventListener("click", (e) => {
    if (e.defaultPrevented || e.button !== 0 || !isWhitespace(e.target)) return;
    const b = itemAt(e.clientX, e.clientY); if (b) { e.preventDefault(); activate(b); }
  }, true);
  // Hover (mouse) / press (touch) over exposed area pauses that row and lights the quote under the pointer.
  let held = null, hot = null, raf = 0, release = 0;
  const clear = () => { held?.classList.remove("hold"); hot?.classList.remove("hot"); held = hot = null; };
  const probe = (x, y, target) => {
    if (!isWhitespace(target)) return clear();
    const row = el.children[Math.floor(y / ROW)] || null, b = itemAt(x, y);
    if (row !== held) { held?.classList.remove("hold"); row?.classList.add("hold"); held = row; }
    if (b !== hot) { hot?.classList.remove("hot"); b?.classList.add("hot"); hot = b; }
  };
  document.addEventListener("pointermove", (e) => { if (e.pointerType !== "mouse") return; const { clientX: x, clientY: y, target } = e;
    cancelAnimationFrame(raf); raf = requestAnimationFrame(() => probe(x, y, target)); }, { passive: true });
  document.addEventListener("pointerdown", (e) => { if (e.pointerType === "mouse") return; clearTimeout(release); probe(e.clientX, e.clientY, e.target); }, { passive: true });
  const letGo = (e) => { if (e.pointerType !== "mouse") { clearTimeout(release); release = setTimeout(clear, 1400); } };
  document.addEventListener("pointerup", letGo, { passive: true }); document.addEventListener("pointercancel", letGo, { passive: true });
  document.addEventListener("mouseleave", clear);

  const sync = () => el.classList.toggle("paused", document.hidden || !!document.querySelector(".scrim.on"));
  document.addEventListener("visibilitychange", sync);
  new MutationObserver(sync).observe(document.body, { subtree: true, attributes: true, attributeFilter: ["class"] });
  return el;
}
