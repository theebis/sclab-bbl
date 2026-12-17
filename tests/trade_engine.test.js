const test = require("node:test");
const assert = require("node:assert/strict");
const {create} = require("../trade_engine.js");
const {projectPrice} = require("../pricing_bbl.js");

const slots = "WKP1 BAT1 BAT2 BAT3 BAT4 BAT5 BWL1 BWL2 BWL3 BWL4 BWL5 FLX1 B_WKP1 B_BAT1 B_BAT2 B_BWL1 B_BWL2".split(" ");
function pool() {
  const player = (id,positions,ppg) => ({id,positions,proj:{ppg},price:100000,team:"A",rounds:[]});
  const players = slots.map((k,i) => player(i+1,[i===11?"BAT":k.replace(/^B_|\d/g,"")],i+1));
  players.push(player(18,["BAT"],70),player(19,["BWL"],60),player(20,["WKP"],50),
    player(21,["BAT","BWL"],40),player(22,["BAT"],35));
  const squad = {slots:Object.fromEntries(slots.map((k,i) => [k,i+1])),captainId:1,vcId:2};
  const data = {status:{upcoming_round:1},players,rounds:[1,2,3].map(round => ({round,team_games:{A:1,B:round===1?0:2}}))};
  return {data,players,squad,round:1,bank:0,goal:"points",now:0};
}

test("assignment maximises field, drops lowest, doubles captain and respects locked field/bench roles", () => {
  const input = pool();
  const first = create(input).evaluate([]);
  assert.equal(first.captainId,17);
  assert.deepEqual(first.rounds[0].field,[17,16,15,14,13,12,11,10,9,6,5,4]);
  assert.equal(first.points,145);
  for (const id of [1,2,17]) input.players[id-1].locked = true;
  const e = create(input), locked = e.evaluate([]);
  assert.equal(locked.slots.B_BWL2,17);
  assert.equal(locked.captainId,1);
  assert.equal(locked.vcId,2);
  assert.equal(e.evaluate([[17,19]]),null);
  assert.equal(e.evaluate([[1,20]]),null);
  assert.equal(create({...input,round:2}).evaluate([]).captainId,17);
});

test("DPP swings allow a bowler to replace a batter where the bench and flex permit it", () => {
  const input = pool();
  input.players[6].positions.push("BAT");
  const e = create(input);
  const result = e.evaluate([[2,19]]);
  assert(result);
  assert.equal(Object.values(result.slots).length,17);
  for (const [slot,id] of Object.entries(result.slots)) {
    assert(slot==="FLX1" || input.players[id-1].positions.includes(slot.replace(/^B_|\d/g,"")));
  }
  assert.equal(e.evaluate([[1,19]]),null);
  assert.equal(e.evaluate([[2,18],[3,18]]),null);
  assert.equal(e.evaluate([[2,18],[2,19]]),null);
  assert.equal(e.evaluate([[2,3]]),null);
});

test("multi-round schedule prices roll forecast history through doubles, absences and byes", () => {
  const input = pool();
  const p = input.players[17];
  p.team="B";
  p.avail={out_rounds:[3]};
  const x = create({...input,horizon:3}).player(18);
  assert.equal(x.points,140);
  assert.equal(x.games,2);
  assert.equal(x.growth,projectPrice({price:p.price,points:140,games:2})-p.price);
  assert.equal(x.rounds[2].growth,0);
  const rows = create({...input,horizon:3}).player(19).rounds;
  const history = [];
  let price=100000;
  for (const row of rows) {
    price=projectPrice({price,points:60,games:1,formHistory:history});
    assert.equal(row.price,price);
    history.push(row);
  }
});

test("trade search respects budgets, locks, focus and fixed moves, with paired probabilities", () => {
  const input=pool();
  input.players[17].price=120000;
  input.players[18].price=80000;
  input.players[19].next_lock="1969-12-31T00:00:00Z";
  input.players[21].avail={out_rounds:[1]};
  const e=create(input);
  assert.equal(e.evaluate([[2,18]]),null);
  assert(e.evaluate([[2,18]],{allowOverspend:true}));
  assert.equal(e.suggest(1,{in:18}).length,0);
  assert.equal(e.suggest(1,{in:20}).length,0);
  assert.equal(e.suggest(1,{in:22}).length,0);
  const best=e.suggest(2,{moves:[[7,19]],out:2})[0];
  assert.deepEqual(best.moves,[[7,19],[2,18]]);
  assert.equal(best.cost,0);
  assert.equal(best.delta,best.points-e.evaluate([]).points);
  assert.equal(best.chance,e.evaluate(best.moves).chance);
  assert(best.chance >= 0 && best.chance <=100);
  for (const plan of create(pool()).suggest(4)) {
    assert.equal(new Set(plan.moves.flat()).size,8);
    assert(plan.cost<=0);
  }
});

