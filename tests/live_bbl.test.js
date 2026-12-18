// node --test tests/  — Live Match Centre core (live_bbl.js) on a real BBL|15 match.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const L = require(path.join(root, "live_bbl.js"));
const fx = JSON.parse(fs.readFileSync(path.join(root, "tests/fixtures/espn_bbl15_1493267.json"), "utf8"));
const data = JSON.parse(fs.readFileSync(path.join(root, "bbl_data.json"), "utf8"));

const parsed = L.parseSummary(fx.summary, fx.pbp);
const byName = (n) => Object.values(parsed.players).find((p) => p.name === n);

test("parses the match: teams, innings, result", () => {
  assert.equal(parsed.id, "1493267");
  assert.equal(parsed.state, "post");
  assert.match(parsed.result, /Stars won by 8 wkts/);
  assert.equal(parsed.teams.length, 2);
  const mr = parsed.teams.find((t) => t.abbrev === "MR");
  assert.equal(mr.score, "166/7");
  assert.equal(parsed.innings.length, 2);
  assert.equal(parsed.innings[0].batTeam, mr.espnId);
  assert.equal(parsed.innings[0].batting[0].id, byName("Josh Brown").id); // opener first
  assert.equal(Object.keys(parsed.players).length, 22);
  assert.ok(parsed.dotsExact);
});

test("every player's score equals SuperCoach's official match score (22/22)", () => {
  const exp = fx.expected_sc;
  const matched = [];
  for (const [name, pts] of Object.entries(exp)) {
    const k = L.normName(name);
    const last = L.normName(name.split(" ").slice(-1)[0]);
    let p = Object.values(parsed.players).find((x) => L.normName(x.name) === k);
    if (!p) p = Object.values(parsed.players).filter((x) => L.normName(x.lastName) === last)[0];
    assert.ok(p, `no ESPN player for ${name}`);
    assert.equal(L.scorePlayer(p).total, pts, `${name}: ${JSON.stringify(L.scorePlayer(p).parts)}`);
    matched.push(name);
  }
  assert.equal(matched.length, 22);
});

test("byes / leg-byes are not dots (ball-by-ball correction)", () => {
  const raw = L.parseSummary(fx.summary, null);
  const corr = L.dotCorrections(fx.pbp);
  const someone = Object.keys(corr)[0];
  assert.ok(someone, "this match had leg-byes");
  assert.equal(raw.players[someone].line.dots - corr[someone], parsed.players[someone].line.dots);
  assert.equal(L.dotCorrections(null), null);
  assert.equal(L.dotCorrections({ code: 2503 }), null); // ESPN error body: fall back to summary dots
});

test("run-out goes to ONE fielder: not the bowler (named in the ball text)", () => {
  // "run out (Fraser-McGurk/Stow)", ball "Stow to Harper": Stow bowled it, so Fraser-McGurk gets the 20
  assert.equal(byName("Jake Fraser-McGurk").line.runouts, 1);
  assert.equal(byName("Callum Stow").line.runouts, 0);
});

test("matches ESPN athletes to SuperCoach players (nicknames, two Tom Rogers, club changes)", () => {
  const map = L.matchPlayers(parsed, data.players, data.teams);
  const sc = (espnName) => {
    const id = map[byName(espnName).id];
    return id && data.players.find((p) => p.id === id);
  };
  assert.equal(sc("Thomas Rogers").id, 140); // Stars' Tom Rogers, not the Renegades bowler
  assert.equal(sc("Thomas Rogers").team, "MLS");
  assert.equal(sc("Mitchell Swepson").name, "Mitch Swepson");
  assert.equal(sc("Josh Brown").team, "MLR");
  assert.equal(sc("Tom Curran").team, "BNE"); // changed club: matched league-wide (unique name)
  assert.equal(sc("Mohammad Rizwan"), undefined); // not in BBL|16: no match, no guess
  const ids = Object.values(map);
  assert.equal(new Set(ids).size, ids.length, "one ESPN athlete per SuperCoach player");
});

