/* SC Lab BBL: 17-player squad builder (1 WKP, 5 BAT, 5 BWL, 1 FLX on field + 5 bench) and VC loophole helper (squad_bbl.js) */
(function () {
  "use strict";

  // Exact BBL|16 squad slots from docs/CONTRACT.md (17 players: 12 on field, 5 bench, best 11 of 12 count)
  const FIELD_SLOTS = [
    { key: "WKP1", need: "WKP", group: "WKP", label: "WKP" },
    { key: "BAT1", need: "BAT", group: "BAT", label: "BAT" },
    { key: "BAT2", need: "BAT", group: "BAT", label: "BAT" },
    { key: "BAT3", need: "BAT", group: "BAT", label: "BAT" },
    { key: "BAT4", need: "BAT", group: "BAT", label: "BAT" },
    { key: "BAT5", need: "BAT", group: "BAT", label: "BAT" },
    { key: "BWL1", need: "BWL", group: "BWL", label: "BWL" },
    { key: "BWL2", need: "BWL", group: "BWL", label: "BWL" },
    { key: "BWL3", need: "BWL", group: "BWL", label: "BWL" },
    { key: "BWL4", need: "BWL", group: "BWL", label: "BWL" },
    { key: "BWL5", need: "BWL", group: "BWL", label: "BWL" },
    { key: "FLX1", need: "FLX", group: "FLX", label: "FLX" }
  ];

  const BENCH_SLOTS = [
    { key: "B_WKP1", need: "WKP", group: "WKP", label: "WKP" },
    { key: "B_BAT1", need: "BAT", group: "BAT", label: "BAT" },
    { key: "B_BAT2", need: "BAT", group: "BAT", label: "BAT" },
    { key: "B_BWL1", need: "BWL", group: "BWL", label: "BWL" },
    { key: "B_BWL2", need: "BWL", group: "BWL", label: "BWL" }
  ];

  const ALL_SLOTS = [...FIELD_SLOTS, ...BENCH_SLOTS];
  const SLOT_BY_KEY = Object.fromEntries(ALL_SLOTS.map((s) => [s.key, s]));

  function canFill(player, need) {
    if (!player) return false;
    if (need === "FLX") return true;
    return Array.isArray(player.positions) && player.positions.includes(need);
  }

  // Exact bipartite matching to verify whether a set of <=17 players can legally fit the 2/7/7/1 structure
  function solveAssignment(players, preferredSlots = {}) {
    const out = {};
    const usedIds = new Set();

    // 1. Respect valid existing slot assignments first
    for (const slot of ALL_SLOTS) {
      const pid = preferredSlots[slot.key];
      if (!pid || usedIds.has(pid)) continue;
      const p = players.find((x) => x.id === pid);
      if (p && canFill(p, slot.need)) {
        out[slot.key] = pid;
        usedIds.add(pid);
      }
    }

    // 2. Place remaining players using augmenting-path matching (highest projected on field first)
    const remaining = players
      .filter((p) => !usedIds.has(p.id))
      .sort((a, b) => (b.projRound - a.projRound) || (b.price - a.price));

    const matchSlotToPlayer = { ...out };
    const byId = Object.fromEntries(players.map((p) => [p.id, p]));

    function tryAssign(pid, visitedSlots) {
      const p = byId[pid];
      // Prefer open field slots matching player's exact position, then FLX, then bench
      for (const slot of ALL_SLOTS) {
        if (visitedSlots.has(slot.key) || !canFill(p, slot.need)) continue;
        visitedSlots.add(slot.key);
        const cur = matchSlotToPlayer[slot.key];
        if (!cur) {
          matchSlotToPlayer[slot.key] = pid;
          return true;
        }
      }
      // Second pass: allow displacing an existing player into another valid slot (DPP swing!)
      visitedSlots.clear();
      function augment(id, seen) {
        const pl = byId[id];
        for (const slot of ALL_SLOTS) {
          if (seen.has(slot.key) || !canFill(pl, slot.need)) continue;
          seen.add(slot.key);
          const cur = matchSlotToPlayer[slot.key];
          if (!cur || augment(cur, seen)) {
            matchSlotToPlayer[slot.key] = id;
            return true;
          }
        }
        return false;
      }
      return augment(pid, new Set());
    }

    const unplaced = [];
    for (const p of remaining) {
      if (!tryAssign(p.id, new Set())) unplaced.push(p.id);
    }

    return { slots: matchSlotToPlayer, unplaced, legal: unplaced.length === 0 };
  }

  function isLegalAdd(currentPlayers, candidate) {
    if (currentPlayers.some((p) => p.id === candidate.id)) return { ok: false, reason: "Already in squad" };
    if (currentPlayers.length >= 17) return { ok: false, reason: "Squad is full (17/17)" };
    const next = [...currentPlayers, candidate];
    const res = solveAssignment(next, {});
    if (!res.legal) return { ok: false, reason: `No open ${candidate.positions.join("/")} or FLX slot` };
    return { ok: true, slots: res.slots };
  }

  const CSS = `
.sq-layout { display: grid; grid-template-columns: minmax(0, 1fr) 368px; gap: 14px; align-items: start; }
.sq-field { background: var(--surface) var(--panel-grain) repeat; border: 1px solid var(--line); border-radius: 10px; padding: 14px 20px 16px; box-shadow: var(--island-shadow); }
.sq-line + .sq-line { margin-top: 12px; padding-top: 11px; border-top: 1px solid var(--line); }
.sq-line-head { display: flex; align-items: baseline; gap: 8px; margin-bottom: 8px; }
.sq-field .sq-line-head { justify-content: center; }
.sq-line-title { font: 400 16px/1 var(--serif); letter-spacing: -0.02em; color: var(--ink); }
.sq-line-cnt { font: 400 12px/1 var(--ui); color: var(--ink-3); }
.sq-grid { display: grid; gap: 9px; }
.sq-grid.cols-1 { grid-template-columns: minmax(0, 344px); justify-content: center; }
.sq-grid.cols-5 { grid-template-columns: repeat(3, minmax(0, 1fr)); }
.sq-bench { display: flex; flex-direction: column; gap: 8px; }
.sq-card {
  position: relative; display: flex; flex-direction: column; gap: 6px; padding: 9px 12px 7px; cursor: pointer;
  border: 1px solid var(--line); border-radius: 7px; background: var(--field); transition: border-color 120ms ease, background-color 120ms ease;
}
.sq-card:hover { border-color: var(--line-2); background: var(--hov); }
.sq-card.empty { min-height: 88px; justify-content: center; align-items: center; border-style: dashed; color: var(--ink-3); background: transparent; }
.sq-card.empty:hover { color: var(--ink); }
.sq-empty-top { display: flex; align-items: center; gap: 8px; font: 500 13px/1 var(--ui); }
.sq-empty-top svg.ic { width: 16px; height: 16px; }
.sq-empty-top .pos { font: 500 12px/1 var(--ui); color: var(--ink-3); letter-spacing: 0.04em; }
.sq-card.selected { border-color: var(--brand-ink); background: var(--sel); }
.sq-card.swappable { border-color: var(--up); border-style: solid; background: var(--hov); }
.sq-card.is-cap { border-color: var(--brand-ink); background: var(--sel); }
.sq-card.is-drop { border-style: dashed; opacity: 0.78; }
.sq-card.is-drop .sq-name, .sq-card.is-drop .sq-proj { color: var(--ink-3); }
.sq-drop { font: 500 11.5px/1 var(--ui); color: var(--ink-3); }
.sq-card-top { display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; }
.sq-card-left { min-width: 0; flex: 1; }
.sq-name-row { display: flex; align-items: center; gap: 7px; min-width: 0; }
.sq-name-row .t-badge { min-width: 0; font-size: 11.5px; gap: 5px; flex-shrink: 0; }
.sq-name-row .t-logo { width: 16px; height: 16px; }
.sq-name { font: 500 14.5px/1.2 var(--ui); color: var(--ink); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.sq-name:hover { text-decoration: underline; text-underline-offset: 4px; text-decoration-thickness: 1px; }
.sq-meta { display: flex; align-items: center; gap: 9px; font: 400 12px/1.2 var(--ui); color: var(--ink-3); margin-top: 3px; flex-wrap: nowrap; white-space: nowrap; overflow: hidden; }
.sq-meta .dbl { color: var(--hi); text-decoration: underline; text-underline-offset: 4px; text-decoration-thickness: 1px; }
.sq-meta .bye { color: var(--down); }
.sq-meta .lk { display: inline-flex; align-items: center; gap: 4px; }
.sq-meta .lk svg.ic { width: 12px; height: 12px; }
.sq-card-right { text-align: right; flex-shrink: 0; }
.sq-proj { font: 400 20px/1 var(--num); letter-spacing: -0.01em; color: var(--ink); }
.sq-proj .x2 { font-size: 12px; color: var(--brand-ink); margin-left: 3px; }
.sq-be { font: 400 11.5px/1 var(--num); color: var(--ink-3); margin-top: 3px; }
.sq-card-actions { display: flex; align-items: center; justify-content: space-between; padding-top: 6px; border-top: 1px solid var(--line); }
.sq-nm-role { font: 600 11px/1 var(--ui); letter-spacing: 0.05em; flex-shrink: 0; }
.sq-nm-role.c { color: var(--amber, #D9B26A); }
.sq-nm-role.vc { color: var(--brand-ink); }
.sq-nm-role.e { color: var(--up); }
@media (hover: hover) and (min-width: 761px) {
  .sq-card:not(:hover):not(.selected):not(:focus-within) .sq-card-actions { opacity: 0.18; transition: opacity 120ms ease; }
  .sq-card:hover .sq-card-actions, .sq-card.selected .sq-card-actions, .sq-card:focus-within .sq-card-actions { opacity: 1; }
}
.sq-badges { display: flex; align-items: center; gap: 6px; }
.sq-role-btn { min-width: 26px; height: 22px; padding: 0 6px; display: grid; place-items: center; border: 1px solid var(--line); border-radius: 3px; font: 500 11.5px/1 var(--ui); color: var(--ink-3); transition: color 120ms ease, border-color 120ms ease, background-color 120ms ease; }
.sq-role-btn:hover { color: var(--ink); border-color: var(--line-2); }
.sq-role-btn.on-c { background: var(--brand); border-color: var(--brand); color: #fff; }
.sq-role-btn.on-vc { border-color: var(--brand-ink); color: var(--brand-ink); }
.sq-role-btn.on-e { border-color: var(--up); color: var(--up); }
.sq-mini-btn { display: inline-flex; align-items: center; gap: 5px; height: 22px; padding: 0 6px; font: 500 11.5px/1 var(--ui); color: var(--ink-3); transition: color 120ms ease; }
.sq-mini-btn:hover { color: var(--ink); }
.sq-mini-btn svg.ic { width: 13px; height: 13px; }
.sq-rm-btn { width: 22px; height: 22px; display: grid; place-items: center; color: var(--ink-3); transition: color 120ms ease; }
.sq-rm-btn:hover { color: var(--down); }
.sq-rm-btn svg.ic { width: 14px; height: 14px; }
.sq-swap-banner { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 10px 12px; margin-bottom: 16px; border: 1px solid var(--line); border-radius: 6px; background: var(--ground); font: 400 13.5px/1.4 var(--ui); color: var(--ink-2); }
.sq-swap-banner b { font-weight: 500; color: var(--ink); }
.sq-side { display: flex; flex-direction: column; gap: 16px; }
.sq-panel { background: var(--surface) var(--panel-grain) repeat; border: 1px solid var(--line); border-radius: 10px; padding: 18px 20px 20px; box-shadow: var(--island-shadow); }
.sq-panel-sub { font: 400 12.5px/1.4 var(--ui); color: var(--ink-3); margin: -6px 0 14px; }
.loop-status { font: 400 13px/1.5 var(--ui); color: var(--ink-2); padding: 12px 14px; border: 1px solid var(--line); border-radius: 6px; background: var(--ground); margin-bottom: 4px; }
.loop-status.good { border-color: rgba(95, 195, 154, 0.45); background: rgba(95, 195, 154, 0.06); }
.loop-status.warn { border-color: rgba(232, 115, 90, 0.45); background: rgba(232, 115, 90, 0.06); }
.loop-status b { font-weight: 500; color: var(--ink); }
.loop-status .k { display: block; font: 600 10.5px/1 var(--ui); letter-spacing: 0.07em; text-transform: uppercase; margin-bottom: 7px; }
.loop-status.good .k { color: var(--up); }
.loop-status.warn .k { color: var(--down); }
.loop-sub { font: 500 12px/1 var(--ui); color: var(--ink-3); padding: 16px 0 8px; border-bottom: 1px solid var(--line); }
.loop-row { width: 100%; display: flex; align-items: baseline; justify-content: space-between; gap: 10px; padding: 10px 2px; border-bottom: 1px solid var(--line); text-align: left; font: 500 13.5px/1.3 var(--ui); color: var(--ink); }
.loop-row:last-child { border-bottom: 0; padding-bottom: 2px; }
.loop-row .r { font: 400 12.5px/1.3 var(--ui); color: var(--ink-3); white-space: nowrap; }
.loop-row .r .num { color: var(--ink-2); }
button.loop-row { transition: background-color 90ms ease; }
button.loop-row:hover { background: var(--hov); }
.loop-empty { font: 400 13px/1.5 var(--ui); color: var(--ink-3); padding: 10px 0 2px; }
.sq-picker-inp { margin: 16px 24px 8px; padding: 11px 12px; border: 1px solid var(--line-2); background: var(--field); font: 400 14px var(--ui); color: var(--ink); outline: none; }
.sq-picker-inp:focus { border-color: var(--brand-ink); }
.sq-picker-inp::placeholder { color: var(--ink-3); }
.sq-picker-list { overflow-y: auto; padding: 0 24px 16px; display: flex; flex-direction: column; }
.sq-pick-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 11px 0; border-bottom: 1px solid var(--line); }
.sq-pick-row.over .sq-pick-name, .sq-pick-row.over .sq-pick-price { color: var(--ink-3); }
.sq-pick-left { display: flex; align-items: center; gap: 12px; min-width: 0; }
.sq-pick-name { font: 500 14.5px/1.25 var(--ui); color: var(--ink); display: flex; align-items: baseline; gap: 10px; flex-wrap: wrap; }
.sq-pick-name .pos { font: 400 12.5px/1 var(--ui); color: var(--ink-3); }
.sq-pick-sub { font: 400 12.5px/1.3 var(--ui); color: var(--ink-3); margin-top: 4px; }
.sq-pick-sub .num { color: var(--ink-2); }
.sq-pick-right { display: flex; align-items: center; gap: 12px; flex-shrink: 0; }
.sq-pick-price { font: 400 15px/1 var(--num); color: var(--ink); }
@media (max-width: 1260px) {
  .sq-grid.cols-5 { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
@media (max-width: 1060px) { .sq-layout { grid-template-columns: 1fr; gap: 24px; } }
@media (max-width: 760px) {
  .sq-field, .sq-panel { padding: 16px 14px; }
  .sq-grid.cols-5 { grid-template-columns: 1fr 1fr; gap: 8px; }
  .sq-grid.cols-1 { grid-template-columns: 1fr; }
  .sq-card { padding: 10px 10px 9px; }
  .sq-proj { font-size: 19px; }
  .sq-name { font-size: 13.5px; }
  .sq-meta { flex-wrap: wrap; gap: 6px; }
  .sq-card-top { flex-direction: column; gap: 6px; }
  .sq-card-right { text-align: left; display: flex; align-items: baseline; gap: 10px; }
  .sq-be { margin-top: 0; }
  .sq-mini-btn span { display: none; }
  .sq-picker-inp { margin: 14px 16px 6px; }
  .sq-picker-list { padding: 0 16px 14px; }
}`;
  function injectCss() {
    if (document.getElementById("sclabSquadCss")) return;
    const st = document.createElement("style");
    st.id = "sclabSquadCss";
    st.textContent = CSS;
    document.head.appendChild(st);
  }

  let selectedSlotKey = null;
  let pickerSlotKey = null;
  let pickerQuery = "";

  function openPicker(slotKey) {
    pickerSlotKey = slotKey;
    pickerQuery = "";
    renderSquad();
    setTimeout(() => {
      const inp = document.getElementById("sqPickerSearch");
      if (inp) inp.focus();
    }, 30);
  }

  function closePicker() {
    pickerSlotKey = null;
    renderSquad();
  }

  function renderSquad() {
    const root = document.getElementById("squadViewRoot");
    if (!root || !window.SCLAB) return;
    const { data, esc, ic, fmtPrice, fmtCash, teamBadgeHtml, openInspector, saveState, getSquadPlayers, addPlayerToSquad, removePlayerFromSquad } = window.SCLAB;
    if (!data) return;
    injectCss();

    const cap = (data.rules && data.rules.salary_cap) || 2000000;
    const tools = window.SCLabTools;
    const frozen = tools.selected();
    const state = frozen ? { squad: structuredClone(frozen.squad) } : window.SCLAB.state;
    const players = frozen ? tools.restorePlayers(frozen) : getSquadPlayers();
    const byId = Object.fromEntries(players.map((p) => [p.id, p]));

    // keep the slot map consistent with the squad
    const solved = solveAssignment(players, state.squad.slots || {});
    state.squad.slots = solved.slots;

    // drop captain / VC / emergencies for players no longer in the squad
    if (state.squad.captainId && !byId[state.squad.captainId]) state.squad.captainId = null;
    if (state.squad.vcId && !byId[state.squad.vcId]) state.squad.vcId = null;
    const emg = state.squad.emergencies || {};
    Object.keys(emg).forEach((k) => { if (!byId[Number(k)]) delete emg[k]; });
    state.squad.emergencies = emg;

    // sensible C / VC when none set
    const fieldIds = FIELD_SLOTS.map((s) => state.squad.slots[s.key]).filter(Boolean);
    if (!frozen && !state.squad.captainId && fieldIds.length) {
      const top = [...fieldIds].map((id) => byId[id]).sort((a, b) => b.projRound - a.projRound);
      state.squad.captainId = top[0] ? top[0].id : null;
      if (!state.squad.vcId && top[1]) state.squad.vcId = top[1].id;
    }

    const totalCost = players.reduce((s, p) => s + p.price, 0);
    const remainingCap = cap - totalCost;

    // best 11 of 12 on field (lowest drops out; the captain doubles)
    const fieldPlayers = fieldIds.map((id) => byId[id]).filter(Boolean);
    let droppedId = null;
    if (fieldPlayers.length === 12) {
      const sortedLow = [...fieldPlayers].sort((a, b) => {
        if (a.id === state.squad.captainId) return 1;
        if (b.id === state.squad.captainId) return -1;
        return a.projRound - b.projRound;
      });
      droppedId = sortedLow[0] ? sortedLow[0].id : null;
    }

    let projTotal = 0;
    fieldPlayers.forEach((p) => {
      if (p.id === droppedId) return;
      projTotal += p.projRound * (p.id === state.squad.captainId ? 2 : 1);
    });
    const projCash = players.reduce((s, p) => s + p.projChange, 0);

    const activeRound = data.status.live_round ?? data.status.upcoming_round ?? 1;

    if (!frozen) tools.capture();
    const live = !frozen && (data.status.live_round || data.status.is_lockout)
      ? tools.score(state.squad) : null;
    if (live) droppedId = fieldIds.every(id => live.rows[id].played || live.rows[id].done) ? live.now.dropped : null;

    const optimum = !frozen && players.length ? window.BBLTradeEngine.create({
      data, squad:state.squad, players, round:activeRound, goal:"points"
    }).evaluate([]) : null;
    const optimal = !!optimum && fieldIds.length === 12 && optimum.rounds[0].field.every(id => fieldIds.includes(id))
      && optimum.captainId === state.squad.captainId && !!state.squad.vcId;

    // VC loophole
    const fmtDate = window.SCLabSchedule ? window.SCLabSchedule.fmtDateShort : () => "";
    const fmtTime = window.SCLabSchedule ? window.SCLabSchedule.fmtTimeSyd : () => "";
    const lockMs = (p) => (p && p.nextLock ? new Date(p.nextLock).getTime() : Infinity);
    const earlyVcCandidates = [...fieldPlayers]
      .filter((p) => p.nextGames > 0)
      .sort((a, b) => (b.nextGames - a.nextGames) || (lockMs(a) - lockMs(b)) || (b.projRound - a.projRound))
      .slice(0, 3);
    const capPlayer = byId[state.squad.captainId] || null;
    const vcPlayer = byId[state.squad.vcId] || null;
    const loopDonuts = [...players]
      .filter((p) => p.nextGames === 0 || p.price <= 45000)
      .sort((a, b) => (a.nextGames - b.nextGames) || (lockMs(b) - lockMs(a)) || (a.price - b.price));
    const vcEarlierThanCap = !!(vcPlayer && capPlayer && lockMs(vcPlayer) < lockMs(capPlayer));


    function canSwapSlots(kA, kB) {
      if (!kA || !kB || kA === kB) return false;
      const sA = SLOT_BY_KEY[kA], sB = SLOT_BY_KEY[kB];
      const pA = byId[state.squad.slots[kA]], pB = byId[state.squad.slots[kB]];
      if (pA && !canFill(pA, sB.need)) return false;
      if (pB && !canFill(pB, sA.need)) return false;
      return !!(pA || pB);
    }

    function renderSlotCard(slot, isBench) {
      const pid = state.squad.slots[slot.key];
      const p = pid ? byId[pid] : null;
      const isSel = selectedSlotKey === slot.key;
      const isSwappable = selectedSlotKey && selectedSlotKey !== slot.key && canSwapSlots(selectedSlotKey, slot.key);
      const isCap = p && p.id === state.squad.captainId;
      const isVc = p && p.id === state.squad.vcId;
      const isEmg = p && !!emg[p.id];
      const isDrop = p && p.id === droppedId;
      const locked = !frozen && p && p.nextLock && Date.now() >= new Date(p.nextLock).getTime();

      if (!p) {
        return `
          <div class="sq-card empty ${isSwappable ? "swappable" : ""}" data-sq-slot="${slot.key}" role="button" tabindex="0" aria-label="${isSwappable ? "Move here" : `Pick a ${slot.label === "FLX" ? "flex" : slot.label} player`}">
            <div class="sq-empty-top">${ic(isSwappable ? "swap" : "plus")}<span>${isSwappable ? "Move here" : "Pick player"}</span><span class="pos">${slot.label}</span></div>
          </div>`;
      }

      const dgr = p.nextGames >= 2;
      const bye = p.nextGames === 0;
      const av = p.avail;
      return `
        <div class="sq-card ${isSel ? "selected" : ""} ${isSwappable ? "swappable" : ""} ${isCap ? "is-cap" : ""} ${isDrop ? "is-drop" : ""}" data-sq-slot="${slot.key}" data-sq-pid="${p.id}">
          <div class="sq-card-top">
            ${tools.avatar(p)}
            <div class="sq-card-left">
              <div class="sq-name-row">
                <button class="sq-name" data-sq-inspect="${p.id}">${esc(p.name)}</button>
                ${isCap ? `<span class="sq-nm-role c">C</span>` : isVc ? `<span class="sq-nm-role vc">VC</span>` : isEmg ? `<span class="sq-nm-role e">E</span>` : ""}
              </div>
              <div class="sq-meta">
                <span>${esc(p.team)}</span>
                <span>${esc(p.positions.join("/"))}</span>
                <span class="num">${fmtPrice(p.price)}</span>
                ${av ? `<span class="avail-tag" title="${esc(av.note || "")}">${esc(av.tag)}</span>` : ""}
                ${locked ? `<span class="lk" title="His club has started">${ic("lock")}</span>` : ""}
              </div>
            </div>
            <div class="sq-card-right">
              ${live ? tools.card(live, p.id) : `<div class="sq-proj">${Math.round(p.projRound * (isCap ? 2 : 1))}${isCap ? '<span class="x2">×2</span>' : ""}</div>`}
              ${live ? "" : `<div class="sq-be">BE ${p.beRound ?? "&ndash;"}</div>`}
            </div>
          </div>
          <div class="sq-card-actions">
            <div class="sq-badges">
              ${!isBench ? `
                <button type="button" class="sq-role-btn ${isCap ? "on-c" : ""}" data-sq-cap="${p.id}" title="Captain: double points" aria-pressed="${!!isCap}">C</button>
                <button type="button" class="sq-role-btn ${isVc ? "on-vc" : ""}" data-sq-vc="${p.id}" title="Vice-captain: double points if the captain doesn't play" aria-pressed="${!!isVc}">VC</button>
              ` : `
                <button type="button" class="sq-role-btn ${isEmg ? "on-e" : ""}" data-sq-emg="${p.id}" data-sq-grp="${slot.group}" title="Emergency: 3 at most, 1 per position" aria-pressed="${!!isEmg}">E</button>
              `}
              <button type="button" class="sq-mini-btn" data-sq-swap="${slot.key}" title="Move to another slot (dual-position players can swing)">${ic(isSel ? "x" : "swap")}<span>${isSel ? "Cancel" : "Swap"}</span></button>
            </div>

            ${isDrop ? `<span class="game-progress" title="Lowest of 12">Not counted</span>` : live ? tools.progress(live.rows[p.id]) : `<span class="game-progress">${bye ? "Bye" : dgr ? p.nextGames + " matches" : "1 match"}</span>`}
            <button type="button" class="sq-rm-btn" data-sq-remove="${p.id}" title="Remove from squad" aria-label="Remove ${esc(p.name)}">${ic("x")}</button>
          </div>
        </div>`;
    }

    const groups = [
      { id: "WKP", title: "Wicketkeeper", count: "1", slots: FIELD_SLOTS.filter((s) => s.group === "WKP") },
      { id: "BAT", title: "Batters", count: "5", slots: FIELD_SLOTS.filter((s) => s.group === "BAT") },
      { id: "BWL", title: "Bowlers", count: "5", slots: FIELD_SLOTS.filter((s) => s.group === "BWL") },
      { id: "FLX", title: "Flex", count: "1, any position", slots: FIELD_SLOTS.filter((s) => s.group === "FLX") }
    ];

    let pickerHtml = "";
    if (pickerSlotKey) {
      const slot = SLOT_BY_KEY[pickerSlotKey];
      const q = pickerQuery.trim().toLowerCase();
      const cands = window.SCLAB.getAllPlayers()
        .filter((p) => !byId[p.id] && canFill(p, slot.need))
        .filter((p) => !q || p.name.toLowerCase().includes(q) || p.team.toLowerCase().includes(q) || p.positions.join("/").toLowerCase().includes(q))
        .sort((a, b) => ((a.avail && a.avail.unavailable_r1 ? 1 : 0) - (b.avail && b.avail.unavailable_r1 ? 1 : 0)) || (b.nextGames - a.nextGames) || (b.projRound - a.projRound) || (b.owned - a.owned))
        .slice(0, 60);
      const posName = { WKP: "wicketkeeper", BAT: "batter", BWL: "bowler", FLX: "flex player" }[slot.need] || slot.label;

      pickerHtml = `
        <div class="sq-modal-back" id="sqPickerBack" role="dialog" aria-modal="true" aria-labelledby="sqPickerTitle">
          <div class="sq-modal">
            <div class="sq-modal-head">
              <div>
                <div class="sq-modal-title" id="sqPickerTitle">Pick a ${posName}</div>
                <div class="sq-modal-sub">Cap left <span class="num ${remainingCap < 0 ? "down" : "up"}">${fmtPrice(remainingCap)}</span>&ensp;Doubles first</div>
              </div>
              <button type="button" class="icon-btn" id="sqPickerClose" aria-label="Close">${ic("x")}</button>
            </div>
            <input type="text" id="sqPickerSearch" class="sq-picker-inp" placeholder="Name or club" value="${esc(pickerQuery)}" autocomplete="off" spellcheck="false" />
            <div class="sq-picker-list">
              ${cands.map((p) => {
                const over = p.price > remainingCap;
                const av = p.avail;
                return `
                  <div class="sq-pick-row ${over || (av && av.unavailable_r1) ? "over" : ""}" data-pick-pid="${p.id}">
                    <div class="sq-pick-left">
                      ${teamBadgeHtml(p.team)}
                      <div>
                        <div class="sq-pick-name"><span>${esc(p.name)}</span><span class="pos">${esc(p.positions.join("/"))}</span>${av ? `<span class="avail-tag">${esc(av.tag)}</span>` : ""}</div>
                        <div class="sq-pick-sub">Owned <span class="num">${p.owned.toFixed(1)}%</span>&ensp;BE <span class="num">${p.beRound === null ? "&ndash;" : p.beRound}</span>&ensp;Proj <span class="num">${Math.round(p.projRound)}</span>${p.nextGames >= 2 ? `&ensp;<span style="color:var(--hi)"><span class="num">${p.nextGames}</span> matches</span>` : ""}</div>
                      </div>
                    </div>
                    <div class="sq-pick-right">
                      <span class="sq-pick-price ${over ? "down" : ""}">${fmtPrice(p.price)}</span>
                      <button type="button" class="btn sm primary" data-pick-add="${p.id}">Add</button>
                    </div>
                  </div>`;
              }).join("") || `<div class="empty-msg">No eligible players match.</div>`}
            </div>
          </div>
        </div>`;
    }

    const faces = new Map([...root.querySelectorAll(".sq-card [data-face]")].map(el=>[el.dataset.face,el]));
    const activeMode = root.querySelector(".mode-pick button:focus")?.id;
    root.innerHTML = `
      <div class="bbl-page">
        <div class="hero-bar">
          <div class="page-title-row"><h1 class="h1">My Squad</h1><span class="h1-cnt">${players.length}/17</span>
            <button id="sqHow">ⓘ How it works</button>
          </div>
          <div class="controls">
            <button type="button" class="btn" id="sqSendPhoneBtn">${ic("phone")}<span>Send to phone</span></button>
            <button type="button" class="btn" id="sqAddPlayers">${ic("plus")}<span>Add players</span></button>
            <button type="button" class="btn" id="sqImportBtn">${ic("upload")}<span>Import squad</span></button>
          </div>
        </div>
        ${tools.strip({live, frozen, players, squad:state.squad, bank:remainingCap, projTotal, projCash, droppedId, optimal})}
        ${tools.historyPanel(frozen)}
        <dialog class="sq-dialog" id="sqGuide">
          <form method="dialog"><button class="btn sm">Close</button></form>
          <h2>How your squad scores</h2>
          <p>Your best 11 of 12 field players score. Your captain doubles. If they miss every match, your vice-captain takes over.</p>
          <p>Projected shows the saved lineup and forecast at lockout. Live shows points so far, then an arrow to the expected finish. Dots mark matches played, in progress and still to come.</p>
          <p>History holds saved projections and recent changes on this device. Hover over a card or focus it to edit roles. Changes here only affect SC Lab.</p>
        </dialog>
        <div class="sq-layout">
          <section class="sq-field">
            <div class="sq-heading">On-field Starters (${fieldIds.length}/12)<span>Best 11 of 12 score Captain counts double</span></div>
            ${selectedSlotKey ? `<div class="sq-swap-banner"><span>Moving the <b>${SLOT_BY_KEY[selectedSlotKey].label}</b> slot. Pick a slot outlined in green.</span><button type="button" class="btn sm" id="sqCancelSwap">Cancel</button></div>` : ""}
            ${groups.map((g) => `
              <div class="sq-line">
                <div class="sq-line-head"><span class="sq-line-title">${g.title}</span></div>
                <div class="sq-grid cols-${g.slots.length === 1 ? "1" : "5"}">
                  ${g.slots.map((s) => renderSlotCard(s, false)).join("")}
                </div>
              </div>`).join("")}
          </section>

          <aside class="sq-side">
            <section class="sq-panel">
              <div class="sq-heading">Bench (${players.length-fieldIds.length}/5)<span>${frozen ? "E marks an emergency" : "Click E for emergencies"}</span></div>
              <div class="sq-bench">${BENCH_SLOTS.map((s) => renderSlotCard(s, true)).join("")}</div>
            </section>

            ${players.length ? tools.briefing(players,live,activeRound) : ""}
            <details class="sq-panel sq-loop">
              <summary>VC loophole</summary>
              <div class="sq-line-head"><span class="sq-line-title">VC loophole</span><span class="sq-line-cnt">Round ${activeRound}</span></div>
              <div class="loop-status ${vcEarlierThanCap ? "good" : "warn"}">
                ${!vcPlayer || !capPlayer
                  ? `<span class="k">Not set</span>Pick a captain and a vice-captain on the field to check their lock times.`
                  : vcEarlierThanCap
                    ? `<span class="k">Loophole open</span>Your VC <b>${esc(vcPlayer.name)}</b> locks ${esc(fmtDate(vcPlayer.nextLock))} <span class="num">${esc(fmtTime(vcPlayer.nextLock))}</span>, before your captain <b>${esc(capPlayer.name)}</b> (${esc(fmtDate(capPlayer.nextLock))}).`
                    : `<span class="k">No loophole yet</span>Your VC <b>${esc(vcPlayer.name)}</b> locks at the same time as, or after, your captain <b>${esc(capPlayer.name)}</b>. Move the VC to an earlier club.`}
              </div>
              ${earlyVcCandidates.length ? `
                <div class="loop-sub">Early-locking VC options</div>
                ${earlyVcCandidates.map((p) => `<button type="button" class="loop-row" data-sq-vc="${p.id}"><span>${esc(p.name)} <span class="dim-3" style="font-weight:400">${esc(p.team)}</span></span><span class="r"><span class="num">${p.nextGames}</span> ${p.nextGames === 1 ? "match" : "matches"}&ensp;${esc(fmtDate(p.nextLock))}</span></button>`).join("")}` : ""}
              <div class="loop-sub">Late or bye captain cover</div>
              ${loopDonuts.length
                ? loopDonuts.slice(0, 3).map((p) => `<div class="loop-row"><span>${esc(p.name)} <span class="dim-3" style="font-weight:400">${esc(p.team)}</span></span><span class="r">${p.nextGames === 0 ? "Bye" : `<span class="num">${fmtPrice(p.price)}</span>`}&ensp;${p.nextLock ? esc(fmtDate(p.nextLock)) : "Free"}</span></div>`).join("")
                : `<div class="loop-empty">A $39.5K to $45K bench player, or one on a bye, makes the loophole possible. BBL has no automatic emergencies, so set them by hand.</div>`}
            </details>
          </aside>
        </div>
      </div>
      ${pickerHtml}
    `;

    root.querySelectorAll(".sq-card [data-face]").forEach(el=>{
      const previous = faces.get(el.dataset.face);
      if (previous) el.replaceWith(previous);
    });
    if (activeMode) root.querySelector("#"+activeMode)?.focus({preventScroll:true});
    tools.bindSwitcher(root, () => {
      selectedSlotKey = pickerSlotKey = null;
      renderSquad();
    });
    if (frozen) {
      root.querySelectorAll(".controls button, .controls input, .controls select, .sq-card-actions button, .sq-rm-btn, .sq-side button:not([data-sq-inspect])").forEach(el => el.disabled = true);
      root.querySelectorAll("[data-sq-inspect]").forEach(btn => btn.onclick = () => openInspector(+btn.dataset.sqInspect));
      root.querySelectorAll("[data-sq-slot]").forEach(el => {
        el.removeAttribute("role");
        el.removeAttribute("tabindex");
        if (el.classList.contains("empty")) el.textContent = "Empty slot";
      });
      return;
    }

    root.querySelector("#sqAddPlayers").onclick = () => window.SCLAB.setNav("market");
    // bindings
    const slotClick = (el) => {
      const key = el.dataset.sqSlot;
      if (selectedSlotKey) {
        if (selectedSlotKey === key) { selectedSlotKey = null; renderSquad(); return; }
        if (canSwapSlots(selectedSlotKey, key)) {
          const tmp = state.squad.slots[selectedSlotKey];
          state.squad.slots[selectedSlotKey] = state.squad.slots[key];
          state.squad.slots[key] = tmp;
          if (!state.squad.slots[selectedSlotKey]) delete state.squad.slots[selectedSlotKey];
          if (!state.squad.slots[key]) delete state.squad.slots[key];
          // captain / VC only count on the field
          const fSet = new Set(FIELD_SLOTS.map((s) => state.squad.slots[s.key]).filter(Boolean));
          if (state.squad.captainId && !fSet.has(state.squad.captainId)) state.squad.captainId = null;
          if (state.squad.vcId && !fSet.has(state.squad.vcId)) state.squad.vcId = null;
          selectedSlotKey = null;
          saveState();
          renderSquad();
        }
        return;
      }
      if (!state.squad.slots[key]) openPicker(key);
    };
    root.querySelectorAll("[data-sq-slot]").forEach((el) => {
      el.addEventListener("click", (e) => {
        if (e.target.closest("button") || e.target.closest("[data-sq-inspect]")) return;
        slotClick(el);
      });
      el.addEventListener("keydown", (e) => {
        if ((e.key === "Enter" || e.key === " ") && e.target === el) { e.preventDefault(); slotClick(el); }
      });
    });
    root.querySelectorAll("[data-sq-swap]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const k = btn.dataset.sqSwap;
        selectedSlotKey = selectedSlotKey === k ? null : k;
        renderSquad();
      });
    });
    const cancelSwap = document.getElementById("sqCancelSwap");
    if (cancelSwap) cancelSwap.addEventListener("click", () => { selectedSlotKey = null; renderSquad(); });
    root.querySelectorAll("[data-sq-inspect]").forEach((el) => {
      el.addEventListener("click", (e) => { e.stopPropagation(); openInspector(Number(el.dataset.sqInspect)); });
    });
    root.querySelectorAll("[data-sq-cap]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const id = Number(btn.dataset.sqCap);
        state.squad.captainId = id;
        if (state.squad.vcId === id) state.squad.vcId = null;
        saveState();
        renderSquad();
      });
    });
    root.querySelectorAll("[data-sq-vc]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const id = Number(btn.dataset.sqVc);
        state.squad.vcId = id;
        if (state.squad.captainId === id) state.squad.captainId = null;
        saveState();
        renderSquad();
      });
    });
    root.querySelectorAll("[data-sq-emg]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const id = Number(btn.dataset.sqEmg);
        const grp = btn.dataset.sqGrp;
        if (state.squad.emergencies[id]) {
          delete state.squad.emergencies[id];
        } else {
          BENCH_SLOTS.forEach((s) => {
            const pid = state.squad.slots[s.key];
            if (s.group === grp && pid && state.squad.emergencies[pid]) delete state.squad.emergencies[pid];
          });
          if (Object.keys(state.squad.emergencies).length < 3) state.squad.emergencies[id] = true;
        }
        saveState();
        renderSquad();
      });
    });
    root.querySelectorAll("[data-sq-remove]").forEach((btn) => {
      btn.addEventListener("click", (e) => { e.stopPropagation(); removePlayerFromSquad(Number(btn.dataset.sqRemove)); });
    });
    const impBtn = document.getElementById("sqImportBtn");
    if (impBtn) impBtn.addEventListener("click", () => { if (window.SCLabImporter) window.SCLabImporter.open(); });
    const shareBtn = document.getElementById("sqSendPhoneBtn");
    if (shareBtn) shareBtn.addEventListener("click", () => { if (window.SCLabShare) window.SCLabShare.open(); });
    const optBtn = document.getElementById("sqOptimiseBtn");
    if (optBtn) optBtn.addEventListener("click", () => {
      const sqPlayers = getSquadPlayers();
      if (!optimum) return;
      const nextSlots = optimum.slots;
      state.squad.captainId = optimum.captainId;
      state.squad.vcId = optimum.vcId;
      state.squad.slots = nextSlots;

      // Also auto-set emergencies: highest-projected available bench player per group (1 WKP, 1 BAT, 1 BWL)
      const mapById = Object.fromEntries(sqPlayers.map((p) => [p.id, p]));
      const nextEmg = {};
      ["WKP", "BAT", "BWL"].forEach((grp) => {
        const cands = BENCH_SLOTS
          .filter((s) => s.group === grp && nextSlots[s.key] && mapById[nextSlots[s.key]])
          .map((s) => mapById[nextSlots[s.key]])
          .sort((a, b) => {
            const aOk = !(a.avail && a.avail.unavailable_r1) && a.nextGames > 0 ? 0 : 1;
            const bOk = !(b.avail && b.avail.unavailable_r1) && b.nextGames > 0 ? 0 : 1;
            return (aOk - bOk) || (b.projRound - a.projRound) || (b.price - a.price);
          });
        if (cands[0]) nextEmg[cands[0].id] = true;
      });
      state.squad.emergencies = nextEmg;

      selectedSlotKey = null;
      saveState();
      if (window.SCLAB.showToast) {
        const n = Object.keys(nextEmg).length;
        window.SCLAB.showToast(n ? `Field optimised, ${n} ${n === 1 ? "emergency" : "emergencies"} set` : "Field optimised");
      }
      renderSquad();
    });
    const clearBtn = document.getElementById("sqClearBtn");
    if (clearBtn) clearBtn.addEventListener("click", () => {
      if (!confirm("Clear the editable squad? Your locked projections will stay in History.")) return;
      state.squad = { ids: {}, slots: {}, captainId: null, vcId: null, emergencies: {} };
      selectedSlotKey = null;
      saveState();
      window.SCLAB.renderAll();
    });

    const back = document.getElementById("sqPickerBack");
    if (back) {
      back.addEventListener("click", (e) => { if (e.target === back) closePicker(); });
      document.getElementById("sqPickerClose").addEventListener("click", closePicker);
      const inp = document.getElementById("sqPickerSearch");
      inp.addEventListener("input", () => {
        pickerQuery = inp.value;
        const pos = inp.selectionStart;
        renderSquad();
        const ni = document.getElementById("sqPickerSearch");
        if (ni) { ni.focus(); ni.setSelectionRange(pos, pos); }
      });
      inp.addEventListener("keydown", (e) => { if (e.key === "Escape") closePicker(); });
      back.querySelectorAll("[data-pick-add]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const pid = Number(btn.dataset.pickAdd);
          const target = pickerSlotKey;
          pickerSlotKey = null;
          addPlayerToSquad(pid, target);
        });
      });
    }
  }

  window.SCLabSquad = {
    FIELD_SLOTS,
    BENCH_SLOTS,
    ALL_SLOTS,
    canFill,
    solveAssignment,
    isLegalAdd,
    render: renderSquad
  };
})();
