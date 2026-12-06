import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { clean } from "../service/moderation.js";
import { googleConfig, googleStart, googleFinish, makeHandle } from "../service/google-auth.js";
import { generateTrade, toTrade, tradeLocks } from "../service/ai-trade.js";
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

test("AI trades: invented players and over-the-limit deals are fed back; only a CBA-legal deal is returned", async () => {
  const cba = JSON.parse(readFileSync(new URL("../salaries_2026_27.json", import.meta.url), "utf8")).cba;
  const ctx = [
    { code: "SAC", name: "Kings", payroll: 160, tier: "under", holdings: {}, picks: [{ year: 2028, round: 2, origin: "SAC" }], players: [{ id: "1", name: "Star Big", salary: 40 }, { id: "2", name: "Locked Guy", salary: 5, locked: "signed 2026-07-08" }] },
    { code: "MIL", name: "Bucks", payroll: 190, tier: "over", holdings: {}, picks: [{ year: 2029, round: 2, origin: "MIL" }], players: [{ id: "3", name: "Vet A", salary: 20 }, { id: "4", name: "Vet B", salary: 15 }, { id: "5", name: "Min Guy", salary: 2 }] },
  ];
  assert.match(toTrade({ moves: [{ type: "player", id: "99", from: "SAC", to: "MIL" }] }, ctx).errors[0], /not on SAC's current roster/);
  assert.match(toTrade({ moves: [{ type: "player", id: "2", from: "SAC", to: "MIL" }] }, ctx).errors[0], /trade-restricted/);
  const replies = [
    JSON.stringify({ moves: [{ type: "player", id: "1", from: "SAC", to: "MIL" }, { type: "player", id: "5", from: "MIL", to: "SAC" }], summary: "too much salary" }),
    JSON.stringify({ moves: [{ type: "player", id: "1", from: "SAC", to: "MIL" }, { type: "player", id: "3", from: "MIL", to: "SAC" }, { type: "player", id: "4", from: "MIL", to: "SAC" }], summary: "Bucks consolidate" }),
  ];
  const prompts = [];
  const out = await generateTrade({ ctx, focus: { id: "1", name: "Star Big", team: "SAC" }, cba, ask: async (p) => { prompts.push(p); return replies.shift(); } });
  assert.equal(out.ok, true);
  assert.equal(out.attempts.length, 2);
  assert.match(prompts[1], /FAILED the CBA check/);
  assert.match(out.link, /^index\.html\?trade=/);
  const fail = await generateTrade({ ctx, cba, maxRetries: 1, ask: async () => "not json" });
  assert.equal(fail.ok, false);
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

test("AI trades: archetype rules are enforced inside the retry loop (blockbuster needs 2+ firsts)", async () => {
  const { ARCHETYPES } = await import("../service/ai-trade.js");
  const cba = JSON.parse(readFileSync(new URL("../salaries_2026_27.json", import.meta.url), "utf8")).cba;
  const ctx = [
    { code: "SAC", name: "Kings", payroll: 160, tier: "under", holdings: {}, picks: [], players: [{ id: "1", name: "Star Big", salary: 40 }] },
    { code: "MIL", name: "Bucks", payroll: 190, tier: "over", holdings: {}, picks: [{ year: 2028, round: 1, origin: "MIL" }, { year: 2031, round: 1, origin: "MIL" }], players: [{ id: "3", name: "Vet A", salary: 20 }, { id: "4", name: "Vet B", salary: 15 }] },
  ];
  const base = [{ type: "player", id: "1", from: "SAC", to: "MIL" }, { type: "player", id: "3", from: "MIL", to: "SAC" }, { type: "player", id: "4", from: "MIL", to: "SAC" }];
  const replies = [
    JSON.stringify({ moves: base, summary: "legal but no picks" }),
    JSON.stringify({ moves: [...base, { type: "pick", year: 2028, round: 1, origin: "MIL", from: "MIL", to: "SAC" }, { type: "pick", year: 2031, round: 1, origin: "MIL", from: "MIL", to: "SAC" }], summary: "Kings get two firsts" }),
  ];
  const prompts = [];
  const out = await generateTrade({ ctx, focus: { id: "1", name: "Star Big", team: "SAC" }, cba, archetype: "blockbuster", ask: async (p) => { prompts.push(p); return replies.shift(); } });
  assert.equal(out.ok, true, JSON.stringify(out.attempts));
  assert.equal(out.attempts.length, 2);
  assert.match(out.attempts[0].reasons[0], /at least two first-round picks/);
  assert.match(prompts[0], /ARCHETYPE: star blockbuster/);
  assert.equal(out.archetype.label, "Star Blockbuster");
  // role-player upgrades cap firsts at one; salary dumps need a $5M+ net shed; multi-team needs every team active
  const t2 = { teams: [{ abbr: "A", sends: [{ kind: "pick", round: 1 }, { kind: "pick", round: 1 }], receives: [{ kind: "player" }] }, { abbr: "B", sends: [{ kind: "player" }], receives: [] }] };
  assert.equal(ARCHETYPES.role.check(t2).length, 1);
  assert.equal(ARCHETYPES.dump.check(t2, { teams: [{ out: 12, inc: 3 }] }).length, 0);
  assert.equal(ARCHETYPES.dump.check(t2, { teams: [{ out: 12, inc: 10 }] }).length, 1);
  assert.match(ARCHETYPES.multi.check(t2)[0], /B doesn't/);
});

test("AI trades: partners follow the archetype (contenders, cap room, rumored suitors, 3–4 teams)", async () => {
  const { pickPartners } = await import("../service/ai-trade.js");
  const codes = new Set(["SAC", "OKC", "BOS", "UTA", "WAS", "DET"]);
  const pay = { SAC: 170, OKC: 160, BOS: 195, UTA: 120, WAS: 125, DET: 150 };
  const ctxOf = (c) => ({ payroll: pay[c], picks: [] });
  const wins = new Map([["OKC", 0.85], ["BOS", 0.8], ["DET", 0.6], ["UTA", 0.2], ["WAS", 0.15]]);
  const first = () => 0;
  assert.deepEqual(pickPartners({ teamA: "SAC", archetype: "role", codes, ctxOf, wins, rand: first }), ["OKC"]);
  assert.deepEqual(pickPartners({ teamA: "SAC", archetype: "dump", codes, ctxOf, wins, rand: first }), ["UTA"]);
  assert.deepEqual(pickPartners({ teamA: "SAC", archetype: "dump", rumored: ["BOS"], codes, ctxOf, wins, rand: first }), ["BOS"]);
  assert.deepEqual(pickPartners({ teamA: "SAC", archetype: "role", explicit: ["DET"], codes, ctxOf, wins }), ["DET"]);
  assert.equal(pickPartners({ teamA: "SAC", archetype: "multi", codes, ctxOf, wins, size: 3 }).length, 2);
  assert.equal(pickPartners({ teamA: "SAC", archetype: "multi", codes, ctxOf, wins, size: 4 }).length, 3);
  assert.ok(!pickPartners({ teamA: "SAC", archetype: "multi", codes, ctxOf, wins, size: 4 }).includes("SAC"));
  const ctx2 = (c) => ({ ...ctxOf(c), tier: c === "OKC" ? "apron2" : "over" });
  assert.deepEqual(pickPartners({ teamA: "SAC", archetype: "role", codes, ctxOf: ctx2, wins, rand: first }), ["BOS"]);      // best record, but over the 2nd apron → skipped
  assert.deepEqual(pickPartners({ teamA: "SAC", archetype: "role", explicit: ["OKC"], codes, ctxOf: ctx2, wins }), ["OKC"]); // unless the user picks them
});

test("AI trades: a summary naming a player who isn't in the deal is replaced by the deal itself", async () => {
  const { checkedSummary } = await import("../service/ai-trade.js");
  const ctx = [{ players: [{ name: "Naz Reid" }, { name: "Myles Turner" }] }, { players: [{ name: "Kyle Kuzma" }] }];
  const v = { teams: [{ abbr: "CHA", sends: [{ kind: "player", name: "Naz Reid" }], receives: [{ kind: "player", name: "Kyle Kuzma" }] }, { abbr: "MIL", sends: [{ kind: "player", name: "Kyle Kuzma" }], receives: [{ kind: "player", name: "Naz Reid" }] }] };
  assert.equal(checkedSummary("Charlotte adds Kyle Kuzma; Milwaukee gets Naz Reid.", ctx, v), "Charlotte adds Kyle Kuzma; Milwaukee gets Naz Reid.");
  assert.equal(checkedSummary("Charlotte lands Myles Turner.", ctx, v), "CHA gets Kyle Kuzma; MIL gets Naz Reid.");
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
