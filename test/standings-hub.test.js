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

import { conferenceTables, leagueTable, divisionTables, clinchCode, cupSeeds, cupGroupExtras, CUP_GROUP_NAMES, DIVISIONS } from "../service/standings-hub.js";
test("NBA-app views: conference seeds, league GB from the leader, division tables, clinch codes", () => {
  const T = (abbr, w, l, seed, extra = {}) => ({ team: { abbr }, wins: w, losses: l, pctText: (w / (w + l)).toFixed(3).replace(/^0/, ""), gb: "-", seed, streak: "W2", ...extra });
  const confs = [{ name: "Eastern Conference", teams: [T("BOS", 20, 4, 1, { clincher: "x" }), T("NY", 18, 6, 2, { gb: "2" }), T("PHI", 10, 14, 3, { gb: "10", clincher: "y" })] },
    { name: "Western Conference", teams: [T("OKC", 22, 2, 1, { clincher: "z" }), T("SA", 12, 12, 2, { gb: "10", clincher: "e" })] }];
  const c = conferenceTables(confs);
  assert.deepEqual(c.map((x) => x.title), ["EAST", "WEST"]);
  assert.deepEqual(c[0].rows.map((r) => [r.rank, r.abbr, r.clinch]), [[1, "BOS", "x"], [2, "NY", ""], [3, "PHI", "a"]]);
  assert.deepEqual(c[1].rows.map((r) => r.clinch), ["w", "o"]);
  const L = leagueTable(confs)[0];
  assert.equal(L.title, "TEAMS"); assert.deepEqual(L.rows.map((r) => [r.abbr, r.gb]), [["OKC", "-"], ["BOS", "2"], ["NY", "4"], ["SA", "10"], ["PHI", "12"]]);
  const D = divisionTables(confs);
  assert.deepEqual(D.map((d) => d.title), ["ATLANTIC", "CENTRAL", "SOUTHEAST", "NORTHWEST", "PACIFIC", "SOUTHWEST"]);
  assert.deepEqual(D[0].rows.map((r) => [r.abbr, r.gb]), [["BOS", "-"], ["NY", "2"], ["PHI", "10"]]);
  assert.equal(Object.values(DIVISIONS).flat().flatMap(([, l]) => l).length, 30);
  assert.equal(clinchCode("", "BOS"), ""); assert.equal(clinchCode("pb", "MIA"), "pi"); assert.equal(clinchCode("y", "LAL"), "p");
});
test("NBA Cup: published group letters, seeds 1–3 + wild card 4, group GB/PCT/streak", () => {
  assert.equal(Object.keys(CUP_GROUP_NAMES[2027]).length, 6);
  const t = (abbr, w, l, diff, extra = {}) => ({ abbr, w, l, diff, pf: 100, ...extra });
  const groups = [{ conf: "East", teams: [t("DET", 4, 0, 40, { groupWinner: true }), t("TOR", 3, 1, 5)] }, { conf: "East", teams: [t("ATL", 3, 1, 20, { groupWinner: true }), t("BOS", 3, 1, 10, { wildCard: true })] },
    { conf: "East", teams: [t("PHI", 3, 1, 30, { groupWinner: true })] }];
  assert.deepEqual(cupSeeds(groups), { DET: 1, PHI: 2, ATL: 3, BOS: 4 });
  const g = (h, a, hs, as) => ({ note: "NBA Cup - Group Play", state: "post", date: `2026-11-0${hs % 9}`, home: { abbr: h, score: hs }, away: { abbr: a, score: as } });
  cupGroupExtras(groups.slice(0, 1), [g("DET", "TOR", 110, 100)]);
  assert.deepEqual([groups[0].teams[1].gb, groups[0].teams[1].pct, groups[0].teams[1].streak, groups[0].teams[0].streak], ["1", ".750", "L1", "W1"]);
});
