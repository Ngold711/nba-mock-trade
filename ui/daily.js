// The Hooptrax Daily: the folded front page at the top of News, and the full-screen broadsheet it unfolds into.
// Plus the floating launcher on Live (bottom-left), with an unread dot for a fresh edition; the paper unfolds from it.
// Data: /api/daily (service/daily-edition.js) — one front page per slate, printed 5 minutes after the last final.
import { esc } from "./avatar.js";
import { userKey } from "./scoped.js";

const FONTS = "https://fonts.googleapis.com/css2?family=UnifrakturMaguntia&family=Playfair+Display:ital,wght@0,600;0,700;0,800;0,900;1,500&family=Source+Serif+4:ital,opsz,wght@0,8..60,400;0,8..60,600;1,8..60,400&display=swap";
const KICKER = { game: "Final", trade: "Trade", agreed: "Agreement", signing: "Signing", contract: "Contract", release: "Release", fire: "Front Office", hire: "Front Office", suspension: "Discipline", injury: "Injury Report", news: "League", rumor: "Report", assignment: "Assignment", other: "Transaction" };
const ROMAN = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X"];

const etToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
const shift = (d, n) => { const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const longDate = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", weekday: "long", month: "long", day: "numeric", year: "numeric" }).toUpperCase();
const pillLabel = (d) => { const t = etToday(); if (d === t) return "Today"; if (d === shift(t, -1)) return "Yesterday"; const x = new Date(`${d}T12:00:00Z`); return `${x.toLocaleDateString("en-US", { timeZone: "UTC", weekday: "short" })} ${x.getUTCDate()}`; };
/** Volume = NBA season (I = 2026–27, which this paper launched in); a season turns over in October. */
const volume = (d) => { const [y, m] = d.split("-").map(Number); const v = (m >= 10 ? y : y - 1) - 2026; return ROMAN[Math.max(0, v)] || String(v + 1); };

/** GET /api/daily with retries while the server is still putting the edition together (503 "warming"). */
async function load(date) {
  const until = Date.now() + 25e3;
  for (;;) {
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 12e3);
    try {
      const r = await fetch(`/api/daily${date ? `?date=${date}` : ""}`, { signal: ctl.signal });
      if (r.ok) return (await r.json()).data;
      if (r.status !== 503 || Date.now() > until) return null;
    } catch { if (Date.now() > until) return null; } finally { clearTimeout(t); }
    await new Promise((r) => setTimeout(r, 2000));
  }
}

let cssDone = false;
function css() {
  if (cssDone) return; cssDone = true;
  const l = document.createElement("link"); l.rel = "stylesheet"; l.href = FONTS; document.head.append(l);
  const s = document.createElement("style"); s.textContent = STYLE; document.head.append(s);
}

