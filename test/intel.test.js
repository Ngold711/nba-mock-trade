import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseEspnArticles, parseRssArticles, classify, parseExtraction, draftConsensus, narrative, playerTags, intelId, drawerRow } from "../service/intel.js";
import { computeAllStar, buzzBoost, foldName } from "../service/awards.js";
import { buildQuestions, leaks, leakTerms } from "../service/kicks-trivia.js";
import { createJsonStore } from "../service/accounts-store.js";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const known = [{ id: "tyran-stokes", name: "Tyran Stokes", rank: 1 }, { id: "caleb-holt", name: "Caleb Holt", rank: 2 }, { id: "jordan-smith-jr", name: "Jordan Smith Jr.", rank: 3 }];

test("ESPN parser keeps stories + explainers, drops previews/recaps/highlights, id from URL", () => {
  const rows = parseEspnArticles({ articles: [
    { type: "Story", headline: "Big board", description: "d", published: "2026-12-03T00:00:00Z", links: { web: { href: "https://espn.com/a" }, api: { self: { href: "https://content.core.api.espn.com/v1/sports/news/1" } } } },
    { type: "Preview", headline: "Knicks face Wizards" }, { type: "Recap", headline: "x" }, { type: "Media", headline: "Lakers vs. Suns: Game Highlights" },
    { type: "Media", headline: "Why Jeremy Woo has Tyran Stokes as his No. 1 pick", links: { web: { href: "https://espn.com/v" }, api: { self: { href: "https://content.core.api.espn.com/v1/video/clips/9" } } } },
  ] }, { label: "ESPN" });
  assert.equal(rows.length, 2);
  assert.equal(rows[0].id, intelId("https://espn.com/a"));
  assert.ok(rows[0].storyApi); assert.equal(rows[1].storyApi, null);
});

test("RSS parser dedupes by GUID and strips HTML", () => {
  const xml = `<rss><item><title><![CDATA[Knicks &amp; Nets talk trade]]></title><guid>g-1</guid><link>https://x.com/1</link><description>&lt;p&gt;Hi&lt;/p&gt;</description><pubDate>Fri, 04 Dec 2026 10:00:00 GMT</pubDate></item></rss>`;
  const [r] = parseRssArticles(xml, { label: "HoopsRumors" });
  assert.equal(r.title, "Knicks & Nets talk trade"); assert.equal(r.id, intelId("g-1")); assert.equal(r.summary, "Hi");
});

test("classifier", () => {
  assert.equal(classify({ title: "Why Jeremy Woo has Tyran Stokes as his No. 1 pick in the 2027 NBA draft" }), "draft");
  assert.equal(classify({ title: "Kia MVP Ladder: Jokic back on top" }), "mvp");
  assert.equal(classify({ title: "Kia Rookie Ladder: Flagg leads" }), "rookie");
  assert.equal(classify({ title: "All-Star voting returns: first update" }), "allstar");
  assert.equal(classify({ title: "Pacers' Quenton Jackson out 10-12 weeks with foot fracture" }), "injury");
  assert.equal(classify({ title: "NBA buzz: Latest on trades, news, roster moves" }), "trade");
  assert.equal(classify({ title: "Nuggets face the Kings on 3-game slide" }), null);
  assert.equal(classify({ title: "Kansas beats Duke", scope: "college" }), null);
});

test("extraction is grounded: names must be in the text, draft names must be on our board", () => {
  const text = "Jeremy Woo's top 100: Tyran Stokes is No. 1, Caleb Holt No. 2. Also mentions Made Up Guy.";
  const raw = JSON.stringify({ board: "Jeremy Woo top 100", prospects: [{ name: "Tyran Stokes", rank: 1, blurb: "Two-way wing" }, { name: "Caleb Holt", rank: "2" }, { name: "Made Up Guy", rank: 3 }, { name: "Jordan Smith Jr.", rank: 4 }] });
  const x = parseExtraction(raw, "draft", { text, known });
  assert.deepEqual(x.prospects.map((p) => [p.id, p.rank]), [["tyran-stokes", 1], ["caleb-holt", 2]]);
  assert.equal(parseExtraction("not json", "draft", { text, known }), null);
  const tags = parseExtraction({ tags: [{ name: "Lu Dort", tag: "injured", detail: "shoulder" }, { name: "Ghost Player", tag: "injured" }, { name: "Lu Dort", tag: "bogus" }] }, "injury", { text: "Hawks' Lu Dort exits with shoulder contusion" });
  assert.equal(tags.tags.length, 1);
  const mvp = parseExtraction({ ladder: [{ name: "Nikola Jokić", rank: 1 }, { name: "Nobody", rank: 2 }] }, "mvp", { text: "1. Nikola Jokic (Nuggets)" });
  assert.deepEqual(mvp.ladder.map((p) => p.rank), [1]);
});

