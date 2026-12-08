// Ambient ticker lanes: real data only, 8 lanes, honest cap labels.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildAmbient, scoreItems, nightlyItems, leaderItems, capItems, newsItems } from "../service/ambient.js";

const sb = { games: [
  { status: { state: "post" }, away: { abbr: "BOS", score: 114, leaders: [{ category: "Pts", value: "31", athlete: { name: "Jayson Tatum" } }] }, home: { abbr: "DET", score: 108, leaders: [] } },
  { status: { state: "pre", shortDetail: "12/8 - 7:00 PM EST" }, away: { abbr: "SA" }, home: { abbr: "MEM" } },
] };
const P = (name, pts, blk, gp = 20) => ({ name, stats: { gp, pts, blk, reb: 5, ast: 5, stl: 1, tpm: 2 } });

test("scores: finals and scheduled tips", () => {
  assert.deepEqual(scoreItems(sb).map((x) => x.t), ["BOS 114 • DET 108 F", "SA @ MEM 12/8 - 7:00 PM ET"]);
});
test("nightly movers come from real game leaders, skipping unplayed games", () => {
  assert.deepEqual(nightlyItems(sb).map((x) => x.t), ["TATUM 31 PTS ▲ BOS"]);
});
test("season leaders: per-game, qualified by games played, #1 flagged", () => {
  const items = leaderItems([P("Luka Doncic", 35.9, 0.6), P("Victor Wembanyama", 31.4, 3.7), P("Short Sample", 50, 9, 2)], [["pts", "PPG"], ["blk", "BPG"]]);
  assert.equal(items[0].t, "DONCIC 35.9 PPG ▲ #1");
  assert.ok(items.some((x) => x.t === "WEMBANYAMA 3.7 BPG ▲ #1"));
  assert.ok(!items.some((x) => /SAMPLE/.test(x.t)));
});
test("cap lines are labeled as projections when they are", () => {
  const c = capItems({ season: "2026-27", projected: true, salaryCap: 165, taxLine: 201, firstApron: 209, secondApron: 222 });
  assert.equal(c[0].t, "2026-27 CAP $165.0M (PROJ.)"); assert.equal(c[3].t, "2ND APRON $222.0M");
  assert.deepEqual(capItems(null), []);
});
test("news: newest first, team-tagged, clipped", () => {
  const n = newsItems([{ date: "2026-12-07", description: "Older" }, { date: "2026-12-08", description: "x".repeat(200), team: { abbr: "TOR" } }]);
  assert.ok(n[0].t.startsWith("TOR: XXX") && n[0].t.endsWith("…")); assert.equal(n[1].t, "OLDER");
});
test("always 8 lanes; empty sources fall back to court accents, never invented data", () => {
  const lanes = buildAmbient({});
  assert.equal(lanes.length, 8);
  assert.ok(lanes.every((l) => l.length && l.every((x) => x.k === "court")));
  const full = buildAmbient({ today: sb, yesterday: sb, players: [P("A B", 20, 1)], moves: [{ description: "News" }], cba: { salaryCap: 165, taxLine: 201, firstApron: 209, secondApron: 222 } });
  assert.equal(full.length, 8); assert.ok(full.flat().some((x) => x.k === "cap"));
});
