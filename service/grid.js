// HoopGrids-style 3×3 NBA grid. Pure: player facts (player_facts.json rows) in, grids and verdicts out.
// Every grid is validated server-side: each of the 9 cells has at least MIN_ANSWERS valid players.
export const MIN_ANSWERS = 3;
const TEAMS = { ATL: "Hawks", BOS: "Celtics", BKN: "Nets", CHA: "Hornets", CHI: "Bulls", CLE: "Cavaliers", DAL: "Mavericks", DEN: "Nuggets", DET: "Pistons", GSW: "Warriors",
  HOU: "Rockets", IND: "Pacers", LAC: "Clippers", LAL: "Lakers", MEM: "Grizzlies", MIA: "Heat", MIL: "Bucks", MIN: "Timberwolves", NOP: "Pelicans", NYK: "Knicks",
  OKC: "Thunder", ORL: "Magic", PHI: "76ers", PHX: "Suns", POR: "Trail Blazers", SAC: "Kings", SAS: "Spurs", TOR: "Raptors", UTA: "Jazz", WAS: "Wizards" };
const colleges = (p) => String(p.col || "").split(/,\s*/).map((c) => c.trim().toLowerCase());
const COLLEGE = { kentucky: ["kentucky", "university of kentucky"], duke: ["duke", "duke university"], unc: ["unc", "north carolina", "university of north carolina"], ucla: ["ucla"],
  kansas: ["kansas", "university of kansas"], villanova: ["villanova"], arizona: ["arizona", "university of arizona"], texas: ["texas", "university of texas at austin", "university of texas"] };
const aw = (k, n = 1) => (p) => (p.aw?.[k] || 0) >= n;

