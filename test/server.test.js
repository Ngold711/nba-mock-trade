// End-to-end through the HTTP server with ESPN stubbed by the captured fixtures.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

process.env.QUIET = "1";
const fx = (n) => readFileSync(new URL(`./fixtures/${n}.json`, import.meta.url), "utf8");
const realFetch = globalThis.fetch;
let espnCalls = 0;
globalThis.fetch = async (url, opts) => {
  const u = String(url);
  if (!u.includes("espn.com")) return realFetch(url, opts);
  espnCalls++;
  if (u.includes("/athletes/") && u.includes("/overview")) return new Response(fx("college_overview"), { status: 200 });
  if (u.includes("mens-college-basketball/teams/")) return new Response(fx("college_roster"), { status: 200 });
  const name = u.includes("/scoreboard") ? "scoreboard" : u.includes("/summary") ? "summary" : u.includes("/roster") ? "roster"
    : u.includes("/injuries") ? "injuries" : u.includes("/standings") ? "standings" : u.includes("/transactions") ? "transactions" : "teams";
  return new Response(fx(name), { status: 200, headers: { "content-type": "application/json" } });
};

const { server } = await import("../server.js");
let base;
before(() => new Promise((r) => server.listen(0, "127.0.0.1", () => { base = `http://127.0.0.1:${server.address().port}`; r(); })));
after(() => { server.close(); globalThis.fetch = realFetch; });
const getJson = async (p) => { const res = await fetch(base + p); return { status: res.status, body: await res.json() }; };

test("api routes return normalized data with cache meta", async () => {
  const sb = await getJson("/api/scoreboard");
  assert.equal(sb.status, 200);
  assert.equal(sb.body.data.games[0].home.abbr, "IND");
  assert.ok(sb.body.meta.refreshInMs > 0);

  const game = await getJson("/api/games/401909296");
  assert.equal(game.body.data.teams.length, 2);

  const roster = await getJson("/api/rosters/LAL");              // abbreviation resolved via /teams
  assert.equal(roster.body.data.team.abbr, "LAL");
  const gsw = await getJson("/api/rosters/GSW");                 // common alias → ESPN "GS"
  assert.equal(gsw.status, 200);

  const inj = await getJson("/api/injuries?team=ATL");
  assert.ok(inj.body.data.every((i) => i.team.abbr === "ATL"));

  assert.equal((await getJson("/api/standings")).body.data.conferences.length, 2);
  assert.ok((await getJson("/api/transactions")).body.data.length > 0);
});

test("college prospect stats: averages, game log, bio, headshot", async () => {
  const { status, body } = await getJson("/api/college/5142731?team=2305");
  assert.equal(status, 200);
  assert.equal(body.data.averages.ppg, 15.3);
  assert.equal(body.data.averages.season, "2026-27");
  assert.ok(body.data.games.length > 0);
  assert.equal(body.data.bio.height, `6' 8"`);
  assert.match(body.data.headshot, /mens-college-basketball\/players\/full\/5142731\.png$/);
  assert.ok(body.meta.refreshInMs > 25 * 60e3);               // cached ~30 min
  assert.equal((await getJson("/api/college/abc")).status, 404);
  assert.equal((await getJson("/api/college/5142731?team=x")).status, 400);
  assert.equal((await fetch(base + "/prospects.json")).status, 200);
});

test("repeat requests are served from cache", async () => {
  const before = espnCalls;
  await getJson("/api/standings");
  await getJson("/api/standings");
  await getJson("/api/scoreboard");
  assert.equal(espnCalls, before);
});

test("validation and static safety", async () => {
  assert.equal((await getJson("/api/scoreboard?date=nope")).status, 400);
  assert.equal((await getJson("/api/rosters/ZZZ")).status, 404);
  assert.equal((await getJson("/api/nope")).status, 404);
  assert.equal((await fetch(base + "/%2e%2e/%2e%2e/etc/passwd")).status, 404);
  assert.equal((await fetch(base + "/package.json")).status, 404);
  assert.equal((await fetch(base + "/server.js")).status, 404);
  assert.equal((await fetch(base + "/service/normalize.js")).status, 200);   // browser fallback needs it
  assert.equal((await fetch(base + "/test/store.test.js")).status, 404);
  // Live is the home hub: "/" redirects there, Trade Machine deep links (?trade=) stay on the Trade page
  const home = await fetch(base + "/", { redirect: "manual" });
  assert.equal(home.status, 302); assert.equal(home.headers.get("location"), "/live.html");
  assert.equal((await fetch(base + "/?source=homescreen", { redirect: "manual" })).status, 302);
  assert.equal((await fetch(base + "/?trade=abc", { redirect: "manual" })).status, 200);
  const page = await fetch(base + "/index.html");
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /<title>Hooptrax — Live NBA Trade Machine/);
  assert.match(html, /og:image" content="https:\/\/nba-mock-trade.onrender.com\/public\/og-image.png"/);
  assert.equal((await fetch(base + "/public/logo.svg")).status, 200);
});

