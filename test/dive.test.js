import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { enrich, makeRound, answers, check, dailyKey, PROMPTS, ROUND, MIN_ANSWERS, TIERS } from "../service/dive-engine.js";

const J = (f) => JSON.parse(readFileSync(new URL(`../${f}`, import.meta.url), "utf8"));
const F = J("player_facts.json"), E = enrich(F.players, J("niche_seasons.json"), J("nba_history.json"), J("ratings_2k27.json"));
const id = (n) => F.players.find((p) => p.n === n).id;
const ok = (k, n) => check(E, k, id(n)).ok;

test("Hoop Dive: a year of daily dives, 7 distinct prompts each, all with 12+ proven answers", () => {
  const d0 = Date.parse("2026-12-01T12:00:00Z");
  for (let i = 0; i < 365; i++) {
    const d = new Date(d0 + i * 864e5).toISOString().slice(0, 10), r = makeRound(E, dailyKey(d));
    assert.equal(r.prompts.length, ROUND, d);
    assert.equal(new Set(r.prompts.map((p) => p.key)).size, ROUND, d);
    const teams = r.prompts.flatMap((p) => [p.team, p.team2]).filter(Boolean);
    assert.equal(new Set(teams).size, teams.length, `${d}: a team repeats`);
    for (const p of r.prompts) { const a = answers(E, p.key); assert.ok(a.length >= MIN_ANSWERS && a.every((x) => x.proof), `${d} ${p.label}`); }
  }
});

test("Hoop Dive: two-part prompts are true in the same seasons", () => {
  assert.equal(ok("PHI@dec:2000", "Charles Barkley"), false);   // 76er only through 1992
  assert.equal(ok("PHI@dec:2000", "Allen Iverson"), true);
  assert.equal(ok("BOS@ppg25", "Kyrie Irving"), false);         // 24.4 with Boston
  assert.equal(ok("CLE@ppg25", "Kyrie Irving"), true);
  assert.equal(ok("OKC@dec:2000", "Ray Allen"), false);         // Seattle SuperSonics, not the Thunder
  assert.equal(ok("OKC@dec:2000", "Kevin Durant"), true);
  assert.equal(ok("CHA@dec:2000", "Chris Paul"), false);        // New Orleans Hornets
  assert.equal(ok("OKC@title", "Gary Payton"), false);          // no Thunder title
  assert.equal(ok("BOS+LAL", "Rick Fox"), true);
  assert.equal(ok("aw:smoy", "Manu Ginóbili"), true);
  assert.equal(ok("aw:smoy", "Tim Duncan"), false);
});

test("Hoop Dive: tiers follow fame; cult heroes score 15; unknown prompt fails", () => {
  const a = answers(E, "LAL@dec:2010");
  assert.equal(a[0].tier, "unicorn"); assert.equal(a.at(-1).tier, "star");
  assert.equal(check(E, "LAL@dec:2010", id("Alex Caruso")).pts, 15);
  assert.deepEqual(TIERS.map((t) => t.pts), [100, 85, 60, 30, 15, 10]);
  assert.equal(check(E, "nope", id("Kobe Bryant")).ok, false);
  assert.ok(Object.keys(PROMPTS).length > 500);
});

test("Hoop Dive: draft, MVP, teammate and team All-Star prompts are proven", async () => {
  const { RANKS, rankFor, METERS, ZONES } = await import("../service/dive-engine.js");
  assert.equal(ok("pick1noas", "Greg Oden"), true);
  assert.equal(ok("pick1noas", "LeBron James"), false);
  assert.equal(ok("aw:mvp", "Derrick Rose"), true);
  assert.equal(ok("mate:mj", "Scottie Pippen"), true);
  assert.equal(ok("mate:mj", "Michael Jordan"), false);       // not his own teammate
  assert.equal(ok("mate:kobe", "Shaquille O'Neal"), true);
  assert.equal(ok("mate:kobe", "Tim Duncan"), false);
  assert.equal(ok("CHI@as", "Michael Jordan"), true);
  assert.equal(ok("CHI@as", "Kobe Bryant"), false);
  assert.equal(ok("class:2003", "Dwyane Wade"), true);
  assert.equal(METERS * 700, 7000); assert.equal(ZONES.at(-1)[1], "The Hardwood Trench");
  assert.deepEqual([0, 150, 151, 250, 251, 351, 449, 450, 700].map(rankFor), ["Rookie", "Rookie", "Starter", "Starter", "All-Star", "All-NBA", "All-NBA", "Hall of Fame Unicorn", "Hall of Fame Unicorn"]);
  assert.equal(RANKS.length, 5);
  const a = answers(E, "aw:mvp"); assert.ok(a.every((x) => x.est > 0) && a.at(-1).est > a[0].est);
});
