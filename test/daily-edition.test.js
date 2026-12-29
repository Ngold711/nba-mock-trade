// The Hooptrax Daily: press timing per slate, story selection by significance, and the number-check on the editor's copy.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createJsonStore } from "../service/accounts-store.js";
import { etInstant, editionNumber, pressTime, PRINT_DELAY_MS, newsFacts, buildEdition, grounded, whoIn, gameWeight, slateFinals } from "../service/daily-edition.js";

const lead = (cat, value, id, name) => ({ category: cat, value: String(value), athlete: { id, name, shortName: name.replace(/^(\w)\w* /, "$1. "), headshot: `https://a.espncdn.com/i/headshots/nba/players/full/${id}.png` } });
const game = (id, date, [aa, as], [ha, hs], leaders = [], status = { completed: true, period: 4, state: "post" }) => ({
  id, date, status,
  away: { abbr: aa, name: aa + "s", score: as, logo: "", leaders: leaders.filter((l) => l.side === "a").map((l) => l.l) },
  home: { abbr: ha, name: ha + "s", score: hs, logo: "", leaders: leaders.filter((l) => l.side === "h").map((l) => l.l) },
});
const WIN = { start: Date.parse("2026-12-28T06:00:00Z"), end: Date.parse("2026-12-29T06:00:00Z") };

test("off days print at 11:00 PM Eastern (EST and EDT); editions number from Dec 6, 2026", () => {
  assert.equal(new Date(etInstant("2026-12-29")).toISOString(), "2026-12-30T04:00:00.000Z");
  assert.equal(new Date(etInstant("2026-07-01")).toISOString(), "2026-07-02T03:00:00.000Z");
  assert.equal(editionNumber("2026-12-29"), 24);
  const t = pressTime("2027-02-13", [], { now: Date.parse("2027-02-14T03:59:00Z") });
  assert.equal(t.offDay, true); assert.equal(t.ready, false);
  assert.equal(pressTime("2027-02-13", [], { now: Date.parse("2027-02-14T04:00:00Z") }).ready, true);
});

test("a slate prints 5 minutes after its last game goes final, late West Coast games included", () => {
  const live = { completed: false, period: 3, state: "in", name: "STATUS_IN_PROGRESS" };
  const games = [game("1", "2026-12-29T00:00Z", ["A", 1], ["B", 2]), game("2", "2026-12-29T03:00Z", ["C", 1], ["D", 2], [], live)];
  const now = Date.parse("2026-12-29T05:20:00Z");                       // 12:20 AM ET, the 10 PM tip still going
  assert.deepEqual(pressTime("2026-12-28", games, { now }), { ready: false, at: null, offDay: false, pending: 1 });
  games[1].status = { completed: true, period: 4, state: "post" };
  const seen = Date.parse("2026-12-29T05:30:00Z");
  assert.equal(pressTime("2026-12-28", games, { now: seen, seenAt: seen }).ready, false);
  const t = pressTime("2026-12-28", games, { now: seen + PRINT_DELAY_MS, seenAt: seen });
  assert.equal(t.ready, true); assert.equal(t.at, seen + PRINT_DELAY_MS);
  // a postponed game doesn't hold the paper
  games.push(game("3", "2026-12-29T01:00Z", ["E", 0], ["F", 0], [], { completed: false, name: "STATUS_POSTPONED", state: "post" }));
  assert.equal(pressTime("2026-12-28", games, { now: seen + PRINT_DELAY_MS, seenAt: seen }).ready, true);
  // long over (backfill after a restart): the estimated press time
  const old = pressTime("2026-12-20", games, { now: Date.parse("2026-12-29T12:00:00Z") });
  assert.equal(old.ready, true); assert.equal(old.at, Date.parse("2026-12-29T03:00Z") + 140 * 60e3 + PRINT_DELAY_MS);
});

test("only ESPN and official sources run; a role player's minor injury and aggregator headlines never do", () => {
  const at = "2026-12-28T15:00:00Z";
  const items = [
    { id: "a", tab: "move", kind: "trade", source: "espn", official: true, date: at, title: "Acquired G A from X.", team: { abbr: "BBB", name: "B Team" } },
    { id: "w", tab: "move", kind: "contract", source: "web", date: at, title: "NBA superstar signs new $220 million extension" },
    { id: "r", tab: "rumor", kind: "rumor", source: "web", date: at, title: "Team eyeing star" },
    { id: "s", tab: "rumor", kind: "rumor", source: "espnNews", date: at, title: "Sources: Bulls exploring trade for Zach Smith" },
    { id: "c", tab: "injury", kind: "injury", source: "playerNews", status: "Questionable", date: at, title: "X (ankle) is questionable." },
    { id: "e", tab: "rumor", kind: "news", source: "espnNews", url: "https://espn.com/x", date: at, title: "Where to watch the Christmas games" },
    { id: "f", tab: "move", kind: "contract", source: "espnNews", date: at, title: "Celtics extend win streak to 11" },
    { id: "d", tab: "move", kind: "signing", source: "espn", official: true, date: "2026-12-27T15:00:00Z", title: "Signed old news." },
  ];
  const got = newsFacts(items, WIN);
  assert.deepEqual(got.map((x) => x.id).sort(), ["a", "f", "s"]);
  assert.equal(got.find((x) => x.id === "s").kind, "rumor");
  assert.equal(got.find((x) => x.id === "f").kind, "news");               // an unofficial "extend" headline is news, not a contract
});