test("response cache: read-heavy GETs are memoized and gzipped; random grids and user routes are not", async () => {
  const { rcacheTtl } = await import("../server.js");
  const P = (s) => new URLSearchParams(s);
  assert.equal(rcacheTtl("/api/scoreboard", P("")), 30000);
  assert.equal(rcacheTtl("/api/standings", P("")), 300000);
  assert.equal(rcacheTtl("/api/arcade/grid", P("mode=random")), 0, "an unseeded random grid must stay random");
  assert.ok(rcacheTtl("/api/arcade/grid", P("mode=daily")) > 0);
  for (const p of ["/api/me", "/api/auth/me", "/api/feed", "/api/arcade/history"]) assert.equal(rcacheTtl(p, P("")), 0, p);
  const a = await fetch(base + "/api/standings"), b = await fetch(base + "/api/standings", { headers: { "accept-encoding": "gzip" } });
  assert.equal(a.status, 200); assert.equal(b.headers.get("x-cache"), "HIT");
  assert.deepEqual(await b.json(), await a.json());
});

test("hub pages inline first-paint data; health pings the store", async () => {
  for (const [page, key] of [["arcade.html", "gridPreview"], ["gmlab.html", "featuredTrade"]]) {
    const html = await (await fetch(`${base}/${page}`)).text();
    const m = /<script id="boot-data" type="application\/json">([\s\S]*?)<\/script>/.exec(html);
    assert.ok(m, page); assert.ok(key in JSON.parse(m[1]), `${page} carries ${key}`);
  }
  const lite = await getJson("/api/health");
  assert.equal(lite.status, 200); assert.deepEqual(lite.body, { ok: true });            // zero-DB uptime probe
  const h = await getJson("/api/health?full=1");
  assert.equal(h.status, 200); assert.ok(h.body.db); assert.ok(typeof h.body.dbMs === "number");
});

import { franchiseRoster, historyIndex, yearRuns, posGroups, positionRoster, detailedPos } from "../service/rushmore.js";
import { validateItem } from "../service/auth.js";
test("Mount Rushmore: franchise-only years, stats and accolades", async () => {
  const { readFile } = await import("node:fs/promises");
  const F = JSON.parse(await readFile(new URL("../player_facts.json", import.meta.url), "utf8")).players;
  const A = JSON.parse(await readFile(new URL("../all_players.json", import.meta.url), "utf8")).players;
  const H = JSON.parse(await readFile(new URL("../nba_history.json", import.meta.url), "utf8"));
  const chi = franchiseRoster(F, new Map(A.map((p) => [p[0], p[2]])), historyIndex(H), "CHI");
  const mj = chi.find((p) => p.name === "Michael Jordan");
  assert.equal(chi[0].name, "Michael Jordan");
  assert.equal(mj.years, "1984–1993, 1994–1998");            // the Wizards years are not Bulls years
  assert.ok(mj.acc.includes("6× Champion") && mj.acc.includes("6× Finals MVP") && mj.acc.includes("#23 retired"));
  const okc = franchiseRoster(F, new Map(), historyIndex(H), "OKC");
  assert.ok(okc.find((p) => p.name === "Gary Payton"), "Seattle seasons count for OKC");
  assert.ok(!okc.find((p) => p.name === "Kevin Durant").acc.some((a) => /Champion/.test(a)), "Durant's titles were with Golden State");
  assert.equal(yearRuns([2001, 2002, 2005]), "2000–2002, 2004–2005");
  assert.deepEqual(posGroups("F-C"), ["F", "C"]);
});
test("Mount Rushmore By Position: league-wide, main position first", async () => {
  const { readFile } = await import("node:fs/promises");
  const F = JSON.parse(await readFile(new URL("../player_facts.json", import.meta.url), "utf8")).players;
  const A = JSON.parse(await readFile(new URL("../all_players.json", import.meta.url), "utf8")).players;
  const D = JSON.parse(await readFile(new URL("../positions.json", import.meta.url), "utf8")).pos;
  const broad = new Map(A.map((p) => [p[0], p[2]]));
  const pg = positionRoster(F, broad, D, "PG"), top = pg.slice(0, 12).map((p) => p.name);
  for (const n of ["Magic Johnson", "Stephen Curry"]) assert.ok(top.includes(n), `${n} is a top point guard`);
  const lebron = pg.find((p) => p.name === "LeBron James");
  assert.ok(lebron && !lebron.main && pg.indexOf(lebron) > pg.findIndex((p) => !p.main) - 1, "LeBron is listed at PG but ranked with the 'also played' players");
  const c = positionRoster(F, broad, D, "C");
  assert.ok(c.slice(0, 6).some((p) => p.name === "Kareem Abdul-Jabbar") && c.slice(0, 6).some((p) => p.name === "Bill Russell"));
  assert.ok(c.find((p) => p.name === "Kareem Abdul-Jabbar").acc.includes("6× MVP"), "career accolades across teams");
  assert.deepEqual(detailedPos("nobody01", "G-F", {}), { list: ["PG", "SG", "SF", "PF"], exact: false });
});
test("Mount Rushmore feed posts: four players, a share link and an optional JPEG", () => {
  const base = { type: "arcade", visibility: "public", payload: { game: "rushmore", label: "PG Mount Rushmore", score: 0, lines: ["I. A", "II. B", "III. C", "IV. D"], ids: ["curryst01", "johnsma02", "stockjo01", "paulch01"], link: "rushmore.html?pos=PG&p=curryst01%2Cjohnsma02%2Cstockjo01%2Cpaulch01", thumb: "data:image/jpeg;base64,/9j/4AAQ" } };
  assert.ok(validateItem(base).value);
  assert.match(validateItem({ ...base, payload: { ...base.payload, ids: ["a"] } }).error, /players/);
  assert.match(validateItem({ ...base, payload: { ...base.payload, link: "https://evil.example/x" } }).error, /link/);
  assert.match(validateItem({ ...base, payload: { ...base.payload, thumb: "javascript:alert(1)" } }).error, /image/);
});

