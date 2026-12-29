#!/usr/bin/env node
// NBA data service: caches ESPN's public feeds and serves normalized JSON + the static UI.
// Zero dependencies. Node 18+.   PORT=8787 node server.js
import { createServer } from "node:http";
import { gzipSync } from "node:zlib";
import { readFile, stat } from "node:fs/promises";
import { extname, join, normalize as normPath, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { createStore } from "./service/store.js";
import { setResolver, setRatingsFeedProvider, setSneakersProvider, transactionsStatus, UPSTREAM_TIMEOUT_MS, exportStartsCache, importStartsCache } from "./service/espn.js";
import { syncRatings, ratingsSyncStatus } from "./service/ratings2k.js";
import { kicksFor } from "./service/sneakers.js";

const ROOT = fileURLToPath(new URL(".", import.meta.url));
// .env (local only, git-ignored): KEY=VALUE lines; real environment variables win.
try {
  for (const line of (await readFile(join(ROOT, ".env"), "utf8")).split(/\r?\n/)) {
    const m = /^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
} catch {}
const PORT = Number(process.env.PORT) || 8787;
const HOST = process.env.HOST || (process.env.PORT ? "0.0.0.0" : "127.0.0.1");   // Render (and any host that sets PORT): listen publicly
const QUIET = process.env.QUIET === "1";
const log = (...a) => { if (!QUIET) console.log(new Date().toISOString(), ...a); };

export const store = createStore({ log: (m) => log("[store]", m) });
const liveStore = store;            // the live-data cache, for routes where `store` is the accounts store
setResolver((resource, params) => store.get(resource, params).then((r) => r.data));
// NBA 2K27 ratings (service/ratings2k.js): 2KRatings.com by default (service/twokratings.js), or RATINGS_FEED_URL when set;
// synced at start-up and hourly in the background; the last verified sync survives restarts in data/ratings-feed.json.
const ratingsSync = async (extra) => syncRatings({ env: process.env, io: await import("node:fs/promises"), cacheDir: new URL("./data/", import.meta.url),
  cacheFile: new URL("./data/ratings-feed.json", import.meta.url), snapshotFile: new URL("./ratings_2k27.json", import.meta.url), log: (m) => log(m), ...extra });
// Requests read the last verified sync (or the bundled snapshot) only: never 2KRatings itself, so a blocked or hanging
// ratings source can't stall /api/2k27-ratings, profiles, search, award leaders or nba_history.json.
setRatingsFeedProvider(({ league } = {}) => ratingsSync({ league, network: false }));
// Background 2K27 sync: once at start-up, then every RATINGS_TTL_MIN (default 60) minutes, no request needed. It pulls
// 2KRatings (or RATINGS_FEED_URL), writes data/ratings-feed.json, then republishes the ratings resource from it.
const RATINGS_EVERY_MS = (Number(process.env.RATINGS_TTL_MIN) || 60) * 60e3;
let ratingsSyncing = null;
const syncRatingsNow = () => (ratingsSyncing ||= (async () => {
  const league = await store.get("league").then((r) => r.data).catch(() => null);
  await ratingsSync({ league, network: true });
  await store.get("ratings", {}, { force: true });
})().catch((e) => log("[ratings] background sync:", e.message)).finally(() => { ratingsSyncing = null; }));
setTimeout(syncRatingsNow, 5000).unref?.();
setInterval(syncRatingsNow, RATINGS_EVERY_MS).unref?.();

// Sneaker deals: SNEAKERS_FEED_URL (an endorsement-directory export, same shape as sneakers.json) re-read once a day,
// the last good copy kept in data/sneakers-feed.json; otherwise the bundled sneakers.json.
let sneakerFeed = { at: 0, json: null };
setSneakersProvider(async () => {
  const fsp = await import("node:fs/promises");
  const cache = new URL("./data/sneakers-feed.json", import.meta.url), url = process.env.SNEAKERS_FEED_URL;
  if (url && Date.now() - sneakerFeed.at > 864e5) {
    try {
      const r = await fetch(url, { headers: { accept: "application/json", "user-agent": "Hooptrax/1.0 (sneaker deals sync)" }, signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const json = await r.json(); const { parseSneakers } = await import("./service/sneakers.js"); parseSneakers(json);
      sneakerFeed = { at: Date.now(), json };
      await fsp.mkdir(new URL("./data/", import.meta.url), { recursive: true }).catch(() => {}); await fsp.writeFile(cache, JSON.stringify(json)).catch(() => {});
    } catch (e) { log(`[sneakers] feed unavailable (${e.message}); keeping the last good copy`); sneakerFeed.at = Date.now() - 864e5 + 36e5; }
  }
  if (sneakerFeed.json) return sneakerFeed.json;
  const last = await fsp.readFile(cache, "utf8").then(JSON.parse).catch(() => null);
  if (last) return (sneakerFeed.json = last);
  return JSON.parse(await fsp.readFile(new URL("./sneakers.json", import.meta.url), "utf8"));
});

// Common abbreviations → ESPN's own (ESPN uses GS, NO, NY, SA, UTAH, WSH).
const ALIASES = { GSW: "GS", NOP: "NO", NYK: "NY", SAS: "SA", UTA: "UTAH", WAS: "WSH", PHO: "PHX", BRK: "BKN", CHO: "CHA" };
async function resolveTeam(input) {
  const raw = String(input || "").trim();
  if (/^\d{1,3}$/.test(raw)) return raw;
  const abbr = (ALIASES[raw.toUpperCase()] || raw.toUpperCase());
  const { data } = await store.get("teams");
  const t = data.find((x) => x.abbr.toUpperCase() === abbr);
  return t ? t.id : null;
}

/* ---- Response cache: read-heavy GET endpoints are answered from memory (serialized + gzipped once) ----
   RCACHE_RULES maps a path to a TTL. Only anonymous, cookie-independent GETs are listed. A route sets nothing;
   the router marks the response (res.rcKey / res.rcTtl) and json() stores 200 responses.
   Stale-while-revalidate: once an entry's TTL passes it is still answered instantly (x-cache: STALE) while one
   background re-run of the route refreshes it (deduplicated per key). The cache is saved to Postgres (or a file)
   every few minutes and restored at boot, so even the first request after a restart is answered from memory. */
const RCACHE = new Map();               // key → { at, ttl, body: Buffer, gz: Buffer|null }
const RCACHE_DIRTY = new Set();         // keys changed since the last snapshot save
const SEC = 1000;
const RCACHE_RULES = [
  [/^\/api\/scoreboard$/, 30 * SEC], [/^\/api\/standings-hub$/, 60 * SEC],  [/^\/api\/games\/\d+$/, 15 * SEC],
  [/^\/api\/(standings|players|team-stats|sos|lineups|starters|positions|league|teams|coaches|starts)$/, 5 * 60 * SEC],
  [/^\/api\/(injuries|news|transactions)$/, 2 * 60 * SEC],
  [/^\/api\/(2k27-ratings|2k-ratings|alltime-positions|sneakers|front-offices)$/, 10 * 60 * SEC],
  [/^\/api\/(trade-rumors|trending-trades|featured-trade|award-leaders)$/, 2 * 60 * SEC],
  [/^\/api\/(draft-prospects|intel\/narrative)$/, 10 * 60 * SEC],
  [/^\/api\/rosters\/\w+$/, 5 * 60 * SEC], [/^\/api\/(bio|career|honors)\/\d+$/, 30 * 60 * SEC],
  [/^\/api\/arcade\/(grid-answers|leaderboard)$/, 60 * SEC], [/^\/api\/arcade\/players$/, 10 * 60 * SEC],
  // anonymous encyclopedia / search reads (no cookies read by these handlers)
  [/^\/api\/players\/(\d{1,12}|x-[a-z0-9-]{2,40})\/full$/, 10 * 60 * SEC], [/^\/api\/people\/[a-z0-9-]{3,40}$/, 10 * 60 * SEC],
  [/^\/api\/players\/(search|directory)$/, 10 * 60 * SEC], [/^\/api\/players\/resolve$/, 60 * 60 * SEC],
  [/^\/api\/(schedule|college)\/\w+$/, 10 * 60 * SEC], [/^\/api\/search$/, 30 * 60 * SEC],
];
/** TTL for a GET, or 0. Random HoopGrids without a seed must stay random, so only daily/seeded grids are cached. */
export function rcacheTtl(pathname, params) {
  if (pathname === "/api/arcade/grid") return params.get("mode") === "random" && !params.get("seed") ? 0 : 5 * 60 * SEC;
  for (const [re, ttl] of RCACHE_RULES) if (re.test(pathname)) return ttl;
  return 0;
}
const acceptsGzip = (req) => /\bgzip\b/.test(String(req?.headers?.["accept-encoding"] || ""));
function sendBody(res, status, type, buf, gz, extra = {}) {
  if (res.headersSent || res.writableEnded) return;           // already answered (cold-request ceiling hit first)
  const useGz = gz && acceptsGzip(res.req);
  res.writeHead(status, { "content-type": type, "cache-control": "no-store", "access-control-allow-origin": "*", vary: "accept-encoding", ...(useGz ? { "content-encoding": "gzip" } : {}), ...extra });
  res.end(res.req?.method === "HEAD" ? undefined : useGz ? gz : buf);
}
const gzipIfBig = (buf) => (buf.length > 1024 ? gzipSync(buf, { level: 6 }) : null);
const json = (res, status, body) => {
  const buf = Buffer.from(JSON.stringify(body));
  const gz = gzipIfBig(buf);
  if (status === 200 && res.rcKey && !res.getHeader("set-cookie")) {
    RCACHE.delete(res.rcKey); RCACHE.set(res.rcKey, { at: Date.now(), ttl: res.rcTtl, body: buf, gz });   // re-insert: most recent last
    RCACHE_DIRTY.add(res.rcKey);
    if (RCACHE.size > 2000) RCACHE.delete(RCACHE.keys().next().value);
  }
  sendBody(res, status, "application/json; charset=utf-8", buf, gz, res.rcKey ? { "x-cache": "MISS" } : {});
};

/** 2K27 ratings with each player's position from the shared resolver (official 2K position kept when the feed has one). */
async function ratingsRoute(req, res) {
  try {
    const [r, l] = await Promise.all([store.get("ratings"), store.get("lineups").catch(() => null)]);
    const prim = l?.data?.primary || {};
    return json(res, 200, { ...r, data: { ...r.data, players: r.data.players.map((p) => (p.officialPos || !prim[p.id] ? p : { ...p, pos: prim[p.id].pos })) } });
  } catch (err) { return json(res, 502, { error: `Couldn't reach ESPN: ${err.message}`, resource: "ratings" }); }
}
/* On-demand 2K27 sync: re-pulls the ratings feed now (POST, at most once every 10 minutes for everyone). */
let ratingsForcedAt = 0;
async function ratingsRefreshRoute(req, res) {
  if (req.method !== "POST") { res.writeHead(405, { allow: "POST" }); return res.end(); }
  noStore(res);
  const wait = ratingsForcedAt + 10 * 60e3 - Date.now();
  if (wait > 0) return json(res, 429, { error: `Refreshed recently; try again in ${Math.ceil(wait / 60e3)} min`, data: ratingsSyncStatus() });
  ratingsForcedAt = Date.now();
  // the sync itself runs in the background (up to ~30 pages); answer right away with the current status
  syncRatingsNow().then(() => store.get("lineups", {}, { force: true }).catch(() => null));
  return json(res, 202, { data: { ...ratingsSyncStatus(), syncing: true } });
}
async function serve(res, resource, params) {
  try {
    json(res, 200, await store.get(resource, params));
  } catch (err) {
    json(res, 502, { error: `Couldn't reach ESPN: ${err.message}`, resource });
  }
}

/* Image proxy for canvas exports (receipt / ballot cards). Same-origin bytes can never taint a canvas,
   even on browsers that drop ESPN's CORS headers. Locked to ESPN's image CDN so it isn't an open proxy. */
const IMG_HOSTS = new Set(["a.espncdn.com", "cdn.nba.com", "upload.wikimedia.org", "thumb.wikimedia.org"]);
const imgCache = new Map();          // url -> { type, body, at }
async function proxyImage(req, res, m, q) {
  let target;
  try { target = new URL(q.get("url") || ""); } catch { return json(res, 400, { error: "url must be an absolute https URL" }); }
  if (target.protocol !== "https:" || !IMG_HOSTS.has(target.hostname)) return json(res, 400, { error: "Only ESPN image CDN URLs can be proxied" });
  const key = target.href;
  const send = (hit) => { res.writeHead(200, { "content-type": hit.type, "cache-control": "public, max-age=86400", "access-control-allow-origin": "*" }); res.end(hit.body); };
  const cached = imgCache.get(key);
  if (cached && Date.now() - cached.at < 24 * 3600e3) return send(cached);
  try {
    const r = await fetch(key, { signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS) });
    const type = r.headers.get("content-type") || "";
    if (!r.ok || !type.startsWith("image/")) { res.writeHead(r.status === 404 ? 404 : 502); return res.end(); }
    const body = Buffer.from(await r.arrayBuffer());
    if (body.length > 3 * 1024 * 1024) { res.writeHead(413); return res.end(); }
    const hit = { type, body, at: Date.now() };
    imgCache.set(key, hit);
    if (imgCache.size > 400) imgCache.delete(imgCache.keys().next().value);
    send(hit);
  } catch { res.writeHead(502); res.end(); }
}

/* Hooptrax Live Polls: tap-to-vote community polls (MVP, ROY, DPOY, Player of the Week).
   Counts live in memory and are flushed to data/polls.json; a redeploy on hosts with ephemeral disks resets them.
   One vote per poll per browser (client id) and per IP. */
import { writeFile, mkdir } from "node:fs/promises";
import { createHash } from "node:crypto";
const POLL_FILE = join(ROOT, "data", "polls.json");
const polls = new Map();           // pollId -> { counts: {optionId: n}, voters: Set<hash> }
try { const saved = JSON.parse(await readFile(POLL_FILE, "utf8")); for (const [id, v] of Object.entries(saved)) polls.set(id, { counts: v.counts || {}, voters: new Set(v.voters || []) }); } catch {}
let pollFlush = null;
const flushPolls = () => {
  if (pollFlush) return;
  pollFlush = setTimeout(async () => {
    pollFlush = null;
    const out = Object.fromEntries([...polls].map(([id, v]) => [id, { counts: v.counts, voters: [...v.voters] }]));
    try { await mkdir(join(ROOT, "data"), { recursive: true }); await writeFile(POLL_FILE, JSON.stringify(out)); } catch {}
  }, 2000);
  pollFlush.unref?.();
};
const POLL_ID = /^[a-z0-9-]{3,48}$/, OPT_ID = /^[0-9]{1,12}$/;
const pollView = (id) => { const p = polls.get(id); const counts = p ? p.counts : {}; return { id, counts, total: Object.values(counts).reduce((a, b) => a + b, 0) }; };
function readBody(req, limit = 2048) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on("data", (c) => { size += c.length; if (size > limit) { reject(new Error("too large")); req.destroy(); } else chunks.push(c); });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8"))); req.on("error", reject);
  });
}
async function pollsRoute(req, res, m, q) {
  if (req.method === "GET") {
    const ids = (q.get("ids") || "").split(",").filter((x) => POLL_ID.test(x)).slice(0, 20);
    return json(res, 200, { data: Object.fromEntries(ids.map((id) => [id, pollView(id)])) });
  }
  if (req.method !== "POST") { res.writeHead(405); return res.end(); }
  let body;
  try { body = JSON.parse(await readBody(req)); } catch { return json(res, 400, { error: "Send JSON: { poll, option, voter }" }); }
  const { poll, option, voter } = body || {};
  if (!POLL_ID.test(String(poll)) || !OPT_ID.test(String(option)) || !/^[a-z0-9]{8,40}$/i.test(String(voter))) return json(res, 400, { error: "Invalid poll, option or voter id" });
  if (!polls.has(poll) && polls.size >= 300) return json(res, 429, { error: "Too many polls" });
  const p = polls.get(poll) || polls.set(poll, { counts: {}, voters: new Set() }).get(poll);
  if (!(option in p.counts) && Object.keys(p.counts).length >= 30) return json(res, 400, { error: "Too many options" });
  const ip = String(req.headers["x-forwarded-for"] || req.socket.remoteAddress || "").split(",")[0].trim();
  const keys = [createHash("sha256").update(`${poll}|v|${voter}`).digest("hex").slice(0, 20), createHash("sha256").update(`${poll}|ip|${ip}`).digest("hex").slice(0, 20)];
  if (keys.some((k) => p.voters.has(k))) return json(res, 409, { error: "Already voted", data: pollView(poll) });
  keys.forEach((k) => p.voters.add(k));
  p.counts[option] = (p.counts[option] || 0) + 1;
  flushPolls();
  return json(res, 200, { data: pollView(poll) });
}

/* Hooptrax AI: Gemini (free tier, streamed) grounded in a question-sliced view of the live cache,
   with a zero-key local engine fallback that answers in milliseconds. */
import { SYSTEM_PROMPT, systemPrompt, buildIndex, buildContext, localAnswer, chipsFor, cardsFor, scheduleDates, isRetiredQ } from "./service/chat.js";
import { projectLottery, lotteryTable, DEFAULT_FORMAT } from "./service/draft.js";
// gemini-2.5-flash is closed to new API keys (404) and the free-tier flash models are often over quota (429),
// so the fast flash-lite models lead. Override with GEMINI_MODELS.
const GEMINI_MODELS = (process.env.GEMINI_MODELS || "gemini-3.5-flash-lite,gemini-flash-lite-latest,gemini-flash-latest").split(",").map((x) => x.trim()).filter(Boolean);
const FIRST_TOKEN_MS = 6000, STREAM_MAX_MS = 25000, TOOL_MS = 7000;   // tool lookups get their own budget before the first token
const modelDownUntil = new Map();            // model -> ms timestamp; skip models that just failed (404/429/timeout)
const AI_PER_HOUR = 15;
const aiHits = new Map();                    // ip -> timestamps (ms) of AI calls in the last hour

/* 14-day schedule cache: yesterday, today and the next 14 days (US Eastern), refreshed every 15 minutes. */
let schedule = [];
export async function refreshSchedule() {
  const dates = scheduleDates();
  const got = await Promise.allSettled(dates.map((date) => store.get("scoreboard", { date })));
  const fresh = dates.map((date, i) => (got[i].status === "fulfilled" ? { date, games: got[i].value.data?.games || [] } : schedule.find((x) => x.date === date))).filter(Boolean);
  if (fresh.length) schedule = fresh;
  return schedule;
}

let staticData = null, indexMemo = { league: null, history: null, index: null };
/**
 * After-game refresh: when another game goes final, season stats, standings and injuries are re-fetched right
 * away (instead of waiting out their cache), so the award and All-Star models re-rank minutes after the final buzzer.
 */
let finalsSeen = null;
async function refreshAfterFinals() {
  try {
    const sb = (await store.get("scoreboard")).data;
    const finals = (sb?.games || []).filter((g) => g.status?.completed).map((g) => g.id).sort().join(",");
    if (finalsSeen != null && finals !== finalsSeen && finals.length >= finalsSeen.length) {
      // everything that depends on results: box-score stats, standings, injuries, team net ratings, remaining SOS,
      // 2K27 ratings (stat model), rosters and the transactions wire
      await Promise.allSettled(["players", "standings", "injuries", "transactions"].map((r) => store.get(r, {}, { force: true })));
      await Promise.allSettled(["teamstats", "sos", "ratings", "league"].map((r) => store.get(r, {}, { force: true })));
      await store.get("lineups", {}, { force: true }).catch(() => {});   // a starter back from injury re-enters the night he starts
      dirCache.at = 0; liveHist.at = 0;
      log(`[sync] new final(s): stats, standings, injuries, net ratings, SOS, ratings, rosters and transactions refreshed`);
    }
    finalsSeen = finals;
  } catch { /* next tick */ }
}
if (!process.env.NO_WARM) setInterval(refreshAfterFinals, 2 * 60e3).unref?.();

