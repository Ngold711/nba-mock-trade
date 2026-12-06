// Standings hub: Regular Season / NBA Cup / Playoffs, each with a table and a bracket. Pure functions over ESPN
// scoreboard events (slimEvent) and normalized standings; the server does the fetching.
//
// Real-data notes
// - NBA Cup games carry an ESPN note: "NBA Cup - Group Play" | "NBA Cup - Quarterfinals" | "NBA Cup - Semifinals" |
//   "NBA Cup Championship". ESPN doesn't publish the group names, so groups are derived from the schedule: each group
//   is the 5 teams that play one another in group play (a connected component of the group-play games). They are
//   labeled "<Conf> Group 1–3" (stable: ordered by the group's alphabetically first team) unless `groupNames` maps a
//   group's sorted team list to its official name.
// - Postseason games: season.type 5 = Play-In ("NBA Play-In - East - 7th Place vs 8th Place" | "9th Place vs 10th Place"
//   | "8th Seed Game"), season.type 3 = playoffs ("East 1st Round - Game 3", "West Semifinals - …", "East Finals - …",
//   "NBA Finals - …") with competitions[0].series { summary, completed, competitors[{ id, wins }] }.
// - No seeds ride on postseason games: 1–6 come from that season's final standings, 7 = winner of 7 vs 8, 8 = winner
//   of the 8th Seed Game.

const num = (v) => (v === "" || v == null || Number.isNaN(Number(v)) ? null : Number(v));

/** ESPN scoreboard event → the slim game every view uses. */
export function slimEvent(e) {
  const c = e?.competitions?.[0] || {};
  const side = (x) => (x ? {
    id: String(x.team?.id ?? x.id ?? ""), abbr: x.team?.abbreviation || "TBD", name: x.team?.shortDisplayName || x.team?.name || x.team?.abbreviation || "TBD",
    logo: x.team?.logo || null, score: num(x.score), winner: !!x.winner,
  } : { id: "", abbr: "TBD", name: "TBD", logo: null, score: null, winner: false });
  const comp = c.competitors || [];
  return {
    id: String(e?.id ?? ""), date: e?.date || c.date || null, seasonType: e?.season?.type ?? null, seasonYear: e?.season?.year ?? null,
    note: (c.notes || []).map((n) => n.headline).filter(Boolean).join(" | "),
    state: e?.status?.type?.state || "pre", detail: e?.status?.type?.shortDetail || "",
    home: side(comp.find((x) => x.homeAway === "home")), away: side(comp.find((x) => x.homeAway === "away")),
    series: c.series ? { summary: c.series.summary || "", completed: !!c.series.completed, wins: Object.fromEntries((c.series.competitors || []).map((x) => [String(x.id), x.wins ?? 0])) } : null,
  };
}

/* ------------------------------------------------------------------ phase */
/**
 * Which mode the Standings view opens on.
 *  - any game today carries an NBA Cup note → "cup"
 *  - today is a Play-In / playoff game day, or today falls after the last regular-season date and before the
 *    season's end (off days between rounds) → "playoffs"
 *  - otherwise → "regular"
 */
export function phaseFor({ todayGames = [], now = new Date(), lastRegularDate = null, seasonEnd = null } = {}) {
  if (todayGames.some((g) => /NBA Cup/i.test(g.note || ""))) return "cup";
  if (todayGames.some((g) => (g.seasonType ?? 0) >= 3)) return "playoffs";
  const t = +now;
  if (lastRegularDate && t > +new Date(lastRegularDate) + 864e5 && (!seasonEnd || t <= +new Date(seasonEnd))) return "playoffs";
  return "regular";
}

/* ------------------------------------------------------------------ NBA Cup */
const CUP_GROUP = /NBA Cup - Group Play/i;
const isFinal = (g) => g.state === "post" && g.home.score != null && g.away.score != null;

