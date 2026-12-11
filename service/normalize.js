// Pure normalizers: ESPN JSON in, small stable shapes out.
// Every accessor tolerates missing/renamed fields and falls back to a safe value,
// so a schema change on ESPN's side degrades a field instead of crashing a page.
// Isomorphic ES module — used by the Node service and directly by the browser.

export const HEADSHOT_BASE = "https://a.espncdn.com/i/headshots/nba/players/full";

/* ------------------------------------------------------------------ helpers */
export function get(obj, path, fallback = undefined) {
  let cur = obj;
  for (const key of String(path).split(".")) {
    if (cur == null) return fallback;
    cur = cur[key];
  }
  return cur === undefined || cur === null ? fallback : cur;
}
export const arr = (v) => (Array.isArray(v) ? v : []);
export const str = (v, fallback = "") => (v === undefined || v === null ? fallback : String(v));
export function num(v, fallback = null) {
  if (v === "" || v === null || v === undefined) return fallback;
  const n = typeof v === "number" ? v : parseFloat(String(v).replace(/[^0-9.+-]/g, ""));
  return Number.isFinite(n) ? n : fallback;
}
const hex = (c) => (/^[0-9a-f]{6}$/i.test(str(c)) ? `#${c}` : null);

/* --------------------------------------------------------------- headshots */
const ID_IN_URL = /\/(?:id|full)\/(\d+)(?:[/.]|$)/;

/** ESPN athlete id from `id`, or parsed out of headshot / player-card URLs (the injuries feed omits `id`). */
export function athleteId(a) {
  if (!a || typeof a !== "object") return null;
  const direct = str(a.id).trim();
  if (/^\d+$/.test(direct)) return direct;
  const candidates = [typeof a.headshot === "string" ? a.headshot : get(a, "headshot.href"), ...arr(a.links).map((l) => get(l, "href"))];
  for (const url of candidates) {
    const m = ID_IN_URL.exec(str(url));
    if (m) return m[1];
  }
  return null;
}

/** Headshot URLs. `url` is the canonical CDN path built from the id; `small` is a ~8KB resized variant for lists. */
export function headshot(a) {
  const id = athleteId(a);
  const href = typeof get(a, "headshot") === "string" ? a.headshot : get(a, "headshot.href", null);
  const url = id ? `${HEADSHOT_BASE}/${id}.png` : href || null;
  const path = url && url.startsWith("https://a.espncdn.com") ? url.replace("https://a.espncdn.com", "") : null;
  const small = path ? `https://a.espncdn.com/combiner/i?img=${path}&w=96&h=70&scale=crop&cquality=80&location=origin` : url;
  return { url, small, espnHref: href || null };
}

function initialsOf(name) {
  const parts = str(name).replace(/\b(Jr|Sr|II|III|IV)\.?$/i, "").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "?";
  return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
}

/** Common athlete shape used everywhere (scores, box scores, rosters, injuries). */
export function athlete(a, extra = {}) {
  const name = str(get(a, "displayName") || get(a, "fullName") || [get(a, "firstName"), get(a, "lastName")].filter(Boolean).join(" "), "Unknown player");
  const hs = headshot(a);
  return {
    id: athleteId(a),
    name,
    shortName: str(get(a, "shortName"), name),
    initials: initialsOf(name),
    jersey: str(get(a, "jersey"), ""),
    position: str(get(a, "position.abbreviation"), ""),
    headshot: hs.url,
    headshotSmall: hs.small,
    ...extra,
  };
}

/* -------------------------------------------------------------------- teams */
export function team(t) {
  const logo = get(t, "logo") || get(t, "logos.0.href") || null;
  return {
    id: str(get(t, "id"), ""),
    abbr: str(get(t, "abbreviation"), "—"),
    name: str(get(t, "shortDisplayName") || get(t, "name"), ""),
    location: str(get(t, "location"), ""),
    displayName: str(get(t, "displayName"), str(get(t, "name"), "Unknown team")),
    color: hex(get(t, "color")) || "#6e6e73",
    altColor: hex(get(t, "alternateColor")),
    logo,
  };
}

