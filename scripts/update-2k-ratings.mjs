#!/usr/bin/env node
// Refresh the bundled 2K27 ratings snapshot (ratings_2k27.json) from 2KRatings.com.
//
// Render's servers are blocked by 2KRatings' Cloudflare check, so the live app can't sync on its own. This script runs from
// somewhere else (the daily GitHub Action in .github/workflows/update-2k-ratings.yml, or by hand) and rewrites the snapshot only
// when the ratings actually changed. The app serves the snapshot, so a commit of it ships the new ratings on the next deploy.
//
// What it updates: every rostered player's OVR, rating change (▲/▼ delta = the movers list), badge count, position, team and
// attribute highlights, using the same parser and quality gate as the live sync (service/twokratings.js). The 2026 Draft Class
// view needs no separate data: the app picks the rookies (ESPN first-year players) out of these same team-page rows.
//
// Exit codes: 0 = snapshot updated or already current; 0 with a warning = 2KRatings unreachable (snapshot left untouched);
// 1 = unexpected error. It never bypasses a bot challenge: a blocked page counts as a failed page.
//
// Usage: node scripts/update-2k-ratings.mjs [--dry-run]
import { readFile, writeFile } from "node:fs/promises";
import { load } from "../service/espn.js";
import { fetch2KRatings, SOURCE } from "../service/twokratings.js";
import { parseRatingsFeed } from "../service/ratings-feed.js";

const FILE = new URL("../ratings_2k27.json", import.meta.url);
const dry = process.argv.includes("--dry-run");
const gh = !!process.env.GITHUB_ACTIONS;
const warn = (m) => console.log(gh ? `::warning::${m}` : `warning: ${m}`);

// Fields that count as a ratings change (the sync time alone does not).
const sig = (p) => JSON.stringify([p.name, p.ovr, p.delta ?? 0, p.team, p.badges ?? null, p.position ?? null, p.attributes ?? null]);
const fingerprint = (players) => players.map(sig).sort().join("\n");

async function main() {
  const current = JSON.parse(await readFile(FILE, "utf8"));
  // ESPN team list → 2KRatings team page URLs. A script has no user waiting, so give ESPN room.
  const league = await load("league", {}, { timeoutMs: 15000, retries: 2 });
  let got;
  try {
    got = await fetch2KRatings({ league, previous: current, pauseMs: 1200 });
  } catch (e) {
    warn(`2KRatings sync not used: ${e.message}. Snapshot left unchanged.`);
    return;
  }
  const feed = parseRatingsFeed(got.feed, { minPlayers: 300 });
  console.log(`2KRatings: ${feed.players.length} players from ${got.pages}/30 team pages${got.failed.length ? `; kept previous rows for ${got.failed.map((f) => f.split(":")[0]).join(", ")}` : ""}`);
  if (got.pages < 20) warn(`only ${got.pages}/30 team pages loaded; other teams keep their previous ratings`);

  if (fingerprint(feed.players) === fingerprint(current.players || [])) { console.log("No rating changes; snapshot left as is."); return; }

  const prev = new Map((current.players || []).map((p) => [p.name, p]));
  const changed = feed.players.filter((p) => sig(p) !== sig(prev.get(p.name) || {}));
  const ovrMoves = changed.filter((p) => prev.has(p.name) && prev.get(p.name).ovr !== p.ovr);
  console.log(`${changed.length} player rows changed (${ovrMoves.length} OVR moves${ovrMoves.length ? `, e.g. ${ovrMoves.slice(0, 5).map((p) => `${p.name} ${prev.get(p.name).ovr}→${p.ovr}`).join(", ")}` : ""}).`);

  const next = { ...current, asOf: got.feed.asOf, source: SOURCE, official: true, syncedAt: new Date().toISOString(), players: got.feed.players };
  if (dry) { console.log("--dry-run: not writing."); return; }
  await writeFile(FILE, JSON.stringify(next));
  console.log(`Wrote ${new URL(FILE).pathname}`);
}

main().catch((e) => { console.error(e?.stack || e); process.exit(1); });
