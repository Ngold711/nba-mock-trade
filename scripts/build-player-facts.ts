// Build player_facts.json: per-player NBA/BAA facts for the Arcade trivia games (HoopGrids, Deep Bench) and the
// Almanac: franchise stints (mapped to today's 30 franchises), career totals, season bests, awards, All-Star /
// All-NBA / All-Defensive selections, championships, draft slot, college and decades.
//
// Source: sumitrodatta/bball-reference-datasets (Basketball-Reference-derived open data, updated through the current
// season), cached in scripts/.cache/. Champions and Finals MVPs come from nba_history.json.
// Run: node --experimental-strip-types scripts/build-player-facts.ts [--refresh]
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";

const ROOT = new URL("../", import.meta.url), CACHE = new URL("./.cache/", import.meta.url);
const BASE = "https://raw.githubusercontent.com/sumitrodatta/bball-reference-datasets/master/Data/";
const FILES = { totals: "Player Totals", perGame: "Player Per Game", awards: "Player Award Shares", allstar: "All-Star Selections", eos: "End of Season Teams",
  draft: "Draft Pick History", teams: "Team Summaries", career: "Player Career Info" } as const;

async function csvFile(key: keyof typeof FILES): Promise<Record<string, string>[]> {
  mkdirSync(CACHE, { recursive: true });
  const name = FILES[key], local = new URL(`${name.toLowerCase().replace(/ /g, "_")}.csv`, CACHE);
  if (!existsSync(local) || process.argv.includes("--refresh")) {
    const r = await fetch(BASE + encodeURIComponent(name) + ".csv", { headers: { "user-agent": "Hooptrax/1.0 (player facts build)" } });
    if (!r.ok) throw new Error(`${name}: HTTP ${r.status}`);
    writeFileSync(local, await r.text());
  }
  return parse(readFileSync(local, "utf8"));
}
function parse(text: string): Record<string, string>[] {
  const rows: string[][] = []; let row: string[] = [], cur = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; continue; }
    if (c === '"') q = true; else if (c === ",") { row.push(cur); cur = ""; } else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; row.push(cur); rows.push(row); row = []; cur = ""; } else cur += c;
  }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  const [h, ...rest] = rows.filter((r) => r.length > 1);
  return rest.map((r) => Object.fromEntries(h.map((k, i) => [k, r[i] ?? ""])));
}
const num = (v: string) => (v === "" || v === "NA" ? 0 : Number(v) || 0);

/** Basketball-Reference team abbreviations → today's franchise (NBA history convention: Charlotte keeps 1988–2002). */
export const FRANCHISE: Record<string, string> = {
  ATL: "ATL", STL: "ATL", MLH: "ATL", TRI: "ATL", BOS: "BOS", BRK: "BKN", NJN: "BKN", NYN: "BKN", CHA: "CHA", CHO: "CHA", CHH: "CHA", CHI: "CHI",
  CLE: "CLE", DAL: "DAL", DEN: "DEN", DET: "DET", FTW: "DET", GSW: "GSW", SFW: "GSW", PHW: "GSW", HOU: "HOU", SDR: "HOU", IND: "IND",
  LAC: "LAC", SDC: "LAC", BUF: "LAC", LAL: "LAL", MNL: "LAL", MEM: "MEM", VAN: "MEM", MIA: "MIA", MIL: "MIL", MIN: "MIN",
  NOP: "NOP", NOH: "NOP", NOK: "NOP", NYK: "NYK", OKC: "OKC", SEA: "OKC", ORL: "ORL", PHI: "PHI", SYR: "PHI", PHO: "PHX", POR: "POR",
  SAC: "SAC", KCK: "SAC", KCO: "SAC", CIN: "SAC", ROC: "SAC", SAS: "SAS", TOR: "TOR", UTA: "UTA", NOJ: "UTA",
  WAS: "WAS", WSB: "WAS", CAP: "WAS", BAL: "WAS", CHZ: "WAS", CHP: "WAS",
};