export function normalizeTeams(json) {
  const list = arr(get(json, "sports.0.leagues.0.teams")).map((x) => team(get(x, "team", {})));
  return list.filter((t) => t.id).sort((a, b) => a.displayName.localeCompare(b.displayName));
}

/* --------------------------------------------------------------- scoreboard */
const STATES = new Set(["pre", "in", "post"]);
export function gameStatus(s) {
  const state = str(get(s, "type.state"));
  return {
    state: STATES.has(state) ? state : "unknown",
    name: str(get(s, "type.name"), ""),
    completed: Boolean(get(s, "type.completed", false)),
    detail: str(get(s, "type.detail"), ""),
    shortDetail: str(get(s, "type.shortDetail") || get(s, "type.detail"), ""),
    period: num(get(s, "period"), 0),
    clock: str(get(s, "displayClock"), ""),
  };
}

function competitor(c) {
  return {
    ...team(get(c, "team", {})),
    homeAway: get(c, "homeAway") === "home" ? "home" : "away",
    score: num(get(c, "score"), null),
    winner: Boolean(get(c, "winner", false)),
    record: str(get(arr(get(c, "records")).find((r) => get(r, "type") === "total" || get(r, "name") === "overall"), "summary"), ""),
    linescores: arr(get(c, "linescores")).map((l) => num(get(l, "value") ?? get(l, "displayValue"), 0)),
    leaders: arr(get(c, "leaders")).map((cat) => {
      const top = get(cat, "leaders.0");
      if (!top) return null;
      return {
        category: str(get(cat, "abbreviation") || get(cat, "shortDisplayName") || get(cat, "name"), ""),
        label: str(get(cat, "displayName"), ""),
        value: str(get(top, "displayValue"), ""),
        athlete: athlete(get(top, "athlete", {})),
      };
    }).filter(Boolean),
  };
}

export function normalizeGame(e) {
  const comp = get(e, "competitions.0", {});
  const status = gameStatus(get(comp, "status") || get(e, "status"));
  const teams = arr(get(comp, "competitors")).map(competitor);
  const home = teams.find((t) => t.homeAway === "home") || teams[0] || null;
  const away = teams.find((t) => t.homeAway === "away") || teams[1] || null;
  return {
    id: str(get(e, "id"), ""),
    date: str(get(e, "date") || get(comp, "date"), ""),
    name: str(get(e, "name"), ""),
    shortName: str(get(e, "shortName"), ""),
    status,
    venue: str(get(comp, "venue.fullName"), ""),
    broadcast: str(get(comp, "broadcast") || get(comp, "broadcasts.0.names.0"), ""),
    note: str(get(comp, "notes.0.headline"), ""),
    home,
    away,
  };
}

export function normalizeScoreboard(json) {
  const games = arr(get(json, "events")).map(normalizeGame).filter((g) => g.id);
  return {
    date: str(get(json, "day.date"), ""),
    season: num(get(json, "season.year"), null),
    games,
    live: games.filter((g) => g.status.state === "in").length,
  };
}

