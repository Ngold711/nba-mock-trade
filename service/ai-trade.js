// AI Trade Generator: Gemini proposes a trade from LIVE rosters, salaries, picks and real trade rumors; Hooptrax's
// 2026–27 CBA engine (service/trade.js) decides whether it's legal. A failing proposal is sent back to the model with
// the exact rule errors (up to 3 retries). Nothing reaches the user unless it passes the engine and every player is on
// the roster the deal says he's on. Pure apart from the injected `ask(prompt)` model call.
import { resolveSalary, validateTrade, firstRoundHoldings, teamTier, money, encodeTrade, STEPIEN_YEARS } from "./trade.js";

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

/**
 * Trade archetypes. `rule` goes into the prompt; `check(trade, validation)` returns the ways a CBA-legal draft still
 * misses the archetype (those go back to the model like CBA errors, inside the same 3-retry budget).
 *   trade = toTrade() output ({ teams: [{ abbr, sends[], receives[] }] }), v = validateTrade() output.
 */
const firsts = (t) => t.teams.flatMap((x) => x.sends).filter((a) => a.kind === "pick" && a.round === 1).length;
export const ARCHETYPES = {
  role: {
    label: "Contender Role-Player Upgrade",
    rule: "ARCHETYPE: contender role-player upgrade. A team chasing a title adds a rotation piece (wing, 3-and-D player, backup big or guard). Keep it modest: outgoing value is filler salary, young bench players, second-round picks; at most ONE first-round pick in the whole deal. No star changes teams.",
    check: (t) => (firsts(t) > 1 ? [`This is a role-player upgrade: use at most one first-round pick (the draft moves ${firsts(t)}).`] : []),
  },
  blockbuster: {
    label: "Star Blockbuster",
    rule: "ARCHETYPE: star blockbuster. A franchise centerpiece moves; the acquiring team pays with real value: quality players plus AT LEAST TWO first-round picks.",
    check: (t) => (firsts(t) < 2 ? [`A blockbuster needs at least two first-round picks moving (this draft has ${firsts(t)}).`] : []),
  },
  dump: {
    label: "Salary Dump / Cap & Apron Relief",
    rule: "ARCHETYPE: salary dump. One team sheds salary (an expiring or unwanted contract) to get under the tax or an apron; the team with cap room absorbs it and is paid in picks. The dumping team must take back at least $5M less than it sends.",
    check: (t, v) => { const r = v?.teams?.[0]; return r && r.out - r.inc >= 5 ? [] : [`This is a salary dump for ${r?.abbr || "the first team"}: it must send out at least $5M more salary than it takes back.`]; },
  },
  multi: {
    label: "Multi-Team Deal",
    rule: "ARCHETYPE: multi-team deal. EVERY listed team must both send and receive at least one asset; route players so each team gets a reason to do it.",
    check: (t) => { const idle = t.teams.filter((x) => !x.sends.length || !x.receives.length).map((x) => x.abbr); return idle.length ? [`In a multi-team deal every team must send and receive something (${idle.join(", ")} doesn't).`] : []; },
  },
};

/** The model prompt: live rosters + rumors, strict JSON out. */
export function buildPrompt({ teams, focus, rumors = [], cba, feedback = null, archetype = null }) {
  const t = teams.map((c) => `${c.code} (${c.name}) payroll ${money(c.payroll)} [${c.tier}]\n  players: ${c.players.filter((p) => !p.locked).map((p) => `${p.id}|${p.name}|${p.pos}|${money(p.salary)}${p.ppg != null ? `|${p.ppg}ppg` : ""}`).join("; ")}\n  trade-restricted (do not use): ${c.players.filter((p) => p.locked).map((p) => p.name).join(", ") || "none"}\n  picks: ${c.picks.map((k) => `${k.year}-${k.round}${k.origin !== c.code ? `@${k.origin}` : ""}`).join(", ")}`).join("\n");
  return `You are an NBA front-office assistant building ONE realistic trade for the 2026-27 season.
CBA (2026-27, $M): cap ${cba.salaryCap}, tax ${cba.taxLine}, first apron ${cba.firstApron}, second apron ${cba.secondApron}. Over-cap teams must match salaries; apron teams can't take back more than they send; second-apron teams can't aggregate salaries; the Stepien Rule forbids leaving a team without a first-round pick in consecutive future drafts.
TEAMS (only these players and picks exist; use the exact ids):
${t}
${focus ? `The deal MUST send ${focus.name} (id ${focus.id}) from ${focus.team}.` : ""}
${ARCHETYPES[archetype] ? ARCHETYPES[archetype].rule : ""}${archetype === "dump" ? ` ${teams[0].code} is the team shedding salary.` : archetype === "role" && !focus ? ` ${teams[0].code} is the contender adding the role player.` : ""}
${teams.length > 2 ? `This is a ${teams.length}-team trade: use all ${teams.length} teams.` : ""}
${rumors.length ? `Live trade rumors (prefer these players and interested teams):\n${rumors.slice(0, 12).map((r) => `- ${r.headline}`).join("\n")}` : ""}
${feedback ? `Your previous proposal FAILED the CBA check:\n${feedback}\nFix it (adjust filler salary, picks or players) and return a corrected trade.` : ""}
Return ONLY JSON: {"moves":[{"type":"player","id":"<player id>","from":"<CODE>","to":"<CODE>"} or {"type":"pick","year":2028,"round":1,"origin":"<CODE>","from":"<CODE>","to":"<CODE>"}],"summary":"<one sentence why both sides do it>"}`;
}

