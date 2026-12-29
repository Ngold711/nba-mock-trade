// Hoop Dive: a daily rare-answer NBA trivia game. Seven prompts, 25 seconds each; name any player who fits.
// The less famous your answer among everyone who fits, the more it scores.
//
// Data rule: nothing here is hand-written trivia. Every prompt is a query over the bundled database —
// player_facts.json (careers, awards, draft, college) joined with niche_seasons.json (every season-by-team row,
// draft year and pick, All-Star seasons; current rosters checked against ESPN) and nba_history.json (champions,
// season awards). A prompt is only served when at least MIN_ANSWERS players satisfy it, and every accepted answer
// comes with a proof line built from the row that satisfied it.
//
// Two-part prompts are checked season by season: "Played for the 76ers in the 2000s" needs a 76ers season that
// started in 2000–2009; "Averaged 20+ PPG in a season with the Kings" needs that season to be with the Kings.
import { rng } from "./grid.js";

export const ROUND = 7;
export const SECONDS = 25;
export const MIN_ANSWERS = 12;
const MAX_ANSWERS = 900;

const TEAMS = { ATL: "Hawks", BOS: "Celtics", BKN: "Nets", CHA: "Hornets", CHI: "Bulls", CLE: "Cavaliers", DAL: "Mavericks", DEN: "Nuggets", DET: "Pistons", GSW: "Warriors",
  HOU: "Rockets", IND: "Pacers", LAC: "Clippers", LAL: "Lakers", MEM: "Grizzlies", MIA: "Heat", MIL: "Bucks", MIN: "Timberwolves", NOP: "Pelicans", NYK: "Knicks",
  OKC: "Thunder", ORL: "Magic", PHI: "76ers", PHX: "Suns", POR: "Trail Blazers", SAC: "Kings", SAS: "Spurs", TOR: "Raptors", UTA: "Jazz", WAS: "Wizards" };
// Team prompts use the team's current nickname and only count seasons played under it: Seattle SuperSonics seasons are not
// Thunder seasons, Rochester Royals seasons are not Kings seasons, and the 2002–13 New Orleans Hornets count for neither
// Charlotte nor New Orleans. (Basketball-Reference team codes → nickname.)
const NICK = { ATL: "Hawks", STL: "Hawks", MLH: "Hawks", BOS: "Celtics", BRK: "Nets", NJN: "Nets", NYN: "Nets", CHO: "Hornets", CHH: "Hornets", CHI: "Bulls",
  CLE: "Cavaliers", DAL: "Mavericks", DEN: "Nuggets", DET: "Pistons", FTW: "Pistons", GSW: "Warriors", SFW: "Warriors", PHW: "Warriors", HOU: "Rockets", SDR: "Rockets",
  IND: "Pacers", LAC: "Clippers", SDC: "Clippers", LAL: "Lakers", MNL: "Lakers", MEM: "Grizzlies", VAN: "Grizzlies", MIA: "Heat", MIL: "Bucks", MIN: "Timberwolves",
  NOP: "Pelicans", NYK: "Knicks", OKC: "Thunder", ORL: "Magic", PHI: "76ers", PHO: "Suns", POR: "Trail Blazers", SAC: "Kings", KCK: "Kings", KCO: "Kings", SAS: "Spurs",
  TOR: "Raptors", UTA: "Jazz", NOJ: "Jazz", WAS: "Wizards" };
const asTeam = (r) => NICK[r[8]] === TEAMS[r[1]];                       // a season played under today's nickname

/* ---------- tiers ---------- */
// Cult favourites: famous for being role players. Naming one is clever, not rare: a fixed 15 points.
export const CULT = new Set(["Alex Caruso", "Bol Bol", "Boban Marjanović", "Tacko Fall", "Brian Scalabrine", "J.R. Smith", "Lance Stephenson", "Robert Horry",
  "Matthew Dellavedova", "Kyle Korver", "Jeremy Lin", "Nate Robinson", "Manute Bol", "Shawn Bradley", "Darko Miličić", "Adam Morrison", "Hasheem Thabeet",
  "Sasha Vujačić", "Luc Mbah a Moute", "Kendrick Perkins", "Steven Adams", "Patrick Beverley", "Marcus Smart", "Bruce Brown"]);