/* ------------------------------------------------------- summary / box score */
export function normalizeSummary(json, { maxPlays = 60 } = {}) {
  const comp = get(json, "header.competitions.0", {});
  const game = normalizeGame({ id: get(json, "header.id"), competitions: [comp], status: get(comp, "status") });

  const teams = arr(get(json, "boxscore.players")).map((side) => {
    const block = get(side, "statistics.0", {});
    const labels = arr(get(block, "labels")).map((l) => str(l));
    const keys = arr(get(block, "keys")).map((k) => str(k));
    const toStats = (values) => {
      const out = {};
      labels.forEach((label, i) => { out[label] = str(arr(values)[i], ""); });
      return out;
    };
    return {
      team: team(get(side, "team", {})),
      labels,
      keys,
      totals: toStats(get(block, "totals")),
      players: arr(get(block, "athletes")).map((p) => athlete(get(p, "athlete", {}), {
        starter: Boolean(get(p, "starter", false)),
        didNotPlay: Boolean(get(p, "didNotPlay", false)) || !arr(get(p, "stats")).length,
        reason: str(get(p, "reason"), ""),
        ejected: Boolean(get(p, "ejected", false)),
        stats: toStats(get(p, "stats")),
      })),
    };
  });

  const plays = arr(get(json, "plays")).slice(-maxPlays).reverse().map((p) => ({
    id: str(get(p, "id"), ""),
    period: num(get(p, "period.number"), 0),
    periodLabel: str(get(p, "period.displayValue"), ""),
    clock: str(get(p, "clock.displayValue"), ""),
    text: str(get(p, "text"), ""),
    homeScore: num(get(p, "homeScore"), null),
    awayScore: num(get(p, "awayScore"), null),
    scoring: Boolean(get(p, "scoringPlay", false)),
    teamId: str(get(p, "team.id"), ""),
  }));

  // Quarter-by-quarter linescore (Q1–Q4, then each OT) for away and home.
  const comps = arr(get(comp, "competitors"));
  const ls = (side) => arr(get(comps.find((c) => get(c, "homeAway") === side) || {}, "linescores")).map((l) => num(get(l, "displayValue") ?? get(l, "value"), null));
  const linescore = { away: ls("away"), home: ls("home") };
  // Team stats, keyed by ESPN stat name (fieldGoalPct, totalRebounds, fastBreakPoints, pointsInPaint …).
  const teamStats = arr(get(json, "boxscore.teams")).map((t) => ({
    team: team(get(t, "team", {})),
    homeAway: str(get(t, "homeAway"), ""),
    stats: Object.fromEntries(arr(get(t, "statistics")).map((x) => [str(get(x, "name")), str(get(x, "displayValue"), "")])),
  }));
  // Win probability (ESPN's own per-play home win %), downsampled to ≤ 120 points: { p: home win 0–1, period, clock, h, a }
  const allPlays = arr(get(json, "plays")), byPlay = new Map(allPlays.map((p) => [str(get(p, "id"), ""), p]));
  const wpRaw = arr(get(json, "winprobability")).map((w) => { const p = byPlay.get(str(get(w, "playId"), "")); return { p: num(get(w, "homeWinPercentage"), null), period: num(get(p, "period.number"), 0), clock: str(get(p, "clock.displayValue"), ""), h: num(get(p, "homeScore"), null), a: num(get(p, "awayScore"), null) }; })
    .filter((x) => x.p != null);
  const step = Math.max(1, Math.ceil(wpRaw.length / 120));
  const winProb = wpRaw.filter((_, i) => i % step === 0 || i === wpRaw.length - 1);
  return { game, teams, plays, linescore, teamStats, winProb, playCount: allPlays.length };
}

/* ------------------------------------------------------------------ rosters */
/** Current-season salary in dollars. ESPN's `contract` is often absent; `contracts[]` is keyed by season.year. */
export function currentSalary(a, seasonYear) {
  const list = arr(get(a, "contracts"));
  const match = seasonYear ? list.find((c) => num(get(c, "season.year")) === seasonYear) : null;
  return num(get(match, "salary"), null) ?? num(get(a, "contract.salary"), null);
}

export function normalizeRoster(json) {
  const seasonYear = num(get(json, "season.year"), null);
  const t = get(json, "team", {});
  return {
    team: { ...team(t), record: str(get(t, "recordSummary"), ""), standing: str(get(t, "standingSummary"), "") },
    season: seasonYear,
    athletes: arr(get(json, "athletes")).map((a) => {
      const inj = get(a, "injuries.0");
      return athlete(a, {
        age: num(get(a, "age"), null),
        height: str(get(a, "displayHeight"), ""),
        weight: str(get(a, "displayWeight"), ""),
        experience: num(get(a, "experience.years"), null),
        college: str(get(a, "college.shortName") || get(a, "college.name"), ""),
        salary: currentSalary(a, seasonYear),
        status: str(get(a, "status.type"), "active"),
        injury: inj ? { status: str(get(inj, "status"), "Injured"), date: str(get(inj, "date"), "") } : null,
      });
    }),
    coach: arr(get(json, "coach")).map((c) => [get(c, "firstName"), get(c, "lastName")].filter(Boolean).join(" ")).filter(Boolean)[0] || "",
  };
}

