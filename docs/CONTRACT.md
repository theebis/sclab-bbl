# SCLab BBL: data contract v1 (`sclab-bbl/v1`)

This is the agreement between the data side (`update_bbl.py`, `pricing_bbl.js`) and the
frontend (`index.html`, Market, DGR/Bye Planner, Squad Builder, VC Loophole Helper).
Build straight against the real `bbl_data.json` in the repo root. **Fields listed here won't
be renamed or removed in v1.** New fields may be added. A breaking change bumps `schema` to `sclab-bbl/v2`.

- Data file: `bbl_data.json` (UTF-8 JSON, ~180 KB, pretty-printed). On localhost read `./bbl_data.json`.
- Pricing: `pricing_bbl.js` (works in the browser as `window.SCLAB_PRICING` and in Node via `require`).
- Refresh: `python update_bbl.py && python scripts/check_data.py` (never publish data that fails the check).
- Season: BBL|16 = SuperCoach season `2026-27` (URL year `2026`), 9 scoring rounds, 40 matches,
  12 Dec 2026 to 17 Jan 2027. The finals are not part of SuperCoach.

---

## 1. Game rules (all read from the live feed: `data.rules`)

| Rule | Value | Field |
|---|---|---|
| Salary cap | **$2,000,000** | `rules.salary_cap` |
| Squad | **17 players**: 2 WKP, 7 BAT, 7 BWL, 1 FLX | `rules.squad_size`, `rules.positions[*].squad` |
| On field | **12**: 1 WKP, 5 BAT, 5 BWL, 1 FLX (Flex = any position) | `rules.field_size`, `rules.positions[*].field` |
| Bench | 5: 1 WKP, 2 BAT, 2 BWL | `rules.positions[*].bench` |
| Scoring | **best 11 of the 12 on field** (lowest on-field score drops out) | `rules.scoring_players = 11` |
| Captain / VC | captain's score doubled; VC is doubled only if the captain doesn't play | `rules.captains`, `rules.vice_captains` |
| Emergencies | 3, max 1 per position, **no auto-emergency** (`auto_emergency: false`) | `rules.emergencies*` |
| Trades | 3 per round, 26 for the season | `rules.trades_per_round`, `rules.trades_total` |
| Boosts | 2 (SuperCoach's season boosts; details not in the feed) | `rules.boosts` |
| Lockout | **rolling**: each player locks when his team's first match of the round starts | `rules.rolling_lockout` |
| Dual position (DPP) | yes: 49 of 138 players have two positions | `players[].positions`, `players[].dpp` |
| Prices | multiples of $100; rookies from $39,500 | `rules.price_rounding`, `pricing.min_price` |

Position codes are SuperCoach's: **`WKP`** (wicketkeeper; every keeper is also `BAT`), **`BAT`**, **`BWL`**,
and **`FLX`** (a squad slot, never a player position). Positions are ordered as SuperCoach sorts them.

Scoring stats (`rules.scoring`, points per unit; ranges are banded bonuses whose bands aren't in the feed):
runs 1, strike-rate bonus 5-25, runs bonus 10-20, wicket 20, wickets bonus 10, maiden 15, dot ball 1,
extras conceded -1, economy bonus 5-25, catch 10, run-out 20, stumping 15.

Display: show prices as `$137.2K`, the cap as `$2.0M` (keep full integers in state).

---

## 2. `bbl_data.json` top level

```jsonc
{
  "schema": "sclab-bbl/v1",
  "season": "2026-27",
  "competition": "BBL|16",
  "source": "SuperCoach BBL public player feed",
  "lastUpdated": "2026-12-03T18:47:34+11:00",  // last save of any kind (AEDT ISO)
  "scUpdated":   "2026-12-03T18:47:28+11:00",  // when SuperCoach was last read
  "status":  { ... },   // §3
  "rules":   { ... },   // §1
  "pricing": { ... },   // §8
  "teams":   { "ADL": {...}, ... },   // §4, keyed by team code
  "rounds":  [ ... ],   // §5, rounds 1..9 in order
  "fixtures":[ ... ],   // §6, 40 matches sorted by start
  "players": [ ... ]    // §7, sorted by id
}
```

All times are ISO 8601 with offset, in Sydney time (`+11:00` in summer). Compare with `new Date(s)`.

## 3. `status`

| Field | Type | Meaning |
|---|---|---|
| `current_round` / `next_round` | int | SuperCoach's own counters (0 / 1 before the season). **They lag**, so prefer the two below |
| `live_round` | int or null | the round whose matches are under way now (by the fixture clock) |
| `upcoming_round` | int or null | the next round that hasn't started |
| `is_lockout`, `is_partial_lockout` | bool | SuperCoach's flags at the last read |
| `lockout_start` | ISO | SuperCoach's next lockout (= Round 1's first match before the season) |
| `season_status` | string | `"active"` / `"closed"` |

The round to plan for = `live_round ?? upcoming_round`. Every player's `next_round` is that round.

## 4. `teams` (8, keyed by SuperCoach code)

`ADL` Adelaide Strikers (1) · `BNE` Brisbane Heat (2) · `HOB` Hobart Hurricanes (3) · `MLR` Melbourne Renegades (4) ·
`MLS` Melbourne Stars (5) · `PER` Perth Scorchers (6) · `SY6` Sydney Sixers (7) · `SYT` Sydney Thunder (8).

```jsonc
"ADL": { "id": 1, "abbrev": "ADL", "name": "Adelaide Strikers",
         "espn": { "id": "509667", "abbrev": "AS", "color": "#5086ce",
                   "logo": "https://a.espncdn.com/i/teamlogos/cricket/500/509667.png" } }
```
`espn` can be `null` if ESPN was unreachable at the last sync. Treat the colour/logo as optional.

## 5. `rounds`: the DGR / bye matrix

```jsonc
{
  "round": 1,
  "status": "upcoming",                         // upcoming | live | finished (by the clock) | empty
  "start": "2026-12-12T20:10:00+11:00",         // first match start = first lockout of the round
  "end":   "2026-12-19T22:45:00+11:00",         // last match start + 3.5 h
  "matches": [1, 2, 3, 4, 5, 6],                // fixture ids
  "team_games": { "ADL": 2, "BNE": 2, "HOB": 1, "MLR": 1, "MLS": 1, "PER": 1, "SY6": 2, "SYT": 2 },
  "dgr":  ["ADL", "BNE", "SY6", "SYT"],         // teams with 2+ matches (Double Game Round)
  "byes": [],                                   // teams with 0 matches
  "team_lock": { "ADL": "2026-12-16T19:15:00+11:00", ..., "PER": "2026-12-12T20:10:00+11:00" }
                                                // each team's first start this round (null on a bye)
}
```

**Planner matrix** = `rounds.map(r => r.team_games[team])`. BBL|16 as it stands in the feed:

| Team | R1 | R2 | R3 | R4 | R5 | R6 | R7 | R8 | R9 | Total |
|---|---|---|---|---|---|---|---|---|---|---|
| ADL | **2** | 1 | 1 | 1 | 1 | 1 | 1 | 1 | 1 | 10 |
| BNE | **2** | 1 | **2** | 1 | 1 | 1 | 1 | *0* | 1 | 10 |
| HOB | 1 | **2** | 1 | 1 | *0* | 1 | 1 | **2** | 1 | 10 |
| MLR | 1 | **2** | 1 | 1 | 1 | 1 | 1 | 1 | 1 | 10 |
| MLS | 1 | 1 | **2** | 1 | 1 | 1 | 1 | 1 | 1 | 10 |
| PER | 1 | 1 | 1 | 1 | **2** | 1 | 1 | 1 | 1 | 10 |
| SY6 | **2** | 1 | 1 | 1 | 1 | 1 | 1 | 1 | 1 | 10 |
| SYT | **2** | 1 | 1 | 1 | 1 | 1 | 1 | 1 | 1 | 10 |

Round dates: R1 12-19 Dec (6 matches) · R2 20-24 Dec · R3 26-29 Dec · R4 30 Dec-1 Jan · R5 2-4 Jan ·
R6 5-8 Jan · R7 9-11 Jan · R8 12-15 Jan · R9 16-17 Jan. Always derive from the data; the schedule can change.

## 6. `fixtures`

```jsonc
{ "id": 1, "round": 1, "start": "2026-12-12T20:10:00+11:00",
  "home": "MLR", "away": "PER",
  "venue": "MA Chidambaram Stadium, Chennai", "venue_short": "MA Chidambaram Stadium, Chennai",
  "status": "pre",            // SuperCoach's status; "live" / "post_unconfirmed" are inferred from the clock
  "home_score": null, "away_score": null,     // filled once SuperCoach has a result
  "home_odds": 2.45, "away_odds": 1.55,       // decimal odds when SuperCoach has them, else null
  "espn_event_id": "1545498" }                // for live scoring (§10); null if no match was found
```

## 7. `players` (138 now; the pool grows as clubs name squads)

```jsonc
{
  "id": 1, "first_name": "Alex", "last_name": "Carey", "name": "Alex Carey",
  "team": "ADL", "team_id": 1,
  "positions": ["WKP", "BAT"], "dpp": true,
  "price": 137200,                 // current price (after the last priced round)
  "start_price": 137200,           // Round 1 price
  "price_change": 0,               // last round's change
  "season_price_change": 0,
  "owned": 4.65,                   // % of SuperCoach teams
  "own_raw": 1389,                 // raw count of teams (SuperCoach's number)
  "games": 0, "total_points": 0, "avg": null,     // this season, finished rounds only
  "avg3": null, "avg5": null,                     // SuperCoach's own rolling averages
  "last_season": { "games": 3, "avg": 55.33, "total": 166 },
  "rounds": [                                     // one row per round SuperCoach has published
    { "round": 1, "games": 0, "points": 0, "price": 137200, "price_change": 0, "final": false }
  ],
  "next_round": 1,                 // the round to plan for (= status.live_round ?? upcoming_round)
  "next_games": 2,                 // his team's matches that round (0 = bye)
  "next_lock": "2026-12-16T19:15:00+11:00",       // when he locks (his team's first start); null on a bye
  "be": { "round": 100, "perGame": 49.8, "G": 2, "prevPts": 0, "atFloor": false },
  "proj": { "ppg": 56.5, "round": 113.0, "model": "v1-career",        // v1 fields, unchanged
            "ppg_lo": 3.8, "ppg_hi": 118.2,       // optional (v1.1): middle 80% of ONE match
            "round_lo": 36.5, "round_hi": 192.9,  // optional (v1.1): middle 80% of the round total
            "role": "ar", "bbl_games": 95 },      // optional: bat | wk | ar | bowl; BBL matches behind it
  "locked": false, "active": true, "played_status": "pre",
  "injury": null, "injury_text": null,            // SuperCoach's injury/suspension fields (often empty)
  "feed_id": "601069", "notes": []
}
```

- `rounds[].price` is the price **after** that round. Price **during** round N = `price - price_change` of row N.
  `final: true` once the round is over by the clock (used for averages, breakevens, history).
- `be` = breakeven for `next_round` (see §8): `round` = total score over all his matches that round
  to hold his price, `perGame` = the same per match. `null` values on a bye. **A breakeven can be negative**
  (his price lags his recent scores, so he rises even on a duck). `atFloor` = he's at $39,500 and can't drop.
- `proj` = SCLab projection. `model` is `"v1-career"` (fitted, §12) or `"v0-shrink"` (fallback if the model
  files are missing). `ppg` = expected points per match **if he plays**; `round` = `ppg × next_games`.
  Optional additive fields (may be absent on `v0-shrink`, so guard them): `ppg_lo`/`ppg_hi` = middle-80% range
  for one match (1 in 10 matches below, 1 in 10 above), `round_lo`/`round_hi` = the same for his round total
  (0 on a bye), `role` = `bat` / `wk` / `ar` / `bowl` (from batting position + overs bowled in his BBL career,
  else his positions), `bbl_games` = BBL matches the projection rests on (0 = price + role only).
  T20 ranges are wide and lopsided: a batter's `ppg_lo` is close to a duck. Show them as ranges, not as ±.
- Top level `projection` (optional): `{ model, fitted, range, backtest_mae_bbl15: {v1, v0_shrink, price_over_K} }`.
- Squad legality: 17 players fitting 2/7/7/1 with FLX taking any position, DPP players counted in one
  position at a time, total ≤ `rules.salary_cap`.

## 8. Pricing (`pricing_bbl.js`)

### The formula (exact on BBL|15: 729 of 729 real price changes to the $100)

```
window  = this round's games + earlier rounds walked back (0-game rounds skipped) until 3+ games
G, pts  = games and SuperCoach points in that window
step1   = round100( max(39,500, price × (1 − G/12) + K/12 × pts) )
new     = max(39,500, round100(step1 × A))
```

- **K** = the season's magic number = starting price ÷ last season's average. BBL|16: **2755.75**
  (estimated from the starting prices; BBL|15 was 2637.1, BBL|14 2953.9).
- **A** = a market-wide scale SuperCoach sets each round (BBL|15: 0.980 to 1.020). It isn't known until
  prices move, so projections use `BASE_SCALE = 1.0`.
- No game in a round = no price change. Prices move from a player's first game.
- In plain words: each match moves the price 1/12 of the way to "K × his recent scoring",
  and a Double Game Round moves it twice as far. That's why DGR players move so much.

### API

```js
const { PRICING, projectPrice, calcBreakeven, priceChange, windowFor } = window.SCLAB_PRICING;

// form history = completed earlier rounds, any order: [[round, points, games, priceAfter], ...]
// (from a player: p.rounds.filter(r => r.final && r.round < roundBeingPriced)
//                           .map(r => [r.round, r.points, r.games, r.price]))

calcBreakeven({ price: 137200, games: 2, formHistory: [] })
// -> { round: 100, perGame: 49.8, G: 2, prevPts: 0, atFloor: false }

projectPrice({ price: 137200, points: 160, games: 2, formHistory: [] })   // -> new price
priceChange({ price: 137200, points: 160, games: 2, formHistory: [] })    // -> +/- dollars
windowFor(formHistory, games)  // -> { G, prevPts, prevGames }
// optional on every call: scale (A, default 1.0), K (default PRICING.K)
```

`PRICING` = `{ K, WINDOW_GAMES: 3, DIVISOR: 12, MIN_PRICE: 39500, ROUNDING: 100, BASE_SCALE: 1.0, ... }`.
`data.pricing` carries the same constants (`K`, `window_games`, `divisor`, `min_price`, `base_scale`,
`calibrated_on`, `verified_this_season`). `pricing_bbl.py` is a line-for-line Python port; the tests
recompute every `be` in the data with the JS version.

### To verify after Round 1's first real price move (~20 Dec 2026)
1. `python update_bbl.py` then `python scripts/fit_price.py`: expect ~100% exact with one A for the round.
   If not, run `python scripts/fit_price.py --fit-k` to re-fit K.
2. Set `pricing.verified_this_season` to true in the scraper once it passes.

## 9. Lockout + VC loophole data

- A player locks at `next_lock` (his team's first match start in the round). A DGR player locks at
  his first match and plays both.
- Round-level: `rounds[i].team_lock[team]`; match-level: `fixtures[].start`.
- VC Loophole Helper needs: captain and VC candidates' `next_lock`, the remaining fixtures, and which
  of your players won't play (a bye: `next_games == 0`, or a player not named, which comes later
  from team lists). SuperCoach rule: captain doubled; if the captain plays no match, the VC's score is doubled.
  With `auto_emergency: false`, nobody is subbed in automatically.
- "Locked now" in the browser = `Date.now() >= new Date(p.next_lock)`. Don't trust `p.locked`
  between syncs: it's SuperCoach's flag at the last read.

## 10. Live scoring sources (for later)

- **ESPN cricket (free, CORS open, works from the browser)**, BBL league id `8044`:
  - Scoreboard: `https://site.api.espn.com/apis/site/v2/sports/cricket/8044/scoreboard?dates=2026&season=2026&limit=200`
    (all BBL|16 events dated 2026; `dates=2027` for January). Event ids are already in `fixtures[].espn_event_id`.
  - Match: `https://site.web.api.espn.com/apis/site/v2/sports/cricket/8044/summary?event=<id>`:
    `matchcards` (batting: runs, balls, 4s, 6s, dismissal; bowling: overs, maidens, conceded, wickets, economy)
    and `rosters[].roster[].linescores` with per-player stats including **dots, caught, maidens, run-outs, stumped**.
    Player ids are ESPNcricinfo ids; match to SuperCoach players by name + team.
- ESPNcricinfo's own API refuses scripts (403). Cricket Australia's old public endpoint is gone (404).
- The SuperCoach feed itself updates during matches (`players-cf` round rows, `real_fixture` scores).
- **Scoring formula: `scoring_bbl.js`** (`window.SCLAB_SCORING`, Node `require`; Python port `scoring_bbl.py`).
  Fitted on BBL|14 + BBL|15 (`scripts/fit_scoring.py`): **1,710 of 1,719 SuperCoach match scores exact (99.48%)**,
  mean miss 0.08 pts. Every category is 100% except run-outs with two named fielders and 3 data differences.
  `score({ runs, balls, wickets, maidens, dots, wides, noballs, conceded, overs: "3.4" | bowlBalls,
  catches, runouts, stumpings })` → `{ total, parts }`. Rules: runs 1; strike-rate bonus only with 20+ runs:
  SR 120 / 130 / 140 / 150 / 160+ → 5 / 10 / 15 / 20 / 25; runs bonus 50 → 10, 100 → 20; wicket 20;
  3+ wickets → +10 (flat); maiden 15; dot ball 1 (a legal ball with no runs of any kind: a leg-bye is not a dot);
  each wide / no-ball −1; economy bonus only with 3+ overs: ≤4 / 5 / 6 / 7 / 8 → 25 / 20 / 15 / 10 / 5;
  catch 10, run-out 20 (one fielder: `creditRunOut(fielders, bowler, keepers)`), stumping 15.

## 11. Known gaps (v1)

- No SuperCoach projection or breakeven in the feed (we compute both). No injury data yet
  (SuperCoach's fields exist but are empty pre-season); team lists arrive about an hour before each match.
- `proj` doesn't model availability: it's points **if he plays** (team lists come ~1 h before a match).
- K (2755.75) is an estimate until Round 1 prices move (§8).
- `rounds[].status` / `final` go by the clock (last start + 3.5 h). SuperCoach prices the round a little later,
  so for a short window after a round a breakeven can use the old price. The next sync fixes it.

## 12. Projection model v1 (`scripts/bbl_model.py`, settings in `model/bbl_params.json`)

- Past BBL seasons are re-scored in SuperCoach points from Cricsheet ball by ball (every BBL match since
  2011-12; cricsheet.org, CC BY 3.0), which gives each player a career line and a role.
  `model/bbl_player_history.json` holds BBL|16 players' career matches (114 of 138 found).
- `ppg` = shrunk average of his BBL matches toward a prior = ½ price ÷ K + ½ his role's average.
- Honest test: settings fitted on BBL|14 only, then BBL|15 replayed round by round with only earlier data.
  Mean miss per match on BBL|15: **v1 27.66, v0 28.61, price ÷ K 28.45** (Round 1: 27.19 vs 29.85).
  The career average itself adds nothing measurable (−0.08 pts); the gain is the role prior. For scale,
  knowing each player's true BBL|15 average in advance would still miss by 24.4 pts a match.
- Ranges: 80.2% of BBL|15 matches landed inside `ppg_lo..ppg_hi`, 77.6% of 2-match round totals inside
  `round_lo..round_hi` (keepers 72.9%: their range is a little narrow).
- Refit: `python scripts/fetch_match_history.py 2024 2025 && python scripts/bbl_model.py` (rebuilds both model files).