/** nba_history.json with the all-time career boards brought up to date (active players' live ESPN career totals). */
let liveHist = { at: 0, p: null };
async function liveHistory(history) {
  if (!history) return history;
  if (!liveHist.p || Date.now() - liveHist.at > 30 * 60e3) {
    const careerOf = async (id) => {
      const [career, stats, log] = await Promise.all([timeout(store.get("career", { id }).then((r) => r.data), 6000, null),
        store.get("players").then((r) => r.data).catch(() => null), timeout(store.get("gamelog", { id }).then((r) => r.data).catch(() => null), 6000, null)]);
      const seasonGp = stats?.players?.find((p) => String(p.id) === id)?.stats?.gp;
      return withUnfoldedGames(career, seasonGp, log?.games);
    };
    liveHist = { at: Date.now(), p: liveCareerLeaders(history.careerLeaders, careerOf)
      .then((careerLeaders) => ({ ...history, careerLeaders, careerLeadersAsOf: new Date().toISOString() }))
      .catch(() => { liveHist.at = 0; return history; }) };
  }
  return liveHist.p;
}
/** NBA.com person ids for history rows (by ESPN id, else by a unique name) so legends get official headshots. */
export function withNbaIds(history, all) {
  if (!history || !all?.players) return history;
  const f = all.fields, I = (k) => f.indexOf(k);
  const byEspn = new Map(), byName = new Map(), count = new Map();
  for (const r of all.players) {
    const nba = r[I("nba")]; if (!nba) continue;
    if (r[I("espn")]) byEspn.set(String(r[I("espn")]), nba);
    const k = String(r[I("name")]).toLowerCase(); count.set(k, (count.get(k) || 0) + 1); byName.set(k, nba);
  }
  const idOf = (row) => byEspn.get(String(row.id)) || (count.get(String(row.name).toLowerCase()) === 1 ? byName.get(String(row.name).toLowerCase()) : null) || null;
  const tag = (rows) => (rows || []).map((r) => ({ ...r, nbaId: r.nbaId || idOf(r) }));
  const map = (o) => Object.fromEntries(Object.entries(o || {}).map(([k, v]) => [k, tag(v)]));
  return { ...history, legends: tag(history.legends), careerLeaders: map(history.careerLeaders), singleSeason: map(history.singleSeason) };
}
async function chatData() {
  staticData ||= Promise.all([readFile(join(ROOT, "nba_history.json"), "utf8"), readFile(join(ROOT, "prospects.json"), "utf8"), readFile(join(ROOT, "salaries_2026_27.json"), "utf8")])
    .then(([h, p, b]) => ({ history: JSON.parse(h), prospects: JSON.parse(p), book: JSON.parse(b) })).catch(() => ({}));
  const names = ["scoreboard", "standings", "injuries", "transactions", "ratings", "league", "players"];
  const got = await Promise.allSettled(names.map((n) => store.get(n)));
  const d = { ...(await staticData) };
  d.history = await liveHistory(d.history);
  names.forEach((n, i) => { d[n === "players" ? "stats" : n] = got[i].status === "fulfilled" ? got[i].value.data : null; });
  if (!schedule.length) await refreshSchedule().catch(() => {});
  // keep today's entry in step with the live scoreboard
  d.schedule = schedule.map((x) => (d.scoreboard?.games?.length && x.games.some((g) => d.scoreboard.games[0].id === g.id) ? { ...x, games: d.scoreboard.games } : x));
  if (d.standings) {
    try {
      const proj = projectLottery(d.standings, DEFAULT_FORMAT, () => 0.5);
      const table = lotteryTable(DEFAULT_FORMAT, { balls: proj.balls, order: proj.order, ties: proj.lottery.map((t) => t.tie) });
      d.lottery = table.map((r) => ({ ...r, team: proj.lottery[r.seed - 1]?.team }));
    } catch {}
  }
  if (indexMemo.league !== d.league || indexMemo.history !== d.history) indexMemo = { league: d.league, history: d.history, index: buildIndex(d) };
  d.index = indexMemo.index;
  return d;
}

/** Stream a Gemini answer. Calls onDelta(text) per chunk; resolves { text, model } or { error }.
 *  Gives up (so the caller can answer locally) if no text arrives within FIRST_TOKEN_MS of `t0`. */
const SEARCH_ON = process.env.GEMINI_SEARCH !== "0";
const noSearch = new Set();     // models that rejected the google_search tool: retried and asked without it
let searchDownUntil = 0;        // search grounding over quota (429): answer from the DATA block alone for a while
const searchFor = (model) => SEARCH_ON && !noSearch.has(model) && Date.now() > searchDownUntil;
/* Ask Hooptrax tool calling (service/chat-tools.js): Gemini must call server-side lookups for any stat, score, roster,
   schedule, injury or cap question. TOOLS_ON=0 falls back to the DATA block + search grounding. */
