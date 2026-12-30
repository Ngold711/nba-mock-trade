# NBA Mock Trade + Live

A trade builder and a live NBA hub backed by ESPN's public JSON feeds (no API key).

```
npm start          # http://127.0.0.1:8787  — trade builder at /, live hub at /live.html
npm test           # normalizers, cache/polling, and HTTP routes (Node 18+, no dependencies)
```

`PORT` and `HOST` are read from the environment. If your network only allows outbound
traffic through an HTTPS proxy, start with `NODE_USE_ENV_PROXY=1` (Node 22.21+) so Node's
`fetch` honors `HTTPS_PROXY`.

## Layout

| Path | What it does |
| --- | --- |
| `service/espn.js` | Endpoint URLs, `fetchJson` (10s timeout, one retry on network/5xx/429, JSON validation) |
| `service/normalize.js` | Pure normalizers for every feed, plus headshot helpers. Every field has a fallback |
| `service/store.js` | Cache + polling scheduler: per-resource freshness, in-flight dedupe, stale-on-error, backoff |
| `server.js` | Zero-dependency HTTP server: `/api/*` JSON + static UI. Keeps league feeds warm in the background |
| `ui/client.js` | Browser client. Uses the service when present; otherwise runs the same store in the browser against ESPN |
| `ui/avatar.js` | Headshot avatar with initials fallback (see below) |
| `ui/motion.js`, `ui/base.css` | Shared springs, bottom sheet, toast, design tokens |
| `index.html`, `live.html` | Trade builder and live hub |
| `data.js` | 2025–26 snapshot: fallback rosters, and trade-value ratings matched to live players by name |

## ESPN endpoints

| Resource | URL |
| --- | --- |
| Scoreboard | `site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard[?dates=YYYYMMDD]` |
| Game summary / box score / plays | `…/nba/summary?event={GAME_ID}` |
| Roster | `…/nba/teams/{TEAM_ID}/roster` |
| Injuries | `…/nba/injuries` |
| Standings | `site.api.espn.com/apis/v2/sports/basketball/nba/standings` (note: `/apis/v2`, not `/apis/site/v2`) |
| Transactions | `…/nba/transactions` |
| Teams (id ↔ abbreviation) | `…/nba/teams` |

Schema notes found while sampling the live feeds (Nov 2026):

- Scoreboard leaders carry `headshot` as a **string**; box scores, rosters and injuries use `headshot.href`.
- Injury entries have **no `athlete.id`**. The id is parsed from `headshot.href` or the player-card link.
- Rosters often omit `contract`; the current salary is in `contracts[]`, matched on `season.year`
  (2027 = the 2026–27 season). About half of a typical roster has no current-season row, so the UI
  falls back to the snapshot salary or shows "salary n/a".
- Standings stats are a list; they're looked up by `type`, since two entries share the name `differential`.
- ESPN uses `GS`, `NO`, `NY`, `SA`, `UTAH`, `WSH`. The API accepts those or `GSW`, `NOP`, `NYK`, `SAS`, `UTA`, `WAS`.

## Refresh policy

| Data | Fresh for |
| --- | --- |
| Scoreboard, a game is live | 20 s |
| Scoreboard, a game tips within 15 min (or is late starting) | 30 s |
| Scoreboard, next tip further out | until ~10 min before tip (max 15 min) |
| Scoreboard, nothing scheduled / all final | 15 min |
| Game summary | 20 s live · 2 min pregame · 60 min final |
| Injuries | 15 min |
| Standings, transactions | 30 min |
| Rosters | 60 min |

Intervals get ±10% jitter. On an ESPN failure the last good data keeps being served with
`meta.stale: true` and `meta.error`, and retries back off exponentially (capped at 5 min).
Clients poll the service at `meta.refreshInMs` and pause while the tab is hidden.

## API

All responses are `{ data, meta }`, where `meta` = `{ fetchedAt, stale, error, refreshInMs }`. A 502 is returned only if ESPN has never answered.

```
GET /api/scoreboard[?date=YYYYMMDD]
GET /api/games/{gameId}
GET /api/rosters/{teamIdOrAbbr}
GET /api/injuries[?team=ABBR]
GET /api/standings
GET /api/transactions
GET /api/teams
GET /api/health          # cache status per resource
```

## Headshots