/** Cup group tables + wild cards + knockout bracket. confOf(abbr) → "East" | "West". */
export function cupFromGames(games, confOf, groupNames = {}) {
  const group = games.filter((g) => CUP_GROUP.test(g.note));
  if (!group.length) return null;
  // union-find over group-play opponents
  const parent = new Map(); const find = (x) => { while (parent.get(x) !== x) x = parent.get(x); return x; };
  const add = (x) => { if (!parent.has(x)) parent.set(x, x); };
  for (const g of group) { add(g.home.abbr); add(g.away.abbr); const a = find(g.home.abbr), b = find(g.away.abbr); if (a !== b) parent.set(a, b); }
  const comps = new Map(); for (const t of parent.keys()) { const r = find(t); if (!comps.has(r)) comps.set(r, []); comps.get(r).push(t); }

  const teamMeta = new Map(); for (const g of games) for (const s of [g.home, g.away]) if (s.abbr !== "TBD") teamMeta.set(s.abbr, s);
  const rec = (abbr) => ({ abbr, name: teamMeta.get(abbr)?.name || abbr, logo: teamMeta.get(abbr)?.logo || null, id: teamMeta.get(abbr)?.id || "", w: 0, l: 0, pf: 0, pa: 0, gp: 0, h2h: {} });
  const groups = [...comps.values()].map((abbrs) => {
    const T = new Map(abbrs.map((a) => [a, rec(a)]));
    const gg = group.filter((g) => T.has(g.home.abbr));
    for (const g of gg.filter(isFinal)) {
      const h = T.get(g.home.abbr), a = T.get(g.away.abbr), hw = g.home.score > g.away.score;
      h.gp++; a.gp++; h.pf += g.home.score; h.pa += g.away.score; a.pf += g.away.score; a.pa += g.home.score;
      (hw ? h : a).w++; (hw ? a : h).l++;
      (hw ? h : a).h2h[(hw ? a : h).abbr] = 1; (hw ? a : h).h2h[(hw ? h : a).abbr] = -1;
    }
    const teams = [...T.values()].map((t) => ({ ...t, diff: t.pf - t.pa }));
    teams.sort((x, y) => y.w - x.w || x.l - y.l || (teams.filter((t) => t.w === x.w).length === 2 ? (y.h2h[x.abbr] || 0) - (x.h2h[y.abbr] || 0) : 0) || y.diff - x.diff || y.pf - x.pf || x.abbr.localeCompare(y.abbr));
    const confVotes = abbrs.map((a) => confOf(a)).filter(Boolean);
    const conf = confVotes.sort((a, b) => confVotes.filter((v) => v === b).length - confVotes.filter((v) => v === a).length)[0] || "";
    const complete = gg.length > 0 && gg.every(isFinal);
    return { conf, key: [...abbrs].sort().join(","), complete, played: gg.filter(isFinal).length, scheduled: gg.length, teams };
  });
  // stable names per conference
  for (const conf of ["East", "West"]) {
    groups.filter((g) => g.conf === conf).sort((a, b) => a.key.localeCompare(b.key)).forEach((g, i) => { g.name = groupNames[g.key] || `${conf} Group ${i + 1}`; });
  }
  groups.forEach((g) => { g.name ||= groupNames[g.key] || "Group"; g.teams.forEach((t, i) => { t.rank = i + 1; t.groupWinner = i === 0; delete t.h2h; }); });
  // wild card: best non-winner in each conference (record, then point differential, then points scored)
  const allComplete = groups.every((g) => g.complete);
  for (const conf of ["East", "West"]) {
    const pool = groups.filter((g) => g.conf === conf).flatMap((g) => g.teams.filter((t) => !t.groupWinner));
    pool.sort((x, y) => y.w - x.w || x.l - y.l || y.diff - x.diff || y.pf - x.pf);
    pool.forEach((t, i) => { t.wildCard = i === 0; t.wcRank = i + 1; });
  }
  groups.sort((a, b) => a.conf.localeCompare(b.conf) || a.name.localeCompare(b.name));
  const ko = (re) => games.filter((g) => re.test(g.note)).sort((a, b) => String(a.date).localeCompare(String(b.date)));
  return {
    groups, groupPlayComplete: allComplete,
    knockout: { qf: ko(/NBA Cup - Quarterfinal/i), sf: ko(/NBA Cup - Semifinal/i), final: ko(/NBA Cup Championship|NBA Cup - Championship|NBA Cup Final/i)[0] || null },
  };
}

/* ------------------------------------------------------------------ Playoffs */
const ROUND = [[/^(East|West) 1st Round/i, 1, "First Round"], [/^(East|West) Semifinals/i, 2, "Conference Semifinals"], [/^(East|West) Finals/i, 3, "Conference Finals"], [/^NBA Finals/i, 4, "NBA Finals"]];
export const ROUND_NAMES = ["Play-In", "First Round", "Conference Semifinals", "Conference Finals", "NBA Finals"];

