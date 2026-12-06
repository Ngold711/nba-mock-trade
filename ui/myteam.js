// "My Team" bento card (Hardwood Classic): team-themed card with logo, record and seed over a faint court texture,
// plus five quick-action tiles (Team Info, Roster, Trades, Cap, Schedule). Signed-in fans use their profile's
// favorite team; guests can pick one here (saved in this browser). Data: /api/my-team (warm caches only).
import { account } from "./account.js";
import { esc } from "./avatar.js";

export const TEAMS = { ATL: "Atlanta Hawks", BOS: "Boston Celtics", BKN: "Brooklyn Nets", CHA: "Charlotte Hornets", CHI: "Chicago Bulls", CLE: "Cleveland Cavaliers", DAL: "Dallas Mavericks", DEN: "Denver Nuggets",
  DET: "Detroit Pistons", GSW: "Golden State Warriors", HOU: "Houston Rockets", IND: "Indiana Pacers", LAC: "LA Clippers", LAL: "Los Angeles Lakers", MEM: "Memphis Grizzlies", MIA: "Miami Heat",
  MIL: "Milwaukee Bucks", MIN: "Minnesota Timberwolves", NOP: "New Orleans Pelicans", NYK: "New York Knicks", OKC: "Oklahoma City Thunder", ORL: "Orlando Magic", PHI: "Philadelphia 76ers",
  PHX: "Phoenix Suns", POR: "Portland Trail Blazers", SAC: "Sacramento Kings", SAS: "San Antonio Spurs", TOR: "Toronto Raptors", UTA: "Utah Jazz", WAS: "Washington Wizards" };
const LS_KEY = "htx:myteam";
const lsGet = () => { try { return localStorage.getItem(LS_KEY) || ""; } catch { return ""; } };
const lsSet = (v) => { try { v ? localStorage.setItem(LS_KEY, v) : localStorage.removeItem(LS_KEY); } catch {} dispatchEvent(new Event("htx:myteam")); };
const ord = (n) => `${n}${["th", "st", "nd", "rd"][(n % 100 > 10 && n % 100 < 14) || n % 10 > 3 ? 0 : n % 10]}`;

const TILE = {
  info: '<circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 11v6" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/><circle cx="12" cy="7.6" r="1.3" fill="currentColor"/>',
  roster: '<path d="M5 20V12M10 20V6M15 20v-9M20 20V9" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/>',
  trades: '<path d="M4 8h13l-3.5-3.5M20 16H7l3.5 3.5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>',
  cap: '<path d="M12 3 3 7.5l9 4.5 9-4.5z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="m3 12 9 4.5 9-4.5M3 16.5 12 21l9-4.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>',
  schedule: '<rect x="3.5" y="5" width="17" height="15" rx="2.5" fill="none" stroke="currentColor" stroke-width="2"/><path d="M3.5 10h17M8 3v4M16 3v4" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><path d="M8 14h2M13 14h2M8 17h2" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
};
const tile = (k, label, attrs) => `<a class="mt-tile press" ${attrs}><svg viewBox="0 0 24 24" aria-hidden="true">${TILE[k]}</svg><span>${label}</span></a>`;

export function mountMyTeam(el, { shell = null } = {}) {
  async function draw() {
    const code = account.user?.favoriteTeam || lsGet();
    if (!code) {
      el.innerHTML = `<section class="myteam mt-empty"><div><small class="mt-kicker">My Team</small><b>Pick your team</b><span>Record, seed, roster, cap and schedule one tap away.</span></div>
        <select aria-label="Choose your team" data-mt-pick><option value="">Choose…</option>${Object.entries(TEAMS).map(([c, n]) => `<option value="${c}">${esc(n)}</option>`).join("")}</select></section>`;
      el.hidden = false;
      el.querySelector("[data-mt-pick]").addEventListener("change", (e) => { lsSet(e.target.value); draw(); });
      return;
    }
    const d = (await fetch(`/api/my-team?team=${encodeURIComponent(code)}`).then((r) => r.json()).catch(() => null))?.data;
    if (!d) { el.hidden = true; return; }
    const parts = d.name.split(" "), nick = parts.length > 2 && /Trail|76ers/.test(d.name) ? parts.slice(-2).join(" ") : parts.slice(-1)[0], city = d.name.slice(0, d.name.length - nick.length).trim();
    const when = (g) => (g?.date ? new Date(g.date).toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" }) : "");
    el.innerHTML = `<section class="myteam mt-bento" style="--c:${esc(d.color || "#1B4332")}">
      <button class="mt-hero press" type="button" data-mt="history" aria-label="Open the ${esc(d.name)} team hub">
        <img class="mt-logo" src="${esc(d.logo)}" alt="" width="96" height="96" referrerpolicy="no-referrer">
        <span class="mt-txt"><small class="mt-kicker">My Team</small><b class="mt-name">${esc(city)}<br>${esc(nick)}</b>
          <span class="mt-rec num">${esc(d.record || "")}${d.seed ? ` <small>(${ord(d.seed)} in ${esc(d.conference || "")})</small>` : ""}</span></span>
        <span class="mt-go" aria-hidden="true">›</span>
        <span class="mt-next">${d.next ? `Next: <b>${esc(d.next.name)}</b> · ${esc(when(d.next))}` : ""}${d.injuries.length ? ` · ${d.injuries.length} out` : ""}</span>
      </button>
      <nav class="mt-tiles" aria-label="${esc(d.name)} quick actions">
        ${tile("info", "Team Info", `href="#" data-mt="history" role="button"`)}
        ${tile("roster", "Roster", `href="#" data-mt="roster" role="button"`)}
        ${tile("trades", "Trades", `href="index.html?team=${esc(code)}"`)}
        ${tile("cap", "Cap", `href="#" data-mt="roster" data-cap role="button" title="${esc(d.tier)} · $${d.payroll}M payroll"`)}
        ${tile("schedule", "Schedule", `href="#" data-mt="schedule" role="button"`)}
      </nav>
      ${account.user?.favoriteTeam ? "" : `<button class="mt-change" type="button" data-mt-reset>Change team</button>`}
    </section>`;
    el.hidden = false;
    el.querySelectorAll("[data-mt]").forEach((b) => b.addEventListener("click", (e) => { e.preventDefault(); shell?.openTeam?.(code, b.dataset.mt); }));
    el.querySelector("[data-mt-reset]")?.addEventListener("click", () => { lsSet(""); draw(); });
  }
  account.onChange(draw);
  account.ready().then(draw).catch(() => draw());
}
