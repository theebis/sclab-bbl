/* SCLab BBL: SuperCoach BBL match scoring (live scores from a raw stat line).
 *
 * Fitted on BBL|14 + BBL|15 (scripts/fit_scoring.py): every SuperCoach category matches the
 * Cricsheet ball-by-ball line exactly, except a run-out with two named fielders (SuperCoach
 * credits one of them; which one isn't predictable from the scorecard).
 *
 *   runs              1 per run
 *   strike-rate bonus (20+ runs only) SR 120-129.99: 5, 130: 10, 140: 15, 150: 20, 160+: 25
 *   runs bonus        50-99 runs: 10, 100+: 20
 *   wickets           20 each (bowler's wickets: not run-outs)
 *   wickets bonus     10 for 3 or more wickets (flat)
 *   maiden            15 each
 *   dot ball          1 per legal ball with no runs of any kind (a leg-bye is not a dot)
 *   extras conceded   -1 per wide or no-ball bowled (per delivery, not per run)
 *   economy bonus     (3+ overs = 18+ legal balls) economy <=4: 25, <=5: 20, <=6: 15, <=7: 10, <=8: 5
 *   catch 10, run-out 20, stumping 15 (one fielder per run-out: see creditRunOut)
 *
 * Works in the browser (window.SCLAB_SCORING) and in Node (require).
 */
(function (root) {
  "use strict";

  const RULES = {
    RUN: 1,
    SR_MIN_RUNS: 20,
    SR_BANDS: [[160, 25], [150, 20], [140, 15], [130, 10], [120, 5]], // strike rate >= t
    RUNS_BANDS: [[100, 20], [50, 10]],                                 // runs >= t
    WICKET: 20,
    WICKETS_BONUS_MIN: 3,
    WICKETS_BONUS: 10,
    MAIDEN: 15,
    DOT: 1,
    EXTRA: -1,
    ER_MIN_BALLS: 18,
    ER_BANDS: [[4, 25], [5, 20], [6, 15], [7, 10], [8, 5]],            // economy <= t
    CATCH: 10,
    RUNOUT: 20,
    STUMPING: 15,
  };

  const num = (v) => (Number.isFinite(+v) ? +v : 0);

  /** "3.4" overs -> 22 legal balls (cricket notation: the part after the dot is balls). */
  function oversToBalls(overs) {
    if (overs == null || overs === "") return 0;
    const s = String(overs);
    const [o, b] = s.split(".");
    return num(o) * 6 + num(b || 0);
  }

  function strikeRateBonus(runs, balls) {
    runs = num(runs); balls = num(balls);
    if (runs < RULES.SR_MIN_RUNS || balls <= 0) return 0;
    const sr = (100 * runs) / balls;
    for (const [t, b] of RULES.SR_BANDS) if (sr >= t - 1e-9) return b;
    return 0;
  }

  function runsBonus(runs) {
    runs = num(runs);
    for (const [t, b] of RULES.RUNS_BANDS) if (runs >= t) return b;
    return 0;
  }

  function economyBonus(conceded, balls) {
    conceded = num(conceded); balls = num(balls);
    if (balls < RULES.ER_MIN_BALLS) return 0;
    const econ = (6 * conceded) / balls;
    for (const [t, b] of RULES.ER_BANDS) if (econ <= t + 1e-9) return b;
    return 0;
  }

  /**
   * Score one player's match.
   * line: { runs, balls, wickets, maidens, dots, wides, noballs, conceded,
   *         bowlBalls (legal balls bowled) | overs ("3.4"), catches, runouts, stumpings }
   * Returns { total, parts: {runs, sr_bonus, runs_bonus, wickets, wickets_bonus, maidens,
   *           dots, extras, economy_bonus, catches, runouts, stumpings} } (SuperCoach's categories).
   */
  function score(line) {
    const l = line || {};
    const bowlBalls = l.bowlBalls != null ? num(l.bowlBalls) : oversToBalls(l.overs);
    const wk = num(l.wickets);
    const parts = {
      runs: RULES.RUN * num(l.runs),
      sr_bonus: strikeRateBonus(l.runs, l.balls),
      runs_bonus: runsBonus(l.runs),
      wickets: RULES.WICKET * wk,
      wickets_bonus: wk >= RULES.WICKETS_BONUS_MIN ? RULES.WICKETS_BONUS : 0,
      maidens: RULES.MAIDEN * num(l.maidens),
      dots: RULES.DOT * num(l.dots),
      extras: RULES.EXTRA * (num(l.wides) + num(l.noballs)) || 0, // no -0
      economy_bonus: economyBonus(l.conceded, bowlBalls),
      catches: RULES.CATCH * num(l.catches),
      runouts: RULES.RUNOUT * num(l.runouts),
      stumpings: RULES.STUMPING * num(l.stumpings),
    };
    let total = 0;
    for (const k in parts) total += parts[k];
    return { total, parts };
  }

  /**
   * A run-out with several named fielders scores 20 for ONE of them (BBL|14-15: 25 of 28 fit):
   * not the bowler; else not the wicketkeeper; else the first named.
   */
  function creditRunOut(fielders, bowler, keepers) {
    const ks = new Set(keepers || []);
    let pool = (fielders || []).filter((f) => f !== bowler);
    if (!pool.length) pool = (fielders || []).slice();
    const pool2 = pool.filter((f) => !ks.has(f));
    return (pool2.length ? pool2 : pool)[0] ?? null;
  }

  /** SuperCoach's own feed keys for the same categories (player_match_stats). */
  const FEED_KEYS = {
    runs: "runs", sr_bonus: "runs_bonus", runs_bonus: "fours", wickets: "wickets",
    wickets_bonus: "wickets_bonus", maidens: "maiden_overs", dots: "dotballs",
    extras: "extras_conceded", economy_bonus: "economy_rate", catches: "catches",
    runouts: "runouts", stumpings: "stumpings",
  };

  const api = { RULES, FEED_KEYS, score, creditRunOut, strikeRateBonus, runsBonus, economyBonus, oversToBalls };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (root) root.SCLAB_SCORING = api;
})(typeof window !== "undefined" ? window : typeof globalThis !== "undefined" ? globalThis : this);