import { TOOL_DECLS, TOOL_RULES, makeTools, easternDate } from "./service/chat-tools.js";
const TOOLS_ON = process.env.GEMINI_TOOLS !== "0";
const chatTools = makeTools({ get: (r, p) => store.get(r, p || {}).then((x) => x.data).catch(() => null), chatData, salaryOf: (p, c) => salaryOf(p, c) });
/** Today's slate (US Eastern) for the system prompt. */
async function slateLine() {
  const sb = await timeout(store.get("scoreboard", { date: easternDate().replace(/-/g, "") }).then((r) => r.data).catch(() => null), 1500, null);
  const g = sb?.games || [];
  return g.length ? `TODAY'S SLATE (${g.length} games): ${g.map((x) => `${x.shortName} ${x.status?.state === "pre" ? x.status.shortDetail : `${x.away?.score}-${x.home?.score} ${x.status?.shortDetail || ""}`}`).join("; ")}` : "TODAY'S SLATE: no NBA games today.";
}
const nowEastern = () => new Date().toLocaleString("en-US", { timeZone: "America/New_York", weekday: "long", month: "long", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
/** Tool phase: let the model call lookups (up to 3 rounds) before the streamed answer. Returns the extra turns. */
async function toolPhase(model, key, sys, contents, deadline) {
  const turns = [];
  for (let round = 0; round < 3 && Date.now() < deadline - 800; round++) {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: "POST", headers: { "content-type": "application/json", "x-goog-api-key": key }, signal: AbortSignal.timeout(Math.max(800, deadline - Date.now())),
      body: JSON.stringify({ systemInstruction: { parts: [{ text: sys }] }, contents: [...contents, ...turns], tools: [{ functionDeclarations: TOOL_DECLS }], toolConfig: { functionCallingConfig: { mode: "AUTO" } }, generationConfig: { temperature: 0 } }),
    });
    if (!r.ok) throw Object.assign(new Error(`tools ${r.status}`), { status: r.status });
    const j = await r.json();
    const parts = j.candidates?.[0]?.content?.parts || [];
    const calls = parts.filter((p) => p.functionCall);
    if (!calls.length) break;
    turns.push({ role: "model", parts });
    const results = await Promise.all(calls.map(async (c) => ({ functionResponse: { name: c.functionCall.name, response: { result: await chatTools.run(c.functionCall.name, c.functionCall.args) } } })));
    turns.push({ role: "user", parts: results });
    log(`[ai] tools: ${calls.map((c) => `${c.functionCall.name}(${JSON.stringify(c.functionCall.args).slice(0, 60)})`).join(", ")}`);
  }
  return turns;
}
async function askGemini(question, history, contextText, onDelta = () => {}, t0 = Date.now()) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) return { error: "no-key" };
  const contents = [...history.slice(-6).map((m) => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: String(m.text || "").slice(0, 1500) }] })),
    { role: "user", parts: [{ text: `DATA (live):\n${contextText}\n\nQUESTION: ${question}` }] }];
  const sys = TOOLS_ON ? `NOW: ${nowEastern()} (America/New_York). Season: 2026-27.\n${await slateLine()}\n\n${systemPrompt()}\n\n${TOOL_RULES}` : systemPrompt();
  let toolTurns = [];
  if (TOOLS_ON) {
    const tm = GEMINI_MODELS.find((m) => !(modelDownUntil.get(m) > Date.now())) || GEMINI_MODELS[0];
    try { toolTurns = await toolPhase(tm, key, sys, contents, t0 + TOOL_MS); }
    catch (e) { log(`[ai] tool phase failed (${e.message}); answering from the DATA block`); if (e.status === 429 || e.status === 404) modelDownUntil.set(tm, Date.now() + (e.status === 404 ? 6 * 3600e3 : 90e3)); }
    contents.push(...toolTurns);
  }
  const budget = FIRST_TOKEN_MS + (toolTurns.length ? TOOL_MS : 0);
  let last = "unavailable";
  const order = [...GEMINI_MODELS.filter((m) => !(modelDownUntil.get(m) > Date.now())), ...GEMINI_MODELS.filter((m) => modelDownUntil.get(m) > Date.now())];
  for (const model of order) {
    const left = budget - (Date.now() - t0);
    if (left < 400) { last = "timeout"; break; }
    const ac = new AbortController();
    let firstTimer = setTimeout(() => ac.abort(new Error("first-token")), left);
    const hardTimer = setTimeout(() => ac.abort(new Error("max")), STREAM_MAX_MS);
    let text = "", finish = "";
    const searched = !TOOLS_ON && searchFor(model);
    try {
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`, {
        method: "POST", headers: { "content-type": "application/json", "x-goog-api-key": key },
        // Google Search grounding: the model looks things up instead of answering current facts from memory.
        // Turned off per model if that model rejects the tool (and globally with GEMINI_SEARCH=0).
        body: JSON.stringify({ systemInstruction: { parts: [{ text: sys }] }, contents, generationConfig: { temperature: 0.2, maxOutputTokens: 4096 },
          // with tool calling on, the answer comes from the lookups already made (function tools declared, calls disabled);
          // otherwise Google Search grounding (per model, GEMINI_SEARCH=0 to disable)
          ...(TOOLS_ON ? { tools: [{ functionDeclarations: TOOL_DECLS }], toolConfig: { functionCallingConfig: { mode: "NONE" } } } : searchFor(model) ? { tools: [{ google_search: {} }] } : {}) }),
        signal: ac.signal,
      });
      if (!r.ok) {
        const j = await r.json().catch(() => ({}));
        last = `${r.status} ${j?.error?.status || ""}`.trim();
        if (r.status === 400 && /API key/i.test(j?.error?.message || "")) return { error: "bad-key" };
        if (searched && r.status === 400 && /tool|search|ground/i.test(j?.error?.message || "")) { noSearch.add(model); order.splice(order.indexOf(model) + 1, 0, model); clearTimeout(firstTimer); clearTimeout(hardTimer); continue; }
        if (searched && r.status === 429) { searchDownUntil = Date.now() + 10 * 60e3; log("[ai] search grounding over quota; answering from live data only for 10 min"); order.splice(order.indexOf(model) + 1, 0, model); clearTimeout(firstTimer); clearTimeout(hardTimer); continue; }
        modelDownUntil.set(model, Date.now() + (r.status === 404 ? 6 * 3600e3 : r.status === 429 ? 90e3 : 30e3));
        continue;
      }
      const dec = new TextDecoder(); let buf = "";
      for await (const chunk of r.body) {
        buf += dec.decode(chunk, { stream: true });
        let nl;
        while ((nl = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1);
          if (!line.startsWith("data:")) continue;
          let j; try { j = JSON.parse(line.slice(5)); } catch { continue; }
          const cand = j.candidates?.[0];
          const piece = (cand?.content?.parts || []).filter((p) => !p.thought).map((p) => p.text || "").join("");
          if (cand?.finishReason) finish = cand.finishReason;
          if (piece) { if (!text) clearTimeout(firstTimer); text += piece; onDelta(piece); }
        }
      }
      clearTimeout(firstTimer); clearTimeout(hardTimer);
      if (text.trim()) { modelDownUntil.delete(model); return { text: text.trim() + (finish === "MAX_TOKENS" ? " …" : ""), model }; }
      last = "empty";
    } catch (e) {
      clearTimeout(firstTimer); clearTimeout(hardTimer);
      if (text.trim()) return { text: text.trim() + " …", model };           // cut off mid-stream: keep what we have
      last = ac.signal.reason?.message === "first-token" ? "timeout" : "network";
      if (last === "timeout") modelDownUntil.set(model, Date.now() + 60e3);
    }
  }
  return { error: last };
}

/* Live verification for history questions the dataset may not cover yet (new jersey retirements, Hall of Fame
   classes, 2025-26 events): scan recent ESPN NBA news (league feed + the team's own feed) for matching headlines. */
const teamNews = new Map();          // espnTeamId -> { at, items }
async function espnTeamNews(teamId) {
  const hit = teamNews.get(teamId);
  if (hit && Date.now() - hit.at < 15 * 60e3) return hit.items;
  const items = parseEspnNews(JSON.parse(await fetchText(`${ESPN_NEWS.split("?")[0]}?team=${encodeURIComponent(teamId)}&limit=40`, { ua: false, ms: 1400 })));
  teamNews.set(teamId, { at: Date.now(), items });
  if (teamNews.size > 40) teamNews.delete(teamNews.keys().next().value);
  return items;
}
const LIVE_WORDS = /retir|jersey|rafters|hall of fame|inducted|enshrin|honou?r|statue|ring of honor/i;
async function liveVerify(question, ctx, d) {
  if (!isRetiredQ(question) && !/hall of fame|\bhof\b|inducted|enshrine|honou?r|statue/i.test(question)) return "";
  const players = ctx.entities.players, teams = ctx.entities.teams;
  if (!players.length && !teams.length) return "";
  const pools = [rumorCache.espnItems || []];
  const ids = teams.map((t) => d.league?.teams?.[t.abbr]?.id).filter(Boolean);
  for (const p of players) { const tm = d.league?.teams?.[d.league.players.find((x) => x.id === p.id)?.teamAbbr]; if (tm?.id) ids.push(tm.id); }
  const got = await Promise.race([Promise.allSettled([...new Set(ids)].slice(0, 3).map(espnTeamNews)), new Promise((r) => setTimeout(() => r([]), 1500))]);
  for (const g of got) if (g.status === "fulfilled") pools.push(g.value);
  const keys = [...players.map((p) => p.name.split(" ").slice(-1)[0]), ...teams.map((t) => t.name.split(" ").slice(-1)[0])].map((k) => k.toLowerCase());
  const seen = new Set(), lines = [];
  for (const it of pools.flat()) {
    const blob = `${it.title} ${it.text}`;
    if (!LIVE_WORDS.test(blob) || !keys.some((k) => blob.toLowerCase().includes(k)) || seen.has(it.title)) continue;
    seen.add(it.title);
    lines.push(`LIVE ESPN NEWS (${it.date ? new Date(it.date).toISOString().slice(0, 10) : "recent"}): ${it.title}${it.text ? ` — ${it.text.slice(0, 220)}` : ""}`);
    if (lines.length >= 5) break;
  }
  return lines.join("\n");
}

async function chatRoute(req, res) {
  if (req.method !== "POST") { res.writeHead(405); return res.end(); }
  const t0 = Date.now();
  let body;
  try { body = JSON.parse(await readBody(req, 24 * 1024)); } catch { return json(res, 400, { error: "Send JSON: { message, history }" }); }
  const question = String(body?.message || "").trim().slice(0, 500);
  if (!question) return json(res, 400, { error: "Empty message" });
  const history = Array.isArray(body?.history) ? body.history.filter((m) => m && typeof m.text === "string").slice(-6) : [];
  const d = await chatData();
  const ctx = buildContext(question, d, d.index);
  const live = await liveVerify(question, ctx, d).catch(() => "");
  if (live) ctx.text += `\n${live}`;
  const intelLine = await chatIntelLine(question, ctx).catch(() => "");
  if (intelLine) ctx.text += `\n${intelLine}`;
  const cards = cardsFor(question, d, d.index, ctx.entities);
  const ip = String(req.headers["x-forwarded-for"] || req.socket.remoteAddress || "").split(",")[0].trim();
  const now = Date.now(), hits = (aiHits.get(ip) || []).filter((t) => now - t < 3600e3);
  const local = localAnswer(question, d, d.index);
  const useAi = Boolean(process.env.GEMINI_API_KEY) && hits.length < AI_PER_HOUR;
  if (useAi) { hits.push(now); aiHits.set(ip, hits); if (aiHits.size > 5000) aiHits.delete(aiHits.keys().next().value); }
  const limitNote = !process.env.GEMINI_API_KEY ? "" : !useAi ? "AI limit reached for this hour; answered from live Hooptrax data." : "";

  if (body?.stream) {
    // NDJSON stream: {t:"meta"} → {t:"delta"}* → {t:"done"}
    res.writeHead(200, { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store", "x-accel-buffering": "no" });
    const send = (o) => res.write(JSON.stringify(o) + "\n");
    send({ t: "meta", cards });
    let answer, source = "local", note = limitNote;
    if (useAi) {
      const g = await askGemini(question, history, ctx.text, (piece) => send({ t: "delta", text: piece }), t0);
      if (g.text) { answer = g.text; source = `gemini:${g.model}`; }
    }
    if (!answer) { answer = local.text; send({ t: "delta", text: answer, replace: true }); }
    send({ t: "done", answer, source, note, chips: chipsFor(answer, d.index, ctx.entities), ms: Date.now() - t0, aiRemaining: Math.max(0, AI_PER_HOUR - hits.length) });
    return res.end();
  }
  let answer = null, source = "local";
  if (useAi) { const g = await askGemini(question, history, ctx.text, undefined, t0); if (g.text) { answer = g.text; source = `gemini:${g.model}`; } }
  if (!answer) answer = local.text;
  json(res, 200, { data: { answer, source, note: limitNote, cards, chips: chipsFor(answer, d.index, ctx.entities), aiRemaining: Math.max(0, AI_PER_HOUR - hits.length) } });
}


/* Most Traded & Rumored: HoopsHype + ESPN news trade mentions (refreshed every 30 min), blended with what
   Hooptrax users put into mock trades (rolling 7 days, flushed to data/trade-adds.json). */
import { parseFeed, parseEspnNews, playerMatcher, countMentions, rankRumors, createTradeCounter, TRADE_WORDS, RUMOR_WINDOW_MS } from "./service/trending.js";
const HOOPSHYPE_FEEDS = (process.env.HOOPSHYPE_FEEDS || "https://hoopshype.com/rumors/feed/,https://hoopshype.com/feed/").split(",").map((x) => x.trim()).filter(Boolean);
const ESPN_NEWS = "https://site.api.espn.com/apis/site/v2/sports/basketball/nba/news?limit=100";
const FEED_UA = "Hooptrax/1.0 (+https://nba-mock-trade.onrender.com)";
const ADDS_FILE = join(ROOT, "data", "trade-adds.json");
const tradeAdds = createTradeCounter();
try { tradeAdds.load(JSON.parse(await readFile(ADDS_FILE, "utf8"))); } catch {}
let addsFlush = null;
const flushAdds = () => {
  if (addsFlush) return;
  addsFlush = setTimeout(async () => { addsFlush = null; try { await mkdir(join(ROOT, "data"), { recursive: true }); await writeFile(ADDS_FILE, JSON.stringify(tradeAdds)); } catch {} }, 5000);
  addsFlush.unref?.();
};
let rumorCache = { at: 0, rumor: new Map(), news: new Map(), buzz: new Map(), sources: {} }, rumorLoading = null;
async function fetchText(url, { ua = true, ms = UPSTREAM_TIMEOUT_MS } = {}) {
  const r = await fetch(url, { headers: ua ? { "user-agent": FEED_UA, accept: "application/rss+xml, application/xml;q=0.9, */*;q=0.5" } : {}, signal: AbortSignal.timeout(ms) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.text();
}
export async function refreshRumors() {
  if (rumorLoading) return rumorLoading;
  rumorLoading = (async () => {
    const league = (await store.get("league").catch(() => null))?.data;
    if (!league?.players?.length) return rumorCache;
    const match = playerMatcher(league.players);
    const sources = {};
    let hh = [];
    for (const url of HOOPSHYPE_FEEDS) {
      try { const items = parseFeed(await fetchText(url)); sources.hoopshype = { ok: true, url, items: items.length }; if (items.length) { hh = items; break; } }
      catch (e) { sources.hoopshype = { ok: false, url, error: String(e.message || e).slice(0, 80) }; }
    }
    let espn = [];
    try { espn = parseEspnNews(JSON.parse(await fetchText(ESPN_NEWS, { ua: false }))); /* ESPN 403s custom user agents; same default client as the other ESPN feeds */ sources.espn = { ok: true, items: espn.length }; }
    catch (e) { sources.espn = { ok: false, error: String(e.message || e).slice(0, 80) }; }
    rumorCache = { at: Date.now(), rumor: countMentions(hh, match), news: countMentions(espn, match), buzz: countMentions(espn, match, { tradeOnly: false }), espnItems: espn, hhItems: hh, sources };
    return rumorCache;
  })().finally(() => { rumorLoading = null; });
  return rumorLoading;
}
/* Trending Trade Block: players ranked by trade-rumor mentions in the last 48 hours (recency-weighted), from the
   trade_rumors table (every feed, saved every 2 hours) plus the latest ESPN / HoopsHype items fetched since. Players
   who have really been traded since the rumor are dropped, and their stale rows are deleted. */
let trendMemo = { at: 0, body: null }, lastRumorSync = null;
async function trendingBlock() {
  if (!rumorCache.at) await refreshRumors().catch(() => {});
  if (trendMemo.body && Date.now() - trendMemo.at < 60e3 && trendMemo.rumorAt === rumorCache.at && trendMemo.syncAt === lastRumorSync) return trendMemo.body;
  const [league, stats, moves, book, dbRows] = await Promise.all([store.get("league").then((r) => r.data).catch(() => null), store.get("players").then((r) => r.data).catch(() => null),
    store.get("transactions").then((r) => r.data).catch(() => []), chatData().then((d) => d.book).catch(() => null), acct().then((a) => a.listRumors({ days: 2, limit: 1000 })).catch(() => [])]);
  const live = league ? rumorRows([...(rumorCache.espnItems || []).map((it) => ({ ...it, source: "ESPN" })), ...(rumorCache.hhItems || []).map((it) => ({ ...it, source: "hoopshype.com" }))], league) : [];
  const rows = [...new Map([...dbRows, ...live].map((r) => [r.id, r])).values()];
  const { players, moved } = rankRumors({ rows, league, book, stats, locks: tradeLocks(moves) });
  if (moved.length) {
    const pairs = moved.flatMap((m) => m.from.map((team) => ({ playerId: m.id, team })));
    acct().then((a) => a.deleteRumors(pairs)).then((n) => n && log(`[rumors] removed ${n} stale row(s): ${moved.map((m) => `${m.name} → ${m.to}`).join(", ")}`)).catch(() => {});
  }
  const updated = [lastRumorSync, rumorCache.at ? new Date(rumorCache.at).toISOString() : null].filter(Boolean).sort().pop() || null;
  trendMemo = { at: Date.now(), rumorAt: rumorCache.at, syncAt: lastRumorSync, body: { asOf: updated, windowHours: RUMOR_WINDOW_MS / 3600e3, sources: rumorCache.sources, players,
    removed: moved.map((m) => ({ id: m.id, name: m.name, to: m.to, lock: m.lock })) } };
  return trendMemo.body;
}
async function trendingRoute(req, res) {
  const body = await trendingBlock();
  res.setHeader("cache-control", "public, max-age=60");
  return json(res, 200, { data: body });
}
/* ---------------- Live trade rumors → Postgres trade_rumors (every 2 hours) ---------------- */
const RUMOR_FEEDS = (process.env.RUMOR_FEEDS || "https://www.hoopsrumors.com/feed,https://www.cbssports.com/rss/headlines/nba/,https://sports.yahoo.com/nba/rss/").split(",").map((x) => x.trim()).filter(Boolean);
const NICKS = { Hawks: "ATL", Celtics: "BOS", Nets: "BKN", Hornets: "CHA", Bulls: "CHI", Cavaliers: "CLE", Cavs: "CLE", Mavericks: "DAL", Mavs: "DAL", Nuggets: "DEN", Pistons: "DET", Warriors: "GSW",
  Rockets: "HOU", Pacers: "IND", Clippers: "LAC", Lakers: "LAL", Grizzlies: "MEM", Heat: "MIA", Bucks: "MIL", Timberwolves: "MIN", Wolves: "MIN", Pelicans: "NOP", Knicks: "NYK", Thunder: "OKC",
  Magic: "ORL", "76ers": "PHI", Sixers: "PHI", Suns: "PHX", "Trail Blazers": "POR", Blazers: "POR", Kings: "SAC", Spurs: "SAS", Raptors: "TOR", Jazz: "UTA", Wizards: "WAS" };
const ESPN_TO_CODE = { GS: "GSW", NO: "NOP", NY: "NYK", SA: "SAS", UTAH: "UTA", WSH: "WAS" };
function rumorRows(items, league) {
  const match = playerMatcher(league.players), byId = new Map(league.players.map((p) => [String(p.id), p]));
  const rows = [];
  for (const it of items) {
    const text = `${it.title} ${it.text || ""}`;
    if (!TRADE_WORDS.test(text) || !it.date || Date.now() - it.date > 21 * 864e5) continue;
    for (const pid of (it.athleteIds?.length ? it.athleteIds : match(text)).slice(0, 4)) {
      const p = byId.get(String(pid)); if (!p) continue;
      const team = ESPN_TO_CODE[p.teamAbbr] || p.teamAbbr;
      const interested = [...new Set(Object.entries(NICKS).filter(([n]) => new RegExp(`\\b${n}\\b`).test(it.title)).map(([, c]) => c))].filter((c) => c !== team);
      rows.push({ id: createHash("sha1").update(`${it.title}|${p.id}`).digest("hex").slice(0, 20), playerId: String(p.id), playerName: p.name, team, interested,
        headline: String(it.title).slice(0, 300), source: String(it.source || "").slice(0, 60), url: it.link || null, publishedAt: new Date(it.date).toISOString() });
    }
  }
  return rows;
}
export async function syncRumors() {
  await refreshRumors().catch(() => {});                 // fresh ESPN + HoopsHype items for this pass
  const league = (await store.get("league").catch(() => null))?.data; if (!league?.players?.length) return 0;
  const items = [];
  const feeds = [...RUMOR_FEEDS, ...HOOPSHYPE_FEEDS];
  await Promise.all(feeds.map(async (url) => { try { for (const it of parseFeed(await fetchText(url))) items.push({ ...it, source: new URL(url).hostname.replace(/^www\./, "") }); } catch {} }));
  for (const it of rumorCache.espnItems || []) items.push({ ...it, source: "ESPN" });
  for (const m of (await store.get("transactions").then((r) => r.data).catch(() => [])) || []) if (m.category === "rumor") items.push({ title: m.description, text: m.detail || "", date: Date.parse(m.date), link: m.url, source: m.sourceAttribution || m.source });
  const rows = rumorRows(items, league);
  const n = await (await acct()).saveRumors(rows);
  lastRumorSync = new Date().toISOString(); trendMemo.at = 0;
  log(`[rumors] ${n} trade-rumor rows saved from ${items.length} items`);
  trendingBlock().catch(() => {});                      // re-rank now: drops anyone traded since the last pass
  return n;
}
/* ---------------- Live intelligence engine (service/intel.js): feeds → news_intel → Gemini extraction → draft_prospects ---------------- */
import { defaultSources, parseEspnArticles, parseRssArticles, classify, storyText, extractionPrompt, parseExtraction, draftConsensus, narrative, playerTags, drawerRow, fold as intelFold } from "./service/intel.js";
const INTEL_PER_CYCLE = Math.max(1, +process.env.INTEL_PER_CYCLE || 8);
let intelStatus = { at: null, sources: {}, saved: 0, processed: 0 }, intelRunning = null;
async function prospects2027() { return ((await chatData()).prospects?.["2027"]) || []; }
export async function syncIntel() {
  if (intelRunning) return intelRunning;
  intelRunning = (async () => {
    const s = await acct(), sources = {}, rows = [];
    await Promise.all(defaultSources().map(async (src) => {
      try {
        const items = src.type === "espn" ? parseEspnArticles(JSON.parse(await fetchText(src.url, { ua: false })), src) : parseRssArticles(await fetchText(src.url), src);
        const kept = items.map((a) => ({ ...a, kind: classify(a) })).filter((a) => a.kind && Date.now() - Date.parse(a.publishedAt) < 30 * 864e5);
        rows.push(...kept); sources[src.key] = { label: src.label, ok: true, items: items.length, relevant: kept.length };
      } catch (e) { sources[src.key] = { label: src.label, ok: false, error: String(e.message || e).slice(0, 80) }; }
    }));
    const seen = new Set(), uniq = rows.filter((r) => !seen.has(r.id) && seen.add(r.id));
    const meta = new Map(uniq.map((r) => [r.id, r]));
    const fresh = await s.saveIntel(uniq);
    let processed = 0;
    if (process.env.GEMINI_API_KEY) {
      const known = await prospects2027();
      for (const a of await s.unprocessedIntel(INTEL_PER_CYCLE)) {
        let body = "";
        const api = meta.get(a.id)?.storyApi;
        if (api) body = await fetchText(api, { ua: false }).then((t) => storyText(JSON.parse(t))).catch(() => "");
        const text = `${a.title}. ${a.summary} ${body}`;
        try {
          const raw = await geminiJson(extractionPrompt(a, a.kind, { known: known.map((p) => p.name), body: text }));
          await s.setIntelExtraction(a.id, parseExtraction(raw, a.kind, { text, known }) || { empty: true, fullText: !!body });
          processed++;
        } catch (e) { if (e.message === "model-unavailable") break; }
      }
    }
    await rebuildDraftBoard().catch((e) => log(`[intel] draft board rebuild failed (${e.message})`));
    intelStatus = { at: new Date().toISOString(), sources, saved: fresh.length, processed };
    intelMemo.clear();
    log(`[intel] ${fresh.length} new articles, ${processed} extracted; sources ${Object.entries(sources).map(([k, v]) => `${k}:${v.ok ? v.relevant : "x"}`).join(" ")}`);
    return intelStatus;
  })().finally(() => { intelRunning = null; });
  return intelRunning;
}
async function rebuildDraftBoard() {
  const s = await acct(), base = await prospects2027();
  const board = draftConsensus(base, await s.listIntel({ kind: "draft", days: 45, limit: 200 }));
  await s.upsertProspects(2027, board.map((p) => ({ id: p.id, name: p.name, baseRank: p.baseRank, consensusRank: p.consensusRank, pickRange: p.pickRange, blurb: p.blurb,
    ranks: p.ranks, sources: p.blurbSource ? [p.blurbSource, ...p.sources.filter((x) => x.url !== p.blurbSource.url)].slice(0, 5) : p.sources })));
  return board.length;
}
const intelMemo = new Map();
async function intelCached(key, fn) {
  const hit = intelMemo.get(key); if (hit && Date.now() - hit.at < 120e3) return hit.v;
  const v = await fn(); intelMemo.set(key, { at: Date.now(), v }); return v;
}
let lastSyncedDb = null;   // after a restart: newest stored fetch time, until the next sync pass
const lastSynced = () => intelStatus.at || lastSyncedDb;
async function primeLastSynced() { try { const rows = await (await acct()).listIntel({ days: 30, limit: 300 }); lastSyncedDb = rows.map((r) => r.processedAt || r.fetchedAt).filter(Boolean).sort().pop() || null; } catch {} }
/** GET /api/intel/recent?kind=draft,mvp&limit=20 → headlines behind recent changes (the "Recent Intel" drawer). */
async function intelRecentRoute(req, res) {
  const q = new URL(req.url, "http://x").searchParams;
  const kinds = String(q.get("kind") || "").split(",").filter(Boolean), limit = Math.min(50, +q.get("limit") || 20);
  const items = await intelCached(`recent:${kinds}:${limit}`, async () => {
    const rows = await (await acct()).listIntel({ days: 30, limit: 300 });
    return rows.filter((r) => !kinds.length || kinds.includes(r.kind)).slice(0, limit).map(drawerRow);
  });
  res.setHeader("cache-control", "public, max-age=60");
  return json(res, 200, { data: { lastSynced: lastSynced(), sources: intelStatus.sources, items } });
}
/** GET /api/draft-prospects?year=2027 → prospects.json rows (stats, bio kept) + consensus rank, pick range, latest sourced blurb. */
async function draftProspectsRoute(req, res) {
  const year = String(new URL(req.url, "http://x").searchParams.get("year") || "2027");
  const base = ((await chatData()).prospects?.[year]) || [];
  const live = year === "2027" ? await intelCached("prospects:2027", () => acct().then((s) => s.getProspects(2027))).catch(() => []) : [];
  const by = new Map(live.map((p) => [p.id, p]));
  const out = base.map((p) => { const l = by.get(p.id); return l ? { ...p, consensusRank: l.consensusRank, pickRange: l.pickRange, intelBlurb: l.blurb, ranks: l.ranks, intelSources: l.sources } : p; });
  if (live.length) out.sort((a, b) => (a.consensusRank ?? a.rank) - (b.consensusRank ?? b.rank) || a.rank - b.rank);
  const updatedAt = live.reduce((m, p) => (p.updatedAt > m ? p.updatedAt : m), "") || null;
  res.setHeader("cache-control", "public, max-age=120");
  return json(res, 200, { data: { year, lastSynced: lastSynced() || updatedAt, boardUpdatedAt: updatedAt, boards: [...new Set(live.flatMap((p) => Object.keys(p.ranks || {})))], prospects: out } });
}
/** GET /api/intel/narrative → MVP / Rookie / All-Star ladders + trade-block and injury tags (keys are folded names). */
async function intelNarrativeRoute(req, res) {
  const data = await intelCached("narrative", async () => {
    const rows = await (await acct()).listIntel({ days: 21, limit: 400 });
    return { ...narrative(rows), tags: playerTags(rows) };
  });
  res.setHeader("cache-control", "public, max-age=120");
  return json(res, 200, { data: { lastSynced: lastSynced(), ...data } });
}
async function intelTagsFor(names) {
  const n = await intelCached("narrative", async () => { const rows = await (await acct()).listIntel({ days: 21, limit: 400 }); return { ...narrative(rows), tags: playerTags(rows) }; }).catch(() => null);
  if (!n) return {};
  return Object.fromEntries(names.map((x) => [x, n.tags[intelFold(x)]]).filter(([, v]) => v?.length));
}
/** Chat DATA lines from news_intel: trade-block / injury tags for named players, latest MVP / Rookie ladder top 5, 2027 consensus top 5. */
async function chatIntelLine(question, ctx) {
  const n = await intelCached("narrative", async () => { const rows = await (await acct()).listIntel({ days: 21, limit: 400 }); return { ...narrative(rows), tags: playerTags(rows) }; });
  const out = [];
  for (const p of ctx.entities?.players || []) for (const t of n.tags[intelFold(p.name)] || []) out.push(`NEWS INTEL ${p.name}: ${t.tag.replace(/_/g, " ")}${t.detail ? ` — ${t.detail}` : ""}${t.suitors?.length ? ` (suitors: ${t.suitors.join(", ")})` : ""} [${t.source}, ${t.at.slice(0, 10)}]`);
  const title = (k) => k.replace(/\b\w/g, (c) => c.toUpperCase());
  const top = (k, label) => { const e = Object.entries(n[k] || {}).sort((a, b) => a[1].rank - b[1].rank).slice(0, 5); if (e.length) out.push(`${label} (${e[0][1].source}, ${e[0][1].at.slice(0, 10)}): ${e.map(([name, v]) => `#${v.rank} ${title(name)}`).join(", ")}`); };
  if (/\bmvp\b/i.test(question)) top("mvp", "LATEST MVP LADDER");
  if (/\b(rookie|roy)\b/i.test(question)) top("rookie", "LATEST ROOKIE LADDER");
  if (/\b(all.?star)\b/i.test(question)) top("allstar", "ALL-STAR VOTING");
  if (/\b(draft|prospect|mock|big board|2027)\b/i.test(question)) {
    const b = (await (await acct()).getProspects(2027)).filter((p) => p.consensusRank != null).sort((a, c) => a.consensusRank - c.consensusRank).slice(0, 8);
    if (b.length) out.push(`2027 DRAFT CONSENSUS (Hooptrax board blended with ${[...new Set(b.flatMap((p) => Object.keys(p.ranks || {})))].join(", ")}): ${b.map((p, i) => `${i + 1}. ${p.name}`).join(", ")}`);
  }
  return out.slice(0, 12).join("\n");
}
async function tradeRumorsRoute(req, res) {
  const rows = await (await acct()).listRumors({ days: 14 });
  const by = new Map();
  for (const r of rows) { const e = by.get(r.playerId) || { playerId: r.playerId, name: r.playerName, team: r.team, mentions: 0, interested: new Set(), latest: r }; e.mentions++; r.interested.forEach((t) => e.interested.add(t)); by.set(r.playerId, e); }
  res.setHeader("cache-control", "public, max-age=120");
  return json(res, 200, { data: { players: [...by.values()].sort((a, b) => b.mentions - a.mentions).slice(0, 20).map((e) => ({ ...e, interested: [...e.interested], latest: { headline: e.latest.headline, source: e.latest.source, url: e.latest.url, publishedAt: e.latest.publishedAt } })) } });
}

/* ---------------- Gemini JSON helper (news intel extraction) ---------------- */
import { teamContext, tradeLocks, featuredTrade } from "./service/trade-context.js";
async function geminiJson(prompt) {
  const key = process.env.GEMINI_API_KEY; if (!key) throw new Error("no-key");
  for (const model of GEMINI_MODELS) {
    if (modelDownUntil.get(model) > Date.now()) continue;
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, { method: "POST", headers: { "content-type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: prompt }] }], generationConfig: { temperature: 0.4, responseMimeType: "application/json", maxOutputTokens: 1500 } }), signal: AbortSignal.timeout(15000) }).catch(() => null);
    if (!r?.ok) { if (r) modelDownUntil.set(model, Date.now() + (r.status === 404 ? 6 * 3600e3 : 60e3)); continue; }
    const j = await r.json(); const text = (j.candidates?.[0]?.content?.parts || []).map((p) => p.text || "").join("");
    if (text) return text;
  }
  throw new Error("model-unavailable");
}
/* ---------------- The Hooptrax Daily: one active edition, replaced in place ----------------
   The press checks every minute. Once every game of a slate (Eastern date) is final, it waits 5 minutes, then builds that
   night's edition from the whole news cycle since the last one (service/daily-edition.js) and publishes it into the single
   active slot (daily_editions keeps one row; the old edition is deleted in the same statement). A date with no games
   prints at 11:00 PM ET. A published_slates lock makes each slate print once. There is no archive.
   Without a database, the active edition lives in memory; after a restart the newest finished slate is rebuilt. */
import { buildEdition, pressTime, etDate, shiftDate, FIRST_EDITION, PRINT_DELAY_MS } from "./service/daily-edition.js";
let active = null;                                                    // the one live edition
const allFinalSeen = new Map(), pressing = new Map();
const editionStore = () => Promise.race([acct().catch(() => null), new Promise((r) => setTimeout(r, 1500, null))]);
const slateGames = (date) => store.get("scoreboard", { date: date.replace(/-/g, "") }).then((r) => r.data?.games || null).catch(() => null);
let activeLoaded = null;
/** The active edition (memory, else the database's single row). */
async function activeEdition() {
  if (active) return active;
  activeLoaded ||= (async () => { const db = await editionStore(); const ed = await db?.activeEdition?.().catch(() => null); if (ed && (!active || ed.date > active.date)) active = ed; })()
    .finally(() => { activeLoaded = null; });
  await activeLoaded;
  return active;
}
async function composeEdition(date, games, publishedAt) {
  const [articles, players, ratings] = await Promise.all([
    store.get("news", {}).then((r) => r.data || []).catch(() => []),
    store.get("players", {}).then((r) => r.data).catch(() => null),
    store.get("ratings", {}).then((r) => r.data?.players || []).catch(() => []),
    seedArchive(),
  ]);
  const faces = new Map((Array.isArray(players) ? players : players?.players || []).filter((p) => p?.name && p.headshot).map((p) => [p.name.toLowerCase(), { src: p.headshot, name: p.name }]));
  const stars = ratings.filter((p) => p?.name && +p.ovr >= 80).map((p) => [p.name, +p.ovr]).sort((x, y) => y[1] - x[1]);
  const starIn = (text) => { const t = String(text || ""); for (const [n, o] of stars) if (t.includes(n)) return o; return 0; };
  // the news cycle: from the outgoing edition's press time (when it's the night before) to this one
  const prev = await activeEdition(), pa = prev && prev.date < date ? Date.parse(prev.publishedAt) : NaN;
  const start = pa > publishedAt - 36 * 3600e3 && pa < publishedAt - 6 * 3600e3 ? pa : publishedAt - 864e5;
  return buildEdition(date, { games, window: { start, end: publishedAt }, publishedAt, archive: [...newsArchive.items.values()], articles, starIn,
    ai: process.env.GEMINI_API_KEY ? geminiJson : null, faceFor });
  /** ESPN portrait for a player's name, or for the first player named in a headline. */
  function faceFor(text) {
    const t = String(text || "").toLowerCase();
    if (faces.has(t)) return faces.get(t);
    for (const [n, f] of faces) if (n.includes(" ") && t.includes(n)) return f;
    return null;
  }
}
const slateDone = (g) => g.status?.completed || /POSTPONED|CANCEL|SUSPEND|FORFEIT/i.test(g.status?.name || "");
/** Publish slate `date` into the active slot if it's time. Once per slate; never replaces a newer edition. */
function pressSlate(date, now = Date.now()) {
  if (pressing.has(date)) return pressing.get(date);
  const p = (async () => {
    const cur = await activeEdition();
    if (cur && cur.date >= date) return cur.date === date ? "published" : "superseded";
    const games = await slateGames(date); if (!games) return "no-data";
    if (games.length && games.every(slateDone)) { if (!allFinalSeen.has(date)) allFinalSeen.set(date, now); }
    else allFinalSeen.delete(date);
    const t = pressTime(date, games, { now, seenAt: allFinalSeen.get(date) ?? null });
    if (!t.ready) return t.offDay ? "off-day" : t.at ? "settling" : "in-progress";
    const ed = await composeEdition(date, games, t.at);
    if (!ed.lead && !ed.scores.length) return "empty";                // feeds unreachable: try again next tick
    const db = await editionStore();
    if (db?.claimSlate && !(await db.claimSlate(date).catch(() => true))) {   // another instance printed it: use theirs
      const theirs = await db.activeEdition?.().catch(() => null);
      active = theirs && theirs.date >= date ? theirs : ed; return "published";
    }
    active = ed;                                                      // swap: the old edition is gone the moment this lands
    await db?.putEdition?.(date, ed).catch((e) => log(`[daily] save ${date} failed (${e.message})`));
    log(`[daily] published ${date} No. ${ed.number} at ${ed.publishedAt}: lead "${ed.lead?.headline || "-"}" (${ed.lead?.kind || "-"}), ${ed.scores.length} finals, editor ${ed.editor}`);
    return "published";
  })().catch((e) => { log(`[daily] ${date} failed (${e.message})`); return "error"; }).finally(() => pressing.delete(date));
  pressing.set(date, p);
  return p;
}
/** Tonight's slate: yesterday's if it hasn't printed yet (late West Coast games), else today's. */
async function tonight() {
  const today = etDate(), y = shiftDate(today, -1), cur = await activeEdition();
  const date = cur && cur.date >= y ? today : y;
  const games = (await slateGames(date)) || [];
  const done = games.filter(slateDone).length, published = Boolean(cur && cur.date >= date);
  return { date, games: games.length, final: done, published, offDay: !games.length,
    state: published ? "published" : !games.length ? "off-day" : done < games.length ? (games.some((g) => g.status?.state === "in") ? "live" : "scheduled") : "settling",
    printsAt: !games.length || published ? null : allFinalSeen.has(date) ? new Date(allFinalSeen.get(date) + PRINT_DELAY_MS).toISOString() : null };
}
let started = null;
/** After a start with nothing on file: print the newest slate that's finished (today, else the nights before). */
function ensureActive() {
  return (started ||= (async () => {
    await seedArchive();
    if (await activeEdition()) return;
    const today = etDate();
    for (let i = 0; i <= 7; i++) { const d = shiftDate(today, -i); if (d < FIRST_EDITION) break; if ((await pressSlate(d)) === "published") break; }
  })());
}
async function runPress() { const today = etDate(); for (const d of [shiftDate(today, -1), today]) await pressSlate(d); }
async function dailyRoute(req, res) {
  if (!(await activeEdition())) await ensureActive();
  const [edition, now] = await Promise.all([activeEdition(), tonight().catch(() => null)]);
  return json(res, 200, { data: { edition, id: edition?.id || null, tonight: now } });
}
export const _daily = { composeEdition, pressSlate, get active() { return active; } };

/* ---------------- GM Lab card: live award-ladder leaders from the same model awards.html runs (5-min cache) ---------------- */
import { computeAwards } from "./service/awards.js";
let awardMemo = { at: 0, body: null };
async function awardLeadersRoute(req, res) {
  if (!awardMemo.body || Date.now() - awardMemo.at > 5 * 60e3) {
    const get = (n, p = {}) => store.get(n, p).then((r) => r.data).catch(() => null);
    // MVP/ROY need only stats + standings; starts (a crawl of every box score, for 6MOY/Clutch) and coaches get 1.5 s and
    // otherwise fill in on a later refresh (they keep loading in the background), so they never hold up the card.
    const soon = (p, ms = 1500) => Promise.race([p, new Promise((r) => setTimeout(() => r(null), ms))]);
    const [players, standings, prevPlayers, prevStandings, starts, coaches, injuries] = await Promise.all([get("players"), get("standings"), get("players", { season: 2026 }), get("standings", { season: 2026 }), soon(get("starts")), soon(get("coaches")), get("injuries")]);
    if (players && standings) {
      const m = computeAwards({ players, prevPlayers, standings, prevStandings, starts, coaches, injuries });
      const slim = (lad) => (lad?.leaders || []).slice(0, 5).map((e) => ({ id: e.player.id, name: e.player.name, teamAbbr: e.player.teamAbbr, pts: e.player.stats.pts, value: e.value }));
      // without starts the Clutch ladder is empty: recompute after 30 s instead of 5 min
      awardMemo = { at: Date.now() - (starts ? 0 : 4.5 * 60e3), body: { asOf: m.asOf, mvp: slim(m.awards.mvp), roy: slim(m.awards.roy), clutch: slim(m.awards.clutch) } };
    }
  }
  return json(res, 200, { data: awardMemo.body });
}
/* ---------------- GM Lab cover: ESPN's Anthony Davis mock trade, checked by the CBA engine (10-min cache) ---------------- */
let featuredMemo = { at: 0, body: null, p: null };
async function buildFeatured() {
  const [league, stats, moves, d] = await Promise.all([store.get("league").then((r) => r.data), store.get("players").then((r) => r.data).catch(() => null), store.get("transactions").then((r) => r.data).catch(() => []), chatData()]);
  const pickCfg = JSON.parse(await readFile(join(ROOT, "draft_picks_2027_2029.json"), "utf8"));
  const ctxArgs = { league, book: d.book, stats, pickCfg, locks: tradeLocks(moves) };
  const memo = new Map(), ctxOf = (c) => memo.get(c) || memo.set(c, teamContext(c, ctxArgs)).get(c);
  return featuredTrade(ctxOf, d.book.cba);
}
function kickFeatured() {
  if (featuredMemo.p || (featuredMemo.body && Date.now() - featuredMemo.at < 10 * 60e3)) return featuredMemo.p;
  return (featuredMemo.p = buildFeatured().then((body) => { featuredMemo = { at: Date.now(), body: body || featuredMemo.body, p: null }; })
    .catch((e) => { log("[featured-trade]", e.message); featuredMemo.p = null; }));
}
async function featuredTradeRoute(req, res) {
  const p = kickFeatured(); if (!featuredMemo.body) await p;
  return json(res, 200, { data: featuredMemo.body });
}
async function tradeAddsRoute(req, res) {
  if (req.method !== "POST") { res.writeHead(405); return res.end(); }
  let body; try { body = JSON.parse(await readBody(req, 4096)); } catch { return json(res, 400, { error: "Send JSON: { ids }" }); }
  const ids = Array.isArray(body?.ids) ? body.ids : [];
  const ip = String(req.headers["x-forwarded-for"] || req.socket.remoteAddress || "").split(",")[0].trim();
  const visitor = createHash("sha256").update(`${ip}|${String(body?.visitor || "").slice(0, 40)}`).digest("hex").slice(0, 16);
  const n = tradeAdds.add(visitor, ids);
  if (n) { flushAdds(); trendMemo.at = 0; }
  return json(res, 200, { data: { counted: n } });
}


/* =====================================================================
   Accounts, private saves and the community feed.
   Storage: PostgreSQL when DATABASE_URL is set, else data/hooptrax_users.json (see service/accounts-store.js).
   Sessions: HS256 JWT in an HTTP-only, SameSite=Lax cookie; JWT_SECRET env (falls back to data/.session-secret).
   ===================================================================== */
import { openStore, publicItem, publicUser, TakenError } from "./service/accounts-store.js";
import { COOKIE, hashPassword, checkPassword, burnPasswordCheck, signJwt, verifyJwt, readCookie, sessionCookie, sameOrigin, validateSignup, validateItem, createLimiter, cleanText, TEAM_CODES, USERNAME } from "./service/auth.js";
import { clean } from "./service/moderation.js";
const cleanModerated = (s, max) => { const r = clean(s, { max }); return r.ok ? { text: r.text } : { error: r.error }; };
import { randomBytes } from "node:crypto";
let accounts = null;
// If the database can't be reached, don't make every request wait out a fresh connection attempt:
// fail fast for 60 s after a failure, then try again (one attempt at a time).
let acctFailedAt = 0, acctFailure = null;
async function acct() {
  if (!accounts && acctFailure && Date.now() - acctFailedAt < 60000) throw acctFailure;
  return (accounts ||= openStore({ file: process.env.ACCOUNTS_FILE || join(ROOT, "data", "hooptrax_users.json") })
    .then((s) => { acctFailure = null; log(`[accounts] storage: ${s.kind}`); return s; })
    .catch((e) => {
      accounts = null; acctFailedAt = Date.now(); acctFailure = e;
      log(`[accounts] database unreachable (${e.code || ""} ${e.message || e}); failing fast for 60 s`.replace(/\s+/g, " "));
      throw e;
    }));
}
let jwtSecret = process.env.JWT_SECRET || null;
async function secret() {
  if (jwtSecret) return jwtSecret;
  const f = join(ROOT, "data", ".session-secret");
  try { jwtSecret = (await readFile(f, "utf8")).trim(); } catch {}
  if (!jwtSecret || jwtSecret.length < 32) {
    jwtSecret = randomBytes(32).toString("hex");
    try { await mkdir(join(ROOT, "data"), { recursive: true }); await writeFile(f, jwtSecret, { mode: 0o600 }); } catch {}
    log("[accounts] JWT_SECRET not set: generated one in data/.session-secret (sessions reset whenever that file is lost)");
  }
  return jwtSecret;
}
const authLimiter = createLimiter({ max: 12, windowMs: 10 * 60e3 });        // per IP: signup + login attempts
const failLimiter = createLimiter({ max: 8, windowMs: 15 * 60e3 });         // per account: failed passwords
const writeLimiter = createLimiter({ max: 60, windowMs: 10 * 60e3 });       // per user: saves, likes, edits
const threadLimiter = createLimiter({ max: 300, windowMs: 10 * 60e3 });     // per user: AI chat history writes
const clientIp = (req) => String(req.headers["x-forwarded-for"] || req.socket.remoteAddress || "").split(",")[0].trim();
async function currentUser(req) {
  const p = verifyJwt(readCookie(req, COOKIE), await secret());
  if (!p?.sub) return null;
  return (await acct()).getUser(p.sub);
}
async function startSession(req, res, user) {
  res.setHeader("set-cookie", sessionCookie(req, signJwt({ sub: user.id }, await secret())));
}
async function readJson(req, res, max = 64 * 1024) {
  if (!sameOrigin(req)) { json(res, 403, { error: "Cross-site request blocked" }); return null; }
  try { return JSON.parse(await readBody(req, max)); } catch { json(res, 400, { error: "Send JSON" }); return null; }
}
const noStore = (res) => res.setHeader("cache-control", "no-store");

const cleanEnv = (v) => String(v ?? "").trim().replace(/\/+$/, "");
async function authRoute(req, res, m) {
  noStore(res);
  const action = m[1];
  if (action === "providers") return json(res, 200, { data: { email: true } });
  if (action === "me") {
    const u = await currentUser(req).catch(() => null);
    return json(res, 200, { data: { user: publicUser(u), counts: u ? await (await acct()).counts(u.id) : null } });
  }
  if (req.method !== "POST") { res.writeHead(405); return res.end(); }
  if (action === "logout") { res.setHeader("set-cookie", sessionCookie(req, "", { clear: true })); return json(res, 200, { data: { ok: true } }); }
  const body = await readJson(req, res, 4096); if (!body) return;
  if (!authLimiter.hit(clientIp(req))) return json(res, 429, { error: "Too many attempts. Try again in a few minutes." });
  const store = await acct();
  if (action === "signup") {
    const v = validateSignup(body);
    if (!v.ok) return json(res, 400, { error: Object.values(v.errors)[0], fields: v.errors });
    try {
      const user = await store.createUser({ username: v.value.username, email: v.value.email, passwordHash: await hashPassword(v.value.password), favoriteTeam: v.value.favoriteTeam });
      await startSession(req, res, user);
      return json(res, 201, { data: { user: publicUser(user), counts: { public: 0, private: 0 } } });
    } catch (e) {
      if (e instanceof TakenError || e.code === "taken") return json(res, 409, { error: e.field === "email" ? "An account with that email already exists. Log in instead." : "That username is taken", fields: { [e.field]: "taken" } });
      throw e;
    }
  }
  if (action === "login") {
    const login = cleanText(body.login, 254), pw = String(body.password || "");
    if (!login || !pw) return json(res, 400, { error: "Enter your email or username and password" });
    const key = `acct:${login.toLowerCase()}`;
    if (failLimiter.count(key) >= 8) return json(res, 429, { error: "Too many failed attempts. Try again in 15 minutes." });
    const user = await store.findUserByLogin(login);
    const ok = user ? await checkPassword(pw, user.passwordHash) : (await burnPasswordCheck(pw), false);
    if (!ok) { failLimiter.hit(key); return json(res, 401, { error: "Wrong email/username or password" }); }
    failLimiter.reset(key);
    await startSession(req, res, user);
    return json(res, 200, { data: { user: publicUser(user), counts: await store.counts(user.id) } });
  }
  return json(res, 404, { error: "Unknown auth action" });
}

async function meRoute(req, res, m) {
  noStore(res);
  const user = await currentUser(req); if (!user) return json(res, 401, { error: "Log in first" });
  const store = await acct();
  if (m[1] === "items") {
    const vis = ["public", "private"].includes(m[2] || "") ? m[2] : null;
    const items = await store.listItems({ userId: user.id, visibility: vis });
    return json(res, 200, { data: { items: items.map((it) => publicItem(it, user.id)) } });
  }
  if (req.method !== "POST") return json(res, 200, { data: { user: publicUser(user), counts: await store.counts(user.id) } });
  const body = await readJson(req, res, 4096); if (!body) return;
  const patch = {};
  if ("favoriteTeam" in body) patch.favoriteTeam = TEAM_CODES.has(body.favoriteTeam) ? body.favoriteTeam : null;
  if ("bio" in body) patch.bio = cleanText(body.bio, 160);
  if ("displayName" in body) { const d = cleanModerated(body.displayName, 40); if (d.error) return json(res, 400, { error: d.error }); patch.displayName = d.text; }
  if ("username" in body) {
    const h = String(body.username || "").trim().replace(/^@/, "");
    if (!USERNAME.test(h)) return json(res, 400, { error: "Handles are 3–20 letters, numbers or _" });
    if (!clean(h).ok) return json(res, 400, { error: "Pick a different handle" });
    patch.username = h;
  }
  try { return json(res, 200, { data: { user: publicUser(await store.updateUser(user.id, patch)) } }); }
  catch (e) { if (e.code === "taken") return json(res, 409, { error: "That handle is taken" }); throw e; }
}

async function itemsRoute(req, res, m) {
  noStore(res);
  const store = await acct();
  const id = m[1], action = m[2];
  const user = await currentUser(req).catch(() => null);
  if (!id) {                                              // POST /api/items → save
    if (req.method !== "POST") { res.writeHead(405); return res.end(); }
    if (!user) return json(res, 401, { error: "Create a free Hooptrax account to save privately or post to the community" });
    const body = await readJson(req, res); if (!body) return;
    if (!writeLimiter.hit(user.id)) return json(res, 429, { error: "Slow down a little and try again" });
    const v = validateItem(body); if (v.error) return json(res, 400, { error: v.error });
    if (v.value.title && !clean(v.value.title, { max: 140 }).ok) return json(res, 400, { error: clean(v.value.title, { max: 140 }).error });
    const title = v.value.title ? clean(v.value.title, { max: 140 }).text : v.value.title;
    let parentId = null;                                  // Counter Trade / Remix Draft: link to the public post it answers
    if (body.parentId) { const p = await store.getItem(String(body.parentId)); if (p && p.visibility === "public" && p.type === v.value.type) parentId = p.id; }
    const it = await store.createItem({ userId: user.id, username: user.username, favoriteTeam: user.favoriteTeam || null, type: v.value.type, title, payloadJson: v.value.payload, visibility: v.value.visibility, parentId });
    return json(res, 201, { data: { item: publicItem(it, user.id) } });
  }
  const it = await store.getItem(id);
  const mine = it && user && it.userId === user.id;
  if (!it || (it.visibility !== "public" && !mine)) return json(res, 404, { error: "Not found" });
  if (req.method === "GET" && !action) {
    const parent = it.parentId ? await store.getItem(it.parentId) : null;
    return json(res, 200, { data: { item: { ...publicItem(it, user?.id), myVote: user ? await store.myVote(it.id, user.id) : 0, parent: parent && parent.visibility === "public" ? { id: parent.id, title: parent.title, username: parent.username, type: parent.type } : null } } });
  }
  if (req.method !== "POST") { res.writeHead(405); return res.end(); }
  if (!user) return json(res, 401, { error: "Create a free Hooptrax account to upvote posts" });
  const body = await readJson(req, res, 2048); if (!body) return;
  if (!writeLimiter.hit(user.id)) return json(res, 429, { error: "Slow down a little and try again" });
  if (action === "like") { const r = await store.toggleLike(id, user.id); return r ? json(res, 200, { data: r }) : json(res, 404, { error: "Not found" }); }
  if (action === "vote") { const v = [1, -1, 0].includes(+body.value) ? +body.value : 0; const r = await store.vote(id, user.id, v); return r ? json(res, 200, { data: r }) : json(res, 404, { error: "Not found" }); }
  if (!mine) return json(res, 403, { error: "Only the owner can change this" });
  if (action === "delete") { await store.deleteItem(id, user.id); return json(res, 200, { data: { ok: true } }); }
  const patch = {};
  if (body.visibility === "public" || body.visibility === "private") patch.visibility = body.visibility;
  if (typeof body.title === "string") patch.title = cleanText(body.title, 140);
  const up = await store.updateItem(id, user.id, patch);
  return json(res, 200, { data: { item: publicItem(up, user.id) } });
}

/* ---------- Comments: post threads ("item:<id>") and live game threads ("game:<espnEventId>") ---------- */
const commentLimiter = createLimiter({ max: 8, windowMs: 60e3 });            // per user: 8 comments a minute
const commentDayLimiter = createLimiter({ max: 300, windowMs: 24 * 3600e3 });
const TARGET = /^(item:[A-Za-z0-9_-]{6,24}|game:\d{6,12})$/;
async function commentsRoute(req, res, m, q) {
  noStore(res);
  const store = await acct();
  if (req.method === "GET") {
    const target = String(q.get("target") || "");
    if (!TARGET.test(target)) return json(res, 400, { error: "Unknown thread" });
    const since = /^\d{4}-\d\d-\d\dT/.test(q.get("since") || "") ? q.get("since") : null;
    return json(res, 200, { data: { target, comments: await store.listComments(target, { since }) } });
  }
  if (req.method !== "POST") { res.writeHead(405); return res.end(); }
  const user = await currentUser(req).catch(() => null);
  if (!user) return json(res, 401, { error: "Create a free Hooptrax account to join the conversation" });
  const body = await readJson(req, res, 4096); if (!body) return;
  if (m[2] === "delete") return json(res, 200, { data: { ok: await store.deleteComment(m[1], user.id) } });
  const target = String(body.target || "");
  if (!TARGET.test(target)) return json(res, 400, { error: "Unknown thread" });
  if (target.startsWith("item:")) { const it = await store.getItem(target.slice(5)); if (!it || it.visibility !== "public") return json(res, 404, { error: "Post not found" }); }
  if (!commentLimiter.hit(user.id) || !commentDayLimiter.hit(user.id)) return json(res, 429, { error: "You're commenting fast. Give it a minute." });
  const recent = (await store.recentCommentsBy(user.id, 10 * 60e3)).map((c) => c.body);
  const c = clean(body.body, { recent, max: 500 });
  if (!c.ok) return json(res, 400, { error: c.error });
  const parentId = body.parentId && /^[A-Za-z0-9_-]{6,24}$/.test(body.parentId) ? body.parentId : null;
  return json(res, 201, { data: { comment: await store.addComment({ target, parentId, userId: user.id, username: user.username, body: c.text }) } });
}
/** Public profile: handle, display name, favorite team, avatar and arcade badges (best HoopGrids, daily streak). */
async function userProfileRoute(req, res, m) {
  noStore(res);
  const store = await acct();
  const u = await store.findUserByName(m[1]); if (!u) return json(res, 404, { error: "No Hooptrax user with that handle" });
  const [grid, zoom, posts] = await Promise.all([store.arcadeFor(u.id, "grid"), store.arcadeFor(u.id, "zoom"), store.listItems({ userId: u.id, visibility: "public", limit: 30 })]);
  const days = new Set([...grid, ...zoom].filter((h) => /^daily:/.test(h.seed)).map((h) => h.seed.slice(6)));
  let streak = 0; for (let d = new Date(); days.has(d.toLocaleDateString("en-CA", { timeZone: "America/New_York" })); d.setDate(d.getDate() - 1)) streak++;
  const p = publicUser(u);
  return json(res, 200, { data: { user: { username: p.username, displayName: p.displayName, avatarUrl: p.avatarUrl, favoriteTeam: p.favoriteTeam, bio: p.bio, createdAt: p.createdAt },
    badges: { bestGrid: grid.length ? Math.min(...grid.map((h) => h.score)) : null, dailyStreak: streak },
    posts: posts.map((it) => publicItem(it)) } });
}
/** My Team strip: record/seed, next + last game, injuries, payroll and apron status. All from the warm caches. */
async function myTeamRoute(req, res, m, q) {
  const code = String(q.get("team") || "").toUpperCase();
  if (!TEAM_CODES.has(code)) return json(res, 400, { error: "team" });
  const espn = ({ GSW: "GS", NOP: "NO", NYK: "NY", SAS: "SA", UTA: "UTAH", WAS: "WSH" })[code] || code;
  const get = (r, p) => store.get(r, p || {}).then((x) => x.data).catch(() => null);
  const [league, standings, injuries, stats, d] = await Promise.all([get("league"), get("standings"), get("injuries"), get("players"), chatData().catch(() => ({}))]);
  const t = league?.teams?.[espn]; if (!t) return json(res, 503, { error: "Rosters are still loading" });
  const sched = await get("schedule", { team: t.id });
  const games = sched?.games || [];
  const conf = (standings?.conferences || []).find((c) => c.teams.some((x) => x.team.abbr === espn)), row = conf?.teams.find((x) => x.team.abbr === espn);
  const roster = (league.players || []).filter((p) => p.teamAbbr === espn);
  const st = new Map((stats?.players || []).map((p) => [String(p.id), p.stats]));
  const payroll = roster.reduce((s, p) => s + salaryOf(p, { book: d.book, stats: st.get(String(p.id)), cba: d.book?.cba }).salary, 0) + (d.book?.teams?.[espn]?.deadMoney || 0);
  const cba = d.book?.cba || {};
  const tier = payroll >= cba.secondApron ? "2nd Apron" : payroll >= cba.firstApron ? "1st Apron" : payroll >= cba.taxLine ? "Tax" : payroll > cba.salaryCap ? "Over Cap" : "Cap Space";
  // normalized schedule rows: { id, date, home (bool), opponent: { abbr }, state: pre|in|post, result, score }
  const g = (x) => x && { id: x.id, date: x.date, name: `${x.home ? "vs" : "@"} ${x.opponent?.abbr || ""}`.trim(), state: x.state, score: x.score ? `${x.result || ""} ${x.score}`.trim() : null };
  res.setHeader("cache-control", "public, max-age=60");
  return json(res, 200, { data: { code, name: t.displayName, logo: t.logo, color: t.color,
    record: row ? `${row.wins}-${row.losses}` : t.record, seed: row?.seed ?? null, conference: conf?.abbr || t.conference, streak: row?.streak || null, last10: row?.lastTen || null,
    next: g(games.filter((x) => x.state !== "post").sort((a, b) => Date.parse(a.date) - Date.parse(b.date))[0]), last: g(games.filter((x) => x.state === "post").sort((a, b) => Date.parse(b.date) - Date.parse(a.date))[0]),
    injuries: (injuries || []).filter((i) => roster.some((p) => String(p.id) === String(i.athlete?.id))).map((i) => ({ name: i.athlete?.name, status: i.status })),
    payroll: Math.round(payroll * 10) / 10, tier } });
}
/** Shareable post link with rich previews (iMessage / X / Discord read the OG tags, people get redirected to the post). */
async function sharePostRoute(req, res, m) {
  const store = await acct(), it = await store.getItem(m[1]);
  const ok = it && it.visibility === "public";
  const esc = (s) => String(s || "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const kind = { trade: "Trade", draft: "Mock Draft", tierlist: "Tier List", arcade: "Arcade" }[it?.type] || "Post";
  const title = ok ? `${it.title || `@${it.username}'s ${kind}`} · Hooptrax` : "Hooptrax";
  const p = it?.payloadJson || {};
  const desc = !ok ? "Live NBA scores, trade machine, mock drafts and arcade games." : it.type === "trade" ? `${(p.lines || []).map((l) => `${l.team} gets ${(l.gets || []).join(", ")}`).join(" · ")}`.slice(0, 200)
    : it.type === "draft" ? `${p.year} mock draft: ${(p.board || []).slice(0, 3).map((b) => `${b.pick}. ${b.name}`).join(", ")}` : it.type === "arcade" ? `${p.scoreText || p.score} · ${p.label || ""}` : `${p.category || ""} tier list by @${it.username}`;
  const dest = ok ? (it.type === "trade" ? `/index.html?trade=${encodeURIComponent(p.trade || "")}` : it.type === "draft" ? `/draft.html?item=${it.id}` : it.type === "tierlist" ? `/tierlist.html?item=${it.id}` : `/live.html#feed`) : "/live.html#feed";
  const base = cleanEnv(process.env.APP_URL) || "https://nba-mock-trade.onrender.com";
  res.writeHead(ok ? 200 : 404, { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=300" });
  return res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="description" content="${esc(desc)}"><meta property="og:site_name" content="Hooptrax"><meta property="og:type" content="article"><meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}"><meta property="og:url" content="${esc(`${base}/p/${m[1]}`)}"><meta property="og:image" content="${esc(`${base}/public/og-image.png`)}">
<meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="${esc(title)}"><meta name="twitter:description" content="${esc(desc)}"><meta name="twitter:image" content="${esc(`${base}/public/og-image.png`)}">
<meta http-equiv="refresh" content="0;url=${esc(dest)}"></head><body style="background:#0B0E14;color:#E8ECF3;font-family:-apple-system,system-ui,sans-serif;padding:2rem"><a href="${esc(dest)}" style="color:#F59E0B">Open on Hooptrax</a></body></html>`);
}
/** Full data backup (users without password hashes, posts, votes, comments, arcade history, rumors). ADMIN_SECRET only. */
async function adminExportRoute(req, res) {
  noStore(res);
  const secret = process.env.ADMIN_SECRET, given = String(req.headers["x-admin-secret"] || "");
  const { timingSafeEqual } = await import("node:crypto");
  const ok = secret && secret.length >= 16 && given.length === secret.length && timingSafeEqual(Buffer.from(given), Buffer.from(secret));
  if (!ok) return json(res, 401, { error: "Admin secret required (x-admin-secret header)" });
  const store = await acct();
  res.setHeader("content-disposition", `attachment; filename="hooptrax-export-${new Date().toISOString().slice(0, 10)}.json"`);
  return json(res, 200, { exportedAt: new Date().toISOString(), storage: store.kind, data: await store.exportAll() });
}

/** Auth middleware: resolves the session user or answers 401. Every per-user query below filters by user.id. */
const requireUser = (handler) => async (req, res, m, q) => {
  noStore(res);
  const user = await currentUser(req).catch(() => null);
  if (!user) return json(res, 401, { error: "Log in first" });
  return handler(req, res, m, q, user);
};

/* Ask Hooptrax history for signed-in users (guests keep chats in page memory only). */
const THREAD_ID = /^[A-Za-z0-9_-]{6,40}$/;
function cleanThread(t) {
  if (!t || !THREAD_ID.test(String(t.id || ""))) return null;
  const msgs = (Array.isArray(t.messages) ? t.messages : []).slice(-80).map((m) => ({
    role: m?.role === "assistant" ? "assistant" : "user",
    text: String(m?.text || "").slice(0, 8000),
    ...(m?.role === "assistant" ? { chips: Array.isArray(m.chips) ? m.chips.slice(0, 16) : [], cards: Array.isArray(m.cards) ? m.cards.slice(0, 8) : [], source: String(m.source || "").slice(0, 60), note: String(m.note || "").slice(0, 200) } : {}),
  })).filter((m) => m.text);
  if (!msgs.length) return null;
  const out = { id: t.id, title: cleanText(t.title, 80) || "New chat", messages: msgs, updatedAt: Math.min(Date.now(), Number(t.updatedAt) || Date.now()) };
  return JSON.stringify(out).length <= 256 * 1024 ? out : null;
}
const aiThreadsRoute = requireUser(async (req, res, m, q, user) => {
  const store = await acct();
  const [, id, action] = m;
  if (req.method === "GET" && !id) return json(res, 200, { data: { threads: await store.listThreads(user.id) } });
  if (req.method !== "POST") { res.writeHead(405); return res.end(); }
  const body = await readJson(req, res, 300 * 1024); if (body == null) return;
  if (!threadLimiter.hit(user.id)) return json(res, 429, { error: "Slow down a little and try again" });
  if (id === "clear") return json(res, 200, { data: { deleted: await store.clearThreads(user.id) } });
  if (id && action === "delete") return json(res, 200, { data: { ok: await store.deleteThread(id, user.id) } });
  if (id) return json(res, 404, { error: "Unknown action" });
  const t = cleanThread(body); if (!t) return json(res, 400, { error: "Invalid conversation" });
  const saved = await store.upsertThread(user.id, t);
  return saved ? json(res, 200, { data: { id: saved.id } }) : json(res, 409, { error: "Conversation id already in use" });
});

async function feedRoute(req, res, m, q) {
  noStore(res);
  const store = await acct();
  const type = ["trade", "draft", "tierlist", "arcade"].includes(q.get("type")) ? q.get("type") : null;
  const sort = q.get("sort") === "top" ? "top" : "new";
  const offset = Math.max(0, Math.min(5000, Number(q.get("offset")) || 0));
  const user = await currentUser(req).catch(() => null);
  const rows = await store.listFeed({ type, sort, limit: 25, offset });
  const ids = rows.map((r) => r.id);
  const [votes, counts] = await Promise.all([user ? store.myVotes(user.id, ids) : {}, store.commentCounts(ids.map((id) => `item:${id}`))]);
  return json(res, 200, { data: { items: rows.map((it) => ({ ...publicItem(it, user?.id), myVote: votes[it.id] || 0, comments: counts[`item:${it.id}`] || 0 })), next: rows.length === 25 ? offset + 25 : null, storage: store.kind } });
}


/* =====================================================================
   Player Encyclopedia: search (active rosters + all-time legends + ESPN) and the full profile.
   ===================================================================== */
import { searchLocal, mergeSearch, trophies, draftOf, norm } from "./service/player.js";
import { searchPeople, personProfile, frontOffices, byPlayerId, directory } from "./service/people.js";
import { wikiLookup } from "./service/wiki.js";
import { buildDirectory, filterDirectory } from "./service/directory.js";
import { liveCareerLeaders, withUnfoldedGames } from "./service/live-leaders.js";
let peopleData = null;
const loadPeople = () => (peopleData ||= readFile(join(ROOT, "nba_people.json"), "utf8").then(JSON.parse).catch(() => ({ teams: {}, people: [] })));
/** Editorial archive + a profile for every current coach (live ESPN), president/GM and owner. */
async function peopleDirectory() {
  const [pd, league] = await Promise.all([loadPeople(), store.get("league").then((r) => r.data).catch(() => null)]);
  return { pd, league, ...directory(pd, league) };
}
const WIKI_ON = process.env.HOOPTRAX_WIKI !== "0";
import { retiredBy } from "./service/chat.js";
import { resolveSalary as salaryOf } from "./service/trade.js";
const timeout = (p, ms, fallback) => Promise.race([p, new Promise((r) => setTimeout(() => r(fallback), ms))]);
async function playerSearchRoute(req, res, m, q) {
  const term = String(q.get("q") || "").trim();
  if (term.length < 2 || term.length > 40) return json(res, 400, { error: "Search needs 2–40 characters" });
  const role = ["player", "coach", "exec", "owner", "front"].includes(q.get("role")) ? q.get("role") : null;     // null = everyone; "front" = execs + owners
  const dir = await peopleDirectory();
  res.setHeader("cache-control", "public, max-age=300");
  const wiki = (r) => (WIKI_ON ? wikiLookup(term, { role: r }) : Promise.resolve([]));
  if (role && role !== "player") {                     // Coaches / Front Office (execs + owners): the directory, then Wikipedia
    const hits = searchPeople(term, dir.people, { role, limit: 20 }).map(({ score, ...p }) => p);
    const extra = hits.length ? [] : await timeout(wiki(role), 3000, []);
    return json(res, 200, { data: { players: [...hits, ...extra] } });
  }
  // ESPN's NBA athlete search (every player, 1946–today) always runs alongside our caches; never wait long for it
  const TIMED_OUT = Symbol("timeout");
  const espnP = store.get("search", { q: term.toLowerCase() }).then((r) => r.data).catch(() => []);
  const [league, d, stats] = await Promise.all([Promise.resolve(dir.league), chatData().catch(() => ({})), store.get("players").then((r) => r.data).catch(() => null)]);
  const ppg = new Map((stats?.players || []).map((p) => [String(p.id), p.stats?.pts || 0]));
  const active = (league?.players || []).map((p) => ({ ...p, ppg: ppg.get(String(p.id)) || 0 }));
  const roleOf = byPlayerId(dir.people);
  const tag = (p) => (roleOf.has(String(p.id)) ? { ...p, roles: roleOf.get(String(p.id)).roles, personId: roleOf.get(String(p.id)).id } : p);
  const local = searchLocal(term, { active, legends: d.history?.legends || [] }, 20);
  // with few local matches, give a cold ESPN lookup more time; never let a timed-out answer be cached
  let remote = await timeout(espnP, local.length >= 5 ? 1500 : 4500, TIMED_OUT);
  if (remote === TIMED_OUT) { remote = []; res.setHeader("cache-control", "no-store"); }
  const pplHits = role === "player" ? [] : searchPeople(term, dir.people, { limit: 12 });
  const pplNames = new Set(pplHits.map((p) => p.name.toLowerCase()));
  // ESPN results: keep exact or partial name matches, ranked below our own close matches
  const k = term.toLowerCase();
  const remoteScore = (name) => { const n = String(name).toLowerCase(); return n === k ? 90 : n.startsWith(k) ? 70 : n.split(" ").some((w) => w.startsWith(k)) ? 55 : 30; };
  // drop ESPN "athlete" duplicates of people we profile ourselves (e.g. Popovich), unless it's their real player id
  const players = mergeSearch(local, remote, 25).filter((p) => local.some((l) => l.id === p.id) || !pplNames.has(String(p.name).toLowerCase()) || roleOf.has(String(p.id)))
    .map((p) => ({ ...tag(p), score: local.find((l) => l.id === p.id)?.score ?? remoteScore(p.name) }));
  const shown = new Set(players.map((p) => String(p.id)));
  const people = pplHits.filter((p) => !p.playerId || !shown.has(String(p.playerId)));
  let out = [...players, ...people].sort((a, b) => b.score - a.score).slice(0, 20).map(({ score, ...p }) => p);
  if (!role && !people.length && out.length < 3 && !out.some((p) => String(p.name).toLowerCase() === k)) {      // nobody we know by that name: try Wikipedia for coaches/executives/owners
    const names = new Set(out.map((p) => p.name.toLowerCase()));
    out = [...out, ...(await timeout(wiki(null), 3000, [])).filter((c) => c.role !== "player" && !names.has(c.name.toLowerCase()))];
  }
  return json(res, 200, { data: { players: out } });
}
/** ESPN's displayDOB is day/month/year ("17/2/1963") → "Feb 17, 1963". */
const fmtDob = (d) => { const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(String(d || "")); return m ? new Date(Date.UTC(+m[3], +m[2] - 1, +m[1])).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }) : String(d || ""); };
/** Unified A–Z player directory: every NBA/ABA/BAA player (all_players.json) merged with live rosters, paged.
 *  ?filter=all|active|hof|top75|G|F|C&q=name&letter=K&offset=0&limit=25 */
let dirCache = { at: 0, list: null };
let allPlayers = null;
/** NBA.com id for an ESPN id (or a unique name) from all_players.json. */
async function nbaIdOf(espnId, name) {
  const all = await loadAllPlayers(); if (!all) return null;
  const f = all.fields, E = f.indexOf("espn"), N = f.indexOf("nba"), M = f.indexOf("name");
  const hit = all.players.find((r) => String(r[E]) === String(espnId) && r[N]) || null;
  if (hit) return hit[N];
  const same = all.players.filter((r) => r[M] === name && r[N]);
  return same.length === 1 ? same[0][N] : null;
}
const loadAllPlayers = () => (allPlayers ||= readFile(join(ROOT, "all_players.json"), "utf8").then(JSON.parse).catch(() => null));
/** Tier List Maker: all-time position pools resolved against the directory (ids + NBA.com headshots). */
async function allTimeRoute(req, res) {
  await ensureDirectory().catch(() => {});
  const { resolveAllTime } = await import("./service/alltime.js");
  const { matchKey } = await import("./service/directory.js");
  res.setHeader("cache-control", "public, max-age=600");
  return json(res, 200, { data: resolveAllTime(dirCache.list || [], matchKey) });
}
/** The A–Z directory (cached 10 minutes): every NBA/ABA/BAA player, live rosters and resolved positions merged in. */
async function ensureDirectory() {
  if (!dirCache.list || Date.now() - dirCache.at > 10 * 60e3) {
    const [league, d, all] = await Promise.all([store.get("league").then((r) => r.data).catch(() => null), chatData().catch(() => ({})), loadAllPlayers()]);
    const list = buildDirectory({ league, legends: d.history?.legends || [], all });
    // active players: the resolved five-slot position (service/lineups.js), so Archive filters match every other page
    const prim = (await timeout(store.get("lineups").then((r) => r.data).catch(() => null), 3000, null))?.primary || {};
    const G5 = { PG: "G", SG: "G", SF: "F", PF: "F", C: "C" };
    for (const p of list) if (p.active && prim[p.id]) { p.pos = prim[p.id].pos; p.g = [G5[p.pos]]; }
    if (list.length) dirCache = { at: league ? Date.now() : Date.now() - 9 * 60e3, list };   // retry soon if rosters weren't loaded yet
  }
  return dirCache.list || [];
}
async function playerDirectoryRoute(req, res, m, q) {
  await ensureDirectory();
  const filter = ["all", "active", "hof", "top75", "G", "F", "C"].includes(q.get("filter")) ? q.get("filter") : "all";
  const rows = filterDirectory(dirCache.list || [], filter, String(q.get("q") || "").slice(0, 40));
  const letters = {};
  rows.forEach((p, i) => { if (letters[p.letter] == null) letters[p.letter] = i; });
  const limit = Math.min(100, Math.max(1, +q.get("limit") || 25));
  const L = String(q.get("letter") || "").toUpperCase();
  let offset = Math.max(0, +q.get("offset") || 0);
  if (/^[A-Z]$/.test(L)) offset = letters[L] ?? Object.entries(letters).find(([k]) => k > L)?.[1] ?? rows.length;
  res.setHeader("cache-control", "public, max-age=120");
  return json(res, 200, { data: { filter, total: rows.length, offset, letters,
    players: rows.slice(offset, offset + limit).map(({ key, g, letter, ...p }) => p) } });
}
/** ESPN athlete id for a historical player the directory only knows by name (?name=&from=&to=). */
async function playerResolveRoute(req, res, m, q) {
  const name = String(q.get("name") || "").trim().slice(0, 60);
  if (name.length < 3) return json(res, 400, { error: "name required" });
  const hits = await timeout(store.get("search", { q: name.toLowerCase() }).then((r) => r.data).catch(() => []), 4500, []);
  const k = norm(name);
  const same = (hits || []).filter((h) => norm(h.name) === k);
  res.setHeader("cache-control", "public, max-age=3600");
  if (same.length === 1) return json(res, 200, { data: { id: String(same[0].id) } });
  return json(res, 404, { error: same.length ? "ambiguous" : "not found" });
}
async function personRoute(req, res, m) {
  const dir = await peopleDirectory();
  const p = dir.people.find((x) => x.id === m[1]);
  if (!p) return json(res, 404, { error: "No profile with that id" });
  const [standings, d] = await Promise.all([store.get("standings").then((r) => r.data).catch(() => null), chatData().catch(() => ({}))]);
  const league = dir.league;
  res.setHeader("cache-control", "no-cache");
  return json(res, 200, { data: personProfile(p, { standings, league, history: d.history }) });
}
async function frontOfficesRoute(req, res) {
  const [pd, league, standings] = await Promise.all([loadPeople(), store.get("league").then((r) => r.data).catch(() => null), store.get("standings").then((r) => r.data).catch(() => null)]);
  res.setHeader("cache-control", "public, max-age=300");
  return json(res, 200, { data: { asOf: pd.asOf, about: pd.about, teams: frontOffices(pd, league, standings) } });
}
async function playerFullRoute(req, res, m) {
  const id = m[1];
  const espnId = /^\d+$/.test(id);       // "x-…" ids are archive-only legends: no ESPN athlete record to ask for
  const get = (name, params) => (!espnId && params?.id ? Promise.resolve(null) : store.get(name, params).then((r) => r.data).catch(() => null));
  const [bio, career, honors, log, league, ratings, stats, d] = await Promise.all([
    get("bio", { id }), get("seasons", { id }), get("honors", { id }), timeout(get("gamelog", { id }), 4000, null),
    get("league"), get("ratings"), get("players"), chatData().catch(() => ({})),
  ]);
  const lp = league?.players?.find((p) => String(p.id) === id) || null;
  const leg = d.history?.legends?.find((l) => String(l.id) === id) || null;
  const name = bio?.name || lp?.name || leg?.name;
  if (!name) return json(res, 404, { error: "No NBA player with that id" });
  const active = !!lp || (bio?.active && !!bio?.team);
  const teamRow = lp ? league.teams?.[lp.teamAbbr] : null;
  const team = teamRow ? { abbr: teamRow.abbr, code: ({ GS: "GSW", NO: "NOP", NY: "NYK", SA: "SAS", UTAH: "UTA", WSH: "WAS" })[teamRow.abbr] || teamRow.abbr, name: teamRow.displayName, logo: teamRow.logo, color: teamRow.color } : null;
  const st = stats?.players?.find((p) => String(p.id) === id)?.stats;
  const sal = lp ? salaryOf(lp, { book: d.book, stats: st, cba: d.book?.cba }) : null;
  const rating = ratings?.players?.find((p) => String(p.id) === id) || null;
  const seasons = career?.seasons || [];
  const retired = retiredBy(d.history, name).filter((r) => r.code !== "NBA" || /russell/i.test(name));
  const years = [...new Set(seasons.map((s) => s.year).filter(Boolean))];
  const profile = {
    id, name, active,
    headshot: !active && (await nbaIdOf(id, name)) ? `https://cdn.nba.com/headshots/nba/latest/1040x760/${await nbaIdOf(id, name)}.png` : `https://a.espncdn.com/i/headshots/nba/players/full/${id}.png`,
    headshotAlt: `https://a.espncdn.com/i/headshots/nba/players/full/${id}.png`,
    jersey: lp?.jersey || bio?.jersey || "", position: lp?.position || bio?.position || leg?.position || "", positionName: bio?.positionName || "",
    height: bio?.height || lp?.height || leg?.height || "", weight: bio?.weight || lp?.weight || "",
    age: active ? bio?.age ?? lp?.age ?? null : null, dob: fmtDob(bio?.dob), birthPlace: bio?.birthPlace || leg?.birthPlace || "",
    college: bio?.college || "", country: bio?.country || "",
    draft: draftOf(bio, leg),
    yearsPro: years.length || null, span: years.length ? `${Math.min(...years) - 1}–${Math.max(...years)}` : leg?.from ? `${leg.from}–${leg.to}` : "",
    team, salary: sal ? { amount: sal.salary, estimate: sal.source === "estimate" } : null,
    ovr: rating ? { value: rating.ovr, official: !!rating.seeded, delta: rating.delta || 0, badges: rating.badges ?? null, tier: rating.tier,
      top: rating.attrs ? Object.entries(rating.attrs).filter(([, v]) => Number.isFinite(v)).sort((a, b) => b[1] - a[1]).slice(0, 3) : [],
      source: ratings?.source?.name || "", syncedAt: ratings?.syncedAt || null } : null,
    kicks: await store.get("sneakers").then((r) => { const k = kicksFor(r.data, name); return k ? { label: k.label, brand: k.brand, status: k.status, line: k.line, models: k.models, plus: k.plus, range: k.range,
      update: k.update ? { headline: k.update.headline, date: k.update.date, source: k.update.source } : null } : null; }).catch(() => null),
    hof: retired.some((r) => r.hof) || null,
    retired: retired.map((r) => ({ team: r.code, num: r.num, retiredOn: r.retiredOn || null, upcoming: !!r.upcoming, date: r.date || null })),
    trophies: trophies({ name, history: d.history, honors: honors || [], seasons }),
    seasons, career: career?.career || null,
    gameLog: active && log?.games?.length ? log : null,
    sources: { stats: career ? "ESPN" : null, awards: "nba_history.json + ESPN honors" },
    ...(await loadPeople().then((pd) => { const person = byPlayerId(pd.people).get(id); return person ? { roles: person.roles, personId: person.id } : {}; })),
    legendCareer: !seasons.length && leg ? { gp: leg.gp, pts: leg.pts, reb: leg.reb, ast: leg.ast, totals: leg.totals } : null,
  };
  res.setHeader("cache-control", "no-cache");
  return json(res, 200, { data: profile });
}



/* ---------------- Standings hub: Regular Season / NBA Cup / Playoffs (+ brackets) from ESPN scoreboard days ---------------- */
import { slimEvent, phaseFor, cupFromGames, postseasonFromGames, seedsFor, projectedBracket, CUP_GROUP_NAMES, cupGroupExtras, cupSeeds } from "./service/standings-hub.js";
const ESPN_SB = "https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard";
const sbDays = new Map();     // YYYYMMDD → { at, games, settled } (a day whose games are all final is never refetched)
const ymd = (d) => d.toISOString().slice(0, 10).replaceAll("-", "");
async function espnDay(day) {
  const c = sbDays.get(day);
  if (c && (c.settled || Date.now() - c.at < 60e3)) return c.games;
  try {
    const j = await fetch(`${ESPN_SB}?dates=${day}`, { signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS) }).then((r) => { if (!r.ok) throw new Error(`ESPN ${r.status}`); return r.json(); });
    const games = (j.events || []).map(slimEvent);
    const past = day < ymd(new Date(Date.now() - 864e5));
    sbDays.set(day, { at: Date.now(), games, settled: past && games.every((g) => g.state === "post") });
    if (sbDays.size > 800) sbDays.delete(sbDays.keys().next().value);
    return games;
  } catch (e) { if (c) return c.games; throw e; }
}
async function espnRange(from, to) {
  const days = []; for (let d = new Date(`${from.slice(0, 4)}-${from.slice(4, 6)}-${from.slice(6)}T12:00:00Z`); ymd(d) <= to; d = new Date(+d + 864e5)) days.push(ymd(d));
  const out = []; let i = 0;
  await Promise.all(Array.from({ length: 8 }, async () => { while (i < days.length) { const d = days[i++]; out.push(...(await espnDay(d).catch(() => []))); } }));
  return out;
}
let sbToday = { at: 0, j: null };
async function espnToday() {
  if (sbToday.j && Date.now() - sbToday.at < 60e3) return sbToday.j;
  const j = await fetch(ESPN_SB, { signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS) }).then((r) => { if (!r.ok) throw new Error(`ESPN ${r.status}`); return r.json(); });
  sbToday = { at: Date.now(), j }; return j;
}
/** GET /api/standings-hub[?season=last] → { phase, season, regular, cup, playoffs } */
async function standingsHubRoute(req, res, m, q) {
  const last = q.get("season") === "last";
  const today = await espnToday();
  const L = today.leagues?.[0] || {}, Y = Number(L.season?.year) || new Date().getFullYear() + 1;
  const cal = (L.calendar || []).map((d) => (typeof d === "string" ? d : d?.startDate)).filter(Boolean).sort();
  const lastRegular = cal.at(-1) || `${Y}-04-12T07:00Z`, seasonEnd = L.season?.endDate || `${Y}-06-26T06:59Z`;
  const now = new Date(), nowYmd = new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" }).replaceAll("-", "");
  const phase = phaseFor({ todayGames: (today.events || []).map(slimEvent), now, lastRegularDate: lastRegular, seasonEnd });
  const year = last ? Y - 1 : Y;
  const standings = (await store.get("standings", last ? { season: String(Y - 1) } : {}).catch(() => null))?.data || null;
  const confOf = new Map(); for (const c of standings?.conferences || []) for (const t of c.teams) confOf.set(t.team.abbr, /east/i.test(c.name) ? "East" : "West");
  // NBA Cup: group play through the championship lives between late October and mid-December of the season's first year
  const cupGames = await espnRange(`${year - 1}1024`, `${year - 1}1220`);
  const cup = cupFromGames(cupGames, (a) => confOf.get(a), CUP_GROUP_NAMES[year] || {});
  if (cup) { cupGroupExtras(cup.groups, cupGames); cup.seeds = cupSeeds(cup.groups); }
  // Playoffs: real games once the postseason has started (through a few days ahead for next-game times), else projected
  const psFrom = ymd(new Date(+new Date(lastRegular) + 864e5));
  const psStarted = last || nowYmd >= psFrom.replace(/^\d{4}/, String(year));
  const psTo = last ? `${year}0625` : ymd(new Date(Math.min(Date.now() + 4 * 864e5, +new Date(seasonEnd))));
  const ps = psStarted ? postseasonFromGames(await espnRange(last ? `${year}0410` : psFrom, psTo)) : { playIn: [], series: [], started: false };
  const playoffs = { real: ps.started, playIn: ps.playIn, series: ps.series, seeds: seedsFor(standings?.conferences, ps.playIn), projected: ps.started ? null : projectedBracket(standings?.conferences) };
  return json(res, 200, { data: { phase: last ? "playoffs" : phase, year, season: `${year - 1}–${String(year).slice(2)}`, last, regular: standings, cup, playoffs, asOf: new Date().toISOString() } });
}
/* ---------------- Arcade trivia: HoopGrids (player_facts.json, mirrored to Postgres) ---------------- */
import { enrich as diveEnrich, makeRound as diveRound, check as diveCheck, answers as diveAnswers, dailyKey as diveDaily, TIERS as DIVE_TIERS, ROUND as DIVE_ROUND, SECONDS as DIVE_SECONDS, METERS as DIVE_METERS, ZONES as DIVE_ZONES, RANKS as DIVE_RANKS } from "./service/dive-engine.js";
import { attachSeasons, cellProof, makeGrid, checkCell, makeReverse, checkReverse, answers as gridAnswers, CAT as GRID_CAT, dailySeed, rarityScore } from "./service/grid.js";
let factsP = null;
// HoopGrids checks team squares season by season, so the season table (niche_seasons.json) is joined in here.
const loadFacts = () => (factsP ||= Promise.all(["player_facts.json", "niche_seasons.json", "nba_history.json"].map((f) => readFile(join(ROOT, f), "utf8"))).then(([t, n, h]) => {
  const j = JSON.parse(t); try { attachSeasons(j.players, JSON.parse(n), JSON.parse(h)); } catch (e) { log(`[grid] season table unavailable (${e.message}); career-level checks only`); }
  const byId = new Map(j.players.map((p) => [p.id, p]));
  const fold = (s) => String(s).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9 ]+/g, "");
  return { ...j, byId, keyed: j.players.map((p) => ({ p, k: fold(p.n), last: fold(p.n).split(" ").pop() })), fold };
}));
const head = (p) => ({ nba: p.nba || null, espn: p.espn || null });
const card = (p) => ({ id: p.id, name: p.n, years: `${p.f}–${p.t}`, teams: Object.entries(p.tm || {}).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([t]) => t), ...head(p) });
/* ---------------- NBA Mount Rushmore: franchise rosters with team-only stats and accolades ---------------- */
import { franchiseRoster, historyIndex, positionRoster, POSITIONS as RUSH_POS, TEAMS as RUSH_TEAMS } from "./service/rushmore.js";
let rushBase = null;
const rushRosters = new Map();
async function rushmoreRoute(req, res, m) {
  const team = String(m[1] || "").toUpperCase();
  if (!RUSH_TEAMS[team]) return json(res, 404, { error: "Unknown team" });
  if (!rushRosters.has(team)) {
    rushBase ||= rushLoad();
    const { F, pos, hx } = await rushBase;
    rushRosters.set(team, franchiseRoster(F.players, pos, hx, team));
  }
  const [name, color, alt] = RUSH_TEAMS[team];
  res.writeHead(200, { "content-type": "application/json; charset=utf-8", "cache-control": "public, max-age=3600" });
  res.end(JSON.stringify({ data: { team, name, color, alt, players: rushRosters.get(team) } }));
}
/** By Position: the whole league's PGs / SGs / SFs / PFs / Cs, careers across every team. */
async function rushPosRoute(req, res, m) {
  const p = String(m[1] || "").toUpperCase();
  if (!RUSH_POS[p]) return json(res, 404, { error: "Unknown position" });
  const key = `pos:${p}`;
  if (!rushRosters.has(key)) {
    rushBase ||= rushLoad();
    const { F, pos, detail } = await rushBase;
    rushRosters.set(key, positionRoster(F.players, pos, detail, p));
  }
  res.writeHead(200, { "content-type": "application/json; charset=utf-8", "cache-control": "public, max-age=3600" });
  res.end(JSON.stringify({ data: { pos: p, name: RUSH_POS[p], players: rushRosters.get(key) } }));
}
function rushLoad() {
  return Promise.all([loadFacts(), loadAllPlayers(), readFile(join(ROOT, "nba_history.json"), "utf8").then(JSON.parse), readFile(join(ROOT, "positions.json"), "utf8").then(JSON.parse).catch(() => ({ pos: {} }))])
    .then(([F, A, H, D]) => ({ F, pos: new Map((A?.players || []).map((p) => [p[0], p[2]])), hx: historyIndex(H), detail: D.pos || {} }));
}
/* Player photo when ESPN / NBA.com have none: Wikipedia / Wikidata / other-language Wikipedias / Commons (service/photos.js).
   One lookup at a time, cached (hits for 30 days, misses for 30 min, also on disk), and a 90 s pause after a 429. */
