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

  function avatar(p) {
    const {esc, teamLogo} = app();
    const id = window.SCLabLive.athleteId(p.id);
    const logo = teamLogo(p.team);
    const initials = p.name.split(" ").map(word => word[0]).slice(0,2).join("");
    const photo = id ? "https://a.espncdn.com/i/headshots/cricket/players/full/" + id + ".png" : "";
    const img = (url,cls) => url ? `<img class="${cls}" alt="" src="${esc(url)}" loading="lazy" onload="this.classList.add('loaded')" onerror="this.remove()">` : "";
    return `<span class="bbl-avatar" data-face="${p.id}-${id || 0}" aria-hidden="true">${esc(initials)}${img(logo,"club")}${img(photo,"player")}</span>`;
  }

  let frozenRound = null;
  function showCurrent() { frozenRound = null; }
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
  // Keep editable history separate from the immutable projection for each round.
  let previous;
  function remember() {
    const next = JSON.stringify(app().state.squad);
    if (previous && previous !== next) {
      const history = read("undo_" + round(),[]);
      history.unshift({at:Date.now(), squad:JSON.parse(previous)});
      save("undo_" + round(),history.slice(0,15));
    }
    previous = next;
  }
  function switcher(frozen) {
    const {data} = app();
    const active = !!(data.status.live_round || data.status.is_lockout);
    const hasCopy = !!read("snapshots",{})[round()];
    return `<div class="mode-pick" role="group" aria-label="Squad scores">
      <button id="frozenSquad" aria-pressed="${!!frozen || !active}" ${!hasCopy && active ? "disabled" : ""}>Projected</button>
      <button id="currentSquad" aria-pressed="${!frozen && active}" ${!active && !frozen ? "disabled" : ""}><i></i>${!active && frozen ? "Current" : "Live"}</button>
    </div>`;
  }

  function historyPanel(frozen) {
    const history = read("undo_" + round(),[]);
    const {esc} = app();
    const snapshots = read("snapshots",{});
    return `<dialog class="sq-dialog" id="squadHistory"><form method="dialog"><button class="btn sm">Close</button></form>
      <h2>Squad history</h2><p>Projections are read only. Loading a saved projection leaves the current team unchanged.</p>
      ${Object.values(snapshots).reverse().map(s => `<button class="tool-row" data-snapshot="${s.round}"><span>Round ${s.round}<small>${esc(s.source)}</small></span><span>${projected(s.squad, restorePlayers(s))} pts</span></button>`).join("")}
      <label class="btn sm">Load frozen copy<input type="file" hidden accept=".json" id="snapshotFile"></label>
      ${history.length && !frozen ? `<h3>Recent edits</h3>${history.map((h,i) => `<button class="tool-row" data-restore="${i}"><span>${Object.keys(h.squad.ids).length} players · ${new Date(h.at).toLocaleString("en-AU")}</span>Restore</button>`).join("")}` : ""}
      ${!frozen ? '<button class="btn danger sm" id="sqClearBtn">Clear squad</button>' : ""}
      </dialog>`;
  }

  function bindSwitcher(root, redraw) {
    const find = id => root.querySelector("#" + id);
    find("currentSquad").onclick = () => { showCurrent(); redraw(); };
    find("frozenSquad").onclick = () => {
      frozenRound = app().data.status.live_round || app().data.status.is_lockout ? round() : null;
      redraw();
    };
    find("sqHistory").onclick = () => find("squadHistory").showModal();
    find("sqHow").onclick = () => find("sqGuide").showModal();
    root.querySelectorAll("[data-snapshot]").forEach(b => b.onclick = () => { frozenRound = +b.dataset.snapshot; redraw(); });
    const undo = i => {
      const name = "undo_" + round(), history = read(name,[]);
      if (!history[i]) return;
      app().state.squad = history[i].squad;
      window.BBLAdvisor.restore(history.slice(0,i+1));
      previous = null;
      save(name,history.slice(i+1));
      app().saveState();
      app().renderAll();
    };
    if (find("sqUndo")) find("sqUndo").onclick = () => undo(0);
    root.querySelectorAll("[data-restore]").forEach(b => b.onclick = () => undo(+b.dataset.restore));
    find("snapshotFile").onchange = async e => {
      try { importSnapshot(JSON.parse(await e.target.files[0].text())); redraw(); }
      catch { app().showToast("Choose a valid frozen squad from this BBL season."); }
    };
  }
  function score(squad, rows = SCLabLive.roundRows(app().data, app().getAllPlayers())) {
    const info = {...squad, field:field(squad)};
    return {rows, info, ...SCLabLive.totals(info, rows)};
  }
  const factor = (total, id) => total.doubler === id ? 2 : 1;
  function game(row,x) {
    const current = row.bits.find(b => b.st === "in" && b.sc);
    return `<span class="game-cell">${current ? `<b>${current.sc.total*x}</b>` : ""}</span>`;
  }
  function points(row,x) {
    return `<span class="round-cell">${row.played || row.done ? row.pts*x : "–"}
      <small class="${tone(row.heading-row.proj)}">→ ${Math.round(row.heading*x)}</small></span>`;
  }
  function card(live, id) {
    const row = live.rows[id], x = factor(live.now,id);
    return `<div class="sq-proj" title="${x === 2 ? row.pts + ' × 2' : 'Points so far'}">${row.pts*x}</div>
      <div class="forecast ${tone(row.heading-row.proj)}">→ ${row.heading*x}</div>
      `;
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
  function strip({live, frozen, players, squad, bank, projTotal, projCash, droppedId, optimal}) {
    const {fmtCash,fmtPrice,esc,ic} = app();
    const ids = field(squad), snap = read("snapshots",{})[round()];
    const value = players.reduce((n,p) => n+p.price,0);
    const cash = live ? players.reduce((n,p) => n + (live.rows[p.id].dPrice ?? 0),0) : projCash;
    const preCash = snap ? snap.players.reduce((n,p) => n+p.projChange,0) : projCash;
    const baseline = frozenTotal() ?? Math.round(projTotal);
    const diff = live ? live.finish.total - baseline : 0;
    const games = live ? ids.flatMap(id => live.rows[id].bits) : [];
    const done = games.filter(b => b.st === "post" && !b.waiting).length;
    const playing = live ? ids.filter(id => live.rows[id].liveNow).length : 0;
    const captain = players.find(p => p.id === squad.captainId);
    const drop = players.find(p => p.id === droppedId);
    const slot = (name,v,note) => `<div class="sq-stat"><span>${name}</span><strong>${v}</strong><span>${note}</span></div>`;
    const change = (d,v,format) => `<b class="${tone(d)}">${format(d)}</b> vs ${v} proj`;
    return `<section class="sq-hero">
      <div class="sq-score">${switcher(frozen)}
        <span title="${frozen ? esc(frozen.source) : ""}">Round ${frozen?.round ?? round()} ${live ? "so far" : "projected"} ${frozen ? ic("lock") : ""}</span>
        <strong>${live ? live.now.total : Math.round(projTotal)}<small>pts</small></strong>
      </div>
      <div class="sq-stats">
      ${slot(live ? "Cash gen, heading for" : "Projected cash gen",fmtCash(cash),live ? change(cash-preCash,fmtCash(preCash),fmtCash) : "Value after " + fmtPrice(value+cash))}
      ${live ? slot("Heading for",live.finish.total,change(diff,baseline,signed)) :
        slot("Captain",captain ? esc(captain.last_name) : "–",captain ? Math.round(captain.projRound) + " × 2 = " + Math.round(captain.projRound*2) : "Pick a captain")}
      ${live ? slot("Starter games",done + "<small>/" + games.length + "</small>",`<span class="sq-meter"><i style="width:${100*done/(games.length||1)}%"></i></span>`) :
        slot("Starter games",players.filter(p => ids.includes(p.id)).reduce((n,p)=>n+p.nextGames,0),"across your field")}
      ${live ? slot("Playing now",playing,playing ? "of your starters" : "none right now") :
        slot("Not counted",drop ? esc(drop.last_name) : "–",drop ? "lowest starter · " + Math.round(drop.projRound) : "best 11 count")}
      ${slot("Team Value",fmtPrice(value),players.length + "/17 · " + fmtPrice(bank) + " left")}
      </div>
      <div class="sq-hero-actions">
      <button class="btn sm ${optimal ? "optimal" : "accent"}" id="sqOptimiseBtn" ${frozen || optimal || !players.length ? "disabled" : ""}>${optimal ? "✓ Lineup is optimal" : "Optimise field"}</button>
        <button class="btn sm" id="sqUndo" ${!frozen && read("undo_" + round(),[]).length ? "" : "disabled"}>↶ Undo</button>
      <button class="btn sm" id="sqHistory">History</button></div>
    </section>`;
  }

  function briefing(players, live, r) {
    const {esc,fmtCash,fmtPrice} = app();
    const alerts = players.map(p => {
      const row = live?.rows[p.id], cash = row ? row.dPrice ?? 0 : p.projChange;
      const pts = row ? row.heading : Math.round(p.projRound);
      const unavailable = p.avail?.out_rounds?.includes(r);
      const note = unavailable ? p.avail.note : !p.nextGames ? "Bye this round" :
        cash ? `Projected to ${cash > 0 ? "rise" : "drop"}. Needs ${p.beRound ?? "–"} pts to hold price, ${live ? "heading for" : "projected"} ${pts}.` :
        row?.done ? "Round complete. Price holding." : `Price holding at ${pts} projected points.`;
      return {p,cash,note,priority:unavailable || !p.nextGames ? Infinity : Math.abs(cash)};
    }).sort((a,b) => b.priority-a.priority);
    return `<section class="sq-panel sq-briefing"><h2>Round ${r} briefing</h2>
      <p>What matters for your team. Click a player for details.</p>
      <div>${alerts.map(({p,cash,note}) => `<button data-sq-inspect="${p.id}">${avatar(p)}
        <span><b>${esc(p.name)}</b><span>${esc(note)}</span><small>${esc(p.team)} ${fmtPrice(p.price)} BE ${p.beRound ?? "–"}</small></span>
        <span class="${tone(cash)}">${fmtCash(cash)}</span></button>`).join("")}</div>
      </section>`;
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
      const pct = Math.round(100*wins/trials);
      host.innerHTML = `<strong>${pct}%</strong> win chance <progress max="${trials}" value="${wins}" aria-label="Win chance"></progress>
        ${Math.round(100*ties/trials)}% draw · ${Math.round(100*(trials-wins-ties)/trials)}% loss`;
      host.title = "2,000 simulations using historical scores by role. Assumes selected players play.";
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
    function groups(t,against) {
      const out = [[],[],[]];
      for (const id of Object.keys(t.info.ids).map(Number)) {
        if (!rows[id]) continue;
        const counts = t.now.counted.has(id);
        const shared = counts === against.now.counted.has(id) &&
          t.info.field.includes(id) === against.info.field.includes(id) &&
          against.info.ids[id] && factor(t.now,id) === factor(against.now,id);
        if (shared && differences) continue;
        out[!counts ? 2 : shared ? 1 : 0].push(id);
      }
      return out.map(ids => ids.sort((a,b)=>Number(rows[b].liveNow)-Number(rows[a].liveNow)||rows[b].pts-rows[a].pts||a-b));
    }
    function side(t,id,right) {
      if (!id) return "<span></span><span class='game-cell'></span><span></span>";
      const r = rows[id], x = factor(t.now,id);
      const label = t.info.captainId === id ? " C" : t.info.vcId === id ? " VC" : "";
      const name = `<button class="duel-name" data-inspect="${id}">${avatar(r.p)}<span>${esc(r.p.name)}${label}${x===2?" ×2":""}
        <small>${esc(r.p.team)} · ${!t.info.field.includes(id)?"Bench":!t.now.counted.has(id)?"Lowest":r.liveNow?"Live":r.bits.some(b=>b.waiting)?"Pending":r.outThisRound?"Out":!r.bits.length?"Bye":r.left?r.left+" to play":"Finished"}</small></span></button>`;
      const cells = [name,game(r,x),points(r,x)];
      return (right ? cells.reverse() : cells).join("");
    }
    function matchup() {
      const a = groups(mine,other), b = groups(other,mine);
      return ["Starters","Shared","Not counting"].map((title,i)=>{
        const n = Math.max(a[i].length,b[i].length);
        if (!n) return "";
        return `<div class="duel band"><span>${title}</span><span class="game-cell">This game</span><span>Total</span><i></i><span>Total</span><span class="game-cell">This game</span><span></span></div>` +
          Array.from({length:n},(_,j)=>`<div class="duel">${side(mine,a[i][j],false)}<i></i>${side(other,b[i][j],true)}</div>`).join("");
      }).join("") || "<p>No differences</p>";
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
        <section class="duel-panel"><div class="duel-head">
          <div>My squad<strong>${mine.now.total.toLocaleString()}</strong>Projected ${mine.finish.total.toLocaleString()}</div>
          <div><div id="winEstimate"></div>Live ${signed(mine.now.total-other.now.total)} · Projected ${signed(diff)}</div>
          <div>${esc(rival.name)}<strong>${other.now.total.toLocaleString()}</strong>Projected ${other.finish.total.toLocaleString()}</div>
        </div>${matchup()}</section>` :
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

  function render() {
    if (!app().data) return;
    if (app().state.nav === "versus") versus();
    if (app().state.nav === "trades") window.BBLAdvisor.render();
  }
  function refresh() {
    if (document.querySelector("#sqPickerBack, #sclabImporterHost .im-drop, .sq-dialog[open]") || document.activeElement?.matches("input,select")) return;
    const name = document.getElementById("rivalName")?.value;
    if (app().state.nav === "squad" && !selected()) slots.render();
    if (app().state.nav === "versus") {
      render();
      if (name) document.getElementById("rivalName").value = name;
    }
  }
  window.SCLabTools = {avatar, game, points, remember, briefing, historyPanel, showCurrent, capture, frozenTotal, selected, restorePlayers, switcher, bindSwitcher, score, strip, card, progress, render, refresh};
})();