/** The category pool: { id, label, group, test(player) }. Franchise stints count seasons (BAA/NBA) under today's franchise. */
export const CATEGORIES = [
  ...Object.entries(TEAMS).map(([code, name]) => ({ id: `team:${code}`, label: name, group: "team", team: code, test: (p) => (p.tm?.[code] || 0) > 0 })),
  { id: "ten5", label: "5+ Seasons with One Team", group: "tenure", test: (p) => Object.values(p.tm || {}).some((n) => n >= 5) },
  { id: "ten10", label: "10+ Seasons with One Team", group: "tenure", test: (p) => Object.values(p.tm || {}).some((n) => n >= 10) },
  { id: "fr5", label: "Played for 5+ Franchises", group: "tenure", test: (p) => Object.keys(p.tm || {}).length >= 5 },
  { id: "fr1", label: "Only 1 Franchise (Career)", group: "tenure", test: (p) => Object.keys(p.tm || {}).length === 1 && p.g >= 100 },
  { id: "d1980", label: "Played in the 1980s", group: "era", test: (p) => p.dec?.includes(1980) },
  { id: "d1990", label: "Played in the 1990s", group: "era", test: (p) => p.dec?.includes(1990) },
  { id: "d2000", label: "Played in the 2000s", group: "era", test: (p) => p.dec?.includes(2000) },
  { id: "d2010", label: "Played in the 2010s", group: "era", test: (p) => p.dec?.includes(2010) },
  { id: "act", label: "Active in 2026–27", group: "era", test: (p) => !!p.act },
  { id: "lt500", label: "< 500 Career Games", group: "stat", test: (p) => p.g < 500 && p.g >= 1 },
  { id: "g1000", label: "1,000+ Career Games", group: "stat", test: (p) => p.g >= 1000 },
  { id: "pts20k", label: "20,000+ Career Points", group: "stat", test: (p) => p.pts >= 20000 },
  { id: "reb10k", label: "10,000+ Career Rebounds", group: "stat", test: (p) => p.trb >= 10000 },
  { id: "ast5k", label: "5,000+ Career Assists", group: "stat", test: (p) => p.ast >= 5000 },
  { id: "tpm2k", label: "2,000+ Career 3PM", group: "stat", test: (p) => p.x3p >= 2000 },
  { id: "ppg20", label: "20+ PPG Season", group: "stat", test: (p) => p.ppg >= 20 },
  { id: "ppg25", label: "25+ PPG Season", group: "stat", test: (p) => p.ppg >= 25 },
  { id: "rpg10", label: "10+ RPG Season", group: "stat", test: (p) => p.rpg >= 10 },
  { id: "apg10", label: "10+ APG Season", group: "stat", test: (p) => p.apg >= 10 },
  { id: "bpg2", label: "2+ BPG Season", group: "stat", test: (p) => p.bpg >= 2 },
  { id: "spg2", label: "2+ SPG Season", group: "stat", test: (p) => p.spg >= 2 },
  { id: "c5", label: "50/40/90 Club", group: "stat", test: (p) => !!p.c5 },
  { id: "tp40", label: "40%+ Career 3P% (500+ 3PA)", group: "stat", test: (p) => p.x3pa >= 500 && p.x3p / p.x3pa >= 0.4 },
  { id: "champ", label: "NBA Champion", group: "award", test: aw("champ") },
  { id: "mvp", label: "MVP", group: "award", test: aw("mvp") },
  { id: "fmvp", label: "Finals MVP", group: "award", test: aw("fmvp") },
  { id: "dpoy", label: "Defensive Player of the Year", group: "award", test: aw("dpoy") },
  { id: "roy", label: "Rookie of the Year", group: "award", test: aw("roy") },
  { id: "smoy", label: "Sixth Man of the Year", group: "award", test: aw("smoy") },
  { id: "mip", label: "Most Improved Player", group: "award", test: aw("mip") },
  { id: "as", label: "All-Star", group: "award", test: aw("as") },
  { id: "anba", label: "All-NBA", group: "award", test: aw("anba") },
  { id: "adef", label: "All-Defensive", group: "award", test: aw("adef") },
  { id: "pick1", label: "#1 Overall Pick", group: "draft", test: (p) => p.dp === 1 },
  { id: "top5", label: "Top-5 Draft Pick", group: "draft", test: (p) => p.dp != null && p.dp <= 5 },
  { id: "lottery", label: "Lottery Pick (Top 14, 1985+)", group: "draft", test: (p) => p.dp != null && p.dp <= 14 && p.f >= 1985 },
  { id: "round2", label: "2nd Round Pick", group: "draft", test: (p) => p.dr === 2 },
  { id: "undrafted", label: "Undrafted", group: "draft", test: (p) => p.dp == null && p.f >= 1950 },
  ...Object.entries({ kentucky: "Kentucky", duke: "Duke", unc: "UNC", ucla: "UCLA", kansas: "Kansas", villanova: "Villanova", arizona: "Arizona", texas: "Texas" })
    .map(([k, label]) => ({ id: `col:${k}`, label, group: "college", test: (p) => colleges(p).some((c) => COLLEGE[k].includes(c)) })),
];
export const CAT = Object.fromEntries(CATEGORIES.map((c) => [c.id, c]));

/** Deterministic RNG from a string seed (mulberry32 over an FNV-1a hash). */
export function rng(seed) {
  let h = 2166136261; for (const ch of String(seed)) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); }
  let a = h >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const pick = (r, arr) => arr[Math.floor(r() * arr.length)];
// pairs that can't share a cell
const clash = (a, b) => a.id === b.id || (a.group === "era" && b.group === "era") || (a.group === "draft" && b.group === "draft") || (a.group === "college" && b.group === "college")
  || (a.group === "tenure" && b.group === "tenure") || ([a.id, b.id].includes("lt500") && [a.id, b.id].some((x) => ["g1000", "pts20k", "reb10k", "ast5k", "tpm2k", "ten10"].includes(x)));

/** Valid answers for a cell (ids). */
export const answers = (players, a, b) => players.filter((p) => a.test(p) && b.test(p)).map((p) => p.id);

/**
 * Build the grid for a seed: rows = 3 categories, cols = 3 categories, every cell with ≥ MIN_ANSWERS answers.
 * Mix: rows lean on franchises, columns on stats / awards / eras / draft / colleges.
 */