/* ----------------------------------------------------------------- injuries */
export function normalizeInjuries(json) {
  const out = [];
  for (const group of arr(get(json, "injuries"))) {
    for (const i of arr(get(group, "injuries"))) {
      const a = get(i, "athlete", {});
      const teamObj = get(a, "team") || { id: get(group, "id"), displayName: get(group, "displayName") };
      out.push({
        id: str(get(i, "id"), ""),
        athlete: athlete(a),
        team: team(teamObj),
        status: str(get(i, "status"), "Unknown"),
        fantasy: str(get(i, "details.fantasyStatus.abbreviation"), ""),
        injury: [get(i, "details.type"), get(i, "details.detail"), get(i, "details.side")].filter((x) => x && x !== "Not Specified").join(" · "),
        returnDate: str(get(i, "details.returnDate"), ""),
        comment: str(get(i, "shortComment") || get(i, "longComment"), ""),
        date: str(get(i, "date"), ""),
      });
    }
  }
  return out.sort((a, b) => b.date.localeCompare(a.date));
}

/* ---------------------------------------------------------------- standings */
function statMap(stats) {
  const byName = {};
  for (const s of arr(stats)) {
    const key = str(get(s, "type") || get(s, "name")).toLowerCase();
    if (key && !(key in byName)) byName[key] = s;
  }
  const val = (k, fb = null) => num(get(byName[k], "value"), fb);
  const disp = (k, fb = "") => str(get(byName[k], "displayValue") ?? get(byName[k], "summary"), fb);
  return { val, disp };
}

export function normalizeStandings(json) {
  const conferences = arr(get(json, "children")).map((conf) => {
    const teams = arr(get(conf, "standings.entries")).map((e) => {
      const { val, disp } = statMap(get(e, "stats"));
      const wins = val("wins", 0), losses = val("losses", 0);
      return {
        team: team(get(e, "team", {})),
        wins, losses,
        pct: val("winpercent", wins + losses ? wins / (wins + losses) : 0),
        pctText: disp("winpercent", ".000"),
        gb: disp("gamesbehind", "-"),
        seed: val("playoffseed", null),
        streak: disp("streak", ""),
        lastTen: disp("lasttengames", ""),
        home: disp("home", ""),
        road: disp("road", ""),
        ppg: val("avgpointsfor", null),
        oppPpg: val("avgpointsagainst", null),
        diff: val("differential", null),
        clincher: disp("clincher", ""),   // ESPN clinch code (x, y, z, e, pb, *) once a team clinches or is eliminated
      };
    });
    teams.sort((a, b) => (a.seed ?? 99) - (b.seed ?? 99) || b.pct - a.pct);
    return { name: str(get(conf, "name"), ""), abbr: str(get(conf, "abbreviation"), ""), teams };
  });
  return { season: str(get(json, "seasons.0.displayName") || get(json, "children.0.standings.seasonDisplayName"), ""), conferences };
}

/* ------------------------------------------------------------- transactions */
export function transactionKind(desc) {
  const d = str(desc).toLowerCase();
  if (/\btraded\b|\btrades? for\b|\bacquir(e|es|ed|ing)\b/.test(d)) return "trade";
  if (/\bwaive|released?\b/.test(d)) return "release";
  if (/\bguarantee|exercised|declined .*option|picked up .*option|extension|extended\b/.test(d)) return "contract";
  if (/\b(re-)?sign(s|ed)?\b|\bconvert(s|ed)?\b/.test(d)) return "signing";
  if (/\bassign(s|ed)?\b|\brecall(s|ed)?\b/.test(d)) return "assignment";
  if (/\bsuspend/.test(d)) return "suspension";
  if (/\b(fire[sd]?|dismiss(es|ed)?|part(s|ed)? ways with|relieved .{0,40}dut(y|ies))\b/.test(d)) return "fire";
  if (/\b(hire[sd]?|named .{0,60}(coach|president|general manager|gm|executive|assistant)|promot(es|ed) .{0,60}(coach|president|general manager|gm))\b/.test(d)) return "hire";
  return "other";
}