const PHOTO_FILE = join(ROOT, "data", "rushmore-photos.json");
const rushPhotos = new Map();
try { for (const [k, v] of Object.entries(JSON.parse(await readFile(PHOTO_FILE, "utf8")))) rushPhotos.set(k, v); } catch {}
let photoChain = Promise.resolve(), photoPauseUntil = 0, photoSave = null;
const savePhotos = () => { clearTimeout(photoSave); photoSave = setTimeout(() => writeFile(PHOTO_FILE, JSON.stringify(Object.fromEntries(rushPhotos))).catch(() => {}), 2000); };
import { findPlayerPhoto } from "./service/photos.js";
// photos resolved ahead of time by scripts/build-rushmore-photos.mjs (GitHub Action), so most lookups never hit Wikimedia live
let bundledPhotos = {};
try { bundledPhotos = JSON.parse(await readFile(join(ROOT, "rushmore_photos.json"), "utf8")).photos || {}; } catch {}
async function rushPhotoRoute(req, res, m) {
  const id = m[1], now = Date.now();
  const send = (code, body) => { res.writeHead(code, { "content-type": "application/json; charset=utf-8", "cache-control": code === 200 ? "public, max-age=86400" : "no-store" }); res.end(JSON.stringify(body)); };
  if (bundledPhotos[id]?.src) return send(200, { data: bundledPhotos[id] });
  const c = rushPhotos.get(id);
  if (c && now - c.at < (c.src ? 30 * 86400e3 : 30 * 60e3)) return send(200, { data: c });
  const F = await loadFacts(); const p = F.byId.get(id);
  if (!p) return send(404, { error: "Unknown player" });
  if (now < photoPauseUntil) return send(503, { error: "busy", retryAfter: Math.ceil((photoPauseUntil - now) / 1000) });
  const job = photoChain.then(async () => {
    const hit = rushPhotos.get(id); if (hit && Date.now() - hit.at < 60e3) return hit;
    const v = { ...(await findPlayerPhoto(p.n)), at: Date.now() };
    rushPhotos.set(id, v); savePhotos(); return v;
  });
  photoChain = job.catch(() => {}).then(() => new Promise((ok) => setTimeout(ok, 300)));   // ≥ 300 ms between lookups
  try { send(200, { data: await job }); }
  catch (e) { if (e.rate) photoPauseUntil = Date.now() + 90e3; send(503, { error: e.rate ? "busy" : "lookup failed", retryAfter: e.rate ? 90 : 10 }); }
}
const easternToday = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });
const okDate = (d) => (/^\d{4}-\d{2}-\d{2}$/.test(String(d || "")) && d <= easternToday() && d >= "2026-12-01" ? d : easternToday());
const gridCache = new Map();
async function gridFor(seed) {
  if (gridCache.has(seed)) return gridCache.get(seed);
  const F = await loadFacts();
  let g = null;
  for (let k = 0; !g && k < 6; k++) { try { g = makeGrid(F.players, k ? `${seed}#${k}` : seed); } catch {} }   // every cell has ≥ MIN_ANSWERS valid players
  if (!g) throw new Error(`no valid grid for seed ${seed}`);
  g = { ...g, seed: String(seed) };
  gridCache.set(seed, g); if (gridCache.size > 300) gridCache.delete(gridCache.keys().next().value);
  return g;
}
/** Arcade card preview: yesterday's daily grid (no spoilers for today) with one real valid answer per cell.
 *  tag = that answer's real share of community picks; a cell nobody has picked shows "1/N" (one of N valid answers). */
