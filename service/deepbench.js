// "NBA Niche" (formerly Shot Clock: Deep Bench): 7 rounds, a 25-second clock, 10–100 points per round for the rarest valid answer.
// Pure: player facts (player_facts.json rows) in, prompts and scores out. A prompt is fully described by its key
// (e.g. "tppg:PHX:1990:2026:20"), so the server can re-check any answer from the key alone.
import { rng } from "./grid.js";

export const TIERS = [["Common", 10], ["Familiar", 25], ["Uncommon", 40], ["Rare", 60], ["Deep Cut", 80], ["Hidden Gem", 100]];
const TEAMS = { ATL: "Hawks", BOS: "Celtics", BKN: "Nets", CHA: "Hornets", CHI: "Bulls", CLE: "Cavaliers", DAL: "Mavericks", DEN: "Nuggets", DET: "Pistons", GSW: "Warriors",
  HOU: "Rockets", IND: "Pacers", LAC: "Clippers", LAL: "Lakers", MEM: "Grizzlies", MIA: "Heat", MIL: "Bucks", MIN: "Timberwolves", NOP: "Pelicans", NYK: "Knicks",
  OKC: "Thunder", ORL: "Magic", PHI: "76ers", PHX: "Suns", POR: "Trail Blazers", SAC: "Kings", SAS: "Spurs", TOR: "Raptors", UTA: "Jazz", WAS: "Wizards" };
const COLLEGES = { Kentucky: ["kentucky"], Duke: ["duke"], UNC: ["unc", "north carolina"], UCLA: ["ucla"], Kansas: ["kansas"], Arizona: ["arizona"], Villanova: ["villanova"] };
const cols = (p) => String(p.col || "").toLowerCase().split(/,\s*/);
const yrs = (a, b) => `${a - 1}–${b}`;                                 // season-end years → "1989–2026" span shown to the player
const seasonRows = (p, f) => (p.sp || []).filter(f);

/** Notoriety: All-Star / All-NBA / MVP / titles / longevity. Higher = more famous = fewer points. */
export function fame(p) {
  const a = p.aw || {};
  return (a.as || 0) * 4 + (a.anba || 0) * 5 + (a.mvp || 0) * 10 + (a.fmvp || 0) * 6 + (a.champ || 0) * 1.5 + ((a.dpoy || 0) + (a.roy || 0) + (a.smoy || 0) + (a.mip || 0)) * 3
    + (p.pts || 0) / 2500 + (p.g || 0) / 200 + (p.dp === 1 ? 3 : 0);
}
/** Absolute tier for one player (used in profiles and as a cap): 0 (Common) … 5 (Hidden Gem). */
export function tierOf(p, pickShare = 0) {
  const f = fame(p);
  let t = f >= 40 ? 0 : f >= 20 ? 1 : f >= 11 ? 2 : f >= 6.5 ? 3 : f >= 3.5 ? 4 : 5;
  if (pickShare >= 0.25 && t > 0) t -= 1;
  return t;
}
/**
 * Tier within a prompt's answer pool: answers ranked by fame, the most famous 15% are Common … the least-known
 * answers are Hidden Gems (the obscurest answer always is, so every prompt has a 100-point answer). Stars are capped:
 * an All-Star-level player (fame ≥ 40) is never above Familiar. A pick chosen by 25%+ of players drops one tier.
 */
function poolTier(rank, n, p, pickShare) {
  const q = (rank + 1) / n;
  let t = q <= 0.15 ? 0 : q <= 0.35 ? 1 : q <= 0.55 ? 2 : q <= 0.75 ? 3 : q < 0.9 ? 4 : 5;
  if (rank === n - 1) t = 5;
  if (fame(p) >= 40) t = Math.min(t, 1);
  if (pickShare >= 0.25 && t > 0) t -= 1;
  return t;
}

