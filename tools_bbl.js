/* Round snapshots, head-to-head scoring and trade planning. Personal data stays on this device. */
(() => {
  "use strict";
  const app = () => window.SCLAB;
  const slots = window.SCLabSquad;
  const round = () => app().data.status.live_round ?? app().data.status.upcoming_round ?? 1;
  const key = name => `sclab_bbl_${app().data.season}_${name}`;
  const read = (name, fallback) => {
    try { return JSON.parse(localStorage.getItem(key(name))) ?? fallback; }
    catch { return fallback; }
  };
  function save(name, value) {
    try { localStorage.setItem(key(name), JSON.stringify(value)); }
    catch { app().showToast("Browser storage unavailable. Changes could not be saved."); return false; }
    return true;
  }
  const field = squad => slots.FIELD_SLOTS.map(s => squad.slots[s.key]).filter(Boolean);
  const byId = () => Object.fromEntries(app().getAllPlayers().map(p => [p.id, p]));
  const signed = n => (n > 0 ? "+" : "") + Math.round(n);
  const tone = n => n > 0 ? "up" : n < 0 ? "down" : "";
  const metric = (name, value, note, cls = "") => `<div><span class="k">${name}</span><span class="v ${cls}">${value}</span><span class="s">${note}</span></div>`;

  let frozenRound = null;
  const selected = () => frozenRound && read("snapshots", {})[frozenRound];
  function capture() {
    const { data, state, getSquadPlayers } = app();
    const players = getSquadPlayers();
    const r = round(), snapshots = read("snapshots", {});
    const start = data.rounds.find(x => x.round === r)?.start;
    const locked = data.status.live_round === r || data.status.is_lockout || Date.now() >= Date.parse(start);
    if (snapshots[r] && (locked || snapshots[r].imported)) return;
    if (!players.length) {
      if (snapshots[r]) { delete snapshots[r]; save("snapshots",snapshots); }
      return;
    }
    snapshots[r] = {
      season: data.season, round: r, squad: state.squad,
      source: locked ? "First saved during lockout" : "Last saved before lockout",
      players: players.map(({id, price, projRound, nextGames, beRound, projChange}) =>
        ({id, price, projRound, nextGames, beRound, projChange}))
    };
    save("snapshots", snapshots);
  }

  function restorePlayers(snapshot) {
    const map = byId();
    return snapshot.players.map(p => ({...map[p.id], ...p, avail: null}));
  }
  function importSnapshot(raw) {
    const {data} = app(), map = byId(), {players, squad, round: r} = raw;
    if (raw.season !== data.season || !data.rounds.some(x => x.round === r) ||
        !Array.isArray(players) || !players.length || players.length > 17) throw Error();
    const clean = players.map(({id, price, projRound, nextGames, beRound, projChange}) => {
      if (!Number.isInteger(id) || !map[id] || ![price, projRound, nextGames, projChange].every(Number.isFinite) ||
          !(beRound === null || Number.isFinite(beRound))) throw Error();
      return {id, price, projRound, nextGames, beRound, projChange};
    });
    const ids = Object.fromEntries(clean.map(p => [p.id, true]));
    const assigned = {}, seen = new Set();
    for (const slot of slots.ALL_SLOTS) {
      const id = squad.slots[slot.key];
      if (id == null) continue;
      if (!Number.isInteger(id) || !ids[id] || seen.has(id) || !slots.canFill(map[id], slot.need)) throw Error();
      assigned[slot.key] = id;
      seen.add(id);
    }
    const {captainId, vcId} = squad;
    if (seen.size !== clean.length || [captainId, vcId].some(id => id != null && !field(squad).includes(id))) throw Error();
    const emergencies = Object.fromEntries([...seen].filter(id => squad.emergencies?.[id]).map(id => [id, true]));
    const snapshots = read("snapshots", {});
    if (snapshots[r] && !confirm(`Replace the frozen Round ${r} copy? Your live squad stays unchanged.`)) return;
    snapshots[r] = {season:data.season, round:r, players:clean, imported:true, source:"Imported snapshot",
      squad:{ids, slots:assigned, captainId, vcId, emergencies}};
    if (save("snapshots", snapshots)) frozenRound = r;
  }
  function switcher(frozen) {
    const list = Object.keys(read("snapshots", {})).reverse();
    const live = app().data.status.live_round || app().data.status.is_lockout;
    return `<div class="tool-bar round-switch">
      <button class="btn sm ${!frozen ? "accent" : ""}" id="currentSquad">${live ? "Live" : "Projected"} · R${round()}</button>
      ${list.length ? `<button class="btn sm ${frozen ? "accent" : ""}" id="frozenSquad">Frozen · R${frozen?.round || list[0]}</button>` : ""}
      ${frozen && list.length > 1 ? `<select aria-label="Frozen round" id="snapshotRound">${list.map(r => `<option value="${r}" ${+r === frozen.round ? "selected" : ""}>Round ${r}</option>`).join("")}</select>` : ""}
      <span>${frozen ? app().esc(frozen.source) + " · Read only" : live ? "Points so far → projected finish · Best 11 count" : "Projections update until the first lockout"}</span>
      <label class="btn sm">Load frozen copy<input type="file" hidden accept=".json" id="snapshotFile"></label>
      </div>`;
  }
  function bindSwitcher(root, redraw) {
    root.querySelector("#currentSquad").onclick = () => { frozenRound = null; redraw(); };
    const button = root.querySelector("#frozenSquad"), select = root.querySelector("#snapshotRound");
    if (button) button.onclick = () => { frozenRound ||= +Object.keys(read("snapshots", {})).pop(); redraw(); };
    if (select) select.onchange = () => { frozenRound = +select.value; redraw(); };
    root.querySelector("#snapshotFile").onchange = async e => {
      try { importSnapshot(JSON.parse(await e.target.files[0].text())); redraw(); }
      catch { app().showToast("Choose a valid frozen squad from this BBL season."); }
    };
  }

  function score(squad, rows = SCLabLive.roundRows(app().data, app().getAllPlayers())) {
    const info = {...squad, field:field(squad)};
    return {rows, info, ...SCLabLive.totals(info, rows)};
  }
  const factor = (total, id) => total.doubler === id ? 2 : 1;
  function card(live, id) {
    const row = live.rows[id], x = factor(live.now,id);
    return `<div class="sq-proj">${row.pts*x}</div>
      <div class="forecast ${tone(row.heading-row.proj)}">→ ${row.heading*x}</div>
      ${x === 2 ? `<small>${row.pts} × 2</small>` : ""}`;
  }
  function progress(row) {
    const dots = row.bits.map(b => `<i class="${b.st}"></i>`).join("");
    const label = !dots ? "Bye" : row.outThisRound ? "Unavailable" : row.liveNow ? "Playing now" :
      row.bits.some(b => b.waiting) ? "Awaiting scores" : row.left ? row.left + " to play" : row.played ? "Finished" : "Did not play";
    return `<div class="game-progress">${dots}${label}</div>`;
  }
  function frozenTotal() {
    const snap = read("snapshots", {})[round()];
    return snap ? projected(snap.squad, restorePlayers(snap)) : null;
  }
  function strip(live, bank, players) {
    const {now,finish,info,rows} = live;
    const games = info.field.flatMap(id => rows[id].bits);
    const cash = players.reduce((sum,p) => sum + (rows[p.id].dPrice ?? 0), 0);
    const baseline = frozenTotal() ?? live.before.total;
    const diff = finish.total - baseline;
    return `<div class="score-strip">
      ${metric("Round " + round() + " so far", now.total, games.filter(b => b.st === "post").length + " of " + games.length + " field games complete")}
      ${metric("Projected finish", finish.total, signed(diff) + " vs " + baseline + " frozen", tone(diff))}
      ${metric("Projected cash",app().fmtCash(cash),"Across the whole squad",tone(cash))}
      ${metric("Cap left",app().fmtPrice(bank),players.length + " of 17 picked",bank < 0 ? "down" : "")}
    </div>`;
  }
  function projected(squad, players) {
    const map = Object.fromEntries(players.map(p => [p.id,p.projRound]));
    const ids = field(squad).sort((a,b) => (b === squad.captainId) - (a === squad.captainId) || map[b]-map[a]);
    return Math.round(ids.slice(0,11).reduce((sum,id) => sum + map[id]*(id === squad.captainId ? 2 : 1),0));
  }

  let rivalIndex = 0, differences = false;
  const root = () => document.getElementById("toolsRoot");
  const options = (items, value) => items.map(([id,name]) => `<option value="${id}" ${id === value ? "selected" : ""}>${app().esc(name)}</option>`).join("");
  const panel = (title, body) => `<section class="tool-panel"><h2>${title}</h2>${body}</section>`;
  // Draw each shared player once per trial, then recompute both best elevens.
  let model;
  function estimate(mine, other, host) {
    if ([mine,other].some(t => t.info.field.length !== 12 || !t.info.captainId)) {
      host.textContent = "Set both fields and captains to estimate win chances.";
      return;
    }
    model ||= fetch("model/bbl_params.json?v=1").then(r => r.json()).then(m => m.role_ratio_quantiles);
    model.then(ratios => {
      if (!host.isConnected) return;
      let seed = 16, wins = 0, ties = 0;
      const random = () => (seed = (Math.imul(seed,1664525) + 1013904223) >>> 0) / 4294967296;
      const ids = [...new Set([...mine.info.field,...other.info.field])].sort((a,b) => a-b);
      const outcomes = {};
      const samples = ids.map(id => {
        const row = mine.rows[id];
        const q = (ratios[row.p.proj?.role] || ratios.bat).q;
        const mean = q.reduce((a,b) => a+b,0)/q.length;
        const matches = Math.max(1,row.left + Number(row.liveNow));
        const rest = Math.max(0,row.heading-row.pts)/matches;
        outcomes[id] = {played:row.played,done:row.done};
        return () => {
          let points = row.pts;
          for (let i=0; i<matches; i++) points += rest*q[Math.floor(random()*q.length)]/mean;
          outcomes[id].pts = Math.round(points);
        };
      });
      const total = ({info}) => SCLabLive.squadTotal(info.field,outcomes,info.captainId,info.vcId,11).total;
      const trials = 2000;
      for (let i=0; i<trials; i++) {
        for (const draw of samples) draw();
        const margin = total(mine)-total(other);
        if (margin > 0) wins++;
        if (!margin) ties++;
      }
      host.textContent = "Estimated win " + Math.round(100*wins/trials) + "%  /  Draw " +
        Math.round(100*ties/trials) + "%  /  Loss " + Math.round(100*(trials-wins-ties)/trials) +
        "%  -  2,000 simulations using historical scores by role. Assumes selected players play.";
    }).catch(() => { model = null; host.textContent = "Win estimate unavailable offline."; });
  }

  function season(rival) {
    const snapshots = read("snapshots", {}), map = byId();
    const rounds = Object.keys(snapshots).map(Number).filter(r => r < round());
    if (!rounds.length) return "";
    function final(squad,r) {
      if (!squad) return "No lineup";
      const scores = {};
      for (const id of field(squad)) {
        const record = map[id]?.rounds.find(h => h.round === r && h.final);
        if (!record && app().data.rounds.find(x => x.round === r)?.team_games[map[id]?.team]) return "Incomplete";
        scores[id] = {pts:record?.points || 0,played:!!record?.games,done:true};
      }
      return SCLabLive.squadTotal(field(squad),scores,squad.captainId,squad.vcId,11).total + " pts";
    }
    return panel("Season", rounds.map(r => {
      const snapshot = snapshots[r], opponent = rival?.round === r ? rival.squad : rival?.history?.[r];
      const spent = snapshot.players.reduce((sum,p) => sum+p.price,0);
      return `<div class="tool-row"><span>Round ${r} <small>Frozen squad · ${app().fmtPrice(spent)}</small></span>
        <span>${final(snapshot.squad,r)}${rival ? " vs " + final(opponent,r) : ""}</span></div>`;
    }).join(""));
  }

  function versus() {
    const {esc,state,data,getAllPlayers} = app();
    const rivals = read("rivals", []);
    if (!rivals[rivalIndex]) rivalIndex = 0;
    const rival = rivals[rivalIndex];
    const rows = SCLabLive.roundRows(data, getAllPlayers());
    const mine = score(state.squad, rows);
    const other = rival && score(rival.squad, rows);
    function team(title, team, against) {
      const {info,now,finish} = team;
      const ids = info.field.filter(id => !differences || !against.info.field.includes(id) || factor(now,id) !== factor(against.now,id));
      const list = ids.map(id => {
        const row = rows[id], x = factor(now,id);
        return `<button data-inspect="${id}" class="tool-row">
          <span>${esc(row.p.name)}${info.captainId === id ? " · C" : info.vcId === id ? " · VC" : ""}
          <small>${esc(row.p.team)} · ${row.left} to play${!now.counted.has(id) ? " · outside best 11" : ""}</small></span>
          <span>${row.pts*x}${x === 2 ? " (×2)" : ""} <b class="forecast">→ ${row.heading*x}</b></span></button>`;
      }).join("");
      return panel(`${title} <span>${now.total} → ${finish.total}</span>`,
        `<p>${info.field.length}/12 on field · ${Object.keys(info.ids).length}/17 selected</p>` +
        (list || (info.field.length ? "No differences on field" : "No players on field")));
    }
    const diff = other && mine.finish.total - other.finish.total;
    root().innerHTML = `<div class="bbl-page"><div class="hero-bar">
      <div><h1 class="h1">Versus</h1><p class="page-sub">Round ${round()} · Compare points so far and projected finishes.</p></div>
      <div class="tool-bar"><input id="rivalName" maxlength="40" aria-label="Opponent name" placeholder="Opponent name">
      <button class="btn accent" id="addRival">Import opponent</button></div></div>
      ${rival ? `<div class="tool-bar">
        <select aria-label="Tracked opponents" id="rivals">${options(rivals.map((r,i) => [i,r.name]),rivalIndex)}</select>
        <button class="btn sm" id="replaceRival">Re-import</button><button class="btn sm danger" id="removeRival">Remove</button>
        <label><input id="different" type="checkbox" ${differences ? "checked" : ""}> Differences only</label>
        ${rival.round !== round() ? "Using Round " + rival.round + " lineup" : ""}</div>
        <div class="score-strip">
        ${metric("My score",mine.now.total,"Projected " + mine.finish.total)}
        ${metric("Opponent",other.now.total,"Projected " + other.finish.total)}
        ${metric("Live margin",signed(mine.now.total-other.now.total),"Best 11 with captain",tone(mine.now.total-other.now.total))}
        ${metric("Projected margin",signed(diff),"From your perspective",tone(diff))}</div>
        <p class="page-sub" id="winEstimate"></p>
        <div class="tool-grid">${team("My squad",mine,other)}${team(esc(rival.name),other,mine)}</div>` :
        panel("Track an opponent", "<p>Enter a team name, then import a screenshot or paste a player list. Check the bench and captains before saving. Opponents stay in this browser.</p>")}
      ${season(rival)}</div>`;
    const el = id => document.getElementById(id);
    function load(replace) {
      const name = replace ? rival.name : el("rivalName").value.trim() || "Opponent " + (rivals.length+1);
      SCLabImporter.open(squad => {
        rivalIndex = replace ? rivalIndex : rivals.length;
        const history = replace ? {...rival.history, [rival.round]:rival.squad} : {};
        rivals[rivalIndex] = {name, squad, round:round(), history};
        if (save("rivals",rivals)) render();
      });
    }
    el("addRival").onclick = () => load(false);
    if (!rival) return;
    estimate(mine,other,el("winEstimate"));
    el("replaceRival").onclick = () => load(true);
    el("rivals").onchange = e => { rivalIndex = +e.target.value; render(); };
    el("different").onchange = e => { differences = e.target.checked; render(); };
    el("removeRival").onclick = () => {
      if (confirm("Remove " + rival.name + " from tracked opponents?")) {
        rivals.splice(rivalIndex,1);
        save("rivals",rivals);
        render();
      }
    };
    root().querySelectorAll("[data-inspect]").forEach(b => b.onclick = () => app().openInspector(+b.dataset.inspect));
  }

  let planIndex = 0, target = null, goal = "balanced", outgoing = 0, search = "";
  const locked = p => !!p.locked || Date.parse(p.nextLock) <= Date.now();
  function trades() {
    const {data,state,esc,fmtPrice,fmtCash,getSquadPlayers,getAllPlayers} = app();
    const players = getSquadPlayers(), map = byId();
    const rounds = data.rounds.filter(r => r.round >= round());
    const r = rounds.find(x => x.round === target) || rounds[+!!data.status.live_round] || rounds[0];
    target = r.round;
    const future = target > round();
    const cap = data.rules.salary_cap - players.reduce((sum,p) => sum+p.price,0);
    const storage = "plans_" + round() + "_" + target;
    const setup = read(storage,{bank:null,plans:[[],[],[]]});
    const bank = setup.bank ?? cap;
    const plan = setup.plans[planIndex];
    const applied = setup.applied || 0;
    const limit = Math.max(0,(data.rules.trades_per_round || 3) - applied);
    const games = p => r.team_games[p.team] || 0;
    const out = p => p.avail?.out_rounds?.includes(target);
    const points = p => out(p) ? 0 : Math.round(future ? games(p)*p.projPpg : p.projRound);
    const value = p => {
      if (!games(p) || out(p)) return 0;
      const formHistory = p.rounds.filter(h => h.final && h.round < target).map(h => [h.round,h.points,h.games,h.price]);
      return SCLAB_PRICING.projectPrice({price:p.price, points:points(p), games:games(p), formHistory, K:data.pricing.K}) - p.price;
    };
    const calc = (a,b) => ({a,b,delta:points(b)-points(a),cash:value(b)-value(a),cost:b.price-a.price});
    function valid(a,b) {
      return a && b && state.squad.ids[a.id] && !state.squad.ids[b.id] && !out(b) && games(b) &&
        (future || (!locked(a) && !locked(b))) &&
        slots.ALL_SLOTS.some(s => state.squad.slots[s.key] === a.id && slots.canFill(b,s.need));
    }
    const moves = plan.map(([a,b]) => [map[a],map[b]]);
    const stale = moves.length > limit || moves.some(([a,b]) => !valid(a,b));
    const active = moves.filter(([a,b]) => a && b).map(([a,b]) => calc(a,b));
    const sum = key => active.reduce((n,m) => n+m[key],0);
    const left = bank - sum("cost");
    const eligible = players.filter(a => (future || !locked(a)) && !plan.some(([id]) => id === a.id));
    if (!eligible.some(p => p.id === outgoing)) outgoing = 0;
    const candidates = [];
    for (const a of eligible) {
      if (outgoing && outgoing !== a.id) continue;
      for (const b of getAllPlayers()) {
        if (b.price-a.price > left || !valid(a,b) || plan.some(([,id]) => id === b.id)) continue;
        const m = calc(a,b);
        m.rank = goal === "cash" ? m.cash : goal === "points" ? m.delta : m.delta + m.cash/1000;
        candidates.push(m);
      }
    }
    candidates.sort((a,b) => b.rank-a.rank || b.delta-a.delta || a.cost-b.cost);
    const row = (m,idx,remove) => `<div class="tool-row">
      <span>${esc(m.a.name)} → <strong>${esc(m.b.name)}</strong>
      <small>${esc(m.b.team)} · ${games(m.b)} game${games(m.b) === 1 ? "" : "s"} · ${points(m.a)} → ${points(m.b)} pts · ${fmtCash(-m.cost)} bank</small></span>
      <span class="trade-delta ${tone(m.delta)}">${signed(m.delta)} pts<small>${fmtCash(m.cash)} growth</small></span>
      <button class="btn sm" data-${remove ? "remove" : "add"}="${idx}">${remove ? "Undo" : "Add"}</button></div>`;
    root().innerHTML = `<div class="bbl-page"><div class="hero-bar">
      <div><h1 class="h1">Trade advisor</h1><p class="page-sub">Compare same-slot swaps at current prices. Gains are per player, before best 11 and captain bonuses.</p></div>
      <div class="tool-bar"><select id="tradeRound" aria-label="Trade round">${options(rounds.map(x => [x.round,"Round " + x.round]),target)}</select>
      <label>Your bank $ <input id="bank" type="number" step="100" value="${bank}"></label></div></div>
      <div class="tool-grid">
        ${panel("Suggested trades",`<div class="tool-bar">
          <select id="goal" aria-label="Rank trades">${options([["balanced","Balanced"],["points","Most points"],["cash","Most cash growth"]],goal)}</select>
          <select id="out" aria-label="Trade out">${options([[0,"All eligible players"],...eligible.map(p => [p.id,p.name])],outgoing)}</select>
          <input id="incoming" placeholder="Find a replacement" aria-label="Find a replacement" value="${esc(search)}"></div>
          <p>${future ? "Planning only. Estimates use current prices, per-game projections and the selected fixture." : "Locked players are excluded."} Balanced gives one point per $1,000 of extra growth.</p>
          <div id="suggestions"></div>`)}
        ${panel("Your plan",`<div class="tool-bar">${setup.plans.map((p,i) => `<button class="btn sm ${i===planIndex?"accent":""}" data-plan="${i}">Plan ${"ABC"[i]} · ${p.length}/${limit}</button>`).join("")}</div>
          <div class="score-strip">${metric("Points",signed(sum("delta")),"Player gain")}${metric("Growth",fmtCash(sum("cash")),"Extra cash")}${metric("Bank",fmtPrice(left),"After trades")}</div>
          ${active.map((m,i) => row(m,i,true)).join("") || "<p>Add a suggestion or choose an outgoing player and search for a replacement.</p>"}
          ${stale ? "<p>Lineup or locks changed. Clear and rebuild this plan.</p>" : ""}
          <div class="tool-bar"><button class="btn sm" id="resetPlan">Clear plan</button>
          ${!future && plan.length && !stale && left >= 0 ? '<button class="btn accent" id="applyPlan">Apply to my squad</button>' : ""}</div>`)}
      </div></div>`;
    const el = id => document.getElementById(id);
    function update() { save(storage,setup); render(); }
    function suggestions() {
      const results = candidates.map((m,i) => [m,i]).filter(([m]) => m.b.name.toLowerCase().includes(search.trim().toLowerCase()));
      el("suggestions").innerHTML = !players.length ? "Build your squad first." : plan.length >= limit ? "Plan full." :
        stale ? "Rebuild your plan to see suggestions." : results.slice(0,20).map(([m,i]) => row(m,i,false)).join("") || "No eligible swaps within budget. Try another round or player.";
      root().querySelectorAll("[data-add]").forEach(btn => btn.onclick = () => {
        const m = candidates[+btn.dataset.add];
        plan.push([m.a.id,m.b.id]); search = ""; update();
      });
    }
    suggestions();
    el("incoming").oninput = e => { search = e.target.value; suggestions(); };
    el("bank").onchange = e => { setup.bank = e.target.value === "" ? null : Math.round(+e.target.value); update(); };
    el("tradeRound").onchange = e => { target = +e.target.value; render(); };
    el("goal").onchange = e => { goal = e.target.value; render(); };
    el("out").onchange = e => { outgoing = +e.target.value; render(); };
    root().querySelectorAll("[data-plan]").forEach(btn => btn.onclick = () => { planIndex = +btn.dataset.plan; render(); });
    root().querySelectorAll("[data-remove]").forEach(btn => btn.onclick = () => { plan.splice(+btn.dataset.remove,1); update(); });
    el("resetPlan").onclick = () => { plan.length = 0; update(); };
    if (el("applyPlan")) el("applyPlan").onclick = () => {
      if (!confirm("Update your local SC Lab squad? This does not submit trades to SuperCoach.")) return;
      if (moves.some(([a,b]) => !valid(a,b))) return render();
      const squad = structuredClone(state.squad);
      for (const [a,b] of moves) {
        const slot = Object.keys(squad.slots).find(k => squad.slots[k] === a.id);
        squad.slots[slot] = b.id;
        delete squad.ids[a.id]; squad.ids[b.id] = true;
        for (const role of ["captainId","vcId"]) if (squad[role] === a.id) squad[role] = b.id;
        if (squad.emergencies[a.id]) { delete squad.emergencies[a.id]; squad.emergencies[b.id] = true; }
      }
      state.squad = squad;
      setup.bank = left; setup.applied = applied + moves.length; setup.plans = [[],[],[]]; save(storage,setup);
      app().saveState(); frozenRound = null; app().setNav("squad");
    };
  }
  function render() {
    if (!app().data) return;
    if (app().state.nav === "versus") versus();
    if (app().state.nav === "trades") trades();
  }
  function refresh() {
    if (document.querySelector("#sqPickerBack, #sclabImporterHost .im-drop") || document.activeElement?.matches("input,select")) return;
    const name = document.getElementById("rivalName")?.value;
    if (app().state.nav === "squad" && !selected()) slots.render();
    if (app().state.nav === "versus") {
      render();
      if (name) document.getElementById("rivalName").value = name;
    }
  }
  window.SCLabTools = {capture, frozenTotal, selected, restorePlayers, switcher, bindSwitcher, score, strip, card, progress, render, refresh};
})();