export function makeGrid(players, seed, { tries = 400 } = {}) {
  const r = rng(seed);
  const teams = CATEGORIES.filter((c) => c.group === "team"), other = CATEGORIES.filter((c) => c.group !== "team");
  for (let t = 0; t < tries; t++) {
    const nTeamRows = r() < 0.7 ? 3 : 2, nTeamCols = r() < 0.35 ? 1 : 0;
    const rows = [], cols = [];
    const take = (list, pool, n) => { let guard = 0; while (list.length < n && guard++ < 50) { const c = pick(r, pool); if (![...rows, ...cols].some((x) => x.id === c.id)) list.push(c); } };
    take(rows, teams, nTeamRows); take(rows, other, 3);
    take(cols, teams, nTeamCols); take(cols, other, 3);
    if (rows.length !== 3 || cols.length !== 3) continue;
    if (rows.some((a) => cols.some((b) => clash(a, b)))) continue;
    const cells = rows.map((a) => cols.map((b) => answers(players, a, b)));
    if (cells.flat().some((c) => c.length < MIN_ANSWERS)) continue;
    return { seed: String(seed), rows: rows.map(({ id, label, group, team }) => ({ id, label, group, team })), cols: cols.map(({ id, label, group, team }) => ({ id, label, group, team })),
      counts: cells.map((row) => row.map((c) => c.length)) };
  }
  throw new Error(`no valid grid for seed ${seed}`);
}
/** Check one guess: is player `id` valid for cell (row, col) of the grid? */
export function checkCell(players, grid, row, col, id) {
  const p = players.find((x) => x.id === id);
  const a = CAT[grid.rows[row]?.id], b = CAT[grid.cols[col]?.id];
  return !!(p && a && b && a.test(p) && b.test(p));
}
/**
 * Reverse mode: the 9 players are given; the player must pick the hidden row and column categories.
 * Solution players are the ones fewest other categories fit (so the categories are deducible).
 * Options: the 6 true categories + 6 decoys of the same groups.
 */
export function makeReverse(players, seed) {
  const g = makeGrid(players, `rev:${seed}`);
  const r = rng(`revpick:${seed}`);
  const taken = new Set();
  const board = g.rows.map((a) => g.cols.map((b) => {
    const ids = answers(players, CAT[a.id], CAT[b.id]).filter((id) => !taken.has(id));
    const ps = ids.map((id) => players.find((p) => p.id === id)).sort((x, y) => (y.aw?.as || 0) - (x.aw?.as || 0) || y.g - x.g);
    const p = ps[Math.floor(r() * Math.min(ps.length, 4))] || ps[0];  // a recognisable answer, not always the most famous; never repeated
    taken.add(p.id);
    return { id: p.id, name: p.n, nba: p.nba, espn: p.espn };
  }));
  const used = new Set([...g.rows, ...g.cols].map((c) => c.id));
  const decoy = (axis) => { const groups = new Set(axis.map((c) => c.group)); return CATEGORIES.filter((c) => !used.has(c.id) && groups.has(c.group)).sort(() => r() - 0.5).slice(0, 3); };
  const opts = (axis) => [...axis.map(({ id, label }) => ({ id, label })), ...decoy(axis).map(({ id, label }) => ({ id, label }))].sort(() => r() - 0.5);
  return { seed: String(seed), board, rowOptions: opts(g.rows), colOptions: opts(g.cols), answer: { rows: g.rows.map((c) => c.id), cols: g.cols.map((c) => c.id) } };
}
/** Reverse mode check: every player must satisfy the chosen row × column categories (any valid set counts). */
export function checkReverse(players, puzzle, rows, cols) {
  if (rows.length !== 3 || cols.length !== 3) return { ok: false, wrong: [] };
  const wrong = [];
  puzzle.board.forEach((row, i) => row.forEach((cell, j) => { const p = players.find((x) => x.id === cell.id); if (!(p && CAT[rows[i]]?.test(p) && CAT[cols[j]]?.test(p))) wrong.push([i, j]); }));
  return { ok: wrong.length === 0, wrong };
}
/** Rarity score: sum of each solved cell's pick % (lower is rarer); 100 per empty cell. */
export const rarityScore = (cells) => Math.round(cells.reduce((s, c) => s + (c?.pct ?? 100), 0));
export const dailySeed = (date) => `daily:${date}`;
