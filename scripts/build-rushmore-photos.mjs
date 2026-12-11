#!/usr/bin/env node
// Resolve Mount Rushmore photos ahead of time into rushmore_photos.json.
//
// NBA.com and ESPN have no headshot for many older players, so the app looks them up on Wikipedia / Wikidata / other-language
// Wikipedias / Wikimedia Commons (service/photos.js). Doing that live from Render is slow and rate-limited, so this script
// (run daily by .github/workflows/build-rushmore-photos.yml, or by hand) resolves each franchise's top players in advance.
// The server serves these entries before any live lookup. Existing entries are kept; the file is only rewritten when it grows.
//
// Usage: node scripts/build-rushmore-photos.mjs [--per-team 60] [--limit N]
import { readFile, writeFile } from "node:fs/promises";
import { franchiseRoster, historyIndex, TEAMS } from "../service/rushmore.js";
import { findPlayerPhoto } from "../service/photos.js";

const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? Number(process.argv[i + 1]) : d; };
const PER_TEAM = arg("--per-team", 60), LIMIT = arg("--limit", Infinity);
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
const open_ = [...want].filter(([id]) => !out.photos[id]?.src), todo = open_.slice(0, LIMIT);
console.log(`${want.size} players wanted, ${want.size - open_.length} already resolved, ${todo.length} to look up now`);

async function save() {
  out.photos = Object.fromEntries(Object.entries(out.photos).sort(([a], [b]) => a.localeCompare(b)));
  out.updated = new Date().toISOString();
  await writeFile(FILE, JSON.stringify(out, null, 0) + "\n");
}
let added = 0, misses = [], pause = 1000;
for (const [i, [id, name]] of todo.entries()) {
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
