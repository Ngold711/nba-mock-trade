// NBA Mount Rushmore: every player who played for a franchise, with stats, years and accolades earned *with that team*.
// Built from the bundled player_facts.json (per-season team rows, mirrored to Postgres as nba_players),
// all_players.json (positions) and nba_history.json (champions, Finals MVPs, season awards, retired numbers).
// Franchise codes follow the current team: Seattle SuperSonics seasons count for OKC, Minneapolis Lakers for LAL, etc.

export const TEAMS = {
  ATL: ["Atlanta Hawks", "#C8102E", "#FDB927"], BOS: ["Boston Celtics", "#007A33", "#BA9653"], BKN: ["Brooklyn Nets", "#000000", "#A1A1A4"],
  CHA: ["Charlotte Hornets", "#1D1160", "#00788C"], CHI: ["Chicago Bulls", "#CE1141", "#000000"], CLE: ["Cleveland Cavaliers", "#860038", "#FDBB30"],
  DAL: ["Dallas Mavericks", "#00538C", "#B8C4CA"], DEN: ["Denver Nuggets", "#0E2240", "#FEC524"], DET: ["Detroit Pistons", "#C8102E", "#1D42BA"],
  GSW: ["Golden State Warriors", "#1D428A", "#FFC72C"], HOU: ["Houston Rockets", "#CE1141", "#C4CED4"], IND: ["Indiana Pacers", "#002D62", "#FDBB30"],
  LAC: ["LA Clippers", "#C8102E", "#1D428A"], LAL: ["Los Angeles Lakers", "#552583", "#FDB927"], MEM: ["Memphis Grizzlies", "#5D76A9", "#12173F"],
  MIA: ["Miami Heat", "#98002E", "#F9A01B"], MIL: ["Milwaukee Bucks", "#00471B", "#EEE1C6"], MIN: ["Minnesota Timberwolves", "#0C2340", "#78BE20"],
  NOP: ["New Orleans Pelicans", "#0C2340", "#C8102E"], NYK: ["New York Knicks", "#006BB6", "#F58426"], OKC: ["Oklahoma City Thunder", "#007AC1", "#EF3B24"],
  ORL: ["Orlando Magic", "#0077C0", "#C4CED4"], PHI: ["Philadelphia 76ers", "#006BB6", "#ED174C"], PHX: ["Phoenix Suns", "#1D1160", "#E56020"],
  POR: ["Portland Trail Blazers", "#E03A3E", "#000000"], SAC: ["Sacramento Kings", "#5A2D81", "#63727A"], SAS: ["San Antonio Spurs", "#C4CED4", "#000000"],
  TOR: ["Toronto Raptors", "#CE1141", "#000000"], UTA: ["Utah Jazz", "#002B5C", "#F9A01B"], WAS: ["Washington Wizards", "#002B5C", "#E31837"],
};

const fold = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9 ]+/g, "").trim();
const AWARD_KEYS = [["mvp", "MVP"], ["dpoy", "DPOY"], ["roy", "ROY"], ["smoy", "6MOY"], ["mip", "MIP"]];

/** Season end years → "1984–1993, 1994–1998" (each run shown as first season's start year – last season's end year). */
export function yearRuns(ends) {
  const ys = [...new Set(ends)].sort((a, b) => a - b), runs = [];
  for (const y of ys) { const r = runs.at(-1); if (r && y === r[1] + 1) r[1] = y; else runs.push([y, y]); }
  return runs.map(([a, b]) => `${a - 1}–${b}`).join(", ");
}

/** Index the history file once: awards by folded name, titles by team, Finals MVPs, retired numbers. */
export function historyIndex(h) {
  const awards = new Map();            // fold(name) -> [{key, label, year, team}]
  for (const [k, label] of AWARD_KEYS) for (const a of h?.awards?.[k] || []) {
    const n = fold(a.name); if (!n) continue;
    if (!awards.has(n)) awards.set(n, []);
    awards.get(n).push({ key: k, label, year: a.year, team: a.team || "" });
  }
  const titles = new Map(), fmvp = new Map();
  for (const c of h?.champions || []) {
    if (!titles.has(c.code)) titles.set(c.code, new Set());
    titles.get(c.code).add(c.year);
    if (c.fmvp) fmvp.set(`${c.code}:${c.year}`, fold(c.fmvp));
  }
  const retired = new Map();           // `${team}:${fold(name)}` -> number
  for (const [code, f] of Object.entries(h?.franchises || {})) for (const r of f.retired || []) retired.set(`${code}:${fold(r.name)}`, r.num);
  return { awards, titles, fmvp, retired };
}