test("missed appearances affect selection only when the club played, avoiding double-counting live games", () => {
  const input=pool(), p=input.players[17];
  p.rounds=[{round:1,games:0,points:0,final:true}];
  assert(create({...input,round:2}).player(18).points < 70);
  p.team="B";
  assert.equal(create({...input,round:2}).player(18).points,140);
  p.team="A";
  p.locked=true;
  p.rounds=[{round:1,games:1,points:105,final:false}];
  input.data.rounds[0].team_games.A=2;
  input.data.fixtures=[{status:"post",home:"A",away:"B",round:1}];
  assert.equal(create(input).player(18).points,175);
});

test("known absences, stale revised lock times and season boundaries are enforced", () => {
  const input=pool(), p=input.players[17];
  p.avail={out_rounds:[1]};
  assert.equal(create(input).evaluate([[2,18]]),null);
  delete p.avail;
  p.next_lock="2025-01-01T00:00:00Z";
  assert(create(input).evaluate([[2,18]]));
  assert.equal(create({...input,now:Date.parse(p.next_lock)}).evaluate([[2,18]]),null);
  assert.equal(create({...input,round:3,horizon:3}).evaluate([]).rounds.length,1);
});

test("cash and balanced goals use whole squad price growth and deterministic estimates", () => {
  const input=pool();
  const before=JSON.stringify(input);
  for (const goal of ["cash","balanced"]) {
    const e=create({...input,goal,horizon:3});
    const best=e.suggest(1)[0];
    assert.equal(best.rank,best.cash/1000+(goal==="cash" ? 0 : best.delta));
    assert.equal(best.growth-e.evaluate([]).growth,best.cash);
    assert.equal(best.chance,create({...input,goal,horizon:3}).evaluate(best.moves).chance);
  }
  assert.equal(JSON.stringify(input),before);
});

test("selection distinguishes split doubles, unfinished doubles and confirmed teams", () => {
  const input = pool(), p = input.players[17];
  input.data.rounds[0].team_games.A = 2;
  p.rounds = [{round:1,games:1,points:50,final:false}];
  const chance = () => create({...input,round:2}).player(p.id).rounds[0].probability;
  input.data.fixtures = [{round:1,home:"A",away:"B",status:"post"}];
  assert.equal(chance(),1);
  input.data.fixtures.push({round:1,home:"A",away:"C",status:"post"});
  assert.equal(chance(),0.55);
  p.last_season = {games:8};
  assert.equal(chance(),0.75);
  p.rounds[0].final = true;
  input.data.fixtures = [];
  assert.equal(chance(),0.75);
  input.data.status.upcoming_round = 2;
  p.injury = "PlayingNextRound";
  assert.equal(chance(),1);
});

test("recent absences use prior appearances and skip known exclusions", () => {
  const input = pool(), p = input.players[17];
  p.rounds = [{round:1,games:1,final:true},{round:2,games:0,final:true}];
  const chance = () => create({...input,round:3}).player(p.id).rounds[0].probability;
  p.lastGames = 7;
  assert.equal(chance(),0.25);
  p.lastGames = 8;
  assert.equal(chance(),0.5);
  p.avail = {out_rounds:[2]};
  assert.equal(chance(),1);
  p.rounds[0].games = 0;
  assert.equal(chance(),0.25);
  p.lastGames = 0;
  assert.equal(chance(),0.15);
});

test("three-round form uses previous scored games only and preserves a single-round forecast", () => {
  const input = pool(), p = input.players[17];
  input.data.rounds.push({round:4,team_games:{A:1,B:1}});
  input.data.rounds[0].team_games.A = 2;
  p.rounds = [{round:1,games:2,points:280,final:true},{round:2,games:1,points:500}];
  const model = horizon => create({...input,round:2,horizon}).player(p.id);
  assert.equal(model(3).points,240);
  assert.equal(model(1).points,70);
  assert.equal(model(3).rounds[0].growth,projectPrice({
    price:p.price,points:80,games:1,formHistory:[p.rounds[0]]
  })-p.price);
  delete p.rounds[0].points;
  assert.equal(model(3).points,210);
});

