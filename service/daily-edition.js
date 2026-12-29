// The Hooptrax Daily: one front page per day, put to bed at 10:00 PM Eastern.
//
// Edition D covers the 24 hours that end at 22:00 ET on D. Its raw material is only verified feed data:
//   • final scores from ESPN's scoreboard (games whose estimated finish falls inside the window),
//   • the news archive: official transactions, ESPN player news (injuries, assignments) and ESPN articles.
// Rumors and mock trades are never used.
//
// Gemini (when GEMINI_API_KEY is set) only picks and words: it gets a numbered fact sheet, must answer with refs
// into that sheet, and every number in its copy must appear in the referenced facts. Anything that fails the check
// is replaced by copy written here straight from the data. Scores and stat lines are never written by the model.

export const EDITION_HOUR = 22;                                       // 10:00 PM America/New_York
export const FIRST_EDITION = "2026-12-06";                            // VOL. I · NO. 1
const GAME_LEN_MS = 140 * 60e3;                                       // tip to final, for placing a game in a window

/* ---------- Eastern time helpers ---------- */
const etParts = (d) => Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
  .formatToParts(d).map((p) => [p.type, p.value]));
/** YYYY-MM-DD in Eastern time. */
export const etDate = (d = new Date()) => { const p = etParts(d); return `${p.year}-${p.month}-${p.day}`; };
export const etHour = (d = new Date()) => +etParts(d).hour;
/** The UTC instant of `hour`:00 Eastern on date (handles EST/EDT). */
export function etInstant(date, hour = EDITION_HOUR) {
  for (const off of [5, 4]) {
    const t = new Date(`${date}T${String(hour).padStart(2, "0")}:00:00Z`).getTime() + off * 3600e3;
    if (etHour(new Date(t)) === hour && etDate(new Date(t)) === date) return t;
  }
  return new Date(`${date}T${String(hour).padStart(2, "0")}:00:00Z`).getTime() + 5 * 3600e3;
}
export const shiftDate = (date, n) => { const d = new Date(`${date}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
/** The newest edition that has gone to press at `now`. */
export const latestEditionDate = (now = new Date()) => (etHour(now) >= EDITION_HOUR ? etDate(now) : shiftDate(etDate(now), -1));
export const editionWindow = (date) => ({ start: etInstant(shiftDate(date, -1)), end: etInstant(date) });
export const editionNumber = (date) => Math.round((Date.parse(`${date}T12:00:00Z`) - Date.parse(`${FIRST_EDITION}T12:00:00Z`)) / 864e5) + 1;

/* ---------- facts ---------- */
const NICK = (t) => t?.name || t?.abbr || "";
const leader = (team, cat) => (team?.leaders || []).find((l) => l.category === cat);
/** One final game → fact object (scores and the top scorer's line, all from ESPN). */
export function gameFact(g) {
  const a = g.away, h = g.home; if (!a || !h) return null;
  const win = +h.score > +a.score ? h : a, lose = win === h ? a : h;
  const pts = [a, h].map((t) => ({ t, l: leader(t, "Pts") })).filter((x) => x.l).sort((x, y) => +y.l.value - +x.l.value)[0];
  let top = null;
  if (pts) {
    const id = pts.l.athlete?.id, line = [`${pts.l.value} PTS`];
    for (const [cat, lab] of [["Reb", "REB"], ["Ast", "AST"]]) { const l = leader(pts.t, cat); if (l?.athlete?.id === id) line.push(`${l.value} ${lab}`); }
    top = { name: pts.l.athlete?.name || "", short: pts.l.athlete?.shortName || "", team: pts.t.abbr, pts: +pts.l.value, line: line.join(", "), headshot: pts.l.athlete?.headshot || "" };
  }
  const ot = (g.status?.period || 4) > 4;
  return { kind: "game", id: `g:${g.id}`, gameId: g.id, date: g.date, away: { abbr: a.abbr, name: a.name, score: +a.score, logo: a.logo }, home: { abbr: h.abbr, name: h.name, score: +h.score, logo: h.logo },
    winner: win.abbr, winnerName: NICK(win), loserName: NICK(lose), ws: +win.score, ls: +lose.score, ot, periods: g.status?.period || 4, top,
    text: `${NICK(win)} ${win.score}, ${NICK(lose)} ${lose.score}${ot ? ` (${g.status.period > 5 ? `${g.status.period - 4}OT` : "OT"})` : ""}.${top ? ` ${top.name} (${top.team}) led all scorers: ${top.line}.` : ""}` };
}
/** Final games of the window from the two scoreboards that can hold them. */
export function finalsIn(scoreboards, { start, end }) {
  const seen = new Set(), out = [];
  for (const sb of scoreboards) for (const g of sb?.games || []) {
    if (seen.has(g.id) || !g.status?.completed) continue;
    const fin = Date.parse(g.date) + GAME_LEN_MS;
    if (fin > start && fin <= end) { seen.add(g.id); const f = gameFact(g); if (f) out.push(f); }
  }
  return out.sort((a, b) => Date.parse(a.date) - Date.parse(b.date));
}
const MOVE_W = { trade: 100, agreed: 80, signing: 45, contract: 50, fire: 80, hire: 70, release: 40, suspension: 60, assignment: 12, other: 20 };
/** Archive items → news facts with a weight. Rumors are left out; injuries only when they cost games. */
/** Sources the paper trusts: official transaction logs (ESPN, NBA.com) and ESPN's own news, player news and injury report.
 *  Aggregated web headlines (Google News, blogs, wiretaps) never make the paper. */
const TRUSTED = new Set(["espn", "nba", "playerNews", "injuryReport", "espnNews", "espnStory"]);
/** Capitalized words that don't identify a story's subject (teams, cities, league words). */
const COMMON = new Set(("Hawks Celtics Nets Hornets Bulls Cavaliers Cavs Mavericks Mavs Nuggets Pistons Warriors Rockets Pacers Clippers Lakers Grizzlies Heat Bucks Timberwolves Wolves Pelicans Knicks Thunder Magic Sixers Suns Blazers Trail Kings Spurs Raptors Jazz Wizards " +
  "Atlanta Boston Brooklyn Charlotte Chicago Cleveland Dallas Denver Detroit Golden State Houston Indiana Angeles Memphis Miami Milwaukee Minnesota Orleans York Oklahoma City Orlando Philadelphia Phoenix Portland Sacramento Antonio Toronto Utah Washington " +
  "Sources Source Christmas League Finals Game Games Season Night Monday Tuesday Wednesday Thursday Friday Saturday Sunday January February March April October November December After With Without From Into Over Under This That What When Where Their " +
  "Report Reports Star Stars Coach Rookie Draft Trade Deadline").split(" "));
const FLUFF = /\b(where|how) to watch\b|\b(odds|best bets?|picks|predictions?|prop bets?|fantasy)\b/i;
export function newsFacts(items, { start, end }) {
  const out = [], seen = new Set();
  for (const x of items || []) {
    if ((!TRUSTED.has(x.source) && !x.official) || /news\.google\./.test(x.url || "")) continue;
    const t = Date.parse(x.date); if (!(t > start && t <= end)) continue;
    const text = [x.title, x.detail].filter(Boolean).join(" ").replace(/\s+/g, " ").trim(); if (!text) continue;
    let w = 0, kind = x.tab;
    if (FLUFF.test(text)) continue;
    if (x.tab === "move" && x.official) { w = MOVE_W[x.moveKind || x.kind] ?? 20; kind = x.moveKind || x.kind; }
    else if (x.tab === "move") {                                      // ESPN reports: run under their own headline
      if ((x.moveKind || x.kind) === "assignment" || /\b(recall(s|ed)?|assign(s|ed)?)\b.*\bG League\b/i.test(x.title)) continue;   // G League shuffles
      w = /\b(trade[sd]?|acquire[sd]?|deal for)\b/i.test(x.title) ? 80 : /\b(fire[sd]?|hire[sd]?|part(s|ed)? ways)\b/i.test(x.title) ? 80 : /\b(sign(s|ed)?|extension)\b/i.test(x.title) ? 52 : 36;
      kind = "news";
    }
    else if (x.tab === "injury") {
      const s = `${x.status || ""} ${x.title}`.toLowerCase();
      if (/available|probable|questionable/.test(String(x.status || "").toLowerCase()) && !/surgery|season|indefinite|weeks|months/.test(s)) continue;
      w = /surgery|season-ending|out for the season|indefinite|months/.test(s) ? 75 : /weeks/.test(s) ? 52 : 30; kind = "injury";
    }
    else if (x.tab === "rumor" && x.kind === "news" && x.url) { w = /\b(fire[sd]?|hire[sd]?|part(s|ed)? ways)\b/i.test(x.title) ? 80 : /\b(traded?|acquire[sd]?)\b/i.test(x.title) && !/\b(could|should|would|might|if|why|rumou?rs?|targets?|ideas?)\b/i.test(x.title) ? 72 : 40; kind = "news"; }
    else continue;                                                    // rumors, mock trades: never in the paper
    if (/\$\s?\d{3,}(\.\d)? million|\$\d(\.\d+)? billion/i.test(text) && /\b(extension|contract|deal|max)\b/i.test(text)) w = Math.max(w, 88);   // franchise money
    const sig = x.title.toLowerCase().replace(/[^a-z0-9 ]/g, "").split(/\s+/).slice(0, 6).join(" ");
    if (seen.has(sig)) continue; seen.add(sig);
    out.push({ kind, id: x.id, date: x.date, w, text: text.slice(0, 600), title: x.title, detail: x.detail || "", status: x.status || "", injury: x.injury || "", team: x.team?.abbr || "", teamName: x.team?.name || "", player: x.player?.name || whoIn(x.title),
      url: x.url || "", image: x.image || "" });
  }
  out.sort((a, b) => b.w - a.w || Date.parse(b.date) - Date.parse(a.date));
  // one item per subject: the strongest report of a story wins (a player named in a kept item's headline is "taken")
  const names = (t) => new Set((t.match(/\b[A-Z][a-z'’]{3,}\b/g) || []).filter((w) => !COMMON.has(w)));
  const keptNames = [];
  const taken = [], wordIn = (w, t) => w && new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).test(t);
  return out.filter((f) => {
    const last = f.player.replace(/\s+(Jr\.?|Sr\.?|II|III|IV)$/, "").split(" ").slice(-1)[0];
    if (taken.some((t) => (f.player && t.player === f.player) || wordIn(t.last, f.title) || wordIn(last, t.title))) return false;
    const n = names(f.title);
    if (f.kind === "news" && keptNames.some((k) => [...n].some((w) => k.has(w)))) return false;   // same person, told twice
    taken.push({ player: f.player, last, title: f.title }); keptNames.push(n); return true;
  });
}
export const gameWeight = (g) => 30 + (g.top?.pts >= 45 ? 60 : g.top?.pts >= 40 ? 45 : g.top?.pts >= 35 ? 18 : 0) + (g.ot ? 15 : 0) + (g.ws - g.ls <= 3 ? 10 : 0);

/* ---------- copy written straight from the data ---------- */
const VERB = { trade: "trade", agreed: "agree to deal", signing: "sign", contract: "extend", release: "waive", fire: "part ways", hire: "hire", suspension: "suspension", assignment: "assign", injury: "injury" };
const teamNick = (name) => (name || "").split(" ").slice(/Trail Blazers$/.test(name || "") ? -2 : -1).join(" ");
const firstSentence = (s) => (String(s).match(/^.*?[.!?](\s|$)/)?.[0] || String(s)).trim();
const clip = (s, n) => (s.length <= n ? s : `${s.slice(0, n - 1).replace(/\s+\S*$/, "")}…`);
/** "Signed guard Gary Trent Jr. to…" / "Waived G DeMar DeRozan." → the player's name. */
const POS = "(?:guard|forward|center|G|F|C|G-F|F-C|F-G|C-F|PG|SG|SF|PF)";
export function whoIn(t) {
  const m = String(t || "").match(new RegExp(`\\b(?:[Rr]e-signed|[Ss]igned|[Ww]aived|[Rr]eleased|[Aa]cquired|[Tt]raded|[Cc]laimed|[Ee]xtended|[Cc]onverted) (?:${POS} )?([A-Z][\\w'’-]+(?: (?:[A-Z][\\w'’-]+|Jr\\.|Sr\\.|II|III|IV))+)`));
  return m ? m[1].replace(/[.,;]+$/, "") : "";
}
export function headlineFor(f) {
  if (f.kind === "game") {
    const big = f.top && f.top.pts >= 35;
    return big ? `${f.top.name.split(" ").slice(-1)[0]} Scores ${f.top.pts} as ${f.winnerName} Top ${f.loserName}` : `${f.winnerName} ${f.ot ? "Survive" : "Beat"} ${f.loserName}, ${f.ws}-${f.ls}`;
  }
  if (f.kind === "news") return clip(f.title.trim().replace(/\s+vs\.?$/, "").replace(/[.]$/, ""), 90);
  const nick = teamNick(f.teamName);
  if (f.kind === "injury") {
    const part = (f.injury || (f.title.match(/\(([^)]+)\)/) || [])[1] || "").replace(/\b\w/g, (c) => c.toUpperCase());
    const st = /^out/i.test(f.status) ? "Out" : /day-to-day/i.test(f.status) ? "Day-to-Day" : /doubtful/i.test(f.status) ? "Doubtful" : "";
    return clip(st ? `${f.player || nick} ${st}${part ? ` With ${part} Injury` : ""}` : `${f.player || nick}${part ? `: ${part} Update` : " Injury Update"}`, 70);
  }
  const who = f.player || whoIn(f.title);
  const v = VERB[f.kind] || "move";
  return clip(`${nick}${nick ? " " : ""}${v.charAt(0).toUpperCase() + v.slice(1)}${/s$|^(Jazz|Heat|Magic|Thunder)$/.test(nick) || !nick ? "" : "s"}${who ? ` ${who.replace(/[.,;]+$/, "")}` : ""}`, 70);
}
export function storyFor(f) {
  if (f.kind === "game") return f.text.replace(/ ESPN recap:.*$/, "");
  if (f.kind === "news") return clip(f.detail || f.title, 260);
  if (f.kind === "injury") return clip(f.title, 260);
  // official transactions read "Waived G DeMar DeRozan." → "The Denver Nuggets waived G DeMar DeRozan."
  const t = f.title.replace(/\.\.$/, ".");
  const named = f.teamName && [f.teamName, f.teamName.split(" ").slice(-1)[0], f.teamName.split(" ")[0]].some((n) => t.toLowerCase().startsWith(n.toLowerCase()));
  return clip(f.teamName && !named && /^[A-Z][a-z]/.test(t) ? `The ${f.teamName} ${t.charAt(0).toLowerCase()}${t.slice(1)}` : t, 260);
}

/* ---------- grounding ---------- */
const nums = (s) => (String(s).match(/\d+(?:[.,]\d+)?/g) || []).map((n) => n.replace(/,/g, ""));
/** Every number in `copy` must appear in `facts` (the referenced items' texts). */
export function grounded(copy, facts) {
  const have = new Set(nums(facts));
  return nums(copy).every((n) => have.has(n));
}

/* ---------- photo: a real ESPN news/highlight image about the lead ---------- */
/** The ESPN article (with an image) that is about this fact: both teams for a game, the player or team for news. */
export function matchArticle(f, articles, { start, end }) {
  const lo = start - 6 * 3600e3, hi = end + 8 * 3600e3;
  const pool = (articles || []).filter((a) => a?.image && !/\/stitcher\//.test(a.image) && a.headline && (() => { const t = Date.parse(a.published); return t > lo && t <= hi; })());
  const has = (a, w) => w && new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(`${a.headline} ${a.description || ""}`);
  if (f.kind === "game") return pool.find((a) => has(a, f.winnerName) && has(a, f.loserName)) || null;
  const last = (f.player || "").split(" ").slice(-1)[0];
  return pool.find((a) => last && has(a, last)) || null;
}

/* ---------- assemble ---------- */
/**
 * Build an edition. `ai(prompt)` (optional) returns the model's JSON text or throws.
 * → { date, number, window, builtAt, lead, wire[], scores[], editor: "gemini" | "data" }
 */
export async function buildEdition(date, { scoreboards = [], archive = [], articles = [], ai = null, faceFor = null, now = new Date() } = {}) {
  const win = editionWindow(date);
  const games = finalsIn(scoreboards, win), news = newsFacts(archive, win);
  for (const g of games) {                                            // ESPN's recap of the game: more verified detail for the editor
    const rc = (articles || []).find((a) => String(a.url || "").includes(`gameId=${g.gameId}`) && a.description);
    if (rc) { g.recap = rc.description.replace(/^[—–-]\s*/, "").trim(); g.text = `${g.text} ESPN recap: ${g.recap}`; }
  }
  const cands = [...news.slice(0, 18).map((f) => ({ ...f, w: f.w })), ...games.map((g) => ({ ...g, w: gameWeight(g) }))].sort((a, b) => b.w - a.w);
  cands.forEach((c, i) => { c.ref = i + 1; });
  // defaults: the heaviest item leads; the wire is the next 4 non-game items (games fill in on quiet days)
  let leadRef = cands[0]?.ref ?? null;
  const pickWire = (lead) => { const rest = cands.filter((c) => c.ref !== lead); return [...rest.filter((c) => c.kind !== "game"), ...rest.filter((c) => c.kind === "game")].slice(0, 4).map((c) => c.ref); };
  let wireRefs = pickWire(leadRef), copy = {}, editor = "data";
  if (ai && cands.length) {
    try {
      const sheet = cands.map((c) => `[${c.ref}] (${c.kind}) ${c.text}`).join("\n");
      const prompt = `You are the front-page editor of THE HOOPTRAX DAILY, an NBA newspaper. Edition date: ${date}.
