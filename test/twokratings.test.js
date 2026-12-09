import { test } from "node:test";
import assert from "node:assert/strict";
import { parseTeamPage, gate, isChallenge, fetch2KRatings, teamSlug, attrsFrom, UA } from "../service/twokratings.js";
import { syncRatings } from "../service/ratings2k.js";

// Row markup as served by 2KRatings team pages (trimmed from a real "Boston Celtics NBA 2K27 Roster" row).
const row = (name, ovr, { diff = "", badges = 10, pos = "power-forward", attrs = true } = {}) => `<tr ${attrs ? 'data-shot-3pt="88" data-mid-range-shot="88" data-free-throw="82" data-layup="95" data-driving-dunk="89" data-close-shot="89" data-ball-handle="86" data-pass-accuracy="78" data-pass-vision="81" data-pass-iq="84" data-interior-defense="81" data-perimeter-defense="85" data-steal="63" data-block="66" data-defensive-rebound="83" data-offensive-rebound="38" data-speed="82" data-agility="88" data-vertical="83" data-strength="71" data-potential="A+"' : ""}>
  <td class="counter" data-sort="1">1.</td><td data-sort="X"><div class="entries"> <a href="https://www.2kratings.com/x"><span class="entry-bg mr-1"><img alt="${name}"></span></a>
  <div class="badge-icon"> <span class="text-white">${badges}</span> <img src="/wp-content/uploads/sum.png" alt="Badges"></div>
  <span class="entry-font ml-1"> <a href="https://www.2kratings.com/x" title="${name}" class="player-name" data-full="${name}" data-short="${name}"> ${name} </a> </span>
  <span class="entry-subtext-font"><a href="/lists/${pos}" title="P">PF</a> | <a href="/lists/6-8-height">6'8"</a></span></div></td>
  <td data-sort="${ovr}"><div class="rating-updated"> <span data-order="${ovr}.00" class="attribute-box diamond">${ovr}</span><div class="up-down">${diff}</div></div></td><td class="list-col2-cell" data-sort="88"><span class="attribute-box">88</span></td></tr>`;
const page = (rows) => `<html><title>Boston Celtics NBA 2K27 Roster | 2K Ratings</title><table><thead><tr><th>#</th><th>Player</th><th>OVR</th><th>3PT</th><th>DNK</th></tr></thead><tbody>${rows.join("")}</tbody></table>
  <table><tr><td><a class="player-name" data-full="Old Legend">x</a><div class="rating-updated"><span>99</span></div></td></tr></table></html>`;

const TEAMS = ["Atlanta Hawks", "Boston Celtics", "Brooklyn Nets", "Charlotte Hornets", "Chicago Bulls", "Cleveland Cavaliers", "Dallas Mavericks", "Denver Nuggets", "Detroit Pistons", "Golden State Warriors", "Houston Rockets", "Indiana Pacers", "LA Clippers", "Los Angeles Lakers", "Memphis Grizzlies", "Miami Heat", "Milwaukee Bucks", "Minnesota Timberwolves", "New Orleans Pelicans", "New York Knicks", "Oklahoma City Thunder", "Orlando Magic", "Philadelphia 76ers", "Phoenix Suns", "Portland Trail Blazers", "Sacramento Kings", "San Antonio Spurs", "Toronto Raptors", "Utah Jazz", "Washington Wizards"];
const abbr = (n) => n === "LA Clippers" ? "LAC" : n.split(" ").map((w) => w[0]).join("").slice(0, 3).toUpperCase() + n.length;
const league = { teams: Object.fromEntries(TEAMS.map((n) => [abbr(n), { displayName: n }])) };
const teamRows = (n) => Array.from({ length: 14 }, (_, i) => row(`${n.split(" ").pop()} Player${i}`, Math.max(60, 92 - i * 2 - (n.length % 5))));
const memIo = (files = new Map()) => ({ files, readFile: async (f) => { if (!files.has(String(f))) throw new Error("ENOENT"); return files.get(String(f)); }, writeFile: async (f, d) => files.set(String(f), d), mkdir: async () => {} });

test("2KRatings team page: current-roster table only, with OVR, official mover, badges, position and attributes", () => {
  const got = parseTeamPage(page([
    row("Jayson Tatum", 94, { diff: '<i class="rating-not-up"></i> <span class="diff-minus" title="-1"> 1 </span> <i class="rating-down"></i>', badges: 37 }),
    row("Mike Conley", 76, { diff: '<span class="diff-plus" title="+1"> 1 </span>', badges: 12, pos: "point-guard", attrs: false }),
    '<tr><td colspan="5">Two-Way</td></tr>',
    row("Ron Harper Jr.", 71, { badges: 0, pos: "small-forward" }),
  ]));
  assert.deepEqual(got.map((p) => [p.name, p.ovr, p.delta, p.badges, p.position]), [["Jayson Tatum", 94, -1, 37, "PF"], ["Mike Conley", 76, 1, 12, "PG"], ["Ron Harper Jr.", 71, 0, 0, "SF"]]);
  assert.ok(!got.some((p) => p.name === "Old Legend"), "the 'other versions' tables are ignored");
  assert.deepEqual(got[0].attributes, { shooting: 86, threePt: 88, playmaking: 82, finishing: 91, defense: 74, rebounding: 61, athleticism: 81 });
  assert.equal(got[1].attributes, null);
  assert.equal(attrsFrom("<tr>"), null);
});

