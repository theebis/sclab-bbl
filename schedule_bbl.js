/* SC Lab BBL: Planner. Doubles, byes and the rolling lockout across every round (schedule_bbl.js) */
(function () {
  "use strict";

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
    return d.toLocaleTimeString("en-AU", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Australia/Sydney" }).replace(/\s/g, "").toLowerCase();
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

  const CSS = `
.pl-matrix-wrap { overflow-x: auto; }
.pl-matrix { width: 100%; border-collapse: collapse; }
.pl-matrix th { font: 500 13px/1 var(--ui); color: var(--ink-3); text-align: center; padding: 14px 8px 12px; border-bottom: 1px solid var(--line); white-space: nowrap; }
.pl-matrix th.l, .pl-matrix td.l { text-align: left; padding-left: 0; }
.pl-matrix th.rd { cursor: pointer; transition: color 120ms ease, background-color 120ms ease; }
.pl-matrix th.rd:hover { color: var(--ink); }
.pl-matrix th.rd .n { display: block; font: 400 15px/1 var(--num); color: var(--ink); }
.pl-matrix th.rd .d { display: block; font: 400 12px/1 var(--ui); color: var(--ink-3); margin-top: 6px; }
.pl-matrix th.sel, .pl-matrix td.sel { background: var(--sel); }
.pl-matrix th.sel { box-shadow: inset 0 -1.5px 0 var(--ink); }
.pl-matrix td { padding: 12px 8px; border-bottom: 1px solid var(--line); text-align: center; vertical-align: middle; }
.pl-matrix tbody tr { cursor: pointer; transition: background-color 90ms ease; }
.pl-matrix tbody tr:hover { background: var(--hov); }
.pl-team { display: flex; align-items: center; gap: 12px; white-space: nowrap; }
.pl-team img { width: 22px; height: 22px; object-fit: contain; }
.pl-team .c { font: 500 14px/1 var(--ui); color: var(--ink); min-width: 34px; }
.pl-team .nm { font: 400 13px/1 var(--ui); color: var(--ink-3); }
.pl-matrix .cell { font: 400 16px/1 var(--num); }
.pl-matrix .cell.dgr { color: var(--hi); text-decoration: underline; text-decoration-thickness: 1.25px; text-underline-offset: 5px; }
.pl-matrix .cell.sgl { color: var(--ink-3); }
.pl-matrix .cell.bye { color: var(--down); }
.pl-matrix .cell.warn { font-weight: 400; }
.pl-matrix .cell.warn::after { content: ""; display: inline-block; width: 5px; height: 5px; border-radius: 50%; background: var(--down); margin-left: 4px; vertical-align: 5px; }
.pl-matrix td.mine, .pl-matrix td.n3 { font: 400 15px/1 var(--num); color: var(--ink-2); }
.pl-matrix td.n3.hot { color: var(--ink); }
.pl-matrix tfoot td { font: 400 13px/1.3 var(--num); color: var(--ink-2); border-bottom: 0; padding-top: 14px; cursor: default; }
.pl-matrix tfoot td.l { font: 500 13px/1.3 var(--ui); color: var(--ink-3); }
#scheduleViewRoot section {
  background: var(--surface) var(--panel-grain) repeat; border: 1px solid var(--line); border-radius: 10px;
  padding: 18px 22px 16px; box-shadow: var(--island-shadow);
}
.pl-split { display: grid; grid-template-columns: minmax(0, 1.3fr) minmax(0, 1fr); gap: 16px; align-items: start; }
.pl-rounds { display: flex; flex-wrap: wrap; }
.pl-rbtn { position: relative; padding: 6px 10px 9px; font: 400 14px/1 var(--num); color: var(--ink-3); transition: color 120ms ease; }
.pl-rbtn:hover { color: var(--ink); }
.pl-rbtn.on { color: var(--ink); }
.pl-rbtn.on::after { content: ""; position: absolute; left: 10px; right: 10px; bottom: 0; height: 1.5px; background: var(--ink); }
.pl-fx { display: grid; grid-template-columns: 28px 118px minmax(0, 1fr) auto; gap: 14px; align-items: center; padding: 14px 0; border-bottom: 1px solid var(--line); }
.pl-fx .i { font: 400 13px/1 var(--num); color: var(--ink-3); }
.pl-fx .day { font: 500 14px/1.2 var(--ui); color: var(--ink); }
.pl-fx .tm { font: 400 13px/1.2 var(--num); color: var(--ink-3); margin-top: 4px; }
.pl-fx .teams { display: flex; align-items: center; gap: 14px; flex-wrap: wrap; }
.pl-fx .vs { font: 400 13px/1 var(--ui); color: var(--ink-3); }
.pl-fx .dbl { font: 500 12px/1 var(--ui); color: var(--hi); margin-left: -6px; }
.pl-fx .ven { font: 400 13px/1.3 var(--ui); color: var(--ink-3); margin-top: 6px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.pl-fx .cd { font: 400 17px/1 var(--num); color: var(--ink); white-space: nowrap; text-align: right; }
.pl-fx .cd.locked { color: var(--down); font: 600 11px/1 var(--ui); letter-spacing: 0.07em; text-transform: uppercase; }
.pl-lock { display: grid; grid-template-columns: 28px minmax(0, 1fr) auto; gap: 14px; align-items: center; padding: 14px 0; border-bottom: 1px solid var(--line); cursor: pointer; transition: background-color 90ms ease; }
.pl-lock:hover { background: var(--hov); }
.pl-lock .i { font: 400 13px/1 var(--num); color: var(--ink-3); }
.pl-lock .w { font: 400 13px/1.3 var(--ui); color: var(--ink-3); margin-top: 5px; }
.pl-lock .w .num { color: var(--ink-2); }
.pl-lock .hint { font: 500 13px/1 var(--ui); white-space: nowrap; text-align: right; }
.pl-lock .hint.early { color: var(--up); }
.pl-lock .hint.late { color: var(--brand-ink); }
.pl-lock .hint.bye { color: var(--down); }
.pl-lock .hint.mid { color: var(--ink-3); }
.pl-games { font: 400 13px/1 var(--num); color: var(--ink-3); margin-left: 8px; }
.pl-games.dgr { color: var(--hi); }
@media (max-width: 1120px) { .pl-split { grid-template-columns: 1fr; gap: 16px; } }
@media (max-width: 760px) {
  #scheduleViewRoot section { padding: 14px 14px 12px; border-radius: 8px; }
  .pl-fx { grid-template-columns: 96px minmax(0, 1fr) auto; }
  .pl-fx .i { display: none; }
  .pl-team .nm { display: none; }
}`;
  function injectCss() {
    if (document.getElementById("sclabPlannerCss")) return;
    const st = document.createElement("style");
    st.id = "sclabPlannerCss";
    st.textContent = CSS;
    document.head.appendChild(st);
  }

  let selectedRound = null;

  function renderSchedule() {
    const root = document.getElementById("scheduleViewRoot");
    if (!root || !window.SCLAB) return;
    const { data, esc, teamBadgeHtml, teamLogo, getSquadPlayers, filterByTeam } = window.SCLAB;
    if (!data || !data.rounds) return;
    injectCss();

    const rounds = data.rounds;
    const activeRound = data.status.live_round ?? data.status.upcoming_round ?? 1;
    if (selectedRound === null) selectedRound = activeRound;
    const teams = Object.keys(data.teams || {}).sort();
    const squad = getSquadPlayers();
    const squadByTeam = {};
    teams.forEach((t) => { squadByTeam[t] = 0; });
    squad.forEach((p) => { squadByTeam[p.team] = (squadByTeam[p.team] || 0) + 1; });

    const rObj = rounds.find((r) => r.round === selectedRound) || rounds[0];
    const dgrTeams = (rObj && rObj.dgr) || [];
    const byeTeams = (rObj && rObj.byes) || [];
    const squadDgr = squad.filter((p) => dgrTeams.includes(p.team)).length;
    const squadBye = squad.filter((p) => byeTeams.includes(p.team)).length;

    const rSlice = rounds.filter((r) => r.round >= selectedRound && r.round < selectedRound + 3);
    const next3 = (t) => rSlice.reduce((s, r) => s + ((r.team_games && r.team_games[t]) || 0), 0);

    const sortedTeams = [...teams].sort((a, b) => {
      const ga = (rObj.team_games && rObj.team_games[a]) || 0;
      const gb = (rObj.team_games && rObj.team_games[b]) || 0;
      if (gb !== ga) return gb - ga;
      const n3 = next3(b) - next3(a);
      if (n3 !== 0) return n3;
      return a.localeCompare(b);
    });

    const squadGamesPerRound = rounds.map((r) => ({
      round: r.round,
      dgrCount: squad.filter((p) => (r.team_games[p.team] || 0) >= 2).length,
      byeCount: squad.filter((p) => (r.team_games[p.team] || 0) === 0).length,
      totalMatches: squad.reduce((s, p) => s + (r.team_games[p.team] || 0), 0)
    }));

    const rFixtures = (data.fixtures || []).filter((f) => f.round === selectedRound);
    const lockOrder = Object.entries(rObj.team_lock || {}).sort((a, b) => {
      if (!a[1]) return 1;
      if (!b[1]) return -1;
      return new Date(a[1]).getTime() - new Date(b[1]).getTime();
    });
    const nTeams = lockOrder.length;

    root.innerHTML = `
      <div class="bbl-page">
        <div class="hero-bar">
          <div>
            <h1 class="h1">Planner</h1>
            <p class="page-sub">Doubles, byes and lockout order for all ${rounds.length} rounds. Times AEDT.</p>
          </div>
        </div>

        <div class="score-strip">
          <div><span class="k">Round ${rObj.round} doubles</span><span class="v">${dgrTeams.length ? `<span class="codes">${dgrTeams.map(esc).join(" ")}</span>` : `<span class="txt dim-3">None</span>`}</span></div>
          <div><span class="k">Round ${rObj.round} byes</span><span class="v">${byeTeams.length ? `<span class="codes down">${byeTeams.map(esc).join(" ")}</span>` : `<span class="txt dim-3">None</span>`}</span></div>
          <div><span class="k">Your squad, round ${rObj.round}</span><span class="v">${squad.length ? `${squadDgr}<span class="txt dim-3" style="font-size:15px;margin-left:10px">playing twice</span>` : `<span class="txt dim-3">No squad yet</span>`}</span>${squad.length && squadBye ? `<span class="s down">${squadBye} on a bye</span>` : squad.length ? `<span class="s">No byes</span>` : ""}</div>
          <div><span class="k">Round ${rObj.round} first lock</span><span class="v">${lockOrder[0] && lockOrder[0][1] ? `<span class="txt">${esc(fmtDateShort(lockOrder[0][1]))}</span>` : "&ndash;"}</span>${lockOrder[0] && lockOrder[0][1] ? `<span class="s"><span class="num">${esc(fmtTimeSyd(lockOrder[0][1]))}</span>&ensp;${esc(lockOrder[0][0])}</span>` : ""}</div>
        </div>

        <section>
          <p class="note" style="margin:0 0 12px">Underlined <span class="num" style="color:var(--hi);text-decoration:underline;text-underline-offset:4px">2</span> is a double, <span class="num down">B</span> is a bye.</p>
          <div class="pl-matrix-wrap">
            <table class="pl-matrix">
              <thead>
                <tr>
                  <th class="l">Club</th>
                  <th>In squad</th>
                  ${rounds.map((r) => `<th class="rd ${r.round === selectedRound ? "sel" : ""}" data-sch-round="${r.round}" title="Round ${r.round} fixtures and lockouts"><span class="n">R${r.round}</span><span class="d">${esc(fmtRoundSpan(r))}</span></th>`).join("")}
                  <th title="Matches in the selected round and the two after it">Next 3</th>
                </tr>
              </thead>
              <tbody>
                ${sortedTeams.map((code) => {
                  const t = data.teams[code];
                  const logo = teamLogo(code);
                  const mine = squadByTeam[code] || 0;
                  return `
                    <tr data-sch-team="${esc(code)}">
                      <td class="l"><span class="pl-team">${logo ? `<img src="${esc(logo)}" alt="" loading="lazy" />` : ""}<span class="c">${esc(code)}</span><span class="nm">${esc(t ? t.name : code)}</span></span></td>
                      <td class="mine">${mine ? mine : `<span class="dim-3">&ndash;</span>`}</td>
                      ${rounds.map((r) => {
                        const g = (r.team_games && r.team_games[code]) || 0;
                        const cls = g >= 2 ? "dgr" : g === 0 ? "bye" : "sgl";
                        const warn = g === 0 && mine > 0;
                        return `<td class="${r.round === selectedRound ? "sel" : ""}" data-sch-round="${r.round}"><span class="cell ${cls}${warn ? " warn" : ""}" title="${esc(t ? t.name : code)}, round ${r.round}: ${g === 0 ? "bye" : `${g} ${g > 1 ? "matches" : "match"}`}${warn ? `, ${mine} of your players` : ""}">${g >= 2 ? g : g === 0 ? "B" : "1"}</span></td>`;
                      }).join("")}
                      <td class="n3 ${next3(code) >= 5 ? "hot" : ""}">${next3(code)}</td>
                    </tr>`;
                }).join("")}
              </tbody>
              ${squad.length ? `
                <tfoot>
                  <tr>
                    <td class="l" colspan="2">Your squad (${squad.length})</td>
                    ${squadGamesPerRound.map((x) => `<td class="${x.round === selectedRound ? "sel" : ""}"><div class="${x.dgrCount ? "" : "dim-3"}" title="Players with two matches">${x.dgrCount}&times;2</div>${x.byeCount ? `<div class="down" title="Players on a bye">${x.byeCount} B</div>` : `<div class="dim-3" title="Total matches">${x.totalMatches}</div>`}</td>`).join("")}
                    <td></td>
                  </tr>
                </tfoot>` : ""}
            </table>
          </div>
        </section>

        <div class="pl-split">
          <section>
            <div class="sec-head">
              <div>
                <h2 class="h2">Round ${rObj.round} fixtures</h2>
                <p class="note">Each player locks when his club's first match starts.</p>
              </div>
              <div class="pl-rounds" role="group" aria-label="Round">${rounds.map((r) => `<button type="button" class="pl-rbtn ${r.round === selectedRound ? "on" : ""}" data-sch-round="${r.round}" aria-pressed="${r.round === selectedRound}">R${r.round}</button>`).join("")}</div>
            </div>
            <div>
              ${rFixtures.map((f, idx) => {
                const cd = fmtCountdown(f.start);
                const locked = cd === "LOCKED";
                const hDgr = dgrTeams.includes(f.home), aDgr = dgrTeams.includes(f.away);
                return `
                  <div class="pl-fx">
                    <div class="i">${idx + 1}</div>
                    <div><div class="day">${esc(fmtDateShort(f.start))}</div><div class="tm">${esc(fmtTimeSyd(f.start))}</div></div>
                    <div style="min-width:0">
                      <div class="teams">${teamBadgeHtml(f.home)}${hDgr ? `<span class="dbl" title="Plays twice this round">&times;2</span>` : ""}<span class="vs">v</span>${teamBadgeHtml(f.away)}${aDgr ? `<span class="dbl" title="Plays twice this round">&times;2</span>` : ""}</div>
                      <div class="ven">${esc(f.venue || "")}${f.home_odds && f.away_odds ? `&ensp;odds <span class="num">${f.home_odds.toFixed(2)}</span> / <span class="num">${f.away_odds.toFixed(2)}</span>` : ""}</div>
                    </div>
                    <div class="cd ${locked ? "locked" : ""}">${locked ? "Locked" : esc(cd)}</div>
                  </div>`;
              }).join("") || `<div class="empty-msg">No fixtures in this round.</div>`}
            </div>
          </section>

          <section>
            <div class="sec-head">
              <div>
                <h2 class="h2">Lockout order</h2>
                <p class="note">VC on an early club, captain on a late one.</p>
              </div>
            </div>
            <div>
              ${lockOrder.map(([code, iso], i) => {
                const g = (rObj.team_games && rObj.team_games[code]) || 0;
                const hint = g === 0
                  ? { txt: "Bye, free loophole", cls: "bye" }
                  : i <= 1
                    ? { txt: "Early, VC option", cls: "early" }
                    : i >= nTeams - 2
                      ? { txt: "Late, captain window", cls: "late" }
                      : { txt: g >= 2 ? "Double" : "Middle", cls: "mid" };
                return `
                  <div class="pl-lock" data-sch-team="${esc(code)}">
                    <div class="i">${i + 1}</div>
                    <div><div>${teamBadgeHtml(code)}<span class="pl-games ${g >= 2 ? "dgr" : ""}">${g === 0 ? "bye" : `${g} ${g > 1 ? "matches" : "match"}`}</span></div>
                      <div class="w">${iso ? `${esc(fmtDateShort(iso))}&ensp;<span class="num">${esc(fmtTimeSyd(iso))}</span>` : "No match"}</div></div>
                    <span class="hint ${hint.cls}">${hint.txt}</span>
                  </div>`;
              }).join("")}
            </div>
          </section>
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
