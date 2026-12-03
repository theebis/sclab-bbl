/* SCLab BBL — DGR & Bye Schedule Planner + Round Lockout Timeline (schedule_bbl.js) */
(function () {
  "use strict";

  const TEAM_COLORS = {
    ADL: "#5086ce",
    BNE: "#14c9e1",
    HOB: "#a11eb3",
    MLR: "#d51515",
    MLS: "#10d55c",
    PER: "#ef660b",
    SY6: "#d917a5",
    SYT: "#9ada10"
  };

  function fmtDateShort(iso) {
    if (!iso) return "TBA";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "TBA";
    return d.toLocaleDateString("en-AU", { weekday: "short", day: "numeric", month: "short", timeZone: "Australia/Sydney" });
  }

  function fmtTimeSyd(iso) {
    if (!iso) return "";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    return d.toLocaleTimeString("en-AU", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Australia/Sydney" }).replace(" ", "").toUpperCase();
  }

  function fmtCountdown(iso) {
    if (!iso) return "";
    const ms = new Date(iso).getTime() - Date.now();
    if (ms <= 0) return "LOCKED";
    const mins = Math.floor(ms / 60000);
    const days = Math.floor(mins / 1440);
    const hrs = Math.floor((mins % 1440) / 60);
    const m = mins % 60;
    if (days > 0) return `${days}d ${hrs}h`;
    if (hrs > 0) return `${hrs}h ${m}m`;
    return `${m}m`;
  }

  function fmtRoundSpan(r) {
    if (!r || !r.start) return "";
    const s = new Date(r.start);
    const e = r.end ? new Date(r.end) : s;
    const sM = s.toLocaleDateString("en-AU", { month: "short", timeZone: "Australia/Sydney" });
    const eM = e.toLocaleDateString("en-AU", { month: "short", timeZone: "Australia/Sydney" });
    const sD = Number(s.toLocaleDateString("en-AU", { day: "numeric", timeZone: "Australia/Sydney" }));
    const eD = Number(e.toLocaleDateString("en-AU", { day: "numeric", timeZone: "Australia/Sydney" }));
    return sM === eM ? `${sD}–${eD} ${sM}` : `${sD} ${sM}–${eD} ${eM}`;
  }

  let selectedRound = null;

  function renderSchedule() {
    const root = document.getElementById("scheduleViewRoot");
    if (!root || !window.SCLAB) return;
    const { data, state, esc, teamBadgeHtml, getSquadPlayers, filterByTeam } = window.SCLAB;
    if (!data || !data.rounds) return;

    const rounds = data.rounds;
    const activeRound = data.status.live_round ?? data.status.upcoming_round ?? 1;
    if (selectedRound === null) selectedRound = activeRound;
    const teams = Object.keys(data.teams || {}).sort();
    const squad = getSquadPlayers();
    const squadByTeam = {};
    teams.forEach((t) => { squadByTeam[t] = 0; });
    squad.forEach((p) => { squadByTeam[p.team] = (squadByTeam[p.team] || 0) + 1; });

    // Summary KPIs for the active round
    const rObj = rounds.find((r) => r.round === selectedRound) || rounds[0];
    const dgrTeams = (rObj && rObj.dgr) || [];
    const byeTeams = (rObj && rObj.byes) || [];
    const squadDgr = squad.filter((p) => dgrTeams.includes(p.team)).length;
    const squadBye = squad.filter((p) => byeTeams.includes(p.team)).length;

    // Next-3-round match counts for each team starting at selectedRound
    const rSlice = rounds.filter((r) => r.round >= selectedRound && r.round < selectedRound + 3);
    const next3 = (t) => rSlice.reduce((s, r) => s + ((r.team_games && r.team_games[t]) || 0), 0);

    // Sort teams: most games in selectedRound first, then next 3 rounds, then alpha
    const sortedTeams = [...teams].sort((a, b) => {
      const ga = (rObj.team_games && rObj.team_games[a]) || 0;
      const gb = (rObj.team_games && rObj.team_games[b]) || 0;
      if (gb !== ga) return gb - ga;
      const n3 = next3(b) - next3(a);
      if (n3 !== 0) return n3;
      return a.localeCompare(b);
    });

    // Squad totals per round across all 9 rounds
    const squadGamesPerRound = rounds.map((r) => ({
      round: r.round,
      dgrCount: squad.filter((p) => (r.team_games[p.team] || 0) >= 2).length,
      byeCount: squad.filter((p) => (r.team_games[p.team] || 0) === 0).length,
      totalMatches: squad.reduce((s, p) => s + (r.team_games[p.team] || 0), 0)
    }));

    // Fixtures for selectedRound
    const rFixtures = (data.fixtures || []).filter((f) => f.round === selectedRound);

    root.innerHTML = `
      <div class="bbl-page">
        <div class="bbl-hero-bar">
          <div>
            <h1 class="bbl-h1">DGR &amp; Bye Planner</h1>
            <p class="bbl-sub">Every Double-Game Round, Bye, and rolling lockout across all 9 scoring rounds of ${esc(data.competition)}. Click any club to filter the Market.</p>
          </div>
          <div class="bbl-kpi-strip">
            <div class="bbl-kpi">
              <span class="bbl-kpi-l">R${rObj.round} Doubles</span>
              <span class="bbl-kpi-v pos-text">${dgrTeams.length ? dgrTeams.join(" · ") : "None"}</span>
            </div>
            <div class="bbl-kpi">
              <span class="bbl-kpi-l">R${rObj.round} Byes</span>
              <span class="bbl-kpi-v ${byeTeams.length ? "neg-text" : "muted-text"}">${byeTeams.length ? byeTeams.join(" · ") : "None"}</span>
            </div>
            <div class="bbl-kpi">
              <span class="bbl-kpi-l">Your Squad (R${rObj.round})</span>
              <span class="bbl-kpi-v">${squad.length ? `<span class="pos-text">${squadDgr} DGR</span>${squadBye ? ` · <span class="neg-text">${squadBye} BYE</span>` : ""}` : `<span class="muted-text">0 / 17 picked</span>`}</span>
            </div>
          </div>
        </div>

        <div class="bbl-card">
          <div class="bbl-card-head">
            <div>
              <div class="bbl-card-title">8-Team × 9-Round Schedule Matrix</div>
              <div class="bbl-card-note">Green = Double-Game Round (2× price swing) · Red = Bye (0 pts, price holds) · Click a round header to inspect its lockouts</div>
            </div>
            <div class="bbl-legend">
              <span class="sched-pill dgr">2G DGR</span>
              <span class="sched-pill sgl">1G</span>
              <span class="sched-pill bye">BYE</span>
            </div>
          </div>

          <div class="matrix-wrap">
            <table class="matrix-table">
              <thead>
                <tr>
                  <th class="m-team-col">Club</th>
                  <th class="m-num">In Squad</th>
                  ${rounds.map((r) => `
                    <th class="m-rd ${r.round === selectedRound ? "sel" : ""}" data-sch-round="${r.round}" title="Click to inspect Round ${r.round} fixtures &amp; lockouts">
                      <div class="m-rd-n">R${r.round}</div>
                      <div class="m-rd-d">${esc(fmtRoundSpan(r))}</div>
                    </th>
                  `).join("")}
                  <th class="m-num">Next 3R</th>
                </tr>
              </thead>
              <tbody>
                ${sortedTeams.map((code) => {
                  const t = data.teams[code];
                  const col = (t && t.espn && t.espn.color) || TEAM_COLORS[code] || "#6366f1";
                  const logo = t && t.espn && t.espn.logo;
                  const mine = squadByTeam[code] || 0;
                  return `
                    <tr class="m-row" data-sch-team="${esc(code)}">
                      <td class="m-team-cell">
                        <span class="m-team-dot" style="background:${esc(col)}"></span>
                        ${logo ? `<img class="m-team-logo" src="${esc(logo)}" alt="" loading="lazy" />` : ""}
                        <div>
                          <div class="m-team-code">${esc(code)}</div>
                          <div class="m-team-name">${esc(t ? t.name : code)}</div>
                        </div>
                      </td>
                      <td class="m-num mono">${mine ? `<span class="sq-count-pill">${mine}</span>` : `<span class="dim-text">—</span>`}</td>
                      ${rounds.map((r) => {
                        const g = (r.team_games && r.team_games[code]) || 0;
                        const cls = g >= 2 ? "dgr" : g === 0 ? "bye" : "sgl";
                        const label = g >= 2 ? "2G" : g === 0 ? "BYE" : "1";
                        const warn = g === 0 && mine > 0;
                        return `<td class="m-cell ${r.round === selectedRound ? "sel" : ""}" data-sch-round="${r.round}">
                          <span class="sched-pill ${cls}${warn ? " warn-ring" : ""}" title="${esc(t ? t.name : code)} · Round ${r.round}: ${g === 0 ? "BYE" : g + " match" + (g > 1 ? "es" : "")}${warn ? ` (${mine} in your squad!)` : ""}">${label}</span>
                        </td>`;
                      }).join("")}
                      <td class="m-num mono ${next3(code) >= 5 ? "pos-text" : ""}" style="font-weight:700">${next3(code)}G</td>
                    </tr>
                  `;
                }).join("")}
              </tbody>
              ${squad.length ? `
                <tfoot>
                  <tr class="m-foot">
                    <td colspan="2" class="m-foot-l">Your Squad Coverage (${squad.length}/17)</td>
                    ${squadGamesPerRound.map((x) => `
                      <td class="m-cell ${x.round === selectedRound ? "sel" : ""}">
                        <div class="m-foot-dgr ${x.dgrCount ? "pos-text" : "dim-text"}">${x.dgrCount} DGR</div>
                        ${x.byeCount ? `<div class="m-foot-bye neg-text">${x.byeCount} BYE</div>` : `<div class="m-foot-tot muted-text">${x.totalMatches}G</div>`}
                      </td>
                    `).join("")}
                    <td class="m-num mono muted-text">—</td>
                  </tr>
                </tfoot>
              ` : ""}
            </table>
          </div>
        </div>

        <div class="bbl-split-grid">
          <div class="bbl-card">
            <div class="bbl-card-head">
              <div>
                <div class="bbl-card-title">Round ${rObj.round} Fixtures &amp; Lockout Order</div>
                <div class="bbl-card-note">All times Sydney (AEDT) · Rolling lockout: each player locks when his team's first match begins</div>
              </div>
              <div class="rd-pills">
                ${rounds.map((r) => `<button type="button" class="rd-pill ${r.round === selectedRound ? "active" : ""}" data-sch-round="${r.round}">R${r.round}</button>`).join("")}
              </div>
            </div>
            <div class="fx-list">
              ${rFixtures.map((f, idx) => {
                const ht = data.teams[f.home], at = data.teams[f.away];
                const cd = fmtCountdown(f.start);
                const locked = cd === "LOCKED";
                const hDgr = dgrTeams.includes(f.home), aDgr = dgrTeams.includes(f.away);
                return `
                  <div class="fx-row">
                    <div class="fx-idx mono muted-text">#${idx + 1}</div>
                    <div class="fx-when">
                      <div class="fx-day">${esc(fmtDateShort(f.start))}</div>
                      <div class="fx-time mono">${esc(fmtTimeSyd(f.start))}</div>
                    </div>
                    <div class="fx-match">
                      <div class="fx-teams">
                        <span class="fx-t">${teamBadgeHtml(f.home)}${hDgr ? `<span class="mini-dgr">DGR</span>` : ""}</span>
                        <span class="fx-vs">v</span>
                        <span class="fx-t">${teamBadgeHtml(f.away)}${aDgr ? `<span class="mini-dgr">DGR</span>` : ""}</span>
                      </div>
                      <div class="fx-venue">${esc(f.venue || "")}${f.home_odds && f.away_odds ? ` · <span class="mono">Odds ${f.home_odds.toFixed(2)} / ${f.away_odds.toFixed(2)}</span>` : ""}</div>
                    </div>
                    <div class="fx-cd mono ${locked ? "locked" : ""}">${esc(cd)}</div>
                  </div>
                `;
              }).join("")}
            </div>
          </div>

          <div class="bbl-card">
            <div class="bbl-card-head">
              <div>
                <div class="bbl-card-title">Round ${rObj.round} Team Lockout Order</div>
                <div class="bbl-card-note">Best VC candidates lock early · Best Captain loophole "donuts" lock late (or have a Bye)</div>
              </div>
            </div>
            <div class="lock-list">
              ${Object.entries(rObj.team_lock || {})
                .sort((a, b) => {
                  if (!a[1]) return 1;
                  if (!b[1]) return -1;
                  return new Date(a[1]).getTime() - new Date(b[1]).getTime();
                })
                .map(([code, iso], i) => {
                  const g = (rObj.team_games && rObj.team_games[code]) || 0;
                  const roleHint = g === 0
                    ? { txt: "BYE · Free Loop", cls: "bye" }
                    : i <= 1
                      ? { txt: "Early · Prime VC", cls: "early" }
                      : i >= 6
                        ? { txt: "Late · Loop Window", cls: "late" }
                        : { txt: g >= 2 ? "DGR Lock" : "Mid Lock", cls: "mid" };
                  return `
                    <div class="lock-row" data-sch-team="${esc(code)}">
                      <div class="lock-left">
                        ${teamBadgeHtml(code)}
                        <span class="sched-pill ${g >= 2 ? "dgr" : g === 0 ? "bye" : "sgl"}">${g >= 2 ? "2G" : g === 0 ? "BYE" : "1G"}</span>
                      </div>
                      <div class="lock-mid mono">${iso ? `${esc(fmtDateShort(iso))} · ${esc(fmtTimeSyd(iso))}` : "No match (Bye)"}</div>
                      <span class="lock-tag ${roleHint.cls}">${roleHint.txt}</span>
                    </div>
                  `;
                }).join("")}
            </div>
          </div>
        </div>
      </div>
    `;

    root.querySelectorAll("[data-sch-round]").forEach((el) => {
      el.addEventListener("click", (e) => {
        e.stopPropagation();
        const rn = Number(el.dataset.schRound);
        if (rn) { selectedRound = rn; renderSchedule(); }
      });
    });

    root.querySelectorAll("[data-sch-team]").forEach((el) => {
      el.addEventListener("click", (e) => {
        if (e.target.closest("[data-sch-round]")) return;
        const code = el.dataset.schTeam;
        if (code && filterByTeam) filterByTeam(code);
      });
    });
  }

  window.SCLabSchedule = {
    render: renderSchedule,
    setRound(r) { selectedRound = Number(r) || 1; renderSchedule(); },
    fmtDateShort,
    fmtTimeSyd,
    fmtCountdown
  };
})();