test("squad total: best 11 of 12, captain x2, VC x2 only if the captain didn't play", () => {
  const field = Array.from({ length: 12 }, (_, i) => i + 1);
  const scores = {};
  field.forEach((id) => (scores[id] = { pts: id * 10, played: true, done: true }));
  // lowest (id 1, 10 pts) drops; captain 12 (120) doubled
  let r = L.squadTotal(field, scores, 12, 11, 11);
  assert.equal(r.dropped, 1);
  assert.equal(r.total, (780 - 10) + 120);
  // captain played no match and his matches are done -> VC doubled instead
  scores[12] = { pts: 0, played: false, done: true };
  r = L.squadTotal(field, scores, 12, 11, 11);
  assert.equal(r.doubler, 11);
  assert.equal(r.total, (660 - 10 - 0) + 10 + 110); // 12 dropped (0), 1 now counts, 11 doubled
  // captain still to play -> no switch yet
  scores[12] = { pts: 0, played: false, done: false };
  assert.equal(L.squadTotal(field, scores, 12, 11, 11).doubler, 12);
});

test("clock state: pre before the start, in for 3.5 h, then post", () => {
  const f = { start: "2026-12-12T20:10:00+11:00" };
  const t = new Date(f.start).getTime();
  assert.equal(L.clockState(f, t - 1), "pre");
  assert.equal(L.clockState(f, t + 60e3), "in");
  assert.equal(L.clockState(f, t + 3.6 * 3600e3), "post");
});

test("every fixture has an ESPN event id to poll", () => {
  assert.equal(data.fixtures.filter((f) => !f.espn_event_id).length, 0);
});

test("cricket figures distinguish not out, runs conceded and partial overs", () => {
  const pl = { batted:true, bowled:true, bat:{notOut:true}, bowl:{overs:"4"},
    line:{runs:5, balls:3, wickets:1, conceded:48, catches:2} };
  assert.equal(L.statLine({pl}), "5* (3) · 1/48 (4) · 2 ct");
  pl.bowl.overs = "3.1";
  assert.match(L.statLine({pl}), /3\.1/);
});

test("live and forecast share the captain multiplier, VC takes over only after a confirmed absence", () => {
  const info = {field:[1,2,3],captainId:1,vcId:2};
  const rows = {
    1:{pts:145,heading:202,proj:113,played:true,done:false},
    2:{pts:59,heading:107,proj:95,played:true,done:false},
    3:{pts:62,heading:109,proj:94,played:true,done:false},
  };
  const totals = L.totals(info,rows,2);
  assert.equal(totals.now.total,352);
  assert.equal(totals.finish.total,513);
  assert.equal(totals.before.total,321);
  rows[1] = {pts:0,heading:0,proj:113,played:false,done:false};
  assert.equal(L.totals(info,rows,2).now.total,121);
  rows[1].done = true;
  assert.equal(L.totals(info,rows,2).now.total,180);
  assert.equal(L.totals(info,rows,2).finish.total,323);
});

test("new live match resets double-round figures even with a pending XI", () => {
  const first = {st:"post",pl:{batted:true,line:{runs:25,balls:14}}};
  const row = {bits:[first],left:1};
  assert.equal(L.summaryLine(row,false),"25 (14) · 1 to play");
  row.left = 0;
  row.bits.push({st:"in",waiting:true});
  assert.equal(L.summaryLine(row,false),"Pending");
  row.bits[1] = {st:"in",pl:{line:{}}};
  assert.equal(L.summaryLine(row,false),"XI");
  row.bits[1].pl = {batted:true,line:{runs:2,balls:3}};
  assert.equal(L.summaryLine(row,true),"Not counted · 2 (3)");
  assert.equal(L.summaryLine({bits:[]},false),"Bye");
});

test("a blank dismissal card cannot override a wicket, even with stale active flags", () => {
  const batter = (id,outs,active) => ({
    athlete:{id},active,linescores:[{period:1,
      statistics:{categories:[{stats:Object.entries({runs:25,ballsFaced:27,outs,notouts:0,dismissalCard:""})
        .map(([name,value])=>({name,value}))}]},
      linescores:[{statistics:{batting:{active,outDetails:outs?{shortText:" b C Overton"}:{}}}}]}]
  });
  const bowl = (id,balls) => ({athlete:{id},active:true,linescores:[{period:1,
    statistics:{categories:[{stats:[{name:"balls",value:balls}]}]}}]});
  const m=L.parseSummary({header:{competitions:[{status:{type:{state:"in"},period:1,battingTeamId:1}}]},
    rosters:[{team:{id:1},roster:[batter(1,1,true),batter(2,0,true),{athlete:{id:3}}]},
      {team:{id:2},roster:[bowl(4,15),bowl(5,24)]}]});
  const p=m.players;
  assert.equal(p[1].bat.dismissal,"b C Overton");
  assert.equal(p[1].bat.active,false);
  assert.equal(L.statLine({pl:p[1]}),"25 (27)");
  assert.equal(L.statLine({pl:p[2]}),"25* (27)");
  assert.deepEqual([1,2,3,4,5].map(i=>p[i].status),["Out","Batting","Yet to bat","Bowling","Fielding"]);
});

