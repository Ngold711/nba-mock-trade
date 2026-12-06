/* Hooptrax live intelligence engine.
 *
 * Every 2 hours the server collects headlines from public feeds (ESPN NBA + college JSON, ESPN / NBA.com RSS,
 * HoopsRumors / CBS / Yahoo RSS), stores each article once in `news_intel` (id = hash of its URL or GUID),
 * classifies it (draft | mvp | rookie | allstar | power | trade | injury) and runs a small Gemini JSON extraction
 * on the newest relevant ones. Everything here is pure (no network, no store) so it can be unit tested; the
 * server wires the fetching, Gemini call and storage.
 *
 * Grounding rules (zero hallucination):
 *  - an extracted name is kept only if it literally appears in the article text we sent;
 *  - draft names must match a prospect already on our 2027 board (we never invent prospects);
 *  - ranks must be integers 1..100, blurbs are trimmed to 220 chars and come from the article.
 */
import { createHash } from "node:crypto";
import { foldName, buzzBoost } from "./awards.js";
const fold = foldName;

export const INTEL_KINDS = ["draft", "mvp", "rookie", "allstar", "power", "trade", "injury"];

/** Default public sources. `kind` hints are applied before keyword classification. */
export function defaultSources(env = process.env) {
  const list = (v, d) => (v || d).split(",").map((x) => x.trim()).filter(Boolean);
  return [
    { key: "espn-nba", label: "ESPN", type: "espn", url: "https://site.api.espn.com/apis/site/v2/sports/basketball/nba/news?limit=100" },
    { key: "espn-draft", label: "ESPN Draft", type: "espn", url: "https://site.api.espn.com/apis/site/v2/sports/basketball/mens-college-basketball/news?limit=60", scope: "college" },
    ...list(env.INTEL_RSS, "https://www.espn.com/espn/rss/nba/news,https://www.nba.com/news/rss.xml").map((url) => ({ key: host(url), label: labelOf(url), type: "rss", url })),
    ...list(env.RUMOR_FEEDS, "https://www.hoopsrumors.com/feed,https://www.cbssports.com/rss/headlines/nba/,https://sports.yahoo.com/nba/rss/").map((url) => ({ key: host(url), label: labelOf(url), type: "rss", url })),
  ];
}
const host = (u) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return "feed"; } };
function labelOf(u) {
  const h = host(u);
  return h.includes("espn") ? "ESPN" : h.includes("nba.com") ? "NBA.com" : h.includes("hoopsrumors") ? "HoopsRumors" : h.includes("cbssports") ? "CBS Sports" : h.includes("yahoo") ? "Yahoo Sports" : h;
}

export const intelId = (key) => createHash("sha1").update(String(key || "").trim().toLowerCase()).digest("hex").slice(0, 24);

/** ESPN news JSON → article rows. Previews, recaps and highlight clips are skipped (no narrative to extract); video explainers keep their headline. */
export function parseEspnArticles(json, source) {
  return (json?.articles || []).filter((a) => !/^(Preview|Recap)$/.test(a.type || "") && !/highlights?$/i.test(a.headline || "")).map((a) => {
    const url = a.links?.web?.href || null;
    return {
      id: intelId(url || `espn:${a.id}`), url, guid: String(a.id || ""), source: source.label, scope: source.scope || "nba",
      title: clean(a.headline).slice(0, 300), summary: clean(a.description).slice(0, 1200),
      publishedAt: new Date(Date.parse(a.published || a.lastModified) || Date.now()).toISOString(),
      storyApi: /\/news\//.test(a.links?.api?.self?.href || "") ? a.links.api.self.href : null, premium: !!a.premium, byline: clean(a.byline || "").slice(0, 120),
    };
  });
}

/** Generic RSS/Atom → article rows (GUID preferred for the id, then link). */
export function parseRssArticles(xml, source) {
  const out = [];
  const blocks = String(xml || "").match(/<item\b[\s\S]*?<\/item>|<entry\b[\s\S]*?<\/entry>/gi) || [];
  const tag = (b, t) => { const m = new RegExp(`<${t}\\b[^>]*>([\\s\\S]*?)<\\/${t}>`, "i").exec(b); return m ? clean(m[1]) : ""; };
  for (const b of blocks.slice(0, 150)) {
    const title = tag(b, "title"); if (!title) continue;
    const link = (tag(b, "link") || (/<link\b[^>]*href="([^"]+)"/i.exec(b) || [])[1] || "").trim();
    const guid = tag(b, "guid") || tag(b, "id");
    const date = Date.parse(tag(b, "pubDate") || tag(b, "updated") || tag(b, "published") || tag(b, "dc:date"));
    out.push({
      id: intelId(guid || link || title), url: /^https?:\/\//.test(link) ? link : null, guid, source: source.label, scope: source.scope || "nba",
      title: title.slice(0, 300), summary: [tag(b, "description"), tag(b, "summary"), tag(b, "content:encoded")].filter(Boolean).join(" ").slice(0, 2400),
      publishedAt: new Date(date || Date.now()).toISOString(), storyApi: null, premium: false, byline: tag(b, "dc:creator").slice(0, 120),
    });
  }
  return out;
}