let gridPreviewMemo = { at: 0, body: null, p: null };
async function buildGridPreview() {
  const F = await loadFacts(), accounts = await acctOrOffline();
  const date = new Date(Date.now() - 864e5).toLocaleDateString("en-CA", { timeZone: "America/New_York" }), seed = dailySeed(date);
  const g = await gridFor(seed), counts = await accounts.pickCounts(seed).catch(() => ({}));
  const pctTxt = (x) => `${x < 10 ? x.toFixed(1).replace(/\.0$/, "") : Math.round(x)}%`;
  const cells = g.rows.map((a, i) => g.cols.map((b, j) => {
    const ids = gridAnswers(F.players, GRID_CAT[a.id], GRID_CAT[b.id]), c = counts[`${i}${j}`] || {}, total = Object.values(c).reduce((x, y) => x + y, 0);
    const picked = ids.filter((id) => c[id]).map((id) => ({ id, pct: (c[id] / total) * 100 })).sort((x, y) => x.pct - y.pct);
    const famous = ids.map((id) => F.byId.get(id)).filter((p) => p?.nba).sort((x, y) => (y.aw?.as || 0) - (x.aw?.as || 0) || y.g - x.g);
    const pickP = picked.find((x) => F.byId.get(x.id)?.nba), p = pickP ? F.byId.get(pickP.id) : famous[0] || F.byId.get(ids[0]);
    return p ? { name: p.n, ...head(p), tag: pickP ? pctTxt(pickP.pct) : `1/${ids.length}` } : null;
  }));
  const hdr = (c) => ({ label: c.label, team: c.team || null });
  return { date, seed, rows: g.rows.map(hdr), cols: g.cols.map(hdr), cells };
}
function kickGridPreview() {
  if (gridPreviewMemo.p || (gridPreviewMemo.body && Date.now() - gridPreviewMemo.at < 30 * 60e3)) return gridPreviewMemo.p;
  return (gridPreviewMemo.p = buildGridPreview().then((body) => { gridPreviewMemo = { at: Date.now(), body, p: null }; }).catch((e) => { log("[grid-preview]", e.message); gridPreviewMemo.p = null; }));
}
const arcadeLimiter = createLimiter({ max: 400, windowMs: 10 * 60e3 });
const OFFLINE_ARCADE = Object.freeze({
  offline: true,
  pickCounts: async () => ({}), recordPick: async () => ({ count: 1, total: 1 }),
  arcadeFor: async () => [], addArcade: async () => {}, leaderboard: async () => [],
});
/** The accounts store if it answers within `ms`, else OFFLINE_ARCADE (a connection attempt in progress never blocks a game). */
const acctOrOffline = (ms = 400) => Promise.race([acct().catch(() => OFFLINE_ARCADE), new Promise((r) => setTimeout(r, ms, OFFLINE_ARCADE))]);
/** Hoop Dive: player facts joined with every season-by-team row (niche_seasons.json), champions/awards and 2K27 ratings, built once. */
// The season table is refreshed daily by a GitHub Action; the server pulls the repo copy every 6 hours so trades and
// signings count without a redeploy. Rounds are remembered per seed, so a data refresh never changes a dive in progress.
let diveP = null, diveSeasons = null;
const NICHE_URL = process.env.NICHE_SEASONS_URL ?? "https://raw.githubusercontent.com/Ngold711/nba-mock-trade/main/niche_seasons.json";
const diveFacts = (F) => (diveP ||= Promise.all([diveSeasons || readFile(join(ROOT, "niche_seasons.json"), "utf8").then(JSON.parse), ...["nba_history.json", "ratings_2k27.json"].map((f) => readFile(join(ROOT, f), "utf8").then(JSON.parse))])
  .then(([n, h, r]) => { diveSeasons = n; return diveEnrich([...F.players], n, h, r); }).catch((e) => { diveP = null; throw e; }));
