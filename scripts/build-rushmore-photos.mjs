#!/usr/bin/env node
// Resolve Mount Rushmore photos ahead of time into rushmore_photos.json.
//
// NBA.com and ESPN have no headshot for many older players, so the app looks them up on Wikipedia / Wikidata / other-language
// Wikipedias / Wikimedia Commons (service/photos.js). Doing that live from Render is slow and rate-limited, so this script
// (run daily by .github/workflows/build-rushmore-photos.yml, or by hand) resolves each franchise's top players in advance.
// The server serves these entries before any live lookup. Existing entries are kept; the file is only rewritten when it grows.
//
// Two passes: a bulk pass (50 Wikipedia articles per request) resolves most players in a few dozen requests, then the full
// one-by-one search (service/photos.js) covers the rest until --minutes runs out. Progress is saved as it goes.
//
// Usage: node scripts/build-rushmore-photos.mjs [--per-team 60] [--limit N] [--minutes 95]
import { readFile, writeFile } from "node:fs/promises";
import { franchiseRoster, historyIndex, TEAMS } from "../service/rushmore.js";
import { findPlayerPhoto, batchArticlePhotos } from "../service/photos.js";

const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? Number(process.argv[i + 1]) : d; };
const PER_TEAM = arg("--per-team", 60), LIMIT = arg("--limit", Infinity), DEADLINE = Date.now() + arg("--minutes", 95) * 60e3;
const root = new URL("../", import.meta.url), FILE = new URL("rushmore_photos.json", root);
const read = async (f) => JSON.parse(await readFile(new URL(f, root), "utf8"));
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

const [facts, all, hist] = await Promise.all([read("player_facts.json"), read("all_players.json"), read("nba_history.json")]);
let out = { photos: {} };
try { out = await read("rushmore_photos.json"); } catch {}
const pos = new Map(all.players.map((p) => [p[0], p[2]])), hx = historyIndex(hist);

// every franchise's top players (Legends sort), deduped; players already resolved are skipped
const want = new Map();
for (const team of Object.keys(TEAMS))
  for (const p of franchiseRoster(facts.players, pos, hx, team).slice(0, PER_TEAM)) want.set(p.id, p.name);
let open_ = [...want].filter(([id]) => !out.photos[id]?.src);
console.log(`${want.size} players wanted, ${want.size - open_.length} already resolved, ${open_.length} open`);

async function save() {
  out.photos = Object.fromEntries(Object.entries(out.photos).sort(([a], [b]) => a.localeCompare(b)));
  out.updated = new Date().toISOString();
  await writeFile(FILE, JSON.stringify(out, null, 0) + "\n");
}
let added = 0, misses = [], pause = 1000;
// pass 1: bulk
for (let attempt = 0; attempt < 5; attempt++) {
  try {
    const byName = await batchArticlePhotos(open_.map(([, n]) => n), { onWait: () => console.log("bulk pass: rate limited; waiting 60s") });
    for (const [id, name] of open_) if (byName.has(name)) { out.photos[id] = { ...byName.get(name), name }; added++; }
    break;
  } catch (e) { console.log(`bulk pass: ${e.message}; waiting 60s`); await sleep(60e3); }
}
if (added) await save();
open_ = open_.filter(([id]) => !out.photos[id]?.src);
const todo = open_.slice(0, LIMIT);
console.log(`bulk pass: +${added}; ${todo.length} left for the one-by-one search`);
for (const [i, [id, name]] of todo.entries()) {
  if (Date.now() > DEADLINE) { console.log(`time budget used; ${todo.length - i} left for the next run`); break; }
  for (let attempt = 0; ; attempt++) {
    try {
      const v = await findPlayerPhoto(name, { ms: 15000 });
      if (v?.src) { out.photos[id] = { ...v, name }; added++; } else misses.push(name);
      break;
    } catch (e) {
      if (e.rate && attempt < 6) { pause = Math.min(pause * 2, 8000); console.log(`rate limited; waiting 60s (${name})`); await sleep(60e3); continue; }
      misses.push(`${name} (${e.message || "error"})`); break;
    }
  }
  if ((i + 1) % 25 === 0) { console.log(`${i + 1}/${todo.length}: +${added}`); if (added) await save(); }
  await sleep(pause);
}
if (added) await save();
console.log(`added ${added}; ${Object.keys(out.photos).length} total; no photo found for ${misses.length}`);
if (misses.length) console.log(`missing: ${misses.join(", ")}`);
