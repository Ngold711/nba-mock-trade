// Build niche_seasons.json for NBA Niche: every season-by-team row for every NBA/BAA player, plus the team that drafted him.
// Two-part prompts ("Played for the 76ers in the 2000s", "Won a title with the Celtics") are checked against these rows, so both
// parts must be true in the same season. Source: sumitrodatta/bball-reference-datasets (Basketball-Reference-derived), cached in
// scripts/.cache/ by build-player-facts.ts. Current rosters are then checked against ESPN's team rosters; a player ESPN lists on a
// team the season files don't have yet (a recent trade or signing) gets that team added for the current season.
// Run: node scripts/build-niche.mjs [--refresh] [--no-espn]   (--refresh re-downloads the season files)
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";

const ROOT = new URL("../", import.meta.url), CACHE = new URL("./.cache/", import.meta.url);
function parse(text) {
  const rows = []; let row = [], cur = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; continue; }
    if (c === '"') q = true; else if (c === ",") { row.push(cur); cur = ""; } else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; row.push(cur); rows.push(row); row = []; cur = ""; } else cur += c;
  }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  const [h, ...rest] = rows.filter((r) => r.length > 1);
  return rest.map((r) => Object.fromEntries(h.map((k, i) => [k, r[i] ?? ""])));
}
const BASE = "https://raw.githubusercontent.com/sumitrodatta/bball-reference-datasets/master/Data/";
const SRC = { "player_totals.csv": "Player Totals", "player_per_game.csv": "Player Per Game", "draft_pick_history.csv": "Draft Pick History", "all-star_selections.csv": "All-Star Selections",
  "player_award_shares.csv": "Player Award Shares", "end_of_season_teams.csv": "End of Season Teams" };
mkdirSync(CACHE, { recursive: true });
for (const [f, name] of Object.entries(SRC)) {
  if (existsSync(new URL(f, CACHE)) && !process.argv.includes("--refresh")) continue;
  const r = await fetch(BASE + encodeURIComponent(name) + ".csv"); if (!r.ok) throw new Error(`${name}: HTTP ${r.status}`);
  writeFileSync(new URL(f, CACHE), await r.text());
}
const csv = (n) => parse(readFileSync(new URL(n, CACHE), "utf8"));
const num = (v) => (v === "" || v === "NA" ? 0 : Number(v) || 0);
const FR = { ATL: "ATL", STL: "ATL", MLH: "ATL", TRI: "ATL", BOS: "BOS", BRK: "BKN", NJN: "BKN", NYN: "BKN", CHA: "CHA", CHO: "CHA", CHH: "CHA", CHI: "CHI",
  CLE: "CLE", DAL: "DAL", DEN: "DEN", DET: "DET", FTW: "DET", GSW: "GSW", SFW: "GSW", PHW: "GSW", HOU: "HOU", SDR: "HOU", IND: "IND",
  LAC: "LAC", SDC: "LAC", BUF: "LAC", LAL: "LAL", MNL: "LAL", MEM: "MEM", VAN: "MEM", MIA: "MIA", MIL: "MIL", MIN: "MIN",
  NOP: "NOP", NOH: "NOP", NOK: "NOP", NYK: "NYK", OKC: "OKC", SEA: "OKC", ORL: "ORL", PHI: "PHI", SYR: "PHI", PHO: "PHX", POR: "POR",
  SAC: "SAC", KCK: "SAC", KCO: "SAC", CIN: "SAC", ROC: "SAC", SAS: "SAS", TOR: "TOR", UTA: "UTA", NOJ: "UTA",
  WAS: "WAS", WSB: "WAS", CAP: "WAS", BAL: "WAS", CHZ: "WAS", CHP: "WAS" };
const NBA = (lg) => lg === "NBA" || lg === "BAA";

