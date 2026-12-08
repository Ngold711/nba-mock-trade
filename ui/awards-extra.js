// "All-Star Ballots & NBA Award Predictions" extras, rendered by awards.html: the All-Star voting-returns / snub
// tracker and the Award Predictions honors + prediction polls. No NBA 2K content lives here (2K27 ratings are in
// NBA Wikipedia, ui/ratings-table.js).
import { avatar, teamLogo, esc } from "./avatar.js";

const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};
const nameKey = (n) => String(n || "").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/ş/gi, "s").toLowerCase().replace(/,?\s+(jr|sr|ii|iii|iv)\.?$/i, "").replace(/[^a-z0-9]+/g, " ").trim();
const ESPN_FROM_CODE = { NYK: "NY", SAS: "SA", GSW: "GS", NOP: "NO", UTA: "UTAH", WAS: "WSH" };
const logoOf = (abbr) => ({ abbr, logo: `https://a.espncdn.com/i/teamlogos/nba/500/${String(abbr).toLowerCase()}.png`, color: "#64748B" });
const f1 = (x) => (x == null || !Number.isFinite(+x) ? "—" : Number(x).toFixed(1));

/* ===================================================================== Weekly & Polls */
// Official 2026–27 Players of the Week, as supplied to Hooptrax. New winners are picked up from ESPN's news feed.
export const POW = [
  { week: 3, date: "2026-11-09", east: ["Jalen Brunson", "NYK"], west: ["Luka Dončić", "LAL"] },
  { week: 2, date: "2026-11-02", east: ["Jayson Tatum", "BOS"], west: ["Victor Wembanyama", "SAS"] },
  { week: 1, date: "2026-10-26", east: ["Tyrese Maxey", "PHI"], west: ["Ty Jerome", "MEM"] },
];
export const SCHEDULE = [
  ["Every Monday", "Players of the Week (East & West)", "Announced each Monday for the previous week."],
  ["Fridays", "NBA.com MVP Ladder", "Weekly ranking, updated most Fridays."],
  ["First week of Dec 2026", "Oct/Nov Players & Rookies of the Month", "East and West, plus Coaches of the Month."],
  ["Mid-Dec 2026", "1st Media MVP Straw Poll", "ESPN's first panel straw poll of the season."],
  ["Early Jan 2027", "December Players & Rookies of the Month", ""],
  ["Late Jan 2027", "All-Star starters announced", "Fan, player and media vote."],
  ["Early Feb 2027", "All-Star reserves announced", "Coaches' vote."],
  ["Mid-Feb 2027", "NBA All-Star Weekend", ""],
];
const HONOR_RE = /(players? of the (week|month)|rookies? of the month|mvp ladder|rookie ladder|straw poll|coach(es)? of the month)/i;

/** Pull honors from ESPN headlines; returns { items, pow } where pow is a parsed weekly winner pair (if any). */
export function scanHonors(news, players) {
  const items = (news || []).filter((n) => HONOR_RE.test(`${n.headline || ""} ${n.description || ""}`));
  const byName = new Map((players || []).map((p) => [nameKey(p.name), p]));
  const parsed = [];
  for (const n of items) {
    if (!/players? of the week/i.test(n.headline || "")) continue;
    const text = nameKey(`${n.headline} ${n.description || ""}`);
    const hits = [...byName.entries()].filter(([k]) => k.split(" ").length > 1 && text.includes(k)).map(([, p]) => p);
    const east = hits.find((p) => p.conference === "East"), west = hits.find((p) => p.conference === "West");
    if (east || west) parsed.push({ date: (n.published || "").slice(0, 10), east: east ? [east.name, east.teamAbbr] : null, west: west ? [west.name, west.teamAbbr] : null, source: n.url || null });
  }
  return { items, parsed };
}

let pollState = { results: {}, loading: false };
const voterId = () => { let v = store.get("polls:voter", null); if (!v) { v = Math.random().toString(36).slice(2, 12) + Date.now().toString(36); store.set("polls:voter", v); } return v; };

function personRow(name, abbr, players, extra = "") {
  const espnAbbr = ESPN_FROM_CODE[abbr] || abbr;
  const p = (players || []).find((x) => nameKey(x.name) === nameKey(name));
  const who = p || { name, initials: name.split(" ").map((w) => w[0]).join("").slice(0, 2) };
  return `<div class="pow-p"${p?.id ? ` data-player="${esc(p.id)}" role="button" tabindex="0"` : ""}>${avatar(who, { size: "3rem", color: "#64748B" })}
    <div class="pow-t"><b>${esc(name)}</b><span>${teamLogo(logoOf(espnAbbr), { size: "1rem" })}${esc(espnAbbr)}${extra}</span></div></div>`;
}

