#!/usr/bin/env node
// Builds news_archive.json: every transaction, rumor and injury update of the season (service/news-archive.js).
// Runs hourly in GitHub Actions (.github/workflows/build-news-archive.yml). The live server rebuilds the same data
// itself and also loads this file at boot (bundled, plus the newest copy from GitHub), so the archive survives
// restarts and keeps items that ESPN's feeds have since rolled off.
//   node scripts/build-news-archive.mjs [--backfill]   (--backfill: re-run the season-long web rumor search)
import { readFile, writeFile } from "node:fs/promises";
import { createStore } from "../service/store.js";
import { NewsArchive, transactionRows, injuryReportItems, rssRumorItems, sweepPlayers, PLAYER_NEWS_URL, seasonStart } from "../service/news-archive.js";
import { classifyNews, parseRss } from "../service/transactions.js";

const FILE = new URL("../news_archive.json", import.meta.url);
const store = createStore();
const archive = new NewsArchive();
let prev = null;
try { prev = JSON.parse(await readFile(FILE, "utf8")); archive.load(prev); } catch {}
const before = archive.items.size;

const get = (r) => store.get(r).then((x) => x.data);
const [league, tx, inj] = await Promise.all([get("league"), get("transactions").catch(() => []), get("injuries").catch(() => [])]);
archive.add(transactionRows(tx));
archive.add(injuryReportItems(inj));
const players = (league?.players || []).map((p) => ({ id: String(p.id), name: p.name, teamAbbr: p.teamAbbr })).filter((p) => p.id);
const sweep = await sweepPlayers(players, async (id) => {
  const r = await fetch(PLAYER_NEWS_URL(id), { headers: { accept: "application/json" }, signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return (await r.json()).feed || [];
}, (items) => archive.add(items), { concurrency: 4, teams: league?.teams || {} });
console.log(`player feeds: ${sweep.done}/${players.length} (${sweep.failed} failed)`);

// Web rumors (Google News search). First run, or --backfill: week by week since July 1; afterwards the last 3 days.
const QUERIES = ["NBA trade rumors", "NBA rumors", "NBA free agency rumors", "NBA mock trade", "NBA trade talks", "NBA mock draft"];
const gnews = (q) => `https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=en-US&gl=US&ceid=US:en`;
const day = (t) => new Date(t).toISOString().slice(0, 10);
const windows = [];
const backfill = process.argv.includes("--backfill") || !prev?.webBackfill;
if (backfill) for (let t = Date.parse(seasonStart()); t < Date.now(); t += 7 * 86400e3) windows.push(`after:${day(t)} before:${day(t + 8 * 86400e3)}`);
else windows.push("when:3d");
let web = 0, webFail = 0;
for (const w of windows) for (const q of QUERIES) {
  try {
    const r = await fetch(gnews(`${q} ${w}`), { headers: { accept: "application/rss+xml, application/xml, text/xml" }, signal: AbortSignal.timeout(15000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    web += archive.add(rssRumorItems(parseRss(await r.text()), classifyNews, { source: "web" }));
  } catch (e) { webFail++; if (webFail <= 3) console.warn(`web rumors: ${q} ${w}: ${e.message}`); }
  await new Promise((r) => setTimeout(r, 400));
}
console.log(`web rumors: ${web} new from ${windows.length * QUERIES.length} searches (${webFail} failed)${backfill ? " [season backfill]" : ""}`);

const out = archive.toJSON();
out.webBackfill = prev?.webBackfill || (backfill && webFail < windows.length * QUERIES.length / 2 ? new Date().toISOString() : null);
const c = archive.counts();
console.log(`archive: ${archive.items.size} items (${archive.items.size - before} new) · visible: ${c.move} transactions, ${c.rumor} rumors, ${c.injury} injury updates`);
// one item per line keeps the hourly git diffs small
const body = `{"version":1,"since":${JSON.stringify(out.since)},"updatedAt":${JSON.stringify(out.updatedAt)},"webBackfill":${JSON.stringify(out.webBackfill)},"items":[\n${out.items.map((x) => JSON.stringify(x)).join(",\n")}\n]}\n`;
if (archive.items.size === before && prev && prev.webBackfill === out.webBackfill) console.log("no new items; file unchanged");
else await writeFile(FILE, body);
process.exit(0);
