// Builds nba_history.json → singleGame: the all-time NBA regular-season single-game record boards (points, rebounds,
// assists, steals, blocks, threes) from Wikipedia's "List of NBA single-game … leaders" pages (each cites the
// official box scores). Playoff games are skipped. Run: node scripts/build-single-game-records.mjs [dirOfWikitext]
// With no directory, the raw wikitext is fetched from en.wikipedia.org.
import fs from "node:fs";
const ROOT = new URL("../", import.meta.url);
const dir = process.argv[2] || null;
const UA = "Hooptrax/1.0 (NBA records build; +https://nba-mock-trade.onrender.com)";
const FILES = { pts: "scoring", reb: "rebounding", ast: "assists", stl: "steals", blk: "blocks", tpm: "3-point_scoring" };
const MON = ["January","February","March","April","May","June","July","August","September","October","November","December"];
function strip(s) {
  let t = s.replace(/<ref[^>]*\/>/g, "").replace(/<ref[^>]*>[\s\S]*?<\/ref>/g, "").replace(/\{\{efn[\s\S]*?\}\}/g, "");
  t = t.replace(/\{\{sortname\|([^|}]+)\|([^|}]+)(\|[^}]*)?\}\}/g, (m, a, b, c) => { const nolink = c && /nolink/.test(c); const d = c && c.split("|").find((x) => x && !/=/.test(x)); return `${a} ${b}`; });
  t = t.replace(/\{\{dts\|(\d{4})\|(\d{1,2})\|(\d{1,2})[^}]*\}\}/gi, (m, y, mo, d) => `${y}-${mo.padStart(2, "0")}-${d.padStart(2, "0")}`);
  t = t.replace(/\{\{dts\|(\d{4})\|([A-Za-z]+)\|(\d{1,2})[^}]*\}\}/gi, (m, y, mo, d) => `${mo} ${d}, ${y}`);
  t = t.replace(/\{\{dts\|([^}|]+)[^}]*\}\}/gi, "$1");
  t = t.replace(/\{\{nowrap\|([^}]*)\}\}/g, "$1").replace(/\{\{hidden[\s\S]*\}\}/g, "");
  t = t.replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, "$1");
  t = t.replace(/\{\{[^}]*\}\}/g, "").replace(/'''?/g, "").replace(/<[^>]+>/g, "");
  return t.replace(/[*^†‡§#]+$/g, "").replace(/\s+/g, " ").trim();
}
function cellText(c) { // drop leading attribute section: style="..."| or rowspan=2|
  const m = c.match(/^\s*((?:[a-z-]+\s*=\s*"[^"]*"\s*|[a-z-]+\s*=\s*[^\s|"]+\s*)+)\|(?!\|)([\s\S]*)$/i);
  return m ? m[2] : c;
}
function toISO(d) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(d)) return d;
  const m = d.match(/([A-Z][a-z]+)\s+(\d{1,2}),\s*(\d{4})/); if (m && MON.includes(m[1])) return `${m[3]}-${String(MON.indexOf(m[1]) + 1).padStart(2, "0")}-${m[2].padStart(2, "0")}`;
  return null;
}
/** Every regular-season row of the page's record tables, best first (rowspans for ties honoured). */
function parse(raw) {
  const rows = [];
  for (const tbl of raw.split(/\{\|/).slice(1)) {
    const body = tbl.split(/\n\|\}/)[0];
    const parts = body.split(/\n\|-[^\n]*/);
    const head = (parts[1] || "").split("\n").filter((l) => l.startsWith("!")).map((l) => strip(cellText(l.slice(1))).toLowerCase());
    if (!head.some((h) => h === "player")) continue;
    const col = (re) => head.findIndex((h) => re.test(h));
    const ix = { v: col(/^(points|rebounds|assists|steals|blocks|3pm)$/), p: col(/^player$/), t: col(/^team$/), d: col(/^date$/), o: col(/^opponent$/), s: col(/^score$/) };
    const pend = [];
    for (const part of parts.slice(2)) {
      const cells = [];
      for (const line of part.split("\n")) { if (!/^[|!]/.test(line) || /^\|[}+]/.test(line)) { if (cells.length && line && !/^[|!{]/.test(line)) cells[cells.length - 1] += "\n" + line; continue; } for (const c of line.slice(1).split(/\|\||!!/)) cells.push(c); }
      // rank column present in scoring only
      // honour rowspan: tied rank/value cells cover the rows below them
      const raw = [], it = cells[Symbol.iterator]();
      for (let i = 0; i < head.length; i++) {
        if (pend[i]?.n > 0) { raw.push(pend[i].v); pend[i].n--; continue; }
        const nx = it.next(); if (nx.done) break;
        const rs = nx.value.match(/^\s*[^|]*rowspan\s*=\s*"?(\d+)/i);
        if (rs && !/\[\[|\{\{/.test(nx.value.split("|")[0])) pend[i] = { n: Number(rs[1]) - 1, v: nx.value };
        raw.push(nx.value);
      }
      const c = raw.map((x) => strip(cellText(x)));
      if (c.length < head.length - 3) continue;
      const v = parseInt(c[ix.v], 10); const date = toISO(c[ix.d] || "");
      if (!v || !date || !c[ix.p]) continue;
      if (raw.some((x) => /AFE6BA/i.test(x)) || /AFE6BA/i.test(part.split("\n")[0])) continue;      // playoff game: regular-season records only
      const active = /CFECEC/i.test(raw[ix.p] || "") || /\^/.test(raw[ix.p] || "");
      rows.push({ value: v, name: c[ix.p].replace(/[*^†‡§]/g, "").replace(/\s*\(\d+\)\s*$/, "").trim(), team: c[ix.t], opp: c[ix.o], date, score: ix.s >= 0 ? c[ix.s] : null, active });
    }
  }
  const seen = new Set();
  return rows.filter((r) => { const key = r.name + r.date; if (seen.has(key)) return false; seen.add(key); return true; }).sort((a, b) => b.value - a.value || a.date.localeCompare(b.date));
}
const ABBR = { "Atlanta Hawks": "ATL", "Boston Celtics": "BOS", "Brooklyn Nets": "BKN", "Buffalo Braves": "BUF", "Charlotte Hornets": "CHA", "Charlotte Bobcats": "CHA",
  "Chicago Bulls": "CHI", "Chicago Packers": "CHP", "Chicago Zephyrs": "CHZ", "Cincinnati Royals": "CIN", "Cleveland Cavaliers": "CLE", "Dallas Mavericks": "DAL",
  "Denver Nuggets": "DEN", "Detroit Pistons": "DET", "Fort Wayne Pistons": "FTW", "Golden State Warriors": "GSW", "Houston Rockets": "HOU", "San Diego Rockets": "SDR",
  "Indiana Pacers": "IND", "Kansas City Kings": "KCK", "Kansas City-Omaha Kings": "KCO", "Los Angeles Clippers": "LAC", "LA Clippers": "LAC", "San Diego Clippers": "SDC",
  "Los Angeles Lakers": "LAL", "Minneapolis Lakers": "MNL", "Memphis Grizzlies": "MEM", "Vancouver Grizzlies": "VAN", "Miami Heat": "MIA", "Milwaukee Bucks": "MIL",
  "Minnesota Timberwolves": "MIN", "New Jersey Nets": "NJN", "New York Nets": "NYN", "New Orleans Jazz": "NOJ", "New Orleans Pelicans": "NOP", "New Orleans Hornets": "NOH",
  "New York Knicks": "NYK", "Oklahoma City Thunder": "OKC", "Seattle SuperSonics": "SEA", "Orlando Magic": "ORL", "Philadelphia 76ers": "PHI", "Philadelphia Warriors": "PHW",
  "San Francisco Warriors": "SFW", "Syracuse Nationals": "SYR", "Phoenix Suns": "PHX", "Portland Trail Blazers": "POR", "Sacramento Kings": "SAC", "Rochester Royals": "ROC",
  "San Antonio Spurs": "SAS", "St. Louis Hawks": "STL", "Milwaukee Hawks": "MLH", "Tri-Cities Blackhawks": "TRI", "Toronto Raptors": "TOR", "Utah Jazz": "UTA",
  "Washington Bullets": "WSB", "Capital Bullets": "CAP", "Baltimore Bullets": "BAL", "Washington Wizards": "WAS" };
const TOP = 25;
const history = JSON.parse(fs.readFileSync(new URL("nba_history.json", ROOT), "utf8"));
const all = JSON.parse(fs.readFileSync(new URL("all_players.json", ROOT), "utf8"));
const F = (k) => all.fields.indexOf(k), byName = new Map(), dup = new Set();
const fold = (s) => String(s).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z ]/g, "").trim();
for (const r of all.players) { const k = fold(r[F("name")]); if (byName.has(k)) dup.add(k); byName.set(k, r); }
for (const l of history.legends || []) if (!byName.has(fold(l.name))) byName.set(fold(l.name), null);
const legendId = new Map((history.legends || []).map((l) => [fold(l.name), l.id]));
const singleGame = { source: "Wikipedia single-game leaders lists (official NBA box scores); regular season only", asOf: new Date().toISOString().slice(0, 10) };
const missing = new Set();
for (const [k, f] of Object.entries(FILES)) {
  const title = `List_of_NBA_single-game_${f}_leaders`;
  const raw = dir ? fs.readFileSync(`${dir}/${title}.txt`, "utf8")
    : await (await fetch(`https://en.wikipedia.org/w/index.php?title=${title}&action=raw`, { headers: { "user-agent": UA } })).text();
  const rows = parse(raw);
  const cut = rows.length > TOP ? rows[TOP - 1].value : 0;
  singleGame[k] = rows.filter((r, i) => i < TOP || r.value === cut).slice(0, TOP + 8).map((r) => {
    const key = fold(r.name), ap = dup.has(key) ? null : byName.get(key);
    const team = ABBR[r.team], opp = ABBR[r.opp];
    if (!team) missing.add(r.team); if (!opp) missing.add(r.opp);
    return { name: r.name, id: legendId.get(key) || (ap && ap[F("espn")] ? String(ap[F("espn")]) : null), nbaId: ap?.[F("nba")] || null,
      value: r.value, date: r.date, team: team || r.team, opp: opp || r.opp, teamName: r.team, oppName: r.opp, score: r.score || null, active: r.active };
  });
}
if (missing.size) { console.error("No abbreviation for:", [...missing].join(", ")); process.exit(1); }
history.singleGame = singleGame;
fs.writeFileSync(new URL("nba_history.json", ROOT), JSON.stringify(history));
for (const k of Object.keys(FILES)) console.log(k, singleGame[k].length, singleGame[k][0].name, singleGame[k][0].value, singleGame[k].filter((r) => !r.id).length, "without ESPN id");
