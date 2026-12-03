// node --test tests/   (Node 18+)
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const P = require("../pricing_bbl.js");

const root = path.join(__dirname, "..");
const readJson = (p) => JSON.parse(fs.readFileSync(path.join(root, p), "utf8"));

// Each round's market scale A, as found by scripts/fit_price.py (midpoint of the exact interval).
const SCALES = {
  bbl15: { 1: 1.002015, 2: 1.00273, 3: 0.99165, 4: 0.989405, 5: 0.98024, 6: 0.98037, 7: 1.01218, 8: 1.012305, 9: 1.01956 },
  bbl14: { 1: 0.99915, 2: 0.998755, 3: 1.00112, 4: 0.992605, 5: 0.98417, 6: 0.985745, 7: 0.977305, 8: 0.97565, 9: 0.9849 },
};

function replay(file, scales) {
  const hist = readJson(file);
  let exact = 0;
  let total = 0;
  const misses = [];
  for (const [id, rowsIn] of Object.entries(hist.players)) {
    const rows = rowsIn.slice().sort((a, b) => a[0] - b[0]);
    let price = rows[0][3];
    const form = [];
    for (const [round, games, points, after] of rows.slice(1)) {
      if (!after) continue;
      if (games > 0) {
        const got = P.projectPrice({ price, points, games, formHistory: form, scale: scales[round], K: hist.K });
        total++;
        if (got === after) exact++;
        else misses.push({ id, round, price, points, games, after, got });
        form.push([round, points, games, after]);
      } else {
        assert.equal(after, price, `player ${id} moved in round ${round} with no game`);
      }
      price = after;
    }
  }
  return { exact, total, misses };
}

test("BBL|15 (2025-26): every real price change reproduced to the $100", () => {
  const r = replay("tests/fixtures/bbl15_price_history.json", SCALES.bbl15);
  assert.equal(r.total, 729);
  assert.equal(r.exact, 729, `misses: ${JSON.stringify(r.misses.slice(0, 5))}`);
});

test("BBL|14 (2024-25): formula still holds for 94%+ (older season, guard only)", () => {
  const r = replay("tests/fixtures/bbl14_price_history.json", SCALES.bbl14);
  assert.ok(r.exact / r.total >= 0.94, `${r.exact}/${r.total}`);
});

test("window walks back whole rounds until 3+ games and skips 0-game rounds", () => {
  const form = [[1, 50, 1], [2, 0, 0], [3, 120, 2], [4, 30, 1]];
  assert.deepEqual(P.windowFor(form, 1), { G: 4, prevPts: 150, prevGames: 3 });
  assert.deepEqual(P.windowFor(form, 2), { G: 3, prevPts: 30, prevGames: 1 });
  assert.deepEqual(P.windowFor(form, 3), { G: 3, prevPts: 0, prevGames: 0 });
  assert.deepEqual(P.windowFor([], 1), { G: 1, prevPts: 0, prevGames: 0 });
  // order of the history array doesn't matter; object rows work too
  assert.deepEqual(P.windowFor([{ round: 4, points: 30, games: 1 }, { round: 3, points: 120, games: 2 }], 1), { G: 4, prevPts: 150, prevGames: 3 });
});

test("no game = no price change; floor holds", () => {
  assert.equal(P.projectPrice({ price: 150000, points: 0, games: 0 }), 150000);
  assert.equal(P.projectPrice({ price: 39500, points: -5, games: 1 }), 39500);
  assert.equal(P.projectPrice({ price: 42000, points: 0, games: 2, scale: 0.98 }), 39500);
  assert.equal(P.calcBreakeven({ price: 120000, games: 0 }).round, null);
});

test("breakeven: scoring the breakeven keeps the price (within rounding), +/- 10 moves it", () => {
  const cases = [
    { price: 137200, games: 2, formHistory: [] },
    { price: 137200, games: 1, formHistory: [] },
    { price: 88000, games: 1, formHistory: [[1, 140, 2, 99000]] },
    { price: 210000, games: 1, formHistory: [[1, 20, 1, 190000], [2, 35, 1, 175000]] },
    { price: 60000, games: 2, formHistory: [[1, 90, 1, 70000], [2, 0, 0, 70000], [3, 15, 1, 64000]] },
  ];
  for (const c of cases) {
    for (const scale of [1, 0.985, 1.015]) {
      const be = P.calcBreakeven({ ...c, scale });
      const unrounded = be.round; // integer; rounding can move the price by one $100 step at most
      const same = P.projectPrice({ ...c, points: unrounded, scale });
      assert.ok(Math.abs(same - c.price) <= 300, `${JSON.stringify(c)} A=${scale}: BE ${be.round} -> ${same}`);
      assert.ok(P.projectPrice({ ...c, points: unrounded + 10, scale }) > c.price - 100);
      assert.ok(P.projectPrice({ ...c, points: unrounded - 10, scale }) < c.price + 100);
      assert.equal(be.perGame, Math.round((((12 / P.PRICING.K) * (c.price / scale - c.price * (1 - be.G / 12)) - be.prevPts) / c.games) * 10) / 10);
    }
  }
  // Round 1 with A = 1: breakeven per game is simply price / K
  assert.equal(P.calcBreakeven({ price: 137200, games: 2 }).perGame, Math.round((137200 / P.PRICING.K) * 10) / 10);
});

test("live bbl_data.json: every breakeven matches the JS model (Python port agrees)", () => {
  const data = readJson("bbl_data.json");
  assert.equal(data.schema, "sclab-bbl/v1");
  assert.equal(data.pricing.K, P.PRICING.K);
  assert.equal(data.pricing.min_price, P.PRICING.MIN_PRICE);
  let n = 0;
  for (const p of data.players) {
    if (!p.next_round) continue;
    const form = p.rounds.filter((h) => h.final && h.round < p.next_round).map((h) => [h.round, h.points, h.games, h.price]);
    const be = P.calcBreakeven({ price: p.price, games: p.next_games, formHistory: form });
    assert.deepEqual(p.be, be, `${p.name}`);
    n++;
  }
  assert.ok(n >= 100, `only ${n} players had a breakeven`);
});

test("live bbl_data.json: starting prices fit the season magic number", () => {
  // Players with a full previous season are priced at round100(K x last season's average).
  // previous_average is published to 2 decimals, so allow one $100 step. $58,500 is the
  // starting floor for experienced players (rookies start at $39,500); a few prices are
  // set by hand (e.g. a star coming back from a short season), hence 90%, not 100%.
  const data = readJson("bbl_data.json");
  const full = data.players.filter((p) => p.last_season.games >= 7 && p.start_price > 58500);
  const ok = full.filter((p) => Math.abs(P.round100(P.PRICING.K * p.last_season.avg) - p.start_price) <= 100);
  assert.ok(full.length >= 30, `only ${full.length} full-season players`);
  assert.ok(ok.length / full.length >= 0.9, `${ok.length}/${full.length} fit K=${P.PRICING.K}`);
});