export function normalizeTransactions(json) {
  return arr(get(json, "transactions")).map((t) => ({
    date: str(get(t, "date"), ""),
    description: str(get(t, "description"), ""),
    kind: transactionKind(get(t, "description")),
    team: team(get(t, "team", {})),
  })).filter((t) => t.description);
}

/* ---------------------------------------------------------- college (NCAA) */
export const NCAA_HEADSHOT_BASE = "https://a.espncdn.com/i/headshots/mens-college-basketball/players/full";

export function collegeHeadshot(id) {
  if (!id || !/^\d+$/.test(String(id))) return { url: null, small: null };
  const path = `/i/headshots/mens-college-basketball/players/full/${id}.png`;
  return { url: `https://a.espncdn.com${path}`, small: `https://a.espncdn.com/combiner/i?img=${path}&w=96&h=70&scale=crop&cquality=80&location=origin` };
}

/** Season averages + recent games from ESPN's college athlete overview. */
export function normalizeCollegeOverview(json, { season } = {}) {
  const st = get(json, "statistics", {});
  const names = arr(get(st, "names")).map((n) => str(n));
  const splits = arr(get(st, "splits"));
  const split = (season && splits.find((s) => get(s, "displayName") === season)) || splits[0] || null;
  const pick = (values, name) => { const i = names.indexOf(name); return i < 0 ? null : num(arr(values)[i], null); };
  const v = get(split, "stats", []);
  const averages = split ? {
    season: str(get(split, "displayName"), ""),
    gp: pick(v, "gamesPlayed"), min: pick(v, "avgMinutes"),
    ppg: pick(v, "avgPoints"), rpg: pick(v, "avgRebounds"), apg: pick(v, "avgAssists"),
    spg: pick(v, "avgSteals"), bpg: pick(v, "avgBlocks"), tov: pick(v, "avgTurnovers"),
    fgPct: pick(v, "fieldGoalPct"), threePct: pick(v, "threePointFieldGoalPct"), ftPct: pick(v, "freeThrowPct"),
  } : null;
  const seasons = splits.map((s) => ({ season: str(get(s, "displayName"), ""), ppg: pick(get(s, "stats"), "avgPoints"), gp: pick(get(s, "stats"), "gamesPlayed") }));

  const log = get(json, "gameLog.statistics.0", {});
  const glNames = arr(get(log, "names")).map((n) => str(n));
  const events = get(json, "gameLog.events", {}) || {};
  const gl = (vals, name) => { const i = glNames.indexOf(name); return i < 0 ? null : str(arr(vals)[i], ""); };
  const games = arr(get(log, "events")).map((row) => {
    const ev = events[str(get(row, "eventId"))] || {};
    const s = get(row, "stats", []);
    return {
      id: str(get(row, "eventId"), ""),
      date: str(get(ev, "gameDate"), ""),
      atVs: str(get(ev, "atVs"), ""),
      opponent: { abbr: str(get(ev, "opponent.abbreviation"), "—"), name: str(get(ev, "opponent.displayName"), ""), logo: get(ev, "opponent.logo", null) },
      result: str(get(ev, "gameResult"), ""),
      score: str(get(ev, "score"), ""),
      min: gl(s, "minutes"), pts: gl(s, "points"), reb: gl(s, "totalRebounds") ?? gl(s, "rebounds"), ast: gl(s, "assists"),
      fgPct: gl(s, "fieldGoalPct"), threePct: gl(s, "threePointFieldGoalPct"),
    };
  });
  return { averages, seasons, games };
}

/** Bio/measurables for one athlete out of an ESPN college roster. */
export function collegeBioFromRoster(json, athleteIdWanted) {
  const a = arr(get(json, "athletes")).find((x) => str(get(x, "id")) === String(athleteIdWanted));
  if (!a) return null;
  return {
    name: str(get(a, "displayName"), ""),
    position: str(get(a, "position.abbreviation"), ""),
    height: str(get(a, "displayHeight"), ""),
    weight: str(get(a, "displayWeight"), ""),
    class: str(get(a, "experience.displayValue"), ""),
    jersey: str(get(a, "jersey"), ""),
    hometown: [get(a, "birthPlace.city"), get(a, "birthPlace.state") || get(a, "birthPlace.country")].filter(Boolean).join(", "),
    team: team(get(json, "team", {})),
  };
}