/** Turn the model's JSON into trade-engine teams; unknown players / picks become errors (never silently fixed). */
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
 * Generate → validate → retry. ask(prompt) → model text. Returns { ok, trade, link, summary, attempts[] } where every
 * returned trade passed validateTrade (strict) and toTrade's roster/pick checks.
 */
export async function generateTrade({ ctx, focus = null, rumors = [], cba, ask, maxRetries = 3, archetype = null }) {
  const attempts = [];
  let feedback = null;
  for (let i = 0; i <= maxRetries; i++) {
    const text = await ask(buildPrompt({ teams: ctx, focus, rumors, cba, feedback, archetype }));
    let proposal = null;
    try { proposal = JSON.parse(String(text).replace(/^```(?:json)?\s*|\s*```$/g, "").trim()); } catch { feedback = "Your answer was not valid JSON."; attempts.push({ ok: false, reasons: [feedback] }); continue; }
    const t = toTrade(proposal, ctx);
    const focusOk = !focus || t.assets.some((a) => a.id === `${focus.team}:p${focus.id}`);
    const v = t.errors.length ? null : validateTrade(t.teams, { cba, strict: true });
    const reasons = [...t.errors, ...(focusOk ? [] : [`The deal must include ${focus.name}.`]), ...(v && !v.legal ? v.reasons : [])];
    if (!reasons.length && ARCHETYPES[archetype]) reasons.push(...ARCHETYPES[archetype].check(t, v));
    if (!t.assets.length) reasons.push("The trade is empty.");
    attempts.push({ ok: !reasons.length, reasons });
    if (!reasons.length) {
      return { ok: true, archetype: archetype && ARCHETYPES[archetype] ? { key: archetype, label: ARCHETYPES[archetype].label } : null, summary: checkedSummary(proposal.summary, ctx, v), link: `index.html?trade=${encodeURIComponent(encodeTrade({ teams: ctx.map((c) => c.code), assets: t.assets }))}`,
        teams: v.teams.map((r) => ({ abbr: r.abbr, sends: r.sends.map((a) => a.name), receives: r.receives.map((a) => a.name), out: r.out, inc: r.inc, rule: r.rule, tierPost: r.tierPost })), attempts };
    }
    feedback = reasons.map((r) => `- ${r}`).join("\n");
  }
  return { ok: false, attempts };
}
export { STEPIEN_YEARS };

/**
 * The model's one-line summary, unless it names a rostered player who isn't in the validated deal (a hallucination);
 * then a plain summary built from the deal itself.
 */
export function checkedSummary(text, ctx, v) {
  const inDeal = new Set(v.teams.flatMap((r) => [...r.sends, ...r.receives]).filter((a) => a.kind === "player").map((a) => norm(a.name)));
  const blob = ` ${norm(text)} `;
  const stray = ctx.flatMap((c) => c.players).some((p) => !inDeal.has(norm(p.name)) && blob.includes(` ${norm(p.name)} `));
  if (text && !stray) return String(text).slice(0, 300);
  return v.teams.filter((r) => r.receives.length).map((r) => `${r.abbr} gets ${r.receives.map((a) => a.name).join(", ")}`).join("; ") + ".";
}

/**
 * GM Lab "Trade Rumor Preview": a deterministic, CBA-legal deal around one rumored player (no model call).
 * The rumored team (A) sends `focusId`; the interested team (B) sends the 1–2 unrestricted players whose combined
 * salary best matches, plus its latest tradable 1st when that still passes. Every candidate goes through toTrade +
 * validateTrade (strict); the first legal one wins. Returns null when nothing legal is found.
 */
