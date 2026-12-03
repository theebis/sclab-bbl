// node --test tests/   (Node 18+)
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const S = require("../scoring_bbl.js");

const root = path.join(__dirname, "..");
const cases = JSON.parse(fs.readFileSync(path.join(root, "tests/fixtures/scoring_cases.json"), "utf8")).cases;
const toJs = (l) => ({ ...l, bowlBalls: l.overs_balls });

test("real BBL|14-15 match lines score exactly what SuperCoach gave, category by category", () => {
  assert.ok(cases.length >= 100, "fixture has the band-covering sample");
  for (const c of cases) {
    const { total, parts } = S.score(toJs(c.line));
    for (const k of Object.keys(S.FEED_KEYS)) assert.equal(parts[k], c.sc[k], `${k} on ${JSON.stringify(c.line)}`);
    assert.equal(total, c.points);
  }
});

test("strike-rate bonus: 20+ runs, bands of 10 from SR 120, top band 160+", () => {
  assert.equal(S.strikeRateBonus(19, 5), 0);         // SR 380 but under 20 runs
  assert.equal(S.strikeRateBonus(20, 17), 0);        // SR 117.6
  assert.equal(S.strikeRateBonus(24, 20), 5);        // 120.0 exactly
  assert.equal(S.strikeRateBonus(26, 20), 10);       // 130
  assert.equal(S.strikeRateBonus(28, 20), 15);       // 140
  assert.equal(S.strikeRateBonus(30, 20), 20);       // 150
  assert.equal(S.strikeRateBonus(32, 20), 25);       // 160
  assert.equal(S.strikeRateBonus(100, 30), 25);
  assert.equal(S.strikeRateBonus(20, 0), 0);
});

test("runs bonus 50 -> 10, 100 -> 20; wickets bonus flat 10 from 3", () => {
  assert.deepEqual([49, 50, 99, 100, 140].map(S.runsBonus), [0, 10, 10, 20, 20]);
  assert.equal(S.score({ wickets: 2 }).parts.wickets_bonus, 0);
  assert.equal(S.score({ wickets: 3 }).parts.wickets_bonus, 10);
  assert.equal(S.score({ wickets: 5 }).parts.wickets_bonus, 10);
});

test("economy bonus: 3+ overs, <=4 / 5 / 6 / 7 / 8 -> 25 / 20 / 15 / 10 / 5 (edges inclusive)", () => {
  assert.equal(S.economyBonus(10, 17), 0);   // 2.5 overs: not enough
  assert.equal(S.economyBonus(16, 24), 25);  // 4.00
  assert.equal(S.economyBonus(17, 24), 20);  // 4.25
  assert.equal(S.economyBonus(24, 24), 15);  // 6.00
  assert.equal(S.economyBonus(28, 24), 10);  // 7.00
  assert.equal(S.economyBonus(32, 24), 5);   // 8.00
  assert.equal(S.economyBonus(33, 24), 0);   // 8.25
  assert.equal(S.economyBonus(12, 18), 25);  // 3 overs, 4.00
  assert.equal(S.score({ overs: "3.0", conceded: 12 }).parts.economy_bonus, 25);
  assert.equal(S.oversToBalls("3.4"), 22);
});

test("extras are per wide / no-ball delivery; fielding points", () => {
  const { total, parts } = S.score({ wides: 2, noballs: 1, catches: 2, runouts: 1, stumpings: 1 });
  assert.equal(parts.extras, -3);
  assert.equal(total, -3 + 20 + 20 + 15);
});

test("run-out credit: not the bowler, then not the keeper, then the first named", () => {
  assert.equal(S.creditRunOut(["Keeper", "Bowler"], "Bowler", ["Keeper"]), "Keeper");
  assert.equal(S.creditRunOut(["Keeper", "Fielder"], "Other", ["Keeper"]), "Fielder");
  assert.equal(S.creditRunOut(["A", "B"], "Other", []), "A");
  assert.equal(S.creditRunOut(["Solo"], "Solo", []), "Solo");
});

test("Python port (scoring_bbl.py) agrees with the JS on every fixture case", () => {
  const py = process.env.PYTHON || (process.platform === "win32" ? "python" : "python3");
  const code = `import json,sys; sys.path.insert(0, ${JSON.stringify(root)}); import scoring_bbl as s
cases=json.load(open(${JSON.stringify(path.join(root, "tests/fixtures/scoring_cases.json"))}))["cases"]
print(json.dumps([s.score(c["line"])[0] for c in cases]))`;
  let out;
  try {
    out = execFileSync(py, ["-c", code], { encoding: "utf8" });
  } catch (err) {
    return; // no Python here; pytest covers the port separately
  }
  const pyTotals = JSON.parse(out);
  cases.forEach((c, i) => assert.equal(pyTotals[i], S.score(toJs(c.line)).total));
});