export const TIERS = [
  { id: "unicorn", label: "Unicorn", pts: 100, emoji: "🦄" },        // one in a million: the 1–2 least famous players who fit
  { id: "deep", label: "Deep Cut", pts: 85, emoji: "🟪" },           // bottom 25% by fame
  { id: "sleeper", label: "Sixth Man", pts: 60, emoji: "🟦" },       // 25th–55th fame percentile: rare
  { id: "starter", label: "Rotation Player", pts: 30, emoji: "🟩" }, // 55th–85th: solid, well known
  { id: "cult", label: "Trivia Trap", pts: 15, emoji: "🟨" },        // feels obscure, but it's the cliché trivia pick (CULT)
  { id: "star", label: "Common", pts: 10, emoji: "🟧" },             // top 15%: the headline answer everyone picks first
];
/** 10 meters of depth per point: a perfect dive is 700 points, 7,000 m. */
export const METERS = 10;
export const ZONES = [[0, "Tip-off"], [1000, "Second Unit"], [2500, "End of the Bench"], [4000, "Two-Way Contract"], [5500, "G League Abyss"], [7000, "The Hardwood Trench"]];
/** Overall rank title for a dive score (out of 700). */
export const RANKS = [[0, "Rookie"], [151, "Starter"], [251, "All-Star"], [351, "All-NBA"], [450, "Hall of Fame Unicorn"]];
export const rankFor = (score) => RANKS.filter(([m]) => score >= m).at(-1)[1];

const T = Object.fromEntries(TIERS.map((t) => [t.id, t]));
/** Tier for the player at rank i (0 = least famous) of n valid answers. */
export function tierAt(i, n, name) {
  if (n >= 2 && i < Math.min(2, Math.max(1, Math.floor(n * 0.05)) + (n >= 30 ? 1 : 0))) return T.unicorn;
  if (CULT.has(name)) return T.cult;
  const famePct = (i + 0.5) / n;                                   // 0 = least famous, 1 = most famous
  return famePct < 0.25 ? T.deep : famePct < 0.55 ? T.sleeper : famePct < 0.85 ? T.starter : T.star;
}

/* ---------- fame ---------- */
/** Fame score: career games, All-Star selections, career points and (for current players) 2K27 overall rating. */
export function fame(p, ovr) {
  const a = p.aw || {};
  return (p.g || 0) / 100 + 4 * (a.as || 0) + (p.pts || 0) / 2000 + (ovr ? Math.max(0, ovr - 65) / 2.5 : 0);
}

/* ---------- joined player index ---------- */
const fold = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");
const startDecade = (end) => Math.floor((end - 1) / 10) * 10;          // 2000–01 (end 2001) … 2009–10 (end 2010) are "the 2000s"
const season = (end) => `${end - 1}–${String(end).slice(2)}`;
const QUAL = 40;                                                        // games with the team for a season average to count
const enriched = new WeakMap();

/** Join every source once per players array. → [{ p, rows, teams, … }] */
export function enrich(players, niche, history, ratings) {
  if (enriched.has(players)) return enriched.get(players);
  const titles = new Map((history?.champions || []).map((c) => [`${c.year}|${c.code}`, c]));
  const awards = new Map();                                             // fold(name) -> [{ key, year, team }]
  for (const [key, list] of Object.entries(history?.awards || {})) for (const a of list) {
    const k = fold(a.name); if (!awards.has(k)) awards.set(k, []); awards.get(k).push({ key, year: a.year, team: a.team || "" });
  }
  for (const c of history?.champions || []) if (c.fmvp) { const k = fold(c.fmvp); if (!awards.has(k)) awards.set(k, []); awards.get(k).push({ key: "fmvp", year: c.year, team: c.code }); }
  const ovr = new Map((ratings?.players || []).map((r) => [fold(r.name), r.ovr]));
  const out = players.map((p) => {
    const all = niche?.seasons?.[p.id] || [], rows = all.filter(asTeam);
    const teams = new Set(rows.map((r) => r[1]));                         // teams played for under today's nickname
    const byTeam = {}; for (const r of rows) (byTeam[r[1]] ||= []).push(r);
    const d = niche?.draft?.[p.id] || null;
    return { p, rows, all, teams, byTeam, franchises: new Set(all.map((r) => r[1])), lifer: new Set(all.map((r) => r[1])).size === 1 && all.every(asTeam),
      draft: d ? { team: NICK[d[4]] === TEAMS[d[0]] ? d[0] : null, year: d[1], pick: d[2], round: d[3] } : null, allStar: niche?.allStar?.[p.id] || [],
      titles: rows.filter((r) => titles.has(`${r[0]}|${r[1]}`)), awards: (awards.get(fold(p.n)) || []).filter((a) => a.year >= p.f && a.year <= p.t + 1),   // career window guards same-name players
      seasons: new Set(all.map((r) => r[0])).size, g: all.reduce((s, r) => s + r[2], 0), fame: fame(p, p.act ? ovr.get(fold(p.n)) : 0) };
  });
  mateIdx = new Map();                                                  // star -> Set("seasonEnd|bbrefTeam")
  const done = (niche?.latestSeason || 9999);
  for (const [n] of TEAMMATE_OF) { const st = out.find((x) => x.p.n === n); if (st) mateIdx.set(n, new Set(st.all.filter((r) => r[0] < done).map((r) => `${r[0]}|${r[8]}`))); }
  enriched.set(players, out);
  return out;
}

