// Ambient ticker lanes: the full-screen background tape behind every page. Pure: the server passes in live data.
//
//   lanes[i] = [{ t: "BOS 114 • DET 108 F", k: "score" | "up" | "down" | "cap" | "news" | "court" }, …]   (8 lanes)
//
// Sources (all real): today's + yesterday's ESPN scoreboard (scores, nightly game leaders), season per-game leaders
// from /api/players, the 2026–27 cap/apron thresholds from salaries_2026_27.json (projections, labeled PROJ.), and the
// latest ESPN news/transactions. Nothing is invented: a lane with no data falls back to court-line accents.
const up = (s) => String(s || "").toUpperCase();
const last = (n) => up(String(n || "").replace(/\s+(Jr\.?|Sr\.?|II|III|IV)$/i, "").split(/\s+/).slice(-1)[0]);
const money = (m) => `$${Number(m).toFixed(1)}M`;
const clip = (s, n = 72) => { const t = String(s || "").replace(/\s+/g, " ").trim(); return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t; };

export function scoreItems(sb) {
  const out = [];
  for (const g of sb?.games || []) {
    const a = g.away, h = g.home; if (!a || !h) continue;
    const st = g.status?.state;
    if (st === "pre") out.push({ t: `${up(a.abbr)} @ ${up(h.abbr)} ${up(g.status?.shortDetail || "").replace(/\s+(EST|EDT|ET)$/, " ET")}`.trim(), k: "score" });
    else out.push({ t: `${up(a.abbr)} ${a.score ?? 0} • ${up(h.abbr)} ${h.score ?? 0} ${st === "post" ? "F" : up(g.status?.shortDetail || "LIVE")}`.trim(), k: "score" });
  }
  return out;
}
/** Nightly movers: each finished/live game's points leaders (real box-score leaders from the scoreboard). */
export function nightlyItems(sb) {
  const out = [];
  for (const g of sb?.games || []) {
    if (g.status?.state === "pre") continue;
    for (const side of [g.away, g.home]) {
      const l = (side?.leaders || []).find((x) => /pts|points/i.test(x.category || x.label || ""));
      if (l?.athlete?.name && l.value) out.push({ t: `${last(l.athlete.name)} ${l.value} PTS ▲ ${up(side.abbr)}`, k: "up" });
    }
  }
  return out;
}
const CATS = [["pts", "PPG"], ["reb", "RPG"], ["ast", "APG"], ["blk", "BPG"], ["stl", "SPG"], ["tpm", "3PM"]];
/** Season per-game leaders (min. 10 GP or 70% of the league max): top 4 per category. */
export function leaderItems(players, cats = CATS) {
  const list = (players || []).filter((p) => p?.stats);
  const maxGp = Math.max(0, ...list.map((p) => p.stats.gp || 0));
  const q = list.filter((p) => (p.stats.gp || 0) >= Math.min(10, Math.ceil(maxGp * 0.7)));
  return cats.flatMap(([k, lab]) => [...q].sort((a, b) => (b.stats[k] ?? 0) - (a.stats[k] ?? 0)).slice(0, 4)
    .map((p, i) => ({ t: `${last(p.name)} ${Number(p.stats[k]).toFixed(1)} ${lab}${i === 0 ? " ▲ #1" : ` #${i + 1}`}`, k: i === 0 ? "up" : "score" })));
}
export function capItems(cba) {
  if (!cba) return [];
  const p = cba.projected ? " (PROJ.)" : "";
  return [
    { t: `${cba.season || ""} CAP ${money(cba.salaryCap)}${p}`.trim(), k: "cap" },
    { t: `TAX LINE ${money(cba.taxLine)}`, k: "cap" },
    { t: `1ST APRON ${money(cba.firstApron)}`, k: "cap" },
    { t: `2ND APRON ${money(cba.secondApron)}`, k: "cap" },
    cba.minimumTeamSalary ? { t: `MIN TEAM SALARY ${money(cba.minimumTeamSalary)}`, k: "cap" } : null,
  ].filter(Boolean);
}
export function newsItems(moves, n = 14) {
  return (Array.isArray(moves) ? moves : []).filter((m) => m?.description)
    .sort((a, b) => String(b.date || "").localeCompare(String(a.date || ""))).slice(0, n)
    .map((m) => ({ t: `${m.team?.abbr && m.team.abbr !== "NBA" ? `${up(m.team.abbr)}: ` : ""}${up(clip(m.description))}`, k: m.category === "rumor" ? "news" : "news" }));
}
const COURT = [{ t: "◯", k: "court" }, { t: "— — —", k: "court" }, { t: "⌒", k: "court" }];

/** 8 lanes, alternating content types so no two neighboring lanes look alike. */
export function buildAmbient({ today, yesterday, players, moves, cba } = {}) {
  const scores = scoreItems(today), prev = scoreItems(yesterday);
  const nightly = [...nightlyItems(today), ...nightlyItems(yesterday)];
  const leaders = leaderItems(players);
  const cap = capItems(cba);
  const news = newsItems(moves);
  const half = Math.ceil(leaders.length / 2);
  const lanes = [
    scores.length ? scores : prev,
    leaders.slice(0, half),
    cap,
    news.slice(0, 7),
    nightly,
    leaders.slice(half),
    prev.length && scores.length ? prev : [...cap].reverse(),
    news.slice(7).length ? news.slice(7) : news.slice(0, 7).reverse(),
  ];
  return lanes.map((l) => (l.length ? l : COURT));
}