/* ------------------------------------------------------------------ honors */
const HONOR_ORDER = ["MVP", "Finals MVP", "Defensive Player of the Year", "All-NBA 1st Team", "All-NBA 2nd Team", "All-NBA 3rd Team",
  "All-Defensive 1st Team", "All-Defensive 2nd Team", "Rookie of the Year", "Sixth Man of the Year", "Most Improved Player", "All-Star MVP"];
/** Career honors from ESPN's athlete overview. ESPN doesn't list plain All-Star selections. */
export function normalizeHonors(json) {
  return arr(get(json, "awards")).map((a) => ({
    name: str(get(a, "name"), ""), count: num(get(a, "displayCount"), arr(get(a, "seasons")).length) ?? 0, seasons: arr(get(a, "seasons")).map((x) => str(x)),
  })).filter((a) => a.name && HONOR_ORDER.includes(a.name)).sort((a, b) => HONOR_ORDER.indexOf(a.name) - HONOR_ORDER.indexOf(b.name));
}

/* ------------------------------------------------------------------- news */
export function normalizeNews(json) {
  return arr(get(json, "articles")).map((a) => {
    const cats = arr(get(a, "categories"));
    return {
      id: str(get(a, "id"), ""),
      headline: str(get(a, "headline"), ""),
      description: str(get(a, "description"), ""),
      published: str(get(a, "published") || get(a, "lastModified"), ""),
      url: get(a, "links.web.href", null),
      image: get(a, "images.0.url", null),
      byline: str(get(a, "byline"), ""),
      type: str(get(a, "type"), ""),
      teamIds: cats.filter((c) => get(c, "type") === "team").map((c) => str(get(c, "teamId") || get(c, "team.id"))).filter(Boolean),
      athleteIds: cats.filter((c) => get(c, "type") === "athlete").map((c) => str(get(c, "athleteId") || get(c, "athlete.id"))).filter(Boolean),
      premium: Boolean(get(a, "premium", false)),
    };
  }).filter((n) => n.headline);
}

/* ------------------------------------------------- league-wide player stats */
const STAT_KEYS = {
  gamesPlayed: "gp", avgMinutes: "min", avgPoints: "pts", avgRebounds: "reb", avgAssists: "ast",
  avgSteals: "stl", avgBlocks: "blk", avgTurnovers: "tov", avgFieldGoalsMade: "fgm", avgFieldGoalsAttempted: "fga",
  fieldGoalPct: "fgPct", threePointFieldGoalPct: "threePct", avgThreePointFieldGoalsMade: "tpm",
  freeThrowPct: "ftPct", avgFreeThrowsMade: "ftm", avgFreeThrowsAttempted: "fta", doubleDouble: "dd", tripleDouble: "td",
  avgThreePointFieldGoalsAttempted: "tpa", avgFouls: "pf",
};
export function normalizePlayerStats(json) {
  const catNames = Object.fromEntries(arr(get(json, "categories")).map((c) => [str(get(c, "name")), arr(get(c, "names")).map((n) => str(n))]));
  const players = arr(get(json, "athletes")).map((row) => {
    const a = get(row, "athlete", {});
    const stats = {};
    for (const cat of arr(get(row, "categories"))) {
      const names = catNames[str(get(cat, "name"))] || arr(get(cat, "names"));
      names.forEach((n, i) => { if (STAT_KEYS[n] && !(STAT_KEYS[n] in stats)) stats[STAT_KEYS[n]] = num(arr(get(cat, "totals"))[i], 0); });
    }
    for (const k of Object.values(STAT_KEYS)) if (!(k in stats)) stats[k] = 0;
    const t = get(a, "teams.0", {});
    return athlete(a, {
      teamId: str(get(a, "teamId") || get(t, "id"), ""),
      teamAbbr: str(get(a, "teamShortName") || get(t, "abbreviation"), ""),
      age: num(get(a, "age"), null),
      debutYear: num(get(a, "debutYear"), null),
      stats,
    });
  }).filter((p) => p.id);
  return { season: num(get(json, "requestedSeason.year"), null), players };
}

