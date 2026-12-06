/* "Last synced" freshness pills + the "Recent Intel" drawer (headlines behind the latest board / ladder / tag changes).
   Data: /api/intel/recent (news_intel rows, newest first). */
import { esc } from "./avatar.js";
import { traxSvg, traxLoading } from "./mascot.js";

const KIND = { draft: "Draft", mvp: "MVP", rookie: "Rookie", allstar: "All-Star", power: "Power", trade: "Trade", injury: "Injury" };

export function ago(iso, now = Date.now()) {
  const t = Date.parse(iso); if (!t) return "not yet";
  const m = Math.max(0, Math.round((now - t) / 60e3));
  if (m < 1) return "just now"; if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60); if (h < 24) return `${h}h ago`;
  return `${Math.round(h / 24)}d ago`;
}

/** Labels of the feeds that answered on the last sync (e.g. "ESPN & NBA.com"). */
export function sourceLine(sources = {}) {
  const ok = [...new Set(Object.values(sources).filter((s) => s.ok).map((s) => s.label.replace(/ Draft$/, "")))];
  return ok.length ? ok.slice(0, 3).join(" & ") : "ESPN";
}

export function pillHtml({ lastSynced, sources, kinds }) {
  const stale = !lastSynced || Date.now() - Date.parse(lastSynced) > 5 * 3600e3;
  return `<button type="button" class="intel-pill press${stale ? " stale" : ""}" data-intel="${esc(kinds.join(","))}" aria-haspopup="dialog">
    <span class="intel-coach" aria-hidden="true">${traxSvg("coach", { size: "1.7rem" })}</span><span class="dot" aria-hidden="true"></span>Synced with ${esc(sourceLine(sources))} · Updated ${esc(ago(lastSynced))}<span class="chev" aria-hidden="true">›</span></button>`;
}

/** Fill `el` with a freshness pill for these intel kinds; tapping it opens the Recent Intel drawer in `sheet`. */
export async function mountIntelPill(el, { kinds, title = "Recent Intel", sheet, lastSynced = null }) {
  if (!el) return null;
  const r = await fetch(`/api/intel/recent?kind=${kinds.join(",")}&limit=25`).then((x) => x.json()).catch(() => null);
  const d = r?.data; if (!d) { el.innerHTML = ""; return null; }
  el.innerHTML = pillHtml({ lastSynced: lastSynced || d.lastSynced, sources: d.sources, kinds });
  el.querySelector(".intel-pill").addEventListener("click", () => openIntelDrawer(sheet, { title, items: d.items, lastSynced: d.lastSynced, sources: d.sources }));
  return d;
}

export function drawerHtml({ items, lastSynced, sources }) {
  const down = Object.values(sources || {}).filter((s) => !s.ok).map((s) => s.label);
  return `<p class="intel-sub">Headlines our engine read since the last updates. Ranks, blurbs and tags are pulled from these articles only, then blended with live stats.</p>
    ${items.length ? `<ul class="intel-list">${items.map((it) => `<li>
        <div class="intel-top"><span class="intel-kind k-${esc(it.kind)}">${esc(KIND[it.kind] || it.kind)}</span><span class="intel-when">${esc(it.source)} · ${esc(ago(it.publishedAt))}</span></div>
        ${it.url ? `<a class="intel-title" href="${esc(it.url)}" target="_blank" rel="noopener noreferrer">${esc(it.title)}</a>` : `<b class="intel-title">${esc(it.title)}</b>`}
        ${it.changes?.length ? `<div class="intel-chg">${it.changes.map((c) => `<span>${esc(c)}</span>`).join("")}</div>` : it.processed ? "" : `<div class="intel-chg"><span class="q">Queued for the next pass</span></div>`}
      </li>`).join("")}</ul>` : traxLoading("No matching headlines in the last 30 days yet.")}
    <p class="intel-foot">Last sync ${esc(ago(lastSynced))}${down.length ? ` · unreachable this pass: ${esc(down.join(", "))}` : ""} · refreshes every 2 hours</p>`;
}

export function openIntelDrawer(sheet, data) {
  sheet.open({ title: data.title || "Recent Intel", render(body) { body.innerHTML = drawerHtml(data); } });
}
