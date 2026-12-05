// Ask Hooptrax tool calling: the four server-side lookups Gemini must use for any stat, score, roster, schedule,
// injury or cap question. Every tool reads Hooptrax's live caches (ESPN feeds, refreshed continuously) and the
// historical archive; nothing comes from model memory. Empty results come back as { available: false } so the model
// says "That stat or game data isn't available yet" instead of guessing.
export const TOOL_DECLS = [
  { name: "get_live_or_recent_games", description: "Live scores, final box-score lines and upcoming schedule for a date (US Eastern), optionally one team. Use for any score, result, schedule, 'tonight', 'last night' or 'next game' question.",
    parameters: { type: "OBJECT", properties: { date: { type: "STRING", description: "YYYY-MM-DD (US Eastern). Omit for today." }, team: { type: "STRING", description: "Team name, city or abbreviation (optional)." } } } },
  { name: "get_player_profile_and_stats", description: "A player's current team, position, 2026-27 season averages, recent game log, career totals, season-by-season stats, awards, contract (2026-27 salary), injury status and official 2K27 rating. Works for active players and legends back to 1946.",
    parameters: { type: "OBJECT", properties: { player_name: { type: "STRING" }, season: { type: "STRING", description: "e.g. 2026-27 or 1997-98 (optional)" } }, required: ["player_name"] } },
  { name: "get_team_roster_and_standings", description: "A team's 2026-27 standing (W-L, seed, GB, streak, L10), roster with positions and salaries, starting five, payroll and apron status, injuries and coach.",
    parameters: { type: "OBJECT", properties: { team: { type: "STRING" }, season: { type: "STRING", description: "Only 2026-27 is live (optional)." } }, required: ["team"] } },
  { name: "search_historical_records", description: "All-time leaderboards: career totals (live for active players) and single-season records, plus champions and award winners by year.",
    parameters: { type: "OBJECT", properties: { query_type: { type: "STRING", enum: ["career", "single_season", "champions", "award"] },
      stat: { type: "STRING", description: "pts, reb, ast, stl, blk or tpm (for career / single_season)" },
      award: { type: "STRING", description: "mvp, fmvp, roy, dpoy, smoy, mip, coy (for award)" }, year: { type: "INTEGER", description: "season-ending year, optional" }, limit: { type: "INTEGER" } }, required: ["query_type"] } },
];

const norm = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
const r1 = (x) => (x == null || !Number.isFinite(+x) ? null : Math.round(+x * 10) / 10);
const NONE = (what) => ({ available: false, message: `That stat or game data isn't available yet (${what}).` });

/** Eastern date "YYYY-MM-DD" for now. */
export const easternDate = (now = Date.now()) => new Date(now).toLocaleDateString("en-CA", { timeZone: "America/New_York" });

/**
 * deps: { get(resource, params) → data|null, chatData() → { league, history, book, index }, salaryOf(player, ctx) }
 * → { run(name, args) → JSON-safe result }
 */