test("draft consensus averages boards, keeps the newest non-echo blurb", () => {
  const rows = [
    { id: "a", kind: "draft", source: "ESPN", title: "Woo mock", url: "u1", publishedAt: new Date(Date.now() - 2 * 864e5).toISOString(), extraction: { board: "Woo", prospects: [{ id: "caleb-holt", name: "Caleb Holt", rank: 1, blurb: "Elite downhill guard." }] } },
    { id: "b", kind: "draft", source: "ESPN", title: "Givony board", url: "u2", publishedAt: new Date(Date.now() - 864e5).toISOString(), extraction: { board: "Givony", prospects: [{ id: "caleb-holt", name: "Caleb Holt", rank: 2 }, { id: "tyran-stokes", name: "Tyran Stokes", rank: 3, blurb: "Givony board" }] } },
  ];
  const b = draftConsensus(known, rows);
  const holt = b.find((p) => p.id === "caleb-holt"), stokes = b.find((p) => p.id === "tyran-stokes");
  assert.equal(holt.consensusRank, Math.round(((2 + 1 + 2) / 3) * 10) / 10);
  assert.equal(holt.blurb, "Elite downhill guard.");
  assert.equal(stokes.blurb, null, "blurb that echoes the headline is dropped");
  assert.equal(b[0].id, "caleb-holt");
});

test("narrative + tags + boost", () => {
  const now = Date.now(), at = new Date(now - 864e5).toISOString();
  const rows = [{ id: "m", kind: "mvp", source: "NBA.com", title: "MVP Ladder", publishedAt: at, extraction: { ladder: [{ name: "Shai Gilgeous-Alexander", rank: 1 }] } },
    { id: "t", kind: "trade", source: "ESPN", title: "Buzz", publishedAt: at, extraction: { tags: [{ name: "Zach LaVine", tag: "trade_block", suitors: [] }] } }];
  const n = narrative(rows);
  assert.equal(n.mvp[foldName("Shai Gilgeous-Alexander")].rank, 1);
  assert.equal(playerTags(rows)[foldName("Zach LaVine")][0].tag, "trade_block");
  assert.equal(buzzBoost(1), 1.12); assert.equal(buzzBoost(11), 1);
  assert.deepEqual(drawerRow(rows[0]).changes, ["Shai Gilgeous-Alexander #1"]);
});

test("All-Star blend: voting buzz can flip a close call, never a big gap", () => {
  const mk = (id, name, score) => ({ id, name, score, conference: "East", position: "G", stats: { min: 30 } });
  const players = [mk("1", "A Guard", 30), mk("2", "B Guard", 29), mk("3", "C Guard", 20)];
  const narr = { allstar: { [foldName("B Guard")]: { rank: 1 }, [foldName("C Guard")]: { rank: 1 } } };
  const ids = computeAllStar(players, narr).East.starters.map((p) => p.id);
  assert.ok(ids.includes("2") && ids.includes("1") && !ids.includes("3"));
});

test("Whose Kicks? bank: no prompt leaks the answer's name, initials or aliases; one question per player", () => {
  const bank = JSON.parse(readFileSync(new URL("../sneaker_trivia.json", import.meta.url)));
  for (const f of bank.facts) assert.equal(leaks(f.q, f.player, bank.aliases[f.player] || []), false, f.id);
  assert.ok(new Set(bank.facts.map((f) => f.player)).size >= 60);
  const deals = JSON.parse(readFileSync(new URL("../sneakers.json", import.meta.url)));
  const qs = buildQuestions({ facts: bank, deals, n: 10, rng: () => 0.42 });
  assert.equal(new Set(qs.map((q) => q.player)).size, qs.length);
  for (const q of qs) assert.equal(leaks(q.q, q.answer, bank.aliases[q.answer] || []), false, q.q);
  assert.ok(leaks("Whose shoes did LeBron wear?", "LeBron James", []) && leaks("The LBJ 4", "LeBron James", ["LBJ"]) && !leaks("Which forward wore the Soldier line?", "LeBron James", ["LBJ"]));
});

test("JSON store: intel dedupe + prospects upsert", async () => {
  const s = createJsonStore(join(mkdtempSync(join(tmpdir(), "intel-")), "db.json"));
  const row = { id: "x1", url: "u", source: "ESPN", kind: "draft", title: "t", summary: "", publishedAt: new Date().toISOString() };
  assert.equal((await s.saveIntel([row, row])).length, 1);
  assert.equal((await s.saveIntel([row])).length, 0);
  assert.equal((await s.unprocessedIntel()).length, 1);
  await s.setIntelExtraction("x1", { empty: true });
  assert.equal((await s.unprocessedIntel()).length, 0);
  await s.upsertProspects(2027, [{ id: "a", name: "A", consensusRank: 1.5 }]);
  assert.equal((await s.getProspects(2027))[0].consensusRank, 1.5);
});
