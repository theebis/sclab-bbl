/* SCLab BBL: Live Match Centre (live_bbl.js) -> window.SCLabLive
 *
 * ESPN cricket (league 8044) scoreboard + match summary, read in the browser (CORS open, free),
 * scored with SuperCoach BBL's formula (scoring_bbl.js). No server.
 *
 *   core (also runs in Node for tests): parseSummary(espnSummary) -> match with per-player stat lines,
 *     scorePlayer(line), matchPlayers(parsed, scPlayers, teams) -> {espnAthleteId: scPlayerId}.
 *   UI: render() into #liveViewRoot: round match ticker, Live My Squad (best 11 of 12 + captain x2,
 *     VC x2 if the captain doesn't play), scorecard + SuperCoach breakdown.
 *
 * Network rules: nothing is fetched for a match before its start time (so zero requests and zero
 * console errors before Round 1); summaries are polled every 30 s ONLY while a match is live;
 * finished matches are cached in localStorage (sclab_live_box_v1) and never fetched again.
 * Demo: ?live_demo=1 (or SCLabLive.previewMock()) replays a real finished BBL|15 match
 * (Renegades v Stars, 10 Jan 2026) as if it were live, with a demo squad, so the screen can be
 * checked before the season starts. Nothing in the demo is saved.
 */
