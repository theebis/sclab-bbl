/* SCLab BBL — Captain & VC Picks Strip (captains_bbl.js)
   Monte Carlo simulation from SCLab v1 80% score ranges, respecting rolling lockout order and excluding TEST/OUT players. */
(function () {
  "use strict";

  let scope = "everyone"; // "everyone" | "mine"
  let collapsed = false;

  // Deterministic Box-Muller PRNG so captain odds don't jitter on every re-render
  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function simulateTopOdds(candidates, draws = 1500) {
    if (!candidates.length) return [];
    const rand = mulberry32(20261212 + candidates.length * 97);
    const wins = new Array(candidates.length).fill(0);
    // T20 scores are right-skewed; approximate with asymmetric normal around projRound using lo/hi 80% bounds (z = 1.2816)
    const params = candidates.map((p) => {
      const m = Number(p.projRound) || 0;
      const sdLo = p.projLo != null ? Math.max(8, (m - p.projLo) / 1.2816) : Math.max(12, m * 0.35);
      const sdHi = p.projHi != null ? Math.max(10, (p.projHi - m) / 1.2816) : Math.max(15, m * 0.45);
      return { m, sdLo, sdHi };
    });

    for (let d = 0; d < draws; d++) {
      let bestI = 0, bestV = -1e9;
      for (let i = 0; i < params.length; i++) {
        const u1 = Math.max(1e-7, rand()), u2 = rand();
        const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
        const pr = params[i];
        const v = pr.m + z * (z < 0 ? pr.sdLo : pr.sdHi);
        if (v > bestV) { bestV = v; bestI = i; }
      }
      wins[bestI]++;
    }

    return candidates.map((p, i) => ({ p, pct: Math.round((wins[i] / draws) * 100) }));
  }

  function reasonLine(p, isEarlyVc) {
    const parts = [];
    if (p.nextGames >= 2) parts.push("Double Game Round");
    if (p.role === "allrounder" || (p.positions.includes("BAT") && p.positions.includes("BWL"))) parts.push("All-rounder floor");
    else if (p.role === "bowler") parts.push("Bowler consistency");
    else if (p.role === "keeper") parts.push("Keeper + bat upside");
    if (isEarlyVc && p.nextLock && window.SCLabSchedule) {
      parts.push(`Early VC · ${window.SCLabSchedule.fmtDateShort(p.nextLock)}`);
    } else if (p.projLo != null && p.projHi != null) {
      parts.push(`80% range ${Math.round(p.projLo)}–${Math.round(p.projHi)}`);
    }
    return parts.slice(0, 2).join(" · ") || `Proj ${Math.round(p.projRound)} pts`;
  }

  function renderCaptains() {
    const host = document.getElementById("captainsStripHost");
    if (!host || !window.SCLAB || !window.SCLAB.data) return;
    const { data, state, esc, teamBadgeHtml, getAllPlayers, getSquadPlayers, openInspector, saveState, renderAll } = window.SCLAB;

    const sq = getSquadPlayers();
    if (scope === "mine" && sq.length < 2) scope = "everyone";

    const pool = (scope === "mine" ? sq : getAllPlayers())
      .filter((p) => p.nextGames > 0 && !(p.avail && p.avail.unavailable_r1))
      .sort((a, b) => b.projRound - a.projRound)
      .slice(0, 12);

    const activeRound = data.status.live_round ?? data.status.upcoming_round ?? 1;
    const ranked = simulateTopOdds(pool).sort((a, b) => (b.pct - a.pct) || (b.p.projRound - a.p.projRound));
    const top3 = ranked.slice(0, 3);

    // Also identify best early-lockout DGR VC from the pool
    const earlyVc = [...pool]
      .filter((p) => p.nextGames >= 2 && p.nextLock)
      .sort((a, b) => (new Date(a.nextLock) - new Date(b.nextLock)) || (b.projRound - a.projRound))[0] || null;

    const roleBadges = [
      { code: "C", cls: "c", label: "Captain" },
      { code: "VC", cls: "vc", label: "Vice-Captain" },
      { code: "3rd", cls: "rd", label: "3rd Option" }
    ];

    host.innerHTML = `
      <div class="cap-strip">
        <div class="cap-head">
          <div class="cap-head-l">
            <span class="cap-title">Round ${activeRound} Captain &amp; VC Picks</span>
            <span class="cap-sub">Best projected scorers (TEST &amp; OUT excluded) · % = simulated chance of top score</span>
          </div>
          <div class="cap-head-r">
            ${sq.length >= 2 ? `
              <div class="seg">
                <button type="button" class="seg-btn ${scope === "mine" ? "active" : ""}" data-cap-scope="mine">My squad</button>
                <button type="button" class="seg-btn ${scope === "everyone" ? "active" : ""}" data-cap-scope="everyone">Everyone</button>
              </div>
            ` : ""}
            ${scope === "mine" && top3.length >= 2 ? `<button type="button" class="ghost-btn sm" id="capUseBothBtn">Use C &amp; VC</button>` : ""}
            <button type="button" class="ghost-btn sm" id="capToggleBtn">${collapsed ? "Show" : "Hide"}</button>
          </div>
        </div>
        ${!collapsed ? `
          <div class="cap-cards">
            ${top3.map((item, idx) => {
              const p = item.p;
              const rb = roleBadges[idx];
              const isEarly = earlyVc && p.id === earlyVc.id;
              return `
                <div class="cap-card" data-cap-pid="${p.id}">
                  <div class="cap-card-l">
                    <span class="cap-badge ${rb.cls}">${rb.code}</span>
                    ${teamBadgeHtml(p.team, true)}
                    <div class="cap-info">
                      <div class="cap-name">${esc(p.name)} ${p.nextGames >= 2 ? `<span class="mini-dgr">2G</span>` : ""}</div>
                      <div class="cap-why">${esc(reasonLine(p, isEarly))}</div>
                    </div>
                  </div>
                  <div class="cap-card-r">
                    <div class="cap-pct mono">${item.pct}%</div>
                    <div class="cap-proj mono muted-text">proj ${Math.round(p.projRound)}</div>
                  </div>
                </div>
              `;
            }).join("")}
          </div>
        ` : ""}
      </div>
    `;

    host.querySelectorAll("[data-cap-scope]").forEach((b) => {
      b.addEventListener("click", () => { scope = b.dataset.capScope; renderCaptains(); });
    });
    const tog = document.getElementById("capToggleBtn");
    if (tog) tog.addEventListener("click", () => { collapsed = !collapsed; renderCaptains(); });

    const useBoth = document.getElementById("capUseBothBtn");
    if (useBoth && top3.length >= 2) {
      useBoth.addEventListener("click", () => {
        // Put the earlier-locking of the top 2 as VC for loophole leverage, and the later one as C
        const a = top3[0].p, b = top3[1].p;
        const ta = a.nextLock ? new Date(a.nextLock).getTime() : Infinity;
        const tb = b.nextLock ? new Date(b.nextLock).getTime() : Infinity;
        if (ta < tb) { state.squad.vcId = a.id; state.squad.captainId = b.id; }
        else { state.squad.captainId = a.id; state.squad.vcId = b.id; }
        saveState();
        renderAll();
      });
    }

    host.querySelectorAll("[data-cap-pid]").forEach((el) => {
      el.addEventListener("click", () => openInspector(Number(el.dataset.capPid)));
    });
  }

  window.SCLabCaptains = { render: renderCaptains };
})();
