// Stock-exchange ticker wall: the full-viewport background on every page. Pure: the server passes in live data.
//
//   pools = { scores, movers, leaders, ratings, injuries, news, cap }   each [{ t, k, a }]
//     t: the quote text ("MIL 118 • NYK 114 F", "ELLERS 13P ▲ +7.0", "INJ: R. BARRETT TOR (OUT) ▼")
//     k: tone: "up" (muted green) | "down" (muted red) | "flat"
//     a: tap action: { g: gameId } → Game Center, { p: playerId } → Almanac profile, { v: "injuries" | "moves" } → Live view
//
// Every quote is real: ESPN scoreboards (today + yesterday), box-score leaders vs. each player's season average,
// season per-game leaders, official 2K27 ratings, the ESPN injury report and news wire, and the 2026–27 cap lines from
// salaries_2026_27.json (projections, labeled PROJ.). An empty source is simply left out; nothing is invented.
const up = (s) => String(s || "").toUpperCase();
const SUFFIX = /\s+(Jr\.?|Sr\.?|II|III|IV)$/i;
const last = (n) => up(String(n || "").replace(SUFFIX, "").split(/\s+/).slice(-1)[0]);
const initialLast = (n) => { const p = String(n || "").replace(SUFFIX, "").split(/\s+/); return up(p.length > 1 ? `${p[0][0]}. ${p.slice(1).join(" ")}` : p[0] || ""); };
const money = (m) => `$${Number(m).toFixed(1)}M`;
const clip = (s, n = 64) => { const t = String(s || "").replace(/\s+/g, " ").trim(); return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t; };
const signed = (x) => `${x >= 0 ? "+" : "−"}${Math.abs(x).toFixed(1)}`;
const etTime = (iso) => { try { return new Date(iso).toLocaleTimeString("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "2-digit" }).replace(/\s?([AP])M$/, "$1"); } catch { return ""; } };

export function scoreQuotes(sb) {
  const out = [];
  for (const g of sb?.games || []) {
    const a = g.away, h = g.home; if (!a || !h) continue;
    const st = g.status?.state, act = g.id ? { g: String(g.id) } : null;
    if (st === "pre") out.push({ t: `${up(a.abbr)} @ ${up(h.abbr)} ${etTime(g.date)}`.trim(), k: "flat", a: act });
    else out.push({ t: `${up(a.abbr)} ${a.score ?? 0} • ${up(h.abbr)} ${h.score ?? 0} ${st === "post" ? "F" : up(g.status?.shortDetail || "LIVE")}`, k: "flat", a: act });
  }
  return out;
}

const SEASON_KEY = { PTS: ["pts", "P"], REB: ["reb", "R"], AST: ["ast", "A"] };
/** Nightly movers: each played game's points/rebounds/assists leaders against that player's season average. */
export function moverQuotes(sb, seasonById = new Map()) {
  const out = [];
  for (const g of sb?.games || []) {
    if (g.status?.state === "pre") continue;
    for (const side of [g.away, g.home]) for (const l of side?.leaders || []) {
      const key = SEASON_KEY[up(l.category)]; const id = l.athlete?.id; if (!key || !id || !l.athlete?.name) continue;
      const v = Number(l.value); if (!Number.isFinite(v)) continue;
      const avg = seasonById.get(String(id))?.stats?.[key[0]];
      const d = Number.isFinite(avg) ? v - avg : null;
      out.push({ t: `${last(l.athlete.name)} ${v}${key[1]}${d == null ? "" : ` ${d >= 0 ? "▲" : "▼"} ${signed(d)}`}`, k: d == null ? "flat" : d >= 0 ? "up" : "down", a: { p: String(id) }, mag: Math.abs(d ?? 0) });
    }
  }
  return out.sort((x, y) => y.mag - x.mag).map(({ mag, ...q }) => q);
}

const CATS = [["pts", "PPG"], ["reb", "RPG"], ["ast", "APG"], ["stl", "SPG"], ["blk", "BPG"], ["tpm", "3PM"]];
/** Season per-game leaders (qualified by games played): top 3 per category, #1 flagged. */
export function leaderQuotes(players, cats = CATS) {
  const list = (players || []).filter((p) => p?.stats);
  const maxGp = Math.max(0, ...list.map((p) => p.stats.gp || 0));
  const q = list.filter((p) => (p.stats.gp || 0) >= Math.min(10, Math.ceil(maxGp * 0.7)));
  return cats.flatMap(([k, lab]) => [...q].sort((a, b) => (b.stats[k] ?? 0) - (a.stats[k] ?? 0)).slice(0, 3)
    .map((p, i) => ({ t: `${last(p.name)} ${Number(p.stats[k]).toFixed(1)} ${lab}${i === 0 ? " ▲ #1" : ` #${i + 1}`}`, k: i === 0 ? "up" : "flat", a: { p: String(p.id) } })));
}
/** Official 2K27 ratings (never estimated), biggest movers first. */
export function ratingQuotes(ratings) {
  return (ratings?.players || []).filter((p) => p.official !== false && Number.isFinite(p.ovr))
    .sort((a, b) => Math.abs(b.delta || 0) - Math.abs(a.delta || 0) || b.ovr - a.ovr).slice(0, 24)
    .map((p) => ({ t: `${initialLast(p.name)} 2K ${p.ovr}${p.delta ? ` ${p.delta > 0 ? "▲" : "▼"} ${p.delta > 0 ? "+" : "−"}${Math.abs(p.delta)}` : ""}`, k: p.delta > 0 ? "up" : p.delta < 0 ? "down" : "flat", a: { p: String(p.id) } }));
}
export function injuryQuotes(list) {
  const rank = (s) => (/^out/i.test(s) ? 0 : /day/i.test(s) ? 1 : 2);
  return (Array.isArray(list) ? list : []).filter((i) => i?.athlete?.name && i.status)
    .sort((a, b) => rank(a.status) - rank(b.status)).slice(0, 40)
    .map((i) => ({ t: `INJ: ${initialLast(i.athlete.name)} ${up(i.team?.abbr)} (${up(i.status)})${/^out/i.test(i.status) ? " ▼" : ""}`, k: /^out/i.test(i.status) ? "down" : "flat", a: { v: "injuries" } }));
}
export function newsQuotes(moves, n = 20) {
  return (Array.isArray(moves) ? moves : []).filter((m) => m?.description)
    .sort((a, b) => String(b.date || "").localeCompare(String(a.date || ""))).slice(0, n)
    .map((m) => ({ t: `${m.team?.abbr && m.team.abbr !== "NBA" ? `${up(m.team.abbr)}: ` : "NEWS: "}${up(clip(m.description))}`, k: "flat", a: { v: "moves" } }));
}
export function capQuotes(cba) {
  if (!cba) return [];
  const p = cba.projected ? " (PROJ.)" : "";
  return [[`CAP ${money(cba.salaryCap)}${p}`], [`TAX ${money(cba.taxLine)}`], [`1ST APRON ${money(cba.firstApron)}`], [`2ND APRON ${money(cba.secondApron)}`]]
    .filter(([t]) => !/NaN/.test(t)).map(([t]) => ({ t, k: "flat", a: null }));
}

export function buildTickerWall({ today, yesterday, players, ratings, injuries, moves, cba } = {}) {
  const byId = new Map((players || []).map((p) => [String(p.id), p]));
  const scores = [...scoreQuotes(today), ...scoreQuotes(yesterday)];
  const movers = [...moverQuotes(today, byId), ...moverQuotes(yesterday, byId)].slice(0, 40);
  return {
    scores, movers, leaders: leaderQuotes(players), ratings: ratingQuotes(ratings),
    injuries: injuryQuotes(injuries), news: newsQuotes(moves), cap: capQuotes(cba),
  };
}
