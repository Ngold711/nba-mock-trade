import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { attachSeasons, fits, CAT, makeGrid } from "../service/grid.js";

const J = (f) => JSON.parse(readFileSync(new URL(`../${f}`, import.meta.url), "utf8"));
const P = J("player_facts.json").players.map((p) => ({ ...p }));
attachSeasons(P, J("niche_seasons.json"), J("nba_history.json"));
const ok = (a, b, n) => !!fits(P.find((p) => p.n === n), CAT[a], CAT[b]);

test("HoopGrids: team squares are checked in the same season, under today's team name", () => {
  assert.equal(ok("team:ORL", "adef", "Dwight Howard"), true);
  assert.equal(ok("team:BOS", "adef", "Dwight Howard"), false);   // All-Defensive with Orlando, not Boston
  assert.equal(ok("team:PHI", "d2000", "Charles Barkley"), false);
  assert.equal(ok("team:OKC", "d2000", "Ray Allen"), false);      // SuperSonics
  assert.equal(ok("team:MIA", "champ", "LeBron James"), true);
  assert.equal(ok("team:CLE", "ppg25", "Kyrie Irving"), true);
  assert.equal(ok("team:BOS", "ppg25", "Kyrie Irving"), false);
  assert.equal(ok("team:BOS", "team:LAL", "Rick Fox"), true);
});

test("HoopGrids: 200 seeded grids still build with 3+ answers per square", () => {
  for (let i = 0; i < 200; i++) { const g = makeGrid(P, `daily:t${i}`); assert.ok(g.counts.flat().every((n) => n >= 3)); }
});
