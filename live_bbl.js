/* SCLab BBL: Live Match Centre (live_bbl.js) -> window.SCLabLive
 *
 * ESPN cricket (league 8044) scoreboard + match summary, read in the browser (CORS open, free),
 * scored with SuperCoach BBL's formula (scoring_bbl.js). No server.
 *
 *   core (also runs in Node for tests): parseSummary(espnSummary) -> match with per-player stat lines,
 *     scorePlayer(line), matchPlayers(parsed, scPlayers, teams) -> {espnAthleteId: scPlayerId}.
 *   UI: render() into #liveViewRoot: round match strip, your squad live (best 11 of 12 + captain x2,
 *     VC x2 if the captain doesn't play), scorecard + SuperCoach breakdown.
 *
 * Network rules: nothing is fetched for a match before its start time (so zero requests and zero
 * console errors before Round 1); summaries are polled every 30 s ONLY while a match is live;
 * finished matches are cached in localStorage (sclab_live_box_v3) and never fetched again.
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
  const CACHE_KEY = "sclab_live_box_v3";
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
        limit: num(/\/[ ]*(\d+)\s*ov/i.exec(l.score || "")?.[1]) || 20,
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
            // Bowled dismissals can have a blank dismissalCard even with outs=1.
            const description = String(out?.shortText || out?.dismissalCard || card).trim()
              .replace(/&(?:amp;)?dagger;/gi, "\u2020").replace(/&amp;/g, "&");
            const retired = /retired (hurt|ill|not out)/i.test(description);
            const dismissed = num(s.outs)>0 || (!retired && !!description && !/not out/i.test(description));
            const notOut = !dismissed && (retired || /not out/i.test(description) ||
              num(s.notouts)>0 || !!batting?.active || !!r.active);
            const b = { id, runs: num(s.runs), balls: num(s.ballsFaced), fours: num(s.fours), sixes: num(s.sixes),
                        order: num(s.battingPosition) || 99, dismissal: description || (dismissed ? "Out" : notOut ? "not out" : ""),
                        notOut, dismissed, retired, active: notOut && !retired && !!(batting?.active || r.active) };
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
    const period = num(comp.status?.period) || list.at(-1)?.period;
    const current = list.find(i => i.period === period);
    const battingTeam = String(comp.status?.battingTeamId || current?.batTeam || "");
    // ESPN flags both bowlers from the last two overs as active. Only an
    // incomplete over identifies the bowler reliably between deliveries.
    const bowling = current?.bowling.filter(w => w.balls % 6 !== 0) || [];
    const detail = [st.detail,st.shortDetail,comp.status?.summary].join(" ");
    const interval = /innings break|between innings/i.test(detail);
    const completed = new Set();
    for (const team of teams) for (const line of team.innings) {
      // ESPN can keep isCurrent and the last pair active after the final ball.
      if (state === "post" || line.period < period || num(line.overs) >= line.limit ||
          line.wickets >= 10 || (line.target > 0 && line.runs >= line.target) ||
          /^(complete|all out|target reached)$/i.test(line.description) ||
          (interval && line.period === 1)) {
        completed.add(team.espnId);
        line.isCurrent = false;
      }
    }
    const between = interval || completed.has(battingTeam) || /rain delay|suspended/i.test(detail);
    for (const p of Object.values(players)) {
      const bat = p.bat;
      const finished = completed.has(p.team);
      if (finished && bat) bat.active = false;
      const result = bat?.dismissed ? "Out" : bat?.retired ? "Retired hurt" : bat?.notOut ? "Not out" :
        finished && p.xi && !p.batted ? "Didn't bat" : "";
      p.status = result;
      if (state !== "in" || !p.xi || !battingTeam || between) continue;
      if (p.team === battingTeam) {
        p.status = bat?.active ? "Batting" : result || (p.batted ? "Batted" : "Yet to bat");
      } else {
        const bowlingNow = bowling.length === 1 && bowling[0].id === p.id;
        p.status = bowlingNow ? "Bowling" : "Fielding";
      }
    }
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
    const candidate = capMissed ? vcId : captainId;
    const doubler = fieldIds.includes(candidate) ? candidate : null;
    let total = 0;
    for (const r of rows) if (counted.has(r.id)) total += r.pts * (r.id === doubler ? 2 : 1);
    const dropped = rows.length > count ? sorted[sorted.length - 1].id : null;
    return { total, counted, dropped, doubler };
  }

  function statLine({ pl }) {
    const l = pl.line, out = [];
    if (pl.batted) out.push(l.runs + (pl.bat?.notOut ? "*" : "") + " (" + l.balls + ")");
    if (pl.bowled) out.push(l.wickets + "/" + l.conceded + " (" + (pl.bowl?.overs ?? 0) + ")");
    if (l.catches) out.push(l.catches + " ct");
    if (l.runouts) out.push(l.runouts + " ro");
    if (l.stumpings) out.push(l.stumpings + " st");
    return out.join(" · ") || "XI";
  }

  // Keep points round-wide, but isolate the live fixture even before its XI arrives.
  function displayBits(row) {
    const live = row.bits.filter(b => b.st === "in");
    return live.length ? live : row.bits;
  }

  function totals(info, rows, count = 11) {
    const score = key => squadTotal(info.field, Object.fromEntries(info.field.map(id => {
      const row = rows[id];
      return [id, { pts: row[key], played: row.played, done: row.done }];
    })), info.captainId, info.vcId, count);
    return { now: score("pts"), finish: score("heading"), before: score("proj") };
  }

  function summaryLine(row, dropped) {
    const bits = displayBits(row);
    const parts = dropped ? ["Not counted"] : [];
    for (const b of bits) {
      if (b.pl) parts.push(statLine(b));
      else if (b.waiting) parts.push("Pending");
      else if (b.dnp) parts.push("DNP");
    }
    if (row.outThisRound) parts.push("Out");
    else if (!bits.length) parts.push("Bye");
    else if (row.left) parts.push(row.left + " to play");
    return parts.join(" · ") || "—";
  }

  // Replay deliveries in order so threshold changes include losses as well as gains.
  function buildFeed(items) {
    const lines = new Map(), seen = new Set(), rows = [];
    for (const x of items) {
      const a = x.batsman, b = x.bowler, o = x.over;
      if (!a?.athlete?.id || !b?.athlete?.id || !o || (x.id != null && seen.has(x.id))) continue;
      seen.add(x.id);
      const before = new Map();
      function touch(player) {
        const id = String(player.athlete.id);
        if (!lines.has(id)) lines.set(id, emptyLine());
        const line = lines.get(id);
        if (!before.has(id)) before.set(id, { name: player.athlete.displayName, score: scorePlayer(line) });
        return line;
      }
      Object.assign(touch(a), {runs:a.totalRuns, balls:a.faced, fours:a.fours, sixes:a.sixes});
      const bowl = touch(b);
      Object.assign(bowl, {bowlBalls:b.balls, wickets:b.wickets, maidens:b.maidens, conceded:b.conceded});
      if (o.wide) bowl.wides++;
      if (o.noBall) bowl.noballs++;
      if (!o.wide && !o.noBall && x.scoreValue === 0) bowl.dots++;
      const d = x.dismissal;
      if (d?.dismissal) {
        const f = d.fielder?.athlete?.id ? d.fielder : null;
        if (/caught/i.test(d.type) && (f || /bowled/i.test(d.type))) touch(f || b).catches++;
        else if (f && /stump/i.test(d.type)) touch(f).stumpings++;
        else if (f && /run.?out/i.test(d.type)) touch(f).runouts++;
        if (d.batsman?.athlete?.id) touch(d.batsman);
      }
      const changes = [];
      for (const [id, old] of before) {
        const now = scorePlayer(lines.get(id)), parts = {};
        for (const [key, value] of Object.entries(now.parts)) {
          if (value !== old.score.parts[key]) parts[key] = value - old.score.parts[key];
        }
        if (Object.keys(parts).length) changes.push({id, name:old.name, delta:now.total-old.score.total, total:now.total, parts});
      }
      rows.push({period:x.period, over:o.overs, text:x.shortText || "", wicket:!!d?.dismissal,
        ids:[...before.keys()], changes});
    }
    return rows.reverse();
  }

  function topScorers(rows) {
    return rows.filter(r => r.played)
      .sort((a,b) => b.pts - a.pts || a.p.name.localeCompare(b.p.name))
      .slice(0, 10);
  }

  const core = { topScorers, buildFeed, statLine, summaryLine, totals, normName, parseSummary, dotCorrections, scorePlayer, matchPlayers, clockState, squadTotal, creditRunOutFallback,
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
    return demo && demoFixture && visible() ? [demoFixture, ...list] : list;
  }
  function teamFixtures(data, team) {
    return roundFixtures(data).filter((f) => f.home === team || f.away === team);
  }
  /** pre / in / post for a fixture: ESPN's word once read, else the clock. */
  function fxState(f) {
    const m = f.espn_event_id && matches[f.espn_event_id];
    if (m && m.state !== "pre") return m.state; // ESPN knows best (rain delays, overruns)
    return f.status === "post" ? "post" : clockState(f, nowMs());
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
    else if (["squad", "versus"].includes(S().state.nav)) root.SCLabTools.refresh();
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
    if (document.hidden) return;
    const retry = roundFixtures(data).some(f => errors[f.espn_event_id] && f.status !== "post");
    const next = Math.min(...roundFixtures(data).filter(f => fxState(f) === "pre")
      .map(f => Date.parse(f.start) - PRE_FETCH_MIN * 60e3 - now));
    if (active || retry) pollTimer = setTimeout(refresh, POLL_MS);
    else if (Number.isFinite(next) && next > 0) pollTimer = setTimeout(refresh, Math.min(next, 2147483647));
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
    parsed.detail = "Demo replay";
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

  function athleteId(id) {
    const data = S().data;
    for (const m of Object.values(matches)) {
      if (!m || m.demo) continue;
      if (!m._map) Object.defineProperty(m, "_map", { value: matchPlayers(m, data.players, data.teams), enumerable:false });
      const eid = Object.keys(m._map).find(k => m._map[k] === id);
      if (eid) return eid;
    }
    return null;
  }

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
      } else if (!matches[f.espn_event_id] && f.status !== "post") {
        bits.push({ f, st, waiting: true });
        rest += ppg;
      } else bits.push({ f, st, dnp: true });
    }
    // Replace settled estimates with the published round subtotal, keeping any later match.
    const official = p.rounds?.find(h => h.round === r && h.games > 0);
    const settled = bits.filter(b => b.f.status === "post");
    let officialPoints = null;
    if (!(demo && visible()) && official && settled.length && official.games <= settled.length &&
        settled.every(b => b.st === "post")) {
      officialPoints = official.points;
      pts = officialPoints + bits.filter(b => !settled.includes(b) && b.sc).reduce((sum,b) => sum + b.sc.total, 0);
      played = true;
      let missing = official.games - settled.filter(b => b.pl).length;
      for (const b of settled) if (!b.pl && missing > 0) { b.dnp = false; b.official = true; missing--; }
    }
    const done = bits.every(b => b.st === "post" && !b.waiting);
    const heading = Math.round(pts + rest);
    // price if he finishes on this pace (SuperCoach's formula, pricing_bbl.js)
    let dPrice = null;
    const PR = root.SCLAB_PRICING;
    const games = fxs.length - r_dnp(bits);
    if (PR && games > 0) {
      const formHistory = (p.rounds || []).filter((h) => h.final && h.round < r).map((h) => [h.round, h.points, h.games, h.price]);
      try { dPrice = PR.projectPrice({ price: p.price, points: heading, games, formHistory, K: data.pricing && data.pricing.K }) - p.price; } catch (e) { dPrice = null; }
    }
    const proj = outThisRound ? 0 : Math.round(p.proj?.round ?? ppg * fxs.length);
    return { p, pts, played, done, left, liveNow, heading: left === fxs.length ? proj : heading,
      bits, dPrice, outThisRound, officialPoints, proj };
  }

  function roundRows(data, players) {
    const lines = roundLines(data);
    return Object.fromEntries(players.map(p => [p.id, playerRound(data, p, lines[p.id])]));
  }

  // matches he missed (not in the XI) don't count as games for the price
  const r_dnp = (bits) => bits.filter((b) => b.dnp).length;

  // ---------------- CSS (scoped, brand tokens only)
  function injectCss() {
    if (document.getElementById("sclabLiveCss")) return;
    const st = document.createElement("style");
    st.id = "sclabLiveCss";
    st.textContent = `
.slv { gap: 16px; }
.slv-head { display: flex; align-items: flex-end; justify-content: space-between; gap: 20px; flex-wrap: wrap; padding: 0 2px; }
.slv-livebat { display: inline-block; width: 5px; height: 5px; border-radius: 50%; background: var(--up); margin-left: 2px; flex-shrink: 0; }
.slv-status { display: inline-flex; align-items: center; gap: 9px; font: 500 14px/1 var(--ui); color: var(--ink-2); white-space: nowrap; padding-bottom: 4px; }
.slv-status b { color: var(--down); font-weight: 600; }
.slv-status b.idle { color: var(--ink); font-weight: 500; }
.slv-status .num { color: var(--ink); }
.slv-demo {
  display: flex; align-items: center; gap: 16px; padding: 11px 18px;
  background: var(--surface) var(--panel-grain) repeat; border: 1px solid var(--line); border-radius: 10px;
  box-shadow: var(--island-shadow); font: 400 14px/1.4 var(--ui); color: var(--ink-2);
}
.slv-demo b { font: 600 11px/1 var(--ui); letter-spacing: 0.07em; text-transform: uppercase; color: var(--brand-ink); white-space: nowrap; }
.slv-demo .btn { margin-left: auto; }
.slv-ticker { display:flex; gap:8px; overflow-x:auto; padding:9px 12px; background:var(--surface) var(--panel-grain); border:1px solid var(--line); border-radius:10px; box-shadow:var(--island-shadow); scrollbar-width:thin; scrollbar-color:var(--ink-3) transparent }
.slv-day { flex:none; border:1px solid rgba(var(--day),.34); background:rgba(var(--day),.055); border-radius:8px; padding:6px 8px }
.slv-day-label { display:flex; justify-content:space-between; gap:8px; color:rgb(var(--day)); padding:0 4px; font:600 12px/1 var(--ui); margin-bottom:5px }
.slv-day-label span { color:var(--ink-3); font-weight:400 }
.slv-games { display:flex; gap:6px }
.slv-games .slv-fx { width:148px; flex:none; min-width:0; text-align:left; padding:6px 10px; background:transparent; border:0; cursor:pointer }
.slv-fx + .slv-fx { border-left:1px solid var(--line) }
.slv-fx:hover { background:var(--hov) }
.slv-fx.sel { background:var(--sel,var(--mine)) }
.slv-fx-top { display:flex; justify-content:space-between; align-items:center; font:400 11px/1.2 var(--ui); color:var(--ink-3); margin-bottom:4px }
.slv-games .slv-fx-team { height:19px; font-size:12.5px; gap:4px }
.slv-games .slv-fx-team .slv-sc { font-size:13px; font-weight:600 }
.slv-games .slv-sc small { font-size:10px }
.slv-games img { width:16px; height:16px }
.slv-state { display: inline-flex; align-items: center; gap: 6px; font: 400 12.5px/1 var(--ui); color: var(--ink-2); white-space: nowrap; }
.slv-state.live { font: 600 11px/1 var(--ui); letter-spacing: 0.07em; text-transform: uppercase; color: var(--down); }
.slv-state.final { color: var(--ink-2); }
.slv-mine-t { display: inline-flex; align-items: center; gap: 5px; font: 400 12.5px/1 var(--num); color: var(--ink-3); }
.slv-mine-t svg.ic { width: 12px; height: 12px; color: var(--brand-ink); }
.slv-fx-team { display: flex; align-items: center; justify-content: space-between; gap: 8px; font: 500 14px/1 var(--ui); color: var(--ink); white-space: nowrap; }
.slv-fx-team.dim { color: var(--ink-2); }
.slv-fx-team .slv-sc { font: 400 15.5px/1 var(--num); flex-shrink: 0; }
.slv-fx-team .slv-sc small { font: 400 12px var(--num); color: var(--ink-3); margin-left: 3px; }
.slv-fx-foot { font: 400 12.5px/1.2 var(--ui); color: var(--ink-3); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.slv-logo { width: 18px; height: 18px; object-fit: contain; flex-shrink: 0; }
.slv-tname { display: inline-flex; align-items: center; gap: 8px; min-width: 0; }
.slv-livebat { display: inline-block; width: 5px; height: 5px; border-radius: 50%; background: var(--up); margin-left: 2px; flex-shrink: 0; }
.slv-status { display:inline-block; font:700 10px/14px var(--ui); text-transform:uppercase; letter-spacing:.035em; padding:0 5px; border-radius:4px; margin-right:5px; color:#c5cfdf; background:#26303c; white-space:nowrap; vertical-align:top }
.slv-status.is-out { color:#ffb2a4; background:#50231f }
.slv-status.is-batting { color:#78ffbd; background:#10432e }
.slv-status.is-bowling { color:#8de3ff; background:#103e54 }
.slv-status.is-yet { color:#ffda8d; background:#44341a }
.slv-side { display:grid; min-width:0; gap:14px; grid-template-columns:minmax(0,1fr); }
.slv-leaders .slv-leader { width:100%; display:grid; grid-template-columns:18px 26px minmax(0,1fr) auto 38px; gap:7px; align-items:center; padding:6px 0; border-bottom:1px solid var(--line); color:var(--ink-2); font:12px var(--ui); text-align:right; font-variant-numeric:tabular-nums; }
.slv-leader .bbl-avatar { width:26px; height:26px; }
.slv-leader .slv-name { text-align:left; min-width:0; color:var(--ink); font-size:13px; }
.slv-leader strong { color:var(--ink); font-size:16px; }
.slv-leader.owned { background:var(--mine-2); }
.slv-leader small { color:#89b6ff; font-size:10px; }
.slv-leader:hover { background:var(--hov); }
.slv-grid { display: grid; grid-template-columns: clamp(410px,31%,468px) minmax(0, 1fr); gap: 14px; align-items: start; }
.slv-card {
  min-width: 0; background: var(--surface) var(--panel-grain) repeat;
  border: 1px solid var(--line); border-radius: 10px; padding: 16px 20px; box-shadow: var(--island-shadow);
}
.slv-card-head { padding: 0 0 11px; border-bottom: 1px solid var(--line); display: flex; justify-content: space-between; align-items: flex-end; gap: 12px; }
.slv-card-title { font: 400 22px/1.1 var(--serif); letter-spacing: -0.022em; color: var(--ink); }
.slv-card-note { font: 400 12.5px/1.3 var(--ui); color: var(--ink-3); margin-top: 5px; }
.slv-total { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); border-bottom: 1px solid var(--line); }
.slv-total > div { padding: 12px 0 14px; display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.slv-total > div + div { padding-left: 18px; border-left: 1px solid var(--line); }
.slv-total .k { font: 500 12.5px/1 var(--ui); color: var(--ink-3); white-space: nowrap; }
.slv-total .v { font: 400 36px/1 var(--num); letter-spacing: -0.03em; color: var(--ink); white-space: nowrap; }
.slv-total .v.sm { font-size: 24px; padding-top: 12px; color: var(--ink-2); }
.slv-sec { font: 500 12.5px/1 var(--ui); color: var(--ink-3); padding: 12px 0 7px; border-bottom: 1px solid var(--line); display: flex; justify-content: space-between; gap: 12px; }
.slv-row { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 10px; align-items: center; padding: 8px 6px; margin: 0 -6px; border-bottom: 1px solid var(--line); cursor: pointer; transition: background-color 90ms ease; }
.slv-row:hover { background: var(--hov); }
.slv-row.is-live { background: rgba(95, 195, 154, 0.075); }
.slv-row.is-out { background: rgba(232, 115, 90, 0.08); }
.slv-row.is-live .slv-pts .big { color: #86e0b9; }
[data-theme="light"] .slv-row.is-live .slv-pts .big { color: #166544; }
.slv-live-tag { display: inline-flex; align-items: center; padding: 1px 5px; border-radius: 3px; font: 600 10px/1.25 var(--ui); letter-spacing: 0.03em; background: rgba(95, 195, 154, 0.14); color: #7cd8b1; flex-shrink: 0; }
[data-theme="light"] .slv-live-tag { color: #166544; }
.slv-row.dropped .slv-name, .slv-row.bench .slv-name, .slv-row.dropped .big, .slv-row.bench .big { color: var(--ink-2); }
.slv-name { display: flex; align-items: center; gap: 8px; font: 500 14px/1.2 var(--ui); color: var(--ink); min-width: 0; }
.slv-name .n { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.slv-name .t-badge { min-width: 0; font-size: 12px; gap: 5px; color: var(--ink-3); }
.slv-name .t-logo { width: 16px; height: 16px; }
.slv-cap { font: 400 16px/1 var(--serif); color: var(--brand-ink); flex-shrink: 0; }
.slv-cap.vc { color: var(--ink-2); }
.slv-sub { display: flex; align-items: center; gap: 0 8px; flex-wrap: wrap; font: 400 12px/1.25 var(--ui); color: var(--ink-3); margin-top: 3px; }
.slv-performance { flex-basis:100%; line-height:1.55; color:var(--ink-2); }
.slv-performance b { display:block; font-weight:500; color:var(--ink); }
.slv-sub .m { font-family: var(--num); }
.slv-sub .live-dot { width: 5px; height: 5px; }
.slv-pts { text-align: right; }
.slv-pts .big { font: 400 22px/1 var(--num); letter-spacing: -0.01em; color: var(--ink); white-space: nowrap; }
.slv-pts .big.wait { color: var(--ink-3); }
.slv-pts .hd { font: 400 12px/1 var(--num); color: var(--ink-3); margin-top: 4px; white-space: nowrap; }
.slv-x2 { font: 400 13px var(--num); color: var(--brand-ink); margin-left: 4px; }
.slv-up { color: var(--up); } .slv-down { color: var(--down); }
.slv-empty { padding: 28px 0; display: flex; flex-direction: column; align-items: flex-start; gap: 12px; font: 400 14px/1.5 var(--ui); color: var(--ink-2); }
.slv-empty b { font: 400 22px/1.1 var(--serif); color: var(--ink); }
.slv-empty .acts { display: flex; gap: 8px; }
.slv-match { display: grid; grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr); gap: 24px; align-items: end; padding: 4px 0 22px; border-bottom: 1px solid var(--line); }
.slv-mteam { display: flex; flex-direction: column; gap: 14px; min-width: 0; }
.slv-mteam.r { align-items: flex-end; text-align: right; }
.slv-mteam .nm { display: inline-flex; align-items: center; gap: 12px; font: 400 26px/1.1 var(--serif); letter-spacing: -0.022em; color: var(--ink); min-width: 0; }
.slv-mteam .nm img { width: 30px; height: 30px; object-fit: contain; }
.slv-mteam .scr { font: 400 60px/0.9 var(--num); letter-spacing: -0.03em; color: var(--ink); white-space: nowrap; }
.slv-mteam .scr small { font: 400 16px var(--num); color: var(--ink-3); letter-spacing: 0; margin-left: 8px; }
.slv-mteam .scr.dim { color: var(--ink-3); }
.slv-mteam.trail .scr { color: var(--ink-2); }
.slv-mid { display: flex; flex-direction: column; align-items: center; gap: 9px; padding-bottom: 8px; text-align: center; font: 400 13.5px/1.2 var(--ui); color: var(--ink-3); max-width: 220px; }
.slv-result { font: 400 14.5px/1.4 var(--ui); color: var(--ink); padding: 13px 0; border-bottom: 1px solid var(--line); }
.slv-feed { max-height: 350px; overflow: auto; font: 13px/1.5 var(--ui); font-variant-numeric: tabular-nums; }
.slv-ball { display:grid; grid-template-columns:44px 1fr; gap:8px; padding:9px; border-bottom:1px solid var(--line); }
.slv-ball.owned { background:rgba(80,130,255,.09); box-shadow:inset 2px 0 #719eff; }
.slv-ball>span { font-size:11px; color:var(--ink-2); }
.slv-ball>span strong { font-size:14px; }
.slv-change { display:flex; justify-content:space-between; gap:8px; color:var(--ink-2); font-size:12px; }
.slv-change>span:last-child { white-space:nowrap; }
.slv-bonus { color:#ffcb75; font-weight:600; }
.slv-wicket { color:#ff8875; }
.slv-tabs-row { display: flex; justify-content: space-between; align-items: flex-end; gap: 14px; padding: 24px 0 16px; border-bottom: 1px solid var(--line); flex-wrap: wrap; }
.slv-tabs { display: inline-flex; border: 1px solid var(--line); overflow: hidden; }
.slv-tab { display: inline-flex; align-items: center; gap: 9px; padding: 9px 15px; font: 500 13.5px/1 var(--ui); color: var(--ink-2); transition: color 120ms ease, background-color 120ms ease; }
.slv-tab + .slv-tab { border-left: 1px solid var(--line); }
.slv-tab:hover { color: var(--ink); }
.slv-tab.on { background: var(--raise); color: var(--ink); }
.slv-tab .num { color: var(--ink-3); }
.slv-tab.on .num { color: var(--ink-2); }
.slv-tablewrap { overflow-x: auto; }
.slv-table { width: 100%; border-collapse: collapse; }
.slv-table th { text-align: right; font: 500 13px/1 var(--ui); color: var(--ink-3); padding: 14px 12px 12px; border-bottom: 1px solid var(--line); white-space: nowrap; }
.slv-table th:first-child, .slv-table td:first-child { text-align: left; padding-left: 12px; }
.slv-table th:last-child, .slv-table td:last-child { padding-right: 12px; }
.slv-table td { padding: 13px 12px; border-bottom: 1px solid var(--line); text-align: right; font: 400 15px/1.2 var(--num); color: var(--ink-2); white-space: nowrap; }
.slv-table td.pl { font-family: var(--ui); min-width: 170px; white-space: normal; }
.slv-table td.pl .nm { display: inline-flex; align-items: center; gap: 8px; flex-wrap: wrap; font: 500 15px/1.2 var(--ui); color: var(--ink-2); }
.slv-table tr.yours td.pl .nm { color: var(--ink); }
.slv-table td.pl .nm .tag { font-weight: 400; color: var(--ink-3); }
.slv-table td.pl .ds { font: 400 12.5px/1.2 var(--ui); color: var(--ink-3); margin-top: 4px; }
.slv-table td.sc { font: 400 21px/1 var(--num); color: var(--ink); }
.slv-table td.z { color: var(--dimline); }
.slv-table tr.yours td { background: var(--mine); }
.slv-table tr[data-pid] { cursor: pointer; }
.slv-table tr[data-pid]:hover td { background: var(--hov); }
.slv-table tr.yours[data-pid]:hover td { background: var(--mine-2); }
.slv-table svg.mine { width: 13px; height: 13px; color: var(--brand-ink); }
.slv-pre { padding: 22px 0; display: flex; flex-direction: column; gap: 14px; font: 400 14px/1.5 var(--ui); color: var(--ink-2); }
.slv-pre .cd { font: 400 44px/1 var(--num); letter-spacing: -0.03em; color: var(--ink); }
.slv-pre .when { margin-top: 8px; color: var(--ink-3); }
.slv-mini .slv-row { cursor: pointer; }
.slv-err { padding: 12px 0; font: 400 13.5px/1.4 var(--ui); color: var(--down); border-bottom: 1px solid var(--line); }
.slv-row:focus-visible, .slv-fx:focus-visible, .slv-tab:focus-visible { outline: 1.5px solid var(--brand-ink); outline-offset: -1.5px; }
@media (max-width: 1100px) { .slv-grid { grid-template-columns: 1fr; gap: 16px; } }
@media (max-width: 760px) {
  .bbl-page.slv { padding-top: 8px; gap: 8px; }
  .slv-head { align-items: baseline; gap: 8px; }
  .slv-head .page-sub { display: none; }
  .slv-status { font-size: 12px; gap: 6px; padding-bottom: 0; }
  .slv-demo { padding: 7px 12px; border-radius: 8px; gap: 8px; font-size: 12px; flex-wrap: nowrap; }
  .slv-demo span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
  .slv-demo .btn { padding: 5px 9px; font-size: 11.5px; flex-shrink: 0; }
  .slv-ticker { padding: 6px 20px 6px 6px; border-radius: 8px; gap: 6px; }
  .slv-fx { min-width: 146px; padding: 7px 10px; gap: 4px; }
  .slv-fx-top, .slv-fx-foot { font-size: 10.5px; }
  .slv-fx-team { font-size: 12.5px; }
  .slv-fx-team .slv-sc { font-size: 13.5px; }
  .slv-logo { width: 15px; height: 15px; }
  .slv-grid { gap: 10px; }
  .slv-card { padding: 10px 12px; border-radius: 8px; }
  .slv-card-head { padding-bottom: 7px; align-items: baseline; }
  .slv-card-title { font-size: 18px; }
  .slv-card-note { font-size: 11px; margin-top: 2px; }
  .slv-total > div { padding: 7px 0 8px; gap: 3px; }
  .slv-total > div + div { padding-left: 10px; }
  .slv-total .k { font-size: 10.5px; }
  .slv-total .v { font-size: 23px; }
  .slv-total .v.sm { font-size: 18px; padding-top: 5px; }
  .slv-sec { padding: 7px 0 5px; font-size: 11px; }
  .slv-row { padding: 5.5px 0; gap: 8px; }
  .slv-name { font-size: 13px; gap: 5px; }
  .slv-name .t-badge { font-size: 11px; }
  .slv-name .t-logo { width: 14px; height: 14px; }
  .slv-sub { font-size: 11px; margin-top: 1px; }
  .slv-pts .big { font-size: 17px; }
  .slv-pts .hd { font-size: 10.5px; margin-top: 1px; }
  .slv-hide-sm { display: none; }
  .slv-table td.pl { min-width: 128px; }
  .slv-table td.sc { font-size: 18px; }
  .slv-match { gap: 10px; }
  .slv-mteam .nm { font-size: 17px; gap: 8px; }
  .slv-mteam .nm img { width: 22px; height: 22px; }
  .slv-mteam .scr { font-size: 34px; }
  .slv-mteam .scr small { display: block; margin: 6px 0 0; font-size: 12.5px; }
  .slv-mid { max-width: 90px; font-size: 12px; }
}
`;
    document.head.appendChild(st);
  }

  // ---------------- pieces
  const icon = (n, cls) => (S() && S().ic ? S().ic(n, cls) : "");
  function teamLogo(data, code, cls) {
    const t = data.teams && data.teams[code];
    const logo = t && t.espn && t.espn.logo;
    return logo ? `<img class="${cls || "slv-logo"}" src="${esc(logo)}" alt="" loading="lazy" onerror="this.hidden=true" />` : "";
  }
  function inningsOf(m, data, code) {
    if (!m) return null;
    const espnId = data.teams[code] && data.teams[code].espn && data.teams[code].espn.id;
    const t = (m.teams || []).find((x) => x.espnId === String(espnId));
    if (!t || !t.innings.length) return null;
    const i = t.innings[t.innings.length - 1];
    return { runs: i.runs, wickets: i.wickets, overs: i.overs, batting: m.state === "in" && i.isBatting && i.isCurrent };
  }
  function scoreHtml(inn) {
    if (!inn) return "";
    const w = inn.wickets >= 10 ? "" : `/${inn.wickets}`;
    return `${inn.runs}${w}<small>(${esc(inn.overs)})</small>`;
  }
  function stateFor(f, st) {
    if (st === "in") return `<span class="slv-state live"><span class="live-dot"></span>Live</span>`;
    if (st === "post") return `<span class="slv-state final">Final</span>`;
    return `<span class="slv-state">${esc(countdown(new Date(f.start).getTime() - nowMs()))}</span>`;
  }

  function tickerHtml(data, fxs, yoursByTeam) {
    const days = new Map();
    const hues = ["91,134,240","95,195,154","217,178,106","149,228,236","232,115,90"];
    for (const f of fxs) {
      const day = new Date(f.start).toLocaleDateString("en-AU",{weekday:"short",day:"numeric",month:"short",timeZone:"Australia/Sydney"});
      if (!days.has(day)) days.set(day,[]);
      days.get(day).push(f);
    }
    const card = f => {
      const st = fxState(f);
      const m = matches[f.espn_event_id];
      const n = (yoursByTeam[f.home] || 0) + (yoursByTeam[f.away] || 0);
      const row = (code) => {
        const inn = st !== "pre" ? inningsOf(m, data, code) : null;
        return `<div class="slv-fx-team ${inn && !inn.batting && st === "in" ? "dim" : ""}"><span class="slv-tname">${teamLogo(data, code)}${esc(code)}${inn && inn.batting ? `<span class="slv-livebat" title="Batting"></span>` : ""}</span><span class="slv-sc">${inn ? scoreHtml(inn) : st === "pre" ? "" : "&ndash;"}</span></div>`;
      };
      const foot = st === "post" && m && m.result ? m.result : st === "pre" ? `${fmtStart(f.start)} AEDT` : f.demo ? "BBL|15 replay, 10 Jan 2026" : (f.venue_short || f.venue || "");
      const clock = new Date(f.start).toLocaleTimeString("en-AU",{hour:"numeric",minute:"2-digit",timeZone:"Australia/Sydney"});
      const selected = String(selectedFx) === String(f.id);
      return `<button type="button" class="slv-fx ${selected?"sel":""}" title="${esc(foot)}" data-slv-fx="${esc(f.id)}" aria-pressed="${selected}">
        <div class="slv-fx-top">${st==="pre"?clock:stateFor(f,st)}${n?`<span class="slv-mine-t">${n} yours</span>`:""}</div>
        ${row(f.home)}${row(f.away)}
      </button>`;
    };
    return `<div class="slv-ticker" aria-label="Round schedule, Sydney time">${[...days].map(([day,games],i)=>
      `<section class="slv-day" style="--day:${hues[i%hues.length]}">
        <div class="slv-day-label">${day}<span>${games.length} game${games.length===1?"":"s"}</span></div>
        <div class="slv-games">${games.map(card).join("")}</div>
      </section>`).join("")}</div>`;
  }

  function availTag(p) {
    const a = p.avail;
    if (!a) return "";
    return `<span class="avail-tag" title="${esc(a.note)}">${esc(a.tag)}</span>`;
  }

  function statusBadge(pl) {
    if (!pl?.status) return "";
    const kind = pl.status.split(" ")[0].toLowerCase();
    return `<span class="slv-status is-${kind}">${esc(pl.status)}</span>`;
  }

  function squadRowHtml(data, info, r, opts) {
    const p = r.p;
    const SC = S();
    const isC = info.captainId === p.id, isV = info.vcId === p.id;
    const doubled = opts.doubler === p.id;
    const x = doubled ? 2 : 1;
    const tools = root.SCLabTools;
    return `<div title="${esc(p.name)} · ${esc(summaryLine(r,opts.dropped))}" class="slv-row ${r.liveNow ? "is-live":""} ${opts.dropped?"dropped":""} ${opts.bench?"bench":""}" data-pid="${p.id}" tabindex="0">
      ${tools.avatar(p)}
      <div style="min-width:0"><div class="slv-name">${isC || isV ? `<span class="slv-cap">${isC?"C":"VC"}${doubled?" ×2":""}</span>`:""}<span class="n">${esc(p.name)}</span>${availTag(p)}<span class="slv-pips" aria-hidden="true">${r.bits.map(b=>`<i class="${b.st}"></i>`).join("")}</span></div>
      <div class="slv-brief">${statusBadge(displayBits(r).find(b => b.st === "in")?.pl)}${esc(p.team)} · ${summaryLine(r,opts.dropped)}</div></div>
      ${tools.game(r,x)}${tools.points(r,x)}</div>`;
  }

  function leadersHtml(data, lines, yours) {
    const leaders = topScorers(data.players.map(p => playerRound(data, p, lines[p.id])));
    const rows = leaders.map(({p, pts, bits}, i) => {
      const games = bits.filter(b => b.pl || b.official).length;
      const mine = yours.has(p.id);
      return `<button type="button" class="slv-leader ${mine?"owned":""}" data-pid="${p.id}">
        <span>${i+1}</span>${root.SCLabTools.avatar(p)}
        <span class="slv-name"><span class="n">${esc(p.name)}</span>${mine?'<small>YOURS</small>':""}</span>
        <span>${games} ${games===1?"game":"games"}</span><strong>${fmtInt(pts)}</strong></button>`;
    }).join("");
    return `<section class="slv-card slv-leaders" aria-label="Highest scorers this week">
      <div class="slv-card-head"><div><div class="slv-card-title">Highest scorers this week</div>
      <div class="slv-card-note">Live round totals &middot; No captain multiplier</div></div></div>
      ${rows || '<div class="slv-pre">No scores yet this round.</div>'}</section>`;
  }

  function squadCardHtml(data, info, lines) {
    if (!info.field.length) {
      return `<div class="slv-card"><div class="slv-card-head"><div><div class="slv-card-title">Your squad</div><div class="slv-card-note">Best 11 of 12, captain doubles</div></div></div>
        <div class="slv-empty"><b>No squad picked yet</b><span>Pick your 17 and every run, wicket and catch they score shows here, ball by ball.</span>
        <div class="acts"><button type="button" class="btn primary" data-slv-go="squad">Build my squad</button>
        <button type="button" class="btn" data-slv-demo>See a demo</button></div></div></div>`;
    }
    const byId = {};
    for (const p of data.players) byId[p.id] = p;
    const rows = (ids) => ids.map((id) => byId[id]).filter(Boolean).map((p) => playerRound(data, p, lines[p.id]));
    const field = rows(info.field), bench = rows(info.bench);
    const count = (data.rules && data.rules.scoring_players) || 11;
    const { now: T, finish: H, before: projBefore } = totals(info, Object.fromEntries(field.map(r => [r.p.id, r])), count);
    const started = field.filter((r) => r.played).length;
    const dropped = field.every((r) => r.played || r.done) ? T.dropped : null;
    const baseline = info.demo ? null : root.SCLabTools.frozenTotal();
    const before = baseline ?? projBefore.total;
    const activity = r => r.bits.some(b => b.st === "in" && b.pl?.status === "Batting") ? 2 : Number(r.liveNow);
    const order = (a,b) => activity(b)-activity(a) || b.pts-a.pts;
    field.sort(order);
    bench.sort(order);
    const hCls = H.total > before ? "slv-up" : H.total < before ? "slv-down" : "";
    return `<div class="slv-card slv-roster">
      <div class="slv-card-head"><div><div class="slv-card-title">${info.demo ? "Demo squad" : "Your squad"}</div><div class="slv-card-note">${started} of ${info.field.length} have played</div></div>
      </div>
      <div class="slv-total">
        <div><span class="k">Scored so far</span><span class="v">${fmtInt(T.total)}</span><progress value="${started}" max="${field.length}" aria-label="Starters played"></progress></div>
        <div><span class="k">Heading for</span><span class="v ${hCls}">${fmtInt(H.total)}</span><small>${signed(H.total-before)} vs proj</small></div>
        <div><span class="k">Projected</span><span class="v sm">${fmtInt(before)}</span></div>
      </div>
      <div class="slv-sec"><span>Starters (${info.field.length})</span><span>This game</span><span>Total</span></div>
      ${field.map((r) => squadRowHtml(data, info, r, { doubler: T.doubler, dropped: dropped === r.p.id })).join("")}
      ${bench.length ? `<div class="slv-sec"><span>Bench (${bench.length}), not counting</span><span></span></div>${bench.map((r) => squadRowHtml(data, info, r, { bench: true })).join("")}` : ""}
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
      const ds = p.bat?.dismissed && p.bat.dismissal !== "Out" ? p.bat.dismissal : "";
      const z = (v) => (v ? "" : "z");
      return `<tr class="${mine ? "yours" : ""}" ${sid ? `data-pid="${sid}"` : ""}>
        <td class="pl"><div class="nm"><span>${esc((sid && scName[sid]) || p.name)}</span>${p.captain ? `<span class="tag" title="Club captain">(c)</span>` : ""}${p.keeper ? `<span class="tag" title="Wicketkeeper">&dagger;</span>` : ""}${mine ? `<span title="In your squad" style="display:inline-flex">${icon("star", "mine")}</span>` : ""}${statusBadge(p)}</div>${ds ? `<div class="ds">${esc(ds)}</div>` : ""}</td>
        <td class="${z(bat)}">${bat || "&ndash;"}</td>
        <td class="slv-hide-sm ${z(l.fours + l.sixes)}">${p.batted ? `${l.fours}/${l.sixes}` : "&ndash;"}</td>
        <td class="${z(bonus)}">${bonus ? `+${bonus}` : "&ndash;"}</td>
        <td class="${z(bowl)}">${bowl || "&ndash;"}</td>
        <td class="slv-hide-sm ${z(econ)}">${econ || "&ndash;"}</td>
        <td class="slv-hide-sm ${z(l.dots)}">${p.bowled ? l.dots : "&ndash;"}</td>
        <td class="slv-hide-sm ${z(ex)}">${ex ? `-${ex}` : "&ndash;"}</td>
        <td class="${z(fld)}">${fld || "&ndash;"}</td>
        <td class="sc">${sc.total}</td>
      </tr>`;
    });
    return `<div class="slv-tablewrap"><table class="slv-table">
      <thead><tr><th>Player</th><th title="Runs (balls)">R (B)</th><th class="slv-hide-sm">4s/6s</th><th title="Strike-rate bonus plus runs bonus">SR+</th><th title="Overs, maidens, runs, wickets">O-M-R-W</th><th class="slv-hide-sm">Econ</th><th class="slv-hide-sm" title="Dot balls (byes and leg-byes don't count)">Dots</th><th class="slv-hide-sm" title="Wides and no-balls, minus 1 each">Ext</th><th title="Catches, run-outs, stumpings">Field</th><th title="SuperCoach points">SC</th></tr></thead>
      <tbody>${rows.join("")}</tbody>
    </table></div>`;
  }

  let teamTab = {}; // fixture id -> espn team id shown
  let feedPeriod = 0, feedMine = false;
  const loadingFeed = new Set();
  const partNames = {runs:"Runs", sr_bonus:"Strike rate", runs_bonus:"Run milestone",
    wickets:"Wicket", wickets_bonus:"Wicket bonus", maidens:"Maiden", dots:"Dot ball",
    extras:"Extras", economy_bonus:"Economy", catches:"Catch", runouts:"Run-out", stumpings:"Stumping"};

  function feedHtml(f, m, yours, scIdOf) {
    const eid = f.espn_event_id;
    if (!demo && m.state === "post" && !pbpItems[eid] && !loadingFeed.has(eid)) {
      loadingFeed.add(eid);
      readPbp(eid, true).then(() => {
        loadingFeed.delete(eid);
        if (!pbpItems[eid]) pbpItems[eid] = [];
        if (visible() && String(selectedFx) === String(f.id)) render();
      });
    }
    const rows = buildFeed(pbpItems[eid] || []);
    const mine = id => yours.has(scIdOf[id]);
    const signed = n => (n > 0 ? "+" : "") + n;
    const tab = (key, label, on) => `<button type="button" class="slv-tab ${on?"on":""}" data-slv-feed="${key}" aria-pressed="${on}">${label}</button>`;
    const list = rows.filter(r => (!feedPeriod || r.period === feedPeriod) && (!feedMine || r.ids.some(mine)));
    const content = list.map(r => {
      const changes = r.changes.map(c => {
        const parts = Object.entries(c.parts).map(([k,v]) =>
          `<span class="${k.endsWith("_bonus") || k==="maidens" ? "slv-bonus":""}">${partNames[k] || k} ${signed(v)}</span>`).join(" &middot; ");
        return `<div class="slv-change"><span>${esc(c.name || m.players[c.id]?.name || c.id)} &middot; ${parts}</span>
          <span><b style="color:${c.delta<0?"#ff8875":"#52dbad"}">${signed(c.delta)}</b> &rarr; ${c.total} SC</span></div>`;
      }).join("");
      return `<div class="slv-ball ${r.ids.some(mine)?"owned":""}"><span>INN ${esc(r.period)}<br><strong>${esc(r.over)}</strong></span>
        <div><strong class="${r.wicket?"slv-wicket":""}">${esc(r.text)}</strong>${changes || '<div class="slv-card-note">No points change</div>'}</div></div>`;
    }).join("");
    return `<div class="slv-tabs-row"><div><div class="slv-card-title">Score feed</div>
      <div class="slv-card-note">Newest first &middot; Estimated change &rarr; match total</div></div>
      <div class="slv-tabs">${tab(0,"All",!feedPeriod)}${tab(1,"1st",feedPeriod===1)}${tab(2,"2nd",feedPeriod===2)}${tab("mine","My players",feedMine)}</div></div>
      <div class="slv-feed" tabindex="0" role="region" aria-label="Ball by ball score feed">${content ||
        `<div class="slv-pre">${loadingFeed.has(eid)?"Loading deliveries...":rows.length?"No deliveries match these filters.":"Ball-by-ball updates unavailable."}</div>`}</div>`;
  }

  function matchCardHtml(data, f, yours) {
    if (!f) return `<div class="slv-card"><div class="slv-pre">No matches this round.</div></div>`;
    const st = fxState(f);
    const m = matches[f.espn_event_id];
    const inns = [f.home, f.away].map((code) => (st !== "pre" ? inningsOf(m, data, code) : null));
    const lead = inns[0] && inns[1] ? (inns[1].runs > inns[0].runs ? 1 : 0) : -1;
    const side = (code, i) => {
      const inn = inns[i];
      const t = data.teams[code] || {};
      const right = i === 1;
      return `<div class="slv-mteam ${right ? "r" : ""} ${lead >= 0 && lead !== i ? "trail" : ""}"><span class="nm">${right ? "" : teamLogo(data, code, "")}${esc(t.name || code)}${right ? teamLogo(data, code, "") : ""}</span>
        <span class="scr ${inn ? "" : "dim"}">${inn ? scoreHtml(inn) : st === "pre" ? "" : "&ndash;"}</span></div>`;
    };
    const head = `<div class="slv-match">${side(f.home, 0)}<div class="slv-mid">${stateFor(f, st)}<span>${esc(f.venue_short || f.venue || "")}</span></div>${side(f.away, 1)}</div>`;
    const err = errors[f.espn_event_id] && !m ? `<div class="slv-err">Couldn't reach ESPN for this match. Trying again in 30 s.</div>` : "";
    const byId = {};
    for (const p of data.players) byId[p.id] = p;
    if (!m || st === "pre" || !Object.keys(m.players || {}).length) {
      const mine = [...yours].map((id) => byId[id]).filter((p) => p && (p.team === f.home || p.team === f.away));
      const ms = new Date(f.start).getTime() - nowMs();
      return `<div class="slv-card">${head}${err}
        <div class="slv-pre">
          ${st === "pre" ? `<div><div class="cd">${esc(countdown(ms).replace(/^in /, ""))}</div><div class="when">${esc(fmtStart(f.start))} AEDT&ensp;${esc(f.venue || "")}</div></div>` : `<div>Match under way. Waiting for ESPN's scorecard${errors[f.espn_event_id] ? " (ESPN isn't responding yet)" : ""}.</div>`}
          <div>Every player's SuperCoach score appears here once the match starts, refreshed every 30 seconds.</div>
        </div>
        ${mine.length ? `<div class="slv-mini"><div class="slv-sec"><span>Your players in this match (${mine.length})</span><span>Projected</span></div>${mine.map((p) => `<div class="slv-row" data-pid="${p.id}" tabindex="0"><div style="min-width:0"><div class="slv-name"><span class="n">${esc(p.name)}</span>${S().teamBadgeHtml(p.team)}${availTag(p)}</div><div class="slv-sub"><span>${esc(p.positions.join("/"))}</span>${p.avail ? `<span>${esc(p.avail.note)}</span>` : ""}</div></div><div class="slv-pts"><div class="big wait">${p.proj && p.proj.ppg != null ? fmtInt(p.proj.ppg) : "&ndash;"}</div><div class="hd">this match</div></div></div>`).join("")}</div>` : ""}
      </div>`;
    }
    const scIdOf = m._map || matchPlayers(m, data.players, data.teams);
    const teams = m.teams.length ? m.teams : [];
    const codeOf = (espnId) => Object.keys(data.teams).find((c) => data.teams[c].espn && String(data.teams[c].espn.id) === espnId) || "";
    // default tab: the side with more of your players, else the side that batted first
    if (!teamTab[f.id]) {
      const cnt = (tid) => Object.values(m.players).filter((p) => p.team === tid && scIdOf[p.id] && yours.has(scIdOf[p.id])).length;
      const sorted = teams.slice().sort((a, b) => cnt(b.espnId) - cnt(a.espnId));
      teamTab[f.id] = (sorted[0] && cnt(sorted[0].espnId) > 0 ? sorted[0] : (m.innings[0] && teams.find((t) => t.espnId === m.innings[0].batTeam)) || teams[0] || {}).espnId;
    }
    const cur = teamTab[f.id];
    const tabs = teams.map((t) => {
      const sum = Object.values(m.players).filter((p) => p.team === t.espnId).reduce((s, p) => s + scorePlayer(p).total, 0);
      const mineN = Object.values(m.players).filter((p) => p.team === t.espnId && scIdOf[p.id] && yours.has(scIdOf[p.id])).length;
      return `<button type="button" class="slv-tab ${t.espnId === cur ? "on" : ""}" role="tab" aria-selected="${t.espnId === cur}" data-slv-team="${esc(t.espnId)}" data-slv-tfx="${esc(f.id)}">${esc(codeOf(t.espnId) || t.abbrev)} <span class="num">${sum}</span>${mineN ? `<span class="slv-mine-t" title="${mineN} of your players">${icon("star")}${mineN}</span>` : ""}</button>`;
    }).join("");
    const result = st === "post" && !/toss/i.test(m.result) && m.result;
    return `<div class="slv-card">${head}
      ${result ? `<div class="slv-result">${esc(result)}</div>` : ""}
      <div class="slv-tabs-row"><div><div class="slv-card-title" title="Match points before captain bonuses">SuperCoach points</div>${m.dotsExact?"":'<div class="slv-card-note">Provisional dot balls</div>'}</div><div class="slv-tabs" role="tablist">${tabs}</div></div>

      ${breakdownTable(data, m, cur, yours, scIdOf)}
      ${feedHtml(f, m, yours, scIdOf)}
    </div>`;
  }

  // ---------------- render
  function render() {
    const el = document.getElementById("liveViewRoot");
    const SC = S();
    if (!el || !SC) return;
    injectCss();
    const data = SC.data;
    if (!data || !data.fixtures) { el.innerHTML = `<div class="bbl-page slv"><div class="slv-pre">Loading</div></div>`; return; }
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
      ? `<span class="slv-status"><span class="live-dot"></span><b>${liveN} live</b><span>refreshes every 30 s</span></span>`
      : next ? `<span class="slv-status">Next<b class="idle">${esc(next.home)} v ${esc(next.away)}</b><span class="num">${esc(countdown(new Date(next.start).getTime() - nowMs()))}</span></span>`
      : `<span class="slv-status">Round ${r} complete</span>`;
    const oldFeed = el.querySelector(".slv-feed");
    const bottomGap = oldFeed?.scrollTop ? oldFeed.scrollHeight - oldFeed.scrollTop : null;
    const previousLeft = el.querySelector(".slv-ticker")?.scrollLeft;
    el.innerHTML = `<div class="bbl-page slv">
      <div class="slv-head"><h1 class="h1">Live</h1>
        ${status}
      </div>
      ${demo ? `<div class="slv-demo"><b>Demo replay</b><span>Renegades v Stars, 10 Jan 2026 (BBL|15), with a demo squad. Nothing is saved.</span><button type="button" class="btn sm" data-slv-exitdemo>Exit</button></div>` : ""}
      ${tickerHtml(data, fxs, yoursByTeam)}
      <div class="slv-grid">
        <div class="slv-side">${squadCardHtml(data, info, lines)}
          ${leadersHtml(data, lines, yours)}</div>
        ${matchCardHtml(data, sel, yours)}
      </div>
    </div>`;
    const feed = el.querySelector(".slv-feed");
    if (feed && bottomGap) feed.scrollTop = feed.scrollHeight - bottomGap;
    const strip = el.querySelector(".slv-ticker");
    const active = strip.querySelector(".sel");
    if (previousLeft != null) strip.scrollLeft = previousLeft;
    else if (active) strip.scrollLeft = Math.max(0,active.getBoundingClientRect().left-strip.getBoundingClientRect().left-175);
    if (!pollTimer && !inflight) refresh();
    if (SC.paintSurfaces) SC.paintSurfaces();
  }

  // ---------------- events (delegated once)
  document.addEventListener("click", (e) => {
    const el = document.getElementById("liveViewRoot");
    if (!el || !el.contains(e.target)) return;
    const fx = e.target.closest("[data-slv-fx]");
    const filter = e.target.closest("[data-slv-feed]");
    if (filter || fx) {
      const feed = el.querySelector(".slv-feed");
      if (feed) feed.scrollTop = 0;
      if (fx) feedPeriod = 0;
      else if (filter.dataset.slvFeed === "mine") feedMine = !feedMine;
      else feedPeriod = Number(filter.dataset.slvFeed);
      if (filter) { render(); return; }
    }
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
    if (e.target.closest?.("button")) return;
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
    render, roundRows, athleteId, anyLive, previewMock, exitDemo, refresh,
    _state: () => ({ matches, selectedFx, demo, polling: !!pollTimer }),
  });
})(typeof window !== "undefined" ? window : typeof globalThis !== "undefined" ? globalThis : this);
