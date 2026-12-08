import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { clean } from "../service/moderation.js";
import { googleConfig, googleStart, googleFinish, makeHandle } from "../service/google-auth.js";
import { toTrade, tradeLocks, featuredTrade, FEATURED_TRADE } from "../service/trade-context.js";
import { createJsonStore, publicItem } from "../service/accounts-store.js";

test("moderation: masks profanity, blocks spam and repeats, keeps normal talk", () => {
  assert.deepEqual(clean("Great trade for Boston"), { ok: true, text: "Great trade for Boston" });
  assert.equal(clean("that's shit").text, "that's s***");
  assert.equal(clean("go to www.a.com and www.b.com").ok, false);
  assert.equal(clean("!!!!!!!!!!!!!!!!!!").ok, false);
  assert.equal(clean("same take", { recent: ["Same take!"] }).ok, false);
  assert.equal(clean("x".repeat(600)).ok, false);
  assert.equal(clean("   ").ok, false);
});

test("Google sign-in: config gate, state check, code exchange, unique handle", async () => {
  assert.equal(googleConfig({}), null, "falls back when env vars are missing");
  const cfg = googleConfig({ GOOGLE_CLIENT_ID: "cid", GOOGLE_CLIENT_SECRET: "sec", APP_URL: "https://nba-mock-trade.onrender.com/" });
  assert.equal(cfg.redirect, "https://nba-mock-trade.onrender.com/api/auth/google/callback");
  const s = googleStart(cfg, "/arcade.html");
  assert.match(s.url, /^https:\/\/accounts\.google\.com\/o\/oauth2\/v2\/auth\?/);
  assert.match(s.url, /redirect_uri=https%3A%2F%2Fnba-mock-trade\.onrender\.com%2Fapi%2Fauth%2Fgoogle%2Fcallback/);
  assert.match(s.cookie, /HttpOnly/);
  assert.equal(googleStart(cfg, "//evil.com").cookie.includes("evil"), false, "no open redirect");
  const cookieValue = decodeURIComponent(s.cookie.split(";")[0].split("=")[1]);
  const fake = async (url, opts) => ({ ok: true, json: async () => (url.includes("token") ? (assert.match(String(opts.body), /client_secret=sec/), { access_token: "at" }) : { sub: "g123", email: "Fan@Gmail.com", email_verified: true, name: "Jalen Fan", picture: "https://lh3.googleusercontent.com/x" }) });
  const got = await googleFinish(cfg, { code: "c", state: s.state, cookieValue: encodeURIComponent(cookieValue) }, fake);
  assert.deepEqual([got.profile.sub, got.profile.email, got.next], ["g123", "fan@gmail.com", "/arcade.html"]);
  await assert.rejects(googleFinish(cfg, { code: "c", state: "forged", cookieValue: encodeURIComponent(cookieValue) }, fake), /state/);
  const taken = new Set(["jalenfan", "jalenfan2"]);
  assert.equal(await makeHandle(got.profile, async (h) => taken.has(h)), "jalenfan3");
});

test("trade locks: offseason signings until Dec 15, recent trades for 60 days", () => {
  const now = new Date("2026-12-05T12:00:00Z");
  const locks = tradeLocks([
    { date: "2026-07-10T00:00Z", description: "Signed G Pat Guard to a 3-year contract.", category: "move" },
    { date: "2026-11-20T00:00Z", description: "Acquired F Fresh Face from the Hawks.", category: "move" },
    { date: "2026-08-01T00:00Z", description: "Signed G Two Way to a two-way contract.", category: "move" },
    { date: "2026-11-30T00:00Z", description: "Rumor: Signed? Not Real might be traded", category: "rumor" },
  ], now);
  assert.match(locks.get("pat guard").reason, /tradable 2026-12-15/);
  assert.ok(locks.get("fresh face"));
  assert.equal(locks.get("two way"), undefined);
  assert.equal(locks.size, 2);
});