/** Prompt templates: key builders, display text, chapter and the test. */
const T = {
  tppg: { chapter: "journeys", make: (r) => { const tm = pick(r, Object.keys(TEAMS)), y1 = 1980 + Math.floor(r() * 30), y2 = Math.min(2027, y1 + 12 + Math.floor(r() * 25)), n = pick(r, [15, 18, 20]); return `tppg:${tm}:${y1}:${y2}:${n}`; },
    text: ([tm, y1, y2, n]) => `Name an NBA player who averaged ${n}+ PPG in a season for the ${TEAMS[tm]} (${yrs(+y1, +y2)} seasons)`,
    test: ([tm, y1, y2, n]) => (p) => seasonRows(p, (s) => s[1] === tm && s[0] >= +y1 && s[0] <= +y2 && s[2] >= 40 && s[3] >= +n).length > 0 },
  trpg: { chapter: "rim", make: (r) => `trpg:${pick(r, Object.keys(TEAMS))}:${pick(r, [8, 10])}`, text: ([tm, n]) => `Name a player who averaged ${n}+ RPG in a season for the ${TEAMS[tm]} (any era, 40+ games)`,
    test: ([tm, n]) => (p) => seasonRows(p, (s) => s[1] === tm && s[2] >= 40 && s[4] >= +n).length > 0 },
  rpgera: { chapter: "rim", make: (r) => { const y1 = 1975 + Math.floor(r() * 35); return `rpgera:${y1}:${Math.min(2027, y1 + 15)}`; }, text: ([y1, y2]) => `Name a player who averaged 11+ rebounds in a season (${yrs(+y1, +y2)} seasons, 40+ games)`,
    test: ([y1, y2]) => (p) => seasonRows(p, (s) => s[0] >= +y1 && s[0] <= +y2 && s[2] >= 40 && s[4] >= 11).length > 0 },
  tpmera: { chapter: "arc", make: (r) => { const y1 = 1995 + Math.floor(r() * 22); return `tpmera:${y1}:${Math.min(2027, y1 + 10)}`; }, text: ([y1, y2]) => `Name a player who made 175+ threes in a season (${yrs(+y1, +y2)} seasons)`,
    test: ([y1, y2]) => (p) => seasonRows(p, (s) => s[0] >= +y1 && s[0] <= +y2 && s[8] >= 175).length > 0 },
  bpg: { chapter: "rim", make: (r) => { const y1 = 1974 + Math.floor(r() * 35); return `bpg:${y1}:${Math.min(2027, y1 + 15)}`; }, text: ([y1, y2]) => `Name a player who averaged 2+ blocks in a season (${yrs(+y1, +y2)} seasons, 40+ games)`,
    test: ([y1, y2]) => (p) => seasonRows(p, (s) => s[0] >= +y1 && s[0] <= +y2 && s[2] >= 40 && s[6] >= 2).length > 0 },
  t3pm: { chapter: "arc", make: (r) => `t3pm:${pick(r, Object.keys(TEAMS))}:${pick(r, [100, 150])}`, text: ([tm, n]) => `Name a player who made ${n}+ threes in a season for the ${TEAMS[tm]}`,
    test: ([tm, n]) => (p) => seasonRows(p, (s) => s[1] === tm && s[8] >= +n).length > 0 },
  shoot: { chapter: "arc", make: (r) => `shoot:${pick(r, [1, 2, 3])}`, text: ([k]) => ({ 1: "Name a player who made 1,000+ career threes but never made an All-Star team", 2: "Name a player who shot 40%+ from three for his career (500+ attempts) and played under 600 games", 3: "Name a player who made 1,500+ career threes" })[k],
    test: ([k]) => (p) => (k === "1" ? p.x3p >= 1000 && !(p.aw?.as) : k === "2" ? p.x3pa >= 500 && p.x3p / p.x3pa >= 0.4 && p.g < 600 : p.x3p >= 1500) },
  bench: { chapter: "bench", make: (r) => `bench:${pick(r, Object.keys(TEAMS))}`, text: ([tm]) => `Name a player who spent 5+ seasons with the ${TEAMS[tm]} but never made an All-Star team`,
    test: ([tm]) => (p) => (p.tm?.[tm] || 0) >= 5 && !(p.aw?.as) },
  benchlow: { chapter: "bench", make: (r) => `benchlow:${pick(r, Object.keys(TEAMS))}`, text: ([tm]) => `Name a player who played 4+ seasons for the ${TEAMS[tm]} without ever averaging 10 PPG in a season`,
    test: ([tm]) => (p) => (p.tm?.[tm] || 0) >= 4 && p.ppg < 10 },
  smoyish: { chapter: "bench", make: (r) => `smoyish:${pick(r, [900, 1100])}`, text: ([n]) => `Name a player with ${Number(n).toLocaleString("en-US")}+ career games who never made an All-Star or All-NBA team`,
    test: ([n]) => (p) => p.g >= +n && !(p.aw?.as) && !(p.aw?.anba) },
  long: { chapter: "bench", make: (r) => `long:${pick(r, [800, 1000])}`, text: ([n]) => `Name a player who played ${Number(n).toLocaleString("en-US")}+ NBA games without ever averaging 10 PPG in a season`,
    test: ([n]) => (p) => p.g >= +n && p.ppg < 10 },
  r2: { chapter: "draft", make: (r) => `r2:${pick(r, [600, 800])}`, text: ([n]) => `Name a 2nd-round pick who played ${n}+ NBA games`, test: ([n]) => (p) => p.dr === 2 && p.g >= +n },
  undr: { chapter: "draft", make: (r) => `undr:${pick(r, [500, 700])}`, text: ([n]) => `Name an undrafted player who played ${n}+ NBA games`, test: ([n]) => (p) => p.dp == null && p.f >= 1950 && p.g >= +n },
  late: { chapter: "draft", make: (r) => `late:${pick(r, [20, 25])}`, text: ([n]) => `Name a player picked ${n}th or later who became an All-Star`, test: ([n]) => (p) => p.dp != null && p.dp >= +n && (p.aw?.as || 0) > 0 },
  bust: { chapter: "draft", make: (r) => `bust:${pick(r, [1, 3])}`, text: ([n]) => (n === "1" ? "Name a #1 overall pick who played fewer than 600 NBA games" : "Name a top-3 pick who played fewer than 400 NBA games"),
    test: ([n]) => (p) => (n === "1" ? p.dp === 1 && p.g < 600 : p.dp != null && p.dp <= 3 && p.g < 400) && p.f < 2023 },
  lotcol: { chapter: "draft", make: (r) => `lotcol:${pick(r, Object.keys(COLLEGES))}`, text: ([c]) => `Name a ${c} player taken in the first round of the NBA Draft`, test: ([c]) => (p) => p.dr === 1 && cols(p).some((x) => COLLEGES[c].includes(x)) },
  champfr: { chapter: "finals", make: (r) => `champfr:${pick(r, [5, 6])}`, text: ([n]) => `Name an NBA champion who played for ${n}+ franchises`, test: ([n]) => (p) => (p.aw?.champ || 0) > 0 && Object.keys(p.tm || {}).length >= +n },
  champnoas: { chapter: "finals", make: (r) => `champnoas:${pick(r, [2, 3])}`, text: ([n]) => `Name a player who won ${n}+ titles but never made an All-Star team`, test: ([n]) => (p) => (p.aw?.champ || 0) >= +n && !(p.aw?.as) },
  uchamp: { chapter: "finals", make: () => "uchamp", text: () => "Name an undrafted player who won an NBA championship", test: () => (p) => p.dp == null && p.f >= 1950 && (p.aw?.champ || 0) > 0 },
  colchamp: { chapter: "finals", make: (r) => `colchamp:${pick(r, Object.keys(COLLEGES))}`, text: ([c]) => `Name a ${c} alum who won an NBA championship`, test: ([c]) => (p) => (p.aw?.champ || 0) > 0 && cols(p).some((x) => COLLEGES[c].includes(x)) },
  multi: { chapter: "finals", make: (r) => `multi:${pick(r, [3, 4])}`, text: ([n]) => `Name a player who won ${n}+ NBA championships`, test: ([n]) => (p) => (p.aw?.champ || 0) >= +n },
  both: { chapter: "journeys", make: (r) => { const ks = Object.keys(TEAMS); const a = pick(r, ks); let b = pick(r, ks); while (b === a) b = pick(r, ks); return `both:${a}:${b}`; },
    text: ([a, b]) => `Name a player who played for both the ${TEAMS[a]} and the ${TEAMS[b]}`, test: ([a, b]) => (p) => (p.tm?.[a] || 0) > 0 && (p.tm?.[b] || 0) > 0 },
  fr: { chapter: "journeys", make: (r) => `fr:${pick(r, [7, 8])}`, text: ([n]) => `Name a player who played for ${n}+ NBA franchises`, test: ([n]) => (p) => Object.keys(p.tm || {}).length >= +n },
};
export const CHAPTERS = { bench: "Bench Mob", rim: "Rim Protectors", draft: "Draft Night Steals", arc: "Beyond the Arc", finals: "Finals Flashback", journeys: "Team Journeys" };
function pick(r, a) { return a[Math.floor(r() * a.length)]; }

