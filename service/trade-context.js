// Live trade context: rosters with resolved 2026–27 salaries, payroll tiers, tradable picks and trade restrictions
// (used by the trending trade block), plus the GM Lab cover deal checked by the CBA engine (service/trade.js).
import { resolveSalary, validateTrade, firstRoundHoldings, teamTier, encodeTrade } from "./trade.js";

export const ESPN = { GSW: "GS", NOP: "NO", NYK: "NY", SAS: "SA", UTA: "UTAH", WAS: "WSH" };
export const CODE = Object.fromEntries(Object.entries(ESPN).map(([a, b]) => [b, a]));
const PICK_YEARS = [2027, 2028, 2029, 2030, 2031, 2032, 2033];
const norm = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();

/**
 * Trade restrictions from the live official-moves feed (ESPN / NBA.com transactions):
 *  - signed as a free agent: offseason signings (July–Oct) can't be traded until Dec 15; in-season signings for 3 months
 *  - acquired in a trade within the last 60 days: can't be aggregated, so the generator leaves him out
 * → Map(normalized name → { reason, until })
 */
export function tradeLocks(moves, now = new Date()) {
  const locks = new Map();
  for (const m of moves || []) {
    if (m.category === "rumor") continue;
    const text = String(m.description || ""), when = new Date(m.date);
    if (!Number.isFinite(+when)) continue;
    const name = (/(?:[Ss]igned|[Rr]e-signed|[Ss]igns|[Aa]greed to terms with)\s+(?:[A-Z]{1,2}\s+)?([A-Z][\w.'’-]+(?:\s+[A-Z][\w.'’-]+){1,2})/.exec(text) || [])[1];
    const traded = (/(?:[Aa]cquired|[Tt]raded)\s+(?:[A-Z]{1,2}\s+)?([A-Z][\w.'’-]+(?:\s+[A-Z][\w.'’-]+){1,2})/.exec(text) || [])[1];
    if (name && /sign/i.test(text) && !/two-way|10-day|exhibit|waive/i.test(text)) {
      const mo = when.getUTCMonth() + 1;
      const until = mo >= 7 && mo <= 10 ? new Date(Date.UTC(when.getUTCFullYear(), 11, 15)) : new Date(+when + 90 * 864e5);
      if (until > now) locks.set(norm(name), { reason: `signed ${when.toISOString().slice(0, 10)}; tradable ${until.toISOString().slice(0, 10)}`, until: until.toISOString() });
    }
    if (traded && now - when < 60 * 864e5) locks.set(norm(traded), { reason: `acquired by trade ${when.toISOString().slice(0, 10)} (aggregation restricted for 60 days)`, until: new Date(+when + 60 * 864e5).toISOString() });
  }
  return locks;
}

/**
 * Live context for one team (NBA code): roster with resolved 2026–27 salaries, payroll + apron tier, picks it can trade.
 * league: /api/league data (ESPN abbrs); book: salaries_2026_27.json; pickCfg: draft_picks_2027_2029.json
 */
export function teamContext(code, { league, book, stats, pickCfg, locks = new Map() }) {
  const espn = ESPN[code] || code, cba = book.cba;
  const st = new Map((stats?.players || []).map((p) => [String(p.id), p.stats || {}]));
  const players = (league?.players || []).filter((p) => p.teamAbbr === espn).map((p) => {
    const s = st.get(String(p.id)) || {};
    const sal = resolveSalary(p, { book, stats: s, cba });
    const lock = locks.get(norm(p.name));
    return { id: String(p.id), name: p.name, pos: p.position, age: p.age ?? null, salary: sal.salary, salaryEstimate: sal.source === "estimate", ppg: s.gp ? Math.round(s.pts * 10) / 10 : null, locked: lock ? lock.reason : null };
  }).sort((a, b) => b.salary - a.salary);
  const payroll = players.reduce((s, p) => s + p.salary, 0) + (book.teams?.[espn]?.deadMoney || 0);
  const holdings = pickCfg ? firstRoundHoldings(code, pickCfg) : {};
  const picks = [];
  for (const y of PICK_YEARS) {
    const h = holdings[y];
    if (!h || h.own) picks.push({ year: y, round: 1, origin: code });
    for (const o of h?.acquired || []) picks.push({ year: y, round: 1, origin: o });
    picks.push({ year: y, round: 2, origin: code });
  }
  return { code, name: league?.teams?.[espn]?.displayName || code, payroll: Math.round(payroll * 100) / 100, tier: teamTier(payroll, cba), players, picks, holdings };
}

