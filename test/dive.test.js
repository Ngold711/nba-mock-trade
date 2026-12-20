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
