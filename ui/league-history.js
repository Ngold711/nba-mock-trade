// NBA History: the league's story from the 1946 BAA to today, as a timeline of milestones by era.
// Milestones are hand-checked facts; the title counts, dynasties and the latest champion are computed from
// nba_history.json's champions list, so they update when that file does.
import { esc } from "./avatar.js";

export const KINDS = [["all", "All"], ["league", "League"], ["rules", "Rules"], ["records", "Records"], ["teams", "Teams"], ["firsts", "Firsts"]];
const LABEL = { league: "League", rules: "Rules", records: "Record", teams: "Teams", firsts: "First" };
export const ERAS = [
  [1946, 1959, "The founding years"], [1960, 1969, "Russell's Celtics"], [1970, 1979, "The ABA and the merger"],
  [1980, 1998, "Magic, Bird and Jordan"], [1999, 2013, "Going global"], [2014, 2100, "The modern NBA"]];
// [year, kind, title, detail]
export const MILESTONES = [
  [1946, "league", "The BAA is founded", "The Basketball Association of America is formed by arena owners on June 6, 1946 in New York."],
  [1946, "firsts", "The first game", "Nov 1, 1946: the New York Knicks beat the Toronto Huskies 68–66 at Maple Leaf Gardens."],
  [1947, "league", "First champion", "The Philadelphia Warriors win the first BAA title."],
  [1949, "league", "The NBA is born", "The BAA merges with the National Basketball League on Aug 3, 1949 and becomes the National Basketball Association."],
  [1950, "firsts", "The color barrier falls", "Chuck Cooper is drafted by Boston, Nat \"Sweetwater\" Clifton signs with New York and Earl Lloyd becomes the first Black player to appear in an NBA game (Oct 31, 1950)."],
  [1951, "firsts", "The first All-Star Game", "Played at Boston Garden on March 2, 1951."],
  [1954, "rules", "The 24-second shot clock", "Introduced for the 1954–55 season to end stalling; scoring jumps immediately."],
  [1957, "teams", "Pistons move to Detroit", "The Fort Wayne Pistons relocate to Detroit; the Rochester Royals move to Cincinnati the same year."],
  [1959, "firsts", "Wilt arrives", "Wilt Chamberlain wins MVP and Rookie of the Year in 1959–60, averaging 37.6 points and 27.0 rebounds."],
  [1960, "teams", "The Lakers go west", "The Minneapolis Lakers move to Los Angeles."],
  [1962, "records", "Wilt scores 100", "March 2, 1962 in Hershey, Pennsylvania: Chamberlain scores 100 against the Knicks and averages 50.4 points that season."],
  [1962, "teams", "Warriors to San Francisco", "The Philadelphia Warriors move to San Francisco; they become the Golden State Warriors in 1971."],
  [1963, "teams", "Nationals become the 76ers", "The Syracuse Nationals move to Philadelphia and take the name 76ers."],
  [1966, "firsts", "Russell coaches", "Bill Russell becomes the NBA's first Black head coach (player-coach of the Celtics) for 1966–67."],
  [1967, "league", "The ABA launches", "The American Basketball Association starts play with its red, white and blue ball and, from day one, a three-point line."],
  [1968, "teams", "Hawks to Atlanta", "The St. Louis Hawks move to Atlanta."],
  [1971, "teams", "Rockets to Houston", "The San Diego Rockets move to Houston."],
  [1976, "league", "The ABA–NBA merger", "Four ABA teams join the NBA for 1976–77: the Denver Nuggets, Indiana Pacers, New York Nets and San Antonio Spurs."],
  [1979, "rules", "The three-point line", "The NBA adopts the three-point line for the 1979–80 season."],
  [1979, "firsts", "Magic and Bird", "Magic Johnson and Larry Bird enter the league, starting the rivalry that defines the 1980s. The New Orleans Jazz move to Utah."],
  [1984, "league", "Stern and Jordan", "David Stern becomes commissioner on Feb 1, 1984; that June the Bulls draft Michael Jordan third overall. The Clippers move from San Diego to Los Angeles."],
  [1985, "rules", "The draft lottery", "The first NBA Draft Lottery sends the No. 1 pick (Patrick Ewing) to the Knicks."],
  [1985, "teams", "Kings to Sacramento", "The Kansas City Kings move to Sacramento."],
  [1988, "teams", "Expansion wave", "The Charlotte Hornets and Miami Heat begin play (1988–89), followed by the Orlando Magic and Minnesota Timberwolves (1989–90)."],
  [1992, "league", "The Dream Team", "NBA players go to the Olympics for the first time and win gold in Barcelona."],
  [1995, "teams", "The NBA goes to Canada", "The Toronto Raptors and Vancouver Grizzlies begin play."],
  [1996, "league", "50 Greatest Players", "The league names its 50 Greatest Players for its 50th anniversary."],
  [1998, "league", "The first lockout to cost games", "The 1998–99 season is shortened to 50 games."],
  [2001, "rules", "Zone defense allowed", "The illegal-defense rules are scrapped for 2001–02, with a new defensive three-second rule."],
  [2001, "teams", "Grizzlies to Memphis", "Vancouver's Grizzlies move to Memphis; the Charlotte Hornets move to New Orleans in 2002."],
  [2004, "teams", "Charlotte returns", "The expansion Charlotte Bobcats begin play, bringing the league to 30 teams."],
  [2005, "rules", "The age limit", "Players must be 19 and a year out of high school to enter the draft, starting in 2006."],
  [2008, "teams", "SuperSonics become the Thunder", "Seattle's franchise moves to Oklahoma City."],
  [2011, "league", "Lockout season", "A lockout shortens 2011–12 to 66 games."],
  [2012, "teams", "Nets to Brooklyn", "The New Jersey Nets move to Brooklyn; New Orleans becomes the Pelicans in 2013 and Charlotte the Hornets again in 2014."],
  [2014, "league", "Adam Silver takes over", "Adam Silver becomes commissioner on Feb 1, 2014."],
  [2016, "records", "73–9 and a comeback", "Golden State wins a record 73 games; Cleveland then comes back from 3–1 down to beat them in the Finals."],
  [2019, "rules", "Flatter lottery odds", "The three worst teams each get a 14% chance at the No. 1 pick."],
  [2020, "league", "The bubble", "The season stops on March 11, 2020 (COVID-19) and finishes in a bubble at Walt Disney World, where the Lakers win the title. The Play-In Tournament debuts there."],
  [2021, "league", "75th anniversary", "The league names its 75th Anniversary Team."],
  [2023, "records", "LeBron passes Kareem", "Feb 7, 2023: LeBron James becomes the NBA's all-time leading scorer, passing Kareem Abdul-Jabbar's 38,387 points."],
  [2023, "league", "The In-Season Tournament", "The first In-Season Tournament is won by the Lakers in Las Vegas; it is renamed the Emirates NBA Cup in 2024."],
  [2024, "records", "Banner 18", "The Celtics win their 18th championship, passing the Lakers for the most in NBA history."],
];

