// News archive: every transaction, rumor and injury update of the season, kept and de-duplicated.
//
// Sources (all public ESPN feeds unless noted):
//   - ESPN's transaction log (the whole league year: trades, signings, waivers, G League moves, hires, fires…)
//   - ESPN NBA headlines ("Sources: …" breaking moves arrive here hours or days before the log)
//   - ESPN's per-player news feed (Rotowire blurbs: injury updates, completed moves, trade talk)
//   - the current ESPN injury report
//   - optional RSS rumor feeds (Google News search, HoopsHype, Shams…) when reachable
// A reported move ("Sources: X acquiring Y") stays in Transactions, labelled "Reported", until the official log
// row for it arrives; then only the official row is shown. Items are never dropped for age within the season.

import { transactionKind } from "./transactions.js";

const NICK = [["Trail Blazers", "POR"], ["Blazers", "POR"], ["Timberwolves", "MIN"], ["Wolves", "MIN"], ["76ers", "PHI"], ["Sixers", "PHI"], ["Cavaliers", "CLE"], ["Cavs", "CLE"],
  ["Mavericks", "DAL"], ["Mavs", "DAL"], ["Hawks", "ATL"], ["Celtics", "BOS"], ["Nets", "BKN"], ["Hornets", "CHA"], ["Bulls", "CHI"], ["Nuggets", "DEN"], ["Pistons", "DET"],
  ["Warriors", "GS"], ["Rockets", "HOU"], ["Pacers", "IND"], ["Clippers", "LAC"], ["Lakers", "LAL"], ["Grizzlies", "MEM"], ["Heat", "MIA"], ["Bucks", "MIL"], ["Pelicans", "NO"],
  ["Knicks", "NY"], ["Thunder", "OKC"], ["Magic", "ORL"], ["Suns", "PHX"], ["Kings", "SAC"], ["Spurs", "SA"], ["Raptors", "TOR"], ["Jazz", "UTAH"], ["Wizards", "WSH"]];
export const teamsInText = (text) => [...new Set(NICK.map(([n, a]) => { const m = new RegExp(`\\b${n}\\b`).exec(text || ""); return m ? [m.index, a] : null; }).filter(Boolean).sort((x, y) => x[0] - y[0]).map((x) => x[1]))];
export const teamInText = (text) => { const hit = NICK.find(([n]) => new RegExp(`\\b${n}\\b`).test(text || "")); return hit ? hit[1] : ""; };

/** July 1 of the current league year (the offseason's signings and trades count toward the season). */
export function seasonStart(now = new Date()) {
  const y = now.getUTCMonth() >= 6 ? now.getUTCFullYear() : now.getUTCFullYear() - 1;
  return `${y}-07-01T00:00:00Z`;
}

const hash = (s) => { let h = 2166136261; for (const c of String(s)) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); };
const clean = (s) => String(s || "").replace(/\s+/g, " ").trim();
const iso = (t) => { const n = typeof t === "number" ? t : Date.parse(t || ""); return Number.isFinite(n) ? new Date(n).toISOString().replace(/\.\d+Z$/, "Z") : ""; };
const teamRef = (abbr, teams = {}) => {
  if (!abbr || abbr === "NBA") return { abbr: "NBA", name: "NBA", logo: null };
  const t = teams[abbr] || {};
  return { abbr, name: t.displayName || t.name || abbr, logo: t.logo || `https://a.espncdn.com/i/teamlogos/nba/500/${abbr.toLowerCase()}.png` };
};

