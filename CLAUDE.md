# SCLab BBL: SuperCoach BBL|16 terminal

Sister project of the NBA terminal. Brand: SCLab (`@sclabhq`).

## Rules
- **Will be a PUBLIC repo.** Never write here: legal/data-source strategy, talk about the data owner,
  real people's names (owner, friends, rivals), emails or personal details. Those go in the private repo.
  Commits use `357652161+theebis@users.noreply.github.com`.
- Ask the owner before: creating the GitHub repo / pushing, spending money, signing up for anything.
- Verify before saying done: `npm test` (node --test + pytest) and `python scripts/check_data.py`.

## Layout
- `update_bbl.py` → `bbl_data.json` (contract `sclab-bbl/v1`, see `docs/CONTRACT.md`) + `history/round_N.json`.
  Raw feed copy in `debug/raw/last_raw.json` (git-ignored); `--offline` rebuilds from it.
- `pricing_bbl.js` / `pricing_bbl.py`: price formula (window 3+ games by whole rounds, 1/12 per game,
  K = season magic 2755.75 estimated, per-round scale A, $39,500 floor). Exact on BBL|15 (729/729).
- `scripts/fit_price.py`: re-checks the formula on real price moves (run after Round 1 prices move).
- `scripts/fetch_price_history.py`: builds `tests/fixtures/bblNN_price_history.json` for a finished season.
- `scoring_bbl.js` / `scoring_bbl.py`: SuperCoach BBL match scoring (bonus bands), 99.48% exact on BBL|14-15
  (`scripts/fit_scoring.py` → `model/scoring_fit.json`).
- `projection_bbl.py` (used by the scraper) + `scripts/bbl_model.py` (fit + honest backtest) → `model/bbl_params.json`,
  `model/bbl_player_history.json`. Data: `scripts/fetch_match_history.py` (SuperCoach BBL|14/15 per-match rows →
  `debug/hist/`, git-ignored), `scripts/cricsheet_bbl.py` (Cricsheet ball by ball), `scripts/bbl_history.py` (joins them).
  Only SuperCoach URL years 2024 and 2025 exist (2023 = HTTP 500).

## Data facts
- Feed: `https://www.supercoach.com.au/2026/api/bbl/classic/v1/` → `settings`, `players-cf?embed=notes,odds,player_stats,positions&round=N`,
  `real_fixture` (no round = whole season), `players/{id}?embed=player_stats,player_match_stats` (per-match scores).
  Past seasons: URL year 2025 = 2025-26 (BBL|15), 2024 = 2024-25. Read with curl_cffi (Chrome fingerprint).
- Positions `WKP`/`BAT`/`BWL` + squad slot `FLX`. 17-man squad (2/7/7/1), 12 on field, best 11 count.
- Live scores: ESPN cricket league 8044 (scoreboard + summary, CORS open). ESPNcricinfo API = 403.
