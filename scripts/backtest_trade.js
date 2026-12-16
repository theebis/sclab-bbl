// Invoked by scripts/backtest_trade.py. Both advisors see identical pre-round pools.
"use strict";
const fs = require("node:fs");
const assert = require("node:assert/strict");
const pricing = require("../pricing_bbl.js");
const {squadTotal} = require("../live_bbl.js");
const {create} = require("../trade_engine.js");
const {year=2025, pools, actual, schedule, k, matches, players, player_games} = JSON.parse(fs.readFileSync(0, "utf8"));
const [, , stage, samples, duration] = process.argv;
const horizon = +duration, count = Number(process.argv[5] || 1);
const prior = process.argv[6] ? require(process.argv[6]) : null;
const field = "WKP1 BAT1 BAT2 BAT3 BAT4 BAT5 BWL1 BWL2 BWL3 BWL4 BWL5 FLX1".split(" ");
const bench = "B_WKP1 B_BAT1 B_BAT2 B_BWL1 B_BWL2".split(" ");
const positions = [...field, ...bench];
const cap = 2000000;
const legal = (p,key) => key === "FLX1" || p.positions.includes(key.replace(/^B_|\d/g,""));
const mean = xs => xs.reduce((a,b) => a+b,0)/xs.length;
const pct = (a,b) => b ? +(100*a/b).toFixed(2) : null;
const avg = xs => +mean(xs).toFixed(2);
const median = xs => {
  const sorted = [...xs].sort((a,b) => a-b);
  return (sorted[Math.floor((xs.length-1)/2)] + sorted[Math.floor(xs.length/2)])/2;
};

function sample(pool,seed) {
  // 80% preference for a prior appearance on the field, low-cost reserves.
  // Do not condition on playing in the evaluated round or on later success.
  const random = () => (seed = (Math.imul(seed,1664525)+1013904223)>>>0)/4294967296;
  const active = pool.filter(p => p.rounds.some(h => h.games > 0));
  const cheap = pool.filter(p => p.price <= 80000);
  for (let attempt=0; attempt<1000; attempt++) {
    const slots = {}, ids = {};
    let bank = cap;
    for (const slot of positions) {
      const preferred = bench.includes(slot) ? cheap : random() < 0.8 ? active : pool;
      const fits = p => !ids[p.id] && legal(p,slot);
      let options = preferred.filter(fits);
      if (!options.length) options = pool.filter(fits);
      // For starters, keep the more expensive of two independent draws.
      const draw = () => options[Math.floor(random()*options.length)];
      const one = draw(), two = bench.includes(slot) ? one : draw();
      const pick = one.price >= two.price ? one : two;
      ids[pick.id] = true;
      slots[slot] = pick.id;
      bank -= pick.price;
    }
    if (bank < 0 || bank > 100000) continue;
    const starters = pool.filter(p => field.some(slot => slots[slot] === p.id))
      .sort((a,b) => b.projRound - a.projRound);
    return {squad:{slots,ids,captainId:starters[0].id,vcId:starters[1].id,emergencies:{}},bank};
  }
  throw Error("Could not generate affordable team");
}

// Deployed da365fa tools_bbl.js: same-slot single swap, balanced = points + price growth / 1000.
function original(pool, squad, bank, used) {
  const values = {};
  for (const p of pool) values[p.id] = pricing.projectPrice({price:p.price,points:Math.round(p.projRound),
    games:p.nextGames,formHistory:p.rounds,K:k}) - p.price;
  const candidates = [];
  for (const a of pool.filter(p => squad.ids[p.id] && !used.has(p.id))) {
    const slot = positions.find(key => squad.slots[key] === a.id);
    for (const b of pool) {
      if (used.has(b.id) || squad.ids[b.id] || !b.nextGames || b.price - a.price > bank || !legal(b,slot)) continue;
      const delta = Math.round(b.projRound) - Math.round(a.projRound);
      const cash = values[b.id] - values[a.id];
      candidates.push({moves:[[a.id,b.id]],delta,cost:b.price-a.price,rank:delta + cash/1000});
    }
  }
  return candidates.sort((a,b) => b.rank-a.rank || b.delta-a.delta || a.cost-b.cost)[0];
}

function settled(plan, byId, round) {
  const ids = field.map(s => plan.slots[s]);
  assert.equal(new Set(positions.map(s => plan.slots[s])).size,17);
  for (const key of positions) assert(legal(byId[plan.slots[key]],key), "Illegal assignment " + key);
  assert(ids.includes(plan.captainId));
  const vice = plan.vcId ?? ids.filter(id => id !== plan.captainId)
    .sort((a,b) => byId[b].projRound - byId[a].projRound || a-b)[0];
  const scores = {};
  for (const id of ids) {
    const h = actual[id][round];
    scores[id] = {pts:h.points || 0,played:h.games>0,done:true};
  }
  return squadTotal(ids,scores,plan.captainId,vice,11).total;
}

