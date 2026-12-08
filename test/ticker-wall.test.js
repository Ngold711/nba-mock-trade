import { test } from "node:test";
import assert from "node:assert/strict";
import { buildTickerWall, scoreQuotes, moverQuotes, injuryQuotes, ratingQuotes, capQuotes, leaderQuotes } from "../service/ticker-wall.js";
import { rowQuotes, rowHtml } from "../ui/ticker-wall.js";

const sb = { games: [
  { id: "1", date: "2026-12-09T00:00Z", status: { state: "pre" }, away: { abbr: "BOS" }, home: { abbr: "ATL" } },
  { id: "2", status: { state: "post", shortDetail: "Final" }, away: { abbr: "MIL", score: 118, leaders: [{ category: "Pts", value: 13, athlete: { id: "9", name: "Kam Ellers" } }] }, home: { abbr: "NYK", score: 114, leaders: [{ category: "Pts", value: 18, athlete: { id: "8", name: "Jay Tate Jr." } }] } },
] };
const players = [{ id: "9", name: "Kam Ellers", stats: { gp: 20, pts: 6 } }, { id: "8", name: "Jay Tate Jr.", stats: { gp: 20, pts: 19.2, stl: 2.8 } }];

test("scores: scheduled games show matchup + ET tip, finals show score + F, each opens its game", () => {
  const q = scoreQuotes(sb);
  assert.equal(q[0].t, "BOS @ ATL 7:00P"); assert.deepEqual(q[0].a, { g: "1" });
  assert.equal(q[1].t, "MIL 118 • NYK 114 F");
});
test("movers compare the box score to the season average and open the profile", () => {
  const q = moverQuotes(sb, new Map(players.map((p) => [p.id, p])));
  assert.deepEqual(q.map((x) => x.t), ["ELLERS 13P ▲ +7.0", "TATE 18P ▼ −1.2"]);
  assert.equal(q[0].k, "up"); assert.equal(q[1].k, "down"); assert.deepEqual(q[0].a, { p: "9" });
});
test("injuries, 2K ratings, leaders and cap lines", () => {
  assert.equal(injuryQuotes([{ athlete: { name: "RJ Barrett" }, team: { abbr: "TOR" }, status: "Out" }])[0].t, "INJ: R. BARRETT TOR (OUT) ▼");
  assert.equal(injuryQuotes([{ athlete: { name: "Jalen Brunson" }, team: { abbr: "NYK" }, status: "Day-To-Day" }])[0].t, "INJ: J. BRUNSON NYK (DAY-TO-DAY)");
  assert.equal(ratingQuotes({ players: [{ id: "1", name: "Yanic Konan Lendeborg", ovr: 83, official: true }] })[0].t, "Y. KONAN LENDEBORG 2K 83");
  assert.equal(ratingQuotes({ players: [{ id: "1", name: "Est Imated", ovr: 70, official: false }] }).length, 0);
  assert.equal(leaderQuotes(players, [["stl", "SPG"]])[0].t, "TATE 2.8 SPG ▲ #1");
  assert.match(capQuotes({ salaryCap: 165, taxLine: 201, firstApron: 209, secondApron: 222, projected: true })[0].t, /CAP \$165\.0M \(PROJ\.\)/);
  assert.deepEqual(capQuotes(null), []);
});
test("empty sources stay empty (nothing invented) and rows fall back to pools with data", () => {
  const pools = buildTickerWall({});
  for (const k of Object.keys(pools)) assert.deepEqual(pools[k], []);
  assert.equal(rowHtml(rowQuotes(pools, 0)), "");
  const some = buildTickerWall({ today: sb, players });
  assert.ok(rowQuotes(some, 2).length > 0);                       // the injuries row borrows another pool
  const html = rowHtml(rowQuotes(some, 0), 390);
  assert.match(html, /<button type="button" tabindex="-1" class="tw-i" data-g="1">BOS @ ATL 7:00P<\/button>/);
  assert.equal(html.length % 2, 0); assert.equal(html.slice(0, html.length / 2), html.slice(html.length / 2));   // two identical copies loop seamlessly
});