/* ---------------------------------------------------------- team schedule */
export function normalizeSchedule(json) {
  const teamId = str(get(json, "team.id"), "");
  const games = arr(get(json, "events")).map((e) => {
    const c = get(e, "competitions.0", {});
    const comps = arr(get(c, "competitors"));
    const me = comps.find((x) => str(get(x, "team.id")) === teamId) || comps[0] || {};
    const opp = comps.find((x) => x !== me) || {};
    const done = Boolean(get(c, "status.type.completed"));
    const sc = (x) => num(get(x, "score.value"), num(get(x, "score"), null));
    return {
      id: str(get(e, "id"), ""), date: str(get(e, "date"), ""),
      home: get(me, "homeAway") === "home",
      opponent: { abbr: str(get(opp, "team.abbreviation"), ""), name: str(get(opp, "team.shortDisplayName") || get(opp, "team.displayName"), ""), logo: get(opp, "team.logos.0.href") || get(opp, "team.logo") || null },
      state: done ? "post" : str(get(c, "status.type.state"), "pre"),
      result: done ? (get(me, "winner") ? "W" : "L") : null,
      score: done ? `${sc(me)}-${sc(opp)}` : null,
      broadcast: str(get(c, "broadcasts.0.media.shortName"), ""),
    };
  });
  return { team: { id: teamId, abbr: str(get(json, "team.abbreviation"), "") }, games };
}