/** HTML / entity stripper for feed text. */
export function clean(s) {
  return String(s || "").replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#0?39;|&apos;|&rsquo;|&#8217;/g, "'").replace(/&lsquo;|&#8216;/g, "'")
    .replace(/&ldquo;|&rdquo;|&#822[01];/g, '"').replace(/&mdash;|&#8212;/g, "—").replace(/&ndash;|&#8211;/g, "–").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/<\/?[a-z][^>]*>/gi, " ").replace(/\s+/g, " ").trim();
}

const RX = {
  draft: /\b(mock draft|big board|draft prospects?|top prospects?|No\. ?1 pick|lottery picks?|(20\d\d) NBA draft|draft rankings?|Givony|Jeremy Woo|draft stock)\b/i,
  mvp: /\b(MVP (ladder|race|odds|watch|rankings?|poll|straw poll)|Kia MVP|most valuable player race)\b/i,
  rookie: /\b(rookie ladder|Rookie of the Year|ROY (race|ladder|odds)|Kia Rookie)\b/i,
  allstar: /\b(All-Star (voting|vote|returns|starters|reserves|ballot|snubs?|picks?|projections?|fan vote))\b/i,
  power: /\b(power rankings?)\b/i,
  trade: /\b(trade (talks|market|block|deadline|rumou?rs?|request|interest|target|candidates?)|on the block|shopping|available in trades?|seeking a trade|traded|acquire[sd]?|deal (for|with|that sends)|rumou?rs?)\b/i,
  injury: /\b(injur(y|ies|ed)|ruled out|out (for|indefinitely|\d+)|sprain(ed)?|strain(ed)?|fracture[sd]?|torn|surgery|MRI|day-to-day|questionable|doubtful|sidelined|contusion|concussion|nears? return|set to return|will return|cleared to)\b/i,
};
/** Article → kind (or null when it isn't intel we use). Draft wins for college-scope feeds only when it matches. */
export function classify({ title = "", summary = "", scope = "nba" } = {}) {
  const t = `${title} ${summary}`;
  for (const k of ["draft", "mvp", "rookie", "allstar", "power"]) if (RX[k].test(t)) return k;
  if (scope === "college") return null;                    // college game stories are not NBA trade/injury intel
  if (RX.trade.test(title) || /\b(trade|rumou?r)/i.test(title) && RX.trade.test(t)) return "trade";
  if (RX.injury.test(title)) return "injury";
  if (/\b(buzz|intel|roster moves|latest on trades|trade deadline)\b/i.test(title)) return "trade";
  return null;
}

/** Text from ESPN's full-story JSON (content.core.api.espn.com/v1/sports/news/{id}). */
export function storyText(json) {
  const h = json?.headlines?.[0] || json?.articles?.[0] || {};
  return clean(h.story || h.body || "").slice(0, 12000);
}

/** Gemini JSON prompt per kind. `known` = names we accept (2027 prospects for draft). */
export function extractionPrompt(article, kind, { known = [], body = "" } = {}) {
  const text = (body || `${article.title}. ${article.summary}`).slice(0, 9000);
  const shape = {
    draft: `{"board":"short name of whose board/mock this is, e.g. \\"Jeremy Woo top 100\\" or \\"ESPN mock draft\\"","prospects":[{"name":"exact name as written","rank":1,"pick_range":"e.g. 1-3 or null","blurb":"one sentence (max 200 chars) paraphrasing what THIS article says about him"}]}`,
    mvp: `{"ladder":[{"name":"exact player name as written","rank":1,"note":"max 140 chars from the article"}]}`,
    rookie: `{"ladder":[{"name":"exact player name as written","rank":1,"note":"max 140 chars from the article"}]}`,
    allstar: `{"ladder":[{"name":"exact player name as written","rank":1,"conference":"East|West|null","votes":null,"note":"max 140 chars"}]}`,
    power: `{"teams":[{"team":"team nickname as written, e.g. Thunder","rank":1}]}`,
    trade: `{"tags":[{"name":"exact player name as written","tag":"trade_block|trade_target|traded|trade_request","team":"current team nickname or null","suitors":["team nicknames named as interested"],"detail":"max 160 chars"}]}`,
    injury: `{"tags":[{"name":"exact player name as written","tag":"injured|returning|out_for_season","team":"team nickname or null","detail":"injury and timeline, max 160 chars","return_estimate":"as stated, e.g. 10-12 weeks, or null"}]}`,
  }[kind];
  return [
    `You extract structured NBA facts from ONE news article for the Hooptrax app. Use ONLY what the article text below states.`,
    `Never add players, ranks, teams, numbers or opinions that are not written in the article. If the article has nothing for a field, return an empty list.`,
    kind === "draft" && known.length ? `Only include prospects whose names appear in the article. Known 2027 prospects (use these spellings when they match): ${known.slice(0, 120).join(", ")}.` : "",
    kind === "draft" ? `Ranks: use the article's own order or pick number (a mock draft's pick 1 = rank 1). If the article ranks nobody, return "prospects" with rank null.` : "",
    `Return JSON only, in exactly this shape: ${shape}`,
    `Article (${article.source}, ${article.publishedAt.slice(0, 10)}): "${article.title}"`,
    text,
  ].filter(Boolean).join("\n");
}

export { foldName as fold, buzzBoost };
const int = (v, lo, hi) => { const n = Number.parseInt(v, 10); return Number.isFinite(n) && n >= lo && n <= hi ? n : null; };
const short = (s, n) => { const t = clean(s); return t ? (t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t) : null; };

/** Validate Gemini output against the article text (and the prospect list for draft). Returns null when unusable. */
export function parseExtraction(raw, kind, { text = "", known = [] } = {}) {
  let j; try { j = typeof raw === "string" ? JSON.parse(raw.replace(/^```(json)?|```$/g, "").trim()) : raw; } catch { return null; }
  if (!j || typeof j !== "object") return null;
  const hay = ` ${fold(text)} `;
  const inText = (name) => { const f = fold(name); if (!f || f.length < 4) return false; if (hay.includes(` ${f} `)) return true; const last = f.split(" ").pop(); return last.length >= 4 && f.split(" ").length > 1 && hay.includes(` ${f.split(" ")[0]} `) && hay.includes(` ${last} `); };
  const knownBy = new Map(known.map((k) => [fold(k.name || k), k]));
  if (kind === "draft") {
    const out = [];
    for (const p of Array.isArray(j.prospects) ? j.prospects.slice(0, 100) : []) {
      if (!p?.name || !inText(p.name)) continue;
      const hit = knownBy.get(fold(p.name)); if (!hit) continue;        // never invent a prospect
      out.push({ id: hit.id, name: hit.name, rank: int(p.rank, 1, 100), pickRange: short(p.pick_range, 12), blurb: short(p.blurb, 220) });
    }
    return out.length ? { board: short(j.board, 60), prospects: dedupe(out) } : null;
  }
  if (kind === "power") {
    const teams = (Array.isArray(j.teams) ? j.teams : []).filter((t) => t?.team && hay.includes(` ${fold(t.team)} `)).map((t) => ({ team: short(t.team, 30), rank: int(t.rank, 1, 30) })).filter((t) => t.rank);
    return teams.length ? { teams } : null;
  }
  if (kind === "mvp" || kind === "rookie" || kind === "allstar") {
    const ladder = (Array.isArray(j.ladder) ? j.ladder : []).filter((p) => p?.name && inText(p.name)).slice(0, 30)
      .map((p) => ({ name: short(p.name, 60), rank: int(p.rank, 1, 50), conference: /^(east|west)$/i.test(p.conference || "") ? p.conference[0].toUpperCase() + p.conference.slice(1).toLowerCase() : null, votes: int(p.votes, 1, 1e8), note: short(p.note, 140) }));
    return ladder.length ? { ladder: dedupe(ladder) } : null;
  }
  if (kind === "trade" || kind === "injury") {
    const ok = kind === "trade" ? ["trade_block", "trade_target", "traded", "trade_request"] : ["injured", "returning", "out_for_season"];
    const tags = (Array.isArray(j.tags) ? j.tags : []).filter((t) => t?.name && ok.includes(t.tag) && inText(t.name)).slice(0, 12)
      .map((t) => ({ name: short(t.name, 60), tag: t.tag, team: short(t.team, 30), suitors: (Array.isArray(t.suitors) ? t.suitors : []).filter((s) => hay.includes(` ${fold(s)} `)).slice(0, 5).map((s) => short(s, 30)),
        detail: short(t.detail, 160), returnEstimate: short(t.return_estimate, 40) }));
    return tags.length ? { tags: dedupe(tags) } : null;
  }
  return null;
}
const dedupe = (rows) => { const seen = new Set(); return rows.filter((r) => { const k = fold(r.name); if (seen.has(k)) return false; seen.add(k); return true; }); };

/** 2027 draft consensus: base board rank + every source board's latest rank (last 45 days) → mean. Blurb = newest sourced blurb. */
export function draftConsensus(base, intelRows, { days = 45, now = Date.now() } = {}) {
  const cut = now - days * 864e5, by = new Map(base.map((p) => [p.id, { id: p.id, name: p.name, baseRank: p.rank, ranks: { "Hooptrax board": p.rank }, sources: [], blurb: null, blurbAt: 0, pickRange: null }]));
  const rows = intelRows.filter((r) => r.kind === "draft" && r.extraction?.prospects && Date.parse(r.publishedAt) > cut).sort((a, b) => Date.parse(a.publishedAt) - Date.parse(b.publishedAt));
  for (const r of rows) {
    const board = r.extraction.board || `${r.source}: ${r.title.slice(0, 40)}`, at = Date.parse(r.publishedAt);
    for (const p of r.extraction.prospects) {
      const e = by.get(p.id); if (!e) continue;
      if (p.rank) e.ranks[board] = p.rank;                       // later articles from the same board overwrite
      const echo = p.blurb && fold(r.title).includes(fold(p.blurb).slice(0, 40));   // a blurb that only repeats the headline adds nothing
      if (p.blurb && !echo && at >= e.blurbAt) { e.blurb = p.blurb; e.blurbAt = at; e.blurbSource = { source: r.source, title: r.title, url: r.url, at: r.publishedAt }; }
      if (p.pickRange) e.pickRange = p.pickRange;
      if (!e.sources.some((s) => s.id === r.id)) e.sources.push({ id: r.id, source: r.source, title: r.title, url: r.url, at: r.publishedAt });
    }
  }
  const out = [...by.values()].map((e) => {
    const vals = Object.values(e.ranks).filter(Number.isFinite);
    return { id: e.id, name: e.name, baseRank: e.baseRank, consensusRank: Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 10) / 10, boards: vals.length, ranks: e.ranks,
      pickRange: e.pickRange, blurb: e.blurb, blurbSource: e.blurbSource || null, sources: e.sources.slice(-5) };
  });
  out.sort((a, b) => a.consensusRank - b.consensusRank || a.baseRank - b.baseRank);
  return out;
}