/** Every player who played for `team`, with franchise-only stats and accolades. */
export function franchiseRoster(players, posById, hx, team) {
  const out = [];
  for (const p of players) {
    if (!p.tm?.[team]) continue;
    const rows = (p.sp || []).filter((s) => s[1] === team);
    if (!rows.length) continue;
    const g = rows.reduce((t, s) => t + (s[2] || 0), 0);
    const tot = (i) => rows.reduce((t, s) => t + (s[i] || 0) * (s[2] || 0), 0);
    const per = (i) => (g ? Math.round((tot(i) / g) * 10) / 10 : 0);
    const ends = rows.map((s) => s[0]), years = new Set(ends);
    const n = fold(p.n);
    const titleYears = [...(hx.titles.get(team) || [])].filter((y) => years.has(y)).sort((a, b) => a - b);
    const fmvps = titleYears.filter((y) => hx.fmvp.get(`${team}:${y}`) === n);
    const aw = {};
    for (const a of hx.awards.get(n) || []) {
      if (!years.has(a.year) || (a.team && a.team !== team)) continue;
      aw[a.key] = (aw[a.key] || 0) + 1;
    }
    const acc = [];
    if (aw.mvp) acc.push(`${aw.mvp > 1 ? `${aw.mvp}× ` : ""}MVP`);
    if (titleYears.length) acc.push(`${titleYears.length > 1 ? `${titleYears.length}× ` : ""}Champion`);
    if (fmvps.length) acc.push(`${fmvps.length > 1 ? `${fmvps.length}× ` : ""}Finals MVP`);
    for (const [k, label] of AWARD_KEYS.slice(1)) if (aw[k]) acc.push(`${aw[k] > 1 ? `${aw[k]}× ` : ""}${label}`);
    const num = hx.retired.get(`${team}:${n}`);
    if (num) acc.push(`#${num} retired`);
    const score = (aw.mvp || 0) * 10 + fmvps.length * 6 + titleYears.length * 3 + (aw.dpoy || 0) * 4 + (aw.roy || 0) + (aw.smoy || 0) + (aw.mip || 0) + (num ? 5 : 0);
    out.push({
      id: p.id, name: p.n, pos: posById.get(p.id) || "", years: yearRuns(ends), seasons: years.size, first: Math.min(...ends) - 1, last: Math.max(...ends),
      g, ppg: per(3), rpg: per(4), apg: per(5), pts: Math.round(tot(3)), acc, score, nba: p.nba || null, espn: p.espn || null, act: p.act ? 1 : 0,
    });
  }
  // Default order: accolades with the team, then total points with the team.
  return out.sort((a, b) => b.score - a.score || b.pts - a.pts);
}

/** Position bucket from Basketball-Reference style positions ("G", "G-F", "F-C", "C"). */
export function posGroups(pos) {
  const s = String(pos || "").toUpperCase(), set = new Set();
  if (/G/.test(s)) set.add("G");
  if (/F/.test(s)) set.add("F");
  if (/C/.test(s)) set.add("C");
  return [...set];
}

/* ---------- By Position: the whole league, careers across every team ---------- */
export const POSITIONS = { PG: "Point Guards", SG: "Shooting Guards", SF: "Small Forwards", PF: "Power Forwards", C: "Centers" };
const BROAD = { G: ["PG", "SG"], F: ["SF", "PF"], C: ["C"] };
/** Detailed positions for a player: Wikidata's (positions.json) when known, else expanded from the G / F / C bucket. */
export function detailedPos(id, broad, detail) {
  if (detail?.[id]?.length) return { list: detail[id], exact: true };
  const set = new Set(); for (const g of posGroups(broad)) for (const x of BROAD[g]) set.add(x);
  return { list: ["PG", "SG", "SF", "PF", "C"].filter((x) => set.has(x)), exact: false };
}
const times = (n, label) => (n ? `${n > 1 ? `${n}× ` : ""}${label}` : null);
/** Every player who played `pos` (PG / SG / SF / PF / C), with career stats and career accolades. */
export function positionRoster(players, posById, detail, pos) {
  const out = [];
  for (const p of players) {
    const broad = posById.get(p.id) || "", dp = detailedPos(p.id, broad, detail);
    if (!dp.list.includes(pos) || !(p.g >= 1)) continue;
    // main position: Wikidata lists every position a player was credited with (LeBron: PG/SF/PF), so the ones that
    // match his first Basketball-Reference listing (F-G → forward) rank first; the rest are "also played"
    const main = BROAD[String(broad)[0]] || [], prim = dp.list.filter((x) => main.includes(x)), primary = (prim.length ? prim : dp.list).includes(pos);
    const a = p.aw || {};
    const acc = [times(a.mvp, "MVP"), times(a.champ, "Champion"), times(a.fmvp, "Finals MVP"), times(a.dpoy, "DPOY"), times(a.as, "All-Star"), times(a.anba, "All-NBA"),
      times(a.adef, "All-Defensive"), times(a.roy, "ROY"), times(a.smoy, "6MOY"), times(a.mip, "MIP")].filter(Boolean);
    const score = (a.mvp || 0) * 10 + (a.fmvp || 0) * 6 + (a.champ || 0) * 3 + (a.dpoy || 0) * 4 + (a.as || 0) * 1.5 + (a.anba || 0) * 2 + (a.adef || 0) * 0.5 + (a.roy || 0) + (a.smoy || 0) + (a.mip || 0) + (p.pts || 0) / 4000;
    out.push({
      id: p.id, name: p.n, pos: dp.exact ? dp.list.join("/") : broad, main: primary ? 1 : 0, years: `${p.f}–${p.t}`, seasons: Math.max(1, (p.t || 0) - (p.f || 0)),
      teams: Object.entries(p.tm || {}).sort((x, y) => y[1] - x[1]).map(([t]) => t).slice(0, 4),
      g: p.g, ppg: p.ppg || 0, rpg: p.rpg || 0, apg: p.apg || 0, pts: p.pts || 0, acc, score: Math.round(score * 10) / 10, nba: p.nba || null, espn: p.espn || null, act: p.act ? 1 : 0,
    });
  }
  return out.sort((x, y) => y.main - x.main || y.score - x.score || y.pts - x.pts);
}