test("the biggest story leads: a star's injury beats a 40-point night; games keep one brief and the score strip", async () => {
  const sb = [game("9", "2026-12-28T23:00Z", ["AAA", 118], ["BBB", 120], [{ side: "h", l: lead("Pts", 41, "7", "Joe Smith") }])];
  const archive = [
    { id: "i1", tab: "injury", kind: "injury", source: "playerNews", status: "Out", date: "2026-12-28T20:00:00Z", title: "Star Man (knee) will miss 4-6 weeks.", player: { name: "Star Man" } },
    { id: "t2", tab: "move", kind: "signing", source: "espn", official: true, date: "2026-12-28T16:00:00Z", title: "Signed F Bo Lee to a contract.", team: { abbr: "AAA", name: "A Team" } },
    { id: "t3", tab: "move", kind: "release", source: "espn", official: true, date: "2026-12-28T17:00:00Z", title: "Waived G Cy Doe.", team: { abbr: "CCC", name: "C Team" } },
    { id: "n4", tab: "rumor", kind: "news", source: "espnNews", url: "https://espn.com/n", date: "2026-12-28T18:00:00Z", title: "League announces new media partner" },
  ];
  const starIn = (t) => (/Star Man/.test(t) ? 93 : 0);
  const e = await buildEdition("2026-12-28", { games: sb, window: WIN, publishedAt: WIN.end, archive, starIn });
  assert.equal(e.lead.kind, "injury"); assert.equal(e.lead.headline, "Star Man Out With Knee Injury");
  assert.equal(e.wire.length, 4); assert.ok(e.wire.some((w) => w.kind === "game"));
  assert.equal(e.scores.length, 1); assert.equal(e.scores[0].top, "J. Smith: 41 PTS");
  assert.equal(e.publishedAt, "2026-12-29T06:00:00.000Z");
  // even if the editor picks the recap, clearly bigger off-court news keeps the banner
  const ai = async () => JSON.stringify({ lead: { ref: 2, headline: "Smith drops 41", story: "Joe Smith scored 41 in a 120-118 win." },
    briefs: [{ ref: 1, headline: "Star Man out", text: "Star Man will miss 4-6 weeks." }, { ref: 3, headline: "x", text: "y" }, { ref: 4, headline: "x", text: "y" }] });
  const e2 = await buildEdition("2026-12-28", { games: sb, window: WIN, publishedAt: WIN.end, archive, starIn, ai });
  assert.equal(e2.lead.kind, "injury"); assert.equal(e2.lead.headline, "Star Man out");
  assert.ok(gameWeight(slateFinals(sb)[0]) < 60);
});

test("the editor's copy must only use numbers from its facts; otherwise the data copy is used", async () => {
  assert.ok(grounded("Smith scored 41 in a 120-118 win", "Smith 41 PTS. 120 118"));
  assert.ok(!grounded("Smith scored 44", "Smith 41 PTS"));
  const archive = [
    { id: "t1", tab: "move", kind: "trade", source: "espn", official: true, date: "2026-12-28T15:00:00Z", title: "Acquired G Al Jones from the C Team.", team: { abbr: "BBB", name: "B Team" } },
    { id: "t2", tab: "move", kind: "signing", source: "espn", official: true, date: "2026-12-28T16:00:00Z", title: "Signed F Bo Lee to a contract.", team: { abbr: "AAA", name: "A Team" } },
  ];
  const bad = async () => JSON.stringify({ lead: { ref: 1, headline: "Bs land Al Jones for 3 firsts", story: "A 3-pick deal." }, briefs: [] });
  const e = await buildEdition("2026-12-28", { games: [], window: WIN, publishedAt: WIN.end, archive, ai: bad });
  assert.equal(e.editor, "data"); assert.equal(e.lead.headline, "Team Trades Al Jones"); assert.match(e.lead.story, /^The B Team acquired G Al Jones/);
  assert.equal(e.offDay, true); assert.equal(e.scores.length, 0);
});

test("player names come out of official log lines; one item per story", () => {
  assert.equal(whoIn("Portland Trail Blazers signed guard Gary Trent Jr. to a Rest-of-Season Contract."), "Gary Trent Jr");
  assert.equal(whoIn("Waived G DeMar DeRozan."), "DeMar DeRozan");
  const at = "2026-12-28T15:00:00Z";
  const got = newsFacts([
    { id: "1", tab: "rumor", kind: "news", source: "espnNews", url: "https://espn.com/a", date: at, title: "Knicks lock up Karl-Anthony Towns with four-year, $220 million extension" },
    { id: "2", tab: "move", kind: "contract", source: "playerNews", date: "2026-12-28T16:00:00Z", title: "Towns agreed to a four-year, $220 million extension with the Knicks", player: { name: "Karl-Anthony Towns" } },
    { id: "3", tab: "move", kind: "assignment", source: "playerNews", date: at, title: "Brooklyn recalled Saraf from the G League's Long Island Nets" },
  ], WIN);
  assert.equal(got.length, 1); assert.equal(got[0].w, 88);
});

test("one active edition: publishing replaces the last one in place; each slate is claimed once", async () => {
  const st = createJsonStore(join(mkdtempSync(join(tmpdir(), "htx-daily-")), "s.json"));
  await st.putEdition("2026-12-27", { id: "a", date: "2026-12-27" });
  await st.putEdition("2026-12-28", { id: "b", date: "2026-12-28" });
  assert.equal((await st.activeEdition()).id, "b");
  assert.equal(await st.getEdition("2026-12-27"), null);                // the old edition is gone
  assert.equal(await st.claimSlate("2026-12-29"), true);
  assert.equal(await st.claimSlate("2026-12-29"), false);
});
