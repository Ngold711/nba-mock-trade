// Rare Air: name a player who fits each prompt; the deeper the cut, the more it scores.
// Pure: player facts (player_facts.json rows) in, rounds and verdicts out. Every prompt is checked against the same
// Basketball-Reference-derived records HoopGrids uses (service/grid.js categories).
//
// Rarity is objective, so it works with no database: among all valid answers to a prompt, players are ranked by
// "fame" (All-Star/All-NBA/MVP selections, titles, games, points). The least-known valid answer scores 100, the most
// famous scores 1, linearly by rank. Where the database is up, the share of players who picked the same name is shown
// alongside, but never changes the score.
import { CATEGORIES, rng } from "./grid.js";

export const ROUND = 6;                 // prompts per round
export const SECONDS = 30;              // per prompt
export const TRIES = 3;                 // wrong guesses allowed per prompt
const MIN = 15, MAX_SINGLE = 900, MAX_PAIR = 400;

/** How well known a player is (higher = more famous). */
export function fame(p) {
  const a = p.aw || {};
  return 12 * (a.mvp || 0) + 8 * (a.fmvp || 0) + 5 * (a.anba || 0) + 4 * (a.as || 0) + 3 * (a.champ || 0) + 2 * ((a.dpoy || 0) + (a.roy || 0) + (a.smoy || 0) + (a.mip || 0))
    + 1.5 * (a.adef || 0) + (p.g || 0) / 120 + (p.pts || 0) / 2500 + (p.act ? 1.5 : 0) + (p.dp === 1 ? 2 : p.dp && p.dp <= 5 ? 1 : 0);
}

// pairs that make poor or impossible prompts
const clash = (a, b) => a.id === b.id || a.group === b.group || ([a.id, b.id].includes("lt500") && [a.id, b.id].some((x) => ["g1000", "pts20k", "reb10k", "ast5k", "tpm2k", "ten10"].includes(x)));
const NON_TEAM = CATEGORIES.filter((c) => c.group !== "team");
const TEAMS = CATEGORIES.filter((c) => c.group === "team");

/** Prompt label: "Celtics" + "All-Star" → "Played for the Celtics · All-Star". */
export const promptLabel = (cats) => cats.map((c) => (c.group === "team" ? `Played for the ${c.label}` : c.label)).join(" · ");

let memo = null;
/** Every usable prompt for this player set (memoised per array). */
export function promptPool(players) {
  if (memo?.players === players) return memo.pool;
  const pool = [];
  const ids = (test) => players.filter(test).map((p) => p.id);
  for (const c of NON_TEAM) { const a = ids(c.test); if (a.length >= MIN && a.length <= MAX_SINGLE) pool.push({ key: c.id, cats: [c.id], n: a.length }); }
  for (const t of TEAMS) for (const c of NON_TEAM) {
    if (clash(t, c)) continue;
    const a = ids((p) => t.test(p) && c.test(p));
    if (a.length >= MIN && a.length <= MAX_PAIR) pool.push({ key: `${t.id}+${c.id}`, cats: [t.id, c.id], n: a.length });
  }
  memo = { players, pool };
  return pool;
}
const CATS = Object.fromEntries(CATEGORIES.map((c) => [c.id, c]));

/** A round for a seed: ROUND prompts, at most one per franchise and per category, 1–2 single-category prompts. */
export function makeRound(players, seed) {
  const r = rng(`rare:${seed}`), pool = promptPool(players);
  const out = [], usedCats = new Set();
  const singles = pool.filter((x) => x.cats.length === 1), pairs = pool.filter((x) => x.cats.length === 2);
  const take = (list, n) => {
    for (let tries = 0; tries < 2000 && n > 0; tries++) {
      const x = list[Math.floor(r() * list.length)];
      if (!x || x.cats.some((c) => usedCats.has(c))) continue;
      x.cats.forEach((c) => usedCats.add(c)); out.push(x); n--;
    }
  };
  take(singles, 1 + Math.floor(r() * 2));
  take(pairs, ROUND - out.length);
  // shuffle so the single-category prompts aren't always first
  for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [out[i], out[j]] = [out[j], out[i]]; }
  return { seed, prompts: out.map((x) => ({ key: x.key, label: promptLabel(x.cats.map((c) => CATS[c])), team: x.cats.map((c) => CATS[c]).find((c) => c.group === "team")?.team || null, n: x.n })) };
}

/** Valid answers for a prompt key, least famous first, each with its score (100 rarest … 1 most famous). */
export function scored(players, key) {
  const cats = String(key).split("+").map((c) => CATS[c]);
  if (!cats.length || cats.some((c) => !c)) return null;
  const list = players.filter((p) => cats.every((c) => c.test(p))).map((p) => ({ p, f: fame(p) })).sort((a, b) => a.f - b.f || a.p.g - b.p.g);
  const n = list.length;
  return list.map((x, i) => ({ id: x.p.id, p: x.p, score: n <= 1 ? 100 : Math.max(1, Math.round(100 - (99 * i) / (n - 1))) }));
}

/** Check one answer. → { ok, score, rank, n } (rank 1 = rarest). */
export function checkAnswer(players, key, id) {
  const s = scored(players, key); if (!s) return { ok: false, error: "Unknown prompt" };
  const i = s.findIndex((x) => x.id === id);
  return i < 0 ? { ok: false, n: s.length } : { ok: true, score: s[i].score, rank: i + 1, n: s.length };
}

/** Score → label for the result chip. */
export const tier = (score) => (score >= 90 ? "Deep cut" : score >= 70 ? "Rare" : score >= 40 ? "Solid" : score >= 15 ? "Common" : "Obvious");
export const dailyKey = (date) => `daily:${date}`;
