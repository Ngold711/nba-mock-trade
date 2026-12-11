// Find a real photo of a player when ESPN / NBA.com have none. Free, openly licensed sources only, in order:
//   1. English Wikipedia: the lead image of the player's article
//   2. any other photo on that article whose file name carries the player's surname
//   3. Wikidata "image" (P18) of the player's item
//   4. lead images of the player's article on other-language Wikipedias
//   5. a Wikimedia Commons file search for "<name> basketball"
// Every request has a timeout; a 429 from any Wikimedia host throws { rate: true } so callers can back off.
const UA = { "user-agent": "Hooptrax/1.0 (NBA fan app; player photo lookup)" };
const LANGS = ["it", "es", "fr", "de", "el", "sr", "hr", "lt", "tr", "pt", "pl", "ru"];
export const fold = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
const RASTER = /\.(jpe?g|png|webp)$/i, NOT_A_FACE = /logo|signature|flag|map|court|arena|stadium|jersey|uniform|card|trophy|icon|svg|seal|banner|poster|chart|diagram/i;

async function api(host, params, ms) {
  const u = new URL(`https://${host}/w/api.php`);
  Object.entries({ format: "json", formatversion: "2", ...params }).forEach(([k, v]) => u.searchParams.set(k, v));
  const r = await fetch(u, { headers: UA, signal: AbortSignal.timeout(ms) });
  if (r.status === 429) { const e = new Error(`${host} rate limited`); e.rate = true; throw e; }
  if (!r.ok) throw new Error(`${host} ${r.status}`);
  return r.json();
}
const sameName = (title, name) => fold(String(title).replace(/\s*\(.*\)$/, "")) === fold(name);

/**
 * Resolve a photo for a player. years: [first, last] season years (helps pick the right article among namesakes).
 * Returns { src, source, title } or null when no source has one.
 */
export async function findPlayerPhoto(name, { ms = 3500 } = {}) {
  const last = fold(name).split(" ").pop();
  // 1 + article lookup: the player's English article (title = name, optionally "(basketball)"; described as basketball)
  const s = await api("en.wikipedia.org", { action: "query", generator: "search", gsrsearch: `${name} basketball`, gsrlimit: "5",
    prop: "pageimages|description|pageprops", piprop: "thumbnail", pilicense: "any", pithumbsize: "800", ppprop: "wikibase_item" }, ms);
  const pages = (s?.query?.pages || []).sort((a, b) => (a.index || 0) - (b.index || 0));
  const page = pages.find((p) => sameName(p.title, name) && /basketball/i.test(p.description || "")) || pages.find((p) => sameName(p.title, name));
  if (page?.thumbnail?.source && !/\.svg/i.test(page.thumbnail.source)) return { src: page.thumbnail.source, source: "Wikipedia", title: page.title };

  if (page) {
    // 2: other photos on the article named after the player
    const im = await api("en.wikipedia.org", { action: "query", titles: page.title, prop: "images", imlimit: "50" }, ms);
    const files = (im?.query?.pages?.[0]?.images || []).map((i) => i.title).filter((t) => RASTER.test(t) && !NOT_A_FACE.test(t) && fold(t).includes(last));
    if (files.length) {
      const ii = await api("en.wikipedia.org", { action: "query", titles: files[0], prop: "imageinfo", iiprop: "url", iiurlwidth: "800" }, ms);
      const u = ii?.query?.pages?.[0]?.imageinfo?.[0]?.thumburl;
      if (u) return { src: u, source: "Wikipedia", title: files[0] };
    }
    // 3: Wikidata P18
    const qid = page.pageprops?.wikibase_item;
    if (qid) {
      const wd = await api("www.wikidata.org", { action: "wbgetclaims", entity: qid, property: "P18" }, ms).catch((e) => { if (e.rate) throw e; return null; });
      const file = wd?.claims?.P18?.[0]?.mainsnak?.datavalue?.value;
      if (file) {
        const ii = await api("commons.wikimedia.org", { action: "query", titles: `File:${file}`, prop: "imageinfo", iiprop: "url", iiurlwidth: "800" }, ms).catch((e) => { if (e.rate) throw e; return null; });
        const u = ii?.query?.pages?.[0]?.imageinfo?.[0];
        if (u?.thumburl || u?.url) return { src: u.thumburl || u.url, source: "Wikimedia Commons", title: file };
      }
    }
    // 4: other-language Wikipedias
    const ll = await api("en.wikipedia.org", { action: "query", titles: page.title, prop: "langlinks", lllimit: "500" }, ms).catch((e) => { if (e.rate) throw e; return null; });
    const links = new Map((ll?.query?.pages?.[0]?.langlinks || []).map((l) => [l.lang, l.title]));
    for (const lang of LANGS) {
      if (!links.has(lang)) continue;
      const p = await api(`${lang}.wikipedia.org`, { action: "query", titles: links.get(lang), prop: "pageimages", piprop: "thumbnail", pithumbsize: "800" }, ms).catch((e) => { if (e.rate) throw e; return null; });
      const t = p?.query?.pages?.[0]?.thumbnail?.source;
      if (t && !/\.svg/i.test(t)) return { src: t, source: `Wikipedia (${lang})`, title: links.get(lang) };
    }
  }
  // 5: Commons search
  const cs = await api("commons.wikimedia.org", { action: "query", generator: "search", gsrnamespace: "6", gsrsearch: `"${name}" basketball`, gsrlimit: "10",
    prop: "imageinfo", iiprop: "url", iiurlwidth: "800" }, ms).catch((e) => { if (e.rate) throw e; return null; });
  const hit = (cs?.query?.pages || []).sort((a, b) => (a.index || 0) - (b.index || 0))
    .find((p) => RASTER.test(p.title) && !NOT_A_FACE.test(p.title) && fold(p.title).includes(last) && p.imageinfo?.[0]?.thumburl);
  if (hit) return { src: hit.imageinfo[0].thumburl, source: "Wikimedia Commons", title: hit.title };
  return null;
}
