/*
 * pricing_bbl.js — SuperCoach BBL price + breakeven model (SCLab, v1 contract).
 *
 * The formula (fitted on BBL|15 = 2025-26: 729 / 729 real price changes reproduced
 * to the $100 with that round's scale A; BBL|14 = 2024-25: 94%, see docs/CONTRACT.md):
 *
 *   window  = this round's games + earlier completed rounds walked back
 *             (rounds with 0 games add nothing) until the window holds 3+ games
 *   G, pts  = games and SuperCoach points in that window
 *   step1   = round100( max(MIN_PRICE, price × (1 − G/12) + K/12 × pts) )
 *   new     = max(MIN_PRICE, round100(step1 × A))
 *
 *   K  = the season's magic number (starting price ÷ last season's average).
 *   A  = a market-wide scale set each round (= Σ old prices ÷ Σ step1 over the
 *        players whose price moves; BBL|15 rounds: 0.980–1.020). Unknown before
 *        the round, so projections use BASE_SCALE.
 *   A player who plays 0 games in a round does not move.
 *
 * Breakeven (the round score that keeps the price unchanged, ignoring rounding):
 *   BE_round = 12/K × (price/A − price × (1 − G/12)) − prevPts
 *            = G × price / K − prevPts            (when A = 1)
 *
 * VERIFY AFTER ROUND 1's FIRST REAL PRICE MOVE (Sat 19 Dec 2026 or so):
 *   - K_2026 = 2755.75 is estimated from starting prices (last season's averages
 *     are published to 2 decimals, so K is known to about ±0.1).
 *   - Window 3 games / divisor 12 / floor $39,500 were exact for BBL|15; the
 *     2026-27 settings feed is identical (price_change_games 1, rounding 100).
 *   - Re-run `python scripts/fit_price.py` once Round 1 rows exist.
 *
 * Works in the browser (window.SCLAB_PRICING) and in Node (module.exports).
 */
(function (root) {
  "use strict";

  const PRICING = {
    K: 2755.75,            // BBL|16 magic number (estimated; verify after Round 1)
    WINDOW_GAMES: 3,       // walk back whole rounds until the window holds 3+ games
    DIVISOR: 12,           // each game in the window moves the price 1/12 of the way
    MIN_PRICE: 39500,      // floor (applied before and after the scale)
    ROUNDING: 100,         // SuperCoach rounds prices to $100
    BASE_SCALE: 1.0,       // A used before a round is priced (BBL|15 mean ≈ 1.000)
    MIN_GAMES_TO_MOVE: 1,  // settings.game.price_change_games
    calibratedOn: "BBL|15 (2025-26) Rounds 1-9: 729/729 exact; BBL|14 (2024-25): 665/710",
  };

  function round100(x) {
    return Math.floor(x / PRICING.ROUNDING + 0.5) * PRICING.ROUNDING;
  }

  /**
   * Normalise a form history to completed rounds with games, oldest first.
   * Accepts [[round, points, games, price?], ...] or [{round, points, games}, ...].
   */
  function normHistory(formHistory) {
    const out = [];
    for (const r of formHistory || []) {
      const row = Array.isArray(r) ? { round: r[0], points: r[1], games: r[2] } : r;
      const g = Number(row && row.games) || 0;
      if (g > 0) out.push({ round: Number(row.round), points: Number(row.points) || 0, games: g });
    }
    out.sort((a, b) => a.round - b.round);
    return out;
  }

  /**
   * The rolling window for a round: this round's games + earlier rounds walked back.
   * @param {Array} formHistory completed rounds BEFORE the round being priced
   * @param {number} roundGames games this round
   * @returns {{G:number, prevPts:number, prevGames:number}}
   */
  function windowFor(formHistory, roundGames) {
    let G = Math.max(0, Number(roundGames) || 0);
    let prevPts = 0;
    let prevGames = 0;
    const hist = normHistory(formHistory);
    for (let i = hist.length - 1; i >= 0 && G < PRICING.WINDOW_GAMES; i--) {
      G += hist[i].games;
      prevPts += hist[i].points;
      prevGames += hist[i].games;
    }
    return { G, prevPts, prevGames };
  }

  /**
   * New price after a round.
   * @param {object} o
   * @param {number} o.price        price during the round (before this round's change)
   * @param {number} o.points       SuperCoach points scored this round (all games)
   * @param {number} o.games        games played this round
   * @param {Array}  [o.formHistory] completed earlier rounds [[round, pts, games, price], ...]
   * @param {number} [o.scale]      the round's market scale A (default BASE_SCALE)
   * @param {number} [o.K]          magic number override (other seasons / tests)
   * @returns {number} new price (multiple of $100, ≥ MIN_PRICE)
   */
  function projectPrice(o) {
    const price = Number(o.price);
    const games = Number(o.games) || 0;
    if (!(price > 0)) return price;
    if (games < PRICING.MIN_GAMES_TO_MOVE) return price;
    const K = o.K || PRICING.K;
    const A = o.scale || PRICING.BASE_SCALE;
    const { G, prevPts } = windowFor(o.formHistory, games);
    const pts = (Number(o.points) || 0) + prevPts;
    const raw = price * (1 - G / PRICING.DIVISOR) + (K / PRICING.DIVISOR) * pts;
    const step1 = round100(Math.max(PRICING.MIN_PRICE, raw));
    return Math.max(PRICING.MIN_PRICE, round100(step1 * A));
  }

  /**
   * Breakeven for a round: the total score (over all the round's games) that keeps
   * the price where it is, plus the same per game.
   * @param {object} o
   * @param {number} o.price
   * @param {number} o.games        games the player's team has this round (0 = bye)
   * @param {Array}  [o.formHistory] completed rounds before this one
   * @param {number} [o.scale] [o.K]
   * @returns {{round:number|null, perGame:number|null, G:number, prevPts:number, atFloor:boolean}}
   *   round/perGame are null on a bye (price can't move). Values can be negative
   *   (a player whose price lags his scores rises even with a 0).
   */
  function calcBreakeven(o) {
    const price = Number(o.price);
    const games = Number(o.games) || 0;
    if (!(price > 0) || games < PRICING.MIN_GAMES_TO_MOVE) {
      return { round: null, perGame: null, G: 0, prevPts: 0, atFloor: false };
    }
    const K = o.K || PRICING.K;
    const A = o.scale || PRICING.BASE_SCALE;
    const { G, prevPts } = windowFor(o.formHistory, games);
    const be = (PRICING.DIVISOR / K) * (price / A - price * (1 - G / PRICING.DIVISOR)) - prevPts;
    return {
      round: Math.round(be),
      perGame: Math.round((be / games) * 10) / 10,
      G,
      prevPts,
      atFloor: price <= PRICING.MIN_PRICE,
    };
  }

  /**
   * Price change for a given score (convenience for "if he scores X" sliders).
   */
  function priceChange(o) {
    return projectPrice(o) - Number(o.price);
  }

  const api = { PRICING, round100, windowFor, projectPrice, calcBreakeven, priceChange, normHistory };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (root) root.SCLAB_PRICING = api;
})(typeof window !== "undefined" ? window : typeof globalThis !== "undefined" ? globalThis : null);