const [totals, perGame, awards, allstar, eos, draft, teams, career] = await Promise.all((Object.keys(FILES) as (keyof typeof FILES)[]).map(csvFile));
const NBA = (lg: string) => lg === "NBA" || lg === "BAA";
const history = JSON.parse(readFileSync(new URL("nba_history.json", ROOT), "utf8"));
const allIdx = JSON.parse(readFileSync(new URL("all_players.json", ROOT), "utf8"));
const AI = (k: string) => allIdx.fields.indexOf(k);
const ids = new Map<string, { nba: number | null; espn: string | null }>(allIdx.players.map((r: unknown[]) => [r[AI("id")], { nba: r[AI("nba")], espn: r[AI("espn")] }]));
const LATEST = Math.max(...totals.map((r) => num(r.season)));

type P = { id: string; n: string; f: number; t: number; tm: Record<string, number>; g: number; pts: number; trb: number; ast: number; stl: number; blk: number; x3p: number; x3pa: number;
  ppg: number; rpg: number; apg: number; bpg: number; spg: number; c5: number; aw: Record<string, number>; dp: number | null; dr: number | null; col: string; act: number; dec: number[];
  sp: (string | number)[][]; nba: number | null; espn: string | null };
const P = new Map<string, P>();
const get = (id: string, name: string): P => {
  let p = P.get(id);
  if (!p) P.set(id, p = { id, n: name, f: 9999, t: 0, tm: {}, g: 0, pts: 0, trb: 0, ast: 0, stl: 0, blk: 0, x3p: 0, x3pa: 0, ppg: 0, rpg: 0, apg: 0, bpg: 0, spg: 0, c5: 0, aw: {}, dp: null, dr: null, col: "", act: 0, dec: [], sp: [],
    nba: ids.get(id)?.nba ?? null, espn: ids.get(id)?.espn ?? null });
  return p;
};