/** Real postseason: Play-In games + series (round, conference, wins, next game). */
export function postseasonFromGames(games) {
  const playIn = games.filter((g) => g.seasonType === 5 || /NBA Play-In/i.test(g.note)).sort((a, b) => String(a.date).localeCompare(String(b.date))).map((g) => {
    const m = /Play-In - (East|West) - (.+)$/i.exec(g.note) || [];
    return { ...g, conf: m[1] || "", label: (m[2] || "Play-In").replace(/ Place/g, ""), slot: /7th.*8th/i.test(g.note) ? "7v8" : /9th.*10th/i.test(g.note) ? "9v10" : /8th Seed/i.test(g.note) ? "8th" : "" };
  });
  const byKey = new Map();
  for (const g of games.filter((x) => x.seasonType === 3 || ROUND.some(([re]) => re.test(x.note)))) {
    const r = ROUND.find(([re]) => re.test(g.note)); if (!r) continue;
    const conf = r[1] === 4 ? "Finals" : (/^(East|West)/i.exec(g.note) || [])[1] || "";
    const ids = [g.home.abbr, g.away.abbr].sort();
    const key = `${r[1]}|${ids.join("-")}`;
    if (!byKey.has(key)) byKey.set(key, { round: r[1], roundName: r[2], conf, games: [] });
    byKey.get(key).games.push(g);
  }
  const series = [...byKey.values()].map((s) => {
    s.games.sort((a, b) => String(a.date).localeCompare(String(b.date)));
    const done = s.games.filter(isFinal), last = done.at(-1) || s.games[0];
    const teams = [s.games[0].home, s.games[0].away].map((t) => ({ abbr: t.abbr, id: t.id, name: t.name, logo: t.logo, wins: 0 }));
    for (const g of done) { const w = g.home.score > g.away.score ? g.home.abbr : g.away.abbr; teams.find((t) => t.abbr === w).wins++; }
    const winner = teams.find((t) => t.wins >= 4)?.abbr || null;
    const next = winner ? null : s.games.find((g) => g.state !== "post") || null;
    return { round: s.round, roundName: s.roundName, conf: s.conf, teams, winner, completed: !!winner, summary: last?.series?.summary || "", next: next ? { date: next.date, detail: next.detail, state: next.state, home: next.home.abbr } : null, gamesPlayed: done.length };
  }).sort((a, b) => a.round - b.round || a.conf.localeCompare(b.conf));
  return { playIn, series, started: playIn.length > 0 || series.length > 0 };
}

/** Seeds 1–10 per conference; with real Play-In results, 7 and 8 become the Play-In winners. */
export function seedsFor(conferences, playIn = []) {
  const out = {};
  for (const c of conferences || []) {
    const conf = /east/i.test(c.name || c.abbr) ? "East" : "West";
    const teams = [...c.teams].sort((a, b) => (a.seed ?? 99) - (b.seed ?? 99)).slice(0, 10).map((t, i) => ({ seed: i + 1, abbr: t.team.abbr, name: t.team.name || t.team.displayName, logo: t.team.logo, id: String(t.team.id || ""), w: t.wins, l: t.losses }));
    const pi = playIn.filter((g) => g.conf === conf && isFinal(g));
    const winOf = (slot) => { const g = pi.find((x) => x.slot === slot); return g ? (g.home.score > g.away.score ? g.home.abbr : g.away.abbr) : null; };
    const w78 = winOf("7v8"), w8 = winOf("8th"), done = !!w8;
    for (const t of teams) {
      if (t.abbr === w78) t.finalSeed = 7; else if (t.abbr === w8) t.finalSeed = 8;
      const inPI = t.seed >= 7 && pi.some((g) => g.home.abbr === t.abbr || g.away.abbr === t.abbr);
      t.playIn = !inPI ? "" : t.finalSeed ? `Won Play-In · #${t.finalSeed} seed` : done || (t.seed >= 9 && winOf("9v10") && winOf("9v10") !== t.abbr) ? "Out in Play-In" : "In Play-In";
    }
    out[conf] = teams;
  }
  return out;
}

/** Projected bracket from current seeds: Play-In (7v8, 9v10) and First Round (1v8, 4v5, 3v6, 2v7). */
export function projectedBracket(conferences) {
  const seeds = seedsFor(conferences);
  const conf = (k) => {
    const s = seeds[k] || []; const at = (n) => s[n - 1] || null;
    return {
      playIn: [{ label: "7 vs 8", a: at(7), b: at(8), note: "Winner is the 7 seed" }, { label: "9 vs 10", a: at(9), b: at(10), note: "Winner plays the 7v8 loser for the 8 seed" }],
      firstRound: [[at(1), { tbd: "Play-In #8", seed: 8 }], [at(4), at(5)], [at(3), at(6)], [at(2), { tbd: "Play-In #7", seed: 7 }]],
    };
  };
  return { East: conf("East"), West: conf("West"), seeds };
}
