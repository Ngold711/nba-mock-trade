import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { makeRound, scored, checkAnswer, tier, dailyKey, fame, ROUND } from "../service/rare.js";

const P = JSON.parse(readFileSync(new URL("../player_facts.json", import.meta.url), "utf8")).players;
const by = (n) => P.find((p) => p.n === n);

test("Rare Air: every daily round for a year has 6 distinct prompts with 15+ answers", () => {
  const d0 = new Date("2026-12-01T12:00:00Z");
  for (let i = 0; i < 365; i++) {
    const d = new Date(d0.getTime() + i * 864e5).toISOString().slice(0, 10);
    const r = makeRound(P, dailyKey(d));
    assert.equal(r.prompts.length, ROUND, d);
    assert.equal(new Set(r.prompts.map((p) => p.key)).size, ROUND, d);
    const cats = r.prompts.flatMap((p) => p.key.split("+"));
    assert.equal(new Set(cats).size, cats.length, `${d}: a category repeats`);
    for (const p of r.prompts) assert.ok(p.n >= 15 && scored(P, p.key).length === p.n, `${d} ${p.label}`);
  }
});

test("Rare Air: same seed, same round; prompts carry no answers", () => {
  const a = makeRound(P, "rand:abc123"), b = makeRound(P, "rand:abc123");
  assert.deepEqual(a, b);
  assert.ok(!JSON.stringify(a).includes('"id"'));
});

test("Rare Air: rarest answer scores 100, superstar scores low, wrong answer fails", () => {
  const s = scored(P, "team:LAL");
  assert.equal(s[0].score, 100); assert.equal(s.at(-1).score, 1);
  const lebron = checkAnswer(P, "team:LAL", by("LeBron James").id), kobe = checkAnswer(P, "team:LAL", by("Kobe Bryant").id);
  assert.ok(lebron.ok && kobe.ok && lebron.score < 10 && kobe.score < 10);
  assert.ok(fame(by("Michael Jordan")) > fame(by("Brian Cardinal")));
  assert.equal(checkAnswer(P, "team:LAL", by("Tim Duncan").id).ok, false);
  assert.equal(checkAnswer(P, "nope", by("Tim Duncan").id).ok, false);
  assert.equal(tier(100), "Deep cut"); assert.equal(tier(50), "Solid"); assert.equal(tier(2), "Obvious");
});