test("innings completion overrides live flags and carries unused batters into the chase", () => {
  const status={period:1,battingTeamId:1,type:{state:"in"}};
  const line={period:1,isBatting:true,isCurrent:1,overs:19.5,runs:155,wickets:5};
  const feed={header:{competitions:[{status,competitors:[{id:1,linescores:[line]}]}]},
    rosters:[{team:{id:1},roster:[{athlete:{id:1}},{athlete:{id:2},active:true,
      linescores:[{period:1,statistics:{categories:[{stats:[{name:"batted",value:1}]}]}}]}]},
      {team:{id:2},roster:[{athlete:{id:3}}]}]};
  const read=()=>L.parseSummary(feed);
  assert.equal(read().players[1].status,"Yet to bat");
  line.overs=20;
  const end=read();
  assert.equal(end.players[1].status,"Didn't bat");
  assert.equal(end.players[2].status,"Not out");
  assert.equal(end.players[2].bat.active,false);
  assert.equal(end.teams[0].innings[0].isCurrent,false);
  assert.equal(end.players[3].status,"");
  line.overs=16;
  line.score="155/5 (16/16 ov)";
  assert.equal(read().players[1].status,"Didn't bat");
  line.score="";
  line.wickets=10;
  assert.equal(read().players[1].status,"Didn't bat");
  status.period=2;
  status.battingTeamId=2;
  assert.equal(read().players[1].status,"Fielding");
  assert.equal(read().players[3].status,"Yet to bat");
  const player=feed.rosters[0].roster[1];
  player.linescores[0].statistics.categories[0].stats.push({name:"outs",value:1});
  assert.equal(read().players[2].status,"Fielding");
  player.linescores.push({period:2,statistics:{categories:[{stats:[{name:"balls",value:2}]}]}});
  const bowler=read().players[2];
  assert.equal(bowler.status,"Bowling");
  assert.equal(bowler.bat.dismissed,true);
});

test("feed counts a caught and bowled once and deduplicates replayed balls", () => {
  const bowler = {athlete:{id:"2"}, balls:1, wickets:1, conceded:0};
  const delivery = {id:10, period:1, over:{overs:0.1}, scoreValue:0,
    batsman:{athlete:{id:"1"}, totalRuns:0, faced:1}, bowler,
    dismissal:{dismissal:true, type:"caught", fielder:bowler}};
  const rows = L.buildFeed([delivery, delivery]);
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0].changes[0].parts, {wickets:20, dots:1, catches:10});
  assert.equal(rows[0].changes[0].total, 31);
});

test("feed shows lost strike rate points and milestone gains in newest-first order", () => {
  const ball = (runs, faced, scoreValue) => ({period:1, over:{overs:faced}, scoreValue,
    batsman:{athlete:{id:"1"}, totalRuns:runs, faced},
    bowler:{athlete:{id:"2"}, balls:1, conceded:1}});
  const rows = L.buildFeed([ball(49,30,1), ball(49,31,0), ball(50,32,1)]);
  assert.deepEqual(rows[0].changes[0].parts, {runs:1, runs_bonus:10});
  assert.equal(rows[0].changes[0].total, 80);
  assert.equal(rows[1].changes[0].parts.sr_bonus, -5);
  assert.equal(rows[1].changes[0].delta, -5);
});

test("weekly leaders rank ten played players by raw points, ignoring captain and forecast", () => {
  const rows = Array.from({length:12}, (_,i) => ({p:{name:String(i)}, played:true, pts:i}));
  rows.push({p:{name:"Rauf"}, played:true, pts:213},
    {p:{name:"Short"}, played:true, pts:195, captain:true, heading:400},
    {p:{name:"Waiting"}, played:false, pts:999});
  assert.deepEqual(L.topScorers(rows).map(r => r.pts), [213,195,11,10,9,8,7,6,5,4]);
});