async function pullDiveSeasons() {
  try {
    const r = await fetch(NICHE_URL, { signal: AbortSignal.timeout(15000) }); if (!r.ok) return;
    const n = await r.json();
    if (n?.seasons && n.builtAt && n.builtAt !== diveSeasons?.builtAt && Object.keys(n.seasons).length > 4000) { diveSeasons = n; diveP = null; log(`[dive] season table refreshed (${n.builtAt})`); }
  } catch (e) { log(`[dive] season table pull failed (${e.message})`); }
}
const diveRounds = new Map();
const diveRoundFor = (E, seed) => { if (!diveRounds.has(seed)) { diveRounds.set(seed, diveRound(E, seed)); if (diveRounds.size > 5000) diveRounds.delete(diveRounds.keys().next().value); } return diveRounds.get(seed); };
/** Levenshtein distance between a and b if it is at most max, otherwise max + 1 (cheap early exit). */
function editWithin(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i]; let lo = i;
    for (let j = 1; j <= b.length; j++) { cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); if (cur[j] < lo) lo = cur[j]; }
    if (lo > max) return max + 1; prev = cur;
  }
  return prev[b.length];
}
async function arcadeRoute(req, res, m, q) {
  noStore(res);
  // The games run on the bundled player_facts.json; the database only adds pick percentages, history and leaderboards.
  // If it can't be reached, play on without those instead of failing the whole game.
  const what = m[1], F = await loadFacts(), store = await acctOrOffline(), user = store === OFFLINE_ARCADE ? null : await currentUser(req).catch(() => null);
  const ip = String(req.headers["x-forwarded-for"] || req.socket.remoteAddress || "").split(",")[0].trim();
  if (req.method === "POST" && !arcadeLimiter.hit(user?.id || ip)) return json(res, 429, { error: "Slow down a little and try again" });
  const body = req.method === "POST" ? await readJson(req, res, 16 * 1024) : null; if (req.method === "POST" && !body) return;
  switch (what) {
    case "players": {                                        // predictive search over every NBA/BAA player
      const k = F.fold(q.get("q") || "").trim(); if (k.length < 2) return json(res, 200, { data: [] });
      let hits = F.keyed.filter((x) => x.k.includes(k)).map((x) => ({ x, r: x.k.startsWith(k) ? 0 : x.last.startsWith(k) ? 1 : x.k.split(" ").some((w) => w.startsWith(k)) ? 2 : 3 }));
      // Forgiving spelling: when few names contain the text, add names within a small edit distance ("Giannis Antetokounpo", "lebron jame").
      if (hits.length < 8 && k.replace(/ /g, "").length >= 4) {
        const have = new Set(hits.map((h) => h.x)), tol = k.length >= 9 ? 2 : 1;
        for (const x of F.keyed) {
          if (have.has(x)) continue;
          const d = Math.min(editWithin(k, x.k.slice(0, k.length + tol), tol), ...x.k.split(" ").map((w) => editWithin(k, w, tol)));
          if (d <= tol) hits.push({ x, r: 4 + d });
        }
      }
      hits = hits.sort((a, b) => a.r - b.r || (b.x.p.aw?.as || 0) - (a.x.p.aw?.as || 0) || b.x.p.g - a.x.p.g).slice(0, 8);
      return json(res, 200, { data: hits.map(({ x }) => card(x.p)) });
    }
    case "grid": {
      const mode = q.get("mode") === "random" ? "random" : "daily";
      const date = okDate(q.get("date"));
      const seed = mode === "daily" ? dailySeed(date) : `rand:${String(q.get("seed") || Math.random().toString(36).slice(2, 10)).slice(0, 24)}`;
      const g = await gridFor(seed);
      return json(res, 200, { data: { ...g, mode, date: mode === "daily" ? date : null, today: easternToday(), picks: await store.pickCounts(seed).then((c) => Object.fromEntries(Object.entries(c).map(([cell, v]) => [cell, Object.values(v).reduce((a, b) => a + b, 0)]))) } });
    }
    case "grid-guess": {
      const { seed, row, col, playerId } = body || {};
      if (!/^(daily|rand):/.test(String(seed))) return json(res, 400, { error: "Unknown grid" });
      const g = await gridFor(seed); const p = F.byId.get(String(playerId));
      if (!p) return json(res, 400, { error: "Pick a player from the list" });
      const ok = checkCell(F.players, g, +row, +col, p.id);
      if (!ok) return json(res, 200, { data: { ok: false, player: card(p) } });
      const r = await store.recordPick(seed, `${row}${col}`, p.id);
      return json(res, 200, { data: { ok: true, player: card(p), proof: cellProof(F.players, g, +row, +col, p.id), count: r.count, total: r.total, pct: Math.round((r.count / r.total) * 1000) / 10 } });
    }
    case "grid-preview": {
      const p = kickGridPreview(); if (!gridPreviewMemo.body) await p;
      return json(res, 200, { data: gridPreviewMemo.body });
    }
    case "grid-answers": {                                   // after the game: most-picked and rarest valid answers per cell
      const seed = String(q.get("seed") || ""); if (!/^(daily|rand):/.test(seed)) return json(res, 400, { error: "Unknown grid" });
      const g = await gridFor(seed), counts = await store.pickCounts(seed);
      const cells = g.rows.map((a, i) => g.cols.map((b, j) => {
        const ids = gridAnswers(F.players, GRID_CAT[a.id], GRID_CAT[b.id]), c = counts[`${i}${j}`] || {}, total = Object.values(c).reduce((x, y) => x + y, 0);
        const rows = ids.map((id) => ({ ...card(F.byId.get(id)), pct: total ? Math.round(((c[id] || 0) / total) * 1000) / 10 : 0 }));
        return { total: ids.length, popular: [...rows].sort((x, y) => y.pct - x.pct).slice(0, 3), rarest: rows.filter((r) => r.pct === 0).sort((x, y) => (F.byId.get(x.id).aw?.as || 0) - (F.byId.get(y.id).aw?.as || 0)).slice(0, 3) };
      }));
      return json(res, 200, { data: { seed, cells } });
    }
    case "grid-reverse": {
      const seed = `rev:${String(q.get("seed") || Math.random().toString(36).slice(2, 10)).slice(0, 24)}`;
      const { answer, ...puzzle } = makeReverse(F.players, seed);
      puzzle.board = puzzle.board.map((r) => r.map((c) => ({ ...c, ...card(F.byId.get(c.id)) })));
      return json(res, 200, { data: puzzle });
    }
    case "grid-reverse-check": {
      const { seed, rows, cols } = body || {};
      if (!/^rev:/.test(String(seed))) return json(res, 400, { error: "Unknown puzzle" });
      const pz = makeReverse(F.players, seed), r = checkReverse(F.players, pz, (rows || []).map(String), (cols || []).map(String));
      return json(res, 200, { data: { ...r, answer: r.ok ? pz.answer : undefined } });
    }
    case "dive": {                                           // Hoop Dive: 7 prompts, any player who fits, rarer = more points
      const mode = q.get("mode") === "endless" ? "endless" : "daily", date = okDate(q.get("date"));
      const seed = mode === "daily" ? diveDaily(date) : `rand:${String(q.get("seed") || Math.random().toString(36).slice(2, 10)).replace(/[^a-z0-9]/gi, "").slice(0, 24)}`;
      const rd = diveRoundFor(await diveFacts(F), seed);
      return json(res, 200, { data: { ...rd, mode, date: mode === "daily" ? date : null, today: easternToday(), seconds: DIVE_SECONDS, round: DIVE_ROUND, tiers: DIVE_TIERS, meters: DIVE_METERS, zones: DIVE_ZONES, ranks: DIVE_RANKS } });
    }
    case "dive-guess": {
      const { seed, idx, playerId } = body || {};
      if (!/^(daily:\d{4}-\d{2}-\d{2}|rand:[a-z0-9]{1,24})$/i.test(String(seed))) return json(res, 400, { error: "Unknown round" });
      const E = await diveFacts(F), pr = diveRoundFor(E, String(seed)).prompts[+idx], p = F.byId.get(String(playerId));
      if (!pr) return json(res, 400, { error: "Unknown prompt" });
      if (!p) return json(res, 400, { error: "Pick a player from the list" });
      const c = diveCheck(E, pr.key, p.id);
      if (!c.ok) return json(res, 200, { data: { ok: false, player: card(p) } });
      const r = await store.recordPick(`dive:${seed}`, String(+idx), p.id).catch(() => null);
      // Real "% who picked him" once 20+ people have answered this prompt; before that, a labelled fame-based estimate.
      return json(res, 200, { data: { ...c, player: card(p), pct: r?.total >= 20 ? Math.round((r.count / r.total) * 1000) / 10 : null, picks: r?.total || 0 } });
    }
    case "dive-reveal": {                                    // after a prompt: the least-famous answers and the most famous ones
      const seed = String(q.get("seed") || ""), idx = +q.get("idx");
      if (!/^(daily:\d{4}-\d{2}-\d{2}|rand:[a-z0-9]{1,24})$/i.test(seed)) return json(res, 400, { error: "Unknown round" });
      const E = await diveFacts(F), pr = diveRoundFor(E, seed).prompts[idx]; if (!pr) return json(res, 400, { error: "Unknown prompt" });
      const list = diveAnswers(E, pr.key), row = (x) => ({ ...card(x.p), tier: x.tier, label: x.label, pts: x.pts, proof: x.proof, rank: x.rank, est: x.est });
      return json(res, 200, { data: { n: list.length, rarest: list.slice(0, 3).map(row), famous: list.slice(-3).reverse().map(row) } });
    }
    case "finish": {                                         // save a finished game (signed-in) → leaderboard + history
      const { game, seed, score, result } = body || {};
      if (!["grid", "grid-reverse", "dive"].includes(game) || !seed || !Number.isFinite(+score)) return json(res, 400, { error: "game, seed and score required" });
      if (!user) return json(res, 200, { data: { saved: false } });
      const prior = (await store.arcadeFor(user.id, game)).filter((h) => h.seed === seed);
      await store.addArcade({ userId: user.id, game, seed: String(seed).slice(0, 60), score: Math.round(+score), result: { ...result, first: prior.length === 0 } });
      return json(res, 200, { data: { saved: true, first: prior.length === 0 } });
    }
    case "history": {
      const game = String(q.get("game") || "");
      if (!user) return json(res, 200, { data: { signedIn: false, items: [] } });
      const items = await store.arcadeFor(user.id, game);
      return json(res, 200, { data: { signedIn: true, items: items.map((h) => ({ seed: h.seed, score: h.score, createdAt: h.createdAt, keys: h.result?.keys || undefined })) } });
    }
    case "leaderboard": {
      const game = String(q.get("game") || ""), seed = String(q.get("seed") || "");
      return json(res, 200, { data: await store.leaderboard(game, seed, { order: game === "grid" ? "asc" : "desc" }) });
    }
  }
  return json(res, 404, { error: "Unknown arcade endpoint" });
}