/** Title counts by franchise, longest streaks of consecutive titles, and the latest champion, from the data. */
export function titleFacts(champions = []) {
  const by = new Map();
  for (const c of champions) { const k = c.code; if (!by.has(k)) by.set(k, { code: k, name: c.champion, years: [] }); const f = by.get(k); f.years.push(c.year); if (c.year >= Math.max(...f.years)) f.name = c.champion; }
  const most = [...by.values()].sort((a, b) => b.years.length - a.years.length || a.years[0] - b.years[0]);
  const runs = [];
  for (const f of by.values()) {
    const ys = [...f.years].sort((a, b) => a - b); let s = ys[0], p = ys[0];
    for (const y of ys.slice(1).concat([Infinity])) { if (y === p + 1) { p = y; continue; } if (p - s >= 1) runs.push({ code: f.code, name: f.name, from: s, to: p, n: p - s + 1 }); s = p = y; }
  }
  runs.sort((a, b) => b.n - a.n || a.from - b.from);
  const latest = [...champions].sort((a, b) => b.year - a.year)[0] || null;
  return { most, runs, latest, seasons: champions.length };
}

export function timelineHtml(history, { kind = "all", logo = () => "" } = {}) {
  const champs = history?.champions || [];
  const f = titleFacts(champs);
  const items = MILESTONES.map(([year, k, title, detail]) => ({ year, k, title, detail }));
  if (f.latest && f.latest.year > 2024) items.push({ year: f.latest.year, k: "league", title: `${f.latest.champion} win the ${f.latest.year} title`, detail: `They beat the ${f.latest.runnerUp} ${f.latest.series}${f.latest.fmvp ? `; ${f.latest.fmvp} is Finals MVP` : ""}.` });
  const show = items.filter((x) => kind === "all" || x.k === kind).sort((a, b) => a.year - b.year);
  const stats = `<div class="lh-stats">
    <div class="lh-stat"><b class="num">${f.seasons}</b><span>champions crowned since 1947</span></div>
    ${f.most[0] ? `<div class="lh-stat"><b class="num">${f.most[0].years.length}</b><span>titles: ${esc(f.most[0].name)}, the most${f.most[1] ? `; ${esc(f.most[1].name)} ${f.most[1].years.length}` : ""}</span></div>` : ""}
    ${f.runs[0] ? `<div class="lh-stat"><b class="num">${f.runs[0].n}</b><span>straight titles: ${esc(f.runs[0].name)} ${f.runs[0].from}–${f.runs[0].to}, the longest run</span></div>` : ""}
    ${f.latest ? `<div class="lh-stat"><b class="num">${f.latest.year}</b><span>latest champion: ${esc(f.latest.champion)}</span></div>` : ""}
  </div>`;
  const most = `<h4 class="hist-h">Most championships</h4><ol class="lh-most">${f.most.slice(0, 8).map((t) => `<li><img src="${esc(logo(t.code))}" alt="" width="26" height="26" loading="lazy" referrerpolicy="no-referrer"><b>${esc(t.name)}</b><span class="num">${t.years.length}</span><small>last ${Math.max(...t.years)}</small></li>`).join("")}</ol>`;
  const eras = ERAS.map(([a, b, name]) => {
    const list = show.filter((x) => x.year >= a && x.year <= b);
    if (!list.length) return "";
    return `<h4 class="lh-era"><span>${a}${b < 2100 ? `–${b}` : "–today"}</span>${esc(name)}</h4><ol class="lh-line">${list.map((x) => `<li class="lh-item k-${x.k}"><span class="lh-y num">${x.year}</span><div><span class="lh-tag">${LABEL[x.k]}</span><b>${esc(x.title)}</b><p>${esc(x.detail)}</p></div></li>`).join("")}</ol>`;
  }).join("");
  return `<section class="card hist-card lh">
    ${stats}
    <div class="pills" data-hk="lhkind">${KINDS.map(([k, l]) => `<button type="button" data-v="${k}" aria-pressed="${kind === k}">${l}</button>`).join("")}</div>
    ${eras || `<p class="empty">Nothing in this category.</p>`}
    ${kind === "all" || kind === "teams" ? most : ""}
    <p class="poll-foot">Milestones are from the league's official history; title counts, streaks and the latest champion are computed from Hooptrax's champions list (${f.seasons} Finals, 1947–${f.latest?.year ?? ""}).</p>
  </section>`;
}