// seasons: totals (career sums use the "2TM/3TM" combined row when a player was traded), franchise stints from the per-team rows
const bySeason = new Map<string, Record<string, string>[]>();
for (const r of totals) if (NBA(r.lg)) { const k = `${r.player_id}|${r.season}`; (bySeason.get(k) || bySeason.set(k, []).get(k)!).push(r); }
const pg = new Map(perGame.filter((r) => NBA(r.lg)).map((r) => [`${r.player_id}|${r.season}|${r.team}`, r]));
for (const [k, rows] of bySeason) {
  const [id, s] = k.split("|"); const season = num(s);
  const p = get(id, rows[0].player);
  const combined = rows.find((r) => /^\dTM$|^TOT$/.test(r.team)) || rows[0];
  p.f = Math.min(p.f, season); p.t = Math.max(p.t, season);
  p.g += num(combined.g); p.pts += num(combined.pts); p.trb += num(combined.trb); p.ast += num(combined.ast); p.stl += num(combined.stl); p.blk += num(combined.blk); p.x3p += num(combined.x3p); p.x3pa += num(combined.x3pa);
  const dec = Math.floor((season - 1) / 10) * 10; if (!p.dec.includes(dec)) p.dec.push(dec);           // 1989–90 counts as the 1980s and 1990s
  const dec2 = Math.floor(season / 10) * 10; if (!p.dec.includes(dec2)) p.dec.push(dec2);
  if (season === LATEST) p.act = 1;
  const g = num(combined.g), gm = combined;
  if (g >= 40) {                                                     // season bests: qualifying seasons only
    const per = pg.get(`${id}|${s}|${combined.team}`);
    if (per) { p.ppg = Math.max(p.ppg, num(per.pts_per_game)); p.rpg = Math.max(p.rpg, num(per.trb_per_game)); p.apg = Math.max(p.apg, num(per.ast_per_game)); p.bpg = Math.max(p.bpg, num(per.blk_per_game)); p.spg = Math.max(p.spg, num(per.stl_per_game)); }
    if (num(gm.fg_percent) >= 0.5 && num(gm.x3p_percent) >= 0.4 && num(gm.ft_percent) >= 0.9 && num(gm.fga) >= 300 && num(gm.x3pa) >= 82 && num(gm.fta) >= 125) p.c5 = 1;
  }
  for (const r of rows) {
    const fr = FRANCHISE[r.team]; if (!fr) continue;
    p.tm[fr] = (p.tm[fr] || 0) + 1;                                  // seasons with the franchise
    const per = pg.get(`${id}|${s}|${r.team}`);
    if (num(r.g) >= 10) p.sp.push([season, fr, num(r.g), +num(per?.pts_per_game).toFixed(1), +num(per?.trb_per_game).toFixed(1), +num(per?.ast_per_game).toFixed(1), +num(per?.blk_per_game).toFixed(1), +num(per?.stl_per_game).toFixed(1), num(r.x3p)]);
  }
}
// awards (NBA winners), All-Star, All-NBA / All-Defensive
const AW: Record<string, string> = { "nba mvp": "mvp", "nba dpoy": "dpoy", "nba roy": "roy", "nba smoy": "smoy", "nba mip": "mip", "baa roy": "roy" };
for (const r of awards) if (r.winner === "TRUE" && AW[r.award] && P.has(r.player_id)) { const p = P.get(r.player_id)!; p.aw[AW[r.award]] = (p.aw[AW[r.award]] || 0) + 1; }
for (const r of allstar) if (NBA(r.lg) && P.has(r.player_id)) { const p = P.get(r.player_id)!; p.aw.as = (p.aw.as || 0) + 1; }
for (const r of eos) if (P.has(r.player_id)) { const k = r.type === "All-NBA" || r.type === "All-BAA" ? "anba" : r.type === "All-Defense" ? "adef" : null; if (k) { const p = P.get(r.player_id)!; p.aw[k] = (p.aw[k] || 0) + 1; } }
// draft (first NBA/BAA selection) and college
for (const r of [...draft].sort((a, b) => num(a.season) - num(b.season))) {
  const p = P.get(r.player_id); if (!p || p.dp != null) continue;
  p.dp = num(r.overall_pick) || null; p.dr = num(r.round) || null; if (r.college && r.college !== "NA") p.col = r.college;
}
for (const r of career) { const p = P.get(r.player_id); if (p && !p.col && r.colleges && r.colleges !== "NA") p.col = r.colleges; }
// champions (team name + year → franchise) and Finals MVPs, from nba_history.json
const teamAbbr = new Map(teams.filter((r) => NBA(r.lg)).map((r) => [`${r.season}|${r.team.replace(/\*$/, "")}`, r.abbreviation]));
let champs = 0, fmvps = 0;
for (const c of history.champions || []) {
  const ab = teamAbbr.get(`${c.year}|${c.champion}`);
  const fr = c.code || (ab ? FRANCHISE[ab] : null);
  if (!fr && !ab) continue;
  for (const p of P.values()) if ((bySeason.get(`${p.id}|${c.year}`) || []).some((r) => (fr && FRANCHISE[r.team] === fr) || (ab && r.team === ab))) { p.aw.champ = (p.aw.champ || 0) + 1; champs++; }
  if (c.fmvp) { const cands = [...P.values()].filter((p) => p.n === c.fmvp && p.f <= c.year && p.t >= c.year); if (cands.length === 1) { cands[0].aw.fmvp = (cands[0].aw.fmvp || 0) + 1; fmvps++; } }
}
const players = [...P.values()].filter((p) => p.g > 0).map((p) => ({ ...p, f: p.f - 1, dec: p.dec.sort() }));    // f = first season's start year
const out = { version: 1, builtAt: new Date().toISOString(), latestSeason: LATEST, source: "sumitrodatta/bball-reference-datasets (Basketball-Reference-derived open data); champions + Finals MVPs from nba_history.json",
  note: "NBA/BAA only. Season bests need 40+ games. 50/40/90 needs 300 FGA, 82 3PA, 125 FTA. sp rows: [seasonEndYear, franchise, g, ppg, rpg, apg, bpg, spg, 3pm].",
  count: players.length, players };
writeFileSync(new URL("player_facts.json", ROOT), JSON.stringify(out));
console.log(`player_facts.json: ${players.length} players through ${LATEST} | champion-seasons ${champs} | FMVPs ${fmvps} | 50/40/90 ${players.filter((p) => p.c5).length} | active ${players.filter((p) => p.act).length} | MB ${(JSON.stringify(out).length / 1e6).toFixed(2)}`);
