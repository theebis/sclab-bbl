/* Team-level BBL trade models. No DOM dependencies so replays use the same search. */
(function (root) {
  "use strict";
  const pricing = typeof module !== "undefined" ? require("./pricing_bbl.js") : root.SCLAB_PRICING;
  const SLOTS = "WKP1 BAT1 BAT2 BAT3 BAT4 BAT5 BWL1 BWL2 BWL3 BWL4 BWL5 FLX1 B_WKP1 B_BAT1 B_BAT2 B_BWL1 B_BWL2".split(" ");
  const TYPES = SLOTS.map(s => s.replace(/^B_/, "").slice(0,3));
  const CASH_UNIT = 1000;
  const sum = (list, field) => list.reduce((s,x) => s + x[field], 0);

  // Conditional per-game projections need a selection adjustment. Recent misses count
  // only if the club played. A scheduled bye is never evidence a player was dropped.
  function selection(p, schedule, round, settled, playerView) {
    const latest = (p.rounds || []).filter(h => h.round < round &&
      (h.final || h.games > 0 || settled[h.round] > 0) && schedule[h.round]?.team_games[p.team] > 0 &&
      !p.avail?.out_rounds?.includes(h.round))
      .sort((a,b) => b.round-a.round).slice(0,3);
    if (!latest.length) return 1;
    // Rounded historical participation rates. Split established regulars from
    // less frequent players, and distinguish a split double from a full round.
    const regular = (p.lastGames ?? p.last_season?.games ?? 0) >= 8;
    const last = latest[0];
    if (last.games) {
      const completed = last.final ? schedule[last.round].team_games[p.team] : settled[last.round];
      if (last.games < completed) return regular ? 0.75 : 0.55;
      if (!playerView) return 1;
      // A full appearance is evidence of a place, not confirmation of the next XI.
      const prior = p.price < 50000 ? 0.60 : p.price < 100000 ? 0.75 : 0.85;
      return prior + (regular ? 0.03 : 0);
    }
    if (playerView) {
      if (latest[1]?.games) return regular ? 0.55 : p.price >= 100000 ? 0.4 : 0.25;
      if (latest[2]?.games) return regular ? 0.22 : 0.13;
      return regular ? 0.25 : p.price < 50000 ? 0.11 : p.price >= 150000 ? 0.26 : 0.16;
    }
    if (latest.slice(1).some(h => h.games)) return regular ? 0.5 : 0.25;
    return regular ? 0.25 : 0.15;
  }

  function forecast(p, data, schedule, rounds, now, playerView = false) {
    const first = rounds[0], current = data.status?.live_round ?? data.status?.upcoming_round ?? first.round;
    const lock = first.team_lock?.[p.team] || (first.round === current && (p.nextLock || p.next_lock));
    const locked = (first.round === current && !!p.locked) || (!!lock && Date.parse(lock) <= now);
    // The official feed already includes settled matches in a live double round.
    // Include those observations when planning the following round.
    const settled = {};
    for (const f of data.fixtures || []) if (f.status === "post" && (f.home === p.team || f.away === p.team)) {
      settled[f.round] = (settled[f.round] || 0) + 1;
    }
    const history = (p.rounds || []).filter(h => h.round < first.round && (h.final || h.games));
    let base = +(p.proj?.ppg ?? p.projPpg ?? 0);
    // Separate player prediction from the objective used to rank whole squads.
    const roleMean = {wk:36, ar:50, bat:34, bowl:44}[p.proj?.role];
    if (playerView && roleMean && base > 0) {
      const previous = p.lastGames ?? p.last_season?.games ?? 0;
      base = (0.85*base + 0.15*roleMean) * (1 - 0.05*Math.max(0,1-previous/8));
    }
    // Give current form extra weight without letting one big match dominate.
    const form = history.filter(h => h.games > 0 && Number.isFinite(h.points));
    const gamesPlayed = sum(form, "games");
    const ppg = rounds.length === 3 && gamesPlayed ? (base * 12 + sum(form,"points")) / (12 + gamesPlayed) : base;
    const prob = selection(p, schedule, first.round, settled, playerView);
    let price = p.price;
    const rows = rounds.map(({round,team_games}) => {
      const out = p.active === false || !!p.avail?.out_rounds?.includes(round) ||
        (round === 1 && !!p.avail?.unavailable_r1) || (round === current && p.injury === "NotPlayingNextRound");
      const scheduled = out ? 0 : team_games[p.team] || 0;
      const actual = round === current && locked ? p.rounds?.find(h => h.round === round && h.games) : null;
      const scored = actual?.points || 0;
      const played = actual?.games || 0;
      const pending = Math.max(0,scheduled-Math.max(played,settled[round] || 0));
      const games = played + pending;
      const probability = actual || (round === current && p.injury === "PlayingNextRound") ? 1 : prob;
      const points = Math.round(scored + pending * ppg * probability);
      const projected = pricing.projectPrice({price,points:scored + pending*ppg,games,formHistory:history,K:data.pricing?.K});
      const growth = Math.round((projected-price)*probability/100)*100;
      price += growth;
      history.push({round,points:scored + pending*ppg,games});
      return {round,points,growth,games,out,price,probability,pending,scored};
    });
    return {ppg,points:sum(rows,"points"),growth:sum(rows,"growth"),games:sum(rows,"games"),
      out:rows[0].out,locked,rounds:rows};
  }

  // Rectangular minimum-cost assignment (Hungarian algorithm). A player is a row,
  // every field or bench position is a column. Fix locked players in their slots.
  // Reuse the work arrays across all candidates in a search.
  function matcher() {
    const u = new Float64Array(18), v = new Float64Array(18), row = new Int32Array(18);
    const via = new Int32Array(18), dist = new Float64Array(18), used = new Uint8Array(18);
    return function match(ids, costs) {
      u.fill(0); v.fill(0); row.fill(0);
      for (let r=1; r<=ids.length; r++) {
        row[0] = r;
        dist.fill(Infinity); used.fill(0);
        let col = 0;
        do {
          used[col] = 1;
          const i = row[col], cost = costs[ids[i-1]];
          let step = Infinity, next = 0;
          for (let j=1; j<=17; j++) if (!used[j]) {
            const distance = cost[j] - u[i] - v[j];
            if (distance < dist[j]) { dist[j] = distance; via[j] = col; }
            if (dist[j] < step) { step = dist[j]; next = j; }
          }
          if (step === Infinity) return null;
          for (let j=0; j<=17; j++) {
            if (used[j]) { u[row[j]] += step; v[j] -= step; }
            else dist[j] -= step;
          }
          col = next;
        } while (row[col]);
        while (col) { row[col] = row[via[col]]; col = via[col]; }
      }
      const slots = {};
      for (let j=1; j<=17; j++) if (row[j]) slots[SLOTS[j-1]] = ids[row[j]-1];
      return slots;
    };
  }

  function create({data, players = data.players, squad, round, horizon = 1, goal = "balanced", weekly = true, bank = 0, now = Date.now()}) {
    round ??= data.status?.live_round ?? data.status?.upcoming_round ?? data.rounds[0].round;
    const rounds = data.rounds.filter(r => r.round >= round).slice(0,horizon);
    const schedule = Object.fromEntries(data.rounds.map(r => [r.round,r]));
    const map = Object.fromEntries(players.map(p => [p.id,p]));
    const team = Object.values(squad.slots).filter(id => map[id]);
    const owned = new Set(team);
    const model = Object.fromEntries(players.map(p => [p.id,forecast(p,data,schedule,rounds,now)]));
    const match = matcher();
    const costs = rounds.map((_,k) => {
      const result = {};
      for (const p of players) {
        const score = model[p.id].rounds[k].points;
        const fixed = !k && model[p.id].locked;
        const cost = new Float64Array(18);
        for (let j=0; j<17; j++) {
          const same = squad.slots[SLOTS[j]] === p.id;
          const eligible = j === 11 || p.positions.includes(TYPES[j]);
          cost[j+1] = !eligible || (fixed && !same) ? Infinity :
            (j < 12 ? -100*(score+1) : 0) - Number(same);
        }
        result[p.id] = cost;
      }
      return result;
    });
    const objective = (points,cash) => goal === "cash" ? cash/CASH_UNIT : goal === "points" ? points : points + cash/CASH_UNIT;
    let baseline;
    function lineup(ids,k) {
      const slots = match(ids,costs[k]);
      if (!slots) return null;
      const field = [];
      let growth = 0;
      for (const id of ids) growth += model[id].rounds[k].growth;
      for (let j=0; j<12; j++) if (slots[SLOTS[j]]) field.push(slots[SLOTS[j]]);
      const pts = id => model[id].rounds[k].points;
      field.sort((a,b) => pts(b)-pts(a) || a-b);
      const free = field.filter(id => k || !model[id].locked);
      const role = (id,other) => !k && model[id]?.locked && field.includes(id) ? id : free.find(x => x!==other) ?? null;
      const captainId = role(squad.captainId, null);
      const vcId = role(squad.vcId === captainId ? null : squad.vcId,captainId);
      let points = 0;
      for (const id of field.slice(0,11)) points += pts(id)*(id === captainId ? 2 : 1);
      return {round:rounds[k].round,field,slots,points,growth,captainId,vcId,
        delta:points-(baseline?.rounds[k].points ?? points),cash:growth-(baseline?.rounds[k].growth ?? growth)};
    }
    function evaluate(moves, {allowOverspend=false}={}) {
      if (moves.length > 4) return null;
      const ids = team.slice();
      let cost = 0;
      for (const [a,b] of moves) {
        const idx = ids.indexOf(a);
        if (idx < 0 || !owned.has(a) || !map[b] || owned.has(b) || ids.includes(b) ||
          model[a].locked || model[b].locked || model[b].out) return null;
        cost += map[b].price-map[a].price;
        ids[idx] = b;
      }
      if (!allowOverspend && cost > bank && moves.length) return null;
      const results = [];
      for (let k=0; k<rounds.length; k++) {
        const row = lineup(ids,k);
        if (!row) return null;
        results.push(row);
      }
      const {slots,captainId,vcId} = results[0];
      const delta = sum(results,"delta"), cash = sum(results,"cash");
      let chance;
      return {moves,slots,captainId,vcId,cost,delta,cash,rounds:results,
        points:sum(results,"points"),growth:sum(results,"growth"),rank:objective(delta,cash),
        get chance() { return chance ??= simulate(results,moves); }};
    }
    baseline = evaluate([]);


    const buyers = players.filter(p => !owned.has(p.id) && !model[p.id].locked &&
      !model[p.id].out && model[p.id].games > 0 && model[p.id].points > 0);
    // In deeper searches, retain the strongest options per eligibility and
    // price band plus the cheapest player in that band to fund other upgrades.
    function shortlist() {
      const bands = new Map();
      for (const p of buyers) {
        const key = p.positions.slice().sort().join("/") + Math.floor(p.price/40000);
        if (!bands.has(key)) bands.set(key,[]);
        bands.get(key).push(p);
      }
      const value = p => objective(model[p.id].points,model[p.id].growth);
      const list = new Set();
      for (const group of bands.values()) {
        group.sort((a,b) => value(b)-value(a));
        for (const p of group.slice(0,3)) list.add(p);
        list.add(group.reduce((a,b) => a.price < b.price ? a : b));
      }
      return [...list];
    }
    const compare = (a,b) => b.rank-a.rank || b.delta-a.delta || b.cash-a.cash || a.cost-b.cost;
    // Every affordable eligible single swap is evaluated. Longer plans explore a beam of high-value
    // partial plans, including cash releases that can fund an otherwise unaffordable buy.
    function suggest(count=1, {moves=[],out=0,in:incoming=0,limit=6}={}) {
      if (!baseline || count > 4 || count < 1 || count <= moves.length) return [];
      const multiple = count === 2 || count === 3;
      const balancedWindow = multiple && goal === "balanced" && rounds.length === 3;
      const risk = balancedWindow && weekly;
      // Compare the same finalists even when only the best plan is requested.
      // Frequent trading makes the first round especially important.
      function finish(list) {
        if (risk) {
          // Retain cash for the next trade window. This affects ranking only.
          const weight = 0.5;
          const top = list.slice(0,16);
          top.sort((a,b) => b.rank-a.rank + 5*(b.chance-a.chance)
            + weight*(b.rounds[0].delta-a.rounds[0].delta)
            + (a.cost-b.cost)/4000 || compare(a,b));
          list.splice(0,top.length,...top);
        }
        return list.slice(0,limit);
      }
      if (risk && limit > 0 && team.length === 17 && !team.some(id => model[id].locked)) {
        return finish(multi(count,moves,out,incoming,Math.max(16,limit)));
      }
      const pool = count-moves.length > 1 && !incoming ? shortlist() : buyers;
      let beam = [evaluate(moves,{allowOverspend:true})].filter(Boolean);
      for (let depth=moves.length; depth<count && beam.length; depth++) {
        const next = [], seen = new Set(), last = depth === count-1;
        for (const partial of beam) {
          const used = new Set(partial.moves.flat());
          for (const a of team) {
            if (used.has(a) || model[a].locked || (depth === moves.length && out && a !== out)) continue;
            for (const b of pool) {
              if (used.has(b.id) || (depth === moves.length && incoming && b.id !== incoming)) continue;
              const cost = partial.cost+b.price-map[a].price;
              if (cost > bank && last) continue;
              const proposed = [...partial.moves,[a,b.id]];
              if (depth) {
                const key = proposed.map(pair=>pair[0]).sort().join(",") + "/" + proposed.map(pair=>pair[1]).sort().join(",");
                if (seen.has(key)) continue;
                seen.add(key);
              }
              const plan = evaluate(proposed,{allowOverspend:!last});
              if (plan) next.push(plan);
            }
          }
        }
        next.sort(compare);
        if (last) {
          if (count === 1 && goal === "balanced" && rounds.length === 3) {
            const shortlist = next.slice(0,8);
            shortlist.sort((a,b) => b.rank-a.rank+5*(b.chance-a.chance) || compare(a,b));
            next.splice(0,shortlist.length,...shortlist);
          }
          return finish(next);
        }
        const affordable = next.filter(p => p.cost<=bank);
        beam = [...new Set([...affordable.slice(0,4),...next.slice(0,2),
          ...affordable.sort((a,b) => b.rank-a.rank+(a.cost-b.cost)/1500).slice(0,2)])];
      }
      return [];
    }

    // Every buyer is considered. Bound the best possible score before solving
    // a lineup by allowing every player to occupy every field position.
    function multi(count, moves, out, incoming, limit) {
      let beam = [evaluate(moves,{allowOverspend:true})].filter(Boolean);
      const masks = {};
      for (const p of players) masks[p.id] = (p.positions.includes("WKP") ? 1 : 0)
        | (p.positions.includes("BAT") ? 2 : 0) | (p.positions.includes("BWL") ? 4 : 0);
      for (let depth=moves.length; depth<count && beam.length; depth++) {
        const last = depth === count-1, seen = new Set(), candidates = [];
        for (const partial of beam) {
          const used = new Set(partial.moves.flat());
          const ids = Object.values(partial.slots);
          for (const a of team) {
            if (used.has(a) || (depth===moves.length && out && a!==out)) continue;
            const remaining = ids.filter(id=>id!==a);
            // Each subset of the three roles must cover its assigned slots.
            // The 17th slot is unrestricted flex.
            let required=0, feasible=true;
            for (let mask=1;mask<7;mask++) {
              let need=(mask&1?2:0)+(mask&2?7:0)+(mask&4?7:0);
              for (const id of remaining) if (masks[id]&mask) need--;
              if (need>1) {feasible=false;break;}
              if (need===1) required|=1<<mask;
            }
            if (!feasible) continue;
            const bounds = rounds.map((_,k)=>{
              const scores=remaining.map(id=>model[id].rounds[k].points).sort((x,y)=>y-x);
              let base=0;
              for(let j=0;j<10;j++)base+=scores[j];
              return {base,cap:scores[0],cut:scores[10]};
            });
            const cash=partial.cash-model[a].growth;
            const cost0=partial.cost-map[a].price;
            for (const b of buyers) {
              if (used.has(b.id) || (depth===moves.length && incoming && b.id!==incoming)) continue;
              const cost=cost0+b.price;
              if (last && cost>bank) continue;
              if (required) {
                let missing=false;
                for (let m=1;m<7;m++) if ((required&(1<<m)) && !(masks[b.id]&m)) {missing=true;break;}
                if (missing) continue;
              }
              const buyer=model[b.id];
              let score=-baseline.points;
              for(let k=0;k<bounds.length;k++) {
                const x=buyer.rounds[k].points, row=bounds[k];
                score+=row.base+Math.max(x,row.cut)+Math.max(x,row.cap);
              }
              candidates.push({partial,a,b:b.id,cost,upper:objective(score,cash+buyer.growth)});
            }
          }
        }
        candidates.sort((a,b)=>b.upper-a.upper);
        const keep=last?[{size:limit,all:false,weight:0,list:[]}]:[
          {size:4,all:false,weight:0,list:[]},{size:2,all:true,weight:0,list:[]},
          {size:2,all:false,weight:1/1500,list:[]},{size:1,all:false,weight:1/700,list:[]},
          {size:1,all:false,weight:1/3000,list:[]}];
        for (const c of candidates) {
          if (!keep.some(g=>(g.all||c.cost<=bank) && (g.list.length<g.size || c.upper-g.weight*c.cost>=g.list.at(-1).rank-g.weight*g.list.at(-1).cost))) continue;
          const proposed=[...c.partial.moves,[c.a,c.b]];
          const key=proposed.map(x=>x[0]).sort().join(',')+'/'+proposed.map(x=>x[1]).sort().join(',');
          if(seen.has(key))continue;
          seen.add(key);
          const p=evaluate(proposed,{allowOverspend:!last});
          if(!p)continue;
          for(const g of keep) {
            if(!g.all && p.cost>bank)continue;
            g.list.push(p);
            g.list.sort((a,b)=>g.weight ? b.rank-a.rank+g.weight*(a.cost-b.cost)||compare(a,b) : compare(a,b));
            if(g.list.length>g.size)g.list.pop();
          }
        }
        beam=[...new Set(keep.flatMap(g=>g.list))];
      }
      return beam;
    }

    // Draw correlated score and price outcomes for both squads. Identical players
    // get the same game draws on both sides. Reprice just the changed players.
    const draws = new Map(), trials = 384;
    function playerDraws(id) {
      if (draws.has(id)) return draws.get(id);
      const p = map[id];
      let seed = (id * 2654435761 + round*31) >>> 0;
      const random = () => (seed = (Math.imul(1664525,seed) + 1013904223) >>> 0) / 4294967296;
      const mean = model[id].ppg;
      const spread = p.proj?.ppg_hi - p.proj?.ppg_lo;
      const sd = spread > 0 ? spread/2.56 : mean*0.85;
      const sigma = Math.sqrt(Math.log1p((sd/Math.max(1,mean))**2));
      const scores = rounds.map(() => new Float64Array(trials)), changes = new Float64Array(trials);
      const played = rounds.map(() => new Uint8Array(trials));
      const past = (p.rounds || []).filter(h => (h.final || h.games) && h.round<round);
      for (let t=0; t<trials; t++) {
        let price = p.price;
        const formHistory = past.slice();
        for (let k=0; k<rounds.length; k++) {
          const row = model[id].rounds[k];
          let points = row.scored, games = row.games-row.pending;
          for (let g=0;g<row.pending;g++) if (random() < row.probability) {
            const z = Math.sqrt(-2*Math.log(1-random()))*Math.cos(2*Math.PI*random());
            points += Math.round(mean*Math.exp(z*sigma-0.5*sigma*sigma));
            games++;
          }
          scores[k][t] = points;
          played[k][t] = games;
          if (goal !== "points") {
            price = pricing.projectPrice({price,points,games,formHistory,K:data.pricing?.K});
            formHistory.push({round:row.round,points,games});
          }
        }
        changes[t] = price-p.price;
      }
      const result = {scores,changes,played};
      draws.set(id,result);
      return result;
    }
    function simulate(results,moves) {
      if (!moves.length) return 0;
      const margins = new Float64Array(trials);
      for (const [a,b] of moves) {
        const sell = playerDraws(a), buy = playerDraws(b);
        for (let t=0;t<trials;t++) margins[t] += objective(0,buy.changes[t]-sell.changes[t]);
      }
      if (goal !== "cash") {
        for (let k=0;k<rounds.length;k++) for (const side of [1,-1]) {
          const row = (side === 1 ? results : baseline.rounds)[k];
          const scores = row.field.map(id => playerDraws(id).scores[k]);
          const cap = row.field.indexOf(row.captainId), vice = row.field.indexOf(row.vcId);
          const played = cap >= 0 ? playerDraws(row.captainId).played[k] : null;
          for (let t=0;t<trials;t++) {
            const captain = played && !played[t] ? vice : cap;
            let total = 0, low = -1;
            for (let i=0;i<scores.length;i++) {
              if (low < 0 || scores[i][t] < scores[low][t]) low = i;
              total += scores[i][t];
            }
            if (scores.length > 11) total -= scores[low][t];
            if (captain >= 0 && (scores.length <= 11 || captain !== low)) total += scores[captain][t];
            margins[t] += side*total;
          }
        }
      }
      return Math.round(100*margins.filter(m => m>0).length/trials);
    }
    return {evaluate,suggest,player:id=>model[id]};
  }
  function playerForecast(data,p,round,horizon=1,now=Date.now()) {
    const schedule = Object.fromEntries(data.rounds.map(r => [r.round,r]));
    const rounds = data.rounds.filter(r => r.round >= round).slice(0,horizon);
    return rounds.length ? forecast(p,data,schedule,rounds,now,true) : null;
  }
  const api = {create,playerForecast};
  if (typeof module !== "undefined") module.exports = api;
  else root.BBLTradeEngine = api;
})(typeof window === "undefined" ? globalThis : window);
