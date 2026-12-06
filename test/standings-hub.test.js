// Standings hub: phase auto-selection, NBA Cup groups/wild cards/knockouts, postseason series, seeds and brackets.
import { test } from "node:test";
import assert from "node:assert/strict";
import { slimEvent, phaseFor, cupFromGames, postseasonFromGames, seedsFor, projectedBracket } from "../service/standings-hub.js";

let n = 0;
const ev = ({ note, home, away, hs = null, as = null, state = "post", type = 2, date = "2026-11-01T00:00Z" }) => slimEvent({
  id: String(++n), date, season: { type, year: 2027 }, status: { type: { state, shortDetail: state === "post" ? "Final" : "7:30 PM" } },
  competitions: [{ notes: note ? [{ headline: note }] : [], competitors: [
    { homeAway: "home", score: hs == null ? "" : String(hs), team: { id: home, abbreviation: home, shortDisplayName: home } },
    { homeAway: "away", score: as == null ? "" : String(as), team: { id: away, abbreviation: away, shortDisplayName: away } }] }],
});
const G = "NBA Cup - Group Play";

test("slimEvent reads notes, teams, scores, state", () => {
  const g = ev({ note: G, home: "ATL", away: "BOS", hs: 110, as: 100 });
  assert.equal(g.note, G); assert.equal(g.home.abbr, "ATL"); assert.equal(g.home.score, 110); assert.equal(g.state, "post");
  assert.equal(ev({ home: "A", away: "B", state: "pre" }).home.score, null);
});

test("phaseFor: Cup game today → cup; postseason → playoffs; else regular", () => {
  assert.equal(phaseFor({ todayGames: [ev({ note: "NBA Cup - Quarterfinals", home: "A", away: "B" })] }), "cup");
  assert.equal(phaseFor({ todayGames: [ev({ home: "A", away: "B", type: 5 })] }), "playoffs");
  assert.equal(phaseFor({ todayGames: [ev({ home: "A", away: "B" })], now: new Date("2027-01-10"), lastRegularDate: "2027-04-11T07:00Z" }), "regular");
  // off day between playoff rounds
  assert.equal(phaseFor({ todayGames: [], now: new Date("2027-05-02T12:00Z"), lastRegularDate: "2027-04-11T07:00Z", seasonEnd: "2027-06-26T06:59Z" }), "playoffs");
  assert.equal(phaseFor({ todayGames: [], now: new Date("2027-08-01"), lastRegularDate: "2027-04-11T07:00Z", seasonEnd: "2027-06-26T06:59Z" }), "regular");
});

// two 5-team round-robin groups per conference: East {A1..A5},{B1..B5}; West {C1..C5},{D1..D5}
function roundRobin(prefix, results) {
  const t = [1, 2, 3, 4, 5].map((i) => prefix + i), out = [];
  for (let i = 0; i < 5; i++) for (let j = i + 1; j < 5; j++) {
    const [hs, as] = results(t[i], t[j]); out.push(ev({ note: G, home: t[i], away: t[j], hs, as }));
  }
  return out;
}
const conf = (a) => (/^[AB]/.test(a) ? "East" : "West");

test("cupFromGames derives groups, ranks with head-to-head, picks wild cards", () => {
  // lower index wins by 10, except A2 beats A1 (A1 and A2 both 3-1 → head-to-head A2 first)
  const res = (x, y) => (x === "A1" && y === "A2" ? [90, 100] : [100, 90]);
  // in group B, everyone beats B5 by 30 so B2 (3-1) has a big differential for the wild card
  const resB = (x, y) => (y === "B5" ? [130, 100] : [100, 90]);
  const games = [...roundRobin("A", res), ...roundRobin("B", resB), ...roundRobin("C", res), ...roundRobin("D", res)];
  const cup = cupFromGames(games, conf);
  assert.equal(cup.groups.length, 4);
  assert.ok(cup.groupPlayComplete);
  const a = cup.groups.find((g) => g.teams.some((t) => t.abbr === "A1"));
  assert.equal(a.name, "East Group 1"); assert.equal(a.conf, "East");
  assert.deepEqual(a.teams.slice(0, 2).map((t) => t.abbr), ["A2", "A1"]);
  assert.ok(a.teams[0].groupWinner);
  const eastWc = cup.groups.filter((g) => g.conf === "East").flatMap((g) => g.teams).find((t) => t.wildCard);
  assert.equal(eastWc.abbr, "B2"); // 3-1 with +50 beats A1's 3-1 with +20
  const named = cupFromGames(games, conf, { [a.key]: "East Group A" });
  assert.ok(named.groups.some((g) => g.name === "East Group A"));
});

