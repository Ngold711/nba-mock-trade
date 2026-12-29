// Accounts + saved trades/drafts storage.
//   DATABASE_URL set  → PostgreSQL (free Supabase / Neon / Render Postgres), survives restarts and deploys.
//   otherwise         → JSON file (data/hooptrax_users.json) for local development. On hosts with an ephemeral
//                       disk (Render's free web service) that file is wiped on every deploy.
// Both adapters expose the same async API; ids are random 12-char strings.
import { randomBytes } from "node:crypto";
import { readFile, writeFile, rename, mkdir } from "node:fs/promises";
import { dirname } from "node:path";

export const newId = () => randomBytes(9).toString("base64url");
const lower = (s) => String(s || "").trim().toLowerCase();

/** Public shape of a saved item (never exposes who liked it, only whether *you* did). */
export function publicItem(it, viewerId = null) {
  if (!it) return null;
  const { likedByUserIds = [], votes = {}, ...rest } = it;              // never expose who voted
  return { ...rest, likedByMe: !!viewerId && likedByUserIds.includes(viewerId) };
}
export const publicUser = (u) => (u ? { id: u.id, username: u.username, displayName: u.displayName || "", avatarUrl: u.avatarUrl || null, favoriteTeam: u.favoriteTeam || null, bio: u.bio || "", google: !!u.googleSub, createdAt: u.createdAt } : null);
const publicComment = (c) => ({ id: c.id, target: c.target, parentId: c.parentId || null, userId: c.userId, username: c.username, body: c.deleted ? "" : c.body, deleted: !!c.deleted, createdAt: c.createdAt });

export class TakenError extends Error { constructor(field) { super(`${field} taken`); this.code = "taken"; this.field = field; } }