/* ===================================================================== All-Star Ballots extras */
// Official fan-vote returns are published by the NBA (no public feed Hooptrax can read), so this card only shows
// returns that the news-intel pipeline has actually seen reported, and says plainly when none are out yet.
const RETURNS_URL = "https://www.nba.com/allstar/vote";
export function renderAllStarExtra(el, { conf, ballot, model, byId, narrative, mentions }) {
  if (!el) return;
  const P = (id) => byId?.[id] || null;
  const mine = new Set([...(ballot?.starters || []), ...(ballot?.reserves || [])].filter(Boolean));
  const modelTwelve = [...(model?.starters || []), ...(model?.reserves || [])].filter(Boolean);
  const snubs = mine.size ? modelTwelve.filter((id) => !mine.has(id)).map(P).filter(Boolean).slice(0, 6) : [];
  const bubble = (mentions || []).slice(0, 6);
  const reported = (narrative?.allstar?.[conf] || narrative?.allstar?.players || []).filter((x) => x?.name).slice(0, 6);
  const chip = (p, extra = "") => `<li><button class="as-chip press" type="button" data-player="${esc(p.id)}">${avatar(p, { size: "2rem", color: p.team?.color || "#64748B" })}<span><b>${esc(p.name)}</b><small>${esc(p.team?.abbr || p.teamAbbr || "")}${extra}</small></span></button></li>`;
  el.innerHTML = `
    <section class="card as-returns" aria-label="Voting returns">
      <div class="grp"><span>Fan Voting Returns · ${esc(conf)}</span></div>
      ${reported.length
        ? `<ol class="as-ret">${reported.map((r, i) => `<li><span class="rk">${i + 1}</span><b>${esc(r.name)}</b>${r.votes ? `<span class="num">${Number(r.votes).toLocaleString()}</span>` : ""}</li>`).join("")}</ol>
           <p class="poll-foot">As reported in the news${narrative?.lastSynced ? ` · synced ${esc(new Date(narrative.lastSynced).toLocaleDateString([], { month: "short", day: "numeric" }))}` : ""}.</p>`
        : `<p class="as-empty">The NBA hasn’t released fan-vote returns yet. The first returns usually arrive in late December; they’ll appear here once they’re reported. <a href="${RETURNS_URL}" target="_blank" rel="noopener noreferrer">Vote on NBA.com ›</a></p>`}
    </section>
    <section class="card as-snubs" aria-label="Honorable mentions and snubs">
      <div class="grp"><span>Snub Watch</span><span class="muted small">${mine.size ? "Model All-Stars missing from your ballot" : "First cuts in the live model"}</span></div>
      ${mine.size
        ? (snubs.length ? `<ul class="as-chips">${snubs.map((p) => chip(p)).join("")}</ul>` : `<p class="as-empty">Your ${esc(conf)} 12 matches the model’s. No snubs.</p>`)
        : ""}
      ${bubble.length ? `${mine.size ? `<div class="grp"><span>Bubble · first cuts in the model</span></div>` : ""}<ul class="as-chips">${bubble.map((p) => chip(p)).join("")}</ul>` : (mine.size ? "" : `<p class="as-empty">The bubble fills in once ESPN season stats load.</p>`)}
    </section>`;
}

/* ===================================================================== NBA Award Predictions extras */
// Prediction polls: one per award, candidates from the live model's top five (COY uses the coaches).
const POLL_AWARDS = [["mvp", "MVP"], ["roy", "Rookie of the Year"], ["dpoy", "Defensive Player of the Year"], ["mip", "Most Improved Player"], ["smoy", "Sixth Man of the Year"], ["clutch", "Clutch Player of the Year"], ["coy", "Coach of the Year"]];
export function pollsFor(model) {
  if (!model?.awards) return [];
  return POLL_AWARDS.map(([k, title]) => {
    const lad = model.awards[k];
    const opts = (lad?.leaders || []).slice(0, 5).map((e) => (k === "coy"
      ? { id: String(e.team.id), name: e.coach || e.team.displayName, sub: e.team.abbr, logo: e.team }
      : { id: String(e.player.id), name: e.player.name, sub: e.player.teamAbbr, player: e.player }));
    return { id: `${k}-2026-27`, key: k, title, opts };
  }).filter((p) => p.opts.length >= 2);
}