/* ---------- prompt catalogue: each { id, text, sub?, team?, test(x) → proof string | null } ---------- */
const rowProof = (r, extra = "") => `${season(r[0])} ${TEAMS[r[1]]}${r[2] ? ` · ${r[2]} GP, ${r[3]} PPG` : " · on ESPN's current roster"}${extra}`;
const stint = (x, t) => { const ys = x.byTeam[t].map((r) => r[0]); return `${Math.min(...ys) - 1}–${String(Math.max(...ys)).slice(2)}`; };
const DECADES = [1960, 1970, 1980, 1990, 2000, 2010, 2020];
const STATS = [
  { id: "ppg20", i: 3, min: 20, lab: "Averaged 20+ PPG", u: "PPG" }, { id: "ppg25", i: 3, min: 25, lab: "Averaged 25+ PPG", u: "PPG" },
  { id: "rpg10", i: 4, min: 10, lab: "Averaged 10+ RPG", u: "RPG" }, { id: "apg8", i: 5, min: 8, lab: "Averaged 8+ APG", u: "APG" },
  { id: "spg2", i: 6, min: 2, lab: "Averaged 2+ SPG", u: "SPG" }, { id: "bpg2", i: 7, min: 2, lab: "Averaged 2+ BPG", u: "BPG" },
];
const COLLEGES = { kentucky: ["Kentucky", ["kentucky", "university of kentucky"]], duke: ["Duke", ["duke", "duke university"]], unc: ["North Carolina", ["unc", "north carolina", "university of north carolina"]],
  ucla: ["UCLA", ["ucla"]], kansas: ["Kansas", ["kansas", "university of kansas"]], villanova: ["Villanova", ["villanova"]], arizona: ["Arizona", ["arizona", "university of arizona"]],
  texas: ["Texas", ["texas", "university of texas at austin", "university of texas"]], michigan: ["Michigan", ["michigan", "university of michigan"]],
  georgetown: ["Georgetown", ["georgetown", "georgetown university"]], gonzaga: ["Gonzaga", ["gonzaga", "gonzaga university"]], louisville: ["Louisville", ["louisville", "university of louisville"]] };
const colleges = (p) => String(p.col || "").split(/,\s*/).map((c) => c.trim().toLowerCase());
const wentTo = (p, k) => colleges(p).some((c) => COLLEGES[k][1].includes(c));
const draftLine = (d) => `${d.round === 1 ? "1st" : d.round === 2 ? "2nd" : `${d.round}th`} round, #${d.pick} in ${d.year}${d.team ? ` (${TEAMS[d.team]})` : ""}`;
const AWARD = { smoy: "Sixth Man of the Year", mip: "Most Improved Player", dpoy: "Defensive Player of the Year", roy: "Rookie of the Year", fmvp: "Finals MVP", mvp: "MVP" };
const awardProof = (x, key) => { const a = x.awards.filter((y) => y.key === key); return a.length ? `${AWARD[key]} ${a.map((y) => `${y.year}${y.team ? ` (${y.team})` : ""}`).join(", ")}` : null; };

