// Official NBA 2K27 ratings sync: the single source of truth behind /api/2k27-ratings (NBA Wikipedia 2K27 Ratings tab, player profiles, team rosters, LED movers
// ticker, Higher or Lower, Tier List Maker, Trade Machine badges, Ask Hooptrax).
//
// Hooptrax never estimates or simulates 2K ratings. Every OVR it shows comes from an official source:
//   0. 2KRatings.com      — the default when no RATINGS_FEED_URL is set (service/twokratings.js; RATINGS_2KRATINGS=off
//                           disables it). Gated: a parse that fails its sanity checks never replaces good data;
//                           a team page that fails keeps that team's rows from the last verified sync.
//   1. RATINGS_FEED_URL   — optional override feed (JSON; see service/ratings-feed.js for accepted shapes)
//   2. RATINGS_FEED_URL_2 — optional cross-check feed. It fills players the primary lacks and every disagreement
//                           is counted and logged (the primary always wins).
//   3. data/ratings-feed.json — the last verified sync, kept on disk so a failed upstream fetch never blanks the
//                           ratings or swaps in made-up numbers.
//   4. ratings_2k27.json  — the bundled official snapshot (used only before the first successful sync).
// Synced every hour by default (RATINGS_TTL_MIN) in the background, at server start-up, and on demand via POST /api/2k27-ratings/refresh
// (at most once every 10 minutes). If the feed is unreachable, the last verified sync is served with its own timestamp.
import { parseRatingsFeed, fetchRatingsFeed } from "./ratings-feed.js";
import { fetch2KRatings, SOURCE as SOURCE_2K } from "./twokratings.js";