/* ---------------- Round 57: news archive ---------------- */
test("news archive: blurbs are classified; reported moves give way to the official log; trades merge", async () => {
  const { classifyBlurb, transactionRows, NewsArchive, injuryStatus } = await import("../service/news-archive.js");
  const { classifyNews } = await import("../service/transactions.js");
  assert.equal(classifyBlurb("Wade (hamstring) has been ruled out for Friday's game against Atlanta.").status, "Out");
  assert.equal(classifyBlurb("Melton isn't available for Thursday's game against Denver due to back spasms.").status, "Out");
  assert.equal(classifyBlurb("Porter recorded 21 points (8-14 FG, 5-8 3Pt), six rebounds and one assist."), null);
  assert.equal(classifyBlurb("Wade will start Thursday's game against the Raptors."), null);
  assert.equal(classifyBlurb("Cisse was assigned to the Texas Legends of the G League on Friday.").tab, "move");
  assert.equal(classifyBlurb("The Heat are reportedly drawing interest in Herro from several teams in trade talks.").tab, "rumor");
  assert.equal(injuryStatus("Hachimura (hamstring) is not listed on the injury report for Sunday's game."), "Available");
  // "Sources:" breaking trade = a reported move (was filed as a rumor before)
  assert.deepEqual(classifyNews("Nets acquiring Trey Murphy, Jordan Poole from Pelicans for Michael Porter, Terance Mann, sources say", { insider: true }), { category: "move", kind: "agreed" });
  assert.equal(classifyNews("Sources: NBA slam dunk contest winner to be awarded $1M Topps trading card", { insider: true }).category, "rumor");
  assert.equal(classifyNews("NBA trade grades: Trey Murphy to Nets, Michael Porter Jr. and picks to Pelicans").category, "rumor");
  const team = (abbr) => ({ abbr, displayName: abbr });
  const a = new NewsArchive();
  a.since = "2026-07-01T00:00:00Z";
  a.add(transactionRows([{ date: "2026-12-11T06:42Z", description: "Nets acquiring Trey Murphy, Jordan Poole from Pelicans for Michael Porter, Terance Mann, sources say.", category: "move", kind: "agreed", source: "espnNews", team: team("BKN") }], { since: a.since }));
  let moves = a.view("move");
  assert.equal(moves.length, 1); assert.equal(moves[0].reported, true); assert.deepEqual(moves[0].teams.map((t) => t.abbr), ["BKN", "NO"]);
  a.add(transactionRows([
    { date: "2026-12-12T08:00Z", description: "Acquired G Trey Murphy III and G Jordan Poole from New Orleans for F Michael Porter Jr., G Terance Mann and two first-round picks.", source: "espn", team: team("BKN") },
    { date: "2026-12-12T08:00Z", description: "Acquired F Michael Porter Jr., G Terance Mann and two first-round picks from Brooklyn for G Trey Murphy III and G Jordan Poole.", source: "espn", team: team("NO") },
  ], { since: a.since }));
  moves = a.view("move");
  assert.equal(moves.length, 1, "official rows replace the report and merge into one trade");
  assert.equal(moves[0].official, true); assert.deepEqual(moves[0].teams.map((t) => t.abbr).sort(), ["BKN", "NO"]);
  const page = a.query({ tab: "move", team: "NO" });
  assert.equal(page.total, 1);
});