/* ------------------------------------------------------------- player bio */
/** Encyclopedia bio from ESPN's athlete endpoint: draft pedigree, birthplace, size, experience. */
export function normalizeBio(json) {
  const a = get(json, "athlete", json) || {};
  const draftTxt = str(get(a, "displayDraft"), "");
  const m = /^(\d{4}):\s*Rd\s*(\d+),\s*Pk\s*(\d+)(?:\s*\(([A-Z]{2,4})\))?/i.exec(draftTxt);
  const round = m ? +m[2] : null, pick = m ? +m[3] : null;
  return {
    id: str(get(a, "id"), ""),
    name: str(get(a, "displayName"), ""),
    draft: m ? { year: +m[1], round, pick, overall: pick, team: m[4] || "", text: draftTxt } : { text: draftTxt || "Undrafted" },   // ESPN "Pk" is already the overall pick
    college: str(get(a, "college.name") || get(a, "college.shortName"), ""),
    birthPlace: str(get(a, "displayBirthPlace"), ""),
    country: str(get(a, "birthPlace.country") || String(get(a, "displayBirthPlace", "")).split(",").pop(), "").trim(),
    height: str(get(a, "displayHeight"), ""), weight: str(get(a, "displayWeight"), ""),
    age: num(get(a, "age"), null), dob: str(get(a, "displayDOB"), ""),
    experience: str(get(a, "displayExperience"), ""), debutYear: num(get(a, "debutYear"), null),
    jersey: str(get(a, "jersey") || get(a, "displayJersey"), "").replace(/^#/, ""),
    position: str(get(a, "position.abbreviation") || get(a, "position.displayName"), ""),
    positionName: str(get(a, "position.displayName"), ""),
    active: Boolean(get(a, "active", false)),
    status: str(get(a, "status.name"), ""),
    team: get(a, "team.id") ? { id: str(get(a, "team.id"), ""), abbr: str(get(a, "team.abbreviation"), ""), name: str(get(a, "team.displayName"), ""), logo: get(a, "team.logos.0.href", null) || get(a, "team.logo", null), color: hex(get(a, "team.color")) } : null,
  };
}

/* ----------------------------------------------------- college shooting splits */
/** Per-game shooting splits from ESPN's college athlete stats (FGM-FGA, 3PM-3PA, FTM-FTA, OREB/DREB, TOV). */
export function collegeSplits(json, season) {
  const cat = arr(get(json, "categories")).find((c) => get(c, "name") === "averages");
  if (!cat) return null;
  const names = arr(get(cat, "names")).map((n) => str(n));
  const rows = arr(get(cat, "statistics"));
  const row = (season && rows.find((r) => get(r, "season.displayName") === season)) || rows.at(-1);
  if (!row) return null;
  const v = arr(get(row, "stats"));
  const at = (n) => v[names.indexOf(n)];
  const pair = (n) => { const x = String(at(n) ?? "").split("-").map(Number); return x.length === 2 && x.every(Number.isFinite) ? x : [null, null]; };
  const [fgm, fga] = pair("avgFieldGoalsMade-avgFieldGoalsAttempted"), [tpm, tpa] = pair("avgThreePointFieldGoalsMade-avgThreePointFieldGoalsAttempted"), [ftm, fta] = pair("avgFreeThrowsMade-avgFreeThrowsAttempted");
  return { season: str(get(row, "season.displayName"), ""), fgm, fga, tpm, tpa, ftm, fta, oreb: num(at("avgOffensiveRebounds"), null), dreb: num(at("avgDefensiveRebounds"), null), tov: num(at("avgTurnovers"), null), pf: num(at("avgFouls"), null) };
}

/* ----------------------------------------------------- legends: search + career */
/** ESPN site search → NBA players only. */
export function normalizeSearch(json) {
  return arr(get(json, "results")).flatMap((r) => arr(get(r, "contents"))).filter((c) => /l:46~a:\d+/.test(str(get(c, "uid"))))
    .map((c) => { const id = /a:(\d+)/.exec(str(get(c, "uid")))[1]; return { id, name: str(get(c, "displayName"), ""), team: str(get(c, "subtitle"), ""), headshot: `${HEADSHOT_BASE}/${id}.png` }; });
}
/** Career averages + totals from ESPN's athlete stats (works for legends and active players). */
export function normalizeCareer(json) {
  const cats = arr(get(json, "categories"));
  const avg = cats.find((c) => get(c, "name") === "averages"), tot = cats.find((c) => get(c, "name") === "totals");
  if (!avg) return null;
  const A = (k) => { const i = arr(avg.names).indexOf(k); return i < 0 ? null : num(arr(avg.totals)[i], null); };
  const P = (k) => { const i = arr(avg.names).indexOf(k); const v = i < 0 ? "" : str(arr(avg.totals)[i]); const x = v.split("-").map(Number); return x.length === 2 ? x : [null, null]; };
  const T = (k) => { if (!tot) return null; const i = arr(tot.names).indexOf(k); return i < 0 ? null : arr(tot.totals)[i]; };
  const [fgm, fga] = P("avgFieldGoalsMade-avgFieldGoalsAttempted"), [tpm, tpa] = P("avgThreePointFieldGoalsMade-avgThreePointFieldGoalsAttempted"), [ftm, fta] = P("avgFreeThrowsMade-avgFreeThrowsAttempted");
  const years = arr(avg.statistics).map((s) => num(get(s, "season.year"), null)).filter(Boolean);
  return {
    gp: A("gamesPlayed"), min: A("avgMinutes"), pts: A("avgPoints"), reb: A("avgRebounds"), ast: A("avgAssists"), stl: A("avgSteals"), blk: A("avgBlocks"), tov: A("avgTurnovers"),
    fgm, fga, tpm, tpa, ftm, fta, fgPct: A("fieldGoalPct"), threePct: A("threePointFieldGoalPct"), ftPct: A("freeThrowPct"),
    totals: { pts: num(T("points"), null), reb: num(T("totalRebounds"), null), ast: num(T("assists"), null), stl: num(T("steals"), null), blk: num(T("blocks"), null),
      tpm: (() => { const v = String(T("threePointFieldGoalsMade-threePointFieldGoalsAttempted") ?? ""); const n = Number(v.split("-")[0]); return v && Number.isFinite(n) ? n : null; })() },
    from: years.length ? Math.min(...years) : null, to: years.length ? Math.max(...years) : null,
  };
}