const key = (n) => String(n || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[.'’]/g, "").replace(/\b(jr|sr|ii|iii|iv)\b/g, "").replace(/[^a-z0-9]+/g, "");

let status = { syncedAt: null, source: null, live: false, players: 0, conflicts: 0, crossChecked: 0, error: null, lastAttemptAt: null };
export const ratingsSyncStatus = () => status;

/**
 * Merge the primary feed with an optional cross-check feed. Primary rows win; cross-check rows fill gaps.
 * Returns the merged feed plus the names where the two official sources disagree.
 */
export function mergeFeeds(primary, secondary) {
  if (!secondary?.players?.length) return { feed: primary, conflicts: [] , crossChecked: 0 };
  if (!primary?.players?.length) return { feed: secondary, conflicts: [], crossChecked: 0 };
  const by = new Map(primary.players.map((p) => [key(p.name), p]));
  const conflicts = [];
  let crossChecked = 0;
  const players = [...primary.players];
  for (const s of secondary.players) {
    const p = by.get(key(s.name));
    if (!p) { players.push(s); continue; }
    crossChecked++;
    if (p.ovr !== s.ovr) conflicts.push({ name: p.name, primary: p.ovr, secondary: s.ovr });
  }
  return { feed: { ...primary, players, teams: primary.teams?.length ? primary.teams : secondary.teams || [], source: [primary.source, secondary.source].filter(Boolean).join(" + cross-checked with ") }, conflicts, crossChecked };
}

/**
 * One sync pass. Never throws: returns the freshest verified official dataset available.
 * env: { RATINGS_FEED_URL, RATINGS_FEED_URL_2 }; io: { readFile, writeFile, mkdir } (node:fs/promises); files: URLs.
 */
// network: false reads only the last verified sync on disk (or the bundled snapshot), with no upstream request. Page
// loads use that, so a slow or blocked ratings source never holds up a response; the network sync runs in the background.
export async function syncRatings({ env = {}, fetchImpl = globalThis.fetch, io, cacheFile, cacheDir, snapshotFile, league = null, log = () => {}, now = () => new Date(), network = true } = {}) {
  const urls = network ? [env.RATINGS_FEED_URL, env.RATINGS_FEED_URL_2].filter(Boolean) : [];
  if (network) status = { ...status, lastAttemptAt: now().toISOString() };
  if (network && !urls.length && env.RATINGS_2KRATINGS !== "off") {
    // default source: 2KRatings.com, parsed and gated by service/twokratings.js
    try {
      // last good 2KRatings rows: the disk cache, else the bundled 2KRatings snapshot (fresh deploys have no cache)
      const previous = (await io?.readFile(cacheFile, "utf8").then(JSON.parse).catch(() => null))
        || (snapshotFile ? await io?.readFile(snapshotFile, "utf8").then(JSON.parse).catch(() => null) : null);
      const got = await fetch2KRatings({ league, previous, fetchImpl, now: now().getTime() });
      const feed = parseRatingsFeed(got.feed, { minPlayers: 60 });
      const syncedAt = now().toISOString();
      await io?.mkdir(cacheDir, { recursive: true }).catch(() => {});
      await io?.writeFile(cacheFile, JSON.stringify({ ...feed, syncedAt })).catch(() => {});
      status = { ...status, syncedAt, source: SOURCE_2K, live: true, players: feed.players.length, conflicts: 0, crossChecked: 0, error: got.failed.length ? `${got.pages}/30 team pages synced; kept last verified rows for ${got.failed.map((f) => f.split(":")[0]).join(", ")} (${got.failed[0]})` : null };
      log(`[ratings] 2KRatings sync: ${feed.players.length} players from ${got.pages}/30 team pages${got.failed.length ? `; failed: ${got.failed.join("; ")}` : ""}`);
      return { ...feed, live: true, syncedAt };
    } catch (e) {
      status = { ...status, error: e.message };
      log(`[ratings] 2KRatings sync failed (${e.message}); keeping the last verified data`);
    }
  }
  if (urls.length) {
    const got = await Promise.allSettled(urls.map((u) => fetchRatingsFeed(u, { fetchImpl })));
    const [a, b] = got.map((r) => (r.status === "fulfilled" ? r.value : null));
    const errs = got.filter((r) => r.status === "rejected").map((r) => r.reason?.message || String(r.reason));
    if (a || b) {
      const { feed, conflicts, crossChecked } = mergeFeeds(a, b);
      if (conflicts.length) log(`[ratings] ${conflicts.length} OVR disagreement(s) between official feeds (primary kept): ${conflicts.slice(0, 5).map((c) => `${c.name} ${c.primary}/${c.secondary}`).join(", ")}`);
      const syncedAt = now().toISOString();
      await io?.mkdir(cacheDir, { recursive: true }).catch(() => {});
      await io?.writeFile(cacheFile, JSON.stringify({ ...feed, syncedAt })).catch(() => {});
      status = { ...status, syncedAt, source: feed.source || "official feed", live: true, players: feed.players.length, conflicts: conflicts.length, crossChecked, error: errs[0] || null };
      return { ...feed, live: true, syncedAt };
    }
    status = { ...status, error: errs.join("; ") };
    log(`[ratings] official feed unavailable (${status.error}); keeping the last verified sync`);
  }
  // last verified sync on disk
  const last = await io?.readFile(cacheFile, "utf8").then(JSON.parse).catch(() => null);
  if (last?.players?.length) {
    const feed = parseRatingsFeed(last);
    const fromLive = !!urls.length || !!env.RATINGS_FEED_URL || last.source === SOURCE_2K;    // a past live sync, read back from disk
    status = { ...status, syncedAt: last.syncedAt || last.fetchedAt || null, source: feed.source || "official feed", live: fromLive, players: feed.players.length };
    return { ...feed, live: status.live, syncedAt: status.syncedAt };
  }
  // bundled official snapshot
  const snap = parseRatingsFeed(JSON.parse(await io.readFile(snapshotFile, "utf8")));
  const snapRaw = JSON.parse(await io.readFile(snapshotFile, "utf8"));
  const snapAt = snapRaw.syncedAt || (snap.asOf ? new Date(`${snap.asOf}T12:00:00Z`).toISOString() : null);
  status = { ...status, syncedAt: snapAt, source: snap.source, live: false, players: snap.players.length };
  return { ...snap, live: false, syncedAt: status.syncedAt };
}
