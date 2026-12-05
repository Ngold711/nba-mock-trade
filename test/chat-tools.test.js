import { test } from "node:test";
import assert from "node:assert/strict";
import { makeTools, TOOL_DECLS, TOOL_RULES } from "../service/chat-tools.js";

const d = {
  league: { teams: { BOS: { displayName: "Boston Celtics", id: "2" } }, players: [{ id: "1", name: "Jayson Tatum", teamAbbr: "BOS", position: "F", age: 28 }] },
  history: { careerLeaders: { ast: [{ name: "John Stockton", total: 15806, perGame: 10.5 }, { name: "Chris Paul", total: 12552, perGame: 9.2 }, { name: "LeBron James", total: 12136, perGame: 7.4, active: true }] },
    singleSeason: {}, champions: [{ year: 2024, champion: "Boston Celtics", runnerUp: "Dallas Mavericks", series: "4-1", fmvp: "Jaylen Brown" }], awards: { mvp: [{ year: 2025, name: "Shai Gilgeous-Alexander", team: "OKC" }] } },
  index: { players: [{ id: "1", name: "Jayson Tatum", key: "jayson tatum", last: "tatum", active: true }], teams: [{ abbr: "BOS", name: "Boston Celtics", keys: ["boston celtics", "celtics", "boston", "bos"] }], uniqueLast: () => true },
};
const data = { players: { players: [{ id: "1", stats: { gp: 20, pts: 27.04, reb: 8, ast: 5, min: 36 } }] }, standings: { conferences: [{ abbr: "East", teams: [{ team: { abbr: "BOS" }, seed: 5, wins: 14, losses: 8, pctText: ".636", gb: "4", streak: "W2", lastTen: "7-3" }] }] },
  scoreboard: { games: [] }, injuries: [], lineups: null, ratings: null };
const tools = makeTools({ get: async (r) => data[r] ?? null, chatData: async () => d, salaryOf: () => ({ salary: 34000000, source: "espn" }) });

test("chat tools: declarations cover the four lookups and the rules forbid guessing", () => {
  assert.deepEqual(TOOL_DECLS.map((t) => t.name), ["get_live_or_recent_games", "get_player_profile_and_stats", "get_team_roster_and_standings", "search_historical_records"]);
  assert.match(TOOL_RULES, /That stat or game data isn't available yet/);
});
test("chat tools: live lookups return exact numbers; empty lookups say so", async () => {
  const p = await tools.run("get_player_profile_and_stats", { player_name: "jayson tatum" });
  assert.equal(p.season2026_27.pts, 27); assert.equal(p.team, "Boston Celtics");
  const t = await tools.run("get_team_roster_and_standings", { team: "Celtics" });
  assert.equal(t.standing.wins, 14); assert.equal(t.roster[0].salary, 34000000);
  const g = await tools.run("get_live_or_recent_games", { date: "2026-12-04" });
  assert.equal(g.available, false); assert.match(g.message, /isn't available yet/);
  assert.equal((await tools.run("get_player_profile_and_stats", { player_name: "Nobody Atall" })).available, false);
  const c = await tools.run("search_historical_records", { query_type: "career", stat: "assists", limit: 3 });
  assert.deepEqual(c.leaders.map((r) => r.total), [15806, 12552, 12136]);
  assert.equal((await tools.run("search_historical_records", { query_type: "award", award: "mvp", year: 2025 })).winners[0].name, "Shai Gilgeous-Alexander");
  assert.equal((await tools.run("search_historical_records", { query_type: "champions", year: 1800 })).available, false);
});