Every normalized player has `id`, `headshot` (`https://a.espncdn.com/i/headshots/nba/players/full/{id}.png`),
`headshotSmall` (ESPN's resizer, about 8 KB instead of about 200 KB, used in lists) and `initials`.

`ui/avatar.js` renders the initials badge, in team color, underneath the photo. A capture-phase
`load` handler fades the photo in and hides the initials, since ESPN headshots are transparent cutouts.
A capture-phase `error` handler removes the `<img>` when the CDN returns 404, which happens for many
rookies, two-way players and new signings, so a broken-image icon never shows. Team logos use the same
fallback, with the abbreviation on the team color.

## Known limits

- Running without the service (static hosting) depends on ESPN allowing cross-origin browser requests.
  Most feeds send `Access-Control-Allow-Origin: *`, but `/teams` doesn't, and ESPN's CDN blocks some
  clients outright. The service is the reliable path.
- ESPN's feeds are undocumented and can change. The normalizers fall back field by field, and
  `npm test` includes malformed-payload cases.
- Salary matching is a simplified version of the CBA; see the note on the trade page.

## Mock Draft (`draft.html`)

Lottery simulator and mock draft for 2027–2029.

- **Lottery formats** (`LOTTERY_FORMATS` in `service/draft.js`, switchable in the UI):
  - **3-2-1 (default, approved May 2026 for the 2027–2029 drafts):** 16 teams, 37 balls. Seeds 1–3 get 2 balls and are
    "draft relegated", seeds 4–10 get 3, seeds 11–14 get 2, and seeds 15–16 get 1. All 16 picks are drawn. The relegated
    teams can't fall past #12: once the picks left before #12 only cover the relegated teams still undrawn, the draw is
    limited to them. Everyone else can fall to #16. Exact odds come from a dynamic program over the 2^16 drawn-team sets
    (bottom three: 5.4% #1, 16.5% top-3, 28.0% top-5, 60.5% top-10).
  - **2019:** 14 teams, 1,000 combinations, four drawings.
- **Exact odds:** `lotteryTable()` gives #1 %, top-4 % and floor for each seed (sequence enumeration for 2019, DP for 3-2-1).
- **Sim UX:** Sim Lottery switches the lottery card to **Simulated Order**: picks 1–16 with logos, ↑/↓ badges and swap or
  protection pills, scrolled into view. **Pre-Lottery Odds** is one tap away. Once you scroll down into the board, a floating
  **🎲 Sim Again (count) · Reset** pill sits above the tab bar.
- **Ties and restrictions:** tied records split their balls evenly, and their order is a coin flip. A team can be
  barred from #1 (the "Bar" toggle, per year), which removes its balls from the first drawing only.
- **Pick ownership:** `resolvePickOwnership(simulatedOrder, draftYear, config)` in `service/draft.js`
  applies `draft_picks_2027_2029.json` after every simulation and standings refresh. Rule types:
  `unprotected`, `protected` (`protectedRange`), `split_conveyance` (`routes`), and `swap_pool`
  (`assign` by `most_favorable` / `least_favorable` / numeric rank, conditional `overrides`, protected `exclude`).
  Rules marked `"verified": false` show "Terms unconfirmed" in the UI.
- **Prospects:** `prospects.json` holds 35 (2027), 30 (2028) and 30 (2029) players. College prospects are matched against
  ESPN's Division I rosters and carry `espnCollegeAthleteId` and
  `collegeTeamId`. `GET /api/college/{athleteId}?team={collegeTeamId}` returns live season averages,
  recent games and roster measurables, cached for 30 minutes. Headshots come from
  `https://a.espncdn.com/i/headshots/mens-college-basketball/players/full/{id}.png`, with the initials fallback.

## LiveWire ticker (`ui/ticker.js`, on `live.html`)

`mountLiveWire(el, { client, onSelect })` renders a market-tape rail that merges news, transactions,
injuries and the scoreboard (`service/wire.js` → `buildWire`, at most 25 items per source). It polls every
60 seconds. New items are inserted at the top while the row in view stays put, then the tape glides up with
a NEW flash; if you're hovering, a "N NEW" chip waits for you instead. The tape scrolls on
`requestAnimationFrame` and pauses on hover, focus, touch or a hidden tab. Reduced motion turns it into a
plain scroll list. Filters: ALL, MOVES, INJURIES, SCORES. Scores open the box score; trades and injuries
open a detail sheet; news links to ESPN.

## Awards (`awards.html`, `service/awards.js`)

`computeAwards({ players, prevPlayers, standings, prevStandings, starts, coaches })` is pure. New API routes:

| Route | Source | Cache |
| --- | --- | --- |
| `/api/players[?season=2026]` | ESPN `statistics/byathlete` (every player's season averages) | 30 min (24 h for past seasons) |
| `/api/standings?season=2026` | last season's standings (Coach of the Year baseline) | 24 h |
| `/api/starts` | games started, aggregated from regular-season box scores (finished games cached for good) | 6 h |
| `/api/coaches` | head coach from each team roster | 12 h |
| `/api/honors/{athleteId}` | career honors from the athlete overview | 24 h |
| `/api/news` | ESPN NBA news | 1 min |

- **Model:** AwardScore = production (Game Score–style) × (0.7 + 0.6 × team win %) × √availability.
  Projected games = GP ÷ team GP × 82. Under 65 earns a badge and keeps the player off the MVP, DPOY,
  Sixth Man, Most Improved and All-NBA ladders.
- **Inferred fields:** rookies are inferred (ESPN leaves `debutYear` blank for most players). ESPN doesn't
  publish All-Star selection counts, so ESPN career honors are shown instead.
- **Saved data:** My Ballot, My Picks and the exported card are stored in `localStorage`.

## App shell (`ui/shell.js`)

Every page calls `mountShell({ active })`, which provides:
- **Header:** brand, five-tab nav (Live, Trade, Draft, Awards, McConnell), the ● Live Sync pill and a 30 Teams switcher.
- **Mobile (under 768px):** a bottom tab bar with safe-area padding, and 16px inputs so iOS doesn't zoom.
- **LiveWire placement:** a fixed 300px right rail at 1100px and wider; below that, a slide-up drawer opened from the status pill.
- **Team Hub:** opened from the switcher or any `[data-team-hub]` badge. Shows record, seed, coach, the full roster with
  injury badges, and 2027–2029 pick inventory (`pickInventory()` in `service/draft.js`).
- **Player Quick-View:** opened from any `[data-player]`. Shows headshot, live season stats and *Open in Trade Machine*
  (`index.html#t=TEAM,_&a=TEAM:player>_`).

Each tool keeps its own `localStorage` keys (`draft:*`, `awards:*`, `mc:*`, the trade's URL hash); the shell never writes them.

## LiveWire behavior

The ticker scrolls with a CSS `@keyframes` animation (`translate3d(0,-50%,0)` over two copies of at most 25 items).
Duration is list height ÷ 45 seconds. Hover pauses it only under `(hover: hover) and (pointer: fine)`; the
⏸ Pause / ▶ Live button works everywhere, and the list scrolls by hand while paused. Polls never re-mount the running
list: new items wait behind "↑ N New Updates" and are applied on click or resume, while live scores update in place.

## McConnell (`mcconnell.html`, `service/mcconnell.js`)

Guess the mystery NBA player in 8 tries. All 30 rosters come from `/api/league`. Columns: Team, Conf, Div, Pos, Ht,
Age and #. Green means an exact match. Yellow means within 2 (with an arrow toward the answer) or a shared position.
Gray means no match.
- **Positions:** ESPN only reports G, F and C, so G-F and F-C come from the roster snapshot or from height.
- **Daily:** one mystery per calendar date, the same for everyone (a hash of the date over the pool sorted by ESPN id).
  Stats, streaks and the 1–8 distribution are stored locally.
- **Unlimited:** random mystery players, one after another.
- **Share:** copies the emoji grid.

## Brand: Hooptrax

- **Assets:** `public/logo.svg` (the mark), `public/favicon.svg` + `favicon-32.png`, `apple-touch-icon.png` (180),
  `icon-512.png`, and `og-image.png` (1200×630, used for OpenGraph and Twitter cards).
- **Theme:** one deliberate dark theme, with tokens at the top of `ui/base.css`: canvas `#0B0E14`, cards `#151B26`,
  borders `#232C3D`, amber `#F59E0B`, emerald `#10B981` and crimson `#EF4444`. Text is Plus Jakarta Sans; numbers
  use JetBrains Mono with tabular figures.
- **`HooptraxWatermark()`** (`ui/brand.js`) appears in the app footer, at the foot of every sheet and modal, on the
  exported ballot card, and as the last line of the McConnell share text.
- **Domain:** OpenGraph tags point at `https://hooptrax.com`. Link previews need that domain to serve this site.

## All-Star Voting (`awards.html`, `service/allstar.js`)

The Awards tab has two views: **All-Star Voting** and **Season Awards** (MVP, ROY, DPOY, All-NBA and the rest).

- **My Ballot / Live Model Projection**, with East and West tabs. Each conference has 5 starters on a court
  (2 backcourt + 3 frontcourt, the NBA ballot rule), 7 reserves and 3 honorable mentions.
- **One-tap voting:** "+" fills the next open matching starter slot, then a reserve slot, then an honorable mention.
  Tapping an empty slot targets it, filters the pool and focuses search. Tapping a filled slot offers
  Swap, Make captain, Remove and Player card.
- **The pool is never empty.** `buildPool()` merges sources by ESPN id: league-wide season stats, then all 30 live
  rosters, then the bundled `data.js` snapshot. ESPN's `leaders` endpoints currently return 500/404, so they aren't used.
  Conference comes from a fixed map, so a standings outage can't empty the list.
- **View & Share Ballot** draws a 1080×1700 PNG with the Hooptrax watermark. The ballot is saved in
  `localStorage` (`awards:ballot:v2`), and v1 ballots are migrated automatically.

## Platform upgrades (Nov 2026)

### Fast start
On startup the service fetches all 30 rosters at once (`Promise.allSettled`), plus standings, season stats and ratings,
and refreshes them in the background (league rosters and standings every 30 min). Each team's roster is primed into the
cache from the league-wide load, so `/api/rosters/:team` answers from memory. Pages show shimmer skeletons until data lands.

### Trade Machine (`index.html`, `service/trade.js`, `salaries_2026_27.json`)
- **Salaries:** live ESPN 2026–27 contract → the bundled ESPN contract snapshot (`salaries_2026_27.json`, by athlete id) →
  an estimate from experience and production (veteran minimum, rookie scale, rotation, starter). Estimates show an `est.` tag;
  no active player is ever $0.
- **`validateTrade()`** runs on every change: cap room absorption, over-cap matching (200% + $250K / outgoing + flat / 125% + $250K),
  a 100% limit at or over the 1st Apron after the trade, the 2nd-Apron aggregation ban, the Stepien Rule on 2027–2029 firsts
  (protected picks owed away count as gone; picks a team doesn't control can't be traded), and roster-size warnings.
  Cap thresholds are projections; edit `cba` in the JSON if official numbers differ.
- **Strict CBA Rules / Sandbox Mode:** sandbox keeps the math but unlocks links and image cards, marked "⚡ Sandbox".
- **Auto-save** to `localStorage` (`trade:workspace:v1`). **Copy Trade Link** encodes teams, ESPN player ids and picks as
  `?trade=<base64url>`; opening it on any page loads the Trade tab.
- **Share Image Card:** a 1080px-wide (2x) receipt drawn on a canvas. Images load with `crossOrigin="anonymous"`, falling back to
  `GET /api/proxy-image?url=` (ESPN image CDN only). Download, Copy Image, or the native share sheet.

### Mock Draft
Boards hold 75 (2027) and 65 (2028, 2029) prospects. Ranks past each hand-built board are a statistical board of real
Division I players from ESPN rosters, ordered by early-season production, class and size (`"board": "statistical"`).
Round 1 or Full Draft (60 picks; round 2 in record order, owners unchanged). The picker filters by position (PG/SG/SF/PF/C,
combos match both), origin (NCAA / International / High School), sorts by rank, height or PPG, and flags **Team Need** from the
drafting team's live roster.

### Awards tabs
All-Star · Season Races · **Weekly & Polls** · **2K27 Ratings**.
- Weekly: Players of the Week (seeded weeks 1–3, later winners detected from ESPN news headlines), honors schedule, MVP and
  Rookie ladders, and Hooptrax Live Polls (`GET/POST /api/polls`; one vote per poll per browser and IP; stored in `data/polls.json`,
  which resets on a fresh deploy).
- 2K27 Ratings (`/api/2k-ratings`, `service/ratings.js`, cached 6 h): players named in the Nov 2026 update keep that OVR and delta;
  everyone else is rated from live ESPN stats (percentile curve, capped at 93). Attributes, badges and 30 team ratings are computed.
  These are Hooptrax estimates, not official 2K data.

### Shell
- **Light / dark** toggle (Sun/Moon) next to 30 Teams, saved as `htx:theme`, applied before first paint. The logo's lower seams and
  the "Hoop" wordmark switch to deep slate in light mode.
- **Team Vault** (30 Teams or any team badge): record, seed, 3-2-1 lottery badge, payroll meter against cap/tax/aprons, roster with
  salaries and OVR, 2027–2029 picks, schedule and results (`/api/schedule/:team`).
- **Player Quick-View** shows 2K27 OVR and salary; **Compare** lines up stats, ratings and contract/profile with winners in green and
  exports a PNG card.
- The LiveWire ticker appears on Live only; other pages show a live dot on the Live tab.

### Live Game Center
Tap any game: linescore (Q1–Q4, OT), Box Score (away/home), Team Stats, and Play-by-Play, polling every 15 s while live.

### Home Screen app
`public/manifest.json` (standalone, icons 192/512/maskable), `apple-mobile-web-app-capable`, `black-translucent` status bar, and
light/dark `theme-color` tags. On iPhone: Share → Add to Home Screen.

## Trading floor + Tankathon + Basketball Reference (Nov 2026, round 3)

- **LED ticker board** (`ui/ledboard.js`, top of Live): three horizontal tapes in a black bezel: scores (`BOS 118 ▲ +4  LAL 114`),
  player market (tonight's leaders vs. season average, then 2K27 movers), and an injury/move wire. Each row runs one Web Animations
  transform (55 / 65 / 50 px/s) and keeps its position across data updates. A single ⏸ / ▶ button pauses all rows; nothing pauses on
  hover. Reduced motion shows static, swipeable rows. Game quotes open the Game Center, and player and injury quotes open Quick-View.
  The vertical LiveWire rail is retired.
- **Advanced stats** (`service/advanced.js`): TS%, eFG%, AST/TO, Hollinger Game Score (total rebounds weighted 0.4 because ESPN's
  league feed has no OREB/DREB split), and per-36, per-40 and totals scaling. **Per Game | Per 36 | Totals** toggles appear in Quick-View,
  Compare and the Team Vault roster; the choice is saved as `htx:statMode`.
- **Stat Leaders** (Live, below the games): top 25 in PPG, RPG, APG, SPG, BPG, 3PM, TS% and Game Score, filtered by All / East / West
  and by mode. To qualify, a player needs half the league-high games played, plus 15 MIN for Per 36 and 6 FGA for TS%.
- **Bio and draft pedigree** (`/api/bio/:id`): draft year, round, pick and overall number, college or country, age, height and
  weight, and experience at the top of Quick-View.
- **Team efficiency** (`/api/team-stats`, 60 min): possessions = FGA − OREB + TOV + 0.44·FTA; ORtg, DRtg, Net and Pace with league
  ranks, shown in the Team Vault header and in Game Center.
- **Draft:** Rem SOS (`/api/sos`: remaining opponents' win %, color-coded easiest to hardest), L10 and streak in the lottery table.
  Also a sim count badge, ↑/↓ rank-change pills, Reset, Mock Draft This Order, and **Sim 1,000x**: a Monte Carlo matrix with
  #1 %, Top 4 %, Top 10 %, Most Likely and average pick for all 16 lottery teams.
- **Pick Grid:** the 30-team 2027–2029 first-round matrix with Own / Traded (Unprotected) / Protected / Swap Pool pills, plus picks
  held from other teams.
- **Prospect stats:** Per Game | Per 40 | Efficiency (TS%, eFG%, AST/TO) in the picker (Nov 14 snapshot) and the scouting drawer
  (live ESPN college stats, now including FGA/FTA/3PA from the athlete stats endpoint).

## History hub + Ask Hooptrax (round 4)

### `nba_history.json`
Built by an offline generator that cross-checks editorial data against ESPN:
- **ESPN-verified:** career leaders (top 25 in points, rebounds, assists, steals, blocks and 3PM, from ESPN career totals; live for
  active players), single-season leaders since 1975–76, every player award and Finals MVP (checked against each player's ESPN award
  record; about 97% confirmed, `verified: false` on the rest), #1 picks and draft steals (ESPN draft records), and the 2026 Finals,
  awards and #1 pick (read from ESPN).
- **Editorial (no reachable feed):** Coach of the Year, retired numbers and years, franchise top-5 leaders (names only), official
  pre-1974 rebound totals, career figures for about 20 legends whose ESPN profiles have no stats (marked `editorial`), and lottery notes.

### UI
- **Team Vault → History & #s:** championship banner wall (year, opponent, series, Finals MVP), Finals losses, a retired-jersey
  gallery in team colors with HOF badges, and franchise top-5 leaders.
- **Awards → History:** all-time leaders (career or single season), a searchable and filterable Awards & Champions timeline
  (1947–2026), and draft history (2026 lottery picks, #1 picks since 1985, notable steals).
- **Compare** searches active players, the legends index, and ESPN's athlete search (`/api/search`). Legends compare on ESPN career
  averages (`/api/career/:id`).

### Ask Hooptrax (`/api/nba-chat`, `service/chat.js`, `ui/chat.js`)
- An "✦ Ask AI" pill in the header opens a slide-over chat with dynamic starter prompts, a 16px input, and player and team chips that
  open Quick-View or the Team Vault.
- **Gemini (free tier):** set `GEMINI_API_KEY` (locally in `.env`, which is git-ignored; on Render under Environment). Models are tried
  in order from `GEMINI_MODELS` (default `gemini-flash-latest, gemini-2.5-flash, gemini-3-flash-preview, gemini-3.5-flash`) with
  20 s timeouts. Each question gets a targeted DATA block: today's games, standings, the 3-2-1 projection, injuries, moves,
  2K27 ratings, and the players, teams and years mentioned (stats, salary, injuries, awards, titles, retired numbers).
  The system prompt restricts answers to the NBA and to the provided data.
- **Zero-key local engine:** with no key, after errors, or over the limit (15 AI calls per hour per IP), answers come straight from the
  live cache and `nba_history.json`: scores, standings, injuries, lottery, prospects, 2K27, salary and cap, retired numbers,
  champions, award winners and career leaders. Off-topic questions are declined.

## NBA 2K-style redesign (round 5)

**Draft (`draft.html`)**
- The header is decluttered to three controls: the year switcher (2027 | 2028 | 2029), **🎲 Start Draft Lottery**, and **⚙ Settings**.
- The Settings sheet holds:
  - Sim 1,000x Odds Matrix
  - Instant lottery
  - Round 1 / 2-Round
  - 3-2-1 / Classic 2019 format
  - Animations on/off
  - Mock draft actions: take board, auto-fill, projected order, clear picks
- **Lottery reveal stage:** an envelope countdown from pick 16 to pick 1, with a 3D card flip for each pick. Each card shows the logo, the jump or drop delta, and any trade or swap badge.
  - Teams that jump into the top 4 get a gold glow and a **LOTTERY JUMP!** tag.
  - Use **Skip to Results ⏭** to jump ahead, and **Proceed to Mock Draft →** at the end.
- **ON THE CLOCK banner:** shows the drafting team's color gradient, its logo, the pick number, and its top-2 positional needs.
  - Three actions: **Pick Player**, **Sim Pick**, and **Sim Rest of Draft**. The CPU takes a need fit from the top 3 available, otherwise the best available.
- **THE PICK IS IN card:** shows headshot, position, school or country, height/weight, and NBA comp. Turn animations off in Settings to sim instantly.

**Trade Machine (`index.html`), "War Room"**
- Each team card has a team-color header accent.
- Player tiles show headshot, 2K27 OVR badge, and salary.
- Pick cards are gold for 1sts and silver for 2nds, labeled with protection (for example "2027 1st • Unprotected / Protected top-4 / Swap pool · via XXX").
- Each team has a Salary & Apron meter showing the cap, tax, 1st apron, and 2nd apron.
- **PROPOSE TRADE** opens a GM verdict stamp:
  - **✓ TRADE APPROVED**, or **✕ TRADE REJECTED** with a front-office reason taken from the actual CBA failure.
  - A Sandbox Override switch and a Share Trade Card button.

## Hooptrax AI assistant (round 6)

**Opening it**
- The header button is gone. A floating 48px **Hooptrax AI** orb (dark/amber glass, sparkle-basketball icon) sits bottom-right, above the mobile tab bar and the safe area.
- On pages with a bottom dock (Trade Machine) or the draft's Sim Again bar, the orb lifts above them.
- It opens an 88vh sheet with **🕒 History**, **＋ New Chat** and **✕**. The input is 16px so iOS doesn't zoom.

**Answers**
- Answers stream in token by token.
- Replies can include tappable **stat cards**:
  - Player: headshot, team logo, PPG/RPG/APG, 2K27 OVR.
  - Game: logos, score or tip time in ET, live dot.
- Player and team names are linked chips.

**Conversations**
- Saved in `localStorage["hooptrax_ai_threads"]` as `{ id, title, updatedAt, messages[] }`. The title comes from the first question. The cap is 50 threads and 80 messages each.
- A new browser/app session, or coming back after 10+ minutes away, opens a fresh blank chat with 4 starter prompts. Moving between Hooptrax pages in the same session keeps the open chat.
- The History drawer lists threads newest first, with relative time and message count. Tap a thread to continue it.
- 🗑 deletes one thread. **Clear All History** needs a second tap to confirm.

**Server (`/api/nba-chat`, `{ message, history, stream: true }` → NDJSON `meta` / `delta` / `done`)**
- **Schedule cache:** yesterday, today and the next 14 days (16 dates, `America/New_York`) are fetched from ESPN's scoreboard in parallel at startup, then every 15 minutes.
- **Question slicing:** `service/chat.js` reads players, teams, years, dates ("tomorrow", "friday", "Nov 20", "this week") and intent (schedule, scores, injuries, standings, trade/cap, draft, 2k, history). Only the matching slice of data goes to the model.
- **Gemini:** uses `streamGenerateContent`. The first token must arrive within **6 s** or the reply comes from the local engine (under 100 ms). A model that returns 404/429 or times out is skipped for a cooldown.
  - Default model order: `gemini-3.5-flash-lite, gemini-flash-lite-latest, gemini-flash-latest`, overridable with `GEMINI_MODELS`.
  - `gemini-2.5-flash` returns 404 for new API keys.
  - In testing, the free-tier flash models often returned 429 or stalled, while flash-lite started answering in about 0.5 s.
- **Scope:** Gemini uses its own NBA knowledge for history (1946–2026), the live data for 2026–27, and declines non-NBA questions.
- **Limits:** 15 AI answers per IP per hour, after which the local engine answers.

## Round 7: Live home, tap-outside dismiss, fresh AI chats, trending trades, controlled-team drafts

1. **Live is the home tab.**
   - `/` (and the home-screen icon, `/?source=homescreen`) returns a 302 to `/live.html`.
   - Trade Machine links keep working: `/?trade=…`, `/index.html` and the share links all open the Trade page.
   - Hash links that land on Live are forwarded: `#t=…` (old trade links), `#trade`, `#draft`, `#awards`, `#mcconnell`.
2. **Tap outside to dismiss.** `dismissOnBackdrop()` in `ui/motion.js` is used on every backdrop: the shared bottom sheet (Team Vault, Quick-View, Compare, Game Center, Prospect Picker, Select Teams), the AI chat, the LiveWire drawer, draft Settings, THE PICK IS IN card and the trade verdict.
   - It closes on `pointerdown` (iOS Safari doesn't send `click` to plain divs), with `click` as the keyboard fallback.
   - Only taps on the backdrop itself count, so taps inside a sheet never close it.
   - It cancels the follow-up tap on touch, so closing never "taps through" to the page underneath.
   - The sheets sit beside their backdrop, not inside it, so they need no `stopPropagation` (which would also break app-wide link handling).
3. **Fresh AI chat on every close.** Closing with ✕, a backdrop tap or a swipe down on the top bar saves the conversation to History, and the next tap on the orb opens a blank chat. An answer still streaming when the sheet closes finishes in the background and is saved to its own thread.
4. **🔥 MOST TRADED & RUMORED** (`GET /api/trending-trades`, `POST /api/trade-adds`, `service/trending.js`)
   - **Live mentions (refreshed every 30 min):**
     - The server reads HoopsHype's RSS feed (`HOOPSHYPE_FEEDS`, default `/rumors/feed/`, then `/feed/`) and ESPN's NBA news feed.
     - It counts each active player's full name in recent items (21 days) that contain trade words. A mention in a headline counts double.
   - **User trade counter:** every player a Hooptrax user adds to a mock trade, counted once per visitor per 6 hours over a rolling 7 days, saved to `data/trade-adds.json`.
   - **Baseline:** a small weight for current rumor regulars (Murray, Green, Sabonis, Powell, Herro, Reid, Porter Jr., Randle, Davis, Williamson) so the strip is never empty. General ESPN headline mentions are a weak tiebreaker.
   - **Accuracy:** team, logo, headshot and salary always come from the cached 2026–27 ESPN rosters and the salary book.
   - **Strip:** a single row at the top of the Trade page. Tapping a card loads that player's team as Team A and puts him on the outgoing trade block.
5. **Mock drafts start at Pick #1 and you choose which teams to control.**
   - "Proceed to Mock Draft" (and "Clear picks") empties the board. Picks from an earlier mock no longer carry over and look like auto-simmed picks.
   - The **Select Teams to Control** sheet then opens with three presets (All 30 Teams, Lottery Teams Only, Clear Selection) and a 30-team grid that shows how many picks each team owns. The button reads **Start Draft (X Teams Controlled) →**.
   - The On the Clock banner shows **YOUR PICK** or **CPU**. On a CPU pick, **Sim to Next User Pick** runs CPU picks until one of your teams is up. **Teams (X)** lets you change your teams mid-draft.

## Round 8: accounts, private saves, Community Feed; retired-number audit

### Accounts and guest mode
- **Welcome gate:** on a visitor's first page in a session, a dismissible card offers **Create Free Account / Log In** or **Continue as Guest**.
- **Account pill:** the header pill shows `@username` and the favorite-team logo. Tapping it opens the profile.
- **Sign up:** email, `@username` (3–20 letters, numbers or `_`) and a password of at least 8 characters.
  - Passwords are hashed with **bcrypt** (`bcryptjs`, cost 11).
  - Sessions are an **HS256 JWT** in an `HttpOnly; SameSite=Lax` cookie (`Secure` on HTTPS), valid for 30 days.
  - Writes must be same-origin JSON (CSRF), and logins are rate limited.
- **Guests** get every tool, but their trade workspace, mock drafts and ballots are cleared at the start of each new visit (a new browser session). If a guest taps Save or Post, they're asked to create an account, and the save goes through as soon as they sign up, with their work intact.

### Saving and posting
- **🔒 Save Privately** and **🌎 Save & Post** (with an optional headline) appear in the Trade Machine verdict, the Mock Draft's "Draft complete" banner and ⚙ Settings.
- **Trade saves** keep the exact trade: teams, players, 2027–29 picks, the CBA verdict and its share-link code.
- **Draft saves** keep the year, format, lottery order and every drafted prospect.

### Profile
- Tabs: **Public Posts** and **🔒 Private Vault**.
- From any item you can view the full breakdown, switch Private ↔ Public, delete it (tap twice), or **Load into Sandbox** (`index.html?trade=…` / `draft.html?item=…`).
- You can also change your favorite team and log out here.

### Community Feed
- **Live → Feed** (`live.html#feed`), filtered by All, Trades, Mock Drafts or Top Upvoted.
- ▲ upvotes (one per account, toggles) and **Open in Trade Machine / Mock Draft** to remix a post.

### Storage
- `service/accounts-store.js` has one interface and two adapters:
  - **PostgreSQL** when `DATABASE_URL` is set. The schema is created on boot, with tables `users` and `saved_items` as specified, so accounts survive restarts and deploys. Works with free Supabase or Neon databases.
  - **JSON file** `data/hooptrax_users.json` otherwise (local development; written atomically).
- **Render:** set `DATABASE_URL` and `JWT_SECRET` (any long random string) in Environment. Without `DATABASE_URL`, accounts are lost on every deploy. Without `JWT_SECRET`, everyone is logged out on every deploy.
- **API:** `POST /api/auth/{signup,login,logout}`, `GET /api/auth/me`, `GET|POST /api/me`, `GET /api/me/items/{public|private}`, `POST /api/items`, `GET /api/items/:id`, `POST /api/items/:id/{update,delete,like}`, `GET /api/feed?type=&sort=new|top&offset=`.

### Retired numbers and Ask Hooptrax grounding
- **Audit:** `nba_history.json` retired numbers for all 30 teams were checked against team and NBA announcements in November 2026.
  - Added: **Derrick Rose #1** (CHI, Jan 24 2026), **Dell Curry #30** (CHA, Mar 19 2026) and **Michael Cooper #21** (LAL, Jan 2025).
  - Retirement dates were added for recent ceremonies: Carter (TOR/BKN), Shaq (ORL), Iguodala, Tony Allen and Pau Gasol.
  - Announced ceremonies that haven't happened yet are stored in `upcomingRetirements`: Lowry #7 (TOR, Jan 10 2027), Westbrook #0 (OKC, Feb 7 2027), Bogues #1 (CHA, Feb 11 2027) and Garnett #21 (MIN, Feb 28 2027).
- **One source:** the Team Vault's "History & Retired #s" tab and Ask Hooptrax read the same `nba_history.json`.
- **Ask Hooptrax:**
  - Retired-number questions get exact rows for one team, every team that retired a player's number, or all 30 teams as compact rows.
  - Champion and MVP questions get the full lists.
  - The system prompt makes that data ground truth over the model's training. League-wide answers aren't truncated (`maxOutputTokens` 4096).
- **Live check:** for jersey, Hall of Fame or honors questions that name a player or team, `liveVerify()` scans recent ESPN NBA news (the league feed plus that team's feed, 1.5 s budget) and adds matching headlines as `LIVE ESPN NEWS`.

## Round 9: privacy and data isolation

**Legacy purge**
- On every page, the first script deletes pre-account history from `localStorage` and `sessionStorage`: the old global AI chat list `hooptrax_ai_threads`, plus `hooptrax_ai_active`, `chat:v1` and the un-scoped `trade:workspace:v1`, `draft:v2:<year>`, `draft:simcount:<year>`, `awards:ballot(:v2)` and `awards:picks` keys.
- Those keys are never written any more, so nothing comes back.
- On the server, both storage adapters delete saved items and AI threads that have no owner (`userId` null or unknown) at start-up (`purgeOrphans()`).

**Guest mode keeps nothing**
- Personal work goes through `ui/scoped.js`. For guests it lives only in an in-memory Map, never in `localStorage`, and a refresh, a new tab or "Continue as Guest" wipes it.
- Guest AI chats live only in the chat module's memory.

**Members**
- Trade workspace, mock drafts and ballots are stored under `<key>::u:<userId>`, so two accounts on one device never share them.
- AI chat history is stored server-side in `ai_threads`, per user, newest 50 kept, behind `GET|POST /api/ai-threads`, `POST /api/ai-threads/:id/delete` and `POST /api/ai-threads/clear`.
- `/api/ai-threads`, `/api/saved-items` and `/api/profile` all require a session (401 otherwise), and every query filters by the session user's id.
- A thread id that belongs to someone else is never overwritten (409).

**Switching identity**
- **Log out:** ends the session, deletes that user's cached keys from the device, wipes memory and reloads clean.
- **Signing in:** loads that account's own data. A guest's in-progress trade, draft or ballot moves into the new account; the guest chat is dropped.
- **"Continue as Guest":** wipes guest memory and chats.
- **Mismatched session:** if the page's stored user id disagrees with the server (expired session, logout in another tab, a forged hint), the page fixes the hint and reloads once.

## Round 10: Player Encyclopedia

**Search**
- **🔍** in the header (every page) opens Player Search in the shared sheet. The input is 16px so iOS doesn't zoom.
- `GET /api/players/search?q=` matches as you type against:
  - every active 2026–27 player (cached league rosters);
  - every legend in `nba_history.json`;
  - ESPN's athlete search, only when local matches are thin, waiting at most 1.5 s.
- Ranking: exact name, then name prefix, then last-name prefix, with a fame boost (current PPG for active players, career points and MVPs for legends). "jordan" → Michael Jordan, "kobe" → Kobe Bryant.
- Featured pills when empty: Wembanyama, Dončić, LeBron, Jordan, Kobe, Rose, Curry.

**Profile**
- `GET /api/players/:id/full` and `service/player.js` assemble it.
- **Bio:** ESPN headshot (initials fallback), team logo or Retired / 🏛 Hall of Fame badge, jersey, position, height/weight, age and birthdate, college or country, draft (`Year • Rd • Pick #`), years pro. Active players add 2026–27 salary and the 2K27 OVR badge.
- **Trophy shelf:**
  - Championships: a season counts when the team the player finished it with won the title.
  - Finals MVP, MVP, DPOY, ROY, 6MOY and MIP come from `nba_history.json`.
  - All-NBA, All-Defensive and All-Star Game MVP come from ESPN honors.
  - Retired jerseys come from `nba_history.json`.
  - All-Star *selections* aren't in any free feed, so they aren't shown.
- **Career Stats:**
  - Every regular season from ESPN `/athletes/:id/stats`, with sticky Season and Team columns and `TOT` rows for traded seasons.
  - Career Averages and Career Totals rows.
  - **Per Game / Per 36 Min / Totals / Advanced** (TS%, eFG%, AST/TO, Hollinger Game Score).
- **Game Log (active players):** the last 15 games of 2026–27 from ESPN `/gamelog`, refreshed every 2 minutes while open. ESPN's game log has no +/-, so that column isn't shown.
- **Actions:** ⚖️ Compare Player (the existing Compare tool) and ⇄ Load in Trade Machine (active players). Player Quick-View gained a **📖 Full Profile** button.
- **Header on phones:** the signed-in account pill shrinks to the team-logo circle under 768px, and the "30 Teams" label hides under 480px, so the header fits from 320 to 1280px with the new button.

## Round 11: calmer, iOS-style architecture

- **Four tabs:** Live · GM Lab · Reference · Arcade. The header holds only the logo, 30 Teams, Account and Theme. The search button and status dot are gone, and a screen-reader status region replaces the dot. Tool pages show a `‹ GM Lab` / `‹ Arcade` back link where the logo would be.
- **Ask Hooptrax pill:** a labeled floating `✦ Ask Hooptrax` pill sits above the tab bar. On phones the body padding leaves room for it so it doesn't cover the last content.
- **Live:** the LED ticker and pills stay. Under Games is a League Leaders Snapshot (top 5 for PPG, RPG, APG, 3PM and TS%). **View Full Leaderboard →** opens the full 25-row explorer in a sheet.
- **Hubs:**
  - `gmlab.html`: launcher cards for the Trade Machine, 3-2-1 Lottery & Mock Draft, and All-Star Ballot / Awards / 2K27, each with live chips.
  - `reference.html`:
    - Encyclopedia search with filters: All, Players, Coaches, GMs / Execs, Owners.
    - Browse sheets: All-Time Leaders, Champions & Awards, Retired Jerseys, and the current 30 front offices.
  - `arcade.html`: a featured McConnell card with a streak pill, plus Coming Soon cards.
- **People data (`nba_people.json`):** coaches, presidents/GMs and owners. Current 30-team front offices and notable all-time figures carry `verified:true` plus a source only when the fact was checked against a 2026 report. Anything else is `verified:false` and is shown with a "?" marker. Head coaches always come live from ESPN.
- **API:**
  - `GET /api/people/:id`: profile with player, coach, exec and owner sections.
  - `GET /api/front-offices`: the 30 teams' coach, president, GM and owner.
  - `/api/players/search?role=coach|exec|owner`: returns people only. Without a role, players and people are merged.
- **Multi-role profiles:** a role switcher (Player Career | Coaching Career | Front Office / GM | Ownership) covers MJ, Bird, Riley, West, Kerr, Ainge, Rivers, Redick, Russell and Phil Jackson.
- **30 Teams Vault:** each team shows its Head Coach, Basketball Ops lead and Owner. Linked names open profiles.
- **ⓘ popovers:** on screens ≤900px they become a fixed bottom sheet with 16px gutters and close when you tap outside or press Escape.

## Round 12: Archive (search-first), complete people search, mystery Arcade cards

- **Archive tab** (`archive.html`; `reference.html` now redirects here, keeping `?role=` and `?q=`).
  - The bar reads Live · GM Lab · **Archive** · Arcade, with an archive-box icon.
  - A Spotlight-style search is the hero: 16px input, ✕ clear button, focused automatically on desktop, `/` focuses it, Escape clears it.
  - Role pills: All · Players · Coaches · Front Office · Owners.
  - The emoji browse cards are gone. Three text pills (All-Time Leaders, Champions & Awards, Retired Jerseys) open the same sheets as before.
- **Directory under the search** (when the search is empty):
  - All or Players: *Trending & Legends* from `GET /api/archive/featured`, i.e. this season's top scorers plus all-time legends, with headshots, team badges and per-game stats.
  - Coaches, Front Office or Owners: the full 30-team directory, with team logo, name, title, live team record or "since" year, and a `?` on unconfirmed names. Every row opens a profile.
- **Search coverage** (`/api/players/search`):
  - ESPN's NBA athlete search (`type=player&sport=basketball&league=nba&limit=25`) always runs in parallel with the local roster and legends caches. Results are merged, deduplicated and ranked.
  - With few local matches, a cold ESPN lookup gets up to 4.5s. A timed-out answer is sent `no-store`, so it's never cached.
  - `service/people.js` `directory()` builds a profile for every current head coach (live from ESPN rosters), every president/GM and every owner group in `nba_people.json`. All 30 teams × 3 roles are searchable and linked.
  - `nba_people.json` now holds 108 editorial people, including 75+ notable all-time coaches, executives and owners. Career W–L is given only for finished careers.
- **Wikipedia fallback** (`service/wiki.js`): when a coach, executive or owner isn't in the archive, the server asks Wikipedia's REST search and summary API. If that comes back empty (for example, rate-limited), the browser asks Wikipedia directly; it allows cross-origin requests.
  - Results show as bio cards: description, summary, the NBA teams the summary names, the span of years and the championship lines. Everything is labelled "From Wikipedia" and links to the article.
  - List, season and surname pages are dropped. Set `HOOPTRAX_WIKI=0` to turn off the server-side lookup.
- **Arcade:** the four placeholder games are replaced by frosted mystery cards: blurred silhouette bars (`filter: blur(4px)`), a centered `?` and a COMING SOON pill.
- **Ask Hooptrax clearance:** every main view gets `pb-28`-style bottom padding (7rem, plus the tab bar on phones), so the floating pill never covers the last card or button.

## Round 13: verified front offices, clean Archive profiles

- **Front offices:** all 30 teams' basketball-operations leads and owners were re-checked against current reporting on Nov 15 2026. Every entry in `nba_people.json` `teams` now has `verified:true`, a `source`, a `checked` date and, where known, a tenure start (`since`).
- **Corrections:**
  - Utah: Austin Ainge is president of basketball operations, with Justin Zanik as GM and Danny Ainge as CEO.
  - Denver: Josh Kroenke is president, with Ben Tenzer and Jon Wallace as EVPs. Denver has no GM title.
  - Detroit: Michael Blackstone is EVP.
  - Dallas: the Dumont family became controlling owners in November 2026.
  - Toronto: Bobby Webster is now EVP & GM.
  - Miami: Andy Elisburg is GM.
  - Orlando: Anthony Parker is GM.
  - New Orleans: Troy Weaver is SVP.
  - Charlotte: Jeff Peterson's title is now EVP & GM.
- **Head coaches:** still live from ESPN rosters. `coachSince` gives each current coach's start year, and it applies only while ESPN names that coach.
- **Profiles:** each one shows the person's current team, title and start year under their name, then a *Career highlights* card (titles, awards, signature moves, recent notes), then the role tabs. The source is shown at the bottom.
- **UI:** the `?` badges are gone from the Archive rows, search results, profiles and the 30 Teams Vault.

## Round 14: Spotlight-style Archive, legend data polish

- **Archive empty state:** with `All` or `Players` selected and an empty search, the page shows only the search field ("Search any player, coach, GM, or owner...", 16px), the role pills, the browse links and one chip row, then open space.
  - The chip row is **Recent Searches** (the last 8 profiles opened from search) with a `Clear` link. With no history yet, it shows four quick-try pills.
  - Recent searches are stored per account via `ui/scoped.js` (`archive:recent`). Guests keep them in memory for the visit only, in line with the round 9 guest-privacy rule.
  - The live scoring-leader and legends lists are gone, along with `/api/archive/featured`.
  - Typing searches players, coaches, GMs and owners immediately. `Coaches`, `Front Office` and `Owners` still open their 30-team directories.
- **Legend data:**
  - All 22 legends whose ESPN season logs didn't load now have career years, e.g. Larry Bird 1979–1992. This is a fallback table in the generator, also applied to `nba_history.json`.
  - Bird's draft line (1978, Rd 1, Pk 6, BOS) was added.
  - Profile career cards always show PPG/RPG/APG to one decimal.
- **Draft line:** a missing ESPN draft record is no longer shown as "Undrafted". A player who debuted before 1985 with no record anywhere simply has no Draft row.

## Round 15: complete draft pedigree for legends

- `nba_history.json` legends that ESPN's bio has no draft record for now carry `draftInfo` `{ year, round, pick, team, type }`. This covers 66 legends.
  - `type` is `nba`, `baa`, `territorial`, `aba` or `undrafted`; `team` is the drafting franchise's code at the time (PHW, MNL, CIN, STL, BUF, SDC, KCK…).
  - Picks were checked against Basketball-Reference and Wikipedia draft pages. Bill Bridges is the one legend left without data, because his 1961 pick couldn't be confirmed.
  - The generator applies the same table (`fillDrafts`).
- Profile headers (`draftLine` in `ui/encyclopedia.js`):
  - Regular pick: `1984 • Rd 1 • Pick #3 (CHI)`
  - Territorial: `1959 • Territorial Pick • PHW`
  - ABA: `1974 • ABA Draft • Rd 3 • Utah Stars`
  - BAA: `1948 BAA • Rd 1 • Pick #4 (NYK)`
  - Otherwise `Undrafted`, never `Rd null` / `Pick #undefined`.
- ESPN draft lines get the drafting franchise of that year (`draftTeamAt` in `service/player.js`): Kobe 1996 → CHH, Chris Paul 2005 → NOH, 1993 Washington → WSB.

## Round 16: GM Lab bento grid, centered Archive hero, footer clearance

- **GM Lab** (`gmlab.html`) is a three-card bento grid (no emoji tiles):
  - A dark obsidian hero card (*NBA Trade Machine*) spans both columns. It shows the most-rumored trade player's ESPN headshot over faint logos of the most-rumored teams, from `/api/trending-trades`.
  - *3-2-1 Lottery & Mock Draft* shows a #1 lottery ball and the live **#1 seed** (worst record) with its chance at the first pick under the 3-2-1 format. The format flattens the bottom three, so the label is "#1 Seed", not "#1 Odds".
  - *All-Star, Awards & 2K27* shows a diamond OVR badge and the live 2K27 #1 player from `/api/2k-ratings`.
  - Each card opens its tool, which shows a `‹ GM Lab` back link at top-left.
- **Archive:** with an empty search on All or Players, the hero is centered in the space between header and tab bar (at least 66vh).
  - It holds a 30px "Archive" title, the subtitle "Every player, coach, GM & owner since 1946", the rounded search bar, a single row of role pills, a 2×2 grid of quick tiles (recent searches once you have some) and one line of amber text links.
  - Typing, or picking Coaches / Front Office / Owners, docks the search to the top with a 380ms transition (none with reduced motion).
- **Footer:** `.app-footer` keeps `pb-24` (6rem, plus the tab bar and any Ask-pill lift) under its badge and disclaimer, so the floating ✦ Ask Hooptrax pill never covers them. That includes the Trade Machine, where the pill sits higher above the trade tray.

## Round 17: titles, unified Players directory, 2K27 ratings feed, grounded Ask Hooptrax, McConnell copy

- **Titles:** "3-2-1 Draft Lottery and Mock Draft" (GM Lab card, draft page title) and "All-Star Voting, NBA Awards, and 2K27 Ratings" (GM Lab card, awards page title and header).
- **Archive → Players:** opens straight into one unified A–Z directory (by last name) of every active player (live ESPN rosters) and every legend in the archive. That's 774 players today.
  - `GET /api/players/directory?filter=all|active|hof|top75|G|F|C&letter=K&offset=&limit=` is paged and returns a letter index.
  - The page shows filter pills (All, Active, Hall of Fame, Top 75, G, F, C), an A–Z jump bar and infinite scroll.
  - Hall of Fame means inducted as a player; Top 75 is the NBA 75th Anniversary Team. Both lists are in `service/directory.js`.
  - Search still reaches every NBA player through ESPN.
  - Archive-only legends (`x-…` ids) now open profiles too.
- **2K27 ratings:**
  - Official OVRs come from a ratings feed instead of code: the bundled snapshot is `ratings_2k27.json`. Set `RATINGS_FEED_URL` to a JSON endpoint (format in `service/ratings-feed.js`) and it is re-read on every ratings refresh (6 h, or `RATINGS_TTL_MIN`).
  - Feed values (OVR and any attributes) override the snapshot. The last good copy is kept in `data/ratings-feed.json`.
  - `/api/2k-ratings` reports `source`. Players not in the feed are still estimated from live ESPN stats and labelled as estimates.
- **Ask Hooptrax:**
  - The system prompt starts with today's date (US Eastern). It forbids answering records, stats, rosters, injuries or standings from memory: use the DATA block, then Google Search, otherwise say it can't confirm.
  - Gemini calls carry the `google_search` grounding tool (`GEMINI_SEARCH=0` turns it off). On a quota error it retries without search and pauses search for 10 minutes.
  - All-time career leaderboards are live: active players' ESPN career totals, plus games the ESPN season line hasn't counted yet. They're re-sorted every 30 minutes and served to the chat and to `/nba_history.json`.
  - Leader questions get live 2026-27 season leaders.
- **McConnell card:** "Daily NBA Wordle — guess the mystery NBA player in 8 tries using team, conference, division, position, height, age and jersey-number clues."

## Round 18: every player in NBA/ABA/BAA history, Show More paging

- **`scripts/sync-all-nba-players.ts`** builds **`all_players.json`**: 5,467 players, one row per person, deduplicated by Basketball-Reference id. Run it with `node --experimental-strip-types scripts/sync-all-nba-players.ts`; downloads are cached in `scripts/.cache/`, and `--refresh` re-downloads them.
  - Each row has its leagues, a position and **G/F/C groups** (every player has one, from the career position, then the season positions, then height), career years (first season start – last season end, e.g. Kareem 1969–1989), Hall of Fame role, Top 75 flag, NBA.com person id (headshots) and ESPN id where known.
  - Sources: the open, Basketball-Reference-derived [bball-reference-datasets](https://github.com/sumitrodatta/bball-reference-datasets) (career and season files) and [nba_api](https://github.com/swar/nba_api)'s static player index (NBA.com ids).
  - The build fails if the Top 75 isn't exactly 76 honorees, or if any player lacks a G/F/C group.
- **Hall of Fame:** all 180 inductees who played. 155 were inducted as players; Riley, Phil Jackson, Larry Brown, Attles, Embry and others went in as coaches or contributors and are badged "HOF coach" / "HOF contrib.".
- **Directory:** `/api/players/directory?filter=…&q=…&letter=…&offset=…&limit=25` merges the index with live ESPN rosters. Active players keep team badges, ESPN ids and live status, and appear under their roster names. Matching ignores suffixes and punctuation ("Jimmy Butler III" = "Jimmy Butler", "AJ Green" = "A.J. Green"). Rookies not yet in the index are added.
- **Archive → Players UI:**
  - Shows 25 rows, then a **Show More (Showing 25 of N) ⌄** button that adds 25 per tap.
  - The count resets to 25 on any filter pill, A–Z letter or search change. In the Players view the search box filters the directory.
  - Headshots try NBA.com's CDN, then ESPN, then the initials badge.
  - Players ESPN knows open their full profile, found via `/api/players/resolve?name=`; the rest open a short index card.

## Round 19: AwardScore and 65-game rule fixes, live re-ranking

- **65-game rule** (`ruleStatus` in `service/awards.js`): a player only drops off the MVP, DPOY, Sixth Man, Most Improved and All-NBA ladders once 65 games are out of reach.
  - That means an 18th missed game, or a confirmed long-term absence on ESPN's injury report (season-ending, "out indefinitely", or a return date that pushes the misses past 17).
  - Before that, a borderline pace shows an informational "Pace NN" badge and the score isn't touched.
  - Previously, projected games under 65 (e.g. Dončić, 11 of 14) demoted players in November.
- **AwardScore:** live per-game production (Game Score blend), plus a TS% adjustment vs. league average (weighted by shot volume), × (0.75 + 0.5 × team win %), plus a top-6 seed bonus. The old `× √availability` term, which docked missed games a second time, is gone. ROY and DPOY no longer dock missed games either; small-sample guards remain. COY's change vs. last season is shrunk toward 0 until ~20 games.
- **Live updates:**
  - Stats and standings caches are now 15 min (from 30).
  - The server watches the scoreboard every 2 minutes and force-refreshes stats, standings and injuries as soon as another game goes final.
  - The page re-runs both models every 5 minutes (and when you return to the tab), and shows "Live model · stats & standings updated N min ago" above the model toggle.
- **Audit:** neither the award nor the All-Star models contain hardcoded players or overrides. All-Star selection uses the same AwardScore with no 65-game rule.

## Round 20: site-wide real-time audit

- **Transactions:** ESPN's own transactions feed currently ends on Nov 13; Hooptrax's cache wasn't the cause.
  - `service/transactions.js` and the custom `transactions` loader in `service/espn.js` now merge ESPN with NBA.com's official player-movement JSON (`TRANSACTIONS_NBA=0` disables it). Moves both sources report are de-duplicated, newest first.
  - New "Contract" type (guarantees, options, extensions). Cache is 15 min, refreshed again whenever a game goes final.
  - `GET /api/transactions/status` reports when the feeds were last synced and each source's newest move.
  - Live → Transactions shows "Last synced N min ago · newest move <date>", with a warning when the sources haven't posted for 36+ hours.
- **After every final:** the server force-refreshes season stats, standings, injuries, transactions, team net ratings, remaining SOS, 2K27 ratings and all 30 rosters, so lottery odds, awards, All-Star, ratings and the Archive's active badges all recalculate. Games-started (3 h) and coaches (6 h) caches were shortened.
- **McConnell:** the daily puzzle date is now US Eastern (it used the device's local date), so everyone gets the same mystery player and it rotates at midnight ET. An open page rolls over to the new puzzle at midnight ET, or prompts if a game is in progress.
- **Bug sweep:** one capture-phase image-error handler in `ui/shell.js` covers every page. A failed headshot or logo tries its `data-alt` URL, then hides, so the initials badge shows. The draft page's ⓘ "Explain pick" buttons got a 44×44 touch target. A browser crawl of 20 views (every tab, sub-view and Archive role) found no NaN/undefined cells, broken images, dead API calls, overflow or console errors.
- **Still static by necessity:** 2026–27 contracts (`salaries_2026_27.json`, as of Nov 14) and future pick ownership (`draft_picks_2027_2029.json`) have no free live source, so they're dated files. The awards Player of the Week list is a record that also picks up new winners from ESPN news.

## Round 21: RealGM transactions source, spacing fix

- **Transactions sources:** ESPN, NBA.com player movement, and now **RealGM's Wiretap RSS** (`service/transactions.js` `parseRss` / `realgmTransactions`).
  - Only headlines with both a move verb (sign, waive, guarantee, trade, acquire, assign, recall, convert, suspend, exercise, decline, extend, claim) and an NBA team name count as moves.
  - Duplicates across sources are matched by team, ±36 h and shared stemmed words.
  - `TRANSACTIONS_REALGM=0` disables RealGM; `TRANSACTIONS_REALGM_URL` overrides the feed.
  - Spotrac is not scraped: its terms prohibit automated scraping and it publishes no feed.
- `/api/transactions/status` reports `espn`, `nba` and `realgm` separately. The Live sync line lists each responding source's newest move, and turns amber only when every one of them is 36+ hours old.
- **Spacing:** the Live list shows the date/team line above the description (no more "MINSigned"), and the LED Wire has space after the team symbol.

## Round 22: Live → News (official moves vs. rumors)

- The Live sub-tabs are Games | Standings | Injuries | **News** | Feed. Games is still first and the default, and Feed (Community Feed) is unchanged. The 4th tab's heading is now "News".
- Inside News, pills **All | Official Moves | Rumors & News** filter on the client (no reload).
- `service/transactions.js` tags every row with `category`:
  - **`move`**: ESPN and NBA.com transaction logs, plus RealGM headlines reporting a completed move with no speculation language. Badges: Signed / Waived / Trade / Contract / Assigned / Suspended.
  - **`rumor`**: other RealGM Wiretap NBA items, with kind `rumor` (trade talk, availability, interest, "report", "could", "expected to"…; see `RUMOR_RE`) or `news` (other league reports). Badges: amber "Rumor" / grey "News".
  - Moves are de-duplicated across sources; up to 60 moves + 40 rumors, newest first. Non-NBA Wiretap items are dropped.
- `/api/transactions/status` reports `newest` (official moves only), `newestRumor` and counts. The amber lag warning is based on official moves.
- The LED Wire shows official moves only. Ask Hooptrax gets official moves and, separately, rumors labelled "NOT official".

## Round 23: ESPN News + Shams Charania in Live → News, source attribution

- **New sources** in `service/transactions.js`, merged by the `transactions` loader every 3 minutes:
  - **ESPN NBA news** (`espnNewsItems`): stories and headline news only. Recaps, previews, videos, fantasy/betting, other sports and listicles are dropped. Team comes from ESPN's tags; reporter from the byline.
  - **Shams Charania feed** (`shamsItems`): any RSS. The default is a Google News search for "Shams Charania" NBA stories; set `SHAMS_RSS_URL` for another feed and `TRANSACTIONS_SHAMS=0` to disable. Google News titles' " - Outlet" suffix becomes "(via Outlet)".
  - Existing sources: ESPN and NBA.com transaction logs, RealGM Wiretap.
- **One classifier** (`classifyNews`) for all sources:
  - `move`: a completed move (move verb, no hedging), or, for insiders only (Shams / ESPN reporters / "sources"), a reported agreement ("is signing", "agreed to a … deal"), which gets kind `agreed` and an **Agreed** badge.
  - `rumor`: kind `rumor` for trade chatter and speculation (`SPECULATION_RE`), `news` for injuries, lineups, coaching and other reports.
- **Attribution:** every row has `sourceAttribution` ("Per Shams Charania", "Per Brian Windhorst", "Per Bobby Marks", "Per ESPN", "Per RealGM", "Per NBA.com"), shown under each headline in the News tab.
- **Dedupe:** the same story from ESPN, Shams and RealGM appears once. Moves win over rumors; the order is logs, ESPN News, Shams, RealGM.
- `/api/transactions/status` adds `espnNews` and `shams`, and the Live sync line lists them ("ESPN News Nov 16 · Shams …").

## Round 24: stricter trade classification, Arcade games

**News classifier**
- The bare word "trade" never marks an item as an official move.
- A trade counts as a move only when it's completed or agreed: "traded", "trade X to the Y", "trade for", "acquire(s/d)", "send(s) … to", "deal(s) … to", "complete/finalize/agree to a trade".
- Trade demands, buzz roundups, "latest on trades", trade targets, contract explainers, intel, "working on", "exploring", "open to", mailbags and power rankings are always Rumors & News (`ROUNDUP_RE` in `service/transactions.js`).
- The status line uses capitalized source labels from the server: ESPN, NBA.com, ESPN News, Shams, RealGM.

**Arcade** (McConnell stays featured at the top):
- `hilo.html`: Higher or Lower.
  - Two modes: 2K27 OVR, and 2026–27 PPG/RPG/APG for players with 5+ games and 18+ minutes.
  - Flip reveal with count-up, streak, and best score per mode in localStorage. Arrow keys work.
- `whoplays.html`: Who He Play For?
  - 10 rounds, a 10-second shot clock, and four team choices with logos.
  - Points are 100 + 15 per second left, times a streak bonus.
  - Draws from live rosters but excludes 85+ OVR stars. Recent movers are weighted ×4 and journeyman veterans ×2.
  - After each guess it shows the latest official move.
- `tierlist.html`: Tier List Maker.
  - S (coral), A (orange), B (yellow), C (green), D (blue) and F (purple) rows above an Unranked tray.
  - One pointer handler covers drag-and-drop (mouse and touch, with edge auto-scroll) and tap-to-select then tap-a-tier. Tapping a ranked player returns it to the tray.
  - Categories:
    - The five positions and Top 25, from the live 2K27 feed. Positions are approximate: ESPN lists most forwards as "F", so SF/PF are split by rebounding vs. three-point profile.
    - 2026–27 rookies (live rosters with 0 years of experience).
    - The All-Time Top 75 (76 honorees).
    - All 30 teams.
  - Each category's board is saved in localStorage. Reset and Copy (a text summary) are available.
  - **Post to Feed** saves a public `tierlist` item. Feed cards have a "Tier Lists" filter, and "Open Tier List" loads the list read-only.
- New saved-item type `tierlist`. The Postgres CHECK constraint is migrated automatically on startup.

## Round 25: official 2K27 sync, Who He Play For? difficulty, tier list starters, Arcade art

**Official NBA 2K27 ratings only** (`service/ratings2k.js`, served at `/api/2k27-ratings`; the old `/api/2k-ratings` path still works).
- Hooptrax no longer estimates any 2K rating from box scores. Players without an official OVR aren't listed anywhere.
- Attribute bars, badge counts and team ratings appear only when the official feed supplies them.
- Sources, in order:
  1. `RATINGS_FEED_URL`: the primary official feed.
  2. `RATINGS_FEED_URL_2`: an optional cross-check. It fills players the primary lacks, and every OVR disagreement is logged; the primary always wins.
  3. The last verified sync, saved at `data/ratings-feed.json`.
  4. The bundled `ratings_2k27.json` (18 official players from the Nov 2026 update).
- Synced every 30 minutes (`RATINGS_TTL_MIN`), at start-up and after games go final. A failed upstream fetch keeps the last verified dataset.
- Sync status is at `/api/2k27-ratings/status`. The GM Lab 2K27 tab shows "Last synced with Official 2K27".
- Feed JSON: `{ source, asOf, players: [{ name, ovr, delta?, team?, attributes?, badges? }], teams?: [{ team, ovr, offense?, defense? }] }`.
- Hooptrax doesn't scrape 2k.com or 2kratings.com. Point `RATINGS_FEED_URL` at an official export you're allowed to use.

**Who He Play For?** has three difficulty modes, a face-only grayscale crop while the clock runs (no collar or team colors), color on reveal, and a separate best score per mode:

| Mode | Pool | Clock | Shown before guessing | Points |
|---|---|---|---|---|
| Easy | 2K27 OVR 80–89 or 26+ MPG | 12 s | Position · years pro | 1× |
| Medium | 2K27 OVR 74–79 or 12–25 MPG, plus recent movers | 10 s | Position | 1.5× |
| Hard | 2K27 OVR < 74 or < 12 MPG (two-way, deep bench, pickups) | 8 s | Nothing | 2× |

- The top 12 stars are never used. Official OVR decides the band when a player has one; otherwise minutes do.

**Tier List Maker**
- **30 Starting PGs / SGs / SFs / PFs / Cs:** each team's #1 at that slot on ESPN's live depth charts (`/api/starters`, `service/starters.js`).
  - Exactly one player per team, and no player in two slots.
  - If a team's depth chart is missing, its top-minute players fill the slots by listed position.
- **Top 25:** official 2K27 OVR first, then 2026–27 PTS + REB + AST. Rookies are sorted the same way.
- **Deduplication:** every pool is deduplicated by player id and normalized name.
- **"+ Add any player":** searches the full NBA/ABA/BAA archive and blocks duplicates. Added players are saved with the list (storage key `tiers:v2:*`).

**Arcade:** the four game cards show mini UI previews in place of plain squares:
- McConnell: a Wordle guess row.
- Higher or Lower: 97 vs ? rating cards.
- Who He Play For?: a silhouette inside a shot-clock ring.
- Tier List Maker: an S/A/B grid.

## Round 26: Archive sections, five-position resolver, live starting fives, all-time tier lists

**Archive**
- All four sections are links on the Archive screen (2×2 on phones, one row on wider screens). The history sheet has the same four tabs, and each link opens its own tab:
  - All-Time Leaders
  - Champions & Awards
  - Retired Jerseys (new tab: every franchise's numbers, names, years and Hall of Fame marks, plus upcoming retirements)
  - Draft History
- **Leaderboards:** each stat pill reads only its own list (`careerLeaders[key]` / `singleSeason[key]`). Each list is labelled with its stat ("Career Points · PTS", "3PM"), and the All-Time Leaders link always opens on Career Points. Live boards: LeBron 43,606 PTS, and 3rd in assists (12,092) ahead of Kidd (12,091).
- **Legend headshots:** official NBA.com headshots load first (`nbaId` from `all_players.json`, e.g. Reggie Miller → 397), then ESPN, then initials. `avatar()` takes `headshotAlt` for the second try.

**Five-position and starting-lineup resolver** (`service/lineups.js`, served at `/api/lineups`, `/api/positions` and `/api/starters`)
- **Primary position** for every active player, in order: the official 2K27 position (when the ratings feed has a `position` field), then ESPN's depth chart slot. A player ESPN rosters as a forward is never placed at a guard slot (Michael Porter Jr.: SG → SF).
- **Starting five:** the players who started each team's latest completed game (box score `starter: true`), placed by the lowest-cost slot assignment.
  - An injured starter's replacement holds the spot. The starter returns the night he starts again: lineups refresh every 30 minutes and right after games go final.
  - Teams with no game yet use their depth chart.
- **Everywhere it's used:** Tier List starters, McConnell clues (PG/SG/SF/PF/C; a neighbouring position turns yellow), Who He Play For?, Archive G/F/C filters for active players, and the 2K27 ratings list.

**Tier List Maker**
- The five "30 Starting …" lists come from those starting fives: one player per team, never duplicated.
- New All-Time Point Guards / Shooting Guards / Small Forwards / Power Forwards / Centers lists: 25–28 curated legends and active greats each (`service/alltime.js`).
  - Names are resolved against the full archive, with official headshots.
  - Namesakes go to the Hall of Famer.

**Round 26 follow-up:** Who He Play For? headshots stay in full color. The tight chin-up crop (`scale(1.42)`) alone hides the collar while the clock runs, then zooms out to `scale(1)` on the answer or at the buzzer.

## Round 27: official sneaker deals, Whose Kicks?, sneaker tier list

**Sneaker deals and signature lines** (`service/sneakers.js`, served at `/api/sneakers`)
- Only official brand deals and signature lines are tracked (model counts, e.g. LeBron: Nike · 23 Signature Models; Kyrie: Kyrie 1–8 Nike + KAI 1–3 Anta). Nightly game-worn PEs are never tracked, and players without a verified deal show nothing.
- **Sources:**
  - `sneakers.json`, the bundled dataset.
  - `SNEAKERS_FEED_URL`: an endorsement-directory export in the same JSON shape, re-read daily. The last good copy is kept in `data/sneakers-feed.json`.
- **News listener:** every 15 minutes it checks the news pipeline (ESPN News, Shams, RealGM).
  - A headline naming a player plus "signs … deal with <brand>" switches his brand; the old line is kept as history and the headline is shown as the source.
  - "Sneaker free agent" or a split marks him a free agent.
  - Signature-shoe launches are attached as news.
  - Model counts change only through the dataset or feed, never from a headline.
- **Archive profiles:** a full-width "Kicks & Deal" row, e.g. "Nike · 23 Signature Models · LeBron 1–23" or "New Balance · Brand Athlete".

**Arcade**
- **Whose Kicks?** (`kicks.html`, 5th card, "23 SIGS" tag art): 10 rounds, a 10-second shot clock, 4 choices. Three question types:
  - signature line → player
  - player → brand
  - signature count → player (the wrong choices always have different counts)
- **Tier List Maker:** new "Active Signature Sneaker Lines" preset, ordered by most models first.

## Round 28: production platform, phase 1 (rules, worker, tool-calling AI, 5-team trades)

**Global UI rules**
- **Naming:** the Archive tab is now **Almanac** (the URL `archive.html` is unchanged, so links keep working).
  - Team Vault → Team Hub, Private Vault → Private Saves.
  - No "Vault", "Reference" or "War Room" text anywhere in the UI.
  - Live Games and News are unchanged.
- **Typography:** SF Pro first in the font stack (`-apple-system`), with Plus Jakarta Sans as the fallback. Tabular numbers on every stat table and number.
- **No placeholder graphics:** the silhouette art is gone; the Who He Play For? card shows a team-colored monogram. Missing headshots fall back to monogram initials. McConnell's silhouette hint stays off by default.

**Production**
- With `PORT` set (Render), the server listens on `0.0.0.0`. The background sync worker (live polling, schedules, rumors) starts only after the port is bound.
- Daily **7:00 AM ET** full refresh (DST-aware) of standings, season stats, injuries, transactions, rosters, ratings, lineups and sneaker deals, on top of the continuous TTL polling.
- The JSON API already sends `access-control-allow-origin: *`; there are no localhost-only locks.

**Ask Hooptrax: tool calling** (`service/chat-tools.js`). Gemini must call four server-side lookups for any stat, score, roster, schedule, injury or cap question:
- `get_live_or_recent_games(date, team)`
- `get_player_profile_and_stats(player_name, season)`
- `get_team_roster_and_standings(team, season)`
- `search_historical_records(query_type, …)`

Every prompt includes the current America/New_York date and time, the 2026–27 season and today's slate. Empty lookups return "That stat or game data isn't available yet". Up to 3 tool rounds run (7 s budget), then the answer streams with tool calls off. `GEMINI_TOOLS=0` reverts to the old DATA block + search grounding.

**Trade Machine:** 2–5 teams (UI, share links, saved posts).

## Round 29: HoopGrids + Shot Clock: Deep Bench, historical player facts in Postgres

**Historical data** (`scripts/build-player-facts.ts` → `player_facts.json`, mirrored to Postgres `nba_players`)
- Covers 5,163 NBA/BAA players through the current season, built from the open Basketball-Reference-derived dataset (sumitrodatta/bball-reference-datasets). Champions and Finals MVPs come from `nba_history.json`.
- Per player:
  - franchise stints mapped to today's 30 franchises
  - career totals and qualifying season bests (40+ games)
  - 50/40/90 seasons
  - MVP, DPOY, ROY, 6MOY and MIP
  - All-Star, All-NBA and All-Defensive selections
  - titles and Finals MVPs
  - draft slot and round, college, decades, active flag
  - per-team season lines
- The server loads the file into memory for instant lookups. On start-up, with `DATABASE_URL` set, the same rows are upserted into `nba_players` (only when the build changes).
- Rebuild: `node --experimental-strip-types scripts/build-player-facts.ts --refresh`.
- No birth-country data, so there is no "International Player" category.

**HoopGrids** (`grids.html`, `service/grid.js`, `/api/arcade/grid*`)
- **Grid:** 3×3, 9 guesses. 60 categories: all 30 teams, tenure, eras, career and season stats, awards, draft slots and 8 colleges. Every cell is validated server-side to have 3+ answers. Grids are deterministic per seed.
- **Pick %:** every correct pick increments `grid_pick_counts`. Each square shows the player's face (NBA.com → ESPN → team-colored monogram) and his live pick %. Rarity = sum of pick % (+100 per empty square); lower is better.
- **Modes:** Normal, Hint (valid-answer counts per square) and Reverse (9 players are given; pick the 3 row and 3 column categories, 3 checks).
- **Grids:** Daily with ‹ › archive arrows, Unlimited (never repeats a seen seed: localStorage plus account history), leaderboard, answers reveal, emoji share and Post to Community.

**Shot Clock: Deep Bench** (`deepbench.html`, `service/deepbench.js`, `/api/arcade/deepbench-*`)
- 7 rounds, a 25-second clock, up to 700 points. Prompts come from 22 templates with explicit era bounds.
- Wrong guesses never end a round; the round ends on a valid answer or the buzzer.
- **Scoring:** answers are ranked by fame (All-Star/All-NBA/MVP/titles/longevity) within each prompt's answer pool into Common 10 · Familiar 25 · Uncommon 40 · Rare 60 · Deep Bench 80 · Hidden Gem 100. Stars are capped at Familiar, and a pick chosen by 25%+ of players drops a tier. Every prompt has at least one Hidden Gem, and the gems are revealed after each round.
- **Modes:**
  - Daily
  - Unlimited (zero repeats via localStorage plus account history)
  - 6 Themed Chapters: Bench Mob, Rim Protectors, Draft Night Steals, Beyond the Arc, Finals Flashback, Team Journeys
  - Untimed Practice Lab (not saved)
- Round-by-round receipts, personal bests, the first completion and the leaderboard are saved in `arcade_history`. Share and Post to Community.

**Postgres tables:** `grid_pick_counts`, `arcade_history`, `nba_players`. The JSON fallback store mirrors the same methods. Saved posts get a new `arcade` type.


## Round 30: AI trade generator, social layer, Google sign-in, live game companion, My Team, Daily Gauntlet

**AI Trade Generator** (`service/ai-trade.js`, `POST /api/ai-trade`, the ✨ AI Trade button on the Trade Machine strip)
- **Inputs to Gemini:**
  - Live 2026–27 rosters, resolved salaries, payroll and apron tier, and owned picks (2027–2033) for both teams.
  - Trade restrictions from the live transactions feed. Offseason signings are locked until Dec 15, in-season signings for 3 months, and players acquired by trade in the last 60 days are left out. `override: true` lifts the restrictions.
  - Real trade rumors involving either team.
- **Validation:** every proposal is mapped onto real roster ids and owned picks, then run through the 2026–27 CBA engine:
  - salary matching
  - first and second apron rules
  - the second-apron aggregation ban
  - the Stepien Rule
- **Retries:** a failure is sent back to the model with the exact errors, up to 3 retries. Only a legal deal is returned, as a Trade Machine link.
- **Limits:** 12 AI trades per hour per user or IP.
- **Trade rumors:** stored in the `trade_rumors` table every 2 hours from HoopsRumors, CBS and Yahoo RSS (`RUMOR_FEEDS`), HoopsHype, ESPN news, Shams and RealGM. Readable at `GET /api/trade-rumors`.

**Community**
- **Votes:** ▲/▼ on every post (`item_votes`). Upvotes stay in `likes_count`, so "Top" sorting is unchanged.
- **Comments:** threads with one level of replies (`comments` table, target `item:<id>`). Authors can delete their own.
- **Counter Trade / Remix Draft:** opens the deal with `?counter=<id>`. Posting from there saves `parent_id` and shows "↪ Counter".
- **Badges:** tap a `@handle` to see their favorite team, daily arcade streak, and best HoopGrids and Deep Bench scores (`GET /api/users/:handle`).
- **Share:** ↗ copies `/p/<id>`, a page with dynamic Open Graph and Twitter tags for iMessage, X and Discord previews that redirects to the post.
- **Moderation** (`service/moderation.js`) for posts, comments, game threads and display names:
  - Slurs are blocked and common profanity is masked.
  - It rejects link-stuffing, character floods and repeated messages.
  - Comments are rate-limited to 8 a minute and 300 a day per user.

**Google sign-in** (`service/google-auth.js`)
- Set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` and `APP_URL`. The authorized redirect URI is `${APP_URL}/api/auth/google/callback`, and the server logs the exact URI at start-up.
- It links accounts by Google id, then by verified email; otherwise it creates an account with a unique `@handle`, display name and avatar.
- Without those variables the button is hidden and email sign-in works as before.
- The profile sheet edits `@handle`, display name and favorite team.

**Live game companion** (Game Center sheet)
- A win-probability chart from ESPN's own per-play home win %.
- Triple-Double Watch (two stats at 10+ and the third at 7+) and 40-Point Watch (30+ live) pills.
- A live **Game Thread** (`game:<eventId>` comments) that refreshes every 12 s.

**My Team and Daily Gauntlet**
- **My Team** (signed-in users with a favorite team, at the top of Live; `GET /api/my-team`): record and seed, streak, L10, next and last game, injuries, and cap/apron status.
- **Daily Gauntlet** (Arcade): today's HoopGrids, Deep Bench and McConnell (Mystery Player), with a combined streak and a shareable recap.

**Mock Draft CPU:** team needs now come from the site-wide PG/SG/SF/PF/C resolver, not ESPN's G/F/C.

**Ops**
- `GET /api/admin/export` with header `x-admin-secret: $ADMIN_SECRET` (16+ characters) downloads users (no password hashes), posts, votes, comments, arcade history and rumors.
- Public APIs read the warm caches. No visitor request triggers its own ESPN fetch except first views of a not-yet-cached player, game or team, and those are then cached.

## Round 31: Arcade fixes + live intelligence engine

- **Whose Kicks?** Questions come from `sneaker_trivia.json`: 65 hand-checked facts covering 60+ players. `service/kicks-trivia.js` builds the run. A prompt never contains the answer's first or last name, their initials, a nickname alias, or a namesake brand (for example, "Curry Brand" is asked as Under Armour). Each run asks one question per player. Players are excluded via localStorage and the signed-in user's `arcade_history`.
- **Zoom In** (`zoom.html`):
  - Each puzzle is a real NBA.com headshot (ESPN fallback), proxied through a signed token so the image URL can't give the answer away.
  - The view starts 4.5× on one facial feature and zooms out to 3.5×, 2.6×, 1.9× then 1.3×. Points by guess: 500, 400, 300, 200, 100.
  - Modes: Daily, Unlimited Streak, and a Deep Pool hard mode (1,000+ players).
- **Intel engine** (`service/intel.js`), every 2 hours:
  - Sources: ESPN NBA and college news JSON, ESPN and NBA.com RSS, HoopsRumors, CBS and Yahoo. Articles go into `news_intel`, keyed by a hash of URL or GUID.
  - Each article is classified as draft, mvp, rookie, allstar, power, trade or injury.
  - Gemini JSON extraction runs on up to 8 new articles per pass. A name is kept only if it appears in the article text, and draft names must already be on our 2027 board.
  - `draft_prospects` holds the consensus rank: the mean of the Hooptrax board and every source board from the last 45 days. It also holds the pick range and the newest sourced blurb. Stats stay in `prospects.json`.
  - MVP, Rookie and All-Star ladders add up to +12%, +12% and +8% to award scores. The 65-game rule is unchanged.
  - Trade and injury tags show on the trending trade block and are fed to Ask Hooptrax.
  - API: `/api/intel/recent`, `/api/intel/narrative`, `/api/draft-prospects`.
  - "Synced with … · Updated …" pills and a Recent Intel drawer appear on the Mock Draft, Awards and Trade Machine pages.

## Round 32: "Hardwood Classic" brand system

- **Theme.** Light mode is now the default: a cream (`#F6F3EB`) canvas with faint court-line and wood-grain textures, `#FDFBF7` cards, leather-orange (`#D95D24`) accents, forest-green (`#1B4332`) banners and navy (`#132238`) text. Dark mode is an optional navy (`#0D1622`) canvas. Headers use a heavy italic display face (the system SF Pro Display; no web font), and numbers are tabular.
- **Logo.** `ui/brand.js` draws an italic **H** with three speed-tracks running into a pebbled orange ball, plus the italic wordmark. `node scripts/build-brand-icons.mjs` regenerates the favicon, the PWA and Apple touch icons (a green squircle with court lines) and `public/logo.svg`.
- **Trax mascot.** `ui/mascot.js` has `traxSvg(mood)`, `traxPop(mood, msg)` and `traxLoading(text)`, with five moods:
  - `referee`: CBA cap or apron fails, arcade misses.
  - `coach`: the Ask Hooptrax orb and chat, plus the intel pills.
  - `dribble`: loading and empty states.
  - `hype`: CBA-legal trades, A+ draft steals and arcade streaks.
  - `detective`: the Arcade hero card.
  - The sneakers use plain stripes; there are no brand marks.
- **Header.** A centered emblem and wordmark between green and orange rules.
- **Live.**
  - A My Team bento card: record, seed, next game, and Team Info / Roster / Trades / Cap / Schedule tiles. Guests can pick a team, saved in this browser.
  - A forest-green SCORES / MOVERS / NEWS ticker.
  - Game cards show a LIVE pill, TV network, the top performer with his ESPN headshot, and a two-tone win-probability bar (ESPN in-game data, so it appears on live games only).
- **GM Lab.**
  - A forest Trade Machine card with a live rumor preview from `/api/rumor-preview`: real rosters and salaries, run through the strict CBA validator. If the rumor names no partner, the preview pairs the player with the team that has the most cap room and labels it.
  - A hardwood lottery card showing the #1 seed's odds.
  - An All-Star & 2K27 card with a holographic OVR shield and Trax peeking from the corner.
- **Almanac.**
  - An editorial header with a gold trophy illustration and a frosted-glass search box.
  - Filter pills: All, Players, Coaches, GMs, Owners, Teams. Teams opens a 30-team picker.
  - Bento cards:
    - Today's Top Performers: points leaders from tonight's games, or last night's.
    - All-Time Leaders: from `nba_history.json`, with category tabs.
- **Arcade.**
  - The Daily Gauntlet card gets a green header, a flame streak counter and a checkmark per game.
  - A Detective Trax hero card for Mystery Player (McConnell).
  - Color-blocked tiles: cream, navy, orange and green.
- **Player photos.** All photos are real NBA.com or ESPN headshots. When one is missing, the fallback is a team-colored circle with the player's initials.
- **Home Screen icons (iOS/Android).** `public/apple-touch-icon.png` (180×180, opaque), `public/icon-192.png` and `public/icon-512.png` are static PNGs (green court squircle, cream H, orange ball) built by `scripts/build-brand-icons.mjs`. The server also serves them from the site root (`/apple-touch-icon.png`, `/apple-touch-icon-precomposed.png`, `/icon-192.png`, `/icon-512.png`), which is where iOS looks for them. Every page links `<link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png?v=3">`, and the manifest lists only root-path PNGs. `test/brand.test.js` checks the sizes and links.
- **Header favorite-team button.** It shows your team's logo (from your profile, or a guest's My Team pick) and opens that team's page. With no team chosen, it opens the 30-team picker.
- **Arcade hero.** Detective Trax's card leads with Mystery Player and also links Zoom In and Deep Bench.

## Round 33: mobile polish, 48h Trending Trade Block, AI trade archetypes, NBA Wordle hero + card previews

- **Mobile:** the "Hooptrax" wordmark never wraps; the duplicate favorite-team header button is gone; zero horizontal scroll at 375–430px. Live game cards keep scores clear of the headshot and put the top performer on their own bottom row (`25 PTS • 6 REB • 6 AST`, no rating field).
- **🔥 Trending Trade Block (`service/trending.js` `rankRumors`):** players ranked by recency-weighted rumor mentions over a rolling 48 hours (weight `1 − age/48h`, headline must read as a trade rumor). A player who has actually been traded (team changed, or an "acquired by trade" CBA lock) drops off and his stale rumor rows are deleted. Shows "Updated Xm ago from live NBA rumors"; re-ranks every 15 minutes. Tapping a player or a suitor pill loads the Trade Machine with that player and partner.
- **✨ AI Trade Generator:** build around any player or any team; four types (Contender Role-Player Upgrade, Star Blockbuster, Salary Dump / Apron Relief, Multi-Team with 3 or 4 teams). Archetype rules go into the prompt and are re-checked after the CBA check inside the same 3-retry budget. Auto-chosen partners skip second-apron teams. `GET /api/ai-trade/players` feeds the search box. Summaries naming a player who isn't in the deal are replaced.
- **NBA Wordle:** "Mystery Player"/McConnell titles renamed to NBA Wordle; it has its own featured hero at the top of Arcade with a clue-grid preview (colors only, no answer).
- **Card previews (`ui/previews.js`):** every Arcade and GM Lab card shows a mini UI render with real data: HoopGrids (today's headers + your solved cells and rarity), Zoom In (4.5× crop), Whose Kicks?, Who He Play For? (masked card + 10s clock), Deep Bench (round card, 25s ring, 100 PT HIDDEN GEM), Tier List (real headshots), Higher or Lower, Trade Machine (salaries + green CAP LEGAL pill), Lottery (top-4 live odds) and All-Star (top 5 by 2K27 OVR, labeled as such).

## Round 33b: live URL

- Until a custom domain exists, every absolute link (canonical, `og:url`, `og:image`, share text, watermark link, Google OAuth default `APP_URL`, feed user agent) points at `https://nba-mock-trade.onrender.com`. Watermarks read "Hooptrax".

## Round 34: HoopGrids grid preview, Who He Play For? card, NBA Niche

- **HoopGrids card:** a solved 3×3 grid with real logos / category headers. Shows the viewer's own solved cells for today; otherwise yesterday's daily grid (no spoilers), each cell filled with a real valid answer and its real share of community picks. A cell nobody picked yet shows `1/N` (one of N valid answers) instead of an invented percentage.
- **Who He Play For? card:** a desaturated real headshot with the jersey masked, a 10s badge and three team-guess pills (none marked as the answer).
- **NBA Niche:** "Shot Clock: Deep Bench" is renamed NBA Niche on the Arcade card, game header, Daily Gauntlet, profile badges, saved posts and share text. The 80-point rarity tier is now "Deep Cut". Mechanics are unchanged (7 rounds, 25-second clock, 100-point Hidden Gem). The page URL (`deepbench.html`) and the `deepbench` game id stay, so existing leaderboards, history and links keep working.

## Round 35: instant cards, response cache, warm DB

- **HoopGrids card:** the tall card is a flex column; the preview container is `flex: 1` with `justify-content: flex-end`. The solved 3×3 grid draws synchronously on mount from data the server inlines into `arcade.html` (`<script id="boot-data">`), else the viewer's last cached copy, else the bundled snapshot in `ui/boot-snapshot.js`; the live preview (`GET /api/arcade/grid-preview`) replaces it in the background. The grid is yesterday's daily (no spoilers) with one real valid answer per cell and its real share of community picks; `1/N` when nobody has picked that cell yet. Photos: ESPN, then NBA.com, then initials.
- **Trade Machine card:** never shows an empty message. Same inline → cached → bundled order. The server builds the deal from the latest rumors in `trade_rumors`; with no usable rumor it builds a real deal from today's rosters (a high-payroll team's $12–35M player to one of the roomiest teams), validated by the CBA engine and labeled "Cap-Legal Trade Preview · Hooptrax pick from today's rosters".
- **Response cache:** read-heavy GETs are answered from memory, serialized and gzipped once: scoreboard 30 s, game summaries 15 s, injuries/news/transactions and rumor endpoints 2 min, standings/stats/rosters 5 min, ratings/prospects/AI player list 10 min. User-specific routes and unseeded random grids are never cached. Responses carry `x-cache: HIT|MISS`.
- **Compression + static cache:** JSON and text assets are gzipped (`/api/league` 297 KB → 32 KB); static files are held in memory with ETags (304 on revalidation).
- **DB warm-up:** `pg.Pool` uses `keepAlive: true`, `idleTimeoutMillis: 30000`, `connectionTimeoutMillis: 10000`, and ignores idle-client drops. `GET /api/health` runs `SELECT 1` and reports `db` and `dbMs`, so a 5-minute uptime ping keeps the service and the database warm.
- **Tab prefetch:** once a page is idle, `ui/shell.js` prefetches the other three tabs' HTML, modulepreloads the shared modules and warms their first API calls (skipped on Save-Data / 2G).

## Round 36: OAuth env hygiene, Top Performers on Live, search-first Almanac

- **Google sign-in:** `APP_URL`, `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` go through `cleanEnv()` (`.trim().replace(/\/+$/, "")`) before `redirect_uri` is built, so a pasted trailing newline (`%0A`), spaces or slash can't cause `redirect_uri_mismatch`. A value that is blank after trimming turns Google sign-in off.
- **Live:** the League Leaders snapshot is replaced by **Today's Top Performers**: the top scoring line from every live or finished game on the day shown (ESPN game leaders, ESPN headshots), with REB/AST when the same player leads his team in them, a matchup badge with both logos (live games highlighted) and the game clock. Before tonight's tip-off it shows last night's.
- **Almanac:** both leaderboard boxes are gone; the page is the search bar, the All / Players / Coaches / GMs / Owners / Teams filters and the four quick picks, sitting in the upper third. The orange quick-links are now pills and include **2026–27 League Leaders** (the full per-game / per-36 / totals board, moved to `ui/leaders.js`) next to All-Time Leaders, Champions & Awards, Retired Jerseys and Draft History.

## Round 37: Standings hub (Regular Season / NBA Cup / Playoffs)

- **Collapsed by default.** Live → Standings opens on a compact card with the season, `East #1 • West #1` and a competition badge (e.g. `NBA Cup · Quarterfinals`, with a red dot while a knockout or playoff game is live). Tap it to expand.
- **Auto-selected competition.** `GET /api/standings-hub` returns a `phase` from today's ESPN scoreboard: any game with an NBA Cup note → `cup`; a Play-In/playoff game, or an off day after the last regular-season date and before the season's end → `playoffs`; otherwise `regular`. A 3-pill control (Regular Season / NBA Cup / Playoffs) lets viewers switch freely.
- **Standings | Bracket in every mode.**
  - Regular Season: East/West 1–15 with W, L, PCT, GB, L10, STRK and labeled Playoffs 1–6 / Play-In 7–10 / Lottery lines (team abbreviations under 480px so every column fits). Bracket: projected Play-In (7v8, 9v10) and First Round (1v8, 4v5, 3v6, 2v7).
  - NBA Cup: six group tables (W-L, point differential, group winner / wild card badges) plus each conference's wild-card race. Bracket: Quarterfinals → Semifinals (Las Vegas) → Championship with live and final scores; unscheduled times read "Time TBD".
  - Playoffs: seeds 1–10 with Play-In results and series records; full bracket (Play-In → First Round → Conference Semifinals → Conference Finals → NBA Finals) with series scores and next game times. Before the postseason starts it shows the projected bracket and links to last season's real playoffs (`?season=last`).
- **Data.** `service/standings-hub.js` (pure, tested in `test/standings-hub.test.js`) works over ESPN scoreboard days fetched by the server; finished days are cached permanently, others for 60s, and the route is response-cached for 60s.
- **Honest labels.** ESPN doesn't publish Cup group letters, so groups are derived from the group-play schedule and numbered within each conference (`East Group 1–3`). Official names can be supplied through `cupFromGames(..., groupNames)`. Point differential uses final scores (no Cup tiebreaker caps are applied). Playoff seeding for a projected bracket is "if the season ended today".

## Round 38: Step-by-step Back navigation, sneaker render for Whose Kicks?

- **Navigation stack (`ui/nav.js`).** Every page visit is recorded in a session stack (`htx:nav`), and every in-page screen (sheets such as Team Hub → Player → Compare, Game Center, League Leaders, profiles, and Ask Hooptrax) pushes a history entry.
  - The header shows `< Previous` (e.g. `< GM Lab`, `< Arcade`) whenever there is a previous page. It pops exactly one step using a real history traversal, so the iOS edge-swipe and the browser back button stay in step.
  - Sheets have their own `< Back` in the top-left, labeled with the screen underneath (`< Celtics`, `< Tatum`, `< 2026–27 League Leaders`, or the page name on the first screen). Back re-shows that screen with its scroll position and handlers.
  - Tapping a bottom tab, the top nav or the logo resets the stack to that tab's root. The sheet's **X** closes the whole overlay and drops all of its steps.
  - `sheet.open({ replace: true })` swaps a screen without adding a step, and `navLabel` sets what a Back to that screen says.
- **Whose Kicks? visual (`ui/sneaker-art.js`).** The flat shoe outline is replaced by a detailed render: mesh upper with sheen, heel counter, padded collar and pull tab, stitched toe cap and side panel, laces through eyelets, cushioned midsole with a heel window, and a translucent herringbone outsole.
  - It is unbranded and the colorway is illustrative (stable per question). It is never presented as a specific player's real shoe, so it can't leak an answer.
  - The Arcade card shows it with a live preview question ("Which Hornets guard wears 'LaFrancé' & 'Toxic' colorways?") and LaMelo Ball / Anthony Edwards / Ja Morant pills. The anti-leak check is covered in `test/nav-kicks.test.js`.

## Round 39: Ambient NBA ticker backdrop

- **`ui/ambient.js` (mounted by the shell on every page).** A fixed, full-screen layer of 8 evenly spaced ticker lanes. Odd lanes scroll left → right and even lanes right → left, at 50–80s per cycle. It uses compositor-only CSS transforms and is `pointer-events: none` and `aria-hidden`.
  - It pauses with `prefers-reduced-motion`, while the tab is hidden, and while a sheet or Ask Hooptrax covers the page.
  - Light mode: base `#FAF8F4` with forest, navy and leather text at 6.5–7% opacity. Dark mode: base `#0A0D12` with white, emerald and orange text at 7.5–9%. Faint lane hairlines echo court lines.
- **Live content (`GET /api/ambient-ticker`, `service/ambient.js`, cached 90s).** Lanes carry today's and yesterday's scores and tip times, nightly points leaders from real box-score leaders (▲), season per-game leaders (PPG/RPG/APG/BPG/SPG/3PM, minimum games played), the 2026–27 cap/tax/apron lines from `salaries_2026_27.json` (labeled PROJ. because they are projections), and the latest ESPN news and transactions.
  - The last payload is kept in localStorage, so the next page paints the lanes instantly.
  - An empty source shows court accents, never placeholder numbers.
- **Foreground stays crisp.** The layer sits under the root stacking context (z-index −1). Every card, table, bar and sheet keeps its solid surface (light `#FDFBF7`, dark `#121721`) with a 1px edge.
  - Bars stay frosted (`backdrop-filter`).
  - Cards are solid rather than blurred, because `backdrop-filter` on a card would break the fixed-position popovers inside it.
  - The few translucent controls that sit directly on the page (segmented controls, date and gear buttons, Almanac quick-link pills) now paint their tint over an opaque surface, so nothing shows through them.

## Round 40: Full-viewport ticker wall, LED box and Whose Kicks? removed

This round replaces the Round 39 backdrop, the Round 2 LED board and the Whose Kicks? game (Rounds 27/38). Those sections above are kept as history.

- **`<StockTickerWall />` (`ui/ticker-wall.js`, mounted by the shell on every page).**
  - A fixed, full-viewport wall of 38px ledger rows (at least 20; 24 on a phone) from behind the header down behind the tab bar.
  - Its own surface is the frosted glass: `rgba(248,247,244,.78)` light / `rgba(18,20,24,.82)` dark with `blur(10px)` over the court texture. Ledger lines are `rgba(0,0,0,.06)` / `rgba(255,255,255,.07)`.
  - Quotes are 12px / 600 mono, tabular numbers, `.04em` tracking. ▲ is green `#1E7E50` and ▼ / OUT is red `#C83E3B` (lighter equivalents in dark).
  - Each row loops at 26–44s with a GPU `translate3d` keyframe, alternating direction. Its phase comes from the wall clock, and the data is cached in localStorage (`htx:tickerwall`), so moving between tabs never visibly resets it.
  - It pauses for `prefers-reduced-motion`, a hidden tab, and an open sheet or chat.
- **Live data (`GET /api/ticker-wall`, `service/ticker-wall.js`, cached 60s).** Each pool fills its own rows:
  - Scores (`BOS @ ATL 7:00P` ET, `MIL 118 • NYK 114 F`).
  - Box-score movers vs. the player's season average (`SELLERS 13P ▲ +7.0`).
  - Season leaders (`DONCIC 35.9 PPG ▲ #1`).
  - Official 2K27 ratings only (`Y. LENDEBORG 2K 83 ▲ +10`).
  - ESPN injuries (`INJ: D. MURRAY PHX (OUT) ▼`, `(DAY-TO-DAY)`).
  - News, and the cap lines, labeled `(PROJ.)`.
  - An empty source leaves its rows to the other pools; nothing is invented.
- **Tappable quotes.**
  - Every quote is a `<button>` (the container is `pointer-events: none`).
  - The wall sits under the page at z-index −1 (paints the same as wall 0 / foreground 10). Page wrappers still cover it as hit targets, so a capturing click handler forwards a tap only when it lands on exposed whitespace: no surface, no text, nothing interactive.
  - Where a tap goes:
    - A score opens that game's box score (in place on Live, otherwise `live.html?game=`).
    - A player opens the Almanac profile.
    - An injury or news quote opens Live's Injuries or News view.
  - Mouse hover (or a press on touch) over exposed area pauses that row and underlines the quote.
- **Legibility.**
  - Cards, bars and controls keep solid surfaces.
  - Floating titles, ledes and view headings get a soft halo in the wall's glass colour.
  - The footer note sits in a frosted pill.
- **Removed.**
  - The dark LED box on Live (`ui/ledboard.js`, `#ledBoard`, `.led` CSS).
  - Whose Kicks? (`kicks.html`, `service/kicks-trivia.js`, `sneaker_trivia.json`, `ui/sneaker-art.js`, the Arcade tile and preview, the `kicks-run` API, its arcade-finish id and nav title). `/kicks.html` now 301s to `/arcade.html`.
  - Sneaker deal data (`sneakers.json`) stays for player profiles and the tier list.

## Round 41: Solid canvas, NBA Wikipedia, ESPN cover trade, draft length; ticker wall, NBA Niche and AI Mock Trade removed

- **Ticker wall removed.**
  - Gone: `ui/ticker-wall.js`, `service/ticker-wall.js`, `/api/ticker-wall`, its keyframes, the heading halos, the footer pill and the Round 39 translucent-control tints.
  - The page is a solid canvas: `#F8F7F4` light, `#0A0D12` dark, with no court texture or background text. Theme-color metas and the manifest match.
  - The old `htx:tickerwall` / `htx:ambient` caches are cleared on load.
- **NBA Niche removed** (formerly Shot Clock: Deep Bench).
  - Gone: `deepbench.html`, `service/deepbench.js`, the `deepbench-*` arcade APIs, the Arcade tile and preview, CSS, nav titles, the account/feed badges and its test. `/deepbench.html` 301s to `/arcade.html`.
  - The Daily Gauntlet is now HoopGrids, Zoom In (daily) and NBA Wordle.
- **Almanac → NBA Wikipedia.** The tab, page title and OG tags, Back labels, search placeholder and tier-list hint are renamed. The tab label stays on one line at 390px.
- **GM Lab Trade Machine cover (`/api/featured-trade`, `service/trade-context.js`).**
  - The deal is the Anthony Davis trade from ESPN's NBA Trade Lab (December 2026):
    - Denver receives Davis.
    - Washington receives Aaron Gordon, Christian Braun, Zeke Nnaji and the 2031 1st (via CLE).
  - Salaries come from today's rosters and go through `validateTrade` (strict). The pill is the engine's verdict:
    - ✓ TRADE SUCCESS when legal.
    - CBA FLAG with the reason otherwise. On 2026-12-08 Denver is over the second apron in our numbers, so it can't aggregate three contracts.
  - The 2031 pick is shown as ESPN lists it; our pick ledger covers 2027–29.
- **AI Mock Trade removed.**
  - Gone: the ✨ AI Trade button and sheet in the Trade Machine, `/api/ai-trade`, `/api/ai-trade/players`, the Gemini trade generator and its tests, plus `/api/rumor-preview`.
  - Trade locks and team contexts used by the trending block live on in `service/trade-context.js`. The Gemini helper stays for news-intel extraction. The Postgres tables are untouched.
- **Mock draft length.**
  - A "Choose your mock" card at the top of the draft offers three modes; once the first pick is made it collapses into a compact switcher. The same three options are in ⚙ settings.
    - Lottery: picks 1–16 under the 3-2-1 format, 1–14 under 2019.
    - Round 1: picks 1–30.
    - 2 Rounds: picks 1–60.
  - The board, On the Clock, sim-to-my-pick, Auto-fill, "Draft complete" and saved/posted payloads (`length`, `totalPicks`) all follow the mode.
  - Picks beyond a shorter mode are kept for when you switch back.

## Round 42: NBA-app-style Standings, Emirates NBA Cup, Playoffs bracket

- **Standings** (Live › Standings) use a plain, ad-free table layout like the official NBA app.
  - Underline tabs: Conference | League | Division | Emirates NBA Cup. The chosen tab is remembered (`htx:stTab`).
  - Each row has rank, logo and abbreviation, then right-aligned W, L, PCT, GB and STRK (green W / red L).
  - Rows alternate `#FFFFFF` / `#F8F9FA` in light; dark uses `#121721` / `#161C27`. Section headers (EAST/WEST, TEAMS, the six divisions) are sticky.
  - Conference view: a dashed line after seed 6 (Play-In start) and a solid line after seed 10 (Play-In end).
  - The footer legend lists x, o, e, w, nw, p, sw, a, c, se, pi, the two cut lines, and ps. Codes are shown only when ESPN reports a clinch (ESPN's `clincher` stat, now in `normalizeStandings`).
- **Emirates NBA Cup tab**
  - Segmented toggle: Group Play | Knockout Bracket.
  - Group Play: East/West Groups A–C with W, L, PCT, GB, DIFF, STRK. Group winners have a green stripe and wild cards an amber one.
    - Group letters come from nba.com's published 2026 Cup groups. They are applied only when a group's ESPN-derived membership matches exactly.
  - Knockout Bracket: QF → SF (Las Vegas) → Championship, with seeds, logos and live/final scores. Tap a game for its box score.
- **Playoffs tab** (new, right after Standings). It shows the bracket only: Play-In → First Round → Conf Semis → Conf Finals → NBA Finals.
  - Official Bracket: before the postseason, every slot is a grayed TBD card with a silhouette.
  - Live Playoff Bracket: fills the Play-In and First Round from today's standings, marked "Projected as of Today". Later rounds stay TBD.
  - Once postseason games exist on ESPN's scoreboard, both modes show real series, best-of-7 scores and box-score links.
- **Data:** `/api/standings-hub` serves standings views, Cup groups/seeds/knockouts and playoff series from ESPN. The UI refreshes it every 60s.
- **GM Lab cover trade is now CBA-legal.** The ESPN Trade Lab deal (Davis to Denver) failed the engine: Denver is over the second apron, so it can't combine contracts to take in Davis's $58.5M. Its biggest non-Jokić salary is $33.7M.
  - The cover now shows Bleacher Report's Nov 30, 2026 idea instead. Atlanta gets Davis; Washington gets CJ McCollum, Luguentz Dort, Onyeka Okongwu and Atlanta's 2030 1st.
  - The engine passes it: $55.3M out / $58.5M in for Atlanta, which stays under the first apron.
  - The status pill is still the engine's live verdict, so it would flip to a flag if rosters or payrolls change.

## Round 43: All-Star Ballots & NBA Award Predictions, 2K27 Ratings in NBA Wikipedia, Clutch Player of the Year

- **All-Star Ballots & NBA Award Predictions** (`awards.html`, GM Lab card) has no NBA 2K content. The 2K27 Ratings, Weekly & Polls and History views are gone. Old saved views map to the new ones, and past winners link to NBA Wikipedia › Champions & Awards.
  - **All-Star Ballots:** East/West starter and reserve ballot builder (My Ballot / Live Model Projection), plus two new cards.
    - **Fan Voting Returns:** official returns as reported in the news. Until the NBA releases them, the card says so and links to NBA.com voting.
    - **Snub Watch:** model All-Stars missing from your ballot, plus the model's first cuts.
  - **NBA Award Predictions:** live ladders for MVP, ROY, DPOY, MIP, 6MOY, **Clutch Player of the Year** (new), COY and All-NBA, each with Model / My picks. Below them:
    - One prediction poll per award, showing the model pick and the community pick after you vote.
    - Players of the Week and the honors schedule.
  - These are model rankings, not betting odds; the page says so.
- **Clutch Player of the Year** (`service/clutch.js`) uses real play-by-play from ESPN summaries the box-score loader already downloads. It follows the NBA's clutch definition: last 5:00 of the 4th or OT, score within 5 before the play.
  - Score = clutch points + points above league-average true shooting on those attempts, × 0.85–1.15 by the team's record in clutch games.
  - Minimum 5 games with a clutch shot; the 65-game rule applies.
- **GM Lab card** previews the live MVP ladder from the new `/api/award-leaders` endpoint (the same model, 5-minute cache).
- **2K27 Ratings tab in NBA Wikipedia** (`ui/ratings-table.js`, `archive.html?role=2k`) sits next to Players and Coaches.
  - The search box filters by player or team.
  - Quick filters: Top 100 Current, Rating Movers (▲/▼), By Team, By Position, 2026 Draft Class (ESPN experience = 0).
  - Tapping a row opens the player's NBA Wikipedia profile.
  - The header shows "Updated via <feed source> · <time>" and how many active players the feed covers.
- **Player profiles** show the 2K27 OVR badge, ▲/▼ delta, badge count, top three attributes (when the feed has them) and the source stamp. **Team rosters** already show OVR on each row.
- **Ratings sync** (`service/ratings2k.js`) runs every 6 hours by default (`RATINGS_TTL_MIN`), up from 30 minutes.
  - `POST /api/2k27-ratings/refresh` forces a sync, at most once every 10 minutes.
  - When the feed is unreachable, the last verified sync is served with its own timestamp.
- **About 2KRatings.com:** the site answers automated requests with a Cloudflare bot challenge (HTTP 403 "Just a moment…"). Hooptrax doesn't bypass bot protection or spoof a browser, so there is no 2KRatings.com scraper.
  - To feed live 2KRatings numbers, point `RATINGS_FEED_URL` at an export you're permitted to use (JSON shape in `service/ratings-feed.js`). Every view then picks it up and labels it with that feed's source name.
  - Until then, ratings come from the bundled official November 2026 update (18 players).

## Round 44: 2K27 ratings synced from 2KRatings by default, hourly background sync

- **Default source is 2KRatings** (`service/twokratings.js`). The sync reads the 30 public team roster pages at `https://www.2kratings.com/teams/<team>`. From each page it takes:
  - OVR and position
  - the site's official roster-update change (▲/▼ movers)
  - badge count
  - attributes, grouped into Hooptrax's seven groups
- Every view is labeled "Updated via 2KRatings · [time]".
- **Top 100** is built by sorting the team-page data. The top-100 list page itself was behind a Cloudflare challenge when tested.
- **2026 Draft Class** is players whose ESPN experience is 0 and who also appear on a 2KRatings roster page.
- **Override:** if `RATINGS_FEED_URL` is set, that JSON feed is used instead. `RATINGS_2KRATINGS=off` turns off the 2KRatings fetch.
- **Schedule:** a background sync runs 5 seconds after server start, then every 60 minutes (`RATINGS_TTL_MIN`). The cooldown-limited `POST /api/2k27-ratings/refresh` endpoint is unchanged.
- **Blocked pages are never bypassed.** The fetcher sends an honest `Hooptrax/1.0` user agent and pauses between requests.
  - A team page that returns a Cloudflare challenge or an error is not retried. That team keeps its last verified 2KRatings rows, and the miss is reported in `/api/2k27-ratings/status`.
  - A sync replaces published data only if it passes all three gates: at least 20 team pages parsed, at least 300 players, and a top OVR between 90 and 99. If it fails, the app falls back to the last cache, then the bundled snapshot.
- The Clippers slug (`los-angeles-clippers`) was not confirmed during development because that page returned a challenge.

## Round 45: Front Office filter and Single Game record leaders

- **NBA Wikipedia filters:** All · Players · Teams · Coaches · Front Office · 2K27 Ratings.
  - Front Office replaces the separate GMs and Owners pills. It searches and lists presidents of basketball operations, GMs and owners together (`role=front` on `/api/players/search`). Each row carries a President / GM / Owner badge.
  - Old `?role=exec` and `?role=owner` links open Front Office.
  - The pills are compact (6px 12px, 13px) and wrap with a 6px gap, so all six stay visible on any iPhone width with no horizontal scroll.
- **All-Time Leaders** has a three-way toggle: Career | Single Season | Single Game. Single Game covers Points, Rebounds, Assists, Steals, Blocks and 3-Pointers.
  - Each row shows the rank, with ties sharing a rank. It also shows the headshot, the player, the team and opponent abbreviations with the date (e.g. `PHW vs. NYK · Mar 2, 1962`), and the record.
  - Active players get the green Active badge. Tapping a row opens the player's profile; holders with no ESPN id in our index are looked up by name.
  - Data: `nba_history.json` → `singleGame`, built by `node scripts/build-single-game-records.mjs` from Wikipedia's "List of NBA single-game … leaders" pages, which cite the official box scores.
  - Regular season only; playoff games are skipped. Each board lists the top 25, with ties at the cutoff kept, up to 33 rows.
  - Historical franchises keep their own abbreviations, e.g. PHW = Philadelphia Warriors, SFW, MNL, CHP, KCK, NJN, WSB.
- **Bundled snapshot = 2KRatings (Dec 9, 2026).** `ratings_2k27.json` now holds the 527-player 2KRatings sync captured during development. It covers all 30 team pages and includes OVR, ▲/▼, badges, position and attributes.
  - A fresh deploy with no cache serves the snapshot, labeled "Updated via 2KRatings" with its real sync time.
  - The hourly sync uses the snapshot as its carry-over base, so any team page that gets through replaces only that team's rows. The sync is accepted when at least one page is fresh and 20+ teams have rows, fresh or carried.

## Round 46: Fast loads (timeouts, stale-while-revalidate, client cache)

- **Upstream timeouts:** every backend fetch (ESPN, NBA.com, stats.nba.com, 2KRatings, RealGM, news feeds, image proxies) aborts after 3.5s (`UPSTREAM_TIMEOUT_MS`). 403/429 and timeouts fail at once without retries. Gemini and Google sign-in keep their own longer timeouts.
- **2K ratings no longer block requests.** Routes read the cached or bundled ratings; the network sync runs only in the background (startup + hourly + `POST /api/2k27-ratings/refresh`, which now returns 202). After 4 failed team pages in a row the sync stops early.
- **Server cache (stale-while-revalidate):** cacheable `/api/*` GETs and `/nba_history.json` are answered from memory at once; stale copies are served with an `age` header and refreshed in the background, one refresh per key.
  - Cold requests wait at most 4s (`COLD_CEILING_MS`), then return 503 `{warming:true}` with `retry-after: 2` while the data finishes loading.
  - Core endpoints are prewarmed after `listen()` without blocking boot.
  - The cache is saved every 3 minutes and on shutdown to Postgres (`api_cache` table, created automatically) or `data/api-cache.json.gz`, and restored on boot, so a restart serves warm data right away.
- **Client cache (`ui/fetch-cache.js`, loaded first on every page):** same-origin GETs to `/api/*` are kept in memory + localStorage with per-route freshness, so switching between Live, GM Lab, NBA Wikipedia and Arcade paints from cache and refreshes silently. Every request times out after 6s and falls back to the last copy or a clean error.
- `/api/health?lite=1` is a no-DB probe used by the client's server detection.

## Round 47: Speed audit follow-ups

- **ESPN player list gets 15 s.** The full ESPN player directory (`players` resource) is the one fetch allowed 15 s instead of 3.5 s (`BACKGROUND_TIMEOUT_MS` in `service/espn.js`). It only loads in the background (prewarm and stale-while-revalidate refresh), so no visitor waits on it; cold requests still hit the 4 s ceiling.
- **Daily 2K27 ratings update (GitHub Actions).** `.github/workflows/update-2k-ratings.yml` runs `scripts/update-2k-ratings.mjs` every day at 10:37 UTC (or by hand from the Actions tab). It reads the 2KRatings team pages with the same parser and quality gate as the live sync, and rewrites `ratings_2k27.json` only when a rating, delta (movers), badge count, position, team or attribute changed. The commit triggers a Render deploy. Rookies for the 2026 Draft Class view come out of the same rows. If 2KRatings blocks GitHub's runners, the run logs a warning and leaves the snapshot alone. Local check: `node scripts/update-2k-ratings.mjs --dry-run`.
- **`/api/health` is a zero-DB probe.** GET or HEAD returns `{"ok":true}` before any cache, database or upstream work (about 0.4 ms locally), for an uptime monitor pinging every 5 minutes. `/api/health?full=1` keeps the database ping and cache stats.
- **Database fail-fast.** If Postgres can't be reached, the accounts store stops retrying for 60 s after a failure (instead of every request waiting out a new connection attempt), the connect timeout is 5 s, and the API cache snapshot falls back to the local file until the database answers again. `/api/health?full=1` shows the database error.

## Round 48: HoopGrids and Zoom In load without the database

- **Cause found in the Render logs:** every arcade request first opened the accounts database, which is unreachable from Render (`ETIMEDOUT`), so `/api/arcade/grid`, `grid-preview`, `zoom` and `history` failed or hit the 4 s ceiling. The games never used the ESPN player directory: they run on the bundled `player_facts.json` (5,163 players, 4,806 with NBA.com photo ids, teams, awards and career stats).
- **Arcade without a database:** if the database can't be reached, or hasn't answered within 400 ms (a connection attempt in progress), the games play on. Pick percentages, history and leaderboards come back empty and saving a score returns `saved:false` until the database answers again.
- **HoopGrids:** every cell has at least 3 valid answers (`MIN_ANSWERS`). Checked on 2,530 boards (two years of dailies, 1,500 random, 300 reverse): no failures, every listed answer passes `checkCell`. If a seed ever can't produce a board, `gridFor` retries with a derived seed instead of erroring.
- **Zoom In photos:** the pool only uses players with an NBA.com photo id; the server checks NBA.com and ESPN headshots in parallel, 3 candidates at a time, remembers failed photos for 6 hours and never waits on the ESPN roster for an id. In the browser, a photo that 404s is skipped automatically: `zoom.html` asks for another player with `?skip=<token>` within ~150 ms (daily mode too), and shows "Try again" after 5 failures in a row.
- **Zoom In blank frame fix.** NBA.com's photo CDN doesn't answer every host; the fallback ESPN headshots frame the head smaller and lower, and a stalled photo left the frame gray. Now: the server takes whichever photo source answers first (NBA.com gets 250 ms extra), skips a source after 3 failures for 10 minutes and logs it (`[zoom] nba photos unreachable…`), and while NBA.com is down only draws players ESPN has a photo for. In the browser, the zoom aims at the head measured in the photo itself (transparent background → hairline-to-chin box), so the crop lands on the face on either source; a photo that hasn't loaded in 5 s is skipped like a 404.

## Round 49: Zoom In removed

- Zoom In is gone: `zoom.html`, its Arcade card and preview, the `/api/arcade/zoom`, `zoom-img` and `zoom-guess` routes, the photo pipeline and its styles. Old `/zoom.html` links redirect to the Arcade (301).
- The Daily Gauntlet is now HoopGrids + NBA Wordle (2 tiles, "x/2 done today"; the streak counts days with both finished).
- Saved Zoom In posts open the Arcade; past Zoom In history still counts toward profile streak badges.

## Round 50: Playoffs moved into Standings

- Live › Standings tabs: Conference | League | Division | Emirates NBA Cup | **Playoffs**. The Playoffs tab is the same bracket view (Official Bracket | Live Playoff Bracket, real series once the postseason starts, box-score drill-downs), now rendered by `mountStandings` (`playoffsBody` in `ui/standings.js`).
- The separate top-level Playoffs view is gone (Live tabs: Games | Standings | Injuries | News | Feed). Old `live.html#playoffs` links open Standings on the Playoffs tab.
- The Standings tab row scrolls on narrow phones: the selected tab is kept in view and the right edge fades while more tabs are off-screen.

## Round 51 — News: Transactions | Rumors | Injuries

- Live's top tabs are now Games | Standings | News | Feed. Injuries moved inside News.
- News has three tabs:
  - **Transactions:** every official move — trades, signings, contracts, waivers/releases, assignments, suspensions, and now hirings and firings (new `hire` / `fire` kinds, labelled Hired / Fired).
  - **Rumors:** anything that isn't an official move — trade talk, mock trades and drafts, analysis articles and league reports (labelled Rumor or Report).
  - **Injuries:** the injury report (All / Out / Day-to-day / Other, plus search). Its feed is only watched while the tab is open.
- Question and analysis headlines ("What X's past can tell us…", "Will Y re-sign?", mock drafts, trade ideas) are never classed as moves, and the "deal … to" trade match no longer runs across sentences.
- Old `live.html#injuries` links open News › Injuries.

## Round 52 — NBA Mount Rushmore (Arcade)

- New Arcade game at `rushmore.html` (Arcade tile "Mount Rushmore"). Three steps with an in-page Back (Teams ‹ Picks); state lives in the URL and this browser, so going back never loses picks.
- **Step 1:** searchable bento grid of the 30 franchises (logo, team colours, former cities) and a mode toggle: **All-Time Franchise** or **By Position** with presets (All-Time Guards, Wings, Bigs, Lineup G·G·F·C) or custom per-slot locks. The database's positions are Guard / Forward / Center (Basketball-Reference style), so slots lock to those rather than PG/SG/SF/PF.
- **Step 2:** `GET /api/rushmore/:team` returns every player who played for the franchise (predecessor cities included, e.g. Seattle → OKC), from `player_facts.json` (the same data mirrored to Postgres as `nba_players`) + `all_players.json` + `nba_history.json`. Rows show headshot (monogram fallback), position, the exact seasons with that team (e.g. `1984–1993, 1994–1998`), games / PPG / RPG / APG with that team, and accolades earned with that team only: MVP, championships, Finals MVP, DPOY, ROY, 6MOY, MIP and retired numbers. All-Star selections aren't in the data by season, so they aren't credited per team. Search plus sort by Legends first, Tenure, Games, Points with team, Accolades.
- **Step 3:** `ui/rushmore-canvas.js` renders a 1600×1200 monument on a 2D canvas: procedural granite cliff (warped noise, ledges, fissures, joints) under a sky; each headshot is cropped to head and shoulders, the torso feathered out, and turned into relief height (silhouette mass + grayscale form + facial detail, head only so jersey logos never carve); one lighting pass (top-left sun, cavity occlusion, short cast shadows, granite grain/flecks/streaks), pines, and a frosted-glass plaque with team logo, title, names and franchise years, and Hooptrax branding. Photos: NBA.com direct → ESPN → NBA.com via `/api/proxy-image` (now allows `cdn.nba.com`) → a carved generic head.
- **Download Image** exports the PNG; **Copy Share Link** copies `rushmore.html?team=…&mode=…&p=id,id,id,id` (+ `pos`/`preset` in position mode), which opens straight to that carved monument.

## Round 53 — Mount Rushmore: a real photo for every player

- Photo order for the monument: NBA.com → ESPN → NBA.com via our proxy → **the player's Wikipedia lead photo** (direct, then via `/api/proxy-image`, which now allows `upload.wikimedia.org` / `thumb.wikimedia.org`).
- `GET /api/rushmore/photo/:id` finds the player's Wikipedia article (title = the player's name, description must mention basketball) and returns its lead image. Lookups run one at a time (≥ 300 ms apart), are cached in memory and `data/rushmore-photos.json` (hits 30 days, misses 12 h), and pause 90 s after a 429; the page retries while it's busy.
- Wikipedia photos have backgrounds, so they're carved differently: a face-detection model (`@vladmandic/face-api` tiny face detector, MIT, vendored in `public/vendor/face-api/`, ~1.5 MB, loaded only when needed) finds the face, the crop matches the cut-out headshots' scale, and a soft head-and-shoulders mask removes the background.
- The picker also fills faces with no ESPN/NBA.com photo from the same lookup (only rows on screen, one at a time).
- If no photo exists anywhere, the generic carved head is still used, and the page names the player.

## Round 54 — Mount Rushmore: no generic heads

- **Never a generic face.** The dressed-stone placeholder head is gone. Every face on a monument is the real player; if no photo
  can be found anywhere, the page says so by name and offers **Change picks** or **Try again** instead of carving (Download and
  Share are disabled until the monument is carved).
- **More places to look** (`service/photos.js`): the player's English Wikipedia article (lead photo, fair-use infobox photos
  included), other photos on that article, the Wikidata portrait (P18), the player's article in 12 other-language Wikipedias,
  then a Wikimedia Commons search. Namesakes are filtered out (the article must be the player, described as a basketball player).
- **Resolved ahead of time.** `scripts/build-rushmore-photos.mjs` looks up each franchise's top 60 players (about 1,340) and stores
  them in `rushmore_photos.json`, which the server serves before any live lookup. It runs daily from
  `.github/workflows/build-rushmore-photos.yml` (also on demand, and when the script changes) and only fills gaps.
- Live lookups still cover anyone else; misses are cached for 30 minutes (was 12 hours) so "Try again" really looks again.

## Round 55 — Mount Rushmore: 3D carving, league-wide positions, post to the Feed

- **Sculpted, not embossed.** Each head is now built as a real 3D form: the photo's silhouette is inflated into a rounded
  head, then 68 face landmarks (face-api tiny landmark net, MIT, vendored in `public/vendor/face-api`) place carved anatomy
  on it: brow ridge, eye sockets with the granite pupil peg the real monument uses, nose, cheekbones, lips, chin and jaw.
  The photo adds only fine detail (hairline, beard, braids), normalised for skin tone; open mouths are carved closed and the
  jersey never enters the stone. Lighting uses true heights: soft cast shadows marched toward the sun, sky fill and two
  scales of ambient occlusion, paler dressed stone on the faces and a rubble talus under them. Faces with no landmarks fall
  back to a template face aligned on the eyes.
- **By Position is league-wide.** Pick PG, SG, SF, PF or C and choose the four greatest at that position in NBA history,
  with career stats, every team (logos) and career accolades (MVP, titles, Finals MVP, All-Star, All-NBA, DPOY…).
  Positions come from Wikidata (`positions.json`, P413 matched by Basketball-Reference ID, 4,804 of 5,163 players), built
  by `scripts/build-positions.mjs` from `.github/workflows/build-positions.yml` (weekly). Wikidata lists every position a
  player was credited with, so the ones matching his first Basketball-Reference listing rank first (LeBron leads SF, and
  appears lower in PG as "mainly SF"). Players Wikidata has nothing for use their guard / forward / center listing.
  `GET /api/rushmore/pos/:PG|SG|SF|PF|C`.
- **Post to Feed.** Step 3 has 🌎 Post to Feed (guests are asked to sign in). The post carries the four players, the share
  link and a small JPEG of the carved monument, shown on the Community Feed card with Open Monument. Leaving with an
  unposted monument (Back, the tab bar, Start Over) asks Post to Feed / Leave without posting / Stay.
- **Fresh every visit.** The page no longer restores the last monument; only a share link opens a saved one, and the
  address bar drops it once you move on, so going back or reopening starts a new Mount Rushmore.

## Round 56 — NBA History section, official team logos

- **NBA History** (NBA Wikipedia → the orange links, and a tab in the history sheet): the league's story from the 1946 BAA to
  today as a timeline grouped by era (founding years, Russell's Celtics, the ABA and the merger, Magic/Bird/Jordan, going
  global, the modern NBA), filterable by League / Rules / Records / Teams / Firsts (`ui/league-history.js`). Title counts,
  the longest title streak, the most-championships table and the latest champion are computed from `nba_history.json`.
- **Official current logos everywhere** (`ui/team-logos.js`, loaded in every page's head): any ESPN team-logo image is
  switched to the NBA's own logo file (`cdn.nba.com/logos/nba/<team id>/primary/L|D/logo.svg`, light or dark to match the
  theme). If the NBA's CDN can't be reached the ESPN logo stays; images drawn onto canvases are left alone.

## Round 57 — News: the whole season, kept current

- **Every move, rumor and injury update since July 1** (`service/news-archive.js`, `GET /api/news-feed?tab=move|rumor|injury&q=&team=&before=`):
  - ESPN's full transaction log (all ~450 moves this year, not just the latest 60), refreshed every minute.
  - ESPN headlines every minute. "Sources: X acquiring Y" breaking trades now count as **Reported** moves (they
    used to be filed as rumors because the headline said "sources"); once ESPN's official log lists the deal, only the
    official row is shown, and a trade the log lists once per team is shown once with both teams.
  - Every rostered player's ESPN news feed: injury updates, completed moves (G League assignments, signings, waivers)
    and trade talk. "Hot" players (on the injury report, in the last 3 days' news) every 3 minutes, all ~530 every 30.
  - The ESPN injury report every 2 minutes; web rumor RSS (Google News search) every 10 minutes where reachable.
- **Nothing ages out.** The archive is seeded at boot from `news_archive.json` and the newest copy in the GitHub repo.
  `.github/workflows/build-news-archive.yml` rebuilds it hourly (commits tagged `[skip render]`, so no redeploy) and
  backfills the season's web rumors week by week on its first run.
- **News UI:** Transactions | Rumors | Injuries with search, a team filter, day headers, "Load more" and a 45-second
  refresh. Injuries has Current report | Season log. Limits: ESPN's per-player feed keeps roughly a player's last 50
  updates, so for the busiest players the injury log before that point depends on what was archived at the time.

## Round 58 — Share button; Google sign-in removed

- **Share** (header, every page): opens the phone's share sheet (Messages, WhatsApp, Instagram…) with a link to the
  page you're on; where there's no share sheet (most desktops) it copies the link and says so. The link never
  carries the page's query string or hash, so nothing private rides along.
- **Google sign-in removed**: the "Continue with Google" button, `/api/auth/google` and `service/google-auth.js` are
  gone. Accounts are email/@username + password only. The GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET env vars are now unused.
- Phone header: Share, 30 Teams, account and theme fit at 320px+; the wordmark hides on the narrowest screens or when a
  Back link is showing.

## Round 59: Hoop Dive (Arcade)
- Daily rare-answer NBA trivia at `dive.html` (old `rare.html` / `niche.html` links redirect): 7 prompts, 25 seconds each, wrong names don't end the turn, the first valid answer locks in. Endless Dive mode, leaderboard, copy/share emoji line, Post to Community.
- Every prompt is a query over the data (`service/dive-engine.js`), never hand-written trivia: `player_facts.json` + `niche_seasons.json` (every season-by-team row, draft year/pick, All-Star seasons; built by `scripts/build-niche.mjs`, current rosters checked against ESPN) + `nba_history.json` (champions, season awards). A prompt is only served with 12+ valid players, and each answer shows the row that proves it.
- Two-part prompts are checked season by season, and team prompts count only seasons under the current nickname (SuperSonics seasons are not Thunder seasons).
- Tiers by fame (games, All-Star picks, points, 2K27 OVR): Unicorn 100 (1–2 least famous), Deep Bench 85, Sleeper 60, Starter 30, Cult Hero 15 (famous role players), Household Name 10. Max 700.
- `.github/workflows/update-niche-seasons.yml` rebuilds the season table daily; the server pulls the repo copy every 6 hours.

## Round 60: Site improvements
- HoopGrids: team squares paired with a decade, season stat, All-Star / All-NBA / All-Defensive pick, season award, title or "active" must be true in the same season with that team, under its current name (`attachSeasons` / `fits` in `service/grid.js`, using `niche_seasons.json`, which now also holds per-season awards). Correct guesses show a proof line (tap a filled square).
- Daily Gauntlet now covers HoopGrids, NBA Wordle and Hoop Dive (x/3); the Live hub has a "Today" row linking all three.
- Ask Hooptrax pill shrinks to the mascot while scrolling down on phones.
- A section that times out with no saved copy shows one "Couldn't load part of this page · Retry" bar.
- `.github/workflows/keep-awake.yml` pings `/api/health` every 10 minutes so the free Render instance doesn't sleep.
- Startup log names the database host (never credentials) to diagnose `DATABASE_URL`.

## Round 61: Hoop Dive redesign
- Clean card layout in the site's light/dark palette. Header shows round, score and depth; a 25 s bar shrinks under it.
- Side depth rail: 10 m per point, 7,000 m max, with milestones down to The Hardwood Trench.
- Tiers: Unicorn 100 · Deep Cut 85 · Sixth Man 60 · Rotation Player 30 · Trivia Trap 15 · Common 10 · Miss 0.
- Reveal card flips in with tier, points, meters, % picked (a labelled fame-based estimate until 20+ real picks), rarer answers you could have picked, and the most common pick.
- Summary: score /700, depth, rank title (Rookie, Starter, All-Star, All-NBA, Hall of Fame Unicorn), every round with badges, Share.
- New prompts: NBA MVP, #1 pick / top-5 pick with no All-Star team, draft classes, teammates of 14 stars (same team, same season), All-Star with a team.
- All-Star and title prompts (and HoopGrids season awards) only count seasons the player spent entirely with that team.
- Player search forgives small spelling mistakes.

## Round 62: Hoop Dive telemetry HUD
- Retro dive-telemetry look: monospaced HUD (`PROMPT 01 / 07`, depth, score/time), hard-shadow arcade buttons, faint scanlines.
- Full-page background sinks with your depth: sunlit surface → twilight blue (1,000 m) → midnight indigo (3,000 m) → black (6,000–7,000 m), with drifting dust that thickens as you go deeper.
- Depth ruler on the right pans to your new depth with a spring ease while the odometer ticks up; milestones from 200 m "Leaving Sunlit Court" to 7,000 m "The Hardwood Trench".
- Razor-thin 25 s bar across the HUD; red with a pulsing countdown in the last 5 s.
- Wrong guess: shake, red border for 300 ms, input cleared. Lock-in: card pop, tier stamp slams in, tier-coloured spark burst.
- Prompts slide up and out; the next slides in from below. Reveal shows only your answer, tier and +pts / +m, with NEXT PROMPT ↓ (auto-advances after 2.2 s).
- The "other answers" lists are gone from the reveal and the summary. The end screen is a logbook: score /700, final depth, rank, 7 rows, emoji grid, Share.

## Round 63: Site-wide simplification pass
- Removed page subtitles, tile descriptions and kickers, onboarding copy, and methodology/source footnotes across Live, GM Lab, Arcade, NBA Wikipedia, History, Awards, Draft, Trade Machine, Standings/Playoffs and the games.
- Kept: honesty labels (Projected, est., * unconfirmed), attribution links (Bleacher Report, Wikipedia), the one-line "Not affiliated" footer, error and empty states, and the on-demand "How to play" / info sheets.
- Shorter labels: Trade, Draft, Awards, Lottery ›, Play ›, Leaders / All-Time / Champions / Jerseys / Drafts / History, All-Star / Awards / Projection, Starters, Players, Top Performers, Trade Block.
- Removed decorative emoji from headers and badges and the Wikipedia trophy graphic.
- One card language: 1rem corners, hairline borders, soft shadows, more padding and spacing. Hoop Dive keeps its sinking background and ruler but now uses the same rounded cards, sans-serif labels and pill badges.

## Round 64
- Removed the Daily Gauntlet card from the Arcade. The Live hub's Today row still shows progress in HoopGrids, NBA Wordle and Hoop Dive.

## Round 65: Favorite team and progress are per account
- Guests have no favorite team: the My Team card shows Sign in. The old browser-wide guest pick (htx:myteam) is deleted and never read.
- Signed-in accounts pick their team on the card or in their profile; it is saved on the account (server, keyed by the session user). New accounts start with none.
- Arcade progress (daily states, streaks, bests, seen lists) is stored per account on the device, so two accounts on one browser never see each other's progress.
- New test: favorite team per account, guest 401, a userId in the body is ignored, logout returns 401.

## Round 66: The Hooptrax Daily
- News opens with a folded front page; Unfold Edition opens a full-screen broadsheet (blackletter masthead, lead story + photo, In Brief column, Final Scores strip) with a date switcher for the last 5 editions.
- One edition per day, put to bed at 10:00 PM ET. It covers the 24 hours up to press time: ESPN final scores and top scorers, official transaction logs, and ESPN news, player news and injury report. Rumors, mock trades and aggregated web headlines are never used.
- With GEMINI_API_KEY set, Gemini picks the lead and briefs and writes the copy from a numbered fact sheet; every number it writes must appear in its facts, or the copy written straight from the data is used. Scores are never written by the model.
- Editions are stored by date (daily_editions in Postgres, or the JSON store) and served instantly; a 5-minute press job builds the newest one after 10 PM ET and backfills the week.
- Code: service/daily-edition.js, ui/daily.js, /api/daily. Tests: test/daily-edition.test.js.

## Round 67: The Daily prints after the final buzzer; floating launcher
- Each slate (Eastern date, late West Coast games included) prints 5 minutes after its last game goes final (postponed games do not hold it). No games that date: prints at 10:00 PM ET. A published_slates lock (Postgres or JSON store) makes each slate print once.
- The edition covers the whole news cycle since the previous one, on and off the court. Ranking is by significance: a trade, a star out for weeks, a firing or a big extension outranks a routine game; only historic nights (50+, 60+ points) rival them. Briefs mix the top off-court items with the best on-court storyline; analysis pieces and reports are capped below confirmed news. ESPN insider reports now run (labeled Report); aggregator headlines still never do. The score strip holds that slate's finals.
- If Gemini picks a recap over clearly bigger off-court news, the bigger story keeps the banner.
- Masthead: FINAL EDITION · PUBLISHED h:mm AM ET. The News card shows Tonight's edition · prints 5m after final buzzer while games are on.
- Live has a floating Daily launcher (bottom-left, above the tab bar) with an unread dot for a new edition; the paper unfolds out of it and folds back on close, Esc or swipe down.

## Round 68: One active edition
- The Daily keeps exactly one edition. A new one replaces it in place (daily_editions holds one row; the old one is deleted in the same statement) the moment it publishes: 5 minutes after the slate's last final on game days, 11:00 PM ET on days with no games.
- No date pills or archive: the masthead shows the edition's date and publish time. /api/daily returns { edition, id, tonight }.
- The unread dot on the Live launcher keys on the edition id, so every new edition shows it until opened.

## Round 69: Hoop Dive rebuilt as a shot meter
- Six shot tiers by fame among the valid answers: Half-Court 100, Logo Shot 70, Three-Pointer 50, Two-Pointer 35, Dunk 20 (also every cult-hero pick), Free Throw 10. Max 700; 250 wins.
- One try per round: a wrong player is a Miss (0), the clock running out is an Airball (0). Players can be reused. Typing a name that is not in the list does not count as a shot.
- The court is a live shot chart: the ball runs out from the free-throw line to the tier spot and flies to the rim; each round leaves a mark. A meter fills toward the 250 win line.
- The reveal shows only your player and points. The "rarest/most famous answers" endpoint (dive-reveal) is removed.
- Summary: score / 700, WIN (with daily win streak) or STREAK LOST, 7 round badges, emoji-grid Share.