const routes = [
  [/^\/api\/nba-chat$/, chatRoute],
  [/^\/api\/auth\/(signup|login|logout|me|providers)$/, authRoute],
  [/^\/api\/me(?:\/(items)(?:\/(public|private))?)?$/, meRoute],
  [/^\/api\/items(?:\/([A-Za-z0-9_-]{6,24})(?:\/(like|vote|delete|update))?)?$/, itemsRoute],
  [/^\/api\/comments(?:\/([A-Za-z0-9_-]{6,24})\/(delete))?$/, commentsRoute],
  [/^\/api\/users\/@?([A-Za-z0-9_]{3,20})$/, userProfileRoute],
  [/^\/api\/admin\/export$/, adminExportRoute],
  [/^\/api\/my-team$/, myTeamRoute],
  [/^\/p\/([A-Za-z0-9_-]{6,24})$/, sharePostRoute],
  [/^\/(rare|niche)\.html$/, (req, res) => { res.writeHead(301, { location: "/dive.html" }); res.end(); }],   // earlier names of Hoop Dive
  [/^\/zoom\.html$/, (req, res) => { res.writeHead(301, { location: "/arcade.html" }); res.end(); }],   // Zoom In was removed; old links land on the Arcade
  [/^\/api\/feed$/, feedRoute],
  [/^\/api\/players\/search$/, playerSearchRoute],
  [/^\/api\/players\/directory$/, playerDirectoryRoute],
  [/^\/api\/players\/resolve$/, playerResolveRoute],
  [/^\/api\/players\/(\d{1,12}|x-[a-z0-9-]{2,40})\/full$/, playerFullRoute],
  [/^\/api\/people\/([a-z0-9-]{3,40})$/, personRoute],
  [/^\/api\/front-offices$/, frontOfficesRoute],
  [/^\/api\/ai-threads(?:\/([A-Za-z0-9_-]{5,40})(?:\/(delete))?)?$/, aiThreadsRoute],
  // spec names: /api/saved-items (your own items; POST saves) and /api/profile (your profile). Both require a session.
  [/^\/api\/saved-items(?:\/(public|private))?$/, (req, res, m, q) => (req.method === "POST" ? itemsRoute(req, res, [m[0]]) : meRoute(req, res, [m[0], "items", m[1] || q.get("visibility") || undefined]))],
  [/^\/api\/profile$/, (req, res, m) => meRoute(req, res, [m[0]])],
  [/^\/api\/trending-trades$/, trendingRoute],
  [/^\/api\/trade-rumors$/, tradeRumorsRoute],
  [/^\/api\/featured-trade$/, featuredTradeRoute],
  [/^\/api\/award-leaders$/, awardLeadersRoute],
  [/^\/api\/intel\/recent$/, intelRecentRoute],
  [/^\/api\/intel\/narrative$/, intelNarrativeRoute],
  [/^\/api\/draft-prospects$/, draftProspectsRoute],
  [/^\/api\/trade-adds$/, tradeAddsRoute],
  [/^\/api\/polls$/, pollsRoute],
  [/^\/api\/proxy-image$/, proxyImage],
  [/^\/api\/rushmore\/pos\/([A-Za-z]{1,2})$/, rushPosRoute],
  [/^\/api\/rushmore\/([A-Za-z]{3})$/, rushmoreRoute],
  [/^\/api\/rushmore\/photo\/([a-z0-9.'-]{3,16})$/, rushPhotoRoute],
  [/^\/api\/health$/, async (req, res, m, q) => {
    // Default: zero-DB, zero-upstream liveness probe for uptime monitors (keeps the free instance awake) and the browser client.
    // ?full=1 adds the database ping and cache stats for debugging.
    if (q.get("full") !== "1") { res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" }); return res.end('{"ok":true}'); }
    const t0 = Date.now(); let db = "none";
    try { const a = await acct(); if (a.pool) { await a.pool.query("select 1"); db = "ok"; } else db = a.kind || "json"; } catch (e) { db = `error: ${e.message}`; }
    return json(res, 200, { ok: true, uptime: process.uptime(), db, dbMs: Date.now() - t0, responseCache: RCACHE.size, cache: store.status() });
  }],
  [/^\/api\/scoreboard$/, (req, res, m, q) => {
    const date = q.get("date");
    if (date && !/^\d{8}$/.test(date)) return json(res, 400, { error: "date must be YYYYMMDD" });
    return serve(res, "scoreboard", date ? { date } : {});
  }],
  [/^\/api\/games\/(\d{6,12})$/, (req, res, m) => serve(res, "summary", { id: m[1] })],
  [/^\/api\/teams$/, (req, res) => serve(res, "teams", {})],
  [/^\/api\/rosters\/([A-Za-z0-9]{1,5})$/, async (req, res, m) => {
    let id;
    try { id = await resolveTeam(m[1]); } catch (err) { return json(res, 502, { error: `Couldn't load teams: ${err.message}` }); }
    if (!id) return json(res, 404, { error: `Unknown team: ${m[1]}` });
    return serve(res, "roster", { team: id });
  }],
  [/^\/api\/injuries$/, async (req, res, m, q) => {
    const teamId = q.get("team");
    if (!teamId) return serve(res, "injuries", {});
    try {
      const out = await store.get("injuries");
      const id = await resolveTeam(teamId);
      json(res, 200, { ...out, data: out.data.filter((i) => i.team.id === id) });
    } catch (err) { json(res, 502, { error: `Couldn't reach ESPN: ${err.message}` }); }
  }],
  [/^\/api\/standings-hub$/, standingsHubRoute],
  [/^\/api\/standings$/, (req, res, m, q) => {
    const season = q.get("season");
    if (season && !/^\d{4}$/.test(season)) return json(res, 400, { error: "season must be a year like 2026" });
    return serve(res, "standings", season ? { season } : {});
  }],
  [/^\/api\/news$/, (req, res) => serve(res, "news", {})],
  [/^\/api\/players$/, (req, res, m, q) => {
    const season = q.get("season");
    if (season && !/^\d{4}$/.test(season)) return json(res, 400, { error: "season must be a year like 2026" });
    return serve(res, "players", season ? { season } : {});
  }],
  [/^\/api\/starts$/, (req, res) => serve(res, "starts", {})],
  [/^\/api\/coaches$/, (req, res) => serve(res, "coaches", {})],
  [/^\/api\/league$/, (req, res) => serve(res, "league", {})],
  [/^\/api\/2k-ratings$/, ratingsRoute],
  [/^\/api\/2k27-ratings$/, ratingsRoute],
  [/^\/api\/alltime-positions$/, allTimeRoute],
  [/^\/api\/arcade\/(players|grid|grid-guess|grid-answers|grid-preview|grid-reverse|grid-reverse-check|dive|dive-guess|dive-reveal|finish|history|leaderboard)$/, arcadeRoute],
  [/^\/api\/sneakers$/, (req, res) => serve(res, "sneakers", {})],
  [/^\/api\/positions$/, async (req, res) => { try { const l = await store.get("lineups"); res.setHeader("cache-control", "public, max-age=300");
    return json(res, 200, { data: { asOf: l.data.asOf, positions: Object.fromEntries(Object.entries(l.data.primary).map(([id, v]) => [id, v.pos])) } }); } catch (e) { return json(res, 502, { error: e.message }); } }],
  [/^\/api\/2k27-ratings\/refresh$/, ratingsRefreshRoute],
  [/^\/api\/2k27-ratings\/status$/, (req, res) => json(res, 200, { data: ratingsSyncStatus() })],
  [/^\/api\/starters$/, (req, res) => serve(res, "lineups", {})],
  [/^\/api\/lineups$/, (req, res) => serve(res, "lineups", {})],
  [/^\/api\/team-stats$/, (req, res) => serve(res, "teamstats", {})],
  [/^\/api\/sos$/, (req, res) => serve(res, "sos", {})],
  [/^\/api\/bio\/(\d{1,12})$/, (req, res, m) => serve(res, "bio", { id: m[1] })],
  [/^\/api\/career\/(\d{1,12})$/, (req, res, m) => serve(res, "career", { id: m[1] })],
  [/^\/api\/search$/, (req, res, m, q) => {
    const term = String(q.get("q") || "").trim().slice(0, 40);
    if (term.length < 2 || !/^[\p{L}\p{N} .'-]+$/u.test(term)) return json(res, 400, { error: "q must be 2–40 letters" });
    return serve(res, "search", { q: term.toLowerCase() });
  }],
  [/^\/api\/schedule\/([A-Za-z0-9]{1,5})$/, async (req, res, m) => {
    let id;
    try { id = await resolveTeam(m[1]); } catch (err) { return json(res, 502, { error: `Couldn't load teams: ${err.message}` }); }
    if (!id) return json(res, 404, { error: `Unknown team: ${m[1]}` });
    return serve(res, "schedule", { team: id });
  }],
  [/^\/api\/honors\/(\d{1,12})$/, (req, res, m) => serve(res, "honors", { id: m[1] })],
  [/^\/api\/college\/(\d{3,12})$/, (req, res, m, q) => {
    const team = q.get("team");
    if (team && !/^\d{1,6}$/.test(team)) return json(res, 400, { error: "team must be an ESPN college team id" });
    return serve(res, "college", team ? { id: m[1], team } : { id: m[1] });
  }],
  [/^\/api\/transactions$/, (req, res) => serve(res, "transactions", {})],
  [/^\/api\/news-feed$/, newsFeedRoute],
  [/^\/api\/daily$/, dailyRoute],
  [/^\/api\/transactions\/status$/, async (req, res) => { await Promise.race([store.get("transactions").catch(() => {}), new Promise((r) => setTimeout(r, 300))]); res.setHeader("cache-control", "no-store"); return json(res, 200, { data: transactionsStatus() }); }],
];

const DENY = new Set(["package.json", "package-lock.json", "server.js"]);
const STATIC = new Map();               // absolute path → { mtime, buf, gz, etag }
/** Inline first-paint data per hub page. Values come from memos that are warmed at startup and refreshed in the background. */
const BOOT_PAGES = {
  "arcade.html": () => { kickGridPreview(); return { gridPreview: gridPreviewMemo.body }; },
  "gmlab.html": () => { kickFeatured(); return { featuredTrade: featuredMemo.body }; },
};
/* nba_history.json with live career boards, built once per 10 minutes in the background and kept in RCACHE */
const HISTORY_KEY = "/nba_history.json";
let historyBuild = null;
function buildHistoryBody() {
  return (historyBuild ||= (async () => {
    const d = await chatData();
    if (!d?.history) return null;
    const buf = Buffer.from(JSON.stringify(withNbaIds(d.history, await loadAllPlayers()))), gz = gzipIfBig(buf);
    const e = { at: Date.now(), ttl: 10 * 60e3, body: buf, gz };
    RCACHE.set(HISTORY_KEY, e); RCACHE_DIRTY.add(HISTORY_KEY);
    return e;
  })().catch(() => null).finally(() => { historyBuild = null; }));
}
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon", ".bin": "application/octet-stream" };
async function serveStatic(req, res, pathname) {
  if (pathname === "/nba_history.json") {          // the browser gets the same live career boards as Ask Hooptrax
    // cached + snapshotted like an API route (stale-while-revalidate); cold, the live build gets 3.5 s, else the bundled file
    const hit = RCACHE.get(HISTORY_KEY);
    if (hit) {
      if (Date.now() - hit.at >= hit.ttl) buildHistoryBody();
      return sendBody(res, 200, "application/json", hit.body, hit.gz, { "cache-control": "public, max-age=300", "x-cache": Date.now() - hit.at < hit.ttl ? "HIT" : "STALE" });
    }
    const got = await Promise.race([buildHistoryBody(), new Promise((r) => setTimeout(() => r(null), UPSTREAM_TIMEOUT_MS))]);
    if (got) return sendBody(res, 200, "application/json", got.body, got.gz, { "cache-control": "public, max-age=300", "x-cache": "MISS" });
  }
  // Home Screen / PWA icons live in public/ but are also served from the root, where iOS Safari looks for them
  const ROOT_ICON = { "/apple-touch-icon.png": 1, "/apple-touch-icon-precomposed.png": "apple-touch-icon.png", "/icon-192.png": 1, "/icon-512.png": 1, "/icon-maskable-512.png": 1, "/favicon-32.png": 1 };
  if (ROOT_ICON[pathname]) {
    const name = ROOT_ICON[pathname] === 1 ? pathname.slice(1) : ROOT_ICON[pathname];
    try { const buf = await readFile(join(ROOT, "public", name)); res.writeHead(200, { "content-type": "image/png", "cache-control": "public, max-age=86400" }); return res.end(buf); }
    catch { res.writeHead(404); return res.end("Not found"); }
  }
  const rel = pathname === "/" ? "/index.html" : pathname;
  const file = normPath(join(ROOT, decodeURIComponent(rel)));
  if (!file.startsWith(ROOT) || file.slice(ROOT.length).split(sep).some((p) => p.startsWith(".") || p === "node_modules" || p === "test" || p === "data") || !TYPES[extname(file)] || DENY.has(file.slice(ROOT.length).replace(/^[\\/]/, ""))) {
    res.writeHead(404); return res.end("Not found");
  }
  try {
    const st = await stat(file); if (!st.isFile()) throw new Error("not a file");
    let c = STATIC.get(file);
    if (!c || c.mtime !== st.mtimeMs) {
      const buf = await readFile(file), text = /^(text|application\/(json|manifest))/.test(TYPES[extname(file)]) || file.endsWith(".svg");
      c = { mtime: st.mtimeMs, buf, gz: text ? gzipIfBig(buf) : null, etag: `"${st.size.toString(36)}-${Math.floor(st.mtimeMs).toString(36)}"` };
      STATIC.set(file, c);
    }
    const type = file.endsWith("manifest.json") ? "application/manifest+json" : TYPES[extname(file)];
    const name = file.slice(ROOT.length).replace(/^[\\/]/, "");
    if (BOOT_PAGES[name]) {                                   // hub pages carry their first-paint data inline (no fetch before the cards draw)
      const data = BOOT_PAGES[name](); const html = c.buf.toString("utf8").replace('<script id="boot-data" type="application/json">{}</script>',
        `<script id="boot-data" type="application/json">${JSON.stringify(data).replace(/</g, "\\u003c")}</script>`);
      const buf = Buffer.from(html);
      res.writeHead(200, { "content-type": type, "cache-control": "no-cache", vary: "accept-encoding", ...(acceptsGzip(req) ? { "content-encoding": "gzip" } : {}) });
      return res.end(acceptsGzip(req) ? gzipSync(buf) : buf);
    }
    if (req.headers["if-none-match"] === c.etag) { res.writeHead(304, { etag: c.etag, "cache-control": "no-cache" }); return res.end(); }
    const useGz = c.gz && acceptsGzip(req);
    res.writeHead(200, { "content-type": type, "cache-control": "no-cache", etag: c.etag, vary: "accept-encoding", ...(useGz ? { "content-encoding": "gzip" } : {}) });
    res.end(req.method === "HEAD" ? undefined : useGz ? c.gz : c.buf);
  } catch { res.writeHead(404); res.end("Not found"); }
}

/** Run the matching API route. Resolves when the handler has finished (null when no route matches). */
function dispatch(req, res, url) {
  for (const [re, handler] of routes) {
    const m = re.exec(url.pathname);
    if (m) return Promise.resolve().then(() => handler(req, res, m, url.searchParams)).catch((e) => {
      if (e?.code === "ERR_HTTP_HEADERS_SENT" || res.headersSent) { res.end?.(); return; }     // answered by the ceiling already
      log("[route error]", url.pathname, e?.message || e);
      json(res, 500, { error: "Something went wrong. Try again." });
    });
  }
  return null;
}
/** A response object that only captures output: lets a route run in the background to refresh RCACHE. */
function shadowRes(req) {
  const h = {};
  return { req, statusCode: 200, headersSent: false, writableEnded: false, setHeader(k, v) { h[String(k).toLowerCase()] = v; }, getHeader(k) { return h[String(k).toLowerCase()]; },
    removeHeader(k) { delete h[String(k).toLowerCase()]; }, writeHead(s) { this.statusCode = s; this.headersSent = true; return this; }, write() { return true; },
    end() { this.headersSent = true; this.writableEnded = true; }, on() { return this; }, once() { return this; } };
}
const revalidating = new Map();          // RCACHE key → in-flight background refresh
/** Re-run a cacheable GET route in the background (one at a time per key) so the next reader gets fresh data. */
function revalidate(path) {
  const url = new URL(path, "http://localhost"), key = url.pathname + url.search, ttl = rcacheTtl(url.pathname, url.searchParams);
  if (!ttl || revalidating.has(key)) return revalidating.get(key) || null;
  const req = { method: "GET", url: key, headers: { "accept-encoding": "gzip" }, socket: { remoteAddress: "127.0.0.1" } };
  const res = shadowRes(req); res.rcKey = key; res.rcTtl = ttl;
  const p = (dispatch(req, res, url) || Promise.resolve()).catch(() => {}).finally(() => revalidating.delete(key));
  revalidating.set(key, p);
  return p;
}
/* Cold-request ceiling: a GET /api request with nothing cached never waits more than COLD_CEILING_MS. If the route is
   still waiting on upstream by then, the client gets a 503 "warming" answer (it retries shortly), and the route keeps
   running so its result lands in the cache for the next request. */
const COLD_CEILING_MS = Number(process.env.COLD_CEILING_MS) || 4000;
const NO_CEILING = /^\/api\/(auth|admin|proxy-image|nba-chat|rushmore\/photo)\b/;
function warming(res) {
  sendBody(res, 503, "application/json; charset=utf-8", Buffer.from(JSON.stringify({ error: "Still loading the latest data. This section will fill in shortly.", warming: true })), null,
    { "retry-after": "2", "x-cache": "WARMING" });
}

export const server = createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  // Uptime-monitor fast path (GET or HEAD): answered before any cache, ceiling or route work; no DB, no upstream.
  if (url.pathname === "/api/health" && url.searchParams.get("full") !== "1" && (req.method === "GET" || req.method === "HEAD")) {
    res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store", "content-length": "11" });
    return res.end(req.method === "HEAD" ? undefined : '{"ok":true}');
  }
  if (req.method !== "GET" && req.method !== "HEAD" && !(req.method === "POST" && url.pathname.startsWith("/api/"))) { res.writeHead(405); return res.end(); }
  if (req.method === "GET" && url.pathname.startsWith("/api/")) {
    const ttl = rcacheTtl(url.pathname, url.searchParams);
    if (ttl) {
      const key = url.pathname + url.search, hit = RCACHE.get(key);
      if (hit) {
        const fresh = Date.now() - hit.at < hit.ttl;
        if (!fresh) revalidate(key);                         // stale-while-revalidate: answer now, refresh behind
        return sendBody(res, 200, "application/json; charset=utf-8", hit.body, hit.gz, { "x-cache": fresh ? "HIT" : "STALE", age: String(Math.round((Date.now() - hit.at) / 1000)) });
      }
      // cold: share one in-flight run with any background refresh of the same key
      if (revalidating.has(key)) {
        const timer = setTimeout(() => warming(res), COLD_CEILING_MS);
        await revalidating.get(key); clearTimeout(timer);
        const got = RCACHE.get(key);
        if (got) return sendBody(res, 200, "application/json; charset=utf-8", got.body, got.gz, { "x-cache": "MISS" });
        if (res.headersSent) return;
      }
      res.rcKey = key; res.rcTtl = ttl;
    }
  }
  const run = dispatch(req, res, url);
  if (run) {
    if (req.method === "GET" && url.pathname.startsWith("/api/") && !NO_CEILING.test(url.pathname)) {
      const timer = setTimeout(() => { if (!res.headersSent) { log(`[ceiling] ${url.pathname}${url.search} still loading after ${COLD_CEILING_MS}ms; answered 503 warming`); warming(res); } }, COLD_CEILING_MS);
      return run.finally(() => clearTimeout(timer));
    }
    return run;
  }
  if (url.pathname.startsWith("/api/")) return json(res, 404, { error: "Unknown endpoint" });
  // Live is the home hub. "/" → /live.html, unless the URL carries a deep link for the Trade Machine
  // (?trade=…). The fragment (#t=…, #draft) survives the redirect and live.html forwards it.
  // Whose Kicks? was retired (Round 40): old links land on the Arcade
  if (url.pathname === "/deepbench.html") { res.writeHead(301, { location: "/arcade.html" }); return res.end(); }
  if (url.pathname === "/kicks.html") { res.writeHead(301, { location: "/arcade.html" }); return res.end(); }
  if (url.pathname === "/" && ![...url.searchParams.keys()].some((k) => k !== "source")) {
    res.writeHead(302, { location: "/live.html", "cache-control": "no-cache" }); return res.end();
  }
  return serveStatic(req, res, url.pathname);
});

// Warm everything the pages need on startup, in parallel, then keep it fresh in the background
// (league rosters and standings every 30 min), so requests are answered from memory instead of
// waiting on ESPN. This matters most right after a Render cold start.
/* ---- Response-cache snapshot (service/api-snapshot.js): restored at boot, saved every 3 minutes and on shutdown ---- */
let apiSnap = null;
async function snapshotStore() {
  if (apiSnap) return apiSnap;
  const s = await acct().catch(() => null);
  const { createApiSnapshot } = await import("./service/api-snapshot.js");
  // DB configured but unreachable right now: use the file for this call and try the DB again next time.
  if (!s && process.env.DATABASE_URL) return createApiSnapshot({ file: join(ROOT, "data", "api-cache.json.gz"), io: { readFile, writeFile } });
  return (apiSnap = createApiSnapshot(s?.kind === "postgres" && s.pool ? { pool: s.pool } : { file: join(ROOT, "data", "api-cache.json.gz"), io: { readFile, writeFile } }));
}
export async function restoreApiCache() {
  const t = Date.now();
  try {
    const snap = await snapshotStore(), rows = await snap.load();
    let n = 0;
    for (const e of rows) {
      if (e.key === STARTS_KEY) { try { log(`[cache] restored the box-score crawl (${importStartsCache(JSON.parse(e.body.toString("utf8")))} games)`); } catch {} continue; }
      if (!RCACHE.has(e.key)) { RCACHE.set(e.key, { at: e.at, ttl: e.ttl, body: e.body, gz: e.gz }); n++; }
    }
    log(`[cache] restored ${n} API responses from the ${snap.kind} snapshot in ${Date.now() - t}ms (served stale until refreshed)`);
  } catch (e) { log(`[cache] snapshot restore skipped (${e.message})`); }
}
const STARTS_KEY = "internal:starts-crawl";        // not an API path: the starts/clutch crawl state (service/espn.js)
let startsSaved = 0;
export async function saveApiCache() {
  const crawl = exportStartsCache(), crawlNew = crawl.games.length > startsSaved;
  if (!RCACHE_DIRTY.size && !crawlNew) return 0;
  const keys = [...RCACHE_DIRTY]; RCACHE_DIRTY.clear();
  try {
    const snap = await snapshotStore();
    if (snap.kind === "file") await mkdir(join(ROOT, "data"), { recursive: true }).catch(() => {});
    const extra = crawlNew ? [{ key: STARTS_KEY, at: Date.now(), ttl: 0, body: Buffer.from(JSON.stringify(crawl)), gz: null }] : [];
    const n = await snap.save([...keys.map((key) => ({ key, ...RCACHE.get(key) })).filter((e) => e.body), ...extra]);
    if (crawlNew) startsSaved = crawl.games.length;
    return n;
  } catch (e) { keys.forEach((k) => RCACHE_DIRTY.add(k)); log(`[cache] snapshot save failed (${e.message})`); return 0; }
}
/** The routes every page leans on; refreshed in the background right after boot (3 at a time: Render's 0.15 CPU). */
export const PREWARM = ["/api/scoreboard", "/api/standings", "/api/standings-hub", "/api/injuries", "/api/news", "/api/players", "/api/2k27-ratings",
  "/api/teams", "/api/league", "/api/transactions", "/api/award-leaders", "/api/trending-trades", "/api/featured-trade", "/api/front-offices", "/api/draft-prospects",
  "/api/lineups", "/api/team-stats", "/api/coaches"];
export async function prewarm(paths = PREWARM, { concurrency = 3 } = {}) {
  const t = Date.now(); let i = 0, ok = 0;
  await Promise.all(Array.from({ length: concurrency }, async () => { while (i < paths.length) { const p = paths[i++]; await (revalidate(p) || Promise.resolve()); if (RCACHE.get(p)?.at >= t) ok++; } }));
  await buildHistoryBody();                              // NBA Wikipedia / History boards (not an /api path)
  log(`[cache] prewarmed ${ok}/${paths.length} core API routes in ${Date.now() - t}ms`);
}

/* ---------------- News archive: every transaction, rumor and injury update of the season ----------------
   Built from ESPN's full transaction log, ESPN headlines, every rostered player's ESPN news feed, the injury report
   and (when reachable) web rumor RSS. Seeded at boot from the bundled news_archive.json and the newest copy in the
   GitHub repo (a GitHub Action refreshes it hourly), then kept current here:
     transaction log + headlines every minute · injury report every 2 min · "hot" players' feeds every 3 min
     (on the injury report, in the last 3 days' news, or recently moved) · every player's feed every 30 min. */
import { NewsArchive, transactionRows, injuryReportItems, rssRumorItems, sweepPlayers, PLAYER_NEWS_URL } from "./service/news-archive.js";
import { classifyNews, parseRss } from "./service/transactions.js";
const newsArchive = new NewsArchive();
const NEWS_ARCHIVE_URL = process.env.NEWS_ARCHIVE_URL ?? "https://raw.githubusercontent.com/Ngold711/nba-mock-trade/main/news_archive.json";
const RUMOR_RSS = (process.env.RUMOR_RSS_URLS ?? "https://news.google.com/rss/search?q=NBA+trade+OR+rumors+OR+%22free+agency%22+when:2d&hl=en-US&gl=US&ceid=US:en").split(",").map((x) => x.trim()).filter(Boolean);
let archiveSeeded = null;
function seedArchive() {
  if (archiveSeeded) return archiveSeeded;
  archiveSeeded = (async () => {
    try { const n = newsArchive.load(JSON.parse(await readFile(join(ROOT, "news_archive.json"), "utf8"))); log(`[news] bundled archive: ${n} items`); } catch {}
    await pullRepoArchive();
  })();
  return archiveSeeded;
}
/** The newest archive the GitHub Action committed (hourly, [skip render]): merged in at boot and every hour. */
async function pullRepoArchive() {
  if (!NEWS_ARCHIVE_URL) return;
  try {
    const r = await fetch(NEWS_ARCHIVE_URL, { signal: AbortSignal.timeout(15000) });
    if (r.ok) log(`[news] repo archive: ${newsArchive.load(await r.json())} new items`);
  } catch (e) { log(`[news] repo archive unavailable (${e.message})`); }
}
const archiveTeams = async () => (await store.get("league").then((r) => r.data).catch(() => null))?.teams || {};
const archivePlayers = async () => ((await store.get("league").then((r) => r.data).catch(() => null))?.players || []).map((p) => ({ id: String(p.id), name: p.name, teamAbbr: p.teamAbbr })).filter((p) => p.id);
const fetchPlayerFeed = async (id) => {
  const r = await fetch(PLAYER_NEWS_URL(id), { headers: { accept: "application/json" }, signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return (await r.json()).feed || [];
};
let sweeping = null;
async function sweepNews(kind = "full") {
  if (sweeping) return sweeping;
  sweeping = (async () => {
    await seedArchive();
    let players = await archivePlayers();
    if (!players.length) return;
    if (kind === "hot") {
      const hot = new Set((await store.get("injuries").then((r) => r.data).catch(() => []) || []).map((i) => String(i.athlete?.id)));
      const cutoff = new Date(Date.now() - 3 * 86400e3).toISOString();
      const recent = [...newsArchive.items.values()].filter((x) => x.date >= cutoff);
      for (const x of recent) if (x.player?.id) hot.add(x.player.id);
      const text = recent.map((x) => x.title).join(" ").toLowerCase();
      players = players.filter((p) => hot.has(p.id) || (p.name && text.includes(p.name.toLowerCase())));
    }
    const teams = await archiveTeams();
    const t = Date.now(); let added = 0;
    const res = await sweepPlayers(players, fetchPlayerFeed, (items) => { added += newsArchive.add(items); }, { concurrency: kind === "hot" ? 3 : 4, teams });
    newsArchive.sweep = { ...newsArchive.sweep, players: players.length, done: res.done, failed: res.failed, [kind === "hot" ? "lastHot" : "lastFull"]: new Date().toISOString() };
    log(`[news] ${kind} sweep: ${res.done}/${players.length} player feeds, ${added} new items in ${Math.round((Date.now() - t) / 1000)}s`);
  })().finally(() => { sweeping = null; });
  return sweeping;
}
async function pollRumorRss() {
  const got = await Promise.allSettled(RUMOR_RSS.map((u) => fetch(u, { headers: { accept: "application/rss+xml, application/xml, text/xml" }, signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS) })
    .then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.text(); })));
  let n = 0;
  for (const g of got) if (g.status === "fulfilled") n += newsArchive.add(rssRumorItems(parseRss(g.value), classifyNews, { source: "web" }));
  if (n) log(`[news] ${n} new web rumors`);
}
function newsFeedRoute(req, res, m, q) {
  const tab = ["move", "rumor", "injury"].includes(q.get("tab")) ? q.get("tab") : "move";
  const page = newsArchive.query({ tab, team: (q.get("team") || "").toUpperCase().slice(0, 4), q: (q.get("q") || "").slice(0, 60), before: q.get("before") || "", limit: Number(q.get("limit")) || 40 });
  const st = transactionsStatus();
  noStore(res);
  return json(res, 200, { data: { ...page, since: newsArchive.since, updatedAt: newsArchive.updatedAt, syncedAt: st.syncedAt || null, counts: newsArchive.counts(),
    sweep: newsArchive.sweep, sources: st.sources || {}, seeded: !!archiveSeeded } });
}

export function startPolling() {
  const stops = ["scoreboard", "standings", "teams", "players", "ratings", "teamstats", "sos", "lineups"].map((r) => store.watch(r, {}, () => {}));
  // News archive: the transaction log + headlines and the injury report feed it on every refresh
  seedArchive();
  stops.push(store.watch("transactions", {}, (list) => { seedArchive().then(() => { const n = newsArchive.add(transactionRows(list)); if (n) log(`[news] ${n} new transactions/reports`); }); }));
  stops.push(store.watch("injuries", {}, (list) => { seedArchive().then(() => newsArchive.add(injuryReportItems(list))); }));
  setTimeout(() => sweepNews("full").catch((e) => log(`[news] sweep failed (${e.message})`)), 20e3).unref?.();
  const newsHot = setInterval(() => sweepNews("hot").catch(() => {}), 3 * 60e3); newsHot.unref?.();
  setTimeout(() => ensureActive().then(runPress), 20e3).unref?.();    // after the archive seeds
  const press = setInterval(() => runPress(), 60e3); press.unref?.(); // every minute: 5 min after the last final, it prints
  const newsFull = setInterval(() => sweepNews("full").catch(() => {}), 30 * 60e3); newsFull.unref?.();
  setTimeout(() => pollRumorRss().catch(() => {}), 30e3).unref?.();
  const newsRss = setInterval(() => pollRumorRss().catch(() => {}), 10 * 60e3); newsRss.unref?.();
  const newsRepo = setInterval(() => pullRepoArchive(), 60 * 60e3); newsRepo.unref?.();
  const diveRepo = setInterval(() => pullDiveSeasons(), 6 * 60 * 60e3); diveRepo.unref?.();
  stops.push(store.watch("league", {}, (data) => {
    if (!data?.rosters) return;
    for (const [teamId, roster] of Object.entries(data.rosters)) store.prime("roster", { team: teamId }, roster);
  }));
  const sweeper = setInterval(() => store.sweep(), 10 * 60 * 1000);
  sweeper.unref?.();
  // Hooptrax AI: yesterday + today + next 14 days of games (US Eastern), every 15 minutes
  refreshSchedule().catch(() => {});
  const sched = setInterval(() => refreshSchedule().catch(() => {}), 15 * 60 * 1000);
  sched.unref?.();
  // Most Traded & Rumored: HoopsHype + ESPN news, every 30 minutes (first pass once rosters are warm)
  setTimeout(() => refreshRumors().catch(() => {}), 8000).unref?.();
  const rumors = setInterval(() => refreshRumors().catch(() => {}), 30 * 60 * 1000);
  rumors.unref?.();
  // Trade rumors → Postgres trade_rumors every 2 hours (first pass a minute after start)
  setTimeout(() => syncRumors().catch((e) => log(`[rumors] sync failed (${e.message})`)), 60e3).unref?.();
  const rumorDb = setInterval(() => syncRumors().catch((e) => log(`[rumors] sync failed (${e.message})`)), 2 * 3600e3);
  rumorDb.unref?.();
  // Intelligence engine: news_intel + Gemini extraction + draft_prospects consensus, every 2 hours (first pass 90 s after start)
  primeLastSynced();
  setTimeout(() => syncIntel().catch((e) => log(`[intel] sync failed (${e.message})`)), 90e3).unref?.();
  const intel = setInterval(() => syncIntel().catch((e) => log(`[intel] sync failed (${e.message})`)), 2 * 3600e3);
  intel.unref?.();
  // Daily full refresh at 7:00 AM US Eastern (matching Basketball-Reference): standings, season averages, injuries,
  // transactions, rosters, salaries-driven views, ratings, lineups and sneaker deals, regardless of their TTLs.
  let daily = null;
  const armDaily = () => { daily = setTimeout(async () => { await dailyRefresh().catch(() => {}); armDaily(); }, msUntilEastern(7)); daily.unref?.(); };
  armDaily();
  return () => { stops.forEach((s) => s()); clearInterval(sweeper); clearInterval(sched); clearInterval(rumors); clearInterval(rumorDb); clearInterval(intel); clearTimeout(daily); clearInterval(newsHot); clearInterval(newsFull); clearInterval(newsRss); clearInterval(newsRepo); };
}
/** Mirror the historical player facts into Postgres (nba_players) when the build changed. */
async function seedPlayersDb() {
  try { const [F, s] = await Promise.all([loadFacts(), acct()]); const n = await s.seedPlayers(F.players, F.builtAt); if (n) log(`[db] nba_players: ${n} historical players written`); }
  catch (e) { log(`[db] nba_players seed skipped (${e.message})`); }
}
/** Milliseconds until the next hh:00 in America/New_York (DST-aware). */
export function msUntilEastern(hour, now = new Date()) {
  const et = new Date(now.toLocaleString("en-US", { timeZone: "America/New_York" }));
  const target = new Date(et); target.setHours(hour, 0, 0, 0);
  if (target <= et) target.setDate(target.getDate() + 1);
  return target - et;
}
export async function dailyRefresh() {
  const t = Date.now();
  const names = ["standings", "players", "injuries", "transactions", "league", "teamstats", "sos", "ratings", "lineups", "sneakers", "scoreboard"];
  const r = await Promise.allSettled(names.map((n) => store.get(n, {}, { force: true })));
  await refreshSchedule().catch(() => {}); liveHist.at = 0; dirCache.at = 0;
  log(`[daily] 7:00 AM ET refresh: ${r.filter((x) => x.status === "fulfilled").length}/${names.length} feeds in ${Date.now() - t}ms`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  // bind first (Render's health check sees the port right away), then start the background sync worker
  // Boot never waits on data: listen first, restore the saved API responses, then refresh the core routes in the background.
  server.listen(PORT, HOST, () => { log(`NBA data service on http://${HOST}:${PORT}  (UI: /  live: /live.html  api: /api/health)`);
    setImmediate(async () => { await restoreApiCache(); startPolling(); setTimeout(() => prewarm().catch(() => {}), 1500).unref?.(); seedPlayersDb(); setTimeout(() => { kickFeatured(); kickGridPreview(); }, 4000); });
    setInterval(() => saveApiCache().then((n) => n && log(`[cache] saved ${n} API responses to the snapshot`)), 3 * 60e3).unref?.();
    for (const sig of ["SIGTERM", "SIGINT"]) process.once(sig, () => { saveApiCache().finally(() => process.exit(0)); setTimeout(() => process.exit(0), 4000).unref?.(); });
     });
}