const etTime = (iso) => new Date(iso).toLocaleTimeString("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "2-digit" });
/** Tonight's edition, while it isn't out yet. */
function statusLine(t) {
  if (!t || t.published) return "";
  if (t.offDay) return "Tonight's edition · prints 10:00 PM ET";
  if (t.printsAt) return `Tonight's edition · prints ${etTime(t.printsAt)} ET`;
  return "Tonight's edition · prints 5m after final buzzer";
}
/* unread: the newest edition date this person has opened (per account on shared devices) */
const SEEN = "daily:seen";
const seenDate = () => { try { return localStorage.getItem(userKey(SEEN)) || ""; } catch { return ""; } };
const markSeen = (d) => { try { if (d) localStorage.setItem(userKey(SEEN), d); } catch {} dispatchEvent(new Event("htx:daily-seen")); };

let shared = null;                                                    // one /api/daily load for the card and the launcher
const latest = () => (shared ||= load().then((d) => { if (!d) shared = null; return d; }));
setInterval(() => { shared = null; }, 5 * 60e3);                     // pick up a new edition on the next look

/* ---------------- the folded card ---------------- */
export function mountDailyCard(el) {
  if (!el) return; css();
  el.innerHTML = `<button type="button" class="dly-card" aria-label="Open The Hooptrax Daily"><span class="dly-fold" aria-hidden="true"></span>
    <span class="dly-card-mast">The Hooptrax Daily</span><span class="dly-card-date"></span><span class="dly-card-head">&nbsp;</span>
    <span class="dly-card-foot"><span class="dly-card-go">Unfold Edition</span><span class="dly-card-status" hidden></span></span></button>`;
  const btn = el.querySelector(".dly-card");
  let first = null;
  latest().then((d) => {
    first = d;
    const e = d?.edition;
    el.querySelector(".dly-card-date").textContent = e ? `No. ${e.number} · ${new Date(`${e.date}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" })}` : "";
    el.querySelector(".dly-card-head").textContent = e?.lead?.headline || (d ? "No stories in this edition" : "Edition unavailable");
    const st = el.querySelector(".dly-card-status"), line = statusLine(d?.tonight);
    st.textContent = line; st.hidden = !line;
  });
  btn.addEventListener("click", () => openDaily(first, { from: btn }));
}

/* ---------------- the floating launcher (Live) ---------------- */
const ICON = `<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round"><path d="M4 5.5h12.5v13a1.5 1.5 0 0 0 1.5 1.5H5.5A1.5 1.5 0 0 1 4 18.5z"/><path d="M16.5 9H20v9.5a1.5 1.5 0 0 1-3 0"/><path d="M7 9h6.5M7 12.5h6.5M7 16h4"/></svg>`;
export function mountDailyLauncher() {
  css();
  if (document.querySelector(".dly-fab")) return;
  const b = document.createElement("button");
  b.type = "button"; b.className = "dly-fab"; b.setAttribute("aria-label", "Open The Hooptrax Daily");
  b.innerHTML = `${ICON}<span>Daily</span><i class="dly-dot" hidden aria-hidden="true"></i>`;
  document.body.append(b);
  const dot = b.querySelector(".dly-dot");
  const paint = (d) => { const newest = d?.dates?.[0]; const fresh = Boolean(newest && newest !== seenDate()); dot.hidden = !fresh; b.setAttribute("aria-label", `Open The Hooptrax Daily${fresh ? " (new edition)" : ""}`); };
  let data = null;
  const refresh = () => latest().then((d) => { data = d; paint(d); });
  refresh();
  addEventListener("htx:daily-seen", () => paint(data));
  setInterval(refresh, 5 * 60e3 + 1000);
  b.addEventListener("click", () => openDaily(data, { from: b }));
}

/* ---------------- the broadsheet ---------------- */
let open = null;
const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
/** Open the broadsheet. `from`: the element it unfolds out of (and folds back into). */
export function openDaily(preloaded = null, { from = null } = {}) {
  if (open) return; css();
  const ov = document.createElement("div");
  ov.className = "dly-ov"; ov.setAttribute("role", "dialog"); ov.setAttribute("aria-modal", "true"); ov.setAttribute("aria-label", "The Hooptrax Daily");
  ov.innerHTML = `<div class="dly-bar"><button type="button" class="dly-x" aria-label="Close">×</button><div class="dly-dates" role="tablist" aria-label="Edition"></div></div>
    <div class="dly-stage"><article class="dly-paper" tabindex="-1"><div class="dly-crease" aria-hidden="true"></div><div class="dly-body"><p class="dly-wait">Printing…</p></div></article></div>`;
  document.body.append(ov); document.documentElement.classList.add("dly-lock");
  const paper = ov.querySelector(".dly-paper"), body = ov.querySelector(".dly-body"), datesEl = ov.querySelector(".dly-dates");
  // unfold from the launcher: the paper scales out of (and back into) the button's corner
  const origin = () => {
    if (!from?.isConnected) { paper.style.transformOrigin = "50% 0"; return; }
    // the paper's untransformed box (getBoundingClientRect would include the current scale)
    const a = from.getBoundingClientRect(), stage = ov.querySelector(".dly-stage");
    const left = paper.offsetLeft, top = paper.offsetTop - stage.scrollTop;
    paper.style.transformOrigin = `${a.left + a.width / 2 - left}px ${a.top + a.height / 2 - top}px`;
    ov.classList.add("from-icon");
  };
  const close = () => {
    if (ov.classList.contains("out")) return;
    origin(); ov.classList.add("out"); document.removeEventListener("keydown", onKey);
    setTimeout(() => { ov.remove(); document.documentElement.classList.remove("dly-lock"); open = null; from?.focus?.({ preventScroll: true }); }, reduced() ? 0 : 420);
  };
  const onKey = (e) => { if (e.key === "Escape") close(); };
  document.addEventListener("keydown", onKey);
  ov.querySelector(".dly-x").addEventListener("click", close);
  ov.addEventListener("click", (e) => { if (e.target === ov || e.target.classList.contains("dly-stage")) close(); });
  open = { close };

  let dates = [];
  const show = (d) => {
    dates = d?.dates || dates;
    const cur = d?.edition?.date;
    datesEl.innerHTML = dates.slice(0, 5).map((x) => `<button type="button" role="tab" data-d="${x}" aria-selected="${x === cur}">${pillLabel(x)}</button>`).join("");
    body.innerHTML = d?.edition ? page(d.edition) : `<p class="dly-wait">${d ? "No edition for this date." : "The press is offline. Try again shortly."}</p>`;
    paper.scrollTop = 0; ov.querySelector(".dly-stage").scrollTop = 0;
  };
  datesEl.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-d]"); if (!b || b.getAttribute("aria-selected") === "true") return;
    datesEl.querySelectorAll("[data-d]").forEach((x) => x.setAttribute("aria-selected", String(x === b)));
    body.classList.add("dim"); const d = await load(b.dataset.d); body.classList.remove("dim"); show(d);
  });
  // swipe down (from the top of the sheet) to fold it away
  const stage = ov.querySelector(".dly-stage"); let y0 = null, dy = 0;
  stage.addEventListener("touchstart", (e) => { y0 = stage.scrollTop <= 0 ? e.touches[0].clientY : null; dy = 0; }, { passive: true });
  stage.addEventListener("touchmove", (e) => { if (y0 == null) return; dy = e.touches[0].clientY - y0; if (dy > 0) { paper.style.transition = "none"; paper.style.transform = `translateY(${dy * 0.6}px)`; } }, { passive: true });
  stage.addEventListener("touchend", () => { if (y0 == null) return; paper.style.transition = ""; paper.style.transform = ""; if (dy > 110) close(); y0 = null; });
  origin();
  requestAnimationFrame(() => requestAnimationFrame(() => { ov.classList.add("in"); paper.focus({ preventScroll: true }); }));
  (preloaded ? Promise.resolve(preloaded) : load()).then((d) => { show(d); if (d?.edition && d.edition.date === d.dates?.[0]) markSeen(d.edition.date); });
}