// Teammate prompts: same team, same season (from the season-by-team rows).
const TEAMMATE_OF = [["Michael Jordan", "mj"], ["Kobe Bryant", "kobe"], ["Tim Duncan", "duncan"], ["LeBron James", "lebron"],
  ["Stephen Curry", "curry"], ["Dirk Nowitzki", "dirk"], ["Kevin Garnett", "kg"], ["Kareem Abdul-Jabbar", "kareem"], ["Larry Bird", "bird"], ["Magic Johnson", "magic"],
  ["Hakeem Olajuwon", "hakeem"], ["Giannis Antetokounmpo", "giannis"], ["Nikola Jokić", "jokic"]];
// Only stars who never changed teams during a season are used, and only completed seasons count, so a shared team-season
// always means a shared roster.
let mateIdx = null;
function mateProof(x, star) {
  if (x.p.n === star || !mateIdx) return null;
  const m = mateIdx.get(star); if (!m) return null;
  const r = x.all.find((y) => m.has(`${y[0]}|${y[8]}`));
  return r ? `${season(r[0])} ${NICK[r[8]] || r[8]} with ${star}${r[2] ? ` · ${r[2]} GP` : ""}` : null;
}
// A season he spent with one team only: an All-Star pick or a title in a season he was traded can't be pinned to one team.
const oneTeam = (x, end) => x.all.filter((r) => r[0] === end).length === 1;
const SINGLE = [
  ...Object.entries(COLLEGES).map(([k, [lab]]) => ({ id: `col:${k}`, kind: "college", text: `Played college ball at ${lab}`, test: (x) => (wentTo(x.p, k) ? `College: ${lab}` : null) })),
  { id: "r2ten", kind: "draft", text: "2nd-round pick who lasted 10+ seasons", test: (x) => (x.draft?.round === 2 && x.seasons >= 10 ? `${draftLine(x.draft)} · ${x.seasons} seasons` : null) },
  { id: "r2", kind: "draft", text: "2nd-round draft pick", test: (x) => (x.draft?.round === 2 && x.draft.year >= 1960 ? draftLine(x.draft) : null) },
  { id: "pick1", kind: "draft", text: "#1 overall draft pick", test: (x) => (x.draft?.pick === 1 && x.draft.round === 1 ? draftLine(x.draft) : null) },
  { id: "top3", kind: "draft", text: "Top-3 draft pick", test: (x) => (x.draft?.round === 1 && x.draft.pick <= 3 && x.draft.year >= 1966 ? draftLine(x.draft) : null) },
  { id: "undraft10", kind: "draft", text: "Undrafted, lasted 8+ seasons", sub: "Debuted 1985 or later", test: (x) => (!x.draft && x.p.f >= 1985 && x.seasons >= 8 ? `Undrafted · ${x.seasons} seasons` : null) },
  ...["smoy", "mip", "dpoy", "roy", "fmvp"].map((k) => ({ id: `aw:${k}`, kind: "award", text: `Won ${AWARD[k]}`, test: (x) => awardProof(x, k) })),
  { id: "aw:mvp", kind: "award", text: "Won NBA MVP", test: (x) => awardProof(x, "mvp") },
  { id: "pick1noas", kind: "draft", text: "#1 overall pick who never made an All-Star team", sub: "Drafted 1966–2021",
    test: (x) => (x.draft?.pick === 1 && x.draft.round === 1 && x.draft.year >= 1966 && x.draft.year <= 2021 && !x.allStar.length ? `${draftLine(x.draft)} · 0 All-Star teams` : null) },
  { id: "lot0as", kind: "draft", text: "Top-5 pick who never made an All-Star team", sub: "Drafted 1980–2021",
    test: (x) => (x.draft?.round === 1 && x.draft.pick <= 5 && x.draft.year >= 1980 && x.draft.year <= 2021 && !x.allStar.length ? `${draftLine(x.draft)} · 0 All-Star teams` : null) },
  ...[1984, 1996, 2003, 2009, 2011, 2014, 2016, 2018, 2020].map((y) => ({ id: `class:${y}`, kind: "class", text: `Picked in the ${y} NBA Draft`, sub: "Played at least one NBA game",
    test: (x) => (x.draft?.year === y && x.g > 0 ? `${draftLine(x.draft)} · ${x.seasons} season${x.seasons === 1 ? "" : "s"}` : null) })),
  ...TEAMMATE_OF.map(([n, slug]) => ({ id: `mate:${slug}`, kind: "mates", text: `Was a teammate of ${n}`, sub: "Same team, same season",
    test: (x) => mateProof(x, n) })),
  { id: "as1", kind: "allstar", text: "One-time All-Star", test: (x) => (x.allStar.length === 1 ? `All-Star ${season(x.allStar[0])}` : null) },
  { id: "as10", kind: "allstar", text: "10-time All-Star (or more)", test: (x) => (x.allStar.length >= 10 ? `${x.allStar.length}× All-Star` : null) },
  { id: "pts20k", kind: "milestone", text: "Scored 20,000+ career points", test: (x) => (x.p.pts >= 20000 ? `${x.p.pts.toLocaleString("en-US")} career points` : null) },
  { id: "g1000", kind: "milestone", text: "Played 1,000+ career games", test: (x) => (x.p.g >= 1000 ? `${x.p.g.toLocaleString("en-US")} career games` : null) },
  { id: "tpm1500", kind: "milestone", text: "Made 1,500+ career threes", test: (x) => (x.p.x3p >= 1500 ? `${x.p.x3p.toLocaleString("en-US")} career 3PM` : null) },
  { id: "fr7", kind: "journey", text: "Played for 7+ franchises", test: (x) => (x.franchises.size >= 7 ? `${x.franchises.size} franchises: ${[...x.franchises].join(", ")}` : null) },
];
function teamPrompts(t) {
  const n = TEAMS[t];
  return [
    ...DECADES.map((d) => ({ id: `${t}@dec:${d}`, kind: "era", team: t, text: `Played for the ${n} in the ${d}s`, sub: `A season that started ${d}–${d + 9}`,
      test: (x) => { const r = x.byTeam[t]?.find((y) => startDecade(y[0]) === d); return r ? rowProof(r) : null; } })),
    { id: `${t}@since10`, kind: "era", team: t, text: `Played for the ${n} since 2010`, sub: "A season that started 2010 or later",
      test: (x) => { const r = x.byTeam[t]?.find((y) => y[0] >= 2011); return r ? rowProof(r) : null; } },
    ...STATS.map((s) => ({ id: `${t}@${s.id}`, kind: "stat", team: t, text: `${s.lab} in a ${n} season`, sub: `${QUAL}+ games with the ${n} that season`,
      test: (x) => { const r = x.byTeam[t]?.find((y) => y[2] >= QUAL && y[s.i] >= s.min); return r ? `${season(r[0])} ${n} · ${r[2]} GP, ${r[s.i]} ${s.u}` : null; } })),
    { id: `${t}@as`, kind: "allstar", team: t, text: `Made an All-Star team with the ${n}`, sub: `All-Star in a season he spent entirely with the ${n}`,
      test: (x) => { const r = x.byTeam[t]?.find((y) => x.allStar.includes(y[0]) && oneTeam(x, y[0])); return r ? `All-Star ${season(r[0])} · ${n}` : null; } },
    { id: `${t}@title`, kind: "title", team: t, text: `Won a title with the ${n}`, sub: "Spent the whole championship season with them",
      test: (x) => { const r = x.titles.filter((y) => y[1] === t && oneTeam(x, y[0])); return r.length ? `Champion ${r.map((y) => y[0]).join(", ")} · ${r[0][2]} GP` : null; } },
    { id: `${t}@ten5`, kind: "tenure", team: t, text: `Played 5+ seasons for the ${n}`,
      test: (x) => { const k = new Set((x.byTeam[t] || []).map((r) => r[0])).size; return k >= 5 ? `${k} seasons with the ${n} (${stint(x, t)})` : null; } },
    { id: `${t}@lifer`, kind: "tenure", team: t, text: `Played his whole career for the ${n}`, sub: "100+ games, no other franchise",
      test: (x) => (x.lifer && x.teams.has(t) && x.g >= 100 ? `${x.seasons} seasons, all with the ${n} (${stint(x, t)})` : null) },
    { id: `${t}@drafted`, kind: "draft", team: t, text: `Drafted by the ${n} and played there`,
      test: (x) => (x.draft?.team === t && x.teams.has(t) ? `${draftLine(x.draft)} · played ${stint(x, t)}` : null) },
    ...Object.entries(COLLEGES).slice(0, 6).map(([k, [lab]]) => ({ id: `${t}@col:${k}`, kind: "college", team: t, text: `${lab} alum who played for the ${n}`,
      test: (x) => (x.teams.has(t) && wentTo(x.p, k) ? `College: ${lab} · ${n} ${stint(x, t)}` : null) })),
  ];
}
// "Played for both the Lakers and Celtics": every franchise pair.
const PAIRS = [];
const codes = Object.keys(TEAMS);
for (let i = 0; i < codes.length; i++) for (let j = i + 1; j < codes.length; j++) {
  const [a, b] = [codes[i], codes[j]];
  PAIRS.push({ id: `${a}+${b}`, kind: "both", team: a, team2: b, text: `Played for both the ${TEAMS[a]} and ${TEAMS[b]}`,
    test: (x) => (x.teams.has(a) && x.teams.has(b) ? `${TEAMS[a]} ${stint(x, a)} · ${TEAMS[b]} ${stint(x, b)}` : null) });
}
const ALL = [...SINGLE, ...codes.flatMap(teamPrompts), ...PAIRS];
export const PROMPTS = Object.fromEntries(ALL.map((c) => [c.id, c]));