function replay(round,index) {
  const pool = pools[round], byId = Object.fromEntries(pool.map(p => [p.id,p]));
  assert(pool.every(p => p.rounds.every(h => h.round<round)));
  const {squad,bank} = sample(pool,round*100000+index+Number(process.argv[7] ?? 731));
  const data = {rounds:schedule,status:{upcoming_round:round},rules:{salary_cap:cap},pricing:{K:k}};
  // Reproduce adding the top eligible old suggestion at each step of a plan.
  const legacy = {moves:[]};
  let remaining = bank;
  for (let i=0; !prior && i<count; i++) {
    const trade = original(pool,squad,remaining,new Set(legacy.moves.flat()));
    if (!trade) break;
    legacy.moves.push(...trade.moves);
    remaining -= trade.cost;
  }
  const input = {data,players:pool,squad,round,horizon,goal:"balanced",bank,now:0};
  const engine = create(input);
  const hold = engine.evaluate([]);
  const oldEngine = prior?.create(input);
  const oldPlan = oldEngine ? oldEngine.suggest(count)[0] || oldEngine.evaluate([]) : engine.evaluate(legacy.moves);
  const next = engine.suggest(count)[0] || {...hold,moves:[]};
  // Freeze both plans at the start. Each engine picks its own lineup and captain.
  const realized = plan => plan.rounds.reduce((sum,row) => sum + settled(row,byId,row.round),0);
  const base = realized(hold);
  const previousBase = oldEngine ? realized(oldEngine.evaluate([])) : base;
  const metrics = (plan,moves,reference=base) => {
    if (!moves.length) return {gain:0,cash:0,held:true};
    assert.equal(moves.length,count);
    assert(moves.reduce((n,[sell,buy]) => n + byId[buy].price - byId[sell].price,0) <= bank);
    assert(moves.every(([sell,buy]) => squad.ids[sell] && !squad.ids[buy]));
    const growth = id => plan.rounds.reduce((sum,row) => sum + actual[id][row.round].price_change,0);
    return {gain:realized(plan)-reference,cash:moves.reduce((n,[sell,buy]) => n + growth(buy)-growth(sell),0),
      missed:moves.filter(([,buy]) => !actual[buy][round].games).length, held:false};
  };
  return {round,base,previousBase,old:metrics(oldPlan,oldPlan.moves,previousBase),new:metrics(next,next.moves)};
}

function summary(rows) {
  const result = {n:rows.length,holdPoints:avg(rows.map(t => t.base)),previousHoldPoints:avg(rows.map(t => t.previousBase))};
  for (const key of ["old","new"]) {
    const results = rows.map(r => r[key]);
    const picks = results.filter(m => !m.held);
    result[key] = {
      teamPoints:avg(rows.map(t => (key==="old" ? t.previousBase : t.base)+t[key].gain)),
      medianTeamPoints:median(rows.map(t => (key==="old" ? t.previousBase : t.base)+t[key].gain)),
      medianTradePoints:median(results.map(m => m.gain)),
      tradePoints:avg(results.map(m => m.gain)),tradeCash:avg(results.map(m => m.cash)),
      beatHoldPct:pct(results.filter(m => m.gain>0).length,results.length),
      trades:picks.length*count,dnpPct:pct(picks.reduce((n,m)=>n+m.missed,0),picks.length*count)
    };
  }
  const improvement = rows.map(t => t.base+t.new.gain-(t.previousBase+t.old.gain));
  result.pointsDifference = avg(improvement);
  result.medianDifference = median(improvement);
  result.teamPointsLiftPct = pct(mean(improvement),mean(rows.map(t => t.previousBase+t.old.gain)));
  result.wins = improvement.filter(n => n>0).length;
  result.ties = improvement.filter(n => n===0).length;
  result.losses = improvement.filter(n => n<0).length;
  return result;
}

// BBL|14 R9 has duplicate match records in the archive.
const lastRound = year === 2024 ? 8 : 9;
const rounds = Array.from({length:8},(_,i) => i+2)
  .filter(r => r + horizon - 1 <= lastRound && (stage === "all" ||
    (stage === "development" ? r + horizon - 1 <= 5 : r >= 6)));
// Evaluate each player once per start round, independent of the sampled squads.
function accuracy(factory) {
  let opportunities = 0, squared = 0, observations = 0, absolute = 0;
  for (const round of rounds) {
    const players = pools[round];
    const engine = factory({data:{rounds:schedule},players,squad:{slots:{}},round,horizon:1,bank:0,now:0});
    for (const p of players) {
      const row = engine.player(p.id).rounds[0];
      if (!row.games) continue;
      const result = actual[p.id][round];
      const played = result.games || 0;
      opportunities += row.games;
      squared += played*(1-row.probability)**2 + (row.games-played)*row.probability**2;
      observations++;
      absolute += Math.abs((result.points || 0)-row.points);
    }
  }
  return {opportunities,selectionBrier:squared/opportunities,observations,pointsMAE:absolute/observations};
}

const rows = [];
for (const round of rounds) {
  for (let i=0; i<Number(samples); i++) rows.push(replay(round,i));
}
console.log(JSON.stringify({season:"BBL|"+(year-2010),matches,players,player_games,k,stage,horizon,count,samplesPerRound:+samples,
  nextRoundAccuracy:prior && {old:accuracy(prior.create),new:accuracy(create)},
  byRound:rounds.map(round => ({round,...summary(rows.filter(r => r.round===round))})),
  aggregate:summary(rows)},null,2));