test("cupFromGames collects knockout games; null without group play", () => {
  const games = [...roundRobin("A", () => [100, 90]),
    ev({ note: "NBA Cup - Quarterfinals", home: "A1", away: "B1", hs: 100, as: 95, date: "2026-12-05T00:00Z" }),
    ev({ note: "NBA Cup - Semifinals", home: "A1", away: "TBD", state: "pre", date: "2026-12-08T05:00Z" }),
    ev({ note: "NBA Cup Championship", home: "TBD", away: "TBD", state: "pre", date: "2026-12-12T01:00Z" })];
  const k = cupFromGames(games, conf).knockout;
  assert.equal(k.qf.length, 1); assert.equal(k.sf.length, 1); assert.ok(k.final);
  assert.equal(cupFromGames([ev({ home: "A", away: "B" })], conf), null);
});

const confs = () => ["Eastern Conference", "Western Conference"].map((name, c) => ({ name, teams: Array.from({ length: 15 }, (_, i) => ({
  seed: i + 1, wins: 60 - i * 2, losses: 22 + i * 2, team: { abbr: `${c ? "W" : "E"}${i + 1}`, name: `T${i + 1}`, id: String(c * 100 + i) } })) }));

test("postseasonFromGames: play-in slots, series wins, winner and next game", () => {
  const games = [
    ev({ note: "NBA Play-In - East - 7th Place vs 8th Place", home: "E7", away: "E8", hs: 100, as: 90, type: 5 }),
    ev({ note: "NBA Play-In - East - 9th Place vs 10th Place", home: "E9", away: "E10", hs: 100, as: 90, type: 5 }),
    ev({ note: "NBA Play-In - East - 8th Seed Game", home: "E8", away: "E9", hs: 80, as: 90, type: 5 }),
    ...[1, 2, 3].map((i) => ev({ note: `East 1st Round - Game ${i}`, home: "E1", away: "E9", hs: 110, as: 100, type: 3, date: `2027-04-2${i}T00:00Z` })),
    ev({ note: "East 1st Round - Game 4", home: "E9", away: "E1", state: "pre", type: 3, date: "2027-04-25T00:00Z" }),
  ];
  const ps = postseasonFromGames(games);
  assert.ok(ps.started);
  assert.deepEqual(ps.playIn.map((g) => g.slot), ["7v8", "9v10", "8th"]);
  assert.equal(ps.series.length, 1);
  const s = ps.series[0];
  assert.equal(s.roundName, "First Round"); assert.equal(s.conf, "East");
  assert.equal(s.teams.find((t) => t.abbr === "E1").wins, 3); assert.equal(s.winner, null);
  assert.equal(s.next.date, "2027-04-25T00:00Z"); assert.equal(s.gamesPlayed, 3);
  const seeds = seedsFor(confs(), ps.playIn).East;
  assert.equal(seeds.length, 10);
  assert.equal(seeds.find((t) => t.abbr === "E7").playIn, "Won Play-In · #7 seed");
  assert.equal(seeds.find((t) => t.abbr === "E9").finalSeed, 8);
  assert.equal(seeds.find((t) => t.abbr === "E8").playIn, "Out in Play-In");
  assert.equal(seeds.find((t) => t.abbr === "E10").playIn, "Out in Play-In");
  assert.equal(postseasonFromGames([]).started, false);
});

test("projectedBracket: Play-In 7v8 / 9v10 and 1v8, 4v5, 3v6, 2v7", () => {
  const b = projectedBracket(confs());
  assert.deepEqual(b.East.playIn.map((m) => [m.a.seed, m.b.seed]), [[7, 8], [9, 10]]);
  assert.deepEqual(b.West.firstRound.map(([a, x]) => [a.seed, x.seed]), [[1, 8], [4, 5], [3, 6], [2, 7]]);
  assert.ok(b.East.firstRound[0][1].tbd);
});
