const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");

function setup() {
  const store = new Map();
  const data = {season:"test", status:{upcoming_round:1}, rounds:[1,2].map(round => ({round,start:"2099-01-01"}))};
  const players = [{id:1,projRound:40},{id:2,projRound:60}];
  const squad = {slots:{BAT1:1,BAT2:2},captainId:1,vcId:2};
  const window = {
    SCLAB:{data,state:{squad},getSquadPlayers:()=>players,getAllPlayers:()=>players},
    SCLabSquad:{FIELD_SLOTS:[{key:"BAT1"},{key:"BAT2"}]}
  };
  const localStorage = {getItem:key=>store.get(key), setItem:(key,value)=>store.set(key,value)};
  vm.runInNewContext(fs.readFileSync(path.resolve(__dirname,"../tools_bbl.js"),"utf8"), {window,localStorage});
  return {tools:window.SCLabTools,data,players,squad,archive:()=>JSON.parse(store.get("sclab_bbl_test_snapshots"))};
}

test("before lockout the snapshot follows edits, then preserves roles and points across rounds", () => {
  const {tools,data,players,squad,archive} = setup();
  tools.capture();
  assert.equal(tools.frozenTotal(),140);
  squad.captainId = 2;
  squad.vcId = 1;
  tools.capture();
  assert.equal(tools.frozenTotal(),160);
  data.status.live_round = 1;
  players[0].projRound = 99;
  squad.captainId = 1;
  tools.capture();
  assert.equal(tools.frozenTotal(),160);
  data.status = {upcoming_round:2};
  tools.capture();
  assert.equal(tools.frozenTotal(),258);
  assert.equal(archive()[1].squad.captainId,2);
  assert.equal(archive()[1].players[0].projRound,40);
  assert.equal(archive()[2].squad.captainId,1);
});

test("first visit during lockout labels a reconstructed baseline and keeps it through clearing", () => {
  const {tools,data,players,archive} = setup();
  data.status.live_round = 1;
  tools.capture();
  assert.match(archive()[1].source,/during lockout/);
  players.length = 0;
  tools.capture();
  assert.equal(archive()[1].players.length,2);
});

test("clearing the team before lockout clears the draft baseline", () => {
  const {tools,players} = setup();
  tools.capture();
  players.length = 0;
  tools.capture();
  assert.equal(tools.frozenTotal(),null);
});

test("the projected selector precedes live and edits leave the locked projection unchanged", () => {
  const {tools,data,squad} = setup();
  data.status.live_round = 1;
  tools.capture();
  tools.remember();
  squad.captainId = 2;
  tools.remember();
  tools.capture();
  assert.equal(tools.frozenTotal(),140);
  assert.match(tools.switcher(null), /Projected<.*currentSquad" aria-pressed="true".*Live</s);
  assert.match(tools.switcher({round:1}), /frozenSquad" aria-pressed="true".*Projected<.*currentSquad" aria-pressed="false"/s);
});