/** Rebuild a prompt from its key: { key, text, chapter, test } or null. */
export function promptFromKey(key) {
  const [type, ...args] = String(key).split(":");
  const t = T[type]; if (!t) return null;
  const text = t.text(args); if (!text) return null;
  return { key, type, chapter: t.chapter, text, test: t.test(args) };
}
/** Valid answers with their tiers, hardest first. */
export function graded(players, prompt, picks = {}) {
  const total = Object.values(picks).reduce((a, b) => a + b, 0);
  const pool = players.filter(prompt.test).sort((a, b) => fame(b) - fame(a) || a.n.localeCompare(b.n));
  return pool.map((p, i) => { const t = poolTier(i, pool.length, p, total >= 20 ? (picks[p.id] || 0) / total : 0); return { id: p.id, name: p.n, tier: t, points: TIERS[t][1], label: TIERS[t][0] }; })
    .sort((a, b) => b.tier - a.tier || a.name.localeCompare(b.name));
}
/**
 * Seven prompts for a run. Each has 4+ valid answers and at least one Hidden Gem (100 points), keys never repeat
 * within a run and `exclude` (keys the player has already seen) are skipped.
 */
export function makeRun(players, seed, { chapter = null, exclude = [], rounds = 7 } = {}) {
  const r = rng(`db:${seed}`), seen = new Set(exclude), out = [];
  const types = Object.entries(T).filter(([, t]) => !chapter || t.chapter === chapter).map(([k]) => k);
  for (let tries = 0; out.length < rounds && tries < 600; tries++) {
    const type = types[(out.length + tries) % types.length === 0 ? Math.floor(r() * types.length) : Math.floor(r() * types.length)];
    const key = T[type].make(r);
    if (seen.has(key)) continue;
    const p = promptFromKey(key); if (!p) continue;
    const ans = graded(players, p);
    if (ans.length < 6 || !ans.some((a) => a.tier === 5)) continue;
    if (out.filter((x) => x.type === type).length >= (chapter ? 3 : 2)) continue;   // variety: at most two of a kind (three in a chapter)
    seen.add(key); out.push({ key, type, chapter: p.chapter, text: p.text, answers: ans.length });
  }
  return out;
}
