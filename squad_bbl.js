/* SCLab BBL — 17-Player Squad Builder (1 WKP / 5 BAT / 5 BWL / 1 FLX + 5 Bench) & VC Loophole Helper (squad_bbl.js) */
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
    const { data, state, esc, fmtPrice, fmtCash, teamBadgeHtml, openInspector, saveState, getSquadPlayers, addPlayerToSquad, removePlayerFromSquad } = window.SCLAB;
    if (!data) return;

    const cap = (data.rules && data.rules.salary_cap) || 2000000;
    const players = getSquadPlayers();
    const byId = Object.fromEntries(players.map((p) => [p.id, p]));

    // Ensure slots map is consistent with squadIds
    const solved = solveAssignment(players, state.squad.slots || {});
    state.squad.slots = solved.slots;

    // Clean up captain / VC / emergencies if player was removed
    if (state.squad.captainId && !byId[state.squad.captainId]) state.squad.captainId = null;
    if (state.squad.vcId && !byId[state.squad.vcId]) state.squad.vcId = null;
    const emg = state.squad.emergencies || {};
    Object.keys(emg).forEach((k) => { if (!byId[Number(k)]) delete emg[k]; });
    state.squad.emergencies = emg;

    // Auto-pick sensible C / VC if none set and on-field players exist
    const fieldIds = FIELD_SLOTS.map((s) => state.squad.slots[s.key]).filter(Boolean);
    const benchIds = BENCH_SLOTS.map((s) => state.squad.slots[s.key]).filter(Boolean);
    if (!state.squad.captainId && fieldIds.length) {
      const top = [...fieldIds].map((id) => byId[id]).sort((a, b) => b.projRound - a.projRound);
      state.squad.captainId = top[0] ? top[0].id : null;
      if (!state.squad.vcId && top[1]) state.squad.vcId = top[1].id;
    }

    const totalCost = players.reduce((s, p) => s + p.price, 0);
    const remainingCap = cap - totalCost;

    // Best 11 of 12 on-field scoring (lowest on-field score drops out; captain doubles!)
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
      const mult = p.id === state.squad.captainId ? 2 : 1;
      projTotal += p.projRound * mult;
    });
    const projCash = players.reduce((s, p) => s + p.projChange, 0);
    const dgrInSquad = players.filter((p) => p.nextGames >= 2).length;
    const activeRound = data.status.live_round ?? data.status.upcoming_round ?? 1;
    const rObj = (data.rounds || []).find((r) => r.round === activeRound) || data.rounds[0];

    // VC Loophole Analysis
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

    // Emergency rule: max 3 total, max 1 per bench position group (WKP / BAT / BWL)
    const emgCount = Object.keys(emg).length;
    const emgGroups = new Set();
    BENCH_SLOTS.forEach((s) => {
      const pid = state.squad.slots[s.key];
      if (pid && emg[pid]) emgGroups.add(s.group);
    });

    // Helper: can selectedSlotKey swap with targetSlotKey?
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
      const locked = p && p.nextLock && Date.now() >= new Date(p.nextLock).getTime();

      if (!p) {
        return `
          <div class="sq-card empty ${isSwappable ? "swappable" : ""}" data-sq-slot="${slot.key}">
            <div class="sq-empty-top">
              <span class="sq-pos-tag ${slot.group.toLowerCase()}">${slot.label}</span>
              <span class="sq-empty-hint">${isSwappable ? "Click to move here" : "+ Pick player"}</span>
            </div>
          </div>
        `;
      }

      const dgr = p.nextGames >= 2;
      const bye = p.nextGames === 0;
      return `
        <div class="sq-card ${isSel ? "selected" : ""} ${isSwappable ? "swappable" : ""} ${isCap ? "is-cap" : ""} ${isDrop ? "is-drop" : ""}" data-sq-slot="${slot.key}" data-sq-pid="${p.id}">
          ${isDrop ? `<div class="sq-drop-ribbon">Lowest · not counted (best 11 of 12)</div>` : ""}
          <div class="sq-card-top">
            <div class="sq-card-left">
              ${teamBadgeHtml(p.team, true)}
              <div class="sq-name-wrap">
                <div class="sq-name" data-sq-inspect="${p.id}">${esc(p.name)}</div>
                <div class="sq-meta">
                  <span>${esc(p.positions.join("/"))}</span>
                  <span>·</span>
                  <span class="mono">${fmtPrice(p.price)}</span>
                  ${dgr ? `<span class="mini-dgr">2G</span>` : bye ? `<span class="mini-bye">BYE</span>` : ""}
                  ${locked ? `<span class="mini-lock" title="Team locked">🔒</span>` : ""}
                </div>
              </div>
            </div>
            <div class="sq-card-right">
              <div class="sq-proj mono ${isCap ? "cap-num" : ""}">${Math.round(p.projRound * (isCap ? 2 : 1))}</div>
              <div class="sq-be mono muted-text">BE ${p.beRound === null ? "—" : p.beRound}</div>
            </div>
          </div>
          <div class="sq-card-actions">
            <div class="sq-badges">
              ${!isBench ? `
                <button type="button" class="sq-role-btn ${isCap ? "on-c" : ""}" data-sq-cap="${p.id}" title="Set Captain (2× score)">C</button>
                <button type="button" class="sq-role-btn ${isVc ? "on-vc" : ""}" data-sq-vc="${p.id}" title="Set Vice-Captain (2× if C doesn't play)">VC</button>
              ` : `
                <button type="button" class="sq-role-btn ${isEmg ? "on-e" : ""}" data-sq-emg="${p.id}" data-sq-grp="${slot.group}" title="Toggle Emergency (max 3 total, 1 per position)">E</button>
              `}
              <button type="button" class="sq-mini-btn" data-sq-swap="${slot.key}" title="Swap slot (supports DPP swings)">${isSel ? "Cancel" : "Swap"}</button>
            </div>
            <button type="button" class="sq-rm-btn" data-sq-remove="${p.id}" title="Remove from squad">×</button>
          </div>
        </div>
      `;
    }

    // Group field slots by line
    const groups = [
      { id: "WKP", title: "Wicketkeeper", count: "1", slots: FIELD_SLOTS.filter((s) => s.group === "WKP") },
      { id: "BAT", title: "Batters", count: "5", slots: FIELD_SLOTS.filter((s) => s.group === "BAT") },
      { id: "BWL", title: "Bowlers", count: "5", slots: FIELD_SLOTS.filter((s) => s.group === "BWL") },
      { id: "FLX", title: "Flex", count: "1 · Any position", slots: FIELD_SLOTS.filter((s) => s.group === "FLX") }
    ];

    // Picker modal HTML (if open)
    let pickerHtml = "";
    if (pickerSlotKey) {
      const slot = SLOT_BY_KEY[pickerSlotKey];
      const q = pickerQuery.trim().toLowerCase();
      const allComputed = window.SCLAB.getAllPlayers();
      const cands = allComputed
        .filter((p) => !byId[p.id] && canFill(p, slot.need))
        .filter((p) => !q || p.name.toLowerCase().includes(q) || p.team.toLowerCase().includes(q) || p.positions.join("/").toLowerCase().includes(q))
        .sort((a, b) => (b.nextGames - a.nextGames) || (b.projRound - a.projRound) || (b.owned - a.owned))
        .slice(0, 60);

      pickerHtml = `
        <div class="sq-modal-back" id="sqPickerBack">
          <div class="sq-modal">
            <div class="sq-modal-head">
              <div>
                <div class="sq-modal-title">Pick ${slot.label} Player</div>
                <div class="sq-modal-sub">Cap left: <span class="mono ${remainingCap < 0 ? "neg-text" : "pos-text"}">${fmtPrice(remainingCap)}</span> · Round ${activeRound} DGR players sorted first</div>
              </div>
              <button type="button" class="ghost-btn" id="sqPickerClose">Close</button>
            </div>
            <input type="text" id="sqPickerSearch" class="sq-picker-inp" placeholder="Search player name or club (e.g. Maxwell, SY6, BNE)..." value="${esc(pickerQuery)}" />
            <div class="sq-picker-list">
              ${cands.map((p) => {
                const over = p.price > remainingCap;
                return `
                  <div class="sq-pick-row ${over ? "over" : ""}" data-pick-pid="${p.id}">
                    <div class="sq-pick-left">
                      ${teamBadgeHtml(p.team, true)}
                      <div>
                        <div class="sq-pick-name">${esc(p.name)} ${p.dpp ? `<span class="dpp-tag">${esc(p.positions.join("/"))}</span>` : `<span class="muted-text" style="font-size:11px">${esc(p.positions[0])}</span>`}</div>
                        <div class="sq-pick-sub mono">Own ${p.owned.toFixed(1)}% · BE ${p.beRound === null ? "—" : p.beRound} · Proj ${Math.round(p.projRound)} ${p.nextGames >= 2 ? `<span class="mini-dgr">2G</span>` : ""}</div>
                      </div>
                    </div>
                    <div class="sq-pick-right">
                      <span class="mono ${over ? "neg-text" : ""}" style="font-weight:700">${fmtPrice(p.price)}</span>
                      <button type="button" class="primary-btn sm" data-pick-add="${p.id}">Add</button>
                    </div>
                  </div>
                `;
              }).join("") || `<div class="empty-msg">No matching eligible players.</div>`}
            </div>
          </div>
        </div>
      `;
    }

    root.innerHTML = `
      <div class="bbl-page">
        <div class="bbl-hero-bar">
          <div>
            <h1 class="bbl-h1">My Squad <span class="mono muted-text" style="font-size:16px;font-weight:500">${players.length}/17</span></h1>
            <p class="bbl-sub">12 on field (1 WKP · 5 BAT · 5 BWL · 1 FLX) · Best 11 count · Captain 2× · 5 Bench · $2.0M Salary Cap</p>
          </div>
          <div class="sq-head-actions">
            <button type="button" class="ghost-btn" id="sqAutoBuildBtn" title="Build a balanced sample Round 1 DGR squad under $2.0M">Auto-fill R1 DGR Squad</button>
            <button type="button" class="ghost-btn" id="sqOptimiseBtn" title="Place highest projected players on field &amp; optimise DPP slots">Optimise Field</button>
            ${players.length ? `<button type="button" class="ghost-btn danger-btn" id="sqClearBtn">Clear</button>` : ""}
          </div>
        </div>

        <div class="sq-summary-bar">
          <div class="sq-stat">
            <span class="sq-stat-l">Salary Remaining</span>
            <span class="sq-stat-v mono ${remainingCap < 0 ? "neg-text" : "pos-text"}">${fmtPrice(remainingCap)}</span>
            <span class="sq-stat-s">Used ${fmtPrice(totalCost)} / $2.00M</span>
          </div>
          <div class="sq-stat">
            <span class="sq-stat-l">R${activeRound} Projected (Best 11 + C)</span>
            <span class="sq-stat-v mono">${Math.round(projTotal)} <span class="v0-pill">SCLab v0</span></span>
            <span class="sq-stat-s">${fieldPlayers.length}/12 starters filled</span>
          </div>
          <div class="sq-stat">
            <span class="sq-stat-l">Proj Cash Gen (R${activeRound})</span>
            <span class="sq-stat-v mono ${projCash > 0 ? "pos-text" : projCash < 0 ? "neg-text" : ""}">${fmtCash(projCash)}</span>
            <span class="sq-stat-s">${dgrInSquad} Double-Game players</span>
          </div>
          <div class="sq-stat">
            <span class="sq-stat-l">Emergencies</span>
            <span class="sq-stat-v mono">${emgCount} / 3</span>
            <span class="sq-stat-s">Max 1 per pos · manual</span>
          </div>
        </div>

        <div class="sq-layout">
          <div class="sq-field-col">
            <div class="sq-pitch-board">
              ${selectedSlotKey ? `<div class="sq-swap-banner">Swapping <b>${SLOT_BY_KEY[selectedSlotKey].label}</b> — click any highlighted green slot to swap (DPP swings supported) <button type="button" class="ghost-btn sm" id="sqCancelSwap">Cancel</button></div>` : ""}
              ${groups.map((g) => `
                <div class="sq-line">
                  <div class="sq-line-head">
                    <span class="sq-pos-tag ${g.id.toLowerCase()}">${g.id}</span>
                    <span class="sq-line-title">${g.title}</span>
                    <span class="sq-line-cnt muted-text">${g.count}</span>
                  </div>
                  <div class="sq-grid cols-${g.slots.length === 1 ? "1" : g.slots.length === 5 ? "5" : "2"}">
                    ${g.slots.map((s) => renderSlotCard(s, false)).join("")}
                  </div>
                </div>
              `).join("")}
            </div>
          </div>

          <div class="sq-side-col">
            <div class="bbl-card">
              <div class="bbl-card-head">
                <div>
                  <div class="bbl-card-title">Bench (5)</div>
                  <div class="bbl-card-note">1 WKP · 2 BAT · 2 BWL · Click E for Emergencies</div>
                </div>
              </div>
              <div class="sq-bench-list">
                ${BENCH_SLOTS.map((s) => renderSlotCard(s, true)).join("")}
              </div>
            </div>

            <div class="bbl-card loop-card">
              <div class="bbl-card-head">
                <div>
                  <div class="bbl-card-title">VC Loophole Helper (R${activeRound})</div>
                  <div class="bbl-card-note">Rolling lockout: put VC on an early DGR gun, and C on a late non-playing donut if VC goes huge</div>
                </div>
              </div>
              <div class="loop-body">
                <div class="loop-status ${vcEarlierThanCap ? "good" : "warn"}">
                  ${!vcPlayer || !capPlayer
                    ? `Pick both a <b>Captain (C)</b> and <b>Vice-Captain (VC)</b> on your field to check lockout timing.`
                    : vcEarlierThanCap
                      ? `<b>Loophole window OPEN:</b> Your VC (<b>${esc(vcPlayer.name)}</b>, ${esc(vcPlayer.team)}) locks <b>${esc(fmtDate(vcPlayer.nextLock))} ${esc(fmtTime(vcPlayer.nextLock))}</b> — before your Captain (<b>${esc(capPlayer.name)}</b>, ${esc(capPlayer.team)} · ${esc(fmtDate(capPlayer.nextLock))} ${esc(fmtTime(capPlayer.nextLock))}).`
                      : `<b>No loophole yet:</b> Your VC (<b>${esc(vcPlayer.name)}</b>) locks at the same time or AFTER your Captain (<b>${esc(capPlayer.name)}</b>). Put VC on an earlier-locking team (e.g. MLR/PER Sat 12 Dec, or BNE/SY6 Tue 15 Dec).`}
                </div>

                ${earlyVcCandidates.length ? `
                  <div class="loop-sub-h">Top Early-Lockout VC Options in Your Squad</div>
                  <div class="loop-chips">
                    ${earlyVcCandidates.map((p) => `
                      <button type="button" class="loop-chip" data-sq-vc="${p.id}">
                        <span>${esc(p.name)} (${esc(p.team)})</span>
                        <span class="mono muted-text">${p.nextGames}G · ${esc(fmtDate(p.nextLock))}</span>
                      </button>
                    `).join("")}
                  </div>
                ` : ""}

                <div class="loop-sub-h">Bench Donut / Late-Lock Captain Candidates</div>
                ${loopDonuts.length ? `
                  <div class="loop-chips">
                    ${loopDonuts.slice(0, 3).map((p) => `
                      <div class="loop-chip static">
                        <span>${esc(p.name)} (${esc(p.team)})</span>
                        <span class="mono muted-text">${p.nextGames === 0 ? "BYE" : fmtPrice(p.price)} · ${p.nextLock ? esc(fmtDate(p.nextLock)) : "Free"}</span>
                      </div>
                    `).join("")}
                  </div>
                ` : `<div class="muted-text" style="font-size:12px">Add a $39.5K–$45K cheapie or Bye player on your bench to unlock the VC loophole (remember BBL has no auto-emergency — set your E manually!).</div>`}
              </div>
            </div>
          </div>
        </div>
      </div>
      ${pickerHtml}
    `;

    // Bindings
    root.querySelectorAll("[data-sq-slot]").forEach((el) => {
      el.addEventListener("click", (e) => {
        if (e.target.closest("button") || e.target.closest("[data-sq-inspect]")) return;
        const key = el.dataset.sqSlot;
        if (selectedSlotKey) {
          if (selectedSlotKey === key) { selectedSlotKey = null; renderSquad(); return; }
          if (canSwapSlots(selectedSlotKey, key)) {
            const tmp = state.squad.slots[selectedSlotKey];
            state.squad.slots[selectedSlotKey] = state.squad.slots[key];
            state.squad.slots[key] = tmp;
            if (!state.squad.slots[selectedSlotKey]) delete state.squad.slots[selectedSlotKey];
            if (!state.squad.slots[key]) delete state.squad.slots[key];
            // If captain/vc moved to bench, clear role? Keep allowed only on field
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
      el.addEventListener("click", (e) => {
        e.stopPropagation();
        openInspector(Number(el.dataset.sqInspect));
      });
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
          // Enforce max 1 emergency per position group + max 3 total
          BENCH_SLOTS.forEach((s) => {
            const pid = state.squad.slots[s.key];
            if (s.group === grp && pid && state.squad.emergencies[pid]) delete state.squad.emergencies[pid];
          });
          if (Object.keys(state.squad.emergencies).length < 3) {
            state.squad.emergencies[id] = true;
          }
        }
        saveState();
        renderSquad();
      });
    });

    root.querySelectorAll("[data-sq-remove]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        removePlayerFromSquad(Number(btn.dataset.sqRemove));
      });
    });

    const autoBtn = document.getElementById("sqAutoBuildBtn");
    if (autoBtn) autoBtn.addEventListener("click", () => autoBuildSampleSquad());

    const optBtn = document.getElementById("sqOptimiseBtn");
    if (optBtn) optBtn.addEventListener("click", () => {
      const res = solveAssignment(getSquadPlayers(), {});
      state.squad.slots = res.slots;
      selectedSlotKey = null;
      saveState();
      renderSquad();
    });

    const clearBtn = document.getElementById("sqClearBtn");
    if (clearBtn) clearBtn.addEventListener("click", () => {
      state.squad = { ids: {}, slots: {}, captainId: null, vcId: null, emergencies: {} };
      selectedSlotKey = null;
      saveState();
      window.SCLAB.renderAll();
    });

    // Picker modal bindings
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

  // Smart greedy sample Round 1 DGR squad builder under $2.0M cap (17 players, 2 WKP / 7 BAT / 7 BWL / 1 FLX)
  function autoBuildSampleSquad() {
    const { data, state, getAllPlayers, saveState, renderAll } = window.SCLAB;
    const cap = (data.rules && data.rules.salary_cap) || 2000000;
    const pool = getAllPlayers();
    const chosen = [];
    const used = new Set();
    const minPrice = (data.pricing && data.pricing.min_price) || 39500;

    // Pick 12 strong on-field players prioritizing R1 DGR value, then 5 cheap bench cash/loophole slots
    const targetSlots = [
      ...BENCH_SLOTS.map((s) => ({ ...s, cheap: true })),
      ...FIELD_SLOTS.map((s) => ({ ...s, cheap: false }))
    ];
    const slotsMap = {};
    let spent = 0;

    // First reserve cheap bench players (including $42K-$70K rookies/DGR bench)
    for (const s of BENCH_SLOTS) {
      const cands = pool
        .filter((p) => !used.has(p.id) && canFill(p, s.need))
        .sort((a, b) => (a.price - b.price) || (b.nextGames - a.nextGames) || (b.projRound - a.projRound));
      const pick = cands[0];
      if (pick) {
        chosen.push(pick);
        used.add(pick.id);
        slotsMap[s.key] = pick.id;
        spent += pick.price;
      }
    }

    // Then fill 12 on-field slots staying within cap
    for (let idx = 0; idx < FIELD_SLOTS.length; idx++) {
      const s = FIELD_SLOTS[idx];
      const slotsLeftAfter = FIELD_SLOTS.length - 1 - idx;
      const maxAllowed = cap - spent - slotsLeftAfter * 65000;
      const cands = pool
        .filter((p) => !used.has(p.id) && canFill(p, s.need) && p.price <= maxAllowed)
        .sort((a, b) => {
          const sa = a.projRound + (a.nextGames >= 2 ? 25 : 0) + a.owned * 0.4;
          const sb = b.projRound + (b.nextGames >= 2 ? 25 : 0) + b.owned * 0.4;
          return sb - sa;
        });
      const fallback = pool.filter((p) => !used.has(p.id) && canFill(p, s.need)).sort((a, b) => a.price - b.price);
      const pick = cands[0] || fallback[0];
      if (pick) {
        chosen.push(pick);
        used.add(pick.id);
        slotsMap[s.key] = pick.id;
        spent += pick.price;
      }
    }

    const idsObj = {};
    chosen.forEach((p) => { idsObj[p.id] = true; });
    const fieldOrdered = FIELD_SLOTS.map((s) => chosen.find((p) => p.id === slotsMap[s.key])).filter(Boolean).sort((a, b) => b.projRound - a.projRound);
    // Pick earliest-locking DGR gun as VC and later-locking gun as C for a working loophole demo!
    const dgrField = fieldOrdered.filter((p) => p.nextGames >= 2);
    const byLock = [...(dgrField.length >= 2 ? dgrField : fieldOrdered)].sort((a, b) => new Date(a.nextLock || 0) - new Date(b.nextLock || 0));
    const vc = byLock[0] || fieldOrdered[1] || null;
    const capP = fieldOrdered.find((p) => p.id !== (vc && vc.id) && new Date(p.nextLock || 0) > new Date((vc && vc.nextLock) || 0)) || fieldOrdered[0] || null;

    state.squad = {
      ids: idsObj,
      slots: slotsMap,
      captainId: capP ? capP.id : null,
      vcId: vc ? vc.id : null,
      emergencies: {}
    };
    saveState();
    renderAll();
  }

  window.SCLabSquad = {
    FIELD_SLOTS,
    BENCH_SLOTS,
    ALL_SLOTS,
    canFill,
    solveAssignment,
    isLegalAdd,
    render: renderSquad,
    autoBuildSampleSquad
  };
})();