export function rumorPreview({ a, b, focusId, cba, maxCombos = 400 }) {
  const focus = a.players.find((p) => p.id === String(focusId) && !p.locked);
  if (!focus) return null;
  const pool = b.players.filter((p) => !p.locked && p.salary > 0).slice(0, 15);
  const combos = [];
  for (let i = 0; i < pool.length; i++) { combos.push([pool[i]]); for (let j = i + 1; j < pool.length; j++) combos.push([pool[i], pool[j]]); }
  combos.sort((x, y) => Math.abs(x.reduce((s, p) => s + p.salary, 0) - focus.salary) - Math.abs(y.reduce((s, p) => s + p.salary, 0) - focus.salary) || x.length - y.length);
  const firsts = b.picks.filter((k) => k.round === 1).sort((x, y) => y.year - x.year);
  for (const combo of combos.slice(0, maxCombos)) {
    for (const pick of [firsts[0], null]) {
      const moves = [{ type: "player", id: focus.id, from: a.code, to: b.code }, ...combo.map((p) => ({ type: "player", id: p.id, from: b.code, to: a.code })),
        ...(pick ? [{ type: "pick", year: pick.year, round: 1, origin: pick.origin, from: b.code, to: a.code }] : [])];
      const t = toTrade({ moves }, [a, b]);
      if (t.errors.length) continue;
      const v = validateTrade(t.teams, { cba, strict: true });
      if (!v.legal) continue;
      const byTeam = { [a.code]: [], [b.code]: [] };
      for (const m of moves) byTeam[m.to].push(m.type === "player" ? { kind: "player", ...(m.from === a.code ? focus : combo.find((p) => p.id === m.id)) } : { kind: "pick", label: `${m.year} 1st-Round Pick (${m.origin})` });
      return {
        teams: v.teams.map((r) => ({ abbr: r.abbr, net: Math.round((r.inc - r.out) * 100) / 100, receives: byTeam[r.abbr].map((x) => (x.kind === "player" ? { kind: "player", id: x.id, name: x.name, pos: x.pos, salary: x.salary } : x)) })),
        link: `index.html?trade=${encodeURIComponent(encodeTrade({ teams: [a.code, b.code], assets: t.assets }))}`,
      };
    }
  }
  return null;
}

/**
 * Choose partner teams for an AI trade. Explicit picks win; then teams named in live rumors; then by archetype:
 * role → best records (contenders), dump → lowest payrolls (cap room), blockbuster/other → rumored suitors, then the
 * teams with the most tradable first-round picks. multi → 2 or 3 partners (3- or 4-team deal), otherwise 1.
 * ctxOf(code) → teamContext; wins: Map(code → win %).
 */
export function pickPartners({ teamA, archetype, explicit = [], rumored = [], codes, ctxOf, wins = new Map(), size = 3, rand = Math.random }) {
  const want = archetype === "multi" ? Math.min(3, Math.max(2, size - 1)) : 1;
  const out = [];
  const add = (c) => { if (c && c !== teamA && codes.has(c) && !out.includes(c) && out.length < want) out.push(c); };
  // auto-picked partners skip second-apron teams (they can't aggregate or take back salary); explicit picks are honored
  const flexible = (c) => ctxOf(c)?.tier !== "apron2";
  explicit.forEach(add); rumored.filter(flexible).forEach(add);
  if (out.length < want) {
    const others = [...codes].filter((c) => c !== teamA && !out.includes(c) && flexible(c));
    const byWins = [...others].sort((a, b) => (wins.get(b) ?? 0.5) - (wins.get(a) ?? 0.5));
    const byRoom = [...others].sort((a, b) => ctxOf(a).payroll - ctxOf(b).payroll);
    const byFirsts = [...others].sort((a, b) => ctxOf(b).picks.filter((k) => k.round === 1).length - ctxOf(a).picks.filter((k) => k.round === 1).length);
    const pool = archetype === "role" ? byWins.slice(0, 6) : archetype === "dump" ? byRoom.slice(0, 4) : archetype === "blockbuster" ? byFirsts.slice(0, 6) : [...byRoom.slice(0, 3), ...byWins.slice(0, 3)];
    while (out.length < want && pool.length) add(pool.splice(Math.floor(rand() * pool.length), 1)[0]);
  }
  return out;
}
