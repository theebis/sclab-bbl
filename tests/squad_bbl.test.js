import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

function loadSquadModule() {
  const ctx = { window: {} };
  ctx.globalThis = ctx;
  vm.runInNewContext(fs.readFileSync(new URL("../squad_bbl.js", import.meta.url), "utf8"), ctx);
  return ctx.window.SCLabSquad;
}

test("BBL 17-player squad structure enforces 2 WKP / 7 BAT / 7 BWL / 1 FLX and DPP swings", () => {
  const sq = loadSquadModule();
  assert.equal(sq.FIELD_SLOTS.length, 12);
  assert.equal(sq.BENCH_SLOTS.length, 5);
  assert.equal(sq.ALL_SLOTS.length, 17);

  // Build 17 legal players including WKP/BAT and BAT/BWL DPPs
  const players = [
    { id: 1, positions: ["WKP", "BAT"], price: 130000, projRound: 100 },
    { id: 2, positions: ["WKP", "BAT"], price: 90000, projRound: 60 },
    { id: 3, positions: ["WKP", "BAT"], price: 80000, projRound: 80 }, // 3rd WKP must swing into BAT/FLX!
    ...Array.from({ length: 6 }, (_, i) => ({ id: 10 + i, positions: ["BAT"], price: 100000, projRound: 70 })),
    ...Array.from({ length: 7 }, (_, i) => ({ id: 20 + i, positions: ["BWL"], price: 100000, projRound: 75 })),
    { id: 30, positions: ["BAT", "BWL"], price: 120000, projRound: 95 } // goes to FLX or swings cleanly
  ];
  const res = sq.solveAssignment(players);
  assert.equal(res.legal, true);
  assert.equal(Object.keys(res.slots).length, 17);

  // Adding an 18th player must fail
  const extra = sq.isLegalAdd(players, { id: 99, positions: ["BAT"], price: 50000, projRound: 50 });
  assert.equal(extra.ok, false);
});

test("Rejects impossible squad with 9 pure BWL (max 7 BWL + 1 FLX = 8)", () => {
  const sq = loadSquadModule();
  const eightBwl = Array.from({ length: 8 }, (_, i) => ({ id: i + 1, positions: ["BWL"], price: 100000, projRound: 60 }));
  assert.equal(sq.solveAssignment(eightBwl).legal, true);
  const ninth = sq.isLegalAdd(eightBwl, { id: 9, positions: ["BWL"], price: 100000, projRound: 60 });
  assert.equal(ninth.ok, false);
});
