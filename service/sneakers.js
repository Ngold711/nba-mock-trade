// Official sneaker deals and signature lines. Hooptrax tracks verified brand deals and signature shoe lines
// (model counts), never nightly game-worn PEs. Sources, newest wins:
//   1. sneakers.json, the bundled dataset, or SNEAKERS_FEED_URL (an endorsement-directory export you're allowed to
//      use, same JSON shape), re-read once a day;
//   2. the news pipeline (ESPN news, Shams, RealGM): a headline that reports a player signing a shoe deal, switching
//      brands or becoming a sneaker free agent updates that player right away, with the headline as its source.
// Pure apart from the loader in service/espn.js.
export const BRANDS = ["Nike", "Jordan Brand", "Adidas", "New Balance", "Anta", "Li-Ning", "Puma", "Curry Brand", "Under Armour", "Converse", "Skechers", "361°", "Reebok"];
const BRAND_RE = [
  [/\bjordan brand\b/i, "Jordan Brand"], [/\bnike\b/i, "Nike"], [/\badidas\b/i, "Adidas"], [/\bnew balance\b/i, "New Balance"], [/\banta\b/i, "Anta"],
  [/\bli[- ]ning\b|\bway of wade\b/i, "Li-Ning"], [/\bpuma\b/i, "Puma"], [/\bcurry brand\b/i, "Curry Brand"], [/\bunder armou?r\b/i, "Under Armour"],
  [/\bconverse\b/i, "Converse"], [/\bskechers\b/i, "Skechers"], [/\b361\s?°|\b361 degrees\b/i, "361°"], [/\breebok\b/i, "Reebok"],
];
/** The brand named first in the text ("with Adidas, leaving Nike" → Adidas). */
export function brandOf(text) {
  const t = String(text || "");
  let best = null;
  for (const [re, b] of BRAND_RE) { const m = re.exec(t); if (m && (!best || m.index < best.i)) best = { i: m.index, b }; }
  return best?.b || null;
}
const key = (n) => String(n || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[.'’]/g, "").replace(/\b(jr|sr|ii|iii|iv)\b/g, "").replace(/[^a-z0-9]+/g, "");

/** Validate a sneaker dataset ({ asOf, source, players: [...] }). Throws when it has no usable rows. */
export function parseSneakers(json) {
  const rows = Array.isArray(json?.players) ? json.players : [];
  const players = rows.filter((r) => r?.name && (r.status === "free-agent" || brandOf(r.brand) || BRANDS.includes(r.brand))).map((r) => ({
    name: String(r.name), brand: r.status === "free-agent" ? null : (BRANDS.includes(r.brand) ? r.brand : brandOf(r.brand)),
    status: ["signature", "athlete", "free-agent"].includes(r.status) ? r.status : (r.models ? "signature" : "athlete"),
    line: r.line || null, models: Number.isFinite(+r.models) && +r.models > 0 ? Math.round(+r.models) : null, plus: !!r.plus, range: r.range || null, active: r.active !== false,
  }));
  if (!players.length) throw new Error("sneakers: no players");
  return { asOf: json.asOf || null, source: json.source || "", players };
}

/** One display line: "Nike · 23 Signature Models", "New Balance · Brand Athlete", "Sneaker Free Agent". */
export function kicksLabel(k) {
  if (!k) return "";
  if (k.status === "free-agent") return "Sneaker Free Agent";
  if (k.status === "signature" && k.models) return `${k.brand} · ${k.models}${k.plus ? "+" : ""} Signature Model${k.models === 1 && !k.plus ? "" : "s"}`;
  return `${k.brand} · Brand Athlete`;
}

const DEAL_RE = /\b(signs?|signed|signing|inks?|inked|agrees?|agreed|joins?|joined|lands?|landed|switch(?:es|ed)? to|leaves? \w+ for)\b[^.]{0,60}\b(shoe|sneaker|footwear|signature|endorsement)?\s*(deal|contract|line|shoe)?[^.]{0,30}\bwith\b/i;
const FREE_RE = /\bsneaker free agen(t|cy)\b|\b(parts? ways|split|ends? (his )?(shoe|sneaker) deal)\b[^.]{0,40}\b(nike|jordan brand|adidas|new balance|anta|li-ning|puma|curry brand|under armour|converse|skechers|361|reebok)\b/i;
const SHOE_CTX = /\b(shoe|sneaker|footwear|signature|kicks|endorsement)\b/i;
const LAUNCH_RE = /\b(signature shoe|signature sneaker|first signature|unveil(s|ed)? (his )?(new )?signature)\b/i;

/**
 * Sneaker-deal news from the existing news items ({ date, description, detail, source, sourceAttribution, url }).
 * Only headlines that name a known player AND read as a deal (signs with <brand> + shoe context) or a split count.
 * → [{ name, kind: "deal"|"free-agent"|"launch", brand, date, headline, source }] newest first.
 */
export function sneakerNews(items, names) {
  const byKey = new Map(names.map((n) => [key(n), n]));
  const out = [];
  for (const it of items || []) {
    const text = `${it.description || ""}. ${it.detail || ""}`;
    if (!SHOE_CTX.test(text) && !/sneaker free agent/i.test(text)) continue;
    const who = [...byKey.entries()].find(([k, n]) => k && new RegExp(`\\b${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(it.description || ""))?.[1];
    if (!who) continue;
    const head = it.description || "";
    let kind = null, brand = null;
    if (FREE_RE.test(head)) kind = "free-agent";
    else if (DEAL_RE.test(head) && (brand = brandOf(head.slice(head.search(/\bwith\b/i))))) kind = "deal";
    else if (LAUNCH_RE.test(head)) { kind = "launch"; brand = brandOf(head); }
    if (!kind) continue;
    out.push({ name: who, kind, brand, date: it.date, headline: head, source: it.sourceAttribution || it.source || "" });
  }
  return out.sort((a, b) => Date.parse(b.date) - Date.parse(a.date));
}

/**
 * Apply news to the dataset: a newer deal switches the brand (the old signature line is kept as history), a
 * free-agency report clears the brand, a launch is attached as the latest news (model counts only change through
 * the dataset/feed, never from a headline). Updates older than the dataset's asOf are ignored.
 */
export function applySneakerNews(base, news) {
  const asOf = base.asOf ? Date.parse(`${base.asOf}T00:00:00Z`) : 0;
  const by = new Map(base.players.map((p) => [key(p.name), { ...p }]));
  const seen = new Set();
  for (const n of news) {                                   // newest first: the first item per player wins
    if (Date.parse(n.date) < asOf) continue;
    const k = key(n.name), cur = by.get(k) || { name: n.name, brand: null, status: "athlete", line: null, models: null, active: true };
    if (n.kind === "launch") { if (!cur.news) cur.news = n; by.set(k, cur); continue; }
    if (seen.has(k)) continue; seen.add(k);
    if (n.kind === "free-agent") by.set(k, { ...cur, previous: cur.brand ? { brand: cur.brand, line: cur.line, models: cur.models } : cur.previous, brand: null, status: "free-agent", update: n });
    else if (n.brand && n.brand !== cur.brand) by.set(k, { ...cur, previous: cur.brand ? { brand: cur.brand, line: cur.line, models: cur.models } : cur.previous, brand: n.brand, status: "athlete", update: n });
    else by.set(k, { ...cur, update: n });
  }
  return { ...base, players: [...by.values()].map((p) => ({ ...p, label: kicksLabel(p) })) };
}

/** Look a player up by name: the record (with .label) or null. */
export const kicksFor = (data, name) => data?.players?.find((p) => key(p.name) === key(name)) || null;
