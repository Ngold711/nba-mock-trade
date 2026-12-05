// Basic moderation for community posts, comments and live game threads: hard-blocks slurs, masks common profanity,
// rejects obvious spam (link stuffing, character floods, repeats). Pure; the server adds per-user rate limits.
const BLOCK = [/\bn[i1!][g9]{2,}[ae3]r?s?\b/i, /\bf[a@][g9]{1,2}(ot)?s?\b/i, /\br[e3]t[a@]rd(ed|s)?\b/i, /\bk[i1]ke?s?\b/i, /\bch[i1]nks?\b/i, /\bsp[i1]cs?\b/i, /\btr[a@]nn(y|ies)\b/i];
const MASK = /\b(f+u+c+k+\w*|s+h+i+t+\w*|b+i+t+c+h+\w*|a+s+s+h+o+l+e+s?|c+u+n+t+s?|d+i+c+k+s?|p+u+s+s+y|m+o+t+h+e+r+f+\w*)\b/gi;
const URL = /\bhttps?:\/\/|www\.|\b[a-z0-9-]+\.(com|net|io|ru|xyz|top|gg|ly)\b/gi;

/**
 * clean(text, { recent }) → { ok: true, text } or { ok: false, error }.
 * recent: the user's own recent messages (for repeat detection).
 */
export function clean(input, { recent = [], max = 500 } = {}) {
  let t = String(input ?? "").replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, "").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
  if (!t) return { ok: false, error: "Write something first" };
  if (t.length > max) return { ok: false, error: `Keep it under ${max} characters` };
  if (BLOCK.some((re) => re.test(t.normalize("NFKD")))) return { ok: false, error: "That language isn't allowed on Hooptrax" };
  if ((t.match(URL) || []).length > 1) return { ok: false, error: "Only one link per comment" };
  if (/(.)\1{11,}/.test(t)) return { ok: false, error: "That looks like spam" };
  if (t.length > 24 && t === t.toUpperCase() && /[A-Z]{20,}/.test(t)) t = t.toLowerCase();       // no shouting
  const norm = (s) => String(s).toLowerCase().replace(/\W+/g, "");
  if (recent.some((r) => norm(r) && norm(r) === norm(t))) return { ok: false, error: "You just posted that" };
  t = t.replace(MASK, (w) => w[0] + "*".repeat(Math.max(1, w.length - 1)));
  return { ok: true, text: t };
}