test("Balanced single trades rerank eight finalists before applying the display limit", () => {
  const input = {...pool(),goal:"balanced",horizon:3};
  input.players[17].proj.ppg_hi=500;
  input.players[17].proj.ppg_lo=0;
  const engine=create(input);
  const plans=engine.suggest(1,{limit:100});
  const byValue=(a,b)=>b.rank-a.rank || b.delta-a.delta || b.cash-a.cash || a.cost-b.cost;
  const ordered=[...plans].sort(byValue);
  const top=ordered.slice(0,8).sort((a,b)=>b.rank-a.rank+5*(b.chance-a.chance)||byValue(a,b));
  assert.deepEqual(plans,[...top,...ordered.slice(8)]);
  assert.deepEqual(engine.suggest(1,{limit:1})[0].moves,top[0].moves);
  for (const override of [{goal:"cash"},{goal:"points"},{horizon:1},{horizon:2}]) {
    const list=create({...input,...override}).suggest(1);
    assert.deepEqual(list,[...list].sort(byValue));
  }
});

test("Balanced two and three trades keep the same winner at every display limit", () => {
  for (const count of [2,3]) {
    const input=pool();
    input.players[17].team="B";
    const e=create({...input,goal:"balanced",horizon:3});
    const plans=e.suggest(count,{limit:20});
    assert.equal(plans.length,20);
    const held=create({...input,goal:"balanced",horizon:3,weekly:false}).suggest(count);
    assert(held.every((p,i)=>!i || p.rank<=held[i-1].rank));
    const score=p=>p.rank+5*p.chance+0.5*p.rounds[0].delta-p.cost/4000;
    assert.equal(score(plans[0]),Math.max(...plans.slice(0,16).map(score)));
    assert.deepEqual(e.suggest(count,{limit:1})[0].moves,plans[0].moves);
    for(const p of plans) {
      assert.equal(new Set(p.moves.flat()).size,count*2);
      assert(p.cost<=input.bank);
      assert.deepEqual(e.evaluate(p.moves).slots,p.slots);
    }
  }
});

test("three-trade suggestions preserve fixed moves, player focus and locked slots", () => {
  for (const locked of [false,true]) {
    const input=pool();
    input.players[0].locked=locked;
    const e=create({...input,horizon:3,goal:"balanced"});
    const options={moves:[[2,18]],out:7,in:19};
    const result=e.suggest(3,options)[0];
    assert.deepEqual(result.moves.slice(0,2),[[2,18],[7,19]]);
    if (locked) assert.equal(result.slots.WKP1,1);
    assert.equal(e.suggest(3,{...options,limit:0}).length,0);
  }
});

test("individual projections distinguish selection uncertainty, known exclusions and confirmed XIs", () => {
  const {playerForecast}=require("../trade_engine.js");
  const {data,players}=pool(), p=players[17];
  p.proj.role="bat";
  p.lastGames=8;
  p.rounds=[{round:1,games:1,points:30,final:true}];
  data.status.upcoming_round=2;
  const forecast=()=>playerForecast(data,p,2,1,0);
  assert.equal(forecast().points,57);
  assert.equal(forecast().rounds[0].probability,0.88);
  p.injury="PlayingNextRound";
  assert.equal(forecast().points,65);
  p.avail={out_rounds:[2]};
  assert.equal(forecast().points,0);
  assert.equal(forecast().growth,0);
  assert(playerForecast(data,p,3).points>0);
});

test("individual forecasts retain settled scores and do not count byes as omissions", () => {
  const {playerForecast}=require("../trade_engine.js");
  const {data,players}=pool(),p=players[17];
  p.team="B";
  p.rounds=[{round:1,games:0,final:true},{round:2,games:1,points:96}];
  data.status.live_round=2;
  p.locked=true;
  assert.equal(playerForecast(data,p,2).points,166);
  p.injury="NotPlayingNextRound";
  assert.equal(playerForecast(data,p,2).points,96);
});