/* ---------- pool, rounds, scoring ---------- */
const poolMemo = new WeakMap();
/** Every prompt with MIN_ANSWERS–MAX_ANSWERS valid players. */
export function promptPool(E) {
  if (poolMemo.has(E)) return poolMemo.get(E);
  const pool = [];
  for (const c of ALL) { let n = 0; for (const x of E) if (c.test(x)) n++; if (n >= MIN_ANSWERS && n <= MAX_ANSWERS) pool.push({ id: c.id, n }); }
  poolMemo.set(E, pool);
  return pool;
}

/** A round for a seed: ROUND prompts, no franchise twice, no question kind more than twice, at most one "both teams" prompt. */
export function makeRound(E, seed) {
  const r = rng(`dive:${seed}`), pool = promptPool(E), out = [], teams = new Set(), kinds = {};
  for (let tries = 0; tries < 8000 && out.length < ROUND; tries++) {
    const x = pool[Math.floor(r() * pool.length)], c = PROMPTS[x.id];
    if (out.some((o) => o.id === x.id) || [c.team, c.team2].some((t) => t && teams.has(t))) continue;
    if ((kinds[c.kind] || 0) >= (c.kind === "both" ? 1 : 2)) continue;
    [c.team, c.team2].forEach((t) => t && teams.add(t)); kinds[c.kind] = (kinds[c.kind] || 0) + 1; out.push(x);
  }
  return { seed, prompts: out.map((x) => { const c = PROMPTS[x.id]; return { key: x.id, label: c.text, sub: c.sub || null, team: c.team || null, team2: c.team2 || null, n: x.n }; }) };
}