/** Turn a list of moves into trade-engine teams; unknown players / picks become errors (never silently fixed). */
export function toTrade(proposal, ctx) {
  const by = Object.fromEntries(ctx.map((c) => [c.code, c]));
  const errors = [], flows = Object.fromEntries(ctx.map((c) => [c.code, { sends: [], receives: [] }])), assets = [];
  for (const m of proposal?.moves || []) {
    const from = by[m.from], to = by[m.to];
    if (!from || !to || m.from === m.to) { errors.push(`Move has an unknown team (${m.from} → ${m.to}).`); continue; }
    if (m.type === "player") {
      const p = from.players.find((x) => x.id === String(m.id));
      if (!p) { errors.push(`Player id ${m.id} is not on ${m.from}'s current roster.`); continue; }
      if (p.locked) { errors.push(`${p.name} is trade-restricted (${p.locked}).`); continue; }
      const a = { kind: "player", name: p.name, salary: p.salary };
      flows[m.from].sends.push(a); flows[m.to].receives.push(a); assets.push({ id: `${m.from}:p${p.id}`, to: m.to });
    } else if (m.type === "pick") {
      const y = +m.year, r = +m.round, origin = m.origin || m.from;
      if (!from.picks.some((k) => k.year === y && k.round === r && k.origin === origin)) { errors.push(`${m.from} doesn't own the ${y} ${r === 1 ? "1st" : "2nd"}${origin !== m.from ? ` (${origin})` : ""}.`); continue; }
      const a = { kind: "pick", name: `${y} ${r === 1 ? "1st" : "2nd"}${origin !== m.from ? ` (${origin})` : ""}`, salary: 0, year: y, round: r, origin };
      flows[m.from].sends.push(a); flows[m.to].receives.push(a); assets.push({ id: `${m.from}:${y}-${r}${origin !== m.from ? `@${origin}` : ""}`, to: m.to });
    }
  }
  return { errors, assets, teams: ctx.map((c) => ({ abbr: c.code, payroll: c.payroll, rosterCount: c.players.length, holdings: c.holdings, ...flows[c.code] })) };
}


/**
 * GM Lab cover: the Anthony Davis deal from ESPN's NBA Trade Lab (December 2026), as published there. Hooptrax only
 * checks it: salaries come from today's rosters and salaries_2026_27.json and go through validateTrade (strict).
 * The 2031 Cavaliers 1st is listed as ESPN has it; Hooptrax's pick ledger only covers 2027–2029, so its ownership
 * is ESPN's, not ours (pickVerified: false).
 */
export const FEATURED_TRADE = {
  source: "Bleacher Report", short: "B/R", when: "Nov 30, 2026",
  url: "https://bleacherreport.com/articles/25538966-anthony-davis-trade-idea-actually-makes-sense",
  teams: ["WAS", "ATL"],
  players: [{ id: "6583", from: "WAS", to: "ATL" }, { id: "2490149", from: "ATL", to: "WAS" }, { id: "4397020", from: "ATL", to: "WAS" }, { id: "4431680", from: "ATL", to: "WAS" }],
  picks: [{ year: 2030, round: 1, origin: "ATL", from: "ATL", to: "WAS" }],
};
export function featuredTrade(ctxOf, cba, spec = FEATURED_TRADE) {
  const ctx = spec.teams.map(ctxOf), by = Object.fromEntries(ctx.map((c) => [c.code, c]));
  const flows = Object.fromEntries(spec.teams.map((c) => [c, { sends: [], receives: [], show: [] }])), assets = [], missing = [];
  for (const m of spec.players) {
    const p = by[m.from]?.players.find((x) => x.id === m.id);
    if (!p) { missing.push(m.id); continue; }
    const a = { kind: "player", name: p.name, salary: p.salary };
    flows[m.from].sends.push(a); flows[m.to].receives.push(a); assets.push({ id: `${m.from}:p${p.id}`, to: m.to });
    flows[m.to].show.push({ kind: "player", id: p.id, name: p.name, pos: p.pos, salary: p.salary, locked: p.locked });
  }
  for (const k of spec.picks) {
    const a = { kind: "pick", name: `${k.year} 1st (${k.origin})`, salary: 0, year: k.year, round: k.round, origin: k.origin };
    flows[k.from].sends.push(a); flows[k.to].receives.push(a);
    flows[k.to].show.push({ kind: "pick", label: `${k.year} 1st-Round Pick (via ${k.origin})`, origin: k.origin });
  }
  const v = validateTrade(ctx.map((c) => ({ abbr: c.code, payroll: c.payroll, rosterCount: c.players.length, holdings: c.holdings, sends: flows[c.code].sends, receives: flows[c.code].receives })), { cba, strict: true });
  return {
    kind: "featured", source: spec.source, short: spec.short || spec.source, when: spec.when, url: spec.url, missing, pickVerified: false,
    legal: !missing.length && v.legal, reasons: missing.length ? [`${missing.length} player(s) no longer on the roster the deal lists`] : v.reasons || [],
    teams: v.teams.map((r) => ({ abbr: r.abbr, net: Math.round((r.inc - r.out) * 100) / 100, out: r.out, inc: r.inc, receives: flows[r.abbr].show })),
    link: `index.html?trade=${encodeURIComponent(encodeTrade({ teams: spec.teams, assets }))}`,
  };
}