function photo(p) {
  if (!p?.src) return "";
  return `<figure class="dly-fig${p.portrait ? " portrait" : ""}"><img src="${esc(p.src)}" alt="" loading="eager" referrerpolicy="no-referrer" onerror="this.closest('figure').remove()" />${p.caption ? `<figcaption>${esc(p.caption)}</figcaption>` : ""}</figure>`;
}
function scoreBox(s) {
  const aw = s.away.score > s.home.score;
  const ot = s.ot ? `<span class="dly-ot">${s.periods > 5 ? `${s.periods - 4}OT` : "OT"}</span>` : "";
  return `<div class="dly-score"><div class="dly-line"><span class="${aw ? "w" : ""}">${esc(s.away.abbr)} ${s.away.score}</span><i>·</i><span class="${aw ? "" : "w"}">${esc(s.home.abbr)} ${s.home.score}</span>${ot}</div>${s.top ? `<div class="dly-top">${esc(s.top)}</div>` : ""}</div>`;
}
function page(e) {
  const L = e.lead;
  return `<header class="dly-mast"><h1>The Hooptrax Daily</h1>
      <div class="dly-meta"><span>VOL. ${volume(e.date)} · NO. ${e.number}</span><span>${longDate(e.date)}</span><span>${e.publishedAt ? `FINAL EDITION · PUBLISHED ${etTime(e.publishedAt).toUpperCase()} ET` : "FINAL EDITION"}</span></div></header>
    <div class="dly-grid">
      <section class="dly-lead">${L ? `<div class="dly-kick">${KICKER[L.kind] || "League"}</div><h2>${esc(L.headline)}</h2>${photo(L.photo)}<p class="dly-story${L.story.length > 150 ? " cap" : ""}">${esc(L.story)}</p>` : `<p class="dly-wait">A quiet day around the league.</p>`}</section>
      <aside class="dly-side"><h3>In Brief</h3>${e.wire.map((w) => `<div class="dly-brief"><div class="dly-kick">${KICKER[w.kind] || "League"}</div><h4>${esc(w.headline)}</h4><p>${esc(w.story)}</p></div>`).join("") || `<p class="dly-none">No other news.</p>`}</aside>
    </div>
    <section class="dly-scores"><h3>Final Scores</h3>${e.scores.length ? `<div class="dly-score-grid">${e.scores.map(scoreBox).join("")}</div>` : `<p class="dly-none">No games in the last 24 hours.</p>`}</section>
    <footer class="dly-foot">From ESPN scores, box scores and official transactions${e.editor === "gemini" ? " · edited with Gemini, checked against the data" : ""}</footer>`;
}

