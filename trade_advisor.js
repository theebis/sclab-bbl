/* BBL Advisor uses the same workspace as SC Lab NBA, with BBL-specific fixtures and pricing. */
(() => {
  "use strict";
  const ui = { round:null, plan:0, goal:"balanced", count:3, boost:null, horizon:3, focus:null, open:true, schedule:false };
  const label = i => "ABC"[i];
  const sign = n => (n > 0 ? "+" : "") + Math.round(n);
  const tone = n => n > 0 ? "up" : n < 0 ? "down" : "";
  const games = n => n + (n === 1 ? " match" : " matches");
  const full = moves => moves.filter(([a,b]) => a && b);
  const read = (key, fallback) => {
    try { return JSON.parse(localStorage.getItem(key)) ?? fallback; }
    catch { return fallback; }
  };
  function save(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); return true; }
    catch { SCLAB.showToast("Your browser could not save this plan."); return false; }
  }
  const group = (kind, title, choices, selected) => `<div class="seg ta-${kind}" role="group" aria-label="${title}">
    ${kind === "count" ? "<span>Trades</span>" : ""}
    ${choices.map(([key,name,disabled]) => `<button class="seg-btn ${selected === key ? "active" : ""}" data-${kind}="${key}" aria-pressed="${selected === key}" ${disabled ? "disabled" : ""}>${name}</button>`).join("")}
  </div>`;

  function render() {
    const {data,state,esc,fmtPrice,fmtCash,getAllPlayers,getSquadPlayers,teamBadgeHtml} = SCLAB;
    const root = document.getElementById("toolsRoot");
    const current = data.status.live_round ?? data.status.upcoming_round ?? data.rounds.at(-1).round;
    const rounds = data.rounds.filter(r => r.round >= current);
    const target = rounds.find(r => r.round === ui.round) || (data.status.live_round && rounds[1]) || rounds[0];
    ui.round = target.round;
    const future = ui.round > current;
    const available = rounds.at(-1).round - ui.round + 1;
    const horizon = Math.min(ui.horizon, available);
    const scope = horizon > 1 ? `Rounds ${ui.round}–${ui.round+horizon-1}` : `Round ${ui.round}`;
    const players = getAllPlayers(), owned = getSquadPlayers();
    const map = Object.fromEntries(players.map(p => [p.id,p]));
    const prefix = `sclab_bbl_${data.season}_`;
    const key = prefix + `plans_${current}_${ui.round}`;
    // Preserve saved plans from the previous layout and carry previews into their target round.
    const setup = read(key, read(prefix + `preview_${ui.round}`, {bank:null, plans:[[]]}));
    setup.plans = setup.plans.slice(0,3);
    if (setup.size == null) {
      while (setup.plans.length > 1 && !setup.plans.at(-1).length) setup.plans.pop();
    }
    if (!setup.plans[ui.plan]) ui.plan = 0;
    const plan = setup.plans[ui.plan];
    const moves = full(plan);
    const spent = owned.reduce((sum,p) => sum + p.price,0);
    // Player price movements affect squad value, not bank. Never reuse a
    // balance belonging to a different roster, even across saved previews.
    const bankKey = prefix + "advisor_bank";
    const roster = Object.keys(state.squad.ids).sort().join(",");
    const savedBank = read(bankKey,null);
    const carried = savedBank?.roster === roster && Number.isFinite(savedBank.amount) ? savedBank : null;
    const preview = future && setup.bankRoster === roster && setup.bankRound === current &&
      Number.isFinite(setup.bank) ? setup.bank : null;
    const opening = current > 1 && !carried ? read(prefix+"snapshots",{})[1]?.players : null;
    const unchanged = Array.isArray(opening) && opening.map(p => p.id).sort().join(",") === roster &&
      opening.every(p => Number.isFinite(p.price));
    const originalSpend = unchanged ? opening.reduce((sum,p) => sum+p.price,0) : spent;
    const bank = preview ?? carried?.amount ?? Math.max(0, data.rules.salary_cap - originalSpend);
    const estimated = !carried || carried.estimated;
    const bankNote = preview != null ? "Preview bank only. Confirm your balance when the round opens."
      : estimated ? "Estimated bank. Check against your SuperCoach balance before trading."
      : "Saved local bank. Check it against SuperCoach after any outside trades.";
    const budgetKey = prefix + "trade_budget";
    const budget = read(budgetKey, {trades:data.rules.trades_total,boosts:data.rules.boosts});
    const regular = data.rules.trades_per_round || 3;
    const applied = setup.applied || 0;
    const max = Math.max(0, Math.min(budget.trades,regular + Number(budget.boosts > 0) - applied));
    const remaining = Math.max(0,max-moves.length);
    const regularLeft = Math.max(0,Math.min(remaining,regular-applied-moves.length));
    const boostKey = [key,ui.plan,applied,moves.length,roster].join(":");
    const count = ui.boost === boostKey && remaining > regularLeft
      ? remaining : Math.min(regularLeft,ui.count);
    const weeklyKey = prefix + "weekly_trades";
    const weekly = read(weeklyKey,true);
    const multiPlan = horizon === 3 && ui.goal === "balanced" && [2,3].includes(moves.length+count);
    const create = () => BBLTradeEngine.create({data,players,squad:state.squad,round:ui.round,
      horizon,goal:ui.goal,bank,weekly,now:Date.now()});
    const engine = create();
    const base = engine.evaluate([]), assessment = engine.evaluate(moves,{allowOverspend:true});
    const cost = moves.reduce((sum,[a,b]) => sum + (map[b]?.price || 0) - (map[a]?.price || 0),0);
    const left = bank-cost;
    const invalid = moves.length > max ? "This plan exceeds your remaining trades or boosts."
      : left < 0 ? `Find another ${fmtPrice(-left)} to afford this plan.`
      : !assessment ? "Check positions, player availability and locks before applying this plan."
      : "";
    const empty = Math.max(0,17-owned.length);
    const info = p => engine.player(p.id);
    const avatar = p => SCLabTools.avatar(p);
    const playerName = p => `<button class="ta-name" data-inspect="${p.id}">${esc(p.name)}</button>`;
    const selected = new Set(moves.flat());
    const eligible = p => !selected.has(p.id) && !info(p).locked;
    const sellPool = owned.filter(eligible);
    const buyPool = players.filter(p => !state.squad.ids[p.id] && eligible(p) && !info(p).out && info(p).games);
    const advice = !ui.schedule && owned.length && assessment && count
      ? engine.suggest(moves.length+count,{moves,out:ui.focus?.out || 0,in:ui.focus?.in || 0,limit:8}) : [];
    const extra = a => a.moves.filter(([id]) => !selected.has(id));
    function priorityList() {
      const sells = sellPool.slice().sort((a,b) => Number(info(b).out)-Number(info(a).out) ||
        info(a).games-info(b).games || info(a).growth-info(b).growth || info(a).points-info(b).points).slice(0,4);
      const buys = buyPool.slice().sort((a,b) => info(b).growth-info(a).growth || info(b).points-info(a).points).slice(0,5);
      const entry = (p,side) => {
        const v = info(p), selling = side === "out";
        const tag = v.out ? "Unavailable" : !v.games ? "Bye" : v.growth < 0 ? "Price falling" :
          v.growth > 0 ? "Price rising" : games(v.games);
        const reason = v.out ? esc(p.avail?.note || "Projected to miss this round") :
          `${fmtCash(v.growth)} projected · ${Math.round(v.points)} pts across ${games(v.games)}`;
        return `<button class="ta-pri-row ${ui.focus?.[side] === p.id ? "active" : ""}" data-focus="${side}" data-id="${p.id}">
          ${avatar(p)}<span><strong>${esc(p.name)}</strong> <b class="${tone(v.out ? -1 : v.growth)}">${tag}</b>
          <small>${reason}</small></span><span>${selling ? "Find replacements" : "Find who to sell"}</span></button>`;
      };
      return `<details id="taPriority" ${ui.open ? "open" : ""}>
        <summary>Sell first <b>${sells.length}</b> Hot buys <b>${buys.length}</b></summary>
        <div class="ta-priorities">
          <section><h2>Sell first <small>unavailable, fewer games, falling price</small></h2>
            ${sells.map(p => entry(p,"out")).join("") || '<p class="ta-foot">No unlocked players to sell.</p>'}</section>
          <section><h2>Hot buys <small>highest projected cash growth</small></h2>
            ${buys.map(p => entry(p,"in")).join("")}</section>
        </div></details>`;
    }
    function recommendations() {
      const top = advice[0], hold = top && top.chance < 60;
      // Group alternatives under their outgoing player, preserving engine rank.
      const unique = new Set();
      const shown = [];
      advice.forEach((a,i) => {
        const id = extra(a)[0][0];
        if (count > 1 || ui.focus?.out || !unique.has(id)) shown.push(i);
        unique.add(id);
      });
      const row = (a,i) => {
        const pairs = extra(a);
        const pct = Math.round(a.chance);
        const alt = !ui.focus?.out && pairs.length === 1 && advice.findIndex(other => other !== a && extra(other)[0]?.[0] === pairs[0][0]);
        const change = a.delta-(assessment?.delta || 0), cash = a.cash-(assessment?.cash || 0);
        const reason = pairs.length === 1 && info(map[pairs[0][1]]).games - info(map[pairs[0][0]]).games;
        return `<article class="ta-sug">
          <div class="ta-swaps">
            ${pairs.map(([x,y]) => {
              const a = map[x], b = map[y];
              return `<div class="ta-swap"><span class="ta-faces">${avatar(a)}${avatar(b)}</span>
                <div><div class="ta-names">${playerName(a)} <span>→</span> ${playerName(b)}</div>
                <small>${esc(b.team)} ${games(info(b).games)} · ${fmtCash(a.price-b.price)} bank</small></div></div>`;
            }).join("")}
            ${reason > 0 ? `<div class="ta-reason"><b>Why</b> ${reason} more scheduled ${reason === 1 ? "match" : "matches"} across ${scope}.</div>` : ""}
            ${alt !== false && alt >= 0 ? `<div class="ta-reason">Also good for ${esc(map[pairs[0][0]].last_name)} 
              <button data-add="${alt}">→ ${esc(map[extra(advice[alt])[0][1]].name)} <span class="${tone(advice[alt].delta-assessment.delta)}">${sign(advice[alt].delta-assessment.delta)} pts</span></button></div>` : ""}
          </div>
          <div class="ta-values"><span class="${tone(change)}">${sign(change)}<small> pts</small></span><span class="${tone(cash)}">${fmtCash(cash)}</span></div>
          <div class="ta-chance ${pct >= 70 ? "up" : pct >= 55 ? "ta-warm" : ""}">${pct >= 70 ? "Likely" : pct >= 55 ? "Lean" : pct >= 45 ? "Coin flip" : "Unlikely"} ${pct}%<span><i style="width:${pct}%"></i></span></div>
          <div class="ta-act"><button data-add="${i}">+ Add</button><button data-details="${i}" aria-expanded="false">Details</button></div>
          <div id="taDetail${i}" class="ta-detail" hidden>
            ${pairs.map(([,id]) => {
              const forecast = BBLTradeEngine.playerForecast(data,map[id],ui.round,horizon);
              return `<span>${esc(map[id].name)} · Expected points including selection risk · ${forecast.rounds.map(r => "R"+r.round+" "+r.points).join(" / ")}</span>`;
            }).join("")}
            ${a.rounds.map((r,j) => `<span>R${r.round} ${sign(r.points-assessment.rounds[j].points)} pts ${fmtCash(r.growth-assessment.rounds[j].growth)} · Captain ${esc(map[r.captainId]?.name || "—")}</span>`).join("")}
            <span>Bank after ${fmtPrice(bank-a.cost)} · Combined plan ${sign(a.delta)} pts, ${fmtCash(a.cash)} growth</span>
          </div>
        </article>`;
      };
      return `<section class="ta-list" aria-label="Suggested trades">
        <div class="ta-list-h"><span>Suggested trade${count > 1 ? "s" : ""}</span><span>Expected ${horizon > 1 ? horizon + " rds" : ""}</span><span>Chance it helps</span><span></span></div>
        ${hold ? `<div class="ta-hold"><b>Holding looks just as good.</b> The leading plan has a ${Math.round(top.chance)}% estimated chance of beating your original squad. Consider saving the trade.</div>` : ""}
        ${shown.slice(0,4).map(i => row(advice[i],i)).join("") || `<p class="ta-foot">${!owned.length ? "Build your squad to get recommendations." : invalid || (!remaining ? "No trades left for this round." : !count ? "All regular trades are used or planned. Select + Boost above to explore a fourth trade." : "No eligible plan found. Try fewer trades, a different player or another round.")}</p>`}
        <p class="ta-foot">Points and growth show the change from your current plan. Chance estimates whether the combined plan beats holding for your chosen goal. Balanced values $1,000 of growth at one point. ${multiPlan ? weekly ? "Trade weekly favours near-term points, money left in the bank and a higher simulated chance of beating your squad." : "Hold for 3 rounds ranks plans by projected points and price growth across the full period." : "Single trades over three rounds also account for the simulated chance of beating your squad."} Multi-trade searches are approximate.</p>
      </section>`;
    }

    function planPanel() {
      const result = assessment || base;
      const changed = moves.length && assessment;
      const first = result.rounds[0];
      const manual = plan.length ? plan : [[null,null]];
      const slots = manual.map(([x,y],i) => {
        const pick = (id,side) => {
          const p = map[id];
          return `<button class="ta-pick ${p ? "" : "empty"}" data-pick="${i}" data-side="${side}">
            <b class="${side ? "up" : "down"}">${side ? "In" : "Out"}</b>
            ${p ? `${avatar(p)}<span>${esc(p.name)}<small>${esc(p.team)} · ${esc(p.positions.join("/"))} · ${fmtPrice(p.price)}</small></span>
            <span>${Math.round(info(p).points)} pts<small>${fmtCash(info(p).growth)}</small></span>` : `Choose who ${side ? "comes in" : "leaves"}`}</button>`;
        };
        return `<div class="ta-pair">${pick(x,0)}${pick(y,1)}
          <button data-remove="${i}" aria-label="Remove trade ${i+1}" ${!plan.length ? "disabled" : ""}>×</button></div>`;
      }).join("");
      const mayApply = !invalid && !future && moves.length && moves.length === plan.length;
      return `<aside class="ta-plan" id="taPlan">
        <h2>Your plan <span>
          ${setup.plans.map((_,i) => `<button data-plan="${i}" aria-pressed="${ui.plan === i}">${label(i)}</button>`).join("")}
          ${setup.plans.length < 3 ? '<button data-new aria-label="New plan">+</button>' : ""}
        </span></h2>
        <div class="ta-score">
          <div><small>${changed ? scope+" points" : "Your team now"}</small>
            <strong class="${changed ? tone(result.delta) : ""}">${changed ? sign(result.delta) : Math.round(first.points)}</strong>
            <small>${changed ? Math.round(result.points)+" total" : "R"+target.round+" projected"} C ${esc(map[first.captainId]?.name || "—")}</small></div>
          <div><small>${changed ? "Extra price growth" : "Cash gen now"}</small>
            <strong class="${changed ? tone(result.cash) : ""}">${fmtCash(changed ? result.cash : first.growth)}</strong>
            <small>${changed ? scope : "your squad’s R"+target.round+" price change"}</small></div>
        </div>
        <div class="ta-slots">${slots}
          ${manual.length < max ? '<button class="ta-own" data-manual>＋ Add a trade yourself</button>' : ""}
        </div>
        <div class="ta-money">
          <label>Bank $<input id="bank" type="number" min="0" inputmode="numeric" value="${bank}" step="1" aria-label="Your bank in dollars"></label>
          <label>Trades left <input id="taTrades" type="number" min="0" max="${data.rules.trades_total}" value="${budget.trades}"></label>
          <label>Boosts <input id="taBoosts" type="number" min="0" max="${data.rules.boosts}" value="${budget.boosts}"></label>
        </div>
        <div class="ta-after"><span>Left after <b class="${tone(left)}">${fmtPrice(left)}</b></span>
          <span>R${target.round} value after <b>${fmtPrice(spent+cost+first.growth)}</b></span></div>
        <p class="ta-message">${bankNote}</p>
        ${invalid ? `<p class="ta-message down">${invalid}</p>` : ""}
        ${applied + moves.length > regular ? '<p class="ta-message">Uses one boost for a fourth trade.</p>' : ""}
        ${future ? `<p class="ta-message">Planning for Round ${target.round} at current prices. Apply when the round opens.</p>` : ""}
        <footer>
          <button id="applyPlan" ${mayApply ? "" : "disabled"}>Apply to my squad</button>
          <button data-copy ${setup.plans.length >= 3 ? "disabled" : ""}>Copy</button>
          <button id="resetPlan">Clear</button>
        </footer>
        ${setup.plans.length > 1 ? `<div class="ta-compare"><small>Compare plans · ${scope}</small>
          ${setup.plans.map((other,i) => {
            const ev = engine.evaluate(full(other));
            return `<div><button data-plan="${i}">Plan ${label(i)} ${ev ? sign(ev.delta)+" pts "+fmtCash(ev.cash)+" growth" : "Check plan"}</button>
              <button data-delete="${i}" aria-label="Delete plan ${label(i)}">×</button></div>`;
          }).join("")}</div>` : ""}
      </aside>`;
    }
    function schedule() {
      const clubs = Object.keys(data.teams).sort();
      return `<div class="ta-schedule"><table><thead><tr><th>Club</th><th>Owned</th>
        ${rounds.map(r => `<th><button data-round="${r.round}">R${r.round}</button></th>`).join("")}</tr></thead>
        <tbody>${clubs.map(team => `<tr><td>${teamBadgeHtml(team)}</td><td>${owned.filter(p => p.team === team).length}</td>
          ${rounds.map(r => {
            const n = r.team_games[team] || 0;
            const fixtures = data.fixtures.filter(f => f.round === r.round && [f.home,f.away].includes(team));
            return `<td class="${tone(n-1)}"><button data-round="${r.round}">${n || "Bye"}
              <small>${fixtures.map(f => esc(f.home === team ? f.away : f.home)).join(" · ")}</small></button></td>`;
          }).join("")}</tr>`).join("")}</tbody></table></div>`;
    }
    const focusId = ui.focus?.in || ui.focus?.out;
    const plans = setup.plans.length;
    root.innerHTML = `<div class="bbl-page ta">
      <div class="page-title-row"><h1 class="h1">Trade Advisor</h1><span class="h1-cnt">${plans} plan${plans > 1 ? "s" : ""}</span>
        <button id="taHelp">ⓘ How it works</button></div>
      <p hidden id="taGuide">Pick your first round, goal and number of new trades. Choose Sell first or Hot buys to focus on a player. Add a suggestion or choose Out and In yourself. For single trades and weekly Balanced plans over three rounds, the advisor weighs the expected return and the simulated chance that the whole plan beats holding. Weekly two- and three-trade plans also give extra weight to the first round because you can trade again next round. Details show individual forecasts adjusted for role and selection history. Team rankings use the separately tested lineup model. These estimates can be overconfident. Three-round plans give extra weight to scores this season. Each plan checks your bank and position eligibility. The best 11 field scores count and the captain doubles. A fourth trade uses a boost. Changes apply only to SC Lab.</p>
      <div>${group("view","Advisor view",[[0,"Advisor"],[1,"Schedule"]],Number(ui.schedule))}</div>
      ${ui.schedule ? `<p>Compare games by club. Choose a round to plan your trades.</p>${schedule()}` : `
        <p>The best trades for your squad ${horizon === 3 ? "over the next 3 rounds" : "for "+scope}, using SC Lab projections. Add the ones you like and your plan checks the total against your bank.</p>
        <div class="ta-controls">
          ${group("goal","Goal",[["points","Most points"],["balanced","Balanced"],["cash","Most cash"]],ui.goal)}
          ${group("count","Number of trades",[1,2,3,4].map(n => [n,n === remaining && n > regularLeft ? n+" + Boost" : n,n>remaining]),count)}
          ${group("horizon","Look ahead",[[1,"This round"],[3,available === 2 ? "Next 2 rounds" : "Next 3 rounds",available === 1]],horizon === 1 ? 1 : 3)}
          ${multiPlan ? group("weekly","Trading frequency",[[1,"Trade weekly"],[0,"Hold for 3 rounds"]],Number(weekly)) : ""}
          <select aria-label="Starting round" id="tradeRound">${rounds.map(r =>
            `<option value="${r.round}" ${r === target ? "selected" : ""}>Round ${r.round}</option>`).join("")}</select>
          ${map[focusId] ? `<button class="ta-focus" data-clear>${ui.focus.out ? "Selling" : "Buying"} ${esc(map[focusId].name)} ×</button>` : ""}
        </div>
        ${empty ? `<p class="ta-hold">Your squad has ${empty} empty slots. <button data-squad>Fill in My Squad</button> for a full comparison.</p>` : ""}
        ${owned.length ? priorityList() : ""}
        <div class="ta-grid">${recommendations()}${planPanel()}</div>`}
      <dialog id="taPicker"><div><h2></h2><button data-close aria-label="Close">×</button></div>
        <input placeholder="Search by player, club or position" aria-label="Search players"><div id="taMatches"></div></dialog>
    </div>`;
    function persist() {
      setup.size = setup.plans.length;
      if (save(key,setup) && future) save(prefix + `preview_${target.round}`,setup);
    }
    function update() { persist(); ui.boost = null; ui.focus = null; render(); }
    function pick(index,side) {
      const modal = root.querySelector("#taPicker");
      const input = modal.querySelector("input");
      const results = modal.querySelector("#taMatches");
      const used = new Set(plan.filter((_,i) => i !== index).flat());
      const pool = (side ? players.filter(p => !state.squad.ids[p.id]) : [...owned])
        .filter(p => !used.has(p.id) && !info(p).locked)
        .sort((a,b) => info(b).points-info(a).points);
      const other = plan[index]?.[1-side];
      modal.querySelector("h2").textContent = side ? "Choose who comes in" : "Choose who leaves";
      function filter() {
        const q = input.value.toLowerCase().trim();
        results.innerHTML = pool.filter(p => [p.name,p.team,...p.positions].join(" ").toLowerCase().includes(q)).map(p => {
          const pair = side ? [other,p.id] : [p.id,other];
          const check = other && engine.evaluate([...full(plan.filter((_,i) => i !== index)),pair], {allowOverspend:true});
          const reason = side && info(p).out ? "Unavailable" : !other ? "" : !check ? "Check positions" :
            check.cost > bank ? "Over budget" : "";
          return `<button data-choose="${p.id}">${avatar(p)}
            <span>${esc(p.name)}<small>${esc(p.team)} · ${esc(p.positions.join("/"))} · ${games(info(p).games)}</small></span>
            <span>${fmtPrice(p.price)}<small class="${reason ? "down" : ""}">${reason || Math.round(info(p).points)+" pts"}</small></span></button>`;
        }).join("") || "<p>No eligible players found.</p>";
      }
      input.value = ""; input.oninput = filter; filter();
      modal.showModal(); input.focus();
      results.onclick = e => {
        const b = e.target.closest("[data-choose]");
        if (!b) return;
        e.stopPropagation();
        plan[index] ||= [null,null];
        plan[index][side] = +b.dataset.choose;
        modal.close(); update();
      };
    }
    function apply() {
      if (!moves.length || moves.length !== plan.length || invalid || future ||
          !confirm("Apply these trades and the suggested field and captain to your local SC Lab squad? Official SuperCoach trades must be submitted separately.")) return;
      const checked = create().evaluate(moves);
      if (!checked || checked.cost > bank) { SCLAB.showToast("The lineup or locks changed. Check this plan again."); render(); return; }
      const slots = checked.slots;
      const ids = Object.fromEntries(Object.values(slots).filter(Boolean).map(id => [id,true]));
      const emergencies = {};
      for (const slot of SCLabSquad.BENCH_SLOTS) {
        if (state.squad.emergencies[state.squad.slots[slot.key]] && slots[slot.key]) emergencies[slots[slot.key]]=true;
      }
      const previousIds = roster;
      const undo = structuredClone({budget,setup,round:current,savedBank});
      state.squad = {ids,slots,emergencies,captainId:checked.captainId,vcId:checked.vcId};
      save(bankKey,{roster:Object.keys(ids).sort().join(","),amount:left,estimated});
      setup.bank = null; setup.applied = applied+moves.length;
      ui.boost = null;
      budget.trades -= moves.length;
      if (setup.applied > regular) budget.boosts--;
      save(budgetKey,budget);
      setup.plans = [[]]; ui.plan = 0; ui.focus = null; persist();
      SCLAB.saveState();
      const historyKey = prefix + "undo_" + current;
      const history = read(historyKey,[]);
      if (history.length && Object.keys(history[0].squad.ids).sort().join(",") === previousIds) {
        history[0].advisor = undo;
        save(historyKey,history);
      }
      SCLabTools.showCurrent();
      SCLAB.setNav("squad");
    }

    const fold = root.querySelector("#taPriority");
    if (fold) fold.ontoggle = () => { if (fold.isConnected) ui.open = fold.open; };
    root.onchange = e => {
      if (state.nav !== "trades") return;
      const el = e.target, n = Math.trunc(+el.value);
      if (el.id === "tradeRound") { ui.boost = null; ui.round = n; ui.focus = null; ui.plan = 0; render(); return; }
      if (el.id === "bank") {
        if (el.value && (!Number.isSafeInteger(+el.value) || n < 0)) {
          el.value = bank;
          SCLAB.showToast("Enter a non-negative bank balance.");
          return;
        }
        if (future) {
          setup.bank = el.value ? n : null;
          setup.bankRoster = roster;
          setup.bankRound = current;
        } else {
          save(bankKey,el.value ? {roster,amount:n,estimated:false} : null);
          setup.bank = null;
        }
      }
      else if (el.id === "taTrades" || el.id === "taBoosts") {
        budget[el.id === "taTrades" ? "trades" : "boosts"] = Math.max(0,Math.min(+el.max,n));
        save(budgetKey,budget);
      } else return;
      update();
    };
    root.onclick = e => {
      if (state.nav !== "trades") return;
      const button = e.target.closest("button");
      if (!button || !root.contains(button)) return;
      const d = button.dataset;
      if (button.id === "taHelp") {
        const guide = root.querySelector("#taGuide"); guide.hidden = !guide.hidden; return;
      }
      if ("close" in d) { root.querySelector("dialog").close(); return; }
      if ("squad" in d) { SCLAB.setNav("squad"); return; }
      if ("inspect" in d) { SCLAB.openInspector(+d.inspect); return; }
      if ("view" in d) { ui.schedule = !!+d.view; render(); return; }
      if ("round" in d) { ui.boost = null; if (ui.round !== +d.round) ui.plan=0; ui.round = +d.round; ui.focus=null; ui.schedule=false; render(); return; }
      if ("weekly" in d) { save(weeklyKey,!!+d.weekly); render(); return; }
      if ("goal" in d) { ui.goal = d.goal; render(); return; }
      if ("count" in d) {
        ui.boost = +d.count > regularLeft ? boostKey : null;
        if (!ui.boost) ui.count = +d.count;
        render(); return;
      }
      if ("horizon" in d) { ui.horizon = +d.horizon; render(); return; }
      if ("focus" in d || "clear" in d) {
        ui.focus = d.focus && ui.focus?.[d.focus] !== +d.id ? {[d.focus]:+d.id} : null;
        render(); return;
      }
      if ("details" in d) {
        const detail = root.querySelector("#taDetail"+d.details);
        detail.hidden = !detail.hidden; button.setAttribute("aria-expanded",String(!detail.hidden));
        button.textContent = detail.hidden ? "Details" : "Hide"; return;
      }
      if ("pick" in d) { pick(+d.pick,+d.side); return; }
      if (button.id === "applyPlan") { apply(); return; }
      if ("add" in d) {
        const choice = advice[+d.add];
        if (!choice || choice.moves.length > max || !create().evaluate(choice.moves)) {
          SCLAB.showToast("The lineup or locks changed. Review this trade."); render(); return;
        }
        if (plan.some(([a,b]) => !!a !== !!b) && !confirm("Replace the unfinished trade with this suggestion?")) return;
        setup.plans[ui.plan] = choice.moves;
      } else if ("remove" in d) plan.splice(+d.remove,1);
      else if ("plan" in d) ui.plan = +d.plan;
      else if ("copy" in d || "new" in d) ui.plan = setup.plans.push("copy" in d ? structuredClone(plan) : []) - 1;
      else if ("delete" in d) {
        if (!confirm("Delete plan "+label(+d.delete)+"?")) return;
        setup.plans.splice(+d.delete,1);
        ui.plan = 0;
      } else if ("manual" in d) {
        if (!plan.length) plan.push([null,null]);
        plan.push([null,null]);
      } else if (button.id === "resetPlan") plan.length = 0;
      else return;
      update();
      if ("add" in d && matchMedia("(max-width: 1000px)").matches) root.querySelector("#taPlan").scrollIntoView({block:"start"});
    };
  }
  // Undo may cross multiple trades. The oldest affected plan holds the original budget.
  function restore(records) {
    const saved = records.filter(record => record.advisor).at(-1)?.advisor;
    if (!saved) return;
    const prefix = `sclab_bbl_${SCLAB.data.season}_`;
    save(prefix+"trade_budget",saved.budget);
    save(prefix+"advisor_bank",saved.savedBank ?? null);
    save(prefix+`plans_${saved.round}_${saved.round}`,saved.setup);
  }
  window.BBLAdvisor = {render, restore};
})();