/* ---------------- Player-news blurbs (ESPN / Rotowire) ---------------- */
const STAT_LINE_RE = /\b\d+ (points?|rebounds?|assists?|steals?|blocks?)\b|\(\d+-\d+ FG/i;
const LINEUP_RE = /\b(will start|is starting|starting lineup|start(s|ed)? (on|at|in)|come off the bench|coming off the bench|bench role|move to the bench|joins? the starting|in the starting five|will remain in the starting)\b/i;
const MOVE_BLURB_RE = /\b(was traded|were traded|has been traded|got traded|traded (from|to)|was dealt|were dealt|has been dealt|was acquired|has been acquired|signed|has signed|re-signed|signs|inked|agreed (to|on)|has agreed|was waived|has been waived|were waived|waived|was released|has been released|released by|claimed off waivers|was claimed|assigned to|recalled|was recalled|transferred|converted|was suspended|has been suspended|suspended for|extension|exercised|declined (his|the|a)|picked up (his|the)|hired|fired|named (head|interim)|parted ways)\b/i;
const SPEC_RE = /\b(could|would|might|may|likely|expected to|plans? to|in talks|talks with|discuss(es|ed|ing)?|interest(ed)? in|drawing interest|linked|shopping|available|on the block|open to|explor(e|es|ing)|consider(s|ed|ing)?|pursu(e|es|ing)|target(s|ing|ed)?|monitor(ing)?|nearing|close to|wants? to|seek(s|ing)?|request(s|ed)? a trade|trade request|rumou?r(s|ed)?|candidate|frontrunner|eye(s|ing)|inquir\w*|market for|could be moved|trade chip|suitors?)\b/i;
const TRADE_CTX_RE = /\b(trade|traded|deal|dealt|free agen\w*|buyout|contract|extension|sign|suitors?|market)\b/i;
const INJ_WORD_RE = /\b(injur\w*|ruled out|questionable|doubtful|probable|out for|out indefinitely|won't play|will not play|will miss|is out|remain(s)? out|sidelined|sprain\w*|strain\w*|surgery|surgical|torn|fracture\w*|MRI|re-?evaluat\w*|illness|concussion|day-to-day|week-to-week|month-to-month|off the injury report|on the injury report|injury report|cleared|upgraded|downgraded|return(s|ed|ing)? (to|from)|will return|won't return|did not return|didn't return|exited|left .{0,30}(game|contest)|available (for|to play|against|vs)|will play|is available|managing|soreness|bruise|contusion|rest(ing)?\b|personal reasons|health and safety|suspension)\b/i;
const INJ_PAREN_RE = /^[A-Z][\w.'’ -]{1,40} \(([a-z][^)]{1,40})\)/;

/** Injury status from an update's wording. */
export function injuryStatus(text) {
  const t = String(text || "");
  if (/\bsurgery|surgical|undergo\b/i.test(t)) return "Surgery";
  if (/\b(isn't|is not|won't be|will not be|not) (available|active|cleared)\b|\bunavailable\b|\binactive\b/i.test(t)) return "Out";
  if (/\b(ruled out|won't play|will not play|will miss|is out|remain(s)? out|out for|out indefinitely|sidelined|won't return|did not return|didn't return|exited|left .{0,30}(game|contest)|isn't expected to play|not expected to play)\b/i.test(t)) return "Out";
  if (/\bdoubtful\b/i.test(t)) return "Doubtful";
  if (/\bquestionable|game-time decision\b/i.test(t)) return "Questionable";
  if (/\bprobable\b/i.test(t)) return "Probable";
  if (/\b(off the injury report|not (listed )?on the injury report|not listed on .{0,20}injury report|absent from .{0,20}injury report|cleared|will play|is available|available (for|to play|against|vs)|will return|return(s|ed)? to (action|the lineup|play)|upgraded to available|good to go|will suit up|active)\b/i.test(t)) return "Available";
  if (/\bday-to-day\b/i.test(t)) return "Day-To-Day";
  return "Update";
}

/**
 * Classify one player-news headline. Returns null for game stat lines, lineup notes and highlight videos.
 * → { tab: "move"|"rumor"|"injury", kind, status? }
 */
export function classifyBlurb(headline, type = "Rotowire") {
  const h = clean(headline);
  if (!h || /^media$/i.test(type)) return null;
  if (/^story$/i.test(type) || /^(headlinenews|blog|rumor)$/i.test(type)) {
    if (/\b(fantasy|betting|bets|odds|picks to make|DFS|parlay)\b/i.test(h)) return null;
    if (/\b(mock (trade|draft)|trade ideas?|trade (grades?|tracker|intel|buzz|targets?|deadline|rumou?rs?)|free agen\w*|buzz|intel|what we're hearing|rumou?rs?)\b/i.test(h) || (SPEC_RE.test(h) && TRADE_CTX_RE.test(h))) return { tab: "rumor", kind: "rumor" };
    return { tab: "rumor", kind: "news" };                          // other ESPN articles: reports & analysis
  }
  const spec = SPEC_RE.test(h);
  if (MOVE_BLURB_RE.test(h) && !spec && !/\bexpected\b|\bhopes?\b|\bif\b/i.test(h)) {
    const kind = /\btrade|dealt|acquired\b/i.test(h) ? "trade" : /\bwaived|released|claimed\b/i.test(h) ? "release"
      : /\bsuspend/i.test(h) ? "suspension" : /\bassigned|recalled|transferred\b/i.test(h) ? "assignment"
      : /\bextension|exercised|declined|picked up\b/i.test(h) ? "contract" : /\bhired|named (head|interim)\b/i.test(h) ? "hire"
      : /\bfired|parted ways\b/i.test(h) ? "fire" : "signing";
    return { tab: "move", kind: /\bagree(s|d)?\b|\b(is|are) (signing|trading|finalizing)\b/i.test(h) ? "agreed" : kind, moveKind: kind };
  }
  if (spec && TRADE_CTX_RE.test(h) && !INJ_PAREN_RE.test(h)) return { tab: "rumor", kind: "rumor" };
  const paren = INJ_PAREN_RE.exec(h);
  const injWords = INJ_WORD_RE.test(h);
  if (STAT_LINE_RE.test(h) && !/\b(injur\w*|sprain\w*|strain\w*|exited|left .{0,30}(game|contest)|did not return|didn't return|won't return)\b/i.test(h)) return null;
  if (paren && !/^(rest|coach'?s decision)$/i.test(paren[1]) ? true : injWords && !LINEUP_RE.test(h)) {
    if (LINEUP_RE.test(h) && !paren) return null;
    return { tab: "injury", kind: "injury", status: injuryStatus(h), injury: paren ? paren[1] : "" };
  }
  return null;
}

/** ESPN player-news feed → archive items for one player. player: { id, name, teamAbbr }. */
export function playerNewsItems(feed = [], player = {}, teams = {}, { since = seasonStart() } = {}) {
  const out = [];
  for (const n of feed || []) {
    const date = iso(n.published || n.lastModified); if (!date || date < since) continue;
    const c = classifyBlurb(n.headline || n.description, n.type);
    if (!c) continue;
    const story = /^story$/i.test(n.type || "");
    const title = clean(n.headline);
    const abbr = story ? (teamInText(title) || player.teamAbbr) : player.teamAbbr;
    out.push({
      id: story ? `s:${n.id || hash(title)}` : `p:${n.id || hash(player.id + title)}`,
      tab: c.tab, kind: c.kind, ...(c.moveKind ? { moveKind: c.moveKind } : {}), ...(c.status ? { status: c.status } : {}), ...(c.injury ? { injury: c.injury } : {}),
      date, title, detail: story ? clean(n.description) : clean(n.story || "").slice(0, 600),
      team: teamRef(abbr, teams), player: story ? null : { id: String(player.id || n.playerId || ""), name: player.name || "" },
      source: story ? "espnStory" : "playerNews", attribution: story ? "Per ESPN" : "Per ESPN player news",
      url: n.links?.web?.href || (n.id && !story ? "" : ""),
    });
  }
  return out;
}

/* ---------------- Transaction log, headlines and RSS rows ---------------- */
/** Rows from loadTransactions()/mergeTransactions() → archive items. */
export function transactionRows(rows = [], { since = seasonStart() } = {}) {
  const out = [];
  for (const t of rows || []) {
    const date = iso(t.date); if (!date || date < since) continue;
    const title = clean(t.description); if (!title) continue;
    const official = t.source === "espn" || t.source === "nba";
    const rumor = t.category === "rumor";
    const abbr = t.team?.abbr || "NBA";
    out.push({
      id: `${official ? "t" : rumor ? "r" : "m"}:${hash(`${abbr}|${title.toLowerCase()}`)}`,
      tab: rumor ? "rumor" : "move", kind: rumor ? (t.kind === "news" ? "news" : "rumor") : t.kind && t.kind !== "other" ? t.kind : transactionKind(title),
      official, date, title, detail: clean(t.detail || ""),
      team: { abbr, name: t.team?.displayName || t.team?.name || abbr, logo: t.team?.logo || null },
      player: null, source: t.source || "espn", attribution: t.sourceAttribution || (official ? (t.source === "nba" ? "Per NBA.com" : "Per ESPN") : ""), url: t.url || "",
      ...(!official && !rumor && /\btrad|acquir|deal\b/i.test(title) ? (() => { const ab = teamsInText(title); return ab.length > 1 ? { teams: ab.map((a) => teamRef(a)) } : {}; })() : {}),
    });
  }
  return out;
}
/** ESPN injury report rows (normalizeInjuries) → injury items (one per status update). */
export function injuryReportItems(list = [], { since = seasonStart() } = {}) {
  const out = [];
  for (const i of list || []) {
    const date = iso(i.date); if (!date || date < since) continue;
    const title = clean(i.comment) || `${i.athlete?.name || "Player"}: ${i.status}${i.injury ? ` (${i.injury})` : ""}.`;
    out.push({
      id: `i:${hash(`${i.athlete?.id}|${title}`)}`, tab: "injury", kind: "injury", status: injuryStatus(title) === "Update" ? i.status : injuryStatus(title),
      injury: i.injury || "", returnDate: i.returnDate || "", date, title, detail: "",
      team: { abbr: i.team?.abbr || "NBA", name: i.team?.displayName || i.team?.name || "", logo: i.team?.logo || null },
      player: { id: String(i.athlete?.id || ""), name: i.athlete?.name || "" }, source: "injuryReport", attribution: "ESPN injury report", url: "",
    });
  }
  return out;
}
/** Google News / any RSS search results → rumor items ("Title - Outlet" titles keep the outlet). */
export function rssRumorItems(items = [], classify, { since = seasonStart(), source = "rss" } = {}) {
  const out = [];
  for (const it of items || []) {
    const raw = clean(it.title); if (!raw) continue;
    const m = /^(.*?)\s+-\s+([^-]{2,40})$/.exec(raw);
    const title = m ? m[1] : raw, outlet = m ? m[2].trim() : "";
    const date = iso(it.pubDate); if (!date || date < since) continue;
    const abbr = teamInText(title);
    if (!abbr && !/\bNBA\b/.test(title)) continue;
    if (/\b(fantasy|betting|odds|picks|parlay|WNBA|NFL|MLB|NHL|college|NCAA)\b/i.test(title)) continue;
    const c = classify(title);
    if (c.category !== "rumor" || c.kind !== "rumor") continue;           // only trade/free-agency talk from the open web
    out.push({ id: `g:${hash(title.toLowerCase())}`, tab: "rumor", kind: "rumor", date, title, detail: "",
      team: teamRef(abbr || "NBA"), player: null, source, attribution: outlet ? `Per ${outlet}` : "", url: it.link || "" });
  }
  return out;
}

/* ---------------- De-duplication ---------------- */
const STOP = new Set(["the", "and", "for", "with", "from", "his", "her", "their", "who", "has", "had", "was", "were", "will", "after", "into", "draft", "pick", "picks", "round", "second", "first", "future", "rights", "contract", "deal", "trade", "team", "sources", "say", "per", "nba", "season"]);
const caps = (s) => new Set((String(s).match(/\b[A-Z][a-zA-Z.'’-]{2,}\b/g) || []).map((w) => w.toLowerCase()).filter((w) => !STOP.has(w)));
const nameHit = (text, name) => {
  if (!name) return false;
  const parts = name.replace(/\b(Jr\.?|Sr\.?|II|III|IV)\b/g, "").trim().split(/\s+/);
  const last = parts[parts.length - 1];
  return last && last.length > 2 && new RegExp(`\\b${last.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(text);
};
const DAY = 86400e3;
const RANK = { espn: 0, nba: 1, espnNews: 2, shams: 3, realgm: 4, playerNews: 5 };

/**
 * The visible list for a tab. Moves: official log rows always; a reported move is hidden once an official row
 * (same team or naming the same players) appears within 10 days after it, and several reports of the same move
 * (one blurb per player traded, plus the headline) collapse to the best-sourced one. Trades the log lists once per
 * team are shown once, naming both teams.
 */
export function visible(items, tab) {
  const list = items.filter((x) => x.tab === tab).sort((a, b) => b.date.localeCompare(a.date) || (RANK[a.source] ?? 9) - (RANK[b.source] ?? 9));
  if (tab === "injury") {
    // the same update from the injury report and the player's feed (often reworded slightly) appears once
    const seen = new Map();
    return list.filter((x) => {
      const k = `${x.player?.id || x.player?.name}|${x.date.slice(0, 10)}`, w = caps(x.title), prev = seen.get(k) || [];
      if (prev.some((v) => { const inter = [...w].filter((z) => v.has(z)).length; return inter / Math.max(1, Math.min(w.size, v.size)) >= 0.75 && Math.abs(w.size - v.size) <= 2; })) return false;
      seen.set(k, [...prev, w]); return true;
    });
  }
  if (tab === "rumor") {
    const kept = [];
    for (const x of list) {
      const w = caps(x.title);
      const dup = kept.some((k) => Math.abs(Date.parse(k.date) - Date.parse(x.date)) < 2 * DAY && (k.title.toLowerCase() === x.title.toLowerCase()
        || (() => { const v = caps(k.title); const inter = [...w].filter((z) => v.has(z)).length; return inter >= 3 && inter / Math.max(1, Math.min(w.size, v.size)) >= 0.75; })()));
      if (!dup) kept.push(x);
    }
    return kept;
  }
  // moves
  const official = list.filter((x) => x.official);
  const out = [];
  // official: drop the log's repeated rows (same team + same text within 5 days) and merge two-sided trades
  for (const x of official) {
    if (out.some((k) => k.team.abbr === x.team.abbr && k.title === x.title && Math.abs(Date.parse(k.date) - Date.parse(x.date)) < 5 * DAY)) continue;
    if (x.kind === "trade") {
      const w = caps(x.title.replace(/\bfrom\b.*$/i, ""));
      const twin = out.find((k) => k.kind === "trade" && k.official && Math.abs(Date.parse(k.date) - Date.parse(x.date)) < 2 * DAY && k.team.abbr !== x.team.abbr
        && (() => { const v = caps(k.title); return [...w].filter((z) => v.has(z)).length >= 2; })());
      if (twin) { if (!twin.teams) twin.teams = [twin.team]; if (!twin.teams.some((t) => t.abbr === x.team.abbr)) twin.teams.push(x.team); twin.sides = [...(twin.sides || [twin.title]), x.title]; continue; }
    }
    out.push({ ...x });
  }
  const reported = list.filter((x) => !x.official);
  const shown = [];
  for (const x of reported) {
    const t = Date.parse(x.date);
    const w = caps(x.title);
    const name = x.player?.name || "";
    const fam = x.moveKind || x.kind;
    const matches = (k) => {
      const v = caps(k.title + " " + (k.sides || []).join(" "));
      const inter = [...w].filter((z) => v.has(z)).length;
      const nm = name ? nameHit(k.title + " " + (k.sides || []).join(" "), name) : false;
      return nm || inter >= 2 || (inter >= 1 && k.team.abbr === x.team.abbr && (k.kind === fam || fam === "agreed"));
    };
    if (out.some((k) => { const d = Date.parse(k.date) - t; return d > -3 * DAY && d < 10 * DAY && matches(k); })) continue;          // the official row is in
    if (shown.some((k) => Math.abs(Date.parse(k.date) - t) < 3 * DAY && (matches(k) || (k.player?.name && nameHit(x.title, k.player.name))))) continue;   // already reported
    shown.push({ ...x, reported: x.kind === "agreed" });
  }
  return [...out, ...shown].sort((a, b) => b.date.localeCompare(a.date));
}

/* ---------------- The archive ---------------- */
export class NewsArchive {
  constructor() { this.items = new Map(); this.since = seasonStart(); this.updatedAt = null; this.sweep = { players: 0, done: 0, lastFull: null, lastHot: null, failed: 0 }; this.memo = new Map(); }
  /** Add or refresh items; returns how many were new. */
  add(list = []) {
    let n = 0;
    for (const x of list) {
      if (!x?.id || !x.date || x.date < this.since) continue;
      const old = this.items.get(x.id);
      if (!old) n++;
      // keep the first-seen date for headlines whose timestamp moves; otherwise newest data wins
      this.items.set(x.id, old ? { ...old, ...x, date: old.date < x.date && x.source !== "injuryReport" ? old.date : x.date } : x);
    }
    if (n) { this.updatedAt = new Date().toISOString(); this.memo.clear(); }
    return n;
  }
  load(json) { if (json?.items) return this.add(json.items); return 0; }
  toJSON() { return { version: 1, since: this.since, updatedAt: this.updatedAt, items: [...this.items.values()].sort((a, b) => b.date.localeCompare(a.date)) }; }
  counts() { const c = { move: 0, rumor: 0, injury: 0 }; for (const tab of Object.keys(c)) c[tab] = this.view(tab).length; return c; }
  view(tab) {
    if (!this.memo.has(tab)) this.memo.set(tab, visible([...this.items.values()], tab));
    return this.memo.get(tab);
  }
  /** Page through a tab: newest first, optional team / text filter, `before` cursor (ISO date). */
  query({ tab = "move", team = "", q = "", before = "", limit = 40 } = {}) {
    let list = this.view(tab);
    if (team) list = list.filter((x) => x.team?.abbr === team || x.teams?.some((t) => t.abbr === team));
    if (q) { const s = q.toLowerCase(); list = list.filter((x) => `${x.title} ${x.detail || ""} ${x.player?.name || ""} ${x.team?.name || ""} ${(x.sides || []).join(" ")}`.toLowerCase().includes(s)); }
    const total = list.length;
    if (before) list = list.filter((x) => x.date < before);
    const page = list.slice(0, Math.min(Math.max(1, limit), 200));
    return { items: page, total, more: list.length > page.length, next: page.length ? page[page.length - 1].date : null };
  }
}

/**
 * Fetch players' news feeds with a small worker pool. fetchFeed(id) → feed array. Calls onItems(items) per player.
 * Returns { done, failed }.
 */
export async function sweepPlayers(players, fetchFeed, onItems, { concurrency = 4, teams = {}, since } = {}) {
  let i = 0, done = 0, failed = 0;
  const work = async () => {
    while (i < players.length) {
      const p = players[i++];
      try { onItems(playerNewsItems(await fetchFeed(p.id), p, teams, { since })); done++; } catch { failed++; }
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, players.length) }, work));
  return { done, failed };
}
export const PLAYER_NEWS_URL = (id) => `https://site.api.espn.com/apis/fantasy/v2/games/fba/news/players?limit=100&playerId=${encodeURIComponent(id)}`;