const STYLE = `
.dly-card{position:relative;display:grid;gap:.3rem;width:100%;text-align:left;margin:0 0 1rem;padding:1.05rem 1.15rem 1rem;border-radius:1rem;border:1px solid rgba(20,20,19,.14);cursor:pointer;
  background:#F9F7F1 linear-gradient(180deg,rgba(255,255,255,.5),rgba(0,0,0,.02));color:#1b1a17;box-shadow:0 1px 2px rgba(0,0,0,.08),0 10px 24px -14px rgba(0,0,0,.35);overflow:hidden;font:inherit;transition:transform .2s cubic-bezier(.22,1,.36,1)}
.dly-card:active{transform:scale(.985)}
.dly-fold{position:absolute;left:0;right:0;top:50%;height:22px;transform:translateY(-50%);background:linear-gradient(180deg,transparent,rgba(0,0,0,.035) 48%,rgba(255,255,255,.4) 52%,transparent);pointer-events:none}
.dly-card-mast{font-family:"UnifrakturMaguntia","Old English Text MT",Georgia,serif;font-size:1.55rem;line-height:1;letter-spacing:.01em}
.dly-card-date{font:600 .68rem/1.2 ui-monospace,SFMono-Regular,Menlo,monospace;letter-spacing:.08em;text-transform:uppercase;opacity:.6;border-bottom:1px solid rgba(20,20,19,.2);padding-bottom:.45rem;min-height:1.2em}
.dly-card-head{font:800 1.08rem/1.22 "Playfair Display",Georgia,serif;margin-top:.15rem}
.dly-card-foot{display:flex;align-items:center;gap:.6rem;flex-wrap:wrap;margin-top:.35rem}
.dly-card-status{order:-1;flex-basis:100%;max-width:max-content;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font:600 .6rem/1.2 ui-monospace,SFMono-Regular,Menlo,monospace;letter-spacing:.05em;text-transform:uppercase;padding:.32rem .55rem;border-radius:999px;border:1px solid currentColor;opacity:.62}
.dly-card-go{justify-self:start;font:700 .78rem/1 -apple-system,system-ui,sans-serif;padding:.5rem .8rem;border-radius:999px;background:#1b1a17;color:#F9F7F1}
:root:not([data-theme="light"]) .dly-card{background:#141413;color:#ECE8DF;border-color:rgba(236,232,223,.14)}
:root:not([data-theme="light"]) .dly-card .dly-fold{background:linear-gradient(180deg,transparent,rgba(0,0,0,.35) 48%,rgba(255,255,255,.05) 52%,transparent)}
:root:not([data-theme="light"]) .dly-card-date{border-color:rgba(236,232,223,.2)}
:root:not([data-theme="light"]) .dly-card-go{background:#ECE8DF;color:#141413}

html.dly-lock,html.dly-lock body{overflow:hidden}
.dly-fab{position:fixed;left:16px;bottom:calc(84px + env(safe-area-inset-bottom));z-index:40;display:inline-flex;align-items:center;gap:.45rem;height:50px;padding:0 1rem 0 .85rem;
  border-radius:999px;border:1.5px solid #1b1a17;background:#F9F7F1;color:#1b1a17;cursor:pointer;font:700 .9rem/1 "Playfair Display",Georgia,serif;letter-spacing:.01em;
  box-shadow:0 1px 2px rgba(0,0,0,.12),0 10px 24px -10px rgba(0,0,0,.45);transition:transform .25s cubic-bezier(.22,1,.36,1),box-shadow .25s}
.dly-fab:hover{transform:translateY(-1px)}.dly-fab:active{transform:scale(.95)}
.dly-fab:focus-visible{outline:2px solid #ea580c;outline-offset:3px}
:root:not([data-theme="light"]) .dly-fab{background:#141413;color:#ECE8DF;border-color:rgba(236,232,223,.55)}
.dly-dot{position:absolute;top:2px;right:4px;width:8px;height:8px;border-radius:50%;background:#e4572e;box-shadow:0 0 0 2px #F9F7F1}
:root:not([data-theme="light"]) .dly-dot{box-shadow:0 0 0 2px #141413}
html.dly-lock .dly-fab{opacity:0;pointer-events:none;transition:opacity .2s}
.dly-ov{--paper:#F9F7F1;--ink:#1b1a17;--rule:rgba(27,26,23,.2);position:fixed;inset:0;z-index:1000;display:flex;flex-direction:column;background:rgba(10,10,10,0);transition:background .35s}
:root:not([data-theme="light"]) .dly-ov{--paper:#141413;--ink:#ECE8DF;--rule:rgba(236,232,223,.2)}
.dly-ov.in{background:rgba(10,10,10,.78)}
.dly-ov.out{background:rgba(10,10,10,0)}
.dly-bar{display:flex;align-items:center;gap:.6rem;padding:max(.6rem,env(safe-area-inset-top)) .8rem .6rem;opacity:0;transition:opacity .3s .2s}
.dly-ov.in .dly-bar{opacity:1}.dly-ov.out .dly-bar{opacity:0;transition-delay:0s}
.dly-x{flex:none;width:2.25rem;height:2.25rem;border-radius:999px;border:0;background:rgba(255,255,255,.16);color:#fff;font:400 1.5rem/1 system-ui,sans-serif;cursor:pointer;backdrop-filter:blur(10px)}
.dly-dates{display:flex;gap:.3rem;overflow-x:auto;scrollbar-width:none;padding:.2rem;border-radius:999px;background:rgba(255,255,255,.14);backdrop-filter:blur(10px)}
.dly-dates button{flex:none;border:0;border-radius:999px;padding:.42rem .75rem;background:transparent;color:rgba(255,255,255,.85);font:600 .78rem/1 -apple-system,system-ui,sans-serif;cursor:pointer;white-space:nowrap}
.dly-dates button[aria-selected="true"]{background:#fff;color:#111}
.dly-stage{flex:1;overflow:auto;-webkit-overflow-scrolling:touch;perspective:1400px;padding:0 .6rem max(1.2rem,env(safe-area-inset-bottom))}
.dly-paper{position:relative;max-width:1080px;margin:0 auto;background:var(--paper);color:var(--ink);border-radius:3px;outline:none;
  box-shadow:0 30px 60px -20px rgba(0,0,0,.6),0 2px 6px rgba(0,0,0,.25);transform-origin:50% 0;transform:rotateX(-88deg) scaleY(.6);opacity:0;
  transition:transform .85s cubic-bezier(.22,1,.36,1),opacity .35s}
.dly-paper::before{content:"";position:absolute;inset:0;pointer-events:none;opacity:.55;mix-blend-mode:multiply;border-radius:inherit;
  background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='160'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.9' numOctaves='2' stitchTiles='stitch'/%3E%3CfeColorMatrix values='0 0 0 0 .45 0 0 0 0 .4 0 0 0 0 .3 0 0 0 .09 0'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E")}
:root:not([data-theme="light"]) .dly-paper::before{mix-blend-mode:screen;opacity:.25}
.dly-ov.in .dly-paper{transform:none;opacity:1}
.dly-ov.out .dly-paper{transform:translateY(24px) scale(.97);opacity:0;transition-duration:.3s}
.dly-ov.from-icon .dly-paper{transform:scale(.05) rotateX(-70deg);transition:transform .7s cubic-bezier(.22,1,.36,1),opacity .3s}
.dly-ov.from-icon.in .dly-paper{transform:none}
.dly-ov.from-icon.out .dly-paper{transform:scale(.05) rotateX(-70deg);opacity:0;transition:transform .42s cubic-bezier(.55,0,.75,.2),opacity .35s .07s}
.dly-crease{position:absolute;left:0;right:0;top:min(48vh,640px);height:36px;margin-top:-18px;pointer-events:none;
  background:linear-gradient(180deg,transparent,rgba(0,0,0,.16) 47%,rgba(255,255,255,.4) 53%,transparent);transition:opacity 1.4s .5s}
.dly-ov.in .dly-crease{opacity:.28}
:root:not([data-theme="light"]) .dly-crease{background:linear-gradient(180deg,transparent,rgba(0,0,0,.5) 47%,rgba(255,255,255,.05) 53%,transparent)}
.dly-body{position:relative;padding:clamp(1rem,3.5vw,2.4rem) clamp(1rem,4vw,2.8rem) 1.4rem;transition:opacity .2s}
.dly-body.dim{opacity:.35}
.dly-wait,.dly-none{font:italic 400 1rem/1.5 "Source Serif 4",Georgia,serif;opacity:.7;padding:2rem 0;text-align:center}
.dly-none{padding:.6rem 0;text-align:left}
.dly-mast{text-align:center}
.dly-mast h1{margin:0;font-family:"UnifrakturMaguntia","Old English Text MT",Georgia,serif;font-weight:400;font-size:clamp(2.3rem,8.4vw,5.6rem);line-height:1;letter-spacing:.005em}
.dly-meta{display:flex;justify-content:space-between;gap:.6rem;flex-wrap:wrap;margin-top:.7rem;padding:.42rem 0;border-top:3px double var(--ink);border-bottom:1px solid var(--ink);
  font:600 clamp(.58rem,1.6vw,.72rem)/1.2 -apple-system,system-ui,sans-serif;letter-spacing:.09em}
.dly-meta span:nth-child(2){flex:1;text-align:center}
.dly-grid{display:grid;grid-template-columns:minmax(0,2fr) minmax(0,1fr);gap:0;margin-top:1.2rem}
.dly-lead{padding-right:clamp(1rem,2.5vw,1.8rem);border-right:1px solid var(--rule)}
.dly-side{padding-left:clamp(1rem,2.5vw,1.8rem)}
.dly-kick{font:700 .66rem/1 -apple-system,system-ui,sans-serif;letter-spacing:.14em;text-transform:uppercase;opacity:.6;margin-bottom:.45rem}
.dly-lead h2{margin:0 0 .9rem;font:900 clamp(1.9rem,4.6vw,3.3rem)/1.04 "Playfair Display",Georgia,serif;letter-spacing:-.01em;text-wrap:balance}
.dly-fig{margin:0 0 .9rem}
.dly-fig img{display:block;width:100%;max-height:480px;object-fit:cover;border:1px solid var(--ink);background:rgba(127,127,127,.12)}
.dly-fig.portrait img{max-height:340px;object-fit:contain;object-position:50% 100%;background:linear-gradient(180deg,rgba(127,127,127,.08),rgba(127,127,127,.22))}
.dly-fig figcaption{margin-top:.4rem;font:italic 400 .82rem/1.35 "Source Serif 4",Georgia,serif;opacity:.75}
.dly-story{margin:0;font:400 1.06rem/1.58 "Source Serif 4",Georgia,serif}
.dly-story.cap::first-letter{float:left;font:800 3.1em/.82 "Playfair Display",Georgia,serif;padding:.06em .08em 0 0}
.dly-side h3,.dly-scores h3{margin:0 0 .7rem;padding-bottom:.4rem;border-bottom:2px solid var(--ink);font:800 .95rem/1 "Playfair Display",Georgia,serif;letter-spacing:.06em;text-transform:uppercase}
.dly-brief{padding:.75rem 0;border-bottom:1px solid var(--rule)}
.dly-brief:first-of-type{padding-top:.2rem}.dly-brief:last-child{border-bottom:0}
.dly-brief h4{margin:0 0 .3rem;font:700 1.08rem/1.2 "Playfair Display",Georgia,serif;text-wrap:balance}
.dly-brief p{margin:0;font:400 .9rem/1.48 "Source Serif 4",Georgia,serif}
.dly-scores{margin-top:1.5rem;padding-top:.9rem;border-top:3px double var(--ink)}
.dly-score-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(170px,1fr));gap:0;border-top:1px solid var(--rule);border-left:1px solid var(--rule)}
.dly-score{padding:.6rem .7rem;border-right:1px solid var(--rule);border-bottom:1px solid var(--rule)}
.dly-line{display:flex;align-items:baseline;gap:.35rem;white-space:nowrap;font:600 .95rem/1.2 ui-monospace,SFMono-Regular,Menlo,monospace;font-variant-numeric:tabular-nums;opacity:.75}
.dly-line .w{font-weight:800;opacity:1}.dly-line i{font-style:normal;opacity:.5}
.dly-line .w{color:var(--ink)}
.dly-ot{margin-left:auto;font:700 .62rem/1 -apple-system,system-ui,sans-serif;letter-spacing:.08em;opacity:.7}
.dly-top{margin-top:.3rem;font:italic 400 .8rem/1.3 "Source Serif 4",Georgia,serif;opacity:.85}
.dly-foot{margin-top:1.1rem;padding-top:.6rem;border-top:1px solid var(--rule);font:500 .66rem/1.4 -apple-system,system-ui,sans-serif;letter-spacing:.05em;opacity:.55;text-align:center}
@media (max-width:720px){
  .dly-grid{grid-template-columns:1fr}
  .dly-lead{padding-right:0;border-right:0;padding-bottom:1rem;border-bottom:1px solid var(--rule)}
  .dly-side{padding-left:0;padding-top:1rem}
  .dly-meta{justify-content:center}.dly-meta span:nth-child(2){flex-basis:100%;order:-1}
  .dly-score-grid{grid-template-columns:repeat(2,minmax(0,1fr))}
  .dly-score{padding:.55rem .5rem}.dly-line{font-size:.78rem;gap:.25rem}.dly-top{font-size:.74rem}
}
@media (prefers-reduced-motion:reduce){.dly-paper,.dly-ov,.dly-bar,.dly-crease{transition:none!important}.dly-paper{transform:none}}
`;
