import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeGrid, checkCell, makeReverse, checkReverse, answers, CAT, CATEGORIES, MIN_ANSWERS } from "../service/grid.js";
import { makeRun, promptFromKey, graded, CHAPTERS, fame } from "../service/deepbench.js";
import { createJsonStore } from "../service/accounts-store.js";

const F = JSON.parse(readFileSync(new URL("../player_facts.json", import.meta.url), "utf8"));
const P = F.players, by = (n) => P.find((p) => p.n === n);

test("player facts: real careers come through", () => {
  assert.ok(P.length > 5000);
  const mj = by("Michael Jordan");
  assert.deepEqual([mj.aw.mvp, mj.aw.champ, mj.aw.fmvp, mj.dp, mj.col], [5, 6, 6, 3, "UNC"]);
  assert.equal(by("Steve Nash").c5, 1);
  assert.equal(by("Ben Wallace").dp, null, "undrafted");
  assert.ok(by("Reggie Miller").tm.IND >= 18);
});

test("HoopGrids: every cell has several answers, guesses are checked server-side, categories cover the spec", () => {
  for (const id of ["ten5", "ten10", "fr5", "fr1", "d1980", "act", "lt500", "pts20k", "c5", "tp40", "champ", "fmvp", "smoy", "anba", "adef", "pick1", "round2", "undrafted", "col:duke", "col:texas"]) assert.ok(CAT[id], id);
  assert.equal(CATEGORIES.filter((c) => c.group === "team").length, 30);
  for (const seed of ["daily:2026-12-05", "daily:2026-12-06", "rand:abc", "rand:xyz"]) {
    const g = makeGrid(P, seed);
    assert.ok(g.counts.flat().every((n) => n >= MIN_ANSWERS), seed);
    const a = answers(P, CAT[g.rows[0].id], CAT[g.cols[0].id]);
    assert.equal(checkCell(P, g, 0, 0, a[0]), true);
    assert.equal(checkCell(P, g, 0, 0, "nobody"), false);
  }
  assert.deepEqual(makeGrid(P, "daily:2026-12-05"), makeGrid(P, "daily:2026-12-05"), "deterministic per seed");
  const rv = makeReverse(P, "t1");
  assert.equal(new Set(rv.board.flat().map((c) => c.id)).size, 9);
  assert.equal(checkReverse(P, rv, rv.answer.rows, rv.answer.cols).ok, true);
  assert.equal(checkReverse(P, rv, [...rv.answer.rows].reverse(), rv.answer.cols).ok, false);
});

test("Deep Bench: 7 prompts, each with a 100-point Hidden Gem, tiers from fame, no repeats", () => {
  const run = makeRun(P, "daily:2026-12-05");
  assert.equal(run.length, 7);
  for (const q of run) { const g = graded(P, promptFromKey(q.key)); assert.ok(g.some((a) => a.points === 100), q.text); assert.ok(g.length >= 6); }
  for (const c of Object.keys(CHAPTERS)) assert.equal(makeRun(P, "c1", { chapter: c }).length, 7, c);
  const a = makeRun(P, "r1"), b = makeRun(P, "r2", { exclude: a.map((x) => x.key) });
  assert.equal(a.filter((x) => b.some((y) => y.key === x.key)).length, 0);
  const lb = graded(P, promptFromKey("multi:4"));
  assert.ok(lb.find((x) => x.name === "Kareem Abdul-Jabbar").points <= 25, "stars score low");
  assert.ok(fame(by("LeBron James")) > fame(by("Udonis Haslem")));
  assert.equal(promptFromKey("nope:1"), null);
});

test("arcade store: global pick counts, history, leaderboards (JSON store)", async () => {
  const s = createJsonStore(join(mkdtempSync(join(tmpdir(), "arc-")), "a.json")); await s.init();
  assert.deepEqual(await s.recordPick("daily:x", "00", "p1"), { count: 1, total: 1 });
  await s.recordPick("daily:x", "00", "p2"); await s.recordPick("daily:x", "00", "p2");
  assert.deepEqual(await s.pickCounts("daily:x"), { "00": { p1: 1, p2: 2 } });
  const u = await s.createUser({ username: "gridder", email: "g@x.co", passwordHash: "h" });
  await s.addArcade({ userId: u.id, game: "grid", seed: "daily:x", score: 240, result: {} });
  await s.addArcade({ userId: u.id, game: "grid", seed: "daily:x", score: 180, result: {} });
  assert.deepEqual((await s.leaderboard("grid", "daily:x", { order: "asc" })).map((r) => [r.username, r.score]), [["gridder", 180]]);
  assert.equal((await s.arcadeFor(u.id, "grid")).length, 2);
});
