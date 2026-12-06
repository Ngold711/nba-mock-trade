// Step-by-step navigation history.
//
// Two layers, one stack:
//  - Pages (live.html → index.html → …) live in sessionStorage `htx:nav` as [{ t: title, u: url }]. Each page load
//    pushes itself; a back/forward traversal (including iOS edge-swipe and bfcache restores) trims the stack to the
//    page it landed on. Tapping a bottom tab, the top nav or the logo resets the stack to that tab's root.
//  - In-page steps (sheets: Team Hub → Player → Compare, Game Center, League Leaders…, and Ask Hooptrax) each push
//    a history entry with pushState, so the header/sheet `< Back` and the browser/iOS back gesture both pop exactly
//    one step. Closing an overlay with its X drops all of its steps at once.
//
//   navHistory()            → [{ t, u }, …, …in-page step labels]
//   pushStep({ owner, label, onBack })   label: string | () => string; onBack runs when that step is popped
//   dropSteps(owner)        → remove every step of an overlay (X / backdrop / drag-dismiss) without running onBack
//   back()                  → one step back (in-page step if any, else previous page)
//   prevLabel()             → the label a `< Back` button should show
const KEY = "htx:nav", RESET = "htx:navReset", POP = "htx:navPop", MAX = 30;
const ss = {
  get(k) { try { return sessionStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { sessionStorage.setItem(k, v); } catch {} },
  del(k) { try { sessionStorage.removeItem(k); } catch {} },
};

export const PAGE_TITLES = {
  "live.html": "Live", "gmlab.html": "GM Lab", "archive.html": "Almanac", "arcade.html": "Arcade",
  "index.html": "Trade Machine", "draft.html": "Draft Sim", "awards.html": "Awards", "reference.html": "Almanac",
  "kicks.html": "Whose Kicks?", "grids.html": "HoopGrids", "zoom.html": "Zoom In", "whoplays.html": "Who He Play For?",
  "deepbench.html": "NBA Niche", "tierlist.html": "Tier List", "hilo.html": "Higher or Lower", "mcconnell.html": "Wordle",
};
const pageOf = (u) => (new URL(u, location.href).pathname.split("/").pop() || "live.html");
const urlKey = (u) => { const x = new URL(u, location.href); return (x.pathname.split("/").pop() || "live.html") + x.search; };

let pages = [];                 // page stack (persisted)
const steps = [];               // in-page steps (this document only)
let skipPops = 0;
const listeners = new Set();
const notify = () => listeners.forEach((f) => { try { f(); } catch {} });
const load = () => { try { const a = JSON.parse(ss.get(KEY) || "[]"); return Array.isArray(a) ? a.filter((x) => x && x.u) : []; } catch { return []; } };
const save = () => ss.set(KEY, JSON.stringify(pages.slice(-MAX)));

/** Reconcile the page stack with how this page was reached. Exported for tests. */
export function reconcile(stack, cur, { type = "navigate", reset = false, pop = false } = {}) {
  if (reset || !stack.length) return [cur];
  const at = stack.map((x) => x.u).lastIndexOf(cur.u);
  if (type === "back_forward" || pop) return at >= 0 ? [...stack.slice(0, at), cur] : [...stack, cur].slice(-MAX);
  if (stack.at(-1).u === cur.u) return [...stack.slice(0, -1), cur];     // reload / same page
  return [...stack, cur].slice(-MAX);
}

let mounted = false, curTitle = "";
export function initNav({ title } = {}) {
  if (mounted || typeof window === "undefined") return;
  mounted = true;
  curTitle = title || PAGE_TITLES[pageOf(location.href)] || document.title.split(/[·|–-]/)[0].trim();
  const sync = (type) => {
    const reset = ss.get(RESET) === "1", pop = ss.get(POP) === "1"; ss.del(RESET); ss.del(POP);
    pages = reconcile(load(), { t: curTitle, u: urlKey(location.href) }, { type, reset, pop });
    save(); notify();
  };
  sync(performance.getEntriesByType?.("navigation")?.[0]?.type || "navigate");
  // bfcache restore (Safari edge-swipe back): the script doesn't re-run, so reconcile here
  addEventListener("pageshow", (e) => { if (e.persisted) { steps.length = 0; sync("back_forward"); } });
  // A stale in-page entry from before a reload/navigation has no step to pop: step past it.
  if (history.state?.htxStep) history.replaceState(null, "");
  addEventListener("popstate", () => {
    if (skipPops > 0) { skipPops--; return; }
    const s = steps.pop();
    if (s) { s.onBack?.(); notify(); }
  });
  // Bottom tabs / top nav / logo: jump to the tab's root and clear the stack.
  document.addEventListener("click", (e) => {
    const a = e.target.closest?.(".tabbar a, .topnav a, .brand-link, .nav-hub");
    if (a) ss.set(RESET, "1");
  }, true);
}

export function navHistory() { return [...pages, ...steps.map((s) => ({ t: label(s), step: true }))]; }
const label = (s) => (typeof s.label === "function" ? s.label() : s.label) || "Back";

export function pushStep({ owner, label: l, onBack }) {
  steps.push({ owner, label: l, onBack });
  try { history.pushState({ htxStep: steps.length }, ""); } catch {}
  notify();
}
/** Remove all steps an overlay owns (it closed itself). */
export function dropSteps(owner) {
  let n = 0;
  while (steps.length && steps.at(-1).owner === owner) { steps.pop(); n++; }
  for (let i = steps.length - 1; i >= 0; i--) if (steps[i].owner === owner) { steps.splice(i, 1); n++; }
  if (n) { skipPops++; try { history.go(-n); } catch { skipPops--; } }
  notify();
}
export const stepCount = (owner) => steps.filter((s) => !owner || s.owner === owner).length;

/** Label for the `< Back` button: the screen one step down. */
export function prevLabel() {
  if (steps.length >= 2) return label(steps.at(-2));
  if (steps.length === 1) return curTitle || "Back";
  return pages.length > 1 ? pages.at(-2).t : null;
}
export const prevPage = () => (pages.length > 1 ? pages.at(-2) : null);
export const canGoBack = () => steps.length > 0 || pages.length > 1;

export function back() {
  if (steps.length) { history.back(); return; }
  if (pages.length < 2) return;
  const prev = pages.at(-2);
  ss.set(POP, "1");
  // Prefer a real history traversal so the browser stack and iOS swipe stay in step; fall back to a link.
  const sameOrigin = (() => { try { return new URL(document.referrer).origin === location.origin; } catch { return false; } })();
  if (sameOrigin && history.length > 1) {
    let left = false; addEventListener("pagehide", () => { left = true; }, { once: true });
    history.back();
    setTimeout(() => { if (!left) location.href = prev.u; }, 700);
  } else location.href = prev.u;
}
export function onNavChange(f) { listeners.add(f); return () => listeners.delete(f); }