test("votes + comments (JSON store): up/down counts, nested replies, soft delete, no voter ids leak", async () => {
  const s = createJsonStore(join(mkdtempSync(join(tmpdir(), "soc-")), "a.json")); await s.init();
  const a = await s.createUser({ username: "aa", email: "a@x.co", passwordHash: "h" }), b = await s.createUser({ username: "bb", email: "b@x.co", passwordHash: "h" });
  const it = await s.createItem({ userId: a.id, username: "aa", type: "trade", title: "t", payloadJson: {}, visibility: "public" });
  await s.vote(it.id, a.id, 1); const r = await s.vote(it.id, b.id, -1);
  assert.deepEqual(r, { myVote: -1, likesCount: 1, downsCount: 1 });
  assert.deepEqual(await s.myVotes(b.id, [it.id]), { [it.id]: -1 });
  assert.equal("votes" in publicItem(await s.getItem(it.id)), false);
  const c1 = await s.addComment({ target: `item:${it.id}`, userId: a.id, username: "aa", body: "first" });
  await s.addComment({ target: `item:${it.id}`, parentId: c1.id, userId: b.id, username: "bb", body: "reply" });
  assert.deepEqual((await s.listComments(`item:${it.id}`)).map((c) => [c.username, c.parentId === c1.id]), [["aa", false], ["bb", true]]);
  assert.equal(await s.deleteComment(c1.id, b.id), false, "only the author deletes");
  assert.equal(await s.deleteComment(c1.id, a.id), true);
  assert.deepEqual(await s.commentCounts([`item:${it.id}`]), { [`item:${it.id}`]: 1 });
  await s.updateUser(a.id, { username: "aa2", displayName: "A Two" });
  assert.equal((await s.listComments(`item:${it.id}`))[0].username, "aa2", "handle change follows comments");
});

test("Google config strips whitespace, newlines and trailing slashes from APP_URL and credentials", async () => {
  const { googleConfig } = await import("../service/google-auth.js");
  const cfg = googleConfig({ GOOGLE_CLIENT_ID: "  cid.apps.googleusercontent.com\n", GOOGLE_CLIENT_SECRET: "sec\r\n", APP_URL: " https://nba-mock-trade.onrender.com/\n" });
  assert.equal(cfg.id, "cid.apps.googleusercontent.com"); assert.equal(cfg.secret, "sec");
  assert.equal(cfg.redirect, "https://nba-mock-trade.onrender.com/api/auth/google/callback");
  const { googleStart } = await import("../service/google-auth.js");
  assert.doesNotMatch(googleStart(cfg).url, /%0A|%0D|%20/);
  assert.equal(googleConfig({ GOOGLE_CLIENT_ID: " \n", GOOGLE_CLIENT_SECRET: "x", APP_URL: "https://a.b" }), null, "blank after trimming = off");
});

test("GM Lab cover: the Davis deal is checked, never assumed legal", () => {
  const cba = { salaryCap: 165, taxLine: 201, firstApron: 209, secondApron: 222, minimumTeamSalary: 148.5, matching: { smallMax: 9.1, smallPct: 2, midMax: 35.3, midAdd: 9.1, largePct: 1.25, cushion: 0.25 } };
  const team = (code, payroll, players) => ({ code, payroll, players, picks: [], holdings: {} });
  const WAS = team("WAS", 199, [{ id: "6583", name: "Anthony Davis", pos: "F", salary: 58.46 }]);
  const ATL = (payroll) => team("ATL", payroll, [{ id: "2490149", name: "CJ McCollum", pos: "G", salary: 21 }, { id: "4397020", name: "Luguentz Dort", pos: "G", salary: 18.22 }, { id: "4431680", name: "Onyeka Okongwu", pos: "C", salary: 16.12 }]);
  const ok = featuredTrade((c) => (c === "WAS" ? WAS : ATL(193.35)), cba);
  assert.equal(ok.legal, true, ok.reasons.join(" "));
  assert.deepEqual(ok.teams.find((t) => t.abbr === "WAS").receives.map((x) => x.name || x.label), ["CJ McCollum", "Luguentz Dort", "Onyeka Okongwu", "2030 1st-Round Pick (via ATL)"]);
  assert.deepEqual(ok.teams.find((t) => t.abbr === "ATL").receives.map((x) => x.name), ["Anthony Davis"]);
  assert.equal(ok.pickVerified, false);
  const apron = featuredTrade((c) => (c === "WAS" ? WAS : ATL(230)), cba);
  assert.equal(apron.legal, false); assert.match(apron.reasons.join(" "), /aggregate/i);
  const gone = featuredTrade((c) => (c === "WAS" ? team("WAS", 150, []) : ATL(193.35)), cba);
  assert.equal(gone.legal, false); assert.deepEqual(gone.missing, ["6583"]);
  assert.equal(FEATURED_TRADE.source, "Bleacher Report");
});
