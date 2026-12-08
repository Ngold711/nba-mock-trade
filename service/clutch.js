// Clutch stats from ESPN play-by-play, using the NBA's own definition of "clutch time": the last five minutes of
// the 4th quarter or any overtime, with the score within five points. A play counts when the margin *before* it
// is within five, so the shot that breaks a tie is clutch and the free throw that pushes a lead to six is too.
// Feeds the Clutch Player of the Year ladder (service/awards.js). Nothing here is estimated: every number is a sum
// of real plays from completed games.

const secs = (v) => {
  const s = String(v ?? "").trim();
  if (!s) return NaN;
  if (s.includes(":")) { const [m, x] = s.split(":"); return (+m) * 60 + (+x); }
  return +s;
};

/** Is this play in clutch time? `margin` is the absolute score difference before the play. */
export function isClutch(period, clockSecs, margin) {
  return period >= 4 && Number.isFinite(clockSecs) && clockSecs <= 300 && margin <= 5;
}

/**
 * One game's clutch box: { players: { id: { pts, fgm, fga, fg3m, fg3a, ftm, fta } }, teams: { teamId: { won } } }
 * or null when the game had no clutch time. `summary` is ESPN's raw /summary payload.
 */
export function clutchFromSummary(summary) {
  const plays = Array.isArray(summary?.plays) ? summary.plays : [];
  const comps = summary?.header?.competitions?.[0]?.competitors || [];
  const home = comps.find((c) => c.homeAway === "home"), away = comps.find((c) => c.homeAway === "away");
  if (!plays.length || !home || !away) return null;
  const homeId = String(home.team?.id ?? home.id), awayId = String(away.team?.id ?? away.id);
  const players = {};
  let any = false;
  for (const p of plays) {
    const period = +p?.period?.number || 0;
    if (period < 4) continue;
    const val = +p.scoreValue || 0, team = String(p.team?.id ?? "");
    const hs = +p.homeScore || 0, as = +p.awayScore || 0;
    const scored = p.scoringPlay ? val : 0;
    const hb = hs - (team === homeId ? scored : 0), ab = as - (team === awayId ? scored : 0);   // score before the play
    if (!isClutch(period, secs(p.clock?.displayValue), Math.abs(hb - ab))) continue;
    any = true;
    const id = p.participants?.[0]?.athlete?.id;
    if (!id || !(p.shootingPlay || p.scoringPlay)) continue;
    const txt = `${p.type?.text || ""} ${p.text || ""}`.toLowerCase();
    const r = (players[id] ||= { pts: 0, fgm: 0, fga: 0, fg3m: 0, fg3a: 0, ftm: 0, fta: 0 });
    if (txt.includes("free throw")) { r.fta++; if (p.scoringPlay) { r.ftm++; r.pts += val || 1; } continue; }
    const three = txt.includes("three point") || txt.includes("3-pt") || val === 3;
    r.fga++; if (three) r.fg3a++;
    if (p.scoringPlay) { r.fgm++; if (three) r.fg3m++; r.pts += val; }
  }
  if (!any) return null;
  const hw = home.winner === true || (+home.score > +away.score);
  return { players, teams: { [homeId]: { won: hw }, [awayId]: { won: !hw } } };
}

/** Season totals from per-game clutch boxes: { players: { id: {...totals, games} }, teams: { teamId: { w, l } } }. */
export function sumClutch(games) {
  const players = {}, teams = {};
  for (const g of games) {
    if (!g) continue;
    for (const [id, s] of Object.entries(g.players)) {
      const t = (players[id] ||= { pts: 0, fgm: 0, fga: 0, fg3m: 0, fg3a: 0, ftm: 0, fta: 0, games: 0 });
      for (const k of Object.keys(s)) t[k] += s[k];
      t.games++;
    }
    for (const [id, r] of Object.entries(g.teams)) { const t = (teams[id] ||= { w: 0, l: 0 }); r.won ? t.w++ : t.l++; }
  }
  return { players, teams };
}
