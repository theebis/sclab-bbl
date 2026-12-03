/* SC Lab BBL: "Who to captain" plate above the Market (captains_bbl.js)
   Monte Carlo from SCLab v1 likely ranges (80%), Test/Out players left out. The plate is the one
   Night grain field on the Market and stays Night in Paper mode too. */
(function () {
  "use strict";

  let scope = "everyone"; // "everyone" | "mine"
  let collapsed = false;
  try { collapsed = localStorage.getItem("sclab_cap_collapsed") === "1"; } catch (e) { /* ignore */ }

  // Deterministic PRNG so the odds don't jitter on every re-render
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
    // T20 scores are right-skewed: asymmetric normal around the projection from the 80% range (z = 1.2816)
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

  function reasonTitle(p, isEarlyVc) {
    const parts = [];
    if (p.nextGames >= 2) parts.push("Two matches this round");
    if (p.role === "allrounder" || (p.positions.includes("BAT") && p.positions.includes("BWL"))) parts.push("all-rounder floor");
    else if (p.role === "bowler") parts.push("steady bowler");
    else if (p.role === "keeper" || p.role === "wk") parts.push("keeper with batting upside");
    if (isEarlyVc && p.nextLock && window.SCLabSchedule) parts.push(`locks early (${window.SCLabSchedule.fmtDateShort(p.nextLock)}), a good VC`);
    if (p.projLo != null && p.projHi != null) parts.push(`likely ${Math.round(p.projLo)} to ${Math.round(p.projHi)}`);
    return parts.join(", ");
  }

  function renderCaptains() {
    const host = document.getElementById("captainsStripHost");
    if (!host || !window.SCLAB || !window.SCLAB.data) return;
    const { data, state, esc, fmtPrice, teamLogo, getAllPlayers, getSquadPlayers, openInspector, saveState, renderAll, lockText, paintSurfaces } = window.SCLAB;

    const sq = getSquadPlayers();
    if (scope === "mine" && sq.length < 2) scope = "everyone";

    const pool = (scope === "mine" ? sq : getAllPlayers())
      .filter((p) => p.nextGames > 0 && !(p.avail && p.avail.unavailable_r1))
      .sort((a, b) => b.projRound - a.projRound)
      .slice(0, 12);

    const activeRound = data.status.live_round ?? data.status.upcoming_round ?? 1;
    const rObj = (data.rounds || []).find((r) => r.round === activeRound) || (data.rounds || [])[0] || {};
    const ranked = simulateTopOdds(pool).sort((a, b) => (b.pct - a.pct) || (b.p.projRound - a.p.projRound));
    const top3 = ranked.slice(0, 3);
    const earlyVc = [...pool]
      .filter((p) => p.nextGames >= 2 && p.nextLock)
      .sort((a, b) => (new Date(a.nextLock) - new Date(b.nextLock)) || (b.projRound - a.projRound))[0] || null;

    const cap = (data.rules && data.rules.salary_cap) || 2000000;
    const capLeft = cap - sq.reduce((s, p) => s + p.price, 0);
    const lt = lockText();
    const roles = ["Captain", "Vice-captain", "Third pick"];

    const scopeCtl = sq.length >= 2 ? `<span class="plate-scope" role="group" aria-label="Pick from">
        <button type="button" class="txt-btn ${scope === "everyone" ? "on" : ""}" data-cap-scope="everyone" aria-pressed="${scope === "everyone"}">Everyone</button>
        <button type="button" class="txt-btn ${scope === "mine" ? "on" : ""}" data-cap-scope="mine" aria-pressed="${scope === "mine"}">My squad</button>
      </span>` : "";
    const useCtl = scope === "mine" && top3.length >= 2 ? `<button type="button" class="txt-btn" id="capUseBothBtn" title="Earlier-locking pick becomes VC (loophole cover)">Use as C and VC</button>` : "";
    const toggle = `<button type="button" class="txt-btn" id="capToggleBtn" aria-expanded="${!collapsed}">${collapsed ? "Show" : "Hide"}</button>`;

    if (collapsed) {
      host.innerHTML = `<section class="plate is-collapsed" aria-label="Who to captain">
        <span class="pc-title">Who to captain</span>
        <div class="pc-picks">${top3.map((it, i) => `<span class="pc-pick" data-cap-pid="${it.p.id}"><span class="r">${roles[i]}</span>${esc(it.p.name)}<span class="num">${it.pct}%</span></span>`).join("")}</div>
        ${toggle}
      </section>`;
    } else {
      const meta = (p) => {
        const logo = teamLogo(p.team);
        return `${logo ? `<img src="${esc(logo)}" alt="" />` : ""}<span>${esc(p.team)}</span><span class="gap"></span><span>${esc(p.positions.join("/"))}</span><span class="gap"></span><span><span class="num">${p.nextGames}</span> ${p.nextGames === 1 ? "match" : "matches"}</span>`;
      };
      host.innerHTML = `<section class="plate" aria-label="Who to captain">
        <div class="plate-col plate-lead">
          <div class="plate-top">${scopeCtl}${useCtl}${toggle}</div>
          <div class="plate-k">Round ${activeRound}</div>
          <h2 class="plate-title">Who to captain</h2>
          <div class="ledger">
            <div class="lg-row"><span class="lg-k">Locks in</span><span class="lg-v">${esc(lt.value)}</span></div>
            <div class="lg-row"><span class="lg-k">Doubles</span><span class="lg-codes">${(rObj.dgr || []).length ? rObj.dgr.map(esc).join(" ") : "None"}</span></div>
            <div class="lg-row"><span class="lg-k">Cap left</span><span class="lg-v ${capLeft >= 0 ? "up" : ""}">${fmtPrice(capLeft)}</span></div>
          </div>
        </div>
        ${top3.map((it, i) => {
          const capTip = `<div class="tip-h">${esc(it.p.name)}</div><div class="tip-row"><span>Top-score chance</span><b>${it.pct}%</b></div><div class="tip-row"><span>Round ${activeRound} proj</span><b>${Math.round(it.p.projRound)}</b></div><div class="tip-dim">${esc(reasonTitle(it.p, earlyVc && earlyVc.id === it.p.id))}</div>`;
          return `
          <div class="plate-col spec" data-cap-pid="${it.p.id}" role="button" tabindex="0" data-tip="${esc(capTip)}">
            <div class="plate-k">${roles[i]}</div>
            <div class="spec-who">${esc(it.p.name)}</div>
            <div class="spec-meta">${meta(it.p)}</div>
            <div class="spec-fig">${it.pct}<small>%</small></div>
            <div class="spec-sub"><span class="spec-sub-long">Chance of the top score. </span>Projected <span class="num">${Math.round(it.p.projRound)}</span>.</div>
          </div>`;
        }).join("")}
      </section>`;
    }

    host.querySelectorAll("[data-cap-scope]").forEach((b) => {
      b.addEventListener("click", (e) => { e.stopPropagation(); scope = b.dataset.capScope; renderCaptains(); paintSurfaces(); });
    });
    const tog = document.getElementById("capToggleBtn");
    if (tog) tog.addEventListener("click", (e) => {
      e.stopPropagation();
      collapsed = !collapsed;
      try { localStorage.setItem("sclab_cap_collapsed", collapsed ? "1" : "0"); } catch (err) { /* ignore */ }
      renderCaptains();
      paintSurfaces();
    });
    const useBoth = document.getElementById("capUseBothBtn");
    if (useBoth && top3.length >= 2) {
      useBoth.addEventListener("click", (e) => {
        e.stopPropagation();
        // the earlier-locking of the top two is VC, so a big VC score can be kept (loophole)
        const a = top3[0].p, b = top3[1].p;
        const ta = a.nextLock ? new Date(a.nextLock).getTime() : Infinity;
        const tb = b.nextLock ? new Date(b.nextLock).getTime() : Infinity;
        if (ta < tb) { state.squad.vcId = a.id; state.squad.captainId = b.id; }
        else { state.squad.captainId = a.id; state.squad.vcId = b.id; }
        saveState();
        if (window.SCLAB.showToast) window.SCLAB.showToast("Captain and vice-captain set");
        renderAll();
      });
    }
    host.querySelectorAll("[data-cap-pid]").forEach((el) => {
      el.addEventListener("click", () => openInspector(Number(el.dataset.capPid)));
      el.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openInspector(Number(el.dataset.capPid)); } });
    });
    // the plate is rebuilt on every Market render: give the new element its grain field again
    if (paintSurfaces) paintSurfaces();
  }

  window.SCLabCaptains = { render: renderCaptains, simulateTopOdds };
})();
