const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");

require(path.join(__dirname, "..", "importmatch_bbl.js"));
const M = globalThis.SCLabImportMatch;
const DATA = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "bbl_data.json"), "utf8"));
const PLAYERS = DATA.players;

test("matches all 17 players from BBL field card text with SY6, prices, roles and bench", () => {
  const txt = [
    "C. Bancroft SYT | BAT $58,500 \u27e6slot:WKP\u27e7",
    "D. Warner SYT $199,100 \u27e6role:c\u27e7 \u27e6slot:BAT\u27e7",
    "B. Stokes ADL | BWL $175,400 \u27e6slot:BAT\u27e7",
    "L. Scott ADL | BWL $157,900 \u27e6slot:BAT\u27e7",
    "D. Sams SYT | BWL $139,200 \u27e6slot:BAT\u27e7",
    "M. Labuschagno BNE $130,200 \u27e6slot:BAT\u27e7",
    "M. Short ADL | BAT $178,000 \u27e6role:v\u27e7 \u27e6slot:BWL\u27e7",
    "S. Johnson BNE $155,000 \u27e6slot:BWL\u27e7",
    "T. Boult SYT $152,000 \u27e6slot:BWL\u27e7",
    "B. Dwarshuls SYG | BAT $125,500 \u27e6slot:BWL\u27e7",
    "S. Abbott SY6 $108,300 \u27e6slot:BWL\u27e7",
    "H. Rauf ADL | BWL $156,000 \u27e6slot:FLX\u27e7",
    "J. Peirson BNE | BAT $62,000 \u27e6role:e\u27e7 \u27e6nsc\u27e7",
    "J. Scott SY6 | BWL $39,500 \u27e6nsc\u27e7",
    "W. Salzmann SYT | BWL $39,500 \u27e6role:e\u27e7 \u27e6nsc\u27e7",
    "T. Sangha SYT $58,500 \u27e6role:e\u27e7 \u27e6nsc\u27e7",
    "A. Aniezark MLS $39,500 \u27e6nsc\u27e7"
  ].join("\n");

  const res = M.matchText(txt, PLAYERS);
  assert.equal(res.matches.length, 17);
  assert.equal(res.matches.filter((m) => m.confidence === "high").length, 17);

  const byName = Object.fromEntries(res.matches.map((m) => [m.player.name, m]));
  assert.equal(byName["David Warner"].captain, true);
  assert.equal(byName["Matt Short"].vice, true);
  assert.equal(byName["Jimmy Peirson"].emergency, true);
  assert.equal(byName["Will Salzmann"].emergency, true);
  assert.equal(byName["Tanveer Sangha"].emergency, true);
  assert.equal(res.matches.filter((m) => m.bench).length, 5);

  const assigned = M.assignImportedSquad(res.matches);
  assert.equal(assigned.legal, true);
  assert.equal(Object.keys(assigned.slots).length, 17);
  assert.equal(assigned.captainId, byName["David Warner"].player.id);
  assert.equal(assigned.vcId, byName["Matt Short"].player.id);
  assert.equal(Object.keys(assigned.emergencies).length, 3);
  assert.equal(assigned.slots.WKP1, byName["Cameron Bancroft"].player.id);
  assert.equal(assigned.slots.FLX1, byName["Haris Rauf"].player.id);
});

test("disambiguates shared BBL surnames (Tom Rogers MLR/MLS, Sangha, Scott) using position, initial and club", () => {
  const txt = M.joinRows([
    "T Rogers",
    "BWL | MLR v PER",
    "T Rogers",
    "BAT | MLS v ADL",
    "T Sangha",
    "BWL | SYT v ADL",
    "J Sangha",
    "BAT | SYT v ADL",
    "L Scott",
    "BAT | SYT v ADL",
    "J Scott",
    "BAT | BNE v SY6"
  ].join("\n"));

  const res = M.matchText(txt, PLAYERS);
  const picked = new Set(res.matches.map((m) => `${m.player.name}:${m.player.team}`));
  assert.ok(picked.has("Tom Rogers:MLR"));
  assert.ok(picked.has("Tom Rogers:MLS"));
  assert.ok(picked.has("Tanveer Sangha:SYT"));
  assert.ok(picked.has("Jason Sangha:ADL"));
  assert.ok(picked.has("Liam Scott:ADL"));
  assert.ok(picked.has("Jake Scott:SY6"));
});
