// 2KRatings (https://www.2kratings.com/) as the default NBA 2K27 ratings source for service/ratings2k.js.
//
// Every sync (at start-up and hourly by default) fetches the 30 "<Team> NBA 2K27 Roster" pages, two at a time and
// paced, with an honest Hooptrax user agent. Each page's first table is the current roster; every row gives:
//   name     <a class="player-name" data-full="Jayson Tatum">
//   OVR      <div class="rating-updated"><span class="attribute-box …">94</span>
//   mover    <span class="diff-minus" title="-1"> / <span class="diff-plus" title="+2">  (the latest roster update's change)
//   badges   <div class="badge-icon"><span class="text-white">37</span>
//   position <a href="/lists/power-forward">PF</a> / <a href="/lists/small-forward">SF</a>
//   attrs    data-shot-3pt, data-layup, data-pass-vision, … on the <tr>
// The top-100 list isn't fetched: it's built by sorting every player. A team page that fails (an error, a 404 or a
// Cloudflare challenge) is never retried or worked around within a sync; that team keeps its rows from the last
// verified sync. The whole result must pass sanity gates before it can replace published data.

export const SOURCE = "2KRatings";
export const BASE = "https://www.2kratings.com";
export const UA = "Hooptrax/1.0 (NBA ratings sync; +https://nba-mock-trade.onrender.com)";
const SLUG = { LAC: "los-angeles-clippers" };          // ESPN says "LA Clippers"; 2KRatings spells the city out

