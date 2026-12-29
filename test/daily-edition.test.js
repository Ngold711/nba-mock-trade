// The Hooptrax Daily: press times, windows, fact selection and the number-check on the editor's copy.
import { test } from "node:test";
import assert from "node:assert/strict";
import { etInstant, latestEditionDate, editionNumber, editionWindow, finalsIn, newsFacts, buildEdition, grounded } from "../service/daily-edition.js";

const lead = (cat, value, id, name) => ({ category: cat, value: String(value), athlete: { id, name, shortName: name.replace(/^(\w)\w* /, "$1. "), headshot: `https://a.espncdn.com/i/headshots/nba/players/full/${id}.png` } });
const game = (id, date, [aa, as], [ha, hs], leaders = [], period = 4) => ({
  id, date, status: { completed: true, period },
  away: { abbr: aa, name: aa + "s", score: as, logo: "", leaders: leaders.filter((l) => l.side === "a").map((l) => l.l) },
  home: { abbr: ha, name: ha + "s", score: hs, logo: "", leaders: leaders.filter((l) => l.side === "h").map((l) => l.l) },
});

test("press time is 10:00 PM Eastern in winter and summer; editions number from Dec 6, 2026", () => {
  assert.equal(new Date(etInstant("2026-12-29")).toISOString(), "2026-12-30T03:00:00.000Z");
  assert.equal(new Date(etInstant("2026-07-01")).toISOString(), "2026-07-02T02:00:00.000Z");
  assert.equal(latestEditionDate(new Date("2026-12-29T02:59:00Z")), "2026-12-27");   // 9:59 PM ET Dec 28: not yet
  assert.equal(latestEditionDate(new Date("2026-12-29T03:00:00Z")), "2026-12-28");   // 10:00 PM ET Dec 28
  assert.equal(editionNumber("2026-12-29"), 24);
});

test("finals are placed in the 24-hour window by estimated finish; rumors never make the paper", () => {
  const w = editionWindow("2026-12-28");                                // 03:00Z Dec 28 → 03:00Z Dec 29
  const sb = { games: [game("1", "2026-12-28T00:30Z", ["AAA", 90], ["BBB", 100]), game("2", "2026-12-29T00:00Z", ["CCC", 101], ["DDD", 99]), game("3", "2026-12-29T01:30Z", ["EEE", 1], ["FFF", 2])] };
  assert.deepEqual(finalsIn([sb, sb], w).map((g) => g.gameId), ["2"]);  // 1 finished before the window, 3 after; no duplicates
  const items = [
    { id: "a", tab: "move", kind: "trade", source: "espn", official: true, date: "2026-12-28T15:00:00Z", title: "Acquired G A from X.", team: { abbr: "BBB", name: "B Team" } },
    { id: "w", tab: "move", kind: "contract", source: "web", date: "2026-12-28T15:00:00Z", title: "NBA superstar signs new $220 million extension" },
    { id: "b", tab: "rumor", kind: "rumor", date: "2026-12-28T15:00:00Z", title: "Team eyeing star" },
    { id: "c", tab: "injury", kind: "injury", source: "playerNews", status: "Questionable", date: "2026-12-28T15:00:00Z", title: "X (ankle) is questionable." },
    { id: "e", tab: "rumor", kind: "news", source: "espnNews", url: "https://espn.com/x", date: "2026-12-28T15:00:00Z", title: "Where to watch the Christmas games" },
    { id: "f", tab: "move", kind: "contract", source: "espnNews", date: "2026-12-28T15:00:00Z", title: "Celtics extend win streak to 11" },
    { id: "d", tab: "move", kind: "signing", date: "2026-12-27T15:00:00Z", title: "Signed old news." },
  ];
  const got = newsFacts(items, w);
  assert.deepEqual(got.map((x) => x.id), ["a", "f"]);                   // no rumor, aggregator, fluff, minor injury or old item
  assert.equal(got[1].kind, "news");                                    // an unofficial "extend" headline is news, not a contract
});

