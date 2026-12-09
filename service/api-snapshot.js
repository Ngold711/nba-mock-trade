// Persistent copy of the API response cache, so a restart (a Render free-plan wake-up, a deploy) starts with the last
// good responses instead of an empty cache. Stored in Postgres (table api_cache) when DATABASE_URL is set, else in a
// gzipped JSON file. Entries are restored as *stale*: they are served at once and revalidated in the background.
import { gzipSync, gunzipSync } from "node:zlib";

const MAX_BODY = 4 * 1024 * 1024;          // skip anything bigger (raw JSON bytes)
const MAX_ENTRIES = 400;
const MAX_AGE_MS = 3 * 24 * 3600e3;        // older than 3 days is not worth showing, even as a placeholder

const SCHEMA = `CREATE TABLE IF NOT EXISTS api_cache (
  key TEXT PRIMARY KEY,
  saved_at BIGINT NOT NULL,
  ttl_ms INTEGER NOT NULL,
  body BYTEA NOT NULL
)`;

/**
 * pool: a pg Pool (or null). file: path/URL for the file fallback. io: node:fs/promises (injectable for tests).
 * Returns { load(): [{ key, at, ttl, body, gz }], save(entries) } where body/gz are Buffers.
 */
export function createApiSnapshot({ pool = null, file = null, io = null, now = () => Date.now() } = {}) {
  const fresh = (at) => now() - at < MAX_AGE_MS;
  const pick = (entries) => entries.filter((e) => e.body && e.body.length <= MAX_BODY && fresh(e.at))
    .sort((a, b) => b.at - a.at).slice(0, MAX_ENTRIES);
  const unpack = (key, at, ttl, gz) => { const body = gunzipSync(gz); return { key, at: Number(at), ttl: Number(ttl), body, gz: body.length > 1024 ? gz : null }; };

  if (pool) {
    let ready = null;
    const init = () => (ready ||= pool.query(SCHEMA).catch((e) => { ready = null; throw e; }));
    return {
      kind: "postgres",
      async load() {
        await init();
        const { rows } = await pool.query("SELECT key, saved_at, ttl_ms, body FROM api_cache WHERE saved_at > $1 ORDER BY saved_at DESC LIMIT $2", [now() - MAX_AGE_MS, MAX_ENTRIES]);
        return rows.map((r) => unpack(r.key, r.saved_at, r.ttl_ms, r.body));
      },
      async save(entries) {
        const list = pick(entries); if (!list.length) return 0;
        await init();
        // one multi-row upsert per 25 entries keeps each statement small
        for (let i = 0; i < list.length; i += 25) {
          const chunk = list.slice(i, i + 25), vals = [], params = [];
          chunk.forEach((e, j) => { vals.push(`($${j * 4 + 1}, $${j * 4 + 2}, $${j * 4 + 3}, $${j * 4 + 4})`); params.push(e.key, e.at, e.ttl, e.gz || gzipSync(e.body)); });
          await pool.query(`INSERT INTO api_cache (key, saved_at, ttl_ms, body) VALUES ${vals.join(", ")}
            ON CONFLICT (key) DO UPDATE SET saved_at = EXCLUDED.saved_at, ttl_ms = EXCLUDED.ttl_ms, body = EXCLUDED.body`, params);
        }
        await pool.query("DELETE FROM api_cache WHERE saved_at < $1", [now() - MAX_AGE_MS]).catch(() => {});
        return list.length;
      },
    };
  }
  return {
    kind: "file",
    async load() {
      const raw = await io.readFile(file).catch(() => null); if (!raw) return [];
      return JSON.parse(gunzipSync(raw).toString("utf8")).filter((e) => fresh(e.at)).map((e) => unpack(e.key, e.at, e.ttl, Buffer.from(e.gz, "base64")));
    },
    async save(entries) {
      // the file holds the whole cache, so merge with what is already there
      const prev = await this.load().catch(() => []);
      const byKey = new Map(prev.map((e) => [e.key, e]));
      for (const e of entries) byKey.set(e.key, e);
      const list = pick([...byKey.values()]);
      const out = list.map((e) => ({ key: e.key, at: e.at, ttl: e.ttl, gz: (e.gz || gzipSync(e.body)).toString("base64") }));
      await io.writeFile(file, gzipSync(Buffer.from(JSON.stringify(out))));
      return list.length;
    },
  };
}