export function renderPredictions(el, { model, league, news, client, toast }) {
  if (!el) return;
  const players = league?.players || [];
  const { items, parsed } = scanHonors(news, players);
  const weeks = POW.map((w) => ({ ...w, source: "official" }));
  for (const p of parsed) if (p.east && p.west && !weeks.some((w) => w.date >= p.date && nameKey(w.east[0]) === nameKey(p.east[0]))) weeks.unshift({ week: weeks[0].week + 1, date: p.date, east: p.east, west: p.west, source: "espn" });
  const wk = Math.min(store.get("weekly:wk", 0), weeks.length - 1);
  const POLLS = pollsFor(model);
  const voted = store.get("polls:voted", {});
  const rerender = () => renderPredictions(el, { model, league, news, client, toast });

  const pollCard = (poll) => {
    const r = pollState.results[poll.id] || { counts: {}, total: 0 };
    const mine = voted[poll.id], show = !!mine;
    const lead = show && r.total ? poll.opts.slice().sort((a, b) => (r.counts[b.id] || 0) - (r.counts[a.id] || 0))[0] : null;
    return `<section class="card poll" data-poll="${poll.id}"><h4>${esc(poll.title)}</h4>
      <p class="poll-sub">Model pick: <b>${esc(poll.opts[0].name)}</b>${lead ? ` · Community pick: <b>${esc(lead.name)}</b>` : ""}</p>
      <ul class="poll-opts">${poll.opts.map((o) => { const n = r.counts[o.id] || 0; const pc = r.total ? Math.round((n / r.total) * 100) : 0;
        const face = o.player ? avatar(o.player, { size: "1.9rem", color: o.player.team?.color }) : teamLogo(o.logo, { size: "1.9rem" });
        return `<li><button class="poll-opt${mine === o.id ? " mine" : ""}" type="button" data-vote="${esc(o.id)}" ${show ? "disabled" : ""} aria-label="Predict ${esc(o.name)}">
          <span class="poll-bar" style="width:${show ? pc : 0}%"></span>${face}<span class="poll-n">${esc(o.name)}<small>${esc(o.sub || "")}</small></span>${show ? `<span class="poll-pc num">${pc}%</span>` : ""}</button></li>`; }).join("")}</ul>
      <p class="poll-foot">${show ? `${r.total} prediction${r.total === 1 ? "" : "s"} · thanks for voting` : "Tap your pick to see the community consensus"}</p></section>`;
  };

  const w = weeks[wk];
  el.innerHTML = `
    <h3 class="sub-h">Your Predictions · Community Consensus</h3>
    <div class="poll-grid">${POLLS.length ? POLLS.map(pollCard).join("") : `<div class="empty">Prediction polls open once ESPN season stats load.</div>`}</div>
    <h3 class="sub-h">Weekly Honors</h3>
    <div class="wk-grid">
      <section class="card pow">
        <div class="pow-head"><h4>Players of the Week</h4>
          <label class="sr-only" for="wkSel">Week</label>
          <select id="wkSel" class="wk-sel">${weeks.map((x, i) => `<option value="${i}" ${i === wk ? "selected" : ""}>Week ${x.week} · ${new Date(x.date + "T12:00").toLocaleDateString("en-US", { month: "short", day: "numeric" })}</option>`).join("")}</select></div>
        <div class="pow-pair"><div><div class="pow-c">East</div>${personRow(w.east[0], w.east[1], players)}</div><div><div class="pow-c">West</div>${personRow(w.west[0], w.west[1], players)}</div></div>
        ${w.source === "espn" ? `<p class="poll-foot">Detected from ESPN news.</p>` : ""}
      </section>
      <section class="card"><h4>Upcoming Honors & Straw Polls</h4>
        <ul class="sched">${SCHEDULE.map(([when, what, note]) => `<li><span class="when">${esc(when)}</span><span class="what">${esc(what)}${note ? `<small>${esc(note)}</small>` : ""}</span></li>`).join("")}</ul>
        <p class="poll-foot">Expected windows; the league sets exact dates.</p></section>
    </div>
    ${items.length ? `<section class="card"><h4>Latest honors news</h4><ul class="news">${items.slice(0, 6).map((n) => `<li>${n.url ? `<a href="${esc(n.url)}" target="_blank" rel="noopener">${esc(n.headline)}</a>` : esc(n.headline)}</li>`).join("")}</ul></section>` : ""}
    <p class="fine">Ladders are the Hooptrax awards model on live ESPN stats; they aren’t betting odds. Community consensus is the share of Hooptrax predictions (one per award per browser).</p>`;

  el.querySelector("#wkSel")?.addEventListener("change", (e) => { store.set("weekly:wk", +e.target.value); rerender(); });
  el.querySelectorAll("[data-vote]").forEach((b) => b.addEventListener("click", async () => {
    const id = b.closest("[data-poll]").dataset.poll, opt = b.dataset.vote;
    const v = store.get("polls:voted", {}); if (v[id]) return;
    try {
      const r = await fetch("/api/polls", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ poll: id, option: opt, voter: voterId() }) });
      const body = await r.json().catch(() => ({}));
      if (body.data) pollState.results[id] = body.data;
      if (!r.ok && r.status !== 409) throw new Error(body.error || r.status);
    } catch {
      const local = pollState.results[id] || { counts: {}, total: 0 };
      local.counts[opt] = (local.counts[opt] || 0) + 1; local.total++; pollState.results[id] = local;
      toast?.("Saved on this device (live poll server unavailable)");
    }
    v[id] = opt; store.set("polls:voted", v);
    rerender();
  }));
  if (POLLS.length && !pollState.loading) {
    pollState.loading = true;
    fetch(`/api/polls?ids=${POLLS.map((p) => p.id).join(",")}`).then((r) => r.json()).then((b) => {
      const changed = JSON.stringify(b.data) !== JSON.stringify(Object.fromEntries(POLLS.map((p) => [p.id, pollState.results[p.id]])));
      Object.assign(pollState.results, b.data || {});
      if (changed && el.isConnected) rerender();
    }).catch(() => {}).finally(() => { setTimeout(() => { pollState.loading = false; }, 15000); });
  }
}