/* ------------------------------------------------------------------ JSON file */
export function createJsonStore(file) {
  let db = { users: [], items: [], threads: [], picks: {}, arcade: [], comments: [], rumors: [], intel: [], prospects: {}, editions: {}, slates: {} }, loaded = null, timer = null, writing = Promise.resolve();
  const load = () => (loaded ||= readFile(file, "utf8").then((t) => { const j = JSON.parse(t); db = { users: j.users || [], items: j.items || [], threads: j.threads || [], picks: j.picks || {}, arcade: j.arcade || [], comments: j.comments || [], rumors: j.rumors || [], intel: j.intel || [], prospects: j.prospects || {}, editions: j.editions || {}, slates: j.slates || {} }; }).catch(() => {}));
  const flush = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      const snapshot = JSON.stringify(db);
      writing = writing.then(async () => {
        await mkdir(dirname(file), { recursive: true });
        const tmp = `${file}.${process.pid}.tmp`;
        await writeFile(tmp, snapshot); await rename(tmp, file);       // atomic replace
      }).catch(() => {});
    }, 150);
    timer.unref?.();
  };
  const sortNew = (a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0);
  return {
    kind: "json",
    async init() { await load(); const r = await this.purgeOrphans(); if (r.items || r.threads) flush(); },
    /** Remove saved items / AI threads with no owner (pre-account data or deleted users). */
    async purgeOrphans() {
      await load();
      const ids = new Set(db.users.map((u) => u.id));
      const ni = db.items.length, nt = db.threads.length;
      db.items = db.items.filter((x) => x.userId && ids.has(x.userId));
      db.threads = db.threads.filter((x) => x.userId && ids.has(x.userId));
      return { items: ni - db.items.length, threads: nt - db.threads.length };
    },
    async listThreads(userId) { await load(); return db.threads.filter((t) => t.userId === userId).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 50); },
    async upsertThread(userId, t) {
      await load();
      const ex = db.threads.find((x) => x.id === t.id);
      if (ex && ex.userId !== userId) return null;                      // someone else's id: never touch it
      const row = { id: t.id, userId, title: t.title, messages: t.messages, updatedAt: t.updatedAt || Date.now() };
      if (ex) Object.assign(ex, row); else db.threads.push(row);
      const mine = db.threads.filter((x) => x.userId === userId).sort((a, b) => b.updatedAt - a.updatedAt);
      if (mine.length > 50) { const drop = new Set(mine.slice(50).map((x) => x.id)); db.threads = db.threads.filter((x) => !drop.has(x.id)); }
      flush(); return row;
    },
    async deleteThread(id, userId) { await load(); const n = db.threads.length; db.threads = db.threads.filter((x) => !(x.id === id && x.userId === userId)); if (n !== db.threads.length) flush(); return n !== db.threads.length; },
    async clearThreads(userId) { await load(); const n = db.threads.length; db.threads = db.threads.filter((x) => x.userId !== userId); flush(); return n - db.threads.length; },
    /* ---- Arcade: global pick counts (grid cells) and per-user game history ---- */
    async recordPick(seed, cell, playerId) {
      await load(); const k = `${seed}|${cell}`; const c = (db.picks[k] ||= {}); c[playerId] = (c[playerId] || 0) + 1; flush();
      return { count: c[playerId], total: Object.values(c).reduce((a, b) => a + b, 0) };
    },
    async pickCounts(seed) {
      await load(); const out = {};
      for (const [k, v] of Object.entries(db.picks)) { const [s, cell] = k.split("|"); if (s === seed) out[cell] = { ...v }; }
      return out;
    },
    async addArcade({ userId, game, seed, score, result }) {
      await load(); const row = { id: newId(), userId, game, seed, score, result, createdAt: new Date().toISOString() };
      db.arcade.push(row); if (db.arcade.length > 50000) db.arcade.splice(0, db.arcade.length - 50000); flush(); return row;
    },
    async arcadeFor(userId, game) { await load(); return db.arcade.filter((r) => r.userId === userId && r.game === game).sort(sortNew).slice(0, 500); },
    async leaderboard(game, seed, { limit = 20, order = "desc" } = {}) {
      await load(); const best = new Map();
      for (const r of db.arcade) if (r.game === game && r.seed === seed && r.userId) { const b = best.get(r.userId); if (!b || (order === "asc" ? r.score < b.score : r.score > b.score)) best.set(r.userId, r); }
      const users = new Map(db.users.map((u) => [u.id, u.username]));
      return [...best.values()].sort((a, b) => (order === "asc" ? a.score - b.score : b.score - a.score)).slice(0, limit).map((r) => ({ username: users.get(r.userId) || "fan", score: r.score, createdAt: r.createdAt }));
    },
    async seedPlayers() { return 0; },                                 // JSON mode keeps player facts in player_facts.json
    async flushNow() { clearTimeout(timer); const snapshot = JSON.stringify(db); await mkdir(dirname(file), { recursive: true }); await writeFile(file, snapshot); },
    async createUser({ username, email, passwordHash, favoriteTeam = null, displayName = "", avatarUrl = null, googleSub = null }) {
      await load();
      if (db.users.some((u) => lower(u.username) === lower(username))) throw new TakenError("username");
      if (db.users.some((u) => lower(u.email) === lower(email))) throw new TakenError("email");
      const u = { id: newId(), username, email: lower(email), passwordHash, favoriteTeam, bio: "", displayName, avatarUrl, googleSub, createdAt: new Date().toISOString() };
      db.users.push(u); flush(); return u;
    },
    async findUserByLogin(login) { await load(); const k = lower(login).replace(/^@/, ""); return db.users.find((u) => lower(u.username) === k || u.email === k) || null; },
    async getUser(id) { await load(); return db.users.find((u) => u.id === id) || null; },
    async findUserByGoogle(sub) { await load(); return db.users.find((u) => u.googleSub === sub) || null; },
    async findUserByEmail(email) { await load(); return db.users.find((u) => u.email === lower(email)) || null; },
    async findUserByName(name) { await load(); return db.users.find((u) => lower(u.username) === lower(String(name).replace(/^@/, ""))) || null; },
    async updateUser(id, patch) {
      await load(); const u = db.users.find((x) => x.id === id); if (!u) return null;
      if ("favoriteTeam" in patch) { u.favoriteTeam = patch.favoriteTeam; db.items.forEach((it) => { if (it.userId === id) it.favoriteTeam = patch.favoriteTeam; }); }
      if ("bio" in patch) u.bio = patch.bio;
      if ("displayName" in patch) u.displayName = patch.displayName;
      if ("avatarUrl" in patch) u.avatarUrl = patch.avatarUrl;
      if ("googleSub" in patch) u.googleSub = patch.googleSub;
      if ("username" in patch && patch.username !== u.username) {
        if (db.users.some((x) => x.id !== id && lower(x.username) === lower(patch.username))) throw new TakenError("username");
        u.username = patch.username; for (const it of db.items) if (it.userId === id) it.username = patch.username;
        for (const c of db.comments) if (c.userId === id) c.username = patch.username;
      }
      flush(); return u;
    },
    async createItem(it) {
      await load();
      const row = { id: newId(), likesCount: 0, likedByUserIds: [], downsCount: 0, votes: {}, parentId: null, createdAt: new Date().toISOString(), ...it };
      db.items.push(row); flush(); return row;
    },
    async getItem(id) { await load(); return db.items.find((x) => x.id === id) || null; },
    async listItems({ userId, visibility = null, limit = 100 }) {
      await load();
      return db.items.filter((x) => x.userId === userId && (!visibility || x.visibility === visibility)).sort(sortNew).slice(0, limit);
    },
    async listFeed({ type = null, sort = "new", limit = 30, offset = 0 }) {
      await load();
      const rows = db.items.filter((x) => x.visibility === "public" && (!type || x.type === type));
      rows.sort(sort === "top" ? (a, b) => b.likesCount - a.likesCount || sortNew(a, b) : sortNew);
      return rows.slice(offset, offset + limit);
    },
    async updateItem(id, userId, patch) {
      await load(); const it = db.items.find((x) => x.id === id && x.userId === userId); if (!it) return null;
      if (patch.visibility) it.visibility = patch.visibility;
      if (typeof patch.title === "string") it.title = patch.title;
      flush(); return it;
    },
    async deleteItem(id, userId) {
      await load(); const n = db.items.length; db.items = db.items.filter((x) => !(x.id === id && x.userId === userId));
      if (db.items.length !== n) { flush(); return true; } return false;
    },
    /** Up/down vote: value 1, -1 or 0 (clear). Keeps likesCount = upvotes for the existing feed sort. */
    async vote(id, userId, value) {
      await load(); const it = db.items.find((x) => x.id === id && x.visibility === "public"); if (!it) return null;
      it.votes ||= {}; if (value) it.votes[userId] = value; else delete it.votes[userId];
      const vals = Object.entries(it.votes);
      it.likedByUserIds = vals.filter(([, v]) => v > 0).map(([u]) => u); it.likesCount = it.likedByUserIds.length; it.downsCount = vals.filter(([, v]) => v < 0).length;
      flush(); return { myVote: value, likesCount: it.likesCount, downsCount: it.downsCount };
    },
    async myVote(id, userId) { await load(); return db.items.find((x) => x.id === id)?.votes?.[userId] || 0; },
    async myVotes(userId, ids) { await load(); const out = {}; for (const it of db.items) if (ids.includes(it.id) && it.votes?.[userId]) out[it.id] = it.votes[userId]; return out; },
    /* ---- comments: posts ("item:<id>") and live game threads ("game:<espnId>"), one level of replies ---- */
    async addComment({ target, parentId = null, userId, username, body }) {
      await load(); const c = { id: newId(), target, parentId, userId, username, body, deleted: false, createdAt: new Date().toISOString() };
      db.comments.push(c); if (db.comments.length > 100000) db.comments.splice(0, 10000); flush(); return publicComment(c);
    },
    async listComments(target, { limit = 300, since = null } = {}) {
      await load(); return db.comments.filter((c) => c.target === target && (!since || c.createdAt > since)).sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1)).slice(-limit).map(publicComment);
    },
    async commentCounts(targets) { await load(); const out = {}; for (const c of db.comments) if (!c.deleted && targets.includes(c.target)) out[c.target] = (out[c.target] || 0) + 1; return out; },
    async deleteComment(id, userId) { await load(); const c = db.comments.find((x) => x.id === id && x.userId === userId); if (!c) return false; c.deleted = true; c.body = ""; flush(); return true; },
    async recentCommentsBy(userId, sinceMs) { await load(); const t = new Date(Date.now() - sinceMs).toISOString(); return db.comments.filter((c) => c.userId === userId && c.createdAt > t).map(publicComment); },
    async saveRumors(rows) {
      await load(); const by = new Map(db.rumors.map((r) => [r.id, r]));
      for (const r of rows) by.set(r.id, { ...(by.get(r.id) || {}), ...r, fetchedAt: new Date().toISOString() });
      const cut = Date.now() - 30 * 864e5; db.rumors = [...by.values()].filter((r) => Date.parse(r.publishedAt) > cut); flush(); return rows.length;
    },
    /** Remove the rumor rows filed under a player's OLD team (he has since been traded). pairs: [{ playerId, team }] */
    async deleteRumors(pairs) {
      await load(); const kill = new Set(pairs.map((x) => `${x.playerId}|${x.team}`)); const before = db.rumors.length;
      db.rumors = db.rumors.filter((r) => !kill.has(`${r.playerId}|${r.team}`)); if (db.rumors.length !== before) flush(); return before - db.rumors.length;
    },
    async listRumors({ days = 14, limit = 400 } = {}) {
      await load(); const cut = Date.now() - days * 864e5;
      return db.rumors.filter((r) => Date.parse(r.publishedAt) > cut).sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt)).slice(0, limit);
    },
    async exportAll() { await load(); return { users: db.users.map(({ passwordHash, ...u }) => u), items: db.items, comments: db.comments, arcade: db.arcade, intel: db.intel, prospects: db.prospects }; },
    /* ---- news intelligence: articles stored once (id = hash of URL/GUID), extraction attached after the Gemini pass ---- */
    async saveIntel(rows) {
      await load(); const have = new Set(db.intel.map((r) => r.id)), fresh = rows.filter((r) => !have.has(r.id) && (have.add(r.id), true));
      db.intel.push(...fresh.map((r) => ({ ...r, extraction: null, processedAt: null, fetchedAt: new Date().toISOString() })));
      const cut = Date.now() - 60 * 864e5; db.intel = db.intel.filter((r) => Date.parse(r.publishedAt) > cut); flush(); return fresh;
    },
    async unprocessedIntel(limit = 10) { await load(); return db.intel.filter((r) => !r.processedAt && r.kind).sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt)).slice(0, limit); },
    async setIntelExtraction(id, extraction) { await load(); const r = db.intel.find((x) => x.id === id); if (r) { r.extraction = extraction; r.processedAt = new Date().toISOString(); flush(); } },
    async listIntel({ kind = null, days = 30, limit = 50 } = {}) {
      await load(); const cut = Date.now() - days * 864e5;
      return db.intel.filter((r) => (!kind || r.kind === kind) && Date.parse(r.publishedAt) > cut).sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt)).slice(0, limit);
    },
    /* ---- draft_prospects: consensus rank + scouting blurb per prospect (stats stay in prospects.json / live college feeds) ---- */
    async getProspects(year) { await load(); return Object.values(db.prospects[year] || {}); },
    /* ---- daily_editions: The Hooptrax Daily, one finished front page per date (YYYY-MM-DD) ---- */
    async getEdition(date) { await load(); return db.editions[date] || null; },
    async putEdition(date, edition) { await load(); db.editions = { [date]: edition }; flush(); return true; },   // replaces the active edition
    async activeEdition() { await load(); const d = Object.keys(db.editions).sort().pop(); return d ? db.editions[d] : null; },
    /** Idempotency lock: true only for the first caller per slate. */
    async claimSlate(date) { await load(); if (db.slates[date]) return false; db.slates[date] = new Date().toISOString(); flush(); return true; },
    async editionDates(limit = 14) { await load(); return Object.keys(db.editions).sort().reverse().slice(0, limit); },
    async upsertProspects(year, rows) {
      await load(); const t = (db.prospects[year] ||= {});
      for (const r of rows) t[r.id] = { ...(t[r.id] || {}), ...r, updatedAt: new Date().toISOString() };
      flush(); return rows.length;
    },
    async toggleLike(id, userId) {
      await load(); const it = db.items.find((x) => x.id === id && x.visibility === "public"); if (!it) return null;
      const i = it.likedByUserIds.indexOf(userId);
      if (i >= 0) it.likedByUserIds.splice(i, 1); else it.likedByUserIds.push(userId);
      it.likesCount = it.likedByUserIds.length; flush();
      return { liked: i < 0, likesCount: it.likesCount };
    },
    async counts(userId) {
      await load(); const mine = db.items.filter((x) => x.userId === userId);
      return { public: mine.filter((x) => x.visibility === "public").length, private: mine.filter((x) => x.visibility === "private").length };
    },
  };
}

