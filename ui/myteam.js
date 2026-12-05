// "My Team" bento strip for signed-in fans: next game, record/seed, injuries and cap/apron status for their
// favorite team, from /api/my-team (served from the warm caches; no per-visitor ESPN calls).
import { account } from "./account.js";
import { esc } from "./avatar.js";

export function mountMyTeam(el) {
  async function draw() {
    const code = account.user?.favoriteTeam;
    if (!code) { el.hidden = true; el.innerHTML = ""; return; }
    const d = (await fetch(`/api/my-team?team=${encodeURIComponent(code)}`).then((r) => r.json()).catch(() => null))?.data;
    if (!d) { el.hidden = true; return; }
    const when = (g) => (g?.date ? new Date(g.date).toLocaleString([], { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "");
    el.innerHTML = `<section class="myteam" style="--c:${esc(d.color || "#475569")}">
      <div class="mt-id"><img src="${esc(d.logo)}" alt="" width="40" height="40" referrerpolicy="no-referrer"><div><b>${esc(d.name)}</b><small>${esc(d.record || "")}${d.seed ? ` · #${d.seed} ${esc(d.conference || "")}` : ""}${d.streak ? ` · ${esc(d.streak)}` : ""}${d.last10 ? ` · L10 ${esc(d.last10)}` : ""}</small></div></div>
      <div class="mt-cells">
        <div class="mt-cell"><small>Next game</small><b>${d.next ? esc(d.next.name) : "—"}</b><span>${esc(when(d.next))}</span></div>
        <div class="mt-cell"><small>Last game</small><b>${d.last ? esc(d.last.name) : "—"}</b><span>${d.last?.score ? esc(d.last.score) : ""}</span></div>
        <div class="mt-cell"><small>Injuries</small><b>${d.injuries.length || "None"}</b><span>${esc(d.injuries.slice(0, 2).map((i) => `${String(i.name || "").split(" ").slice(-1)[0]} (${i.status})`).join(", "))}</span></div>
        <div class="mt-cell"><small>Cap status</small><b>${esc(d.tier)}</b><span>$${d.payroll}M payroll</span></div>
      </div></section>`;
    el.hidden = false;
  }
  account.onChange(draw);
  account.ready().then(draw).catch(() => {});
}