const facts = JSON.parse(readFileSync(new URL("player_facts.json", ROOT), "utf8"));
const known = new Set(facts.players.map((p) => p.id));
const pg = new Map(csv("player_per_game.csv").map((r) => [`${r.player_id}|${r.season}|${r.team}`, r]));
const S = {};                                  // id -> [[seasonEnd, team, g, ppg, rpg, apg, spg, bpg]]
for (const r of csv("player_totals.csv")) {
  if (!NBA(r.lg) || !known.has(r.player_id)) continue;
  const fr = FR[r.team]; if (!fr) continue;    // skips TOT / 2TM / 3TM combined rows and non-NBA teams
  const p = pg.get(`${r.player_id}|${r.season}|${r.team}`) || {};
  (S[r.player_id] ||= []).push([num(r.season), fr, num(r.g), num(p.pts_per_game), num(p.trb_per_game), num(p.ast_per_game), num(p.stl_per_game), num(p.blk_per_game), r.team]);
}
const DT = {};                                 // id -> [franchise, draft year, overall pick, round] (first NBA/BAA selection)
for (const r of csv("draft_pick_history.csv").sort((a, b) => num(a.season) - num(b.season))) {
  if (!NBA(r.lg) || !known.has(r.player_id) || DT[r.player_id]) continue;
  DT[r.player_id] = [FR[r.tm] || null, num(r.season), num(r.overall_pick), num(r.round), r.tm];
}
const AS = {};                                 // id -> All-Star season end years
for (const r of csv("all-star_selections.csv")) if (NBA(r.lg) && known.has(r.player_id)) (AS[r.player_id] ||= []).push(num(r.season));
for (const id in AS) AS[id] = [...new Set(AS[id])].sort((a, b) => a - b);
const AW = {};                                 // id -> { mvp|dpoy|roy|smoy|mip|anba|adef: [season end years] }
const addAw = (id, k, y) => { ((AW[id] ||= {})[k] ||= []).includes(y) || AW[id][k].push(y); };
const AWK = { "nba mvp": "mvp", "nba dpoy": "dpoy", "nba roy": "roy", "baa roy": "roy", "nba smoy": "smoy", "nba mip": "mip" };
for (const r of csv("player_award_shares.csv")) if (r.winner === "TRUE" && AWK[r.award] && known.has(r.player_id)) addAw(r.player_id, AWK[r.award], num(r.season));
for (const r of csv("end_of_season_teams.csv")) if (NBA(r.lg) && known.has(r.player_id)) { const k = /^All-(NBA|BAA)$/.test(r.type) ? "anba" : r.type === "All-Defense" ? "adef" : null; if (k) addAw(r.player_id, k, num(r.season)); }
const LATEST = facts.latestSeason;
const espnFix = [];
if (!process.argv.includes("--no-espn")) {      // current rosters: ESPN is the authority for who is on which team right now
  const ESPN = { GS: "GSW", NO: "NOP", NY: "NYK", SA: "SAS", UTAH: "UTA", WSH: "WAS" };
  const fold = (s) => String(s).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z]/g, "");
  const byEspn = new Map(facts.players.filter((p) => p.espn).map((p) => [String(p.espn), p.id]));
  const byName = new Map(); for (const p of facts.players) if (p.act) byName.set(fold(p.n), p.id);
  const teams = (await (await fetch("https://site.api.espn.com/apis/site/v2/sports/basketball/nba/teams")).json()).sports[0].leagues[0].teams.map((t) => t.team);
  for (const t of teams) {
    const code = ESPN[t.abbreviation] || t.abbreviation;
    const j = await (await fetch(`https://site.api.espn.com/apis/site/v2/sports/basketball/nba/teams/${t.id}/roster`)).json();
    for (const a of j.athletes || []) {
      const id = byEspn.get(String(a.id)) || byName.get(fold(a.displayName)); if (!id) continue;
      const rows = (S[id] ||= []);
      if (!rows.some((r) => r[0] === LATEST && r[1] === code)) { rows.push([LATEST, code, 0, 0, 0, 0, 0, 0, { BKN: "BRK", CHA: "CHO", PHX: "PHO" }[code] || code]); espnFix.push(`${a.displayName} → ${code}`); }
    }
  }
}
for (const id in S) S[id].sort((a, b) => a[0] - b[0]);
const out = { version: 1, builtAt: new Date().toISOString(), latestSeason: LATEST, fields: ["seasonEnd", "franchise", "g", "ppg", "rpg", "apg", "spg", "bpg", "bbrefTeam"],
  source: "Basketball-Reference season rows (sumitrodatta/bball-reference-datasets); current rosters checked against ESPN", espnAdded: espnFix, seasons: S, draft: DT, allStar: AS, awards: AW };
const file = new URL("niche_seasons.json", ROOT), same = (() => { try { const o = JSON.parse(readFileSync(file, "utf8")); return JSON.stringify([o.seasons, o.draft, o.allStar, o.awards]) === JSON.stringify([S, DT, AS, AW]); } catch { return false; } })();
if (same) console.log("niche_seasons.json unchanged");
else writeFileSync(file, JSON.stringify(out));
console.log(`players ${Object.keys(S).length}, drafted-by ${Object.keys(DT).length}, ESPN roster additions ${espnFix.length}`, espnFix.slice(0, 40));