/* ------------------------------------------------------------------ PostgreSQL */
const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id text PRIMARY KEY,
  username text NOT NULL,
  email text NOT NULL,
  password_hash text NOT NULL,
  favorite_team text,
  bio text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS users_username_lower ON users (lower(username));
CREATE UNIQUE INDEX IF NOT EXISTS users_email_lower ON users (lower(email));
CREATE TABLE IF NOT EXISTS saved_items (
  id text PRIMARY KEY,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  username text NOT NULL,
  favorite_team text,
  type text NOT NULL CHECK (type IN ('trade', 'draft', 'tierlist', 'arcade')),
  title text NOT NULL DEFAULT '',
  payload_json jsonb NOT NULL,
  visibility text NOT NULL CHECK (visibility IN ('private', 'public')),
  likes_count integer NOT NULL DEFAULT 0,
  liked_by_user_ids text[] NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);
-- databases created before tier lists: widen the type check (idempotent)
ALTER TABLE saved_items DROP CONSTRAINT IF EXISTS saved_items_type_check;
ALTER TABLE saved_items ADD CONSTRAINT saved_items_type_check CHECK (type IN ('trade', 'draft', 'tierlist', 'arcade'));
CREATE INDEX IF NOT EXISTS saved_items_user ON saved_items (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS saved_items_feed ON saved_items (visibility, created_at DESC);
CREATE INDEX IF NOT EXISTS saved_items_top ON saved_items (visibility, likes_count DESC, created_at DESC);
CREATE TABLE IF NOT EXISTS ai_threads (
  id text PRIMARY KEY,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title text NOT NULL DEFAULT '',
  messages_json jsonb NOT NULL DEFAULT '[]',
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ai_threads_user ON ai_threads (user_id, updated_at DESC);
CREATE TABLE IF NOT EXISTS grid_pick_counts (
  grid_seed text NOT NULL,
  cell text NOT NULL,
  player_id text NOT NULL,
  count integer NOT NULL DEFAULT 0,
  PRIMARY KEY (grid_seed, cell, player_id)
);
CREATE TABLE IF NOT EXISTS arcade_history (
  id text PRIMARY KEY,
  user_id text REFERENCES users(id) ON DELETE CASCADE,
  game text NOT NULL,
  seed text NOT NULL,
  score integer,
  result_json jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS arcade_history_user ON arcade_history (user_id, game, created_at DESC);
CREATE INDEX IF NOT EXISTS arcade_history_board ON arcade_history (game, seed, score);
CREATE TABLE IF NOT EXISTS nba_players (
  id text PRIMARY KEY,
  name text NOT NULL,
  from_year integer,
  to_year integer,
  facts jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS nba_players_name ON nba_players (lower(name));
ALTER TABLE users ADD COLUMN IF NOT EXISTS display_name text NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_url text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS google_sub text;
CREATE UNIQUE INDEX IF NOT EXISTS users_google_sub ON users (google_sub) WHERE google_sub IS NOT NULL;
ALTER TABLE saved_items ADD COLUMN IF NOT EXISTS downs_count integer NOT NULL DEFAULT 0;
ALTER TABLE saved_items ADD COLUMN IF NOT EXISTS parent_id text;
CREATE TABLE IF NOT EXISTS item_votes (
  item_id text NOT NULL REFERENCES saved_items(id) ON DELETE CASCADE,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  value smallint NOT NULL CHECK (value IN (-1, 1)),
  PRIMARY KEY (item_id, user_id)
);
CREATE TABLE IF NOT EXISTS comments (
  id text PRIMARY KEY,
  target text NOT NULL,
  parent_id text,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  username text NOT NULL,
  body text NOT NULL,
  deleted boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS comments_target ON comments (target, created_at);
CREATE INDEX IF NOT EXISTS comments_user ON comments (user_id, created_at DESC);
CREATE TABLE IF NOT EXISTS trade_rumors (
  id text PRIMARY KEY,
  player_id text,
  player_name text NOT NULL,
  team text,
  interested text[] NOT NULL DEFAULT '{}',
  headline text NOT NULL,
  source text,
  url text,
  published_at timestamptz NOT NULL,
  fetched_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS trade_rumors_recent ON trade_rumors (published_at DESC);
CREATE TABLE IF NOT EXISTS news_intel (
  id text PRIMARY KEY,
  url text,
  source text NOT NULL,
  kind text,
  title text NOT NULL,
  summary text NOT NULL DEFAULT '',
  published_at timestamptz NOT NULL,
  fetched_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz,
  extraction jsonb
);
CREATE INDEX IF NOT EXISTS news_intel_kind ON news_intel (kind, published_at DESC);
CREATE TABLE IF NOT EXISTS published_slates (
  slate_date text PRIMARY KEY,
  published_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS daily_editions (
  edition_date text PRIMARY KEY,
  edition jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS draft_prospects (
  year integer NOT NULL,
  id text NOT NULL,
  name text NOT NULL,
  base_rank integer,
  consensus_rank numeric,
  pick_range text,
  scouting_blurb text,
  ranks jsonb NOT NULL DEFAULT '{}',
  sources jsonb NOT NULL DEFAULT '[]',
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (year, id)
);
`;
const userRow = (r) => r && { id: r.id, username: r.username, email: r.email, passwordHash: r.password_hash, favoriteTeam: r.favorite_team, bio: r.bio, displayName: r.display_name || "", avatarUrl: r.avatar_url || null, googleSub: r.google_sub || null, createdAt: new Date(r.created_at).toISOString() };
const intelRow = (r) => r && { id: r.id, url: r.url, source: r.source, kind: r.kind, title: r.title, summary: r.summary, publishedAt: new Date(r.published_at).toISOString(),
  processedAt: r.processed_at ? new Date(r.processed_at).toISOString() : null, fetchedAt: r.fetched_at ? new Date(r.fetched_at).toISOString() : null, extraction: r.extraction || null };
const commentRow = (r) => r && publicComment({ id: r.id, target: r.target, parentId: r.parent_id, userId: r.user_id, username: r.username, body: r.body, deleted: r.deleted, createdAt: new Date(r.created_at).toISOString() });
const itemRow = (r) => r && {
  id: r.id, userId: r.user_id, username: r.username, favoriteTeam: r.favorite_team, type: r.type, title: r.title,
  payloadJson: r.payload_json, visibility: r.visibility, likesCount: r.likes_count, likedByUserIds: r.liked_by_user_ids || [], downsCount: r.downs_count || 0, parentId: r.parent_id || null,
  createdAt: new Date(r.created_at).toISOString(),
};

export async function createPgStore(url, { Pool } = {}) {
  if (!Pool) ({ default: { Pool } } = await import("pg"));
  const local = /@(localhost|127\.0\.0\.1)(:|\/)/.test(url) || /sslmode=disable/.test(url);
  // Supabase / Neon require TLS; their poolers use certificates Node can't always chain, so verify-less TLS
  // unless the URL asks for sslmode=verify-full.
  const pool = new Pool({ connectionString: url, max: 5, idleTimeoutMillis: 30000, keepAlive: true, connectionTimeoutMillis: 5000, ssl: local ? false : /verify-full/.test(url) ? { rejectUnauthorized: true } : { rejectUnauthorized: false } });
  pool.on("error", () => {});   // an idle client dropped by the DB is replaced on the next query; never crash the process
  const q = (text, params) => pool.query(text, params);
  const taken = (e) => { if (e.code === "23505") throw new TakenError(/email/.test(e.constraint || "") ? "email" : "username"); throw e; };
  return {
    kind: "postgres",
    pool,
    async init() { await q(SCHEMA); await this.purgeOrphans(); },
    /** Remove saved items / AI threads with no owner (pre-account data). The FKs keep new orphans from appearing. */
    async purgeOrphans() {
      const a = await q("DELETE FROM saved_items WHERE user_id IS NULL OR user_id NOT IN (SELECT id FROM users)");
      const b = await q("DELETE FROM ai_threads WHERE user_id IS NULL OR user_id NOT IN (SELECT id FROM users)");
      return { items: a.rowCount, threads: b.rowCount };
    },
    async listThreads(userId) {
      const { rows } = await q("SELECT id, title, messages_json, updated_at FROM ai_threads WHERE user_id = $1 ORDER BY updated_at DESC LIMIT 50", [userId]);
      return rows.map((r) => ({ id: r.id, userId, title: r.title, messages: r.messages_json, updatedAt: new Date(r.updated_at).getTime() }));
    },
    async upsertThread(userId, t) {
      // ON CONFLICT … WHERE: an id that belongs to another user is never overwritten (returns no row)
      const { rows } = await q(`INSERT INTO ai_threads (id, user_id, title, messages_json, updated_at) VALUES ($1, $2, $3, $4, to_timestamp($5 / 1000.0))
        ON CONFLICT (id) DO UPDATE SET title = EXCLUDED.title, messages_json = EXCLUDED.messages_json, updated_at = EXCLUDED.updated_at
        WHERE ai_threads.user_id = EXCLUDED.user_id RETURNING id`, [t.id, userId, t.title, JSON.stringify(t.messages), t.updatedAt || Date.now()]);
      if (!rows[0]) return null;
      await q("DELETE FROM ai_threads WHERE user_id = $1 AND id NOT IN (SELECT id FROM ai_threads WHERE user_id = $1 ORDER BY updated_at DESC LIMIT 50)", [userId]);
      return { ...t, userId };
    },
    async deleteThread(id, userId) { const r = await q("DELETE FROM ai_threads WHERE id = $1 AND user_id = $2", [id, userId]); return r.rowCount > 0; },
    async clearThreads(userId) { const r = await q("DELETE FROM ai_threads WHERE user_id = $1", [userId]); return r.rowCount; },
    async flushNow() {},
    async close() { await pool.end(); },
    async recordPick(seed, cell, playerId) {
      const { rows } = await q(`INSERT INTO grid_pick_counts (grid_seed, cell, player_id, count) VALUES ($1, $2, $3, 1)
        ON CONFLICT (grid_seed, cell, player_id) DO UPDATE SET count = grid_pick_counts.count + 1 RETURNING count`, [seed, cell, playerId]);
      const t = await q("SELECT COALESCE(SUM(count), 0)::int AS total FROM grid_pick_counts WHERE grid_seed = $1 AND cell = $2", [seed, cell]);
      return { count: rows[0].count, total: t.rows[0].total };
    },
    async pickCounts(seed) {
      const { rows } = await q("SELECT cell, player_id, count FROM grid_pick_counts WHERE grid_seed = $1", [seed]);
      const out = {}; for (const r of rows) (out[r.cell] ||= {})[r.player_id] = r.count; return out;
    },
    async addArcade({ userId, game, seed, score, result }) {
      const id = newId();
      await q("INSERT INTO arcade_history (id, user_id, game, seed, score, result_json) VALUES ($1, $2, $3, $4, $5, $6)", [id, userId || null, game, seed, score ?? null, JSON.stringify(result || {})]);
      return { id, userId, game, seed, score, result };
    },
    async arcadeFor(userId, game) {
      const { rows } = await q("SELECT * FROM arcade_history WHERE user_id = $1 AND game = $2 ORDER BY created_at DESC LIMIT 500", [userId, game]);
      return rows.map((r) => ({ id: r.id, userId: r.user_id, game: r.game, seed: r.seed, score: r.score, result: r.result_json, createdAt: new Date(r.created_at).toISOString() }));
    },
    async leaderboard(game, seed, { limit = 20, order = "desc" } = {}) {
      const { rows } = await q(`SELECT u.username, ${order === "asc" ? "MIN" : "MAX"}(a.score) AS score, MIN(a.created_at) AS created_at FROM arcade_history a JOIN users u ON u.id = a.user_id
        WHERE a.game = $1 AND a.seed = $2 AND a.score IS NOT NULL GROUP BY u.username ORDER BY score ${order === "asc" ? "ASC" : "DESC"} LIMIT $3`, [game, seed, limit]);
      return rows.map((r) => ({ username: r.username, score: r.score, createdAt: new Date(r.created_at).toISOString() }));
    },
    /** Mirror the historical player facts into Postgres (only when the build changed). Returns rows written. */
    async seedPlayers(players, builtAt) {
      const { rows } = await q("SELECT COUNT(*)::int AS n, MAX(updated_at) AS at FROM nba_players");
      if (rows[0].n === players.length && rows[0].at && new Date(rows[0].at) >= new Date(builtAt)) return 0;
      for (let i = 0; i < players.length; i += 500) {
        const chunk = players.slice(i, i + 500), vals = [], args = [];
        chunk.forEach((p, j) => { vals.push(`($${j * 5 + 1}, $${j * 5 + 2}, $${j * 5 + 3}, $${j * 5 + 4}, $${j * 5 + 5})`); args.push(p.id, p.n, p.f, p.t, JSON.stringify(p)); });
        await q(`INSERT INTO nba_players (id, name, from_year, to_year, facts) VALUES ${vals.join(",")}
          ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, from_year = EXCLUDED.from_year, to_year = EXCLUDED.to_year, facts = EXCLUDED.facts, updated_at = now()`, args);
      }
      return players.length;
    },
    async createUser({ username, email, passwordHash, favoriteTeam = null, displayName = "", avatarUrl = null, googleSub = null }) {
      try {
        const { rows } = await q("INSERT INTO users (id, username, email, password_hash, favorite_team, display_name, avatar_url, google_sub) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *",
          [newId(), username, lower(email), passwordHash, favoriteTeam, displayName || "", avatarUrl, googleSub]);
        return userRow(rows[0]);
      } catch (e) { return taken(e); }
    },
    async findUserByLogin(login) {
      const k = lower(login).replace(/^@/, "");
      const { rows } = await q("SELECT * FROM users WHERE lower(username) = $1 OR lower(email) = $1 LIMIT 1", [k]);
      return userRow(rows[0]) || null;
    },
    async getUser(id) { const { rows } = await q("SELECT * FROM users WHERE id = $1", [id]); return userRow(rows[0]) || null; },
    async findUserByGoogle(sub) { const { rows } = await q("SELECT * FROM users WHERE google_sub = $1", [sub]); return userRow(rows[0]) || null; },
    async findUserByEmail(email) { const { rows } = await q("SELECT * FROM users WHERE lower(email) = $1", [lower(email)]); return userRow(rows[0]) || null; },
    async findUserByName(name) { const { rows } = await q("SELECT * FROM users WHERE lower(username) = $1", [lower(String(name).replace(/^@/, ""))]); return userRow(rows[0]) || null; },
    async updateUser(id, patch) {
      const sets = [], vals = [id];
      if ("displayName" in patch) { vals.push(patch.displayName); sets.push(`display_name = $${vals.length}`); }
      if ("avatarUrl" in patch) { vals.push(patch.avatarUrl); sets.push(`avatar_url = $${vals.length}`); }
      if ("googleSub" in patch) { vals.push(patch.googleSub); sets.push(`google_sub = $${vals.length}`); }
      if ("username" in patch) { vals.push(patch.username); sets.push(`username = $${vals.length}`); }
      if ("favoriteTeam" in patch) { vals.push(patch.favoriteTeam); sets.push(`favorite_team = $${vals.length}`); }
      if ("bio" in patch) { vals.push(patch.bio); sets.push(`bio = $${vals.length}`); }
      if (!sets.length) return this.getUser(id);
      let rows;
      try { ({ rows } = await q(`UPDATE users SET ${sets.join(", ")} WHERE id = $1 RETURNING *`, vals)); } catch (e) { return taken(e); }
      if ("username" in patch) { await q("UPDATE saved_items SET username = $2 WHERE user_id = $1", [id, patch.username]); await q("UPDATE comments SET username = $2 WHERE user_id = $1", [id, patch.username]); }
      if ("favoriteTeam" in patch) await q("UPDATE saved_items SET favorite_team = $2 WHERE user_id = $1", [id, patch.favoriteTeam]);
      return userRow(rows[0]) || null;
    },
    async createItem(it) {
      const { rows } = await q(
        "INSERT INTO saved_items (id, user_id, username, favorite_team, type, title, payload_json, visibility, parent_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *",
        [newId(), it.userId, it.username, it.favoriteTeam || null, it.type, it.title || "", JSON.stringify(it.payloadJson), it.visibility, it.parentId || null]);
      return itemRow(rows[0]);
    },
    async getItem(id) { const { rows } = await q("SELECT * FROM saved_items WHERE id = $1", [id]); return itemRow(rows[0]) || null; },
    async listItems({ userId, visibility = null, limit = 100 }) {
      const { rows } = await q(`SELECT * FROM saved_items WHERE user_id = $1 ${visibility ? "AND visibility = $3" : ""} ORDER BY created_at DESC LIMIT $2`, visibility ? [userId, limit, visibility] : [userId, limit]);
      return rows.map(itemRow);
    },
    async listFeed({ type = null, sort = "new", limit = 30, offset = 0 }) {
      const { rows } = await q(`SELECT * FROM saved_items WHERE visibility = 'public' ${type ? "AND type = $3" : ""}
        ORDER BY ${sort === "top" ? "likes_count DESC, created_at DESC" : "created_at DESC"} LIMIT $1 OFFSET $2`, type ? [limit, offset, type] : [limit, offset]);
      return rows.map(itemRow);
    },
    async updateItem(id, userId, patch) {
      const sets = [], vals = [id, userId];
      if (patch.visibility) { vals.push(patch.visibility); sets.push(`visibility = $${vals.length}`); }
      if (typeof patch.title === "string") { vals.push(patch.title); sets.push(`title = $${vals.length}`); }
      if (!sets.length) return null;
      const { rows } = await q(`UPDATE saved_items SET ${sets.join(", ")} WHERE id = $1 AND user_id = $2 RETURNING *`, vals);
      return itemRow(rows[0]) || null;
    },
    async deleteItem(id, userId) { const r = await q("DELETE FROM saved_items WHERE id = $1 AND user_id = $2", [id, userId]); return r.rowCount > 0; },
    async vote(id, userId, value) {
      const it = await this.getItem(id); if (!it || it.visibility !== "public") return null;
      if (value) await q("INSERT INTO item_votes (item_id, user_id, value) VALUES ($1,$2,$3) ON CONFLICT (item_id, user_id) DO UPDATE SET value = EXCLUDED.value", [id, userId, value]);
      else await q("DELETE FROM item_votes WHERE item_id = $1 AND user_id = $2", [id, userId]);
      const { rows } = await q(`UPDATE saved_items s SET
          likes_count = (SELECT count(*) FROM item_votes v WHERE v.item_id = s.id AND v.value = 1),
          downs_count = (SELECT count(*) FROM item_votes v WHERE v.item_id = s.id AND v.value = -1),
          liked_by_user_ids = ARRAY(SELECT user_id FROM item_votes v WHERE v.item_id = s.id AND v.value = 1)
        WHERE id = $1 RETURNING likes_count, downs_count`, [id]);
      return { myVote: value, likesCount: rows[0].likes_count, downsCount: rows[0].downs_count };
    },
    async myVote(id, userId) { const { rows } = await q("SELECT value FROM item_votes WHERE item_id = $1 AND user_id = $2", [id, userId]); return rows[0]?.value || 0; },
    async myVotes(userId, ids) { if (!ids.length) return {}; const { rows } = await q("SELECT item_id, value FROM item_votes WHERE user_id = $1 AND item_id = ANY($2)", [userId, ids]); return Object.fromEntries(rows.map((r) => [r.item_id, r.value])); },
    async addComment({ target, parentId = null, userId, username, body }) {
      const { rows } = await q("INSERT INTO comments (id, target, parent_id, user_id, username, body) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *", [newId(), target, parentId, userId, username, body]);
      return commentRow(rows[0]);
    },
    async listComments(target, { limit = 300, since = null } = {}) {
      const { rows } = await q(`SELECT * FROM (SELECT * FROM comments WHERE target = $1 ${since ? "AND created_at > $3" : ""} ORDER BY created_at DESC LIMIT $2) t ORDER BY created_at`, since ? [target, limit, since] : [target, limit]);
      return rows.map(commentRow);
    },
    async commentCounts(targets) {
      if (!targets.length) return {};
      const { rows } = await q("SELECT target, count(*)::int AS n FROM comments WHERE target = ANY($1) AND NOT deleted GROUP BY target", [targets]);
      return Object.fromEntries(rows.map((r) => [r.target, r.n]));
    },
    async deleteComment(id, userId) { const r = await q("UPDATE comments SET deleted = true, body = '' WHERE id = $1 AND user_id = $2", [id, userId]); return r.rowCount > 0; },
    async recentCommentsBy(userId, sinceMs) { const { rows } = await q("SELECT * FROM comments WHERE user_id = $1 AND created_at > now() - ($2 || ' milliseconds')::interval", [userId, String(sinceMs)]); return rows.map(commentRow); },
    /** Upsert rumor rows (id = hash of headline + player); prune anything older than 30 days. */
    async saveRumors(rows) {
      for (const r of rows) await q(`INSERT INTO trade_rumors (id, player_id, player_name, team, interested, headline, source, url, published_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
        ON CONFLICT (id) DO UPDATE SET fetched_at = now(), interested = EXCLUDED.interested`, [r.id, r.playerId, r.playerName, r.team, r.interested || [], r.headline, r.source, r.url, r.publishedAt]);
      await q("DELETE FROM trade_rumors WHERE published_at < now() - interval '30 days'");
      return rows.length;
    },
    async deleteRumors(pairs) {
      let n = 0;
      for (const x of pairs) n += (await q("DELETE FROM trade_rumors WHERE player_id = $1 AND team = $2", [String(x.playerId), String(x.team)])).rowCount || 0;
      return n;
    },
    async listRumors({ days = 14, limit = 400 } = {}) {
      const { rows } = await q("SELECT * FROM trade_rumors WHERE published_at > now() - ($1 || ' days')::interval ORDER BY published_at DESC LIMIT $2", [String(days), limit]);
      return rows.map((r) => ({ id: r.id, playerId: r.player_id, playerName: r.player_name, team: r.team, interested: r.interested, headline: r.headline, source: r.source, url: r.url, publishedAt: new Date(r.published_at).toISOString() }));
    },
    async saveIntel(rows) {
      const fresh = [];
      for (const r of rows) {
        const { rowCount } = await q(`INSERT INTO news_intel (id, url, source, kind, title, summary, published_at) VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (id) DO NOTHING`,
          [r.id, r.url, r.source, r.kind, r.title, r.summary || "", r.publishedAt]);
        if (rowCount) fresh.push(r);
      }
      await q("DELETE FROM news_intel WHERE published_at < now() - interval '60 days'");
      return fresh;
    },
    async unprocessedIntel(limit = 10) {
      const { rows } = await q("SELECT * FROM news_intel WHERE processed_at IS NULL AND kind IS NOT NULL ORDER BY published_at DESC LIMIT $1", [limit]);
      return rows.map(intelRow);
    },
    async setIntelExtraction(id, extraction) { await q("UPDATE news_intel SET extraction = $2, processed_at = now() WHERE id = $1", [id, JSON.stringify(extraction)]); },
    async listIntel({ kind = null, days = 30, limit = 50 } = {}) {
      const { rows } = await q(`SELECT * FROM news_intel WHERE published_at > now() - ($1 || ' days')::interval ${kind ? "AND kind = $3" : ""} ORDER BY published_at DESC LIMIT $2`, kind ? [String(days), limit, kind] : [String(days), limit]);
      return rows.map(intelRow);
    },
    async getEdition(date) {
      const { rows } = await q("SELECT edition FROM daily_editions WHERE edition_date = $1", [date]);
      return rows[0]?.edition || null;
    },
    /** One active edition: the new one goes in and every older one is removed, in one transaction. */
    async putEdition(date, edition) {
      await q(`WITH gone AS (DELETE FROM daily_editions WHERE edition_date <> $1)
        INSERT INTO daily_editions (edition_date, edition) VALUES ($1, $2)
        ON CONFLICT (edition_date) DO UPDATE SET edition = EXCLUDED.edition, created_at = now()`, [date, JSON.stringify(edition)]);
      return true;
    },
    async activeEdition() {
      const { rows } = await q("SELECT edition FROM daily_editions ORDER BY edition_date DESC LIMIT 1");
      return rows[0]?.edition || null;
    },
    async claimSlate(date) {
      const { rows } = await q("INSERT INTO published_slates (slate_date) VALUES ($1) ON CONFLICT DO NOTHING RETURNING slate_date", [date]);
      return rows.length === 1;
    },
    async editionDates(limit = 14) {
      const { rows } = await q("SELECT edition_date FROM daily_editions ORDER BY edition_date DESC LIMIT $1", [limit]);
      return rows.map((r) => r.edition_date);
    },
    async getProspects(year) {
      const { rows } = await q("SELECT * FROM draft_prospects WHERE year = $1", [year]);
      return rows.map((r) => ({ id: r.id, name: r.name, baseRank: r.base_rank, consensusRank: r.consensus_rank != null ? Number(r.consensus_rank) : null, pickRange: r.pick_range, blurb: r.scouting_blurb, ranks: r.ranks, sources: r.sources, updatedAt: new Date(r.updated_at).toISOString() }));
    },
    async upsertProspects(year, rows) {
      for (const r of rows) await q(`INSERT INTO draft_prospects (year, id, name, base_rank, consensus_rank, pick_range, scouting_blurb, ranks, sources) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
        ON CONFLICT (year, id) DO UPDATE SET name = EXCLUDED.name, base_rank = COALESCE(EXCLUDED.base_rank, draft_prospects.base_rank), consensus_rank = COALESCE(EXCLUDED.consensus_rank, draft_prospects.consensus_rank),
          pick_range = COALESCE(EXCLUDED.pick_range, draft_prospects.pick_range), scouting_blurb = COALESCE(EXCLUDED.scouting_blurb, draft_prospects.scouting_blurb),
          ranks = EXCLUDED.ranks, sources = EXCLUDED.sources, updated_at = now()`,
        [year, r.id, r.name, r.baseRank ?? null, r.consensusRank ?? null, r.pickRange ?? null, r.blurb ?? null, JSON.stringify(r.ranks || {}), JSON.stringify(r.sources || [])]);
      return rows.length;
    },
    async exportAll() {
      const t = async (sql) => (await q(sql)).rows;
      return { users: await t("SELECT id, username, email, favorite_team, bio, display_name, avatar_url, google_sub, created_at FROM users"), items: await t("SELECT * FROM saved_items"),
        votes: await t("SELECT * FROM item_votes"), comments: await t("SELECT * FROM comments"), arcade: await t("SELECT * FROM arcade_history"), rumors: await t("SELECT * FROM trade_rumors"),
        intel: await t("SELECT * FROM news_intel"), prospects: await t("SELECT * FROM draft_prospects") };
    },
    async toggleLike(id, userId) {
      // single statement: add or remove the id atomically, keep the count in step
      const { rows } = await q(`UPDATE saved_items SET
          liked_by_user_ids = CASE WHEN $2 = ANY(liked_by_user_ids) THEN array_remove(liked_by_user_ids, $2) ELSE array_append(liked_by_user_ids, $2) END,
          likes_count = CASE WHEN $2 = ANY(liked_by_user_ids) THEN likes_count - 1 ELSE likes_count + 1 END
        WHERE id = $1 AND visibility = 'public' RETURNING likes_count, $2 = ANY(liked_by_user_ids) AS liked`, [id, userId]);
      return rows[0] ? { liked: rows[0].liked, likesCount: rows[0].likes_count } : null;
    },
    async counts(userId) {
      const { rows } = await q("SELECT visibility, count(*)::int AS n FROM saved_items WHERE user_id = $1 GROUP BY visibility", [userId]);
      const m = Object.fromEntries(rows.map((r) => [r.visibility, r.n]));
      return { public: m.public || 0, private: m.private || 0 };
    },
  };
}

/** Pick the adapter from the environment. */
export async function openStore({ url = process.env.DATABASE_URL, file } = {}) {
  if (url) {
    // Log where the database is (host and kind only, never credentials) so a wrong DATABASE_URL is easy to spot in the logs.
    try { const h = new URL(url).hostname; console.log(`[accounts] database host: ${h} (${/^dpg-[a-z0-9]+-a$/.test(h) ? "Render internal" : /render\.com$/.test(h) ? "Render external" : "outside Render"})`); } catch { console.log("[accounts] DATABASE_URL is not a valid URL"); }
    const s = await createPgStore(url); await s.init(); return s;
  }
  const s = createJsonStore(file); await s.init(); return s;
}
