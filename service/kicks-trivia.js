// Whose Kicks? question builder. Facts come from sneaker_trivia.json (brand switches, deal milestones, non-name model
// titles) plus the live sneaker-deal dataset (signature counts, brand deals). Every prompt is checked by leaks(): the
// answer's first name, last name, initials, nicknames/aliases and namesake brand never appear in it.
const fold = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "");
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Words that would give the player away: name parts (3+ letters), initials (case-sensitive), aliases, namesake brands. */
export function leakTerms(name, aliases = []) {
  const parts = fold(name).replace(/[.'’]/g, "").split(/[\s-]+/).filter((w) => w.length >= 3 && !/^(jr|sr|ii|iii|iv)$/i.test(w));
  const initials = fold(name).split(/[\s-]+/).filter(Boolean).map((w) => w[0].toUpperCase()).join("");
  return { words: [...new Set([...parts, ...aliases.filter((a) => a.length >= 3)])], caps: [...new Set([initials, ...aliases.filter((a) => a.length < 3)])].filter((x) => x.length >= 2) };
}
/** True when the text would reveal the player. */
export function leaks(text, name, aliases = []) {
  const t = fold(text), { words, caps } = leakTerms(name, aliases);
  if (words.some((w) => new RegExp(`(^|[^A-Za-z])${esc(fold(w))}([^A-Za-z]|$)`, "i").test(t))) return true;
  if (caps.some((c) => new RegExp(`(^|[^A-Za-z])${esc(c)}([^A-Za-z]|$)`).test(t))) return true;          // KD, AE, SGA… (exact case)
  return false;
}
const NAMESAKE = { "Curry Brand": "Stephen Curry", "Jordan Brand": "Michael Jordan" };

/**
 * Build `n` questions, never repeating an id in `exclude`. rng() → [0,1).
 * facts: sneaker_trivia.json; deals: /api/sneakers data. Returns [{ id, q, options[4], answer, kind, player }].
 */
export function buildQuestions({ facts, deals, exclude = [], n = 10, rng = Math.random }) {
  const seen = new Set(exclude), aliases = facts.aliases || {};
  const pick = (a) => a[Math.floor(rng() * a.length)];
  const shuffle = (a) => { const b = [...a]; for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; } return b; };
  const people = [...new Set([...facts.facts.map((f) => f.player), ...(deals?.players || []).map((p) => p.name)])];
  const eraOf = new Map(facts.facts.map((f) => [f.player, f.era]));
  const pool = [];
  // 1) curated facts
  for (const f of facts.facts) pool.push({ id: `fact:${f.id}`, kind: "fact", q: f.q, answer: f.player, player: f.player });
  // 2) signature counts (no names in the prompt; distractors have different counts)
  for (const p of deals?.players || []) if (p.status === "signature" && p.models) pool.push({ id: `count:${p.name}:${p.models}`, kind: "count", player: p.name, answer: p.name,
    q: `Which ${p.active ? "active " : ""}player has ${p.models}${p.plus ? "+" : ""} signature shoe${p.models === 1 && !p.plus ? "" : "s"} with ${p.brand}?`, count: p.models });
  // 3) brand deals (answer is the brand; namesake brands are skipped so the option can't give it away)
  const BRANDS = ["Nike", "Jordan Brand", "Adidas", "New Balance", "Anta", "Puma", "Under Armour", "Converse", "361°", "Li-Ning", "Skechers"];
  for (const p of deals?.players || []) if (p.brand && !Object.entries(NAMESAKE).some(([b, who]) => who === p.name && p.brand === b)) {
    const brand = p.brand === "Curry Brand" ? "Under Armour" : p.brand;
    pool.push({ id: `brand:${p.name}:${brand}`, kind: "brand", player: p.name, answer: brand, q: `Which shoe brand is ${p.name} signed to?`, brands: BRANDS.filter((b) => b !== brand) });
  }
  const out = [];
  for (const c of shuffle(pool)) {
    if (out.length >= n) break;
    if (seen.has(c.id) || out.some((o) => o.player === c.player)) continue;
    if (c.kind !== "brand" && leaks(c.q, c.player, aliases[c.player] || [])) continue;                 // never reveal the answer
    let options;
    if (c.kind === "brand") options = shuffle([c.answer, ...shuffle(c.brands).slice(0, 3)]);
    else {
      const sameEra = people.filter((x) => x !== c.answer && (!eraOf.get(c.answer) || eraOf.get(x) === eraOf.get(c.answer)));
      let d = shuffle(sameEra.length >= 3 ? sameEra : people.filter((x) => x !== c.answer));
      if (c.kind === "count") d = d.filter((x) => !(deals.players.find((p) => p.name === x)?.models === c.count));
      options = shuffle([c.answer, ...d.slice(0, 3)]);
    }
    if (options.length < 4) continue;
    seen.add(c.id); out.push({ id: c.id, kind: c.kind, q: c.q, options, answer: c.answer, player: c.player });
  }
  return out;
}
