import { test } from "node:test";
import assert from "node:assert/strict";
import { clutchFromSummary, sumClutch, isClutch } from "../service/clutch.js";
import { pollsFor } from "../ui/awards-extra.js";

const play = (period, clock, home, away, extra = {}) => ({ period: { number: period }, clock: { displayValue: clock }, homeScore: home, awayScore: away, scoringPlay: false, scoreValue: 0, shootingPlay: false, ...extra });
const summary = (plays, homeWon = true) => ({ plays, header: { competitions: [{ competitors: [{ homeAway: "home", team: { id: "1" }, winner: homeWon, score: "100" }, { homeAway: "away", team: { id: "2" }, winner: !homeWon, score: "98" }] }] } });

test("clutch time follows the NBA definition: last 5:00 of the 4th/OT, within 5 before the play", () => {
  assert.equal(isClutch(4, 300, 5), true);
  assert.equal(isClutch(4, 301, 0), false);
  assert.equal(isClutch(3, 10, 0), false);
  assert.equal(isClutch(5, 120, 6), false);
  const g = clutchFromSummary(summary([
    play(3, "1:00", 80, 80, { shootingPlay: true, scoringPlay: true, scoreValue: 2, team: { id: "1" }, participants: [{ athlete: { id: "9" } }], text: "A makes layup" }),   // 3rd quarter: not clutch
    play(4, "6:10", 90, 88, { shootingPlay: true, scoringPlay: true, scoreValue: 2, team: { id: "1" }, participants: [{ athlete: { id: "9" } }], text: "A makes jumper" }),   // > 5:00 left
    play(4, "4:30", 95, 90, { shootingPlay: true, scoringPlay: true, scoreValue: 3, team: { id: "1" }, participants: [{ athlete: { id: "9" } }], text: "A makes 26-foot three point jumper" }), // 92-90 before → clutch
    play(4, "3:00", 95, 90, { shootingPlay: true, team: { id: "2" }, participants: [{ athlete: { id: "7" } }], text: "B misses 24-foot three point jumper" }),
    play(4, "2:00", 96, 90, { shootingPlay: true, scoringPlay: true, scoreValue: 1, team: { id: "1" }, participants: [{ athlete: { id: "9" } }], type: { text: "Free Throw - 1 of 2" }, text: "A makes free throw 1 of 2" }), // 95-90 before → clutch
    play(4, "1:00", 99, 90, { shootingPlay: true, scoringPlay: true, scoreValue: 3, team: { id: "1" }, participants: [{ athlete: { id: "9" } }], text: "A makes three point jumper" }),  // 96-90 before → not clutch
  ]));
  assert.deepEqual(g.players["9"], { pts: 4, fgm: 1, fga: 1, fg3m: 1, fg3a: 1, ftm: 1, fta: 1 });
  assert.deepEqual(g.players["7"], { pts: 0, fgm: 0, fga: 1, fg3m: 0, fg3a: 1, ftm: 0, fta: 0 });
  assert.deepEqual(g.teams, { 1: { won: true }, 2: { won: false } });
  assert.equal(clutchFromSummary(summary([play(4, "2:00", 110, 90)])), null, "a blowout has no clutch time");
  const season = sumClutch([g, g, null]);
  assert.equal(season.players["9"].pts, 8); assert.equal(season.players["9"].games, 2);
  assert.deepEqual(season.teams["1"], { w: 2, l: 0 });
});

test("prediction polls cover all seven awards from the live model", () => {
  const pl = (id) => ({ player: { id, name: `P${id}`, teamAbbr: "BOS", team: {} } });
  const lad = { leaders: [pl(1), pl(2), pl(3)] };
  const model = { awards: { mvp: lad, roy: lad, dpoy: lad, mip: lad, smoy: lad, clutch: lad, coy: { leaders: [{ team: { id: 5, abbr: "BOS", displayName: "Boston Celtics" }, coach: "Coach A" }, { team: { id: 6, abbr: "NY", displayName: "New York Knicks" }, coach: "Coach B" }] } } };
  const polls = pollsFor(model);
  assert.deepEqual(polls.map((p) => p.key), ["mvp", "roy", "dpoy", "mip", "smoy", "clutch", "coy"]);
  assert.ok(polls.every((p) => /^[a-z0-9-]{3,48}$/.test(p.id) && p.opts.every((o) => /^[0-9]{1,12}$/.test(o.id))), "ids pass the poll API's validation");
  assert.equal(polls.at(-1).opts[0].name, "Coach A");
});