export const nameKey = (n) => String(n || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()
  .replace(/[.'’]/g, "").replace(/\b(jr|sr|ii|iii|iv)\b/g, "").replace(/[^a-z0-9]+/g, "");
export const teamSlug = (displayName, abbr = "") => SLUG[abbr] || String(displayName || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\./g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const decode = (s) => String(s).replace(/&amp;/g, "&").replace(/&#0?39;|&apos;|&#8217;/g, "'").replace(/&quot;/g, '"').replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n)).trim();

export function isChallenge(status, html) {
  return status === 403 || status === 503 || /<title>\s*Just a moment|cf-chl|challenges\.cloudflare\.com/i.test(String(html || "").slice(0, 6000));
}

const POS = { "point-guard": "PG", "shooting-guard": "SG", "small-forward": "SF", "power-forward": "PF", center: "C" };
const avg = (...v) => { const n = v.filter(Number.isFinite); return n.length ? Math.round(n.reduce((a, b) => a + b, 0) / n.length) : null; };
/** Hooptrax's seven attribute groups, each the average of the real 2K27 attributes 2KRatings lists on the row. */
export function attrsFrom(tr) {
  const a = {};
  for (const m of tr.matchAll(/data-([a-z0-9-]+)="(\d{1,2})"/g)) a[m[1]] = +m[2];
  if (a["shot-3pt"] == null) return null;
  return {
    shooting: avg(a["mid-range-shot"], a["shot-3pt"], a["free-throw"]), threePt: a["shot-3pt"],
    playmaking: avg(a["ball-handle"], a["pass-accuracy"], a["pass-vision"], a["pass-iq"]),
    finishing: avg(a["layup"], a["driving-dunk"], a["close-shot"]),
    defense: avg(a["interior-defense"], a["perimeter-defense"], a["steal"], a["block"]),
    rebounding: avg(a["defensive-rebound"], a["offensive-rebound"]),
    athleticism: avg(a["speed"], a["agility"], a["vertical"], a["strength"]),
  };
}

/** Current-roster rows from one team page: [{ name, ovr, delta, badges, position, attributes }]. */
export function parseTeamPage(html) {
  const table = (String(html).match(/<table[\s\S]*?<\/table>/i) || [""])[0];
  const out = [];
  for (const tr of table.match(/<tr[\s\S]*?<\/tr>/gi) || []) {
    const name = tr.match(/class="player-name"[^>]*data-full="([^"]+)"/)?.[1];
    const ovr = +(tr.match(/class="rating-updated">\s*<span[^>]*>\s*(\d{2})\s*</)?.[1] || NaN);
    if (!name || !(ovr >= 40 && ovr <= 99)) continue;
    const d = tr.match(/class="diff-(plus|minus)"\s+title="([+-]?\d+)"/);
    const badges = tr.match(/class="badge-icon">\s*<span[^>]*>\s*(\d+)\s*</)?.[1];
    const pos = tr.match(/href="\/lists\/(point-guard|shooting-guard|small-forward|power-forward|center)"/)?.[1];
    out.push({ name: decode(name), ovr, delta: d ? Math.abs(+d[2]) * (d[1] === "minus" ? -1 : 1) : 0, badges: badges != null ? +badges : null, position: POS[pos] || null, attributes: attrsFrom(tr) });
  }
  return out;
}

/** Sanity gates for a whole sync. Returns an error string, or "" when the data is safe to publish. */
// teamsCovered counts teams with rows (fresh, or the last verified 2KRatings rows); at least one page must be fresh.
export function gate({ teamsParsed, teamsCovered = teamsParsed, all }) {
  if (teamsParsed < 1) return "no team page could be read";
  if (teamsCovered < 20) return `only ${teamsCovered} of 30 teams have 2KRatings rows (need 20+)`;
  if (all.length < 300) return `only ${all.length} players parsed (need 300+); the page layout may have changed`;
  const best = Math.max(...all.map((p) => p.ovr));
  if (best < 90 || best > 99) return `top rating parsed as ${best}; implausible for NBA 2K`;
  return "";
}

async function getPage(url, fetchImpl) {
  const r = await fetchImpl(url, { headers: { "user-agent": UA, accept: "text/html" }, redirect: "follow", signal: AbortSignal.timeout(3500) });
  const html = await r.text().catch(() => "");
  if (isChallenge(r.status, html)) throw new Error(`blocked (HTTP ${r.status}${/Just a moment/i.test(html) ? ", Cloudflare challenge" : ""})`);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return html;
}

/**
 * Fetch + parse + gate. `league` is ESPN's league payload (team display names → page slugs). `previous` is the last
 * verified feed, whose rows stand in for any team page that fails this time. Resolves to { feed, pages, failed }.
 */
export async function fetch2KRatings({ league, previous = null, fetchImpl = globalThis.fetch, now = Date.now(), pauseMs = 600 } = {}) {
  const teams = Object.entries(league?.teams || {}).filter(([, t]) => t.displayName).map(([abbr, t]) => ({ abbr, name: t.displayName }));
  if (teams.length < 20) throw new Error("ESPN team list unavailable; can't build 2KRatings team URLs");
  const results = new Array(teams.length).fill(null), failed = [];
  let i = 0, tried = 0, ok = 0;
  const worker = async () => {
    while (i < teams.length) {
      const k = i++, t = teams[k];
      // circuit breaker: if the first 4 pages all failed (blocked, 429, timed out), the host is not answering us;
      // skip the rest instead of spending 30 × 3.5 s on it. Those teams keep their last verified rows.
      if (tried >= 4 && !ok) { failed.push(`${t.abbr}: skipped (2KRatings unreachable)`); continue; }
      tried++;
      try { const rows = parseTeamPage(await getPage(`${BASE}/teams/${teamSlug(t.name, t.abbr)}`, fetchImpl)); if (rows.length >= 8) { results[k] = rows; ok++; } else failed.push(`${t.abbr}: ${rows.length} rows`); }
      catch (e) { failed.push(`${t.abbr}: ${e.message}`); }
      if (pauseMs) await new Promise((r) => setTimeout(r, pauseMs));
    }
  };
  await Promise.all([worker(), worker()]);
  const prevByTeam = new Map();
  for (const p of previous?.source === SOURCE ? previous.players || [] : []) { if (!prevByTeam.has(p.team)) prevByTeam.set(p.team, []); prevByTeam.get(p.team).push(p); }
  const seen = new Set(), all = [];
  teams.forEach((t, k) => {
    const rows = results[k] ? results[k].map((r) => ({ ...r, team: t.abbr })) : prevByTeam.get(t.abbr) || [];
    for (const r of rows) { const key = nameKey(r.name); if (!seen.has(key)) { seen.add(key); all.push(r); } }
  });
  const teamsParsed = results.filter(Boolean).length;
  const teamsCovered = teams.filter((t, k) => results[k] || prevByTeam.get(t.abbr)?.length).length;
  const bad = gate({ teamsParsed, teamsCovered, all });
  if (bad) throw new Error(`2KRatings data rejected: ${bad}${failed.length ? ` (first failure: ${failed[0]})` : ""}`);
  all.sort((a, b) => b.ovr - a.ovr || a.name.localeCompare(b.name));
  return { feed: { source: SOURCE, asOf: new Date(now).toISOString().slice(0, 10), official: true, players: all }, pages: teamsParsed, failed };
}