export function makeTools({ get, chatData, salaryOf }) {
  const findTeam = (d, q) => {
    const k = norm(q); if (!k) return null;
    return (d.index?.teams || []).find((t) => t.keys.some((x) => x === k)) || (d.index?.teams || []).find((t) => t.keys.some((x) => k.includes(x) || x.includes(k)));
  };
  const findPlayer = (d, q) => {
    const k = norm(q); const P = d.index?.players || [];
    return P.find((p) => p.key === k) || P.find((p) => p.key.includes(k)) || (k.split(" ").length === 1 ? P.find((p) => p.last === k && d.index.uniqueLast(k)) : null) || null;
  };

  async function games({ date, team } = {}) {
    const d = await chatData();
    const day = /^\d{4}-\d{2}-\d{2}$/.test(String(date || "")) ? date : easternDate();
    const sb = await get("scoreboard", { date: day.replace(/-/g, "") });
    let list = sb?.games || [];
    const t = team ? findTeam(d, team) : null;
    if (team && !t) return NONE(`no NBA team matches "${team}"`);
    if (t) list = list.filter((g) => g.home?.abbr === t.abbr || g.away?.abbr === t.abbr);
    if (!list.length) {
      if (t) {                                                   // no game that day: give the team's next and last game
        const sch = await get("schedule", { team: d.league?.teams?.[t.abbr]?.id || t.abbr });
        const ev = [...(sch?.games || [])].sort((a, b) => Date.parse(a.date) - Date.parse(b.date));       // normalized: state pre|in|post
        const past = ev.filter((g) => g.state === "post").slice(-1)[0], next = ev.find((g) => g.state !== "post");
        return { date: day, team: t.name, gamesOnDate: 0, lastGame: past || null, nextGame: next || null };
      }
      return { date: day, gamesOnDate: 0, ...NONE(`no NBA games on ${day}`) };
    }
    return { date: day, timezone: "America/New_York", games: list.map((g) => ({ matchup: g.shortName, state: g.status?.state, status: g.status?.detail, broadcast: g.broadcast || null,
      away: { team: g.away?.displayName, score: g.away?.score, record: g.away?.record }, home: { team: g.home?.displayName, score: g.home?.score, record: g.home?.record },
      leaders: g.leaders || undefined })) };
  }

  async function player({ player_name, season } = {}) {
    const d = await chatData();
    const p = findPlayer(d, player_name);
    if (!p) return NONE(`no NBA player matches "${player_name}"`);
    const [stats, injuries, ratings, lineups] = await Promise.all([get("players"), get("injuries"), get("ratings"), get("lineups")]);
    const lp = d.league?.players?.find((x) => String(x.id) === String(p.id));
    const st = stats?.players?.find((x) => String(x.id) === String(p.id))?.stats || null;
    const leg = d.history?.legends?.find((l) => String(l.id) === String(p.id)) || null;
    const [seasons, log] = await Promise.all([/^\d+$/.test(String(p.id)) ? get("seasons", { id: p.id }) : null, lp ? get("gamelog", { id: p.id }) : null]);
    const inj = (injuries || []).find((i) => String(i.athlete?.id) === String(p.id));
    const rating = ratings?.players?.find((x) => String(x.id) === String(p.id));
    const sal = lp && salaryOf ? salaryOf(lp, { book: d.book, stats: st, cba: d.book?.cba }) : null;
    const rows = (seasons?.seasons || []).map((s) => ({ season: s.season || s.year, team: s.team, gp: s.gp, pts: r1(s.pts), reb: r1(s.reb), ast: r1(s.ast), stl: r1(s.stl), blk: r1(s.blk), fgPct: r1(s.fgPct), threePct: r1(s.threePct), ftPct: r1(s.ftPct), min: r1(s.min) }));
    const wanted = season ? rows.filter((s) => String(s.season).includes(String(season).slice(0, 4)) || String(s.season).includes(String(season).slice(-2))) : rows.slice(-3);
    return {
      name: p.name, active: !!lp, team: lp ? d.league?.teams?.[lp.teamAbbr]?.displayName : null,
      position: lineups?.primary?.[p.id]?.pos || lp?.position || leg?.position || null, age: lp?.age ?? null, height: lp?.height || leg?.height || null,
      season2026_27: st && st.gp ? { gp: st.gp, min: r1(st.min), pts: r1(st.pts), reb: r1(st.reb), ast: r1(st.ast), stl: r1(st.stl), blk: r1(st.blk), fgPct: r1(st.fgPct), threePct: r1(st.threePct), ftPct: r1(st.ftPct) } : (lp ? "no games played yet this season" : null),
      recentGames: (log?.games || []).slice(0, 5).map((g) => ({ date: g.date, opp: g.opp || g.opponent, result: g.result, min: g.min, pts: g.pts, reb: g.reb, ast: g.ast })),
      seasons: wanted.length ? wanted : undefined,
      careerTotals: leg?.totals || undefined, careerSpan: leg ? `${leg.from}–${leg.to}` : undefined, draft: leg?.draft || undefined, honors: leg?.honors || undefined,
      injury: inj ? { status: inj.status, detail: inj.injury || inj.detail || inj.shortComment || null } : (lp ? "none reported" : undefined),
      salary2026_27: sal ? { amount: sal.salary, estimate: sal.source === "estimate" } : undefined,
      official2K27: rating ? rating.ovr : undefined,
    };
  }

  async function team({ team: q, season } = {}) {
    const d = await chatData();
    const t = findTeam(d, q);
    if (!t) return NONE(`no NBA team matches "${q}"`);
    if (season && !/2026|26-27|2027/.test(String(season))) return { team: t.name, note: "Only the live 2026-27 season is available for rosters and standings; use search_historical_records for history." };
    const [standings, stats, injuries, lineups] = await Promise.all([get("standings"), get("players"), get("injuries"), get("lineups")]);
    const conf = (standings?.conferences || []).find((c) => c.teams.some((x) => x.team.abbr === t.abbr));
    const row = conf?.teams.find((x) => x.team.abbr === t.abbr);
    const info = d.league?.teams?.[t.abbr] || {};
    const roster = (d.league?.players || []).filter((p) => p.teamAbbr === t.abbr).map((p) => {
      const st = stats?.players?.find((x) => String(x.id) === String(p.id))?.stats;
      const sal = salaryOf ? salaryOf(p, { book: d.book, stats: st, cba: d.book?.cba }) : null;
      return { name: p.name, pos: lineups?.primary?.[p.id]?.pos || p.position, age: p.age, ppg: st?.gp ? r1(st.pts) : null, salary: sal?.salary ?? null, salaryEstimate: sal?.source === "estimate" || undefined };
    }).sort((a, b) => (b.salary || 0) - (a.salary || 0));
    const payroll = roster.reduce((s, p) => s + (p.salary || 0), 0), cba = d.book?.cba || {};
    const five = lineups?.teams?.[t.abbr];
    return {
      team: t.name, season: "2026-27", coach: info.coach || null,
      standing: row ? { conference: conf.abbr, seed: row.seed, wins: row.wins, losses: row.losses, pct: row.pctText, gb: row.gb, streak: row.streak, last10: row.lastTen, home: row.home, road: row.road } : null,
      startingFive: five ? Object.fromEntries(["PG", "SG", "SF", "PF", "C"].map((s) => [s, five[s]?.name])) : null,
      payroll: { total: payroll, salaryCap: cba.cap ?? null, luxuryTax: cba.tax ?? null, firstApron: cba.apron1 ?? cba.firstApron ?? null, secondApron: cba.apron2 ?? cba.secondApron ?? null, note: "Some salaries are estimates (flagged)." },
      roster, injuries: (injuries || []).filter((i) => i.team?.abbr === t.abbr || i.teamAbbr === t.abbr).map((i) => ({ name: i.athlete?.name, status: i.status, detail: i.injury || i.shortComment || null })),
    };
  }

  async function records({ query_type, stat, award, year, limit } = {}) {
    const d = await chatData(), h = d.history || {};
    const n = Math.min(Math.max(+limit || 10, 1), 25);
    const s = String(stat || "pts").toLowerCase().replace(/^points?$/, "pts").replace(/^rebounds?$/, "reb").replace(/^assists?$/, "ast").replace(/^steals?$/, "stl").replace(/^blocks?$/, "blk").replace(/^(3pm|threes?|3-pointers?)$/, "tpm");
    if (query_type === "career") { const l = h.careerLeaders?.[s]; return l ? { stat: s, note: "Regular season; active players' totals are live through today's games.", leaders: l.slice(0, n).map((r, i) => ({ rank: i + 1, name: r.name, total: r.total, perGame: r.perGame, active: !!r.active })) } : NONE(`no career board for ${stat}`); }
    if (query_type === "single_season") { const l = h.singleSeason?.[s]; return l ? { stat: s, note: "Since 1975-76 (per game; 3PM made)", leaders: l.slice(0, n).map((r, i) => ({ rank: i + 1, name: r.name, season: r.season, value: r.value })), pre1976: (h.pre75 || []).filter((x) => x[0] === s).map(([, nm, se, v]) => ({ name: nm, season: se, value: v })) } : NONE(`no single-season board for ${stat}`); }
    if (query_type === "champions") { const l = (h.champions || []).filter((c) => !year || c.year === +year); return l.length ? { champions: l.slice(-n).map((c) => ({ year: c.year, champion: c.champion, runnerUp: c.runnerUp, series: c.series, fmvp: c.fmvp })) } : NONE(`no champion recorded for ${year}`); }
    if (query_type === "award") { const l = (h.awards?.[String(award || "mvp").toLowerCase()] || []).filter((a) => !year || a.year === +year); return l.length ? { award, winners: l.slice(-n).map((a) => ({ year: a.year, name: a.name, team: a.team })) } : NONE(`no ${award} winner recorded${year ? ` for ${year}` : ""}`); }
    return NONE(`unknown query_type ${query_type}`);
  }

  const RUN = { get_live_or_recent_games: games, get_player_profile_and_stats: player, get_team_roster_and_standings: team, search_historical_records: records };
  return { async run(name, args) { const f = RUN[name]; if (!f) return NONE(`unknown tool ${name}`); try { return await f(args || {}); } catch (e) { return NONE(`lookup failed: ${String(e.message || e).slice(0, 80)}`); } } };
}

/** Guardrails appended to the system prompt whenever tools are on. */
export const TOOL_RULES = `TOOLS (mandatory): For ANY stat, score, result, schedule, standings, roster, starting lineup, injury, contract, salary, cap/apron, record or leaderboard question, call the matching tool first and answer ONLY from what it returns:
- get_live_or_recent_games for scores, results and schedules; get_player_profile_and_stats for any player; get_team_roster_and_standings for any team; search_historical_records for all-time leaders, single-season records, champions and award winners.
- Do arithmetic (differences, sums, per-game, "how many more") yourself from the tool numbers, step by step, and show the numbers you used.
- If a tool returns available:false or lacks the number asked for, reply exactly "That stat or game data isn't available yet." plus what you do have. Never fill gaps from memory, never estimate, never guess.`;