/** Ladders (MVP, Rookie, All-Star voting) → { mvp: {fold(name): {rank, source, at, note}}, rookie, allstar }, newest article per kind wins. */
export function narrative(intelRows, { days = 21, now = Date.now() } = {}) {
  const cut = now - days * 864e5, out = { mvp: {}, rookie: {}, allstar: {}, power: {} }, meta = {};
  const rows = intelRows.filter((r) => ["mvp", "rookie", "allstar", "power"].includes(r.kind) && r.extraction && Date.parse(r.publishedAt) > cut).sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt));
  for (const r of rows) {
    const src = { source: r.source, title: r.title, url: r.url, at: r.publishedAt };
    if (r.kind === "power") { for (const t of r.extraction.teams || []) out.power[fold(t.team)] ??= { rank: t.rank, ...src }; meta.power ??= src; continue; }
    for (const p of r.extraction.ladder || []) if (p.rank) out[r.kind][fold(p.name)] ??= { rank: p.rank, note: p.note, conference: p.conference, votes: p.votes, ...src };
    meta[r.kind] ??= src;
  }
  return { ...out, meta };
}


/** Trade-block / injury tags per player (newest first, last 21 days). Key = folded name. */
export function playerTags(intelRows, { days = 21, now = Date.now() } = {}) {
  const cut = now - days * 864e5, out = {};
  for (const r of intelRows.filter((x) => (x.kind === "trade" || x.kind === "injury") && x.extraction?.tags && Date.parse(x.publishedAt) > cut).sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt))) {
    for (const t of r.extraction.tags) {
      const k = fold(t.name), list = (out[k] ||= []);
      if (list.some((x) => x.tag === t.tag)) continue;                 // keep the newest tag of each type
      list.push({ ...t, source: r.source, title: r.title, url: r.url, at: r.publishedAt });
    }
  }
  return out;
}

/** Compact row for the "Recent Intel" drawer. */
export function drawerRow(r) {
  const x = r.extraction || {};
  const changes = x.prospects ? x.prospects.slice(0, 4).map((p) => `${p.name}${p.rank ? ` #${p.rank}` : ""}`)
    : x.ladder ? x.ladder.slice(0, 4).map((p) => `${p.name}${p.rank ? ` #${p.rank}` : ""}`)
    : x.tags ? x.tags.slice(0, 4).map((t) => `${t.name} · ${t.tag.replace(/_/g, " ")}`)
    : x.teams ? x.teams.slice(0, 4).map((t) => `${t.team} #${t.rank}`) : [];
  return { id: r.id, kind: r.kind, title: r.title, source: r.source, url: r.url, publishedAt: r.publishedAt, processed: !!r.processedAt, changes };
}