const answerMemo = new Map();
/** Valid answers, least famous first, each with tier, points and proof. */
export function answers(E, key) {
  const c = PROMPTS[key]; if (!c) return null;
  if (answerMemo.has(key) && answerMemo.get(key).E === E) return answerMemo.get(key).list;
  const hits = []; for (const x of E) { const proof = c.test(x); if (proof) hits.push({ x, proof }); }
  hits.sort((a, b) => a.x.fame - b.x.fame || a.x.g - b.x.g);
  // est: modelled share of players who would name him (fame-weighted). Shown as an estimate until real pick counts exist.
  const w = hits.map((h) => (h.x.fame + 0.4) ** 1.6), W = w.reduce((a, b) => a + b, 0) || 1;
  const list = hits.map((h, i) => { const t = tierAt(i, hits.length, h.x.p.n); return { id: h.x.p.id, p: h.x.p, rank: i + 1, tier: t.id, label: t.label, pts: t.pts, proof: h.proof, est: Math.max(0.1, Math.round((w[i] / W) * 1000) / 10) }; });
  answerMemo.set(key, { E, list }); if (answerMemo.size > 400) answerMemo.delete(answerMemo.keys().next().value);
  return list;
}

/** Check one guess. → { ok, pts, tier, label, rank, n, proof } */
export function check(E, key, id) {
  const list = answers(E, key); if (!list) return { ok: false, error: "Unknown prompt" };
  const a = list.find((y) => y.id === id);
  return a ? { ok: true, pts: a.pts, tier: a.tier, label: a.label, rank: a.rank, n: list.length, proof: a.proof, est: a.est } : { ok: false, n: list.length };
}
export const dailyKey = (date) => `daily:${date}`;