test("2KRatings slugs and gates", () => {
  assert.equal(teamSlug("Los Angeles Lakers"), "los-angeles-lakers");
  assert.equal(teamSlug("Philadelphia 76ers"), "philadelphia-76ers");
  assert.equal(teamSlug("LA Clippers", "LAC"), "los-angeles-clippers");
  const mk = (n, top = 97) => Array.from({ length: n }, (_, i) => ({ name: `p${i}`, ovr: Math.max(60, top - Math.floor(i / 10)) }));
  assert.match(gate({ teamsParsed: 12, all: mk(400) }), /need 20/);
  assert.match(gate({ teamsParsed: 0, teamsCovered: 30, all: mk(400) }), /no team page/);
  assert.equal(gate({ teamsParsed: 3, teamsCovered: 30, all: mk(400) }), "");     // a few fresh pages + carried rows
  assert.match(gate({ teamsParsed: 30, all: mk(100) }), /need 300/);
  assert.match(gate({ teamsParsed: 30, all: mk(400, 80) }), /implausible/);
  assert.equal(gate({ teamsParsed: 30, all: mk(400) }), "");
  assert.equal(isChallenge(403, ""), true);
  assert.equal(isChallenge(200, "<html><head><title>Just a moment...</title>"), true);
  assert.equal(isChallenge(200, "<title>Boston Celtics NBA 2K27 Roster</title>"), false);
});

test("a good sync is labeled 2KRatings and cached; a blocked team keeps its last verified rows", async () => {
  const calls = [];
  const ok = async (url, opts) => { calls.push([url, opts.headers["user-agent"]]); const n = TEAMS.find((t) => url.endsWith(teamSlug(t, t === "LA Clippers" ? "LAC" : ""))); return new Response(page(teamRows(n)), { status: 200 }); };
  const io = memIo(new Map([["snap", JSON.stringify({ source: "bundled", asOf: "2026-11-15", players: [{ name: "Luka Dončić", ovr: 97 }] })]]));
  const feed = await syncRatings({ env: {}, fetchImpl: ok, io, league, cacheFile: "cache", cacheDir: "dir", snapshotFile: "snap" });
  assert.equal(feed.source, "2KRatings"); assert.equal(feed.live, true); assert.equal(feed.players.length, 30 * 14);
  assert.equal(calls.length, 30); assert.ok(calls.every(([, ua]) => ua === UA), "honest user agent");
  assert.ok(calls.some(([u]) => u.endsWith("/teams/los-angeles-clippers")));
  // next sync: Boston is challenged → Boston's rows come from the last verified sync; nothing is retried
  const calls2 = [];
  const partial = async (url, opts) => { calls2.push(url); if (url.endsWith("boston-celtics")) return new Response("<title>Just a moment...</title>", { status: 403 }); return ok(url, opts); };
  const f2 = await syncRatings({ env: {}, fetchImpl: partial, io, league, cacheFile: "cache", cacheDir: "dir", snapshotFile: "snap" });
  assert.equal(f2.players.length, 30 * 14); assert.ok(f2.players.some((p) => p.name === "Celtics Player0"));
  assert.equal(calls2.filter((u) => u.endsWith("boston-celtics")).length, 1);
});

test("when 2KRatings blocks everything, the last verified data stays and RATINGS_FEED_URL still overrides", async () => {
  const blocked = async () => new Response("<title>Just a moment...</title>", { status: 403 });
  const io = memIo(new Map([["snap", JSON.stringify({ source: "bundled", asOf: "2026-11-15", players: [{ name: "Luka Dončić", ovr: 97 }] })]]));
  const feed = await syncRatings({ env: {}, fetchImpl: blocked, io, league, cacheFile: "cache", cacheDir: "dir", snapshotFile: "snap" });
  assert.equal(feed.source, "bundled"); assert.equal(io.files.has("cache"), false, "a blocked sync never writes the cache");
  const override = async () => new Response(JSON.stringify({ source: "My feed", players: Array.from({ length: 12 }, (_, i) => ({ name: `X ${i}`, ovr: 80 })) }), { status: 200 });
  const f2 = await syncRatings({ env: { RATINGS_FEED_URL: "https://example.test/feed.json" }, fetchImpl: override, io, league, cacheFile: "cache2", cacheDir: "dir", snapshotFile: "snap" });
  assert.equal(f2.source, "My feed");
});