FACT SHEET (verified; the only facts you may use):
${sheet}

Pick the single most important story as the lead and 3-4 other items for the news briefs column. Write in crisp newspaper style.
Rules: use ONLY facts from the referenced item; never add a number that isn't in it; no speculation, no rumors, no quotes.
Lead: headline (max 12 words) and story (2-3 short sentences). Briefs: headline (max 8 words) and text (1-2 sentences).
Answer JSON only: {"lead":{"ref":n,"headline":"","story":""},"briefs":[{"ref":n,"headline":"","text":""}]}`;
      const j = JSON.parse(String(await ai(prompt)).replace(/^```(?:json)?|```$/g, "").trim());
      const byRef = new Map(cands.map((c) => [c.ref, c]));
      const ok = (ref, ...txt) => byRef.has(+ref) && txt.every((t) => typeof t === "string" && t.trim() && t.length < 600 && grounded(t, byRef.get(+ref).text));
      if (j?.lead && ok(j.lead.ref, j.lead.headline, j.lead.story)) { leadRef = +j.lead.ref; copy[leadRef] = { headline: j.lead.headline.trim(), story: j.lead.story.trim() }; editor = "gemini"; }
      const briefs = (j?.briefs || []).filter((b) => +b.ref !== leadRef && byRef.has(+b.ref)).slice(0, 4);
      if (briefs.length >= 3) {
        wireRefs = briefs.map((b) => +b.ref);
        for (const b of briefs) if (ok(b.ref, b.headline, b.text)) copy[+b.ref] = { headline: b.headline.trim(), story: b.text.trim() };
      } else wireRefs = pickWire(leadRef);
    } catch { /* fall back to data copy */ }
  }
  const byRef = new Map(cands.map((c) => [c.ref, c]));
  const piece = (ref) => {
    const c = byRef.get(ref); if (!c) return null;
    const k = copy[ref] || { headline: headlineFor(c), story: storyFor(c) };
    return { kind: c.kind, headline: k.headline, story: k.story, team: c.team || c.winner || "", url: c.url || "", gameId: c.gameId || null, source: c.kind === "game" ? "ESPN box score" : "ESPN" };
  };
  const lc = byRef.get(leadRef), lead = lc ? piece(leadRef) : null;
  if (lead && lc) {                                                   // photo: the article's own image, else the top scorer's ESPN portrait
    const art = matchArticle(lc, articles, win);
    if (lc.image) lead.photo = { src: lc.image, caption: lc.title || "" };
    else if (art) lead.photo = { src: art.image, caption: art.headline };
    else if (lc.kind !== "game" && lc.player && faceFor?.(lc.player)) lead.photo = { src: faceFor(lc.player), caption: lc.player, portrait: true };
    else if (lc.kind === "game" && lc.top?.headshot) lead.photo = { src: lc.top.headshot, caption: `${lc.top.name}: ${lc.top.line} vs. ${lc.top.team === lc.home.abbr ? lc.away.name : lc.home.name}.`, portrait: true };
  }
  return {
    date, number: editionNumber(date), window: { start: new Date(win.start).toISOString(), end: new Date(win.end).toISOString() }, builtAt: now.toISOString(), editor,
    lead, wire: wireRefs.map(piece).filter(Boolean),
    scores: games.map((g) => ({ gameId: g.gameId, away: g.away, home: g.home, ot: g.ot, periods: g.periods, top: g.top ? `${g.top.short || g.top.name}: ${g.top.line}` : "" })),
  };
}