(function (root) {
  "use strict";

  const SUMMARY_URL = "https://site.web.api.espn.com/apis/site/v2/sports/cricket/8044/summary?event=";
  const SUMMARY_URL_2 = "https://site.api.espn.com/apis/site/v2/sports/cricket/8044/summary?event=";
  const POLL_MS = 30000;
  const MATCH_HOURS = 3.5;            // same as update_bbl.py: a T20 is "probably finished" after this
  const PRE_FETCH_MIN = 45;           // start reading a match this many minutes before the start (toss, XIs)
  const CACHE_KEY = "sclab_live_box_v1";
  const DEMO_EVENT = "1493267";       // BBL|15 30th match, Renegades v Stars, Docklands, 10 Jan 2026
  const DEMO_URL = "tests/fixtures/espn_bbl15_1493267.json";

  // ------------------------------------------------------------------ core (pure)
  function normName(s) {
    return String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");
  }
  const num = (v) => (v === "" || v == null || !Number.isFinite(+v) ? 0 : +v);

  function statsOf(lsEntry) {
    const out = {};
    const cats = (lsEntry && lsEntry.statistics && lsEntry.statistics.categories) || [];
    for (const c of cats) for (const s of c.stats || []) out[s.name] = s.value != null ? s.value : s.displayValue;
    return out;
  }

  function emptyLine() {
    return { runs: 0, balls: 0, fours: 0, sixes: 0, wickets: 0, maidens: 0, dots: 0, wides: 0, noballs: 0,
             conceded: 0, bowlBalls: 0, catches: 0, runouts: 0, stumpings: 0 };
  }

  /**
   * ESPN summary JSON -> {
   *   id, state: "pre"|"in"|"post", detail, result, start,
   *   teams: [{espnId, name, abbrev, logo, color, homeAway, score, innings:[{period, runs, wickets, overs, isBatting, isCurrent, target}]}],
   *   innings: [{period, batTeam, bowlTeam, batting:[{id, runs, balls, fours, sixes, dismissal, notOut, active}], bowling:[{id, overs, balls, maidens, conceded, wickets, dots, wides, noballs}]}],
   *   players: {espnId: {id, name, fullName, firstName, lastName, team, keeper, captain, xi, batted, bowled, line}}
   * }
   * line = the scoring_bbl.js stat line summed over the match (fielding included; run-outs credited
   * to ONE fielder with SCLAB_SCORING.creditRunOut, as SuperCoach does).
   */
  /**
   * ESPN counts a bye / leg-bye as a dot for the bowler (he isn't charged); SuperCoach doesn't
   * ("no runs of any kind"). From the ball-by-ball feed: {bowlerEspnId: legal balls that went for byes}.
   * Returns null if the feed isn't usable (then the summary's dots are used as they are).
   */
  function dotCorrections(pbp) {
    const items = pbp && pbp.commentary && pbp.commentary.items;
    if (!Array.isArray(items) || !items.length) return null;
    const out = {};
    for (const it of items) {
      const o = it.over || {};
      if (num(o.wide) || num(o.noBall)) continue;
      if (!(num(o.legByes) || num(o.byes))) continue;
      const b = it.bowler && it.bowler.athlete && it.bowler.athlete.id;
      if (b) out[String(b)] = (out[String(b)] || 0) + 1;
    }
    return out;
  }

  function parseSummary(json, pbp) {
    const hdr = (json && json.header) || {};
    const comp = (hdr.competitions || [])[0] || {};
    const st = (comp.status && comp.status.type) || {};
    const teams = (comp.competitors || []).map((c) => ({
      espnId: String((c.team || {}).id || c.id || ""),
      name: (c.team || {}).displayName || "",
      abbrev: (c.team || {}).abbreviation || "",
      logo: (((c.team || {}).logos || [])[0] || {}).href || (c.team || {}).logo || null,
      color: (c.team || {}).color ? `#${String(c.team.color).replace(/^#/, "")}` : null,
      homeAway: c.homeAway || null,
      winner: c.winner === true || c.winner === "true",
      score: c.score || "",
      innings: (c.linescores || []).filter((l) => l.isBatting).map((l) => ({
        period: num(l.period), runs: num(l.runs), wickets: num(l.wickets), overs: l.overs != null ? String(l.overs) : "0",
        isBatting: !!l.isBatting, isCurrent: !!num(l.isCurrent), target: num(l.target), description: l.description || "",
      })),
    }));

    const players = {};
    const innings = {};
    const inn = (period) => (innings[period] = innings[period] || { period, batTeam: null, bowlTeam: null, batting: [], bowling: [] });
    const runOuts = []; // {fielders:[ids], bowler, keepers:[ids]}

    for (const side of json.rosters || []) {
      const teamId = String((side.team || {}).id || "");
      for (const r of side.roster || []) {
        const a = r.athlete || {};
        const id = String(a.id);
        const pos = (a.position && (a.position.abbreviation || a.position.id)) || "";
        const p = (players[id] = players[id] || {
          id, name: a.displayName || a.name || "", fullName: a.fullName || "", firstName: a.firstName || "",
          lastName: a.lastName || "", team: teamId, keeper: /WK/i.test(pos), captain: !!r.captain,
          xi: r.starter !== false, batted: false, bowled: false, line: emptyLine(), bat: null, bowl: null,
        });
        for (const ls of r.linescores || []) {
          const s = statsOf(ls);
          const period = num(ls.period);
          const inner = (ls.linescores || [])[0] || {};
          const batting = (inner.statistics || {}).batting || null;
          const bowling = (inner.statistics || {}).bowling || null;
          if (num(s.batted) || num(s.ballsFaced) || (batting && batting.order != null)) {
            const card = String(s.dismissalCard || (batting && batting.dismissalCard) || "");
            const out = batting && batting.outDetails;
            p.batted = true;
            p.line.runs += num(s.runs); p.line.balls += num(s.ballsFaced);
            p.line.fours += num(s.fours); p.line.sixes += num(s.sixes);
            const notOut = /not out/i.test(card) || num(s.notouts) > 0 || !card;
            const b = { id, runs: num(s.runs), balls: num(s.ballsFaced), fours: num(s.fours), sixes: num(s.sixes),
                        order: num(s.battingPosition) || 99, dismissal: (out && out.shortText) || card || "not out",
                        notOut, active: !!(batting && batting.active) || (r.active && notOut) };
            p.bat = b;
            const I = inn(period); I.batTeam = teamId; I.batting.push(b);
            if (/run out/i.test(card) && out) {
              const fielders = (out.fielders || []).map((f) => String((f.athlete || {}).id)).filter((x) => x && x !== "undefined");
              const keepers = (out.fielders || []).filter((f) => num(f.isKeeper)).map((f) => String((f.athlete || {}).id));
              // ESPN leaves the bowler off run-outs; the ball text ("Stow to Harper, 1 run, OUT") names him.
              const m = /^(.+?) to /.exec(((out.details || {}).shortText) || "");
              runOuts.push({ fielders, bowler: out.bowler ? String(out.bowler.id) : null, bowlerText: m ? m[1] : null,
                             batTeam: teamId, keepers });
            }
          }
          if (num(s.bowled) || num(s.balls) > 0) {
            p.bowled = true;
            const balls = num(s.balls);
            p.line.wickets += num(s.wickets); p.line.maidens += num(s.maidens); p.line.dots += num(s.dots);
            p.line.wides += num(s.wides); p.line.noballs += num(s.noballs); p.line.conceded += num(s.conceded);
            p.line.bowlBalls += balls;
            const w = { id, overs: s.overs != null ? String(s.overs) : `${Math.floor(balls / 6)}.${balls % 6}`, balls,
                        maidens: num(s.maidens), conceded: num(s.conceded), wickets: num(s.wickets), dots: num(s.dots),
                        wides: num(s.wides), noballs: num(s.noballs), order: num(s.bowlingPosition) || 99,
                        active: !!(bowling && bowling.active) };
            p.bowl = w;
            const I = inn(period); I.bowlTeam = teamId; I.bowling.push(w);
          }
          p.line.catches += num(s.caught);
          p.line.stumpings += num(s.stumped);
          if (num(s.keeper) || num(s.caughtKeeper) || num(s.stumped)) p.keeper = true;
        }
      }
    }
    const credit = root && root.SCLAB_SCORING ? root.SCLAB_SCORING.creditRunOut : creditRunOutFallback;
    const bowlerByText = (txt, batTeam) => {
      const k = normName(txt);
      const hit = Object.values(players).filter((x) => x.team !== batTeam && x.bowled &&
        [normName(x.name), normName(x.lastName), normName(String(x.name).split(" ").slice(-1)[0])].includes(k));
      return hit.length === 1 ? hit[0].id : null;
    };
    for (const ro of runOuts) {
      const bowler = ro.bowler || (ro.bowlerText ? bowlerByText(ro.bowlerText, ro.batTeam) : null);
      const who = credit(ro.fielders, bowler, ro.keepers);
      if (who && players[who]) players[who].line.runouts += 1;
    }
    const corr = dotCorrections(pbp);
    if (corr) {
      for (const id in corr) {
        const p = players[id];
        if (!p) continue;
        p.line.dots = Math.max(0, p.line.dots - corr[id]);
        if (p.bowl) p.bowl.dots = Math.max(0, p.bowl.dots - corr[id]);
      }
    }
    const list = Object.values(innings).sort((a, b) => a.period - b.period);
    for (const I of list) {
      I.batting.sort((a, b) => a.order - b.order);
      I.bowling.sort((a, b) => a.order - b.order);
      if (!I.bowlTeam && I.batTeam) I.bowlTeam = (teams.find((t) => t.espnId !== I.batTeam) || {}).espnId || null;
      if (!I.batTeam && I.bowlTeam) I.batTeam = (teams.find((t) => t.espnId !== I.bowlTeam) || {}).espnId || null;
    }
    const state = st.state === "in" ? "in" : st.state === "post" ? "post" : "pre";
    return {
      id: String(hdr.id || comp.id || ""),
      state,
      detail: st.shortDetail || st.detail || "",
      result: (comp.status && comp.status.summary) || "",
      start: comp.date || null,
      teams,
      innings: list,
      players,
      dotsExact: !!corr,
    };
  }

  function creditRunOutFallback(fielders, bowler, keepers) {
    const ks = new Set(keepers || []);
    let pool = (fielders || []).filter((f) => f !== bowler);
    if (!pool.length) pool = (fielders || []).slice();
    const pool2 = pool.filter((f) => !ks.has(f));
    return (pool2.length ? pool2 : pool)[0] ?? null;
  }

  function scorer() {
    if (root && root.SCLAB_SCORING) return root.SCLAB_SCORING;
    if (typeof require === "function") return require("./scoring_bbl.js");
    throw new Error("scoring_bbl.js not loaded");
  }

  /** {total, parts} for one ESPN player (or a bare stat line). */
  function scorePlayer(pl) {
    return scorer().score(pl && pl.line ? pl.line : pl);
  }

  /**
   * ESPN athletes -> SuperCoach player ids. Team first (ESPN team id via data.teams[x].espn.id), then by name:
   * exact display/full name, else same surname + first initial (Thomas/Tom, Mitchell/Mitch). Falls back to
   * the whole league only when the name is unique (players who changed clubs). Ambiguous = no match.
   */
  function matchPlayers(parsed, scPlayers, teams) {
    const teamByEspn = {};
    for (const code in teams || {}) {
      const e = teams[code] && teams[code].espn;
      if (e && e.id) teamByEspn[String(e.id)] = code;
    }
    const keyFull = (p) => normName(p.name || `${p.first_name} ${p.last_name}`);
    const keyLast = (p) => normName(p.last_name || String(p.name || "").split(" ").slice(-1)[0]);
    const firstInitial = (s) => normName(s).charAt(0);
    const out = {};
    const used = new Set();
    const pick = (cands, a) => {
      const full = new Set([normName(a.name), normName(a.fullName), normName(`${a.firstName} ${a.lastName}`)].filter(Boolean));
      let hit = cands.filter((p) => full.has(keyFull(p)));
      if (hit.length === 1) return hit[0];
      const last = normName(a.lastName || String(a.name).split(" ").slice(-1)[0]);
      const init = firstInitial(a.firstName || a.name);
      hit = cands.filter((p) => keyLast(p) === last);
      if (hit.length > 1) hit = hit.filter((p) => firstInitial(p.first_name || p.name) === init);
      return hit.length === 1 ? hit[0] : null;
    };
    for (const a of Object.values(parsed.players || {})) {
      const code = teamByEspn[a.team];
      let p = code ? pick(scPlayers.filter((x) => x.team === code), a) : null;
      if (!p) {
        const full = new Set([normName(a.name), normName(a.fullName)].filter(Boolean));
        const exact = scPlayers.filter((x) => full.has(keyFull(x)));
        p = exact.length === 1 ? exact[0] : null;
      }
      if (p && !used.has(p.id)) { out[a.id] = p.id; used.add(p.id); }
    }
    return out;
  }

  /** Fixture state from the clock alone (before any ESPN read). */
  function clockState(fx, now) {
    const t = new Date(fx.start).getTime();
    if (!Number.isFinite(t)) return "pre";
    if (now < t) return "pre";
    if (now < t + MATCH_HOURS * 3600e3) return "in";
    return "post";
  }

  /**
   * Round total for a squad: best `count` of the on-field scores, captain doubled (VC doubled instead
   * when the captain's matches are all done and he didn't play). scores: {scId: {pts, played, done}}.
   */
  function squadTotal(fieldIds, scores, captainId, vcId, count) {
    const rows = fieldIds.map((id) => ({ id, pts: (scores[id] && scores[id].pts) || 0 }));
    const sorted = rows.slice().sort((a, b) => b.pts - a.pts);
    const counted = new Set(sorted.slice(0, count).map((r) => r.id));
    const cap = scores[captainId];
    const capMissed = captainId && cap && cap.done && !cap.played;
    const doubler = capMissed ? vcId : captainId;
    let total = 0;
    for (const r of rows) if (counted.has(r.id)) total += r.pts * (r.id === doubler ? 2 : 1);
    const dropped = rows.length > count ? sorted[sorted.length - 1].id : null;
    return { total, counted, dropped, doubler };
  }

  const core = { normName, parseSummary, dotCorrections, scorePlayer, matchPlayers, clockState, squadTotal, creditRunOutFallback,
                 SUMMARY_URL, DEMO_EVENT };

  if (typeof module !== "undefined" && module.exports) { module.exports = core; return; }
  if (!root || typeof document === "undefined") return;

  // ------------------------------------------------------------------ UI (browser only)
  const PBP_URL = "https://site.api.espn.com/apis/site/v2/sports/cricket/8044/playbyplay?event=";
  const PBP_PAGE = 50;
  const qs = new URLSearchParams(location.search);
  let demo = qs.get("live_demo") === "1";
  const nowOverride = qs.get("live_now") ? new Date(qs.get("live_now")).getTime() : null;
  const nowMs = () => (Number.isFinite(nowOverride) ? nowOverride : Date.now());

  const matches = {};      // espn event id -> parsed match (latest read)
  const pbpItems = {};     // espn event id -> ball-by-ball items read so far
  const errors = {};       // espn event id -> last error time (ms)
  const lastRead = {};     // espn event id -> last read attempt (ms): caps requests per match
  let selectedFx = null;   // fixture id picked in the ticker
  let pollTimer = null;
  let inflight = false;
  let demoFixture = null;

  // ---------------- cache (finished matches only)
  function cacheRead() {
    try { const c = JSON.parse(localStorage.getItem(CACHE_KEY) || "null"); return c && c.v === 1 ? c : { v: 1, matches: {} }; } catch (e) { return { v: 1, matches: {} }; }
  }
  function cacheWrite(eid, parsed) {
    try { const c = cacheRead(); c.matches[eid] = parsed; localStorage.setItem(CACHE_KEY, JSON.stringify(c)); } catch (e) { /* storage full / blocked: keep in memory */ }
  }
  (function loadCache() { const c = cacheRead(); for (const k in c.matches) matches[k] = c.matches[k]; })();

  // ---------------- helpers
  const S = () => root.SCLAB;
  const esc = (s) => (S() && S().esc ? S().esc(s) : String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])));
  const TZ = "Australia/Sydney";
  const fmtStart = (iso) => new Intl.DateTimeFormat("en-AU", { timeZone: TZ, weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }).format(new Date(iso));
  const fmtTime = (iso) => new Intl.DateTimeFormat("en-AU", { timeZone: TZ, weekday: "short", hour: "numeric", minute: "2-digit" }).format(new Date(iso));
  function countdown(ms) {
    if (ms <= 0) return "now";
    const m = Math.floor(ms / 60000), h = Math.floor(m / 60), d = Math.floor(h / 24);
    if (d >= 1) return `in ${d}d ${h % 24}h`;
    if (h >= 1) return `in ${h}h ${m % 60}m`;
    return `in ${m}m`;
  }
  const signed = (n) => (n > 0 ? `+${n}` : `${n}`);
  const fmtInt = (n) => Math.round(n).toLocaleString("en-AU");

  function activeRound(data) {
    return data.status.live_round ?? data.status.upcoming_round ?? (data.rounds.length ? data.rounds[data.rounds.length - 1].round : 1);
  }
  function roundFixtures(data) {
    const r = activeRound(data);
    const list = (data.fixtures || []).filter((f) => f.round === r);
    return demo && demoFixture ? [demoFixture, ...list] : list;
  }
  function teamFixtures(data, team) {
    return roundFixtures(data).filter((f) => f.home === team || f.away === team);
  }
  /** pre / in / post for a fixture: ESPN's word once read, else the clock. */
  function fxState(f) {
    const m = f.espn_event_id && matches[f.espn_event_id];
    if (m && m.state !== "pre") return m.state; // ESPN knows best (rain delays, overruns)
    return clockState(f, nowMs());
  }

  // ---------------- network (only for started matches)
  async function getJSON(url) {
    const r = await fetch(url, { cache: "no-store" });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const j = await r.json();
    if (j && j.code && !j.header && !j.commentary) throw new Error(`ESPN ${j.code}`);
    return j;
  }
  async function readPbp(eid, finished) {
    const have = pbpItems[eid] || [];
    try {
      if (finished) {
        const j = await getJSON(`${PBP_URL}${eid}&page=1&limit=400`);
        pbpItems[eid] = (j.commentary && j.commentary.items) || [];
      } else {
        let page = Math.floor(have.length / PBP_PAGE) + 1;
        let items = have.slice(0, (page - 1) * PBP_PAGE);
        for (let guard = 0; guard < 8; guard++) {
          const j = await getJSON(`${PBP_URL}${eid}&page=${page}&limit=${PBP_PAGE}`);
          const c = j.commentary || {};
          items = items.concat(c.items || []);
          if (!c.pageCount || page >= c.pageCount) break;
          page++;
        }
        pbpItems[eid] = items;
      }
      return { commentary: { items: pbpItems[eid] } };
    } catch (e) {
      return have.length ? { commentary: { items: have } } : null;
    }
  }
  async function readMatch(eid) {
    let sum;
    try { sum = await getJSON(SUMMARY_URL + eid); } catch (e) { sum = await getJSON(SUMMARY_URL_2 + eid); }
    const st = (((sum.header || {}).competitions || [])[0] || {}).status || {};
    const state = (st.type || {}).state;
    const finished = state === "post";
    // ball-by-ball only exists once a ball is bowled (ESPN answers 502 before that): skip it pre-match
    const pbp = state === "in" || state === "post" ? await readPbp(eid, finished) : null;
    const parsed = parseSummary(sum, pbp);
    matches[eid] = parsed;
    if (parsed.state === "post" && parsed.dotsExact) cacheWrite(eid, parsed);
    return parsed;
  }

  function needsRead(f, now) {
    const eid = f.espn_event_id;
    if (!eid || f === demoFixture) return false;
    const m = matches[eid];
    if (m && m.state === "post" && m.dotsExact) return false; // final + cached: never again
    const t = new Date(f.start).getTime();
    if (now < t - PRE_FETCH_MIN * 60e3) return false; // nothing to read yet: no request at all
    const gap = m && m.state === "post" ? 10 * 60e3 : POLL_MS - 1000; // finished but ball-by-ball missing: retry slowly
    return !(lastRead[eid] && now - lastRead[eid] < gap);
  }

  async function refresh() {
    const data = S() && S().data;
    if (!data || inflight) return;
    const now = nowMs();
    const todo = roundFixtures(data).filter((f) => needsRead(f, now));
    if (!todo.length) { schedule(); return; }
    inflight = true;
    for (const f of todo) {
      lastRead[f.espn_event_id] = nowMs();
      try { await readMatch(f.espn_event_id); delete errors[f.espn_event_id]; } catch (e) { errors[f.espn_event_id] = nowMs(); }
    }
    inflight = false;
    if (visible()) render();
    schedule();
  }
  function schedule() {
    clearTimeout(pollTimer);
    pollTimer = null;
    const data = S() && S().data;
    if (!data) return;
    const now = nowMs();
    const active = roundFixtures(data).some((f) => f !== demoFixture && (fxState(f) === "in" ||
      (fxState(f) === "pre" && now >= new Date(f.start).getTime() - PRE_FETCH_MIN * 60e3)));
    if (active && !document.hidden) pollTimer = setTimeout(refresh, POLL_MS);
  }
  document.addEventListener("visibilitychange", () => { if (!document.hidden) refresh(); });

  function visible() {
    const el = document.getElementById("liveViewRoot");
    return !!el && el.style.display !== "none";
  }

  // ---------------- demo (BBL|15 replay)
  async function startDemo() {
    demo = true;
    if (demoFixture) return;
    const data = S() && S().data;
    const r = await fetch(DEMO_URL, { cache: "no-store" });
    const fx = await r.json();
    const parsed = parseSummary(fx.summary, fx.pbp);
    parsed.state = "in";
    parsed.detail = "Demo · replay";
    parsed.demo = true;
    matches[`demo-${DEMO_EVENT}`] = parsed;
    demoFixture = {
      id: "demo", round: data ? activeRound(data) : 1, start: new Date(nowMs() - 2.6 * 3600e3).toISOString(),
      home: "MLR", away: "MLS", venue: "Docklands Stadium, Melbourne", venue_short: "Docklands", status: "live",
      espn_event_id: `demo-${DEMO_EVENT}`, demo: true,
    };
    selectedFx = "demo";
  }
  const DEMO_SQUAD = {
    field: [64, 50, 54, 140, 67, 72, 71, 73, 52, 48, 60, 76],
    bench: [66, 55, 59, 132, 15],
    captainId: 64, vcId: 67,
  };

  // ---------------- squad scoring
  function squadInfo(data) {
    const st = S().state;
    if (demo) return { ...DEMO_SQUAD, demo: true };
    const SQ = root.SCLabSquad;
    const slots = (st.squad && st.squad.slots) || {};
    const field = SQ ? SQ.FIELD_SLOTS.map((s) => slots[s.key]).filter(Boolean) : [];
    const bench = SQ ? SQ.BENCH_SLOTS.map((s) => slots[s.key]).filter(Boolean) : [];
    const ids = Object.keys((st.squad && st.squad.ids) || {}).map(Number);
    if (!field.length && ids.length) return { field: ids.slice(0, 12), bench: ids.slice(12), captainId: st.squad.captainId, vcId: st.squad.vcId };
    return { field, bench, captainId: st.squad.captainId, vcId: st.squad.vcId };
  }

  /** Map SC player id -> his line in each round match (built once per render). */
  function roundLines(data) {
    const out = {};
    for (const f of roundFixtures(data)) {
      const m = f.espn_event_id && matches[f.espn_event_id];
      if (!m) continue;
      if (!m._map) Object.defineProperty(m, "_map", { value: matchPlayers(m, data.players, data.teams), enumerable: false });
      for (const [eid, sid] of Object.entries(m._map)) {
        (out[sid] = out[sid] || []).push({ f, m, pl: m.players[eid] });
      }
    }
    return out;
  }

  function ballsBowled(m) {
    let b = 0;
    for (const t of m.teams || []) for (const i of t.innings || []) b += P_overs(i.overs);
    return b;
  }
  const P_overs = (o) => { const [a, c] = String(o || "0").split("."); return num(a) * 6 + num(c); };

  function playerRound(data, p, lines) {
    const fxs = teamFixtures(data, p.team);
    const av = p.avail;
    const r = activeRound(data);
    const outThisRound = !!(av && av.out_rounds && av.out_rounds.includes(r));
    const ppg = outThisRound ? 0 : num(p.proj && p.proj.ppg);
    let pts = 0, played = false, left = 0, liveNow = false, rest = 0;
    const bits = [];
    for (const f of fxs) {
      const st = fxState(f);
      const hit = (lines || []).find((x) => x.f === f);
      if (hit) {
        const sc = scorePlayer(hit.pl);
        pts += sc.total; played = true;
        bits.push({ f, st, pl: hit.pl, sc });
        if (st === "in") { liveNow = true; rest += ppg * Math.max(0, 1 - ballsBowled(hit.m) / 240); }
      } else if (st === "pre") { left++; rest += ppg; bits.push({ f, st }); }
      else if (st === "in") {
        const m = matches[f.espn_event_id];
        // match under way but he isn't on ESPN's team sheet: not in the XI (or ESPN hasn't posted it)
        if (m && Object.keys(m.players || {}).length) bits.push({ f, st, dnp: true });
        else { rest += ppg; bits.push({ f, st, waiting: true }); }
      } else bits.push({ f, st, dnp: true });
    }
    const done = fxs.every((f) => fxState(f) === "post");
    const heading = Math.round(pts + rest);
    // price if he finishes on this pace (SuperCoach's formula, pricing_bbl.js)
    let dPrice = null;
    const PR = root.SCLAB_PRICING;
    const games = fxs.length - r_dnp(bits);
    if (PR && games > 0) {
      const formHistory = (p.rounds || []).filter((h) => h.final && h.round < r).map((h) => [h.round, h.points, h.games, h.price]);
      try { dPrice = PR.projectPrice({ price: p.price, points: heading, games, formHistory, K: data.pricing && data.pricing.K }) - p.price; } catch (e) { dPrice = null; }
    }
    return { p, pts, played, done, left, liveNow, heading, bits, dPrice, outThisRound, proj: Math.round(ppg * fxs.length) };
  }

  // matches he missed (not in the XI) don't count as games for the price
  const r_dnp = (bits) => bits.filter((b) => b.dnp).length;

  function statLine(b) {
    const pl = b.pl, l = pl.line, out = [];
    if (pl.batted) out.push(`${l.runs}${pl.bat && pl.bat.notOut ? "*" : ""} (${l.balls})`);
    if (pl.bowled) out.push(`${l.wickets}-${l.conceded} (${pl.bowl ? pl.bowl.overs : ""})`);
    const f = [];
    if (l.catches) f.push(`${l.catches} ct`);
    if (l.runouts) f.push(`${l.runouts} ro`);
    if (l.stumpings) f.push(`${l.stumpings} st`);
    if (f.length) out.push(f.join(" "));
    return out.join(" · ") || "in the XI";
  }

  // ---------------- CSS (scoped, tokens only)
  function injectCss() {
    if (document.getElementById("sclabLiveCss")) return;
    const st = document.createElement("style");
    st.id = "sclabLiveCss";
    st.textContent = `
.slv .slv-status { display: inline-flex; align-items: center; gap: 7px; padding: 6px 11px; border-radius: 999px; border: 1px solid var(--border); background: var(--bg-card); font-size: 12px; color: var(--text-secondary); white-space: nowrap; }
.slv .slv-status b { color: var(--text-primary); font-weight: 600; }
.slv-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--neg); flex-shrink: 0; box-shadow: 0 0 0 0 var(--neg-bg); animation: slvPulse 1.6s ease-out infinite; }
.slv-dot.idle { background: var(--text-tertiary); animation: none; }
@keyframes slvPulse { 0% { box-shadow: 0 0 0 0 var(--neg-bg); } 70% { box-shadow: 0 0 0 7px transparent; } 100% { box-shadow: 0 0 0 0 transparent; } }
@media (prefers-reduced-motion: reduce) { .slv-dot { animation: none; } }
.slv-demo { display: flex; align-items: center; gap: 10px; padding: 9px 13px; border-radius: 10px; background: var(--warn-bg); color: var(--text-primary); font-size: 12px; border: 1px solid var(--border); }
.slv-demo b { color: var(--warn); }
.slv-ticker { display: flex; gap: 10px; overflow-x: auto; padding: 2px 2px 8px; scroll-snap-type: x proximity; scrollbar-width: thin; }
.slv-fx { flex: 0 0 auto; width: 196px; scroll-snap-align: start; text-align: left; background: var(--bg-card); border: 1px solid var(--border); border-radius: 11px; padding: 10px 12px; display: flex; flex-direction: column; gap: 7px; transition: border-color .15s ease, background-color .15s ease, transform .12s ease; }
.slv-fx:hover { border-color: var(--text-tertiary); }
.slv-fx:active { transform: scale(.98); }
.slv-fx.sel { border-color: var(--accent); background: var(--accent-soft); }
.slv-fx:focus-visible, .slv-tab:focus-visible, .slv-row:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.slv-fx-top { display: flex; justify-content: space-between; align-items: center; gap: 6px; font-size: 10.5px; color: var(--text-tertiary); }
.slv-pill { display: inline-flex; align-items: center; gap: 5px; padding: 2px 7px; border-radius: 999px; font-size: 10px; font-weight: 700; letter-spacing: .04em; font-family: var(--sans); white-space: nowrap; }
.slv-pill.live { background: var(--neg-bg); color: var(--neg); }
.slv-pill.final { background: var(--bg-elev); color: var(--text-secondary); }
.slv-pill.pre { background: var(--accent-soft); color: var(--accent-ink); }
.slv-pill.yours { background: var(--accent-soft); color: var(--accent-ink); }
.slv-pill.out { background: var(--neg-bg); color: var(--neg); }
.slv-pill.warn { background: var(--warn-bg); color: var(--warn); }
.slv-fx-team { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: 12.5px; font-weight: 600; color: var(--text-primary); }
.slv-fx-team.dim { color: var(--text-secondary); font-weight: 500; }
.slv-fx-team .slv-sc { font-family: var(--mono); font-variant-numeric: tabular-nums; font-size: 12px; }
.slv-fx-team .slv-sc small { color: var(--text-tertiary); font-size: 10.5px; margin-left: 3px; }
.slv-fx-foot { font-size: 10.5px; color: var(--text-tertiary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.slv-logo { width: 18px; height: 18px; object-fit: contain; flex-shrink: 0; }
.slv-tname { display: inline-flex; align-items: center; gap: 7px; min-width: 0; }
.slv-grid { display: grid; grid-template-columns: minmax(360px, 430px) minmax(0, 1fr); gap: 16px; align-items: start; }
@media (max-width: 1100px) { .slv-grid { grid-template-columns: 1fr; } }
.slv-card { background: var(--bg-card); border: 1px solid var(--border); border-radius: 12px; overflow: hidden; min-width: 0; }
.slv-card-head { padding: 13px 15px; border-bottom: 1px solid var(--border); display: flex; justify-content: space-between; align-items: flex-start; gap: 10px; }
.slv-card-title { font-weight: 700; font-size: 13.5px; color: var(--text-primary); }
.slv-card-note { font-size: 11.5px; color: var(--text-tertiary); margin-top: 2px; }
.slv-total { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); border-bottom: 1px solid var(--border); }
.slv-total > div { padding: 12px 15px; display: flex; flex-direction: column; gap: 2px; }
.slv-total > div + div { border-left: 1px solid var(--border); }
.slv-total .k { font-size: 10.5px; color: var(--text-tertiary); text-transform: uppercase; letter-spacing: .05em; font-weight: 600; }
.slv-total .v { font-family: var(--mono); font-variant-numeric: tabular-nums; font-size: 22px; font-weight: 700; color: var(--text-primary); letter-spacing: -.02em; }
.slv-total .v.sm { font-size: 15px; padding-top: 5px; }
.slv-sec { padding: 8px 15px 6px; font-size: 10.5px; text-transform: uppercase; letter-spacing: .06em; font-weight: 700; color: var(--text-tertiary); background: var(--bg-surface); border-bottom: 1px solid var(--border); display: flex; justify-content: space-between; }
.slv-row { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 10px; align-items: center; padding: 9px 15px; border-bottom: 1px solid var(--border); cursor: pointer; transition: background-color .12s ease; }
.slv-row:hover { background: var(--bg-elev); }
.slv-row:last-child { border-bottom: none; }
.slv-row.dropped, .slv-row.bench { opacity: .62; }
.slv-row.dropped:hover, .slv-row.bench:hover { opacity: 1; }
.slv-name { display: flex; align-items: center; gap: 6px; font-weight: 600; font-size: 12.5px; color: var(--text-primary); min-width: 0; }
.slv-name span.n { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.slv-cap { display: inline-grid; place-items: center; width: 17px; height: 17px; border-radius: 5px; font-size: 9.5px; font-weight: 800; background: var(--accent); color: #fff; flex-shrink: 0; }
.slv-cap.vc { background: var(--bg-elev); color: var(--accent-ink); border: 1px solid var(--accent); }
.slv-sub { font-size: 11px; color: var(--text-secondary); margin-top: 3px; display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
.slv-sub .m { font-family: var(--mono); font-variant-numeric: tabular-nums; }
.slv-pts { text-align: right; }
.slv-pts .big { font-family: var(--mono); font-variant-numeric: tabular-nums; font-size: 17px; font-weight: 700; color: var(--text-primary); }
.slv-pts .big.wait { color: var(--text-tertiary); font-weight: 500; }
.slv-pts .hd { font-family: var(--mono); font-variant-numeric: tabular-nums; font-size: 11px; color: var(--text-tertiary); margin-top: 1px; white-space: nowrap; }
.slv-up { color: var(--pos); } .slv-down { color: var(--neg); }
.slv-x2 { font-size: 10px; color: var(--accent-ink); font-weight: 700; margin-left: 3px; }
.slv-empty { padding: 26px 18px; text-align: center; display: flex; flex-direction: column; align-items: center; gap: 10px; color: var(--text-secondary); font-size: 12.5px; }
.slv-empty b { color: var(--text-primary); font-size: 14px; }
.slv-btn { padding: 7px 13px; border-radius: 8px; background: var(--accent); color: #fff; font-weight: 600; font-size: 12px; border: 1px solid var(--accent); transition: transform .12s ease, opacity .12s ease; }
.slv-btn:hover { opacity: .92; } .slv-btn:active { transform: scale(.97); }
.slv-btn.ghost { background: var(--bg-card); color: var(--text-primary); border-color: var(--border); }
.slv-match { padding: 14px 15px; display: grid; grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr); gap: 12px; align-items: center; border-bottom: 1px solid var(--border); }
.slv-mteam { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.slv-mteam.r { align-items: flex-end; text-align: right; }
.slv-mteam .nm { display: inline-flex; align-items: center; gap: 8px; font-weight: 700; font-size: 13.5px; color: var(--text-primary); min-width: 0; }
.slv-mteam .nm img { width: 26px; height: 26px; object-fit: contain; }
.slv-mteam .scr { font-family: var(--mono); font-variant-numeric: tabular-nums; font-size: 22px; font-weight: 700; color: var(--text-primary); letter-spacing: -.02em; }
.slv-mteam .scr small { font-size: 12px; color: var(--text-tertiary); font-weight: 500; margin-left: 4px; }
.slv-mteam .scr.dim { color: var(--text-tertiary); }
.slv-mid { text-align: center; font-size: 11px; color: var(--text-tertiary); display: flex; flex-direction: column; gap: 5px; align-items: center; max-width: 220px; }
.slv-result { padding: 9px 15px; font-size: 12px; color: var(--text-secondary); border-bottom: 1px solid var(--border); background: var(--bg-surface); }
.slv-tabs { display: flex; gap: 2px; padding: 2px; background: var(--bg-surface); border: 1px solid var(--border); border-radius: 8px; }
.slv-tab { padding: 5px 10px; border-radius: 6px; font-size: 11.5px; font-weight: 600; color: var(--text-secondary); display: inline-flex; gap: 6px; align-items: center; transition: background-color .12s ease, color .12s ease; }
.slv-tab.on { background: var(--bg-card); color: var(--text-primary); box-shadow: 0 1px 2px rgba(0,0,0,.12); }
.slv-tabs-row { display: flex; justify-content: space-between; align-items: center; gap: 10px; padding: 10px 15px; border-bottom: 1px solid var(--border); flex-wrap: wrap; }
.slv-tablewrap { overflow-x: auto; }
.slv-table { width: 100%; border-collapse: collapse; font-size: 12px; }
.slv-table th { text-align: right; font-size: 10px; text-transform: uppercase; letter-spacing: .05em; color: var(--text-tertiary); font-weight: 600; padding: 7px 9px; border-bottom: 1px solid var(--border); white-space: nowrap; background: var(--bg-surface); }
.slv-table th:first-child, .slv-table td:first-child { text-align: left; padding-left: 15px; }
.slv-table th:last-child, .slv-table td:last-child { padding-right: 15px; }
.slv-table td { padding: 8px 9px; border-bottom: 1px solid var(--border); text-align: right; font-family: var(--mono); font-variant-numeric: tabular-nums; color: var(--text-secondary); white-space: nowrap; }
.slv-table td.pl { font-family: var(--sans); color: var(--text-primary); min-width: 150px; white-space: normal; }
.slv-table td.pl .nm { font-weight: 600; display: inline-flex; gap: 6px; align-items: center; flex-wrap: wrap; }
.slv-table td.pl .ds { font-size: 10.5px; color: var(--text-tertiary); margin-top: 2px; }
.slv-table td.sc { color: var(--text-primary); font-weight: 800; font-size: 13px; }
.slv-table td.z { color: var(--text-tertiary); }
.slv-table tr.yours td { background: var(--accent-soft); }
.slv-table tr.yours td.sc { color: var(--accent-ink); }
.slv-table tr[data-pid] { cursor: pointer; }
.slv-table tr[data-pid]:hover td { background: var(--bg-elev); }
.slv-table tr.yours[data-pid]:hover td { background: var(--accent-soft); }
.slv-table tfoot td { font-size: 11px; color: var(--text-tertiary); font-family: var(--sans); white-space: normal; text-align: left; }
.slv-livebat { display: inline-block; width: 6px; height: 6px; border-radius: 50%; background: var(--pos); margin-left: 2px; }
.slv-pre { padding: 18px 15px; display: flex; flex-direction: column; gap: 12px; font-size: 12.5px; color: var(--text-secondary); }
.slv-pre .cd { font-family: var(--mono); font-size: 26px; font-weight: 700; color: var(--text-primary); letter-spacing: -.02em; }
.slv-mini { display: flex; flex-direction: column; border: 1px solid var(--border); border-radius: 10px; overflow: hidden; }
.slv-mini .slv-row { cursor: pointer; }
.slv-err { padding: 10px 15px; font-size: 11.5px; color: var(--warn); background: var(--warn-bg); border-bottom: 1px solid var(--border); }
@media (max-width: 760px) {
  .slv-fx { width: 168px; padding: 9px 10px; }
  .slv-total .v { font-size: 19px; }
  .slv-total > div { padding: 10px 11px; }
  .slv-row { padding: 9px 12px; }
  .slv-hide-sm { display: none; }
  .slv-table td.pl { min-width: 118px; }
  .slv-match { padding: 12px; gap: 8px; }
  .slv-mteam .scr { font-size: 18px; }
  .slv-mteam .nm { font-size: 12.5px; }
  .slv-mteam .nm img { width: 22px; height: 22px; }
  .slv-mid { max-width: 110px; }
}
`;
    document.head.appendChild(st);
  }

  // ---------------- pieces
  function teamLogo(data, code, cls) {
    const t = data.teams && data.teams[code];
    const logo = t && t.espn && t.espn.logo;
    return logo ? `<img class="${cls || "slv-logo"}" src="${esc(logo)}" alt="" loading="lazy" />` : "";
  }
  function inningsOf(m, data, code) {
    if (!m) return null;
    const espnId = data.teams[code] && data.teams[code].espn && data.teams[code].espn.id;
    const t = (m.teams || []).find((x) => x.espnId === String(espnId));
    if (!t || !t.innings.length) return null;
    const i = t.innings[t.innings.length - 1];
    return { runs: i.runs, wickets: i.wickets, overs: i.overs, batting: i.isBatting && i.isCurrent };
  }
  function scoreHtml(inn) {
    if (!inn) return "";
    const w = inn.wickets >= 10 ? "" : `/${inn.wickets}`;
    return `${inn.runs}${w}<small>(${esc(inn.overs)})</small>`;
  }
  function pillFor(f, st) {
    if (st === "in") return `<span class="slv-pill live"><span class="slv-dot"></span>LIVE</span>`;
    if (st === "post") return `<span class="slv-pill final">FINAL</span>`;
    return `<span class="slv-pill pre">${esc(countdown(new Date(f.start).getTime() - nowMs()))}</span>`;
  }

  function tickerHtml(data, fxs, yoursByTeam) {
    return `<div class="slv-ticker" role="list">${fxs.map((f) => {
      const st = fxState(f);
      const m = matches[f.espn_event_id];
      const n = (yoursByTeam[f.home] || 0) + (yoursByTeam[f.away] || 0);
      const row = (code) => {
        const inn = st !== "pre" ? inningsOf(m, data, code) : null;
        return `<div class="slv-fx-team ${inn && !inn.batting && st === "in" ? "dim" : ""}"><span class="slv-tname">${teamLogo(data, code)}${esc(code)}${inn && inn.batting ? `<span class="slv-livebat" title="Batting"></span>` : ""}</span><span class="slv-sc">${inn ? scoreHtml(inn) : st === "pre" ? "" : "–"}</span></div>`;
      };
      const foot = st === "post" && m && m.result ? m.result : st === "pre" ? `${fmtStart(f.start)} AEDT` : f.demo ? "BBL|15 replay · 10 Jan 2026" : (f.venue_short || f.venue || "");
      return `<button type="button" role="listitem" class="slv-fx ${String(selectedFx) === String(f.id) ? "sel" : ""}" data-slv-fx="${esc(f.id)}">
        <div class="slv-fx-top">${pillFor(f, st)}${n ? `<span class="slv-pill yours">${n} yours</span>` : `<span>${f.demo ? "Demo" : `Match ${esc(f.id)}`}</span>`}</div>
        ${row(f.home)}${row(f.away)}
        <div class="slv-fx-foot" title="${esc(foot)}">${esc(foot)}</div>
      </button>`;
    }).join("")}</div>`;
  }

  function availPill(p) {
    const a = p.avail;
    if (!a) return "";
    return `<span class="slv-pill ${a.unavailable_r1 ? "out" : "warn"}" title="${esc(a.note)}">${esc(a.tag)}</span>`;
  }

  function squadRowHtml(data, info, r, opts) {
    const p = r.p;
    const SC = S();
    const isC = info.captainId === p.id, isV = info.vcId === p.id;
    const doubled = opts.doubler === p.id;
    let sub;
    const played = r.bits.filter((b) => b.pl);
    if (played.length) sub = played.map((b) => `<span class="m">${esc(statLine(b))}</span>${b.st === "in" ? ` <span class="slv-pill live" style="padding:1px 5px"><span class="slv-dot"></span></span>` : ""}`).join(" · ");
    else if (r.outThisRound) sub = `<span>${esc(p.avail.note)}</span>`;
    else {
      const nxt = r.bits.find((b) => b.st === "pre");
      const dnp = r.bits.find((b) => b.dnp);
      const waiting = r.bits.find((b) => b.waiting);
      if (waiting) sub = `<span>Match under way · waiting for ESPN</span>`;
      else if (nxt) { const opp = nxt.f.home === p.team ? nxt.f.away : nxt.f.home; sub = `<span>v ${esc(opp)} · ${esc(fmtTime(nxt.f.start))}</span>`; }
      else if (dnp) sub = `<span>Not in the XI</span>`;
      else sub = `<span>Bye this round</span>`;
    }
    const projCls = r.heading > r.proj + 0.5 ? "slv-up" : r.heading < r.proj - 0.5 ? "slv-down" : "";
    const ptsTxt = r.played || r.done ? fmtInt(r.pts) : "–";
    const price = r.dPrice != null && !opts.bench ? `<span class="m ${r.dPrice > 0 ? "slv-up" : r.dPrice < 0 ? "slv-down" : ""}" title="Price change if he finishes the round on this pace">${esc(SC.fmtCash ? SC.fmtCash(r.dPrice) : signed(r.dPrice))}</span>` : "";
    return `<div class="slv-row ${opts.dropped ? "dropped" : ""} ${opts.bench ? "bench" : ""}" data-pid="${p.id}" tabindex="0">
      <div style="min-width:0">
        <div class="slv-name">${isC ? `<span class="slv-cap" title="Captain">C</span>` : isV ? `<span class="slv-cap vc" title="Vice-captain">VC</span>` : ""}<span class="n">${esc(p.name)}</span>${SC.teamBadgeHtml ? SC.teamBadgeHtml(p.team, true) : esc(p.team)}${availPill(p)}</div>
        <div class="slv-sub">${sub}${price ? ` · ${price}` : ""}${opts.dropped ? ` · <span>not counting (lowest)</span>` : ""}</div>
      </div>
      <div class="slv-pts">
        <div class="big ${r.played || r.done ? "" : "wait"}">${ptsTxt}${doubled && (r.played || r.done) ? `<span class="slv-x2">×2</span>` : ""}</div>
        <div class="hd" title="Projected before the round: ${esc(fmtInt(r.proj))}. Heading for = so far + the rest of his matches at his projection.">→ <span class="${projCls}">${fmtInt(r.heading)}</span></div>
      </div>
    </div>`;
  }

  function squadCardHtml(data, info, lines) {
    const SC = S();
    if (!info.field.length) {
      return `<div class="slv-card"><div class="slv-card-head"><div><div class="slv-card-title">My Squad · Live</div><div class="slv-card-note">Best 11 of 12 + captain ×2</div></div></div>
        <div class="slv-empty"><b>No squad picked yet</b><span>Pick your 17 and this panel tracks every run, wicket and catch they score, ball by ball.</span>
        <button type="button" class="slv-btn" data-slv-go="squad">Build my squad</button>
        <button type="button" class="slv-btn ghost" data-slv-demo>See a demo</button></div></div>`;
    }
    const byId = {};
    for (const p of data.players) byId[p.id] = p;
    const rows = (ids) => ids.map((id) => byId[id]).filter(Boolean).map((p) => playerRound(data, p, lines[p.id]));
    const field = rows(info.field), bench = rows(info.bench);
    const count = (data.rules && data.rules.scoring_players) || 11;
    const now = {}, fin = {};
    for (const r of field) {
      now[r.p.id] = { pts: r.pts, played: r.played, done: r.done };
      fin[r.p.id] = { pts: r.heading, played: r.played || r.left > 0 || r.liveNow, done: true };
    }
    const T = squadTotal(info.field, now, info.captainId, info.vcId, count);
    const H = squadTotal(info.field, fin, info.captainId, info.vcId, count);
    const projBefore = squadTotal(info.field, Object.fromEntries(field.map((r) => [r.p.id, { pts: r.proj, played: r.proj > 0, done: true }])), info.captainId, info.vcId, count);
    const started = field.filter((r) => r.played || r.done).length;
    const dropped = field.some((r) => r.played || r.done) ? T.dropped : null;
    const hCls = H.total > projBefore.total + 0.5 ? "slv-up" : H.total < projBefore.total - 0.5 ? "slv-down" : "";
    return `<div class="slv-card">
      <div class="slv-card-head"><div><div class="slv-card-title">${info.demo ? "Demo squad · Live" : "My Squad · Live"}</div><div class="slv-card-note">Best ${count} of ${info.field.length} + captain ×2 · ${started}/${info.field.length} have played</div></div>
        ${info.demo ? `<span class="slv-pill warn">DEMO</span>` : ""}</div>
      <div class="slv-total">
        <div><span class="k">So far</span><span class="v">${fmtInt(T.total)}</span></div>
        <div><span class="k">Heading for</span><span class="v ${hCls}">${fmtInt(H.total)}</span></div>
        <div><span class="k">Projected</span><span class="v sm">${fmtInt(projBefore.total)}</span></div>
      </div>
      <div class="slv-sec"><span>On field (${info.field.length})</span><span>pts · → heading for</span></div>
      ${field.map((r) => squadRowHtml(data, info, r, { doubler: T.doubler, dropped: dropped === r.p.id })).join("")}
      ${bench.length ? `<div class="slv-sec"><span>Bench (${bench.length}) · not counting</span><span></span></div>${bench.map((r) => squadRowHtml(data, info, r, { bench: true })).join("")}` : ""}
    </div>`;
  }

  function breakdownTable(data, m, teamEspnId, yours, scIdOf) {
    const ps = Object.values(m.players).filter((p) => p.team === teamEspnId);
    const batOrder = (p) => (p.bat ? p.bat.order : 50) * 100 + (p.bowl ? p.bowl.order : 99);
    ps.sort((a, b) => batOrder(a) - batOrder(b));
    const scName = {};
    for (const x of data.players) scName[x.id] = x.name;
    const rows = ps.map((p) => {
      const sc = scorePlayer(p);
      const l = p.line, pt = sc.parts;
      const sid = scIdOf[p.id];
      const mine = sid && yours.has(sid);
      const bat = p.batted ? `${l.runs}${p.bat && p.bat.notOut ? "*" : ""} (${l.balls})` : "";
      const bonus = pt.sr_bonus + pt.runs_bonus;
      const bowl = p.bowled ? `${esc(p.bowl ? p.bowl.overs : "")}-${l.maidens}-${l.conceded}-${l.wickets}` : "";
      const econ = p.bowled && l.bowlBalls ? (6 * l.conceded / l.bowlBalls).toFixed(2) : "";
      const ex = l.wides + l.noballs;
      const fld = [l.catches ? `${l.catches} ct` : "", l.runouts ? `${l.runouts} ro` : "", l.stumpings ? `${l.stumpings} st` : ""].filter(Boolean).join(" ");
      const ds = p.batted ? (p.bat && p.bat.notOut ? (p.bat.active ? "batting" : "not out") : (p.bat && p.bat.dismissal) || "") : p.bowled ? "" : "did not bat";
      const z = (v) => (v ? "" : "z");
      return `<tr class="${mine ? "yours" : ""}" ${sid ? `data-pid="${sid}"` : ""}>
        <td class="pl"><div class="nm">${esc((sid && scName[sid]) || p.name)}${p.captain ? ` <span class="dim-text" style="font-weight:500">(c)</span>` : ""}${p.keeper ? ` <span class="dim-text" style="font-weight:500">†</span>` : ""}${mine ? `<span class="slv-pill yours">YOURS</span>` : ""}${p.bat && p.bat.active && p.bat.notOut ? `<span class="slv-livebat" title="At the crease"></span>` : ""}</div>${ds ? `<div class="ds">${esc(ds)}</div>` : ""}</td>
        <td class="${z(bat)}">${bat || "–"}</td>
        <td class="slv-hide-sm ${z(l.fours + l.sixes)}">${p.batted ? `${l.fours}/${l.sixes}` : "–"}</td>
        <td class="${z(bonus)}">${bonus ? `+${bonus}` : "–"}</td>
        <td class="${z(bowl)}">${bowl || "–"}</td>
        <td class="slv-hide-sm ${z(econ)}">${econ || "–"}</td>
        <td class="slv-hide-sm ${z(l.dots)}">${p.bowled ? l.dots : "–"}</td>
        <td class="slv-hide-sm ${z(ex)}">${ex ? `-${ex}` : "–"}</td>
        <td class="${z(fld)}">${fld || "–"}</td>
        <td class="sc">${sc.total}</td>
      </tr>`;
    });
    return `<div class="slv-tablewrap"><table class="slv-table">
      <thead><tr><th>Player</th><th title="Runs (balls)">R (B)</th><th class="slv-hide-sm">4s/6s</th><th title="Strike-rate bonus + runs bonus">SR+</th><th title="Overs-maidens-runs-wickets">O-M-R-W</th><th class="slv-hide-sm">Econ</th><th class="slv-hide-sm" title="Dot balls (byes and leg-byes don't count)">Dots</th><th class="slv-hide-sm" title="Wides + no-balls, -1 each">Ext</th><th title="Catches / run-outs / stumpings">Field</th><th title="SuperCoach points">SC</th></tr></thead>
      <tbody>${rows.join("")}</tbody>
    </table></div>`;
  }

  let teamTab = {}; // fixture id -> espn team id shown
  function matchCardHtml(data, f, yours, info) {
    if (!f) return `<div class="slv-card"><div class="slv-pre">No matches this round.</div></div>`;
    const st = fxState(f);
    const m = matches[f.espn_event_id];
    const side = (code, right) => {
      const inn = st !== "pre" ? inningsOf(m, data, code) : null;
      const t = data.teams[code] || {};
      return `<div class="slv-mteam ${right ? "r" : ""}"><span class="nm">${right ? "" : teamLogo(data, code, "")}${esc(t.name || code)}${right ? teamLogo(data, code, "") : ""}</span>
        <span class="scr ${inn ? "" : "dim"}">${inn ? scoreHtml(inn) : st === "pre" ? "" : "–"}</span></div>`;
    };
    const head = `<div class="slv-match">${side(f.home)}<div class="slv-mid">${pillFor(f, st)}<span>${esc(f.venue_short || f.venue || "")}</span></div>${side(f.away, true)}</div>`;
    const err = errors[f.espn_event_id] && !m ? `<div class="slv-err">Couldn't reach ESPN for this match. Trying again in 30 s.</div>` : "";
    const byId = {};
    for (const p of data.players) byId[p.id] = p;
    if (!m || st === "pre" || !Object.keys(m.players || {}).length) {
      const mine = [...yours].map((id) => byId[id]).filter((p) => p && (p.team === f.home || p.team === f.away));
      const ms = new Date(f.start).getTime() - nowMs();
      return `<div class="slv-card">${head}${err}
        <div class="slv-pre">
          ${st === "pre" ? `<div><div class="cd">${esc(countdown(ms).replace(/^in /, ""))}</div><div>${esc(fmtStart(f.start))} AEDT · ${esc(f.venue || "")}</div></div>` : `<div>Match under way. Waiting for ESPN's scorecard${errors[f.espn_event_id] ? " (ESPN not responding yet)" : ""}.</div>`}
          <div>The scorecard and every player's SuperCoach score appear here once the match starts, refreshed every 30 seconds.</div>
          ${mine.length ? `<div><div class="slv-sec" style="border:1px solid var(--border);border-bottom:none;border-radius:10px 10px 0 0">Your players in this match (${mine.length})</div><div class="slv-mini" style="border-radius:0 0 10px 10px">${mine.map((p) => `<div class="slv-row" data-pid="${p.id}" tabindex="0"><div style="min-width:0"><div class="slv-name"><span class="n">${esc(p.name)}</span>${S().teamBadgeHtml(p.team, true)}${availPill(p)}</div><div class="slv-sub"><span>${esc(p.positions.join("/"))}</span>${p.avail ? `<span>${esc(p.avail.note)}</span>` : ""}</div></div><div class="slv-pts"><div class="big wait">${p.proj && p.proj.ppg != null ? fmtInt(p.proj.ppg) : "–"}</div><div class="hd">proj. this match</div></div></div>`).join("")}</div></div>` : ""}
        </div></div>`;
    }
    const scIdOf = m._map || matchPlayers(m, data.players, data.teams);
    const teams = m.teams.length ? m.teams : [];
    const codeOf = (espnId) => Object.keys(data.teams).find((c) => data.teams[c].espn && String(data.teams[c].espn.id) === espnId) || "";
    // default tab: the side with more of your players, else the team batting now / batted first
    if (!teamTab[f.id]) {
      const cnt = (tid) => Object.values(m.players).filter((p) => p.team === tid && scIdOf[p.id] && yours.has(scIdOf[p.id])).length;
      const sorted = teams.slice().sort((a, b) => cnt(b.espnId) - cnt(a.espnId));
      teamTab[f.id] = (sorted[0] && cnt(sorted[0].espnId) > 0 ? sorted[0] : (m.innings[0] && teams.find((t) => t.espnId === m.innings[0].batTeam)) || teams[0] || {}).espnId;
    }
    const cur = teamTab[f.id];
    const totals = teams.map((t) => {
      const sum = Object.values(m.players).filter((p) => p.team === t.espnId).reduce((s, p) => s + scorePlayer(p).total, 0);
      const mineN = Object.values(m.players).filter((p) => p.team === t.espnId && scIdOf[p.id] && yours.has(scIdOf[p.id])).length;
      return `<button type="button" class="slv-tab ${t.espnId === cur ? "on" : ""}" data-slv-team="${esc(t.espnId)}" data-slv-tfx="${esc(f.id)}">${esc(codeOf(t.espnId) || t.abbrev)} <span class="mono dim-text">${sum}</span>${mineN ? `<span class="slv-pill yours">${mineN}</span>` : ""}</button>`;
    }).join("");
    const result = m.result || (m.demo ? "Demo: BBL|15 Match 30, Renegades v Stars (10 Jan 2026), shown as if live." : m.detail);
    return `<div class="slv-card">${head}
      ${result ? `<div class="slv-result">${esc(result)}</div>` : ""}
      <div class="slv-tabs-row"><div><div class="slv-card-title">SuperCoach breakdown</div><div class="slv-card-note">${m.dotsExact ? "Ball-by-ball checked" : "Dots from the scorecard (byes may count as dots until the ball-by-ball loads)"} · tap a player for his profile</div></div><div class="slv-tabs" role="tablist">${totals}</div></div>
      ${breakdownTable(data, m, cur, yours, scIdOf)}
    </div>`;
  }

  // ---------------- render
  function render() {
    const el = document.getElementById("liveViewRoot");
    const SC = S();
    if (!el || !SC) return;
    injectCss();
    const data = SC.data;
    if (!data || !data.fixtures) { el.innerHTML = `<div class="bbl-page slv"><div class="slv-card"><div class="slv-pre">Loading…</div></div></div>`; return; }
    if (demo && !demoFixture) { startDemo().then(render).catch(() => { demo = false; render(); }); return; }
    const fxs = roundFixtures(data);
    const info = squadInfo(data);
    const yours = new Set([...info.field, ...info.bench]);
    const byId = {};
    for (const p of data.players) byId[p.id] = p;
    const yoursByTeam = {};
    for (const id of yours) { const p = byId[id]; if (p) yoursByTeam[p.team] = (yoursByTeam[p.team] || 0) + 1; }
    if (!selectedFx || !fxs.some((f) => String(f.id) === String(selectedFx))) {
      const live = fxs.find((f) => fxState(f) === "in");
      const done = fxs.filter((f) => fxState(f) === "post").pop();
      const next = fxs.find((f) => fxState(f) === "pre");
      selectedFx = (live || done || next || fxs[0] || {}).id ?? null;
    }
    const sel = fxs.find((f) => String(f.id) === String(selectedFx));
    const lines = roundLines(data);
    const r = activeRound(data);
    const liveN = fxs.filter((f) => fxState(f) === "in").length;
    const next = fxs.find((f) => fxState(f) === "pre");
    const status = liveN
      ? `<span class="slv-status"><span class="slv-dot"></span><b>${liveN} live</b> · updates every 30 s</span>`
      : next ? `<span class="slv-status"><span class="slv-dot idle"></span>Next: <b>${esc(next.home)} v ${esc(next.away)}</b> ${esc(countdown(new Date(next.start).getTime() - nowMs()))}</span>`
      : `<span class="slv-status"><span class="slv-dot idle"></span>Round ${r} complete</span>`;
    el.innerHTML = `<div class="bbl-page slv">
      <div class="bbl-hero-bar">
        <div><h1 class="bbl-h1">Live Match Centre</h1>
          <p class="bbl-sub">Round ${r} · ESPN ball-by-ball scored with SuperCoach's formula (98.5% exact on every BBL|15 match). Times AEDT.</p></div>
        ${status}
      </div>
      ${demo ? `<div class="slv-demo"><b>Demo</b><span>A real BBL|15 match (Renegades v Stars, 10 Jan 2026) replayed as if live, with a demo squad. Nothing is saved.</span><button type="button" class="slv-btn ghost" data-slv-exitdemo style="margin-left:auto">Exit demo</button></div>` : ""}
      ${tickerHtml(data, fxs, yoursByTeam)}
      <div class="slv-grid">
        ${squadCardHtml(data, info, lines)}
        ${matchCardHtml(data, sel, yours, info)}
      </div>
    </div>`;
    if (!pollTimer && !inflight) refresh();
  }

  // ---------------- events (delegated once)
  document.addEventListener("click", (e) => {
    const el = document.getElementById("liveViewRoot");
    if (!el || !el.contains(e.target)) return;
    const fx = e.target.closest("[data-slv-fx]");
    if (fx) { selectedFx = fx.dataset.slvFx; render(); return; }
    const tb = e.target.closest("[data-slv-team]");
    if (tb) { teamTab[tb.dataset.slvTfx] = tb.dataset.slvTeam; render(); return; }
    if (e.target.closest("[data-slv-demo]")) { previewMock(); return; }
    if (e.target.closest("[data-slv-exitdemo]")) { exitDemo(); return; }
    const go = e.target.closest("[data-slv-go]");
    if (go) { location.hash = `#${go.dataset.slvGo}`; return; }
    const row = e.target.closest("[data-pid]");
    if (row && S() && S().openInspector) S().openInspector(Number(row.dataset.pid));
  });
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    const row = e.target.closest && e.target.closest("#liveViewRoot .slv-row[data-pid]");
    if (row) { e.preventDefault(); S().openInspector(Number(row.dataset.pid)); }
  });

  function previewMock() {
    demo = true;
    return startDemo().then(() => { if (visible()) render(); else location.hash = "#live"; });
  }
  function exitDemo() {
    demo = false;
    demoFixture = null;
    delete matches[`demo-${DEMO_EVENT}`];
    selectedFx = null;
    try {
      const u = new URL(location.href);
      u.searchParams.delete("live_demo");
      history.replaceState(null, "", u.pathname + u.search + u.hash);
    } catch (e) { /* ignore */ }
    render();
  }

  function anyLive() {
    const data = S() && S().data;
    if (!data || !data.fixtures) return false;
    return roundFixtures(data).some((f) => fxState(f) === "in");
  }

  // start polling on load if a match is on, even before the Live tab is opened (keeps anyLive honest)
  setTimeout(() => { if (S() && S().data) refresh(); }, 1500);

  root.SCLabLive = Object.assign({}, core, {
    render, anyLive, previewMock, exitDemo, refresh,
    _state: () => ({ matches, selectedFx, demo, polling: !!pollTimer }),
  });
})(typeof window !== "undefined" ? window : typeof globalThis !== "undefined" ? globalThis : this);
