const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function loadSquadModule() {
  const ctx = { window: {} };
  ctx.globalThis = ctx;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "..", "squad_bbl.js"), "utf8"), ctx);
  return ctx.window.SCLabSquad;
}

test("BBL 17-player squad structure enforces 2 WKP / 7 BAT / 7 BWL / 1 FLX and DPP swings", () => {
  const sq = loadSquadModule();
  assert.equal(sq.FIELD_SLOTS.length, 12);
  assert.equal(sq.BENCH_SLOTS.length, 5);
  assert.equal(sq.ALL_SLOTS.length, 17);

  const players = [
    { id: 1, positions: ["WKP", "BAT"], price: 130000, projRound: 100 },
    { id: 2, positions: ["WKP", "BAT"], price: 90000, projRound: 60 },
    { id: 3, positions: ["WKP", "BAT"], price: 80000, projRound: 80 },
    ...Array.from({ length: 6 }, (_, i) => ({ id: 10 + i, positions: ["BAT"], price: 100000, projRound: 70 })),
    ...Array.from({ length: 7 }, (_, i) => ({ id: 20 + i, positions: ["BWL"], price: 100000, projRound: 75 })),
    { id: 30, positions: ["BAT", "BWL"], price: 120000, projRound: 95 }
  ];
  const res = sq.solveAssignment(players);
  assert.equal(res.legal, true);
  assert.equal(Object.keys(res.slots).length, 17);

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