test("the editor's copy must only use numbers from its facts; otherwise the data copy is used", async () => {
  assert.ok(grounded("Smith scored 41 in a 120-118 win", "Smith 41 PTS. 120 118"));
  assert.ok(!grounded("Smith scored 44", "Smith 41 PTS"));
  const sb = { games: [game("9", "2026-12-28T23:00Z", ["AAA", 118], ["BBB", 120], [{ side: "h", l: lead("Pts", 41, "7", "Joe Smith") }])] };
  const archive = [
    { source: "espn", official: true, id: "t1", tab: "move", kind: "trade", date: "2026-12-28T15:00:00Z", title: "Acquired G Al Jones from the C Team.", team: { abbr: "BBB", name: "B Team" } },
    { source: "espn", official: true, id: "t2", tab: "move", kind: "signing", date: "2026-12-28T16:00:00Z", title: "Signed F Bo Lee to a contract.", team: { abbr: "AAA", name: "A Team" } },
    { source: "espn", official: true, id: "t3", tab: "move", kind: "release", date: "2026-12-28T17:00:00Z", title: "Waived G Cy Doe.", team: { abbr: "CCC", name: "C Team" } },
  ];
  const good = async () => JSON.stringify({ lead: { ref: 1, headline: "Bs land Al Jones", story: "The B Team acquired Al Jones." },
    briefs: [{ ref: 2, headline: "Smith drops 41", text: "Joe Smith scored 41 in a 120-118 win." }, { ref: 3, headline: "As sign Lee", text: "Bo Lee signed." }, { ref: 4, headline: "Cs waive Doe", text: "Cy Doe was waived." }] });
  const e1 = await buildEdition("2026-12-28", { scoreboards: [sb], archive, ai: good });
  assert.equal(e1.editor, "gemini"); assert.equal(e1.lead.headline, "Bs land Al Jones"); assert.equal(e1.wire.length, 3);
  assert.equal(e1.scores.length, 1); assert.equal(e1.scores[0].top, "J. Smith: 41 PTS");
  const bad = async () => JSON.stringify({ lead: { ref: 1, headline: "Bs land Al Jones for 3 firsts", story: "A 3-pick deal." }, briefs: [] });
  const e2 = await buildEdition("2026-12-28", { scoreboards: [sb], archive, ai: bad });
  assert.equal(e2.editor, "data"); assert.ok(!/3 firsts/.test(e2.lead.headline)); assert.equal(e2.wire.length, 3);
  const e3 = await buildEdition("2026-12-28", { scoreboards: [sb], archive, ai: async () => { throw new Error("down"); } });
  assert.equal(e3.editor, "data"); assert.equal(e3.lead.headline, "Team Trades Al Jones"); assert.equal(e3.lead.kind, "trade"); assert.match(e3.lead.story, /^The B Team acquired G Al Jones/);
});

test("player names come out of official log lines; one item per story", async () => {
  const { whoIn } = await import("../service/daily-edition.js");
  assert.equal(whoIn("Portland Trail Blazers signed guard Gary Trent Jr. to a Rest-of-Season Contract."), "Gary Trent Jr");
  assert.equal(whoIn("Waived G DeMar DeRozan."), "DeMar DeRozan");
  const w = editionWindow("2026-12-28"), at = "2026-12-28T15:00:00Z";
  const got = newsFacts([
    { id: "1", tab: "rumor", kind: "news", source: "espnNews", url: "https://espn.com/a", date: at, title: "Knicks lock up Karl-Anthony Towns with four-year, $220 million extension" },
    { id: "2", tab: "move", kind: "contract", source: "playerNews", date: "2026-12-28T16:00:00Z", title: "Towns agreed to a four-year, $220 million extension with the Knicks", player: { name: "Karl-Anthony Towns" } },
    { id: "3", tab: "move", kind: "assignment", source: "playerNews", date: at, title: "Brooklyn recalled Saraf from the G League's Long Island Nets" },
  ], w);
  assert.equal(got.length, 1); assert.equal(got[0].w, 88);
});
