// SC Lab BBL: match player names from screenshot OCR or pasted text, and place them into the 17-player BBL structure.
// Pure UMD module shared by importer_bbl.js and tests/importmatch_bbl.test.js.
(function (root) {
  "use strict";

  const SUFFIX = new Set(["jr", "sr", "ii", "iii", "iv", "v"]);
  const BBL_TEAMS = new Set(["ADL", "BNE", "HOB", "MLR", "MLS", "PER", "SY6", "SYT"]);
  const BBL_POS = new Set(["WKP", "BAT", "BWL", "FLX"]);

  // Common OCR misreads of BBL 3-letter team codes (especially SY6 containing the digit 6)
  const TEAM_FIX = {
    SYG: "SY6", "5Y6": "SY6", SYB: "SY6", SYO: "SY6", "S¥6": "SY6",
    "5YT": "SYT", SYI: "SYT", SY1: "SYT",
    AOL: "ADL", A0L: "ADL", AD1: "ADL",
    "8NE": "BNE", BNF: "BNE",
    H0B: "HOB", HQB: "HOB",
    M1R: "MLR", M1S: "MLS", ML5: "MLS",
    PFR: "PER", P3R: "PER"
  };

  function fixTeam(raw) {
    const u = String(raw || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (BBL_TEAMS.has(u)) return u;
    return TEAM_FIX[u] || null;
  }

  function norm(s) {
    return String(s || "")
      .normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[’'`]/g, "")
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
  }

  const tokens = (s) => norm(s).split(" ").filter((t) => t && !SUFFIX.has(t));

  function lev(a, b) {
    if (a === b) return 0;
    const m = a.length, n = b.length;
    if (!m || !n) return m || n;
    let prev = Array.from({ length: n + 1 }, (_, j) => j);
    for (let i = 1; i <= m; i++) {
      const cur = [i];
      for (let j = 1; j <= n; j++) {
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      }
      prev = cur;
    }
    return prev[n];
  }

  // 1 = identical; short tokens (<4 chars) must match exactly to avoid false hits
  function tokSim(a, b, truncated) {
    if (a === b) return 1;
    if (truncated && b.length >= 4 && a.startsWith(b)) return 0.95;
    if (Math.min(a.length, b.length) < 4) return 0;
    const d1 = lev(a, b) / Math.max(a.length, b.length);
    // Common OCR ligature: "rn" read as "m" ("Wamer" / "Warmer" for "Warner")
    const a2 = a.replace(/rn/g, "m"), b2 = b.replace(/rn/g, "m");
    const d2 = lev(a2, b2) / Math.max(a2.length, b2.length);
    return 1 - Math.min(d1, d2);
  }

  function buildIndex(players) {
    const idx = players.map((p) => {
      const words = String(p.name || "").trim().split(/\s+/);
      const first = tokens(words[0]).join(" ");
      const rest = tokens(words.slice(1).join(" "));
      return { p, first, last: rest.length ? rest : tokens(p.name) };
    });
    const lastCount = {};
    idx.forEach((e) => { const k = e.last.join(" "); lastCount[k] = (lastCount[k] || 0) + 1; });
    idx.forEach((e) => { e.lastShared = lastCount[e.last.join(" ")]; });
    return idx;
  }

  function locate(e, lt, cut, init) {
    const k = e.last.length;
    let best = null;
    for (let i = 0; i < lt.length; i++) {
      const g = lt[i];
      // Initial glued to surname ("BStokes", "LScott", "DSams")
      if (k === 1 && g && e.first && e.last[0].length >= 4 && g.length === e.last[0].length + 1 && g[0] === e.first[0] && g.slice(1) === e.last[0]) {
        const sc = 1.35;
        if (!best || sc > best.score) best = { score: sc, start: i, end: i + 1, clash: false, raw: sc };
        continue;
      }
      let sum = 0, ok = true, used = 0;
      for (let j = 0; j < k; j++) {
        if (i + j >= lt.length) { ok = false; break; }
        if (cut && cut[i + j] && lt[i + j].length >= 1) {
          const rest = e.last.slice(j).join("");
          if (j > 0 ? rest.startsWith(lt[i + j]) : (lt[i + j].length >= 4 && rest.startsWith(lt[i + j]))) {
            sum += 0.95 * (k - j);
            used = j + 1;
            break;
          }
        }
        const s = tokSim(e.last[j], lt[i + j], cut && cut[i + j]);
        if (s < 0.72) { ok = false; break; }
        sum += s;
        used = j + 1;
      }
      if (!ok || !used) continue;
      let score = sum / k;
      let clash = false;
      let start = i;
      const before = lt[i - 1];
      if (before) {
        if (tokSim(e.first.split(" ")[0], before) >= 0.8) { score += 0.5; start = i - 1; }
        else if (before.length === 1 && before === e.first[0]) { score += 0.35; start = i - 1; }
        else if (init && init[i - 1] && before.length === 1) { score -= 0.6; clash = true; }
      }
      if (score - (sum / k) === 0 && e.lastShared === 1 && sum / k === 1) score += 0.3;
      if (!best || score > best.score) best = { score, start, end: i + used, clash, raw: clash ? score + 0.6 : score };
    }
    return best;
  }

  // Strip SuperCoach BBL headings/buttons that could otherwise look like words
  const LABELS = /\bwicket\s*keepers?\b|\bbatsmen\b|\bbatters?\b|\bbowlers?\b|\bflex\b|\bbench\b|\breset\s+e\b|\bnon[\s-]*scoring\b|\bcommon\b|\bcompleted\b/gi;

  function lineTokens(line) {
    const out = [], cut = [], init = [];
    // Split glued initial ("BStokes" -> "B Stokes", "D.Warner" -> "D. Warner")
    const cleaned = String(line)
      .replace(/(^|\s)([A-Z])[.,]([A-Z][a-z]{2,})/g, "$1$2. $3")
      .replace(/(^|\s)([A-Z])([A-Z][a-z]{2,})/g, "$1$2 $3");
    const words = cleaned.split(/\s+/);
    words.forEach((w, i) => {
      const nextW = words[i + 1] || "";
      const bareInitial = /^[A-Z]$/.test(w) && /^[A-Z][a-z]/.test(nextW);
      const symbolInitial = /^[©®]$/.test(w) && /^[A-Z][a-z]/.test(nextW);
      const isInit = symbolInitial || /^[A-Za-z][.,]$/.test(w) || bareInitial;
      const t = symbolInitial ? [w === "©" ? "c" : "r"] : isInit ? [w[0].toLowerCase()] : tokens(w);
      if (!t.length) return;
      const short = /(\.\.\.|…)$/.test(w);
      t.forEach((x, k) => { out.push(x); cut.push(short && k === t.length - 1); init.push(isInit); });
    });
    return { lt: out, cut, init };
  }

  function nameLike(line) {
    const m = String(line).match(/\b[A-Z]\.\s?[A-Z][A-Za-z'’-]{2,}(?:\.\.\.|…)?|\b[A-Z][a-z]{2,}\s[A-Z][a-z'’-]{2,}\b/);
    return m ? m[0] : null;
  }

  const BENCH_MARK = "\u27e6nsc\u27e7";
  const SLOT_RE = /\u27e6slot:(WKP|BAT|BWL|FLX)\u27e7/i;
  const ROLE_RE = /\u27e6role:(c|v|e|none)\u27e7/i;

  function extractPrices(line) {
    const out = [];
    // "$58,500", "175,400", "$199.100"
    for (const m of String(line).matchAll(/\$?\s*(\d{2,3})[,.](\d{3})\b/g)) {
      const v = Number(m[1]) * 1000 + Number(m[2]);
      if (v >= 30000 && v <= 350000) out.push(v);
    }
    // "$58.5K", "175.4k"
    for (const m of String(line).matchAll(/\$?\s*(\d{2,3}(?:\.\d)?)\s*k\b/gi)) {
      const v = Math.round(parseFloat(m[1]) * 1000);
      if (v >= 30000 && v <= 350000) out.push(v);
    }
    return out;
  }

  function matchText(text, players, opts) {
    const opponents = (opts && opts.opponents) || null;
    const idx = buildIndex(players);
    const lines = String(text || "").split(/\r?\n/).flatMap((raw) => {
      // Preserve our internal bracket marks across semicolon splits (do NOT split on commas inside $58,500!)
      const parts = raw.split(/;|,(?!\d{3}\b)/);
      const hasBench = raw.includes(BENCH_MARK);
      const slotM = raw.match(SLOT_RE);
      const roleM = raw.match(ROLE_RE);
      return parts.map((x) => {
        let s = x;
        if (hasBench && !s.includes(BENCH_MARK)) s += ` ${BENCH_MARK}`;
        if (slotM && !SLOT_RE.test(s)) s += ` ${slotM[0]}`;
        if (roleM && !ROLE_RE.test(s)) s += ` ${roleM[0]}`;
        return s;
      });
    }).map((l) => l.trim()).filter((l) => l && l !== BENCH_MARK);

    const found = new Map();
    const unmatched = [];

    lines.forEach((line0) => {
      const bench = line0.includes(BENCH_MARK);
      const slotM = line0.match(SLOT_RE);
      const roleM = line0.match(ROLE_RE);
      let line = line0
        .split(BENCH_MARK).join(" ")
        .replace(SLOT_RE, " ")
        .replace(ROLE_RE, " ")
        .trim();

      // List view leading position clue ("WKP | SYT v ADL", "BAT | BNE v SY6", "FLX | SYT v ADL")
      const leadPosM = line.match(/\b(WKP|BAT|BWL|FLX)\s*[|Il\]]\s*([A-Za-z0-9]{3})\b/i);
      const slotHint = (slotM ? slotM[1].toUpperCase() : null) || (leadPosM ? leadPosM[1].toUpperCase() : null);

      // Field card own-team + optional secondary position ("SYT | BAT", "ADL | BWL", "SY6 | BAT")
      const cardTeamM = line.match(/\b([A-Za-z0-9]{3})\s*[|Il\]]\s*(WKP|BAT|BWL)\b/i);
      const cardOwnTeam = cardTeamM ? fixTeam(cardTeamM[1]) : null;
      const cardSecPos = cardTeamM ? cardTeamM[2].toUpperCase() : null;

      // Fixture pair on list rows ("BNE v SY6", "SYT v ADL", "MLS v ADL")
      const inGame = new Set();
      for (const m of line.matchAll(/\b([A-Za-z0-9]{3})\s*(?:[vV][sSeEvV]?|@)\.?\s*([A-Za-z0-9]{3})\b/g)) {
        const a = fixTeam(m[1]), b = fixTeam(m[2]);
        if (a && b && a !== b) { inGame.add(a); inGame.add(b); }
      }

      // Single explicit team codes on the line (excluding the 2-team fixture pair)
      const directTeams = new Set();
      if (cardOwnTeam) directTeams.add(cardOwnTeam);
      for (const m of line.matchAll(/\b([A-Za-z0-9]{3})\b/g)) {
        const t = fixTeam(m[1]);
        if (t && !inGame.has(t)) directTeams.add(t);
      }

      const prices = extractPrices(line);
      const posMentions = new Set();
      if (leadPosM && leadPosM[1].toUpperCase() !== "FLX") posMentions.add(leadPosM[1].toUpperCase());
      if (cardSecPos) posMentions.add(cardSecPos);

      // Strip BBL UI headings BEFORE tokenizing names (keep team/price clues already extracted above)
      const nameSource = line.replace(LABELS, " ");
      let { lt, cut, init } = lineTokens(nameSource);
      let matchedAny = false;

      for (let guard = 0; guard < 4 && lt.some((t) => t.length >= 3 && /[a-z]/.test(t)); guard++) {
        const cands = [];
        idx.forEach((e) => {
          const hit = locate(e, lt, cut, init);
          if (hit && (hit.raw ?? hit.score) >= 0.72) cands.push({ e, ...hit, base: hit.score });
        });
        if (!cands.length) break;

        cands.forEach((c) => {
          const p = c.e.p;
          const team = String(p.team).toUpperCase();
          const pPos = Array.isArray(p.positions) ? p.positions : [];

          if (cardOwnTeam && team === cardOwnTeam) c.score += 0.65;
          else if (directTeams.has(team)) c.score += 0.4;

          if (inGame.has(team)) {
            c.score += 0.5;
            c.teamCheck = "yes";
          } else if (inGame.size) {
            c.teamCheck = "no";
          }

          if (opponents && directTeams.size && !inGame.size) {
            const plays = opponents[team] && [...directTeams].some((o) => o === team || opponents[team].has(o));
            if (plays) c.score += 0.2;
          }

          if (prices.some((pr) => Math.abs(pr - Number(p.price || 0)) <= 600)) c.score += 0.55;

          if (posMentions.size) {
            const fitsPos = [...posMentions].every((ps) => pPos.includes(ps));
            if (fitsPos) c.score += 0.35;
            else c.score -= 0.25;
          }

          c.evidence = c.score > c.base + 0.05;
        });

        // Longer multi-word surname beats partial match
        cands.forEach((b) => {
          if (cands.some((a) => a !== b && a.base >= 0.85 && a.start <= b.start && a.end >= b.end && a.end - a.start > b.end - b.start)) {
            b.score -= 0.5;
          }
        });

        // Misread surname (<0.85) must have strong corroborating evidence (team, price, or position)
        for (let i = cands.length - 1; i >= 0; i--) {
          if (cands[i].base < 0.85 && !(cands[i].evidence && cands[i].score >= 1.2)) cands.splice(i, 1);
        }
        if (!cands.length) break;

        cands.sort((a, b) => b.score - a.score || (b.e.p.owned || 0) - (a.e.p.owned || 0));
        const top = cands[0];
        const rivals = cands.filter((c) => c !== top && c.start <= top.end && c.end >= top.start && top.score - c.score < 0.18);
        const dominant = rivals.length && (top.e.p.owned || 0) >= 10 && rivals.every((c) => (top.e.p.owned || 0) >= 40 * Math.max(0.05, c.e.p.owned || 0));
        const noneFit = top.teamCheck === "no" && rivals.every((c) => c.teamCheck === "no");
        const confidence = top.score >= 1.2 && !top.clash && (!rivals.length || (dominant && !noneFit)) ? "high" : "check";

        const oneName = (nameSource.match(/\b[A-Z][.,]?\s[A-Z][a-z]|\b[A-Z][a-z]{2,} [A-Z][a-z]/g) || []).length <= 1;
        const probeRole = roleM ? roleM[1].toLowerCase() : null;
        const capMark = probeRole === "c" || (!probeRole && oneName && /(^|\s)(©|ⓒ|Ⓒ|\(c\))(?=\s|$)/i.test(line.replace(/©\s+(?=[A-Z][a-z])/, " ")));
        const vcMark = probeRole === "v" || (!probeRole && !capMark && oneName && /(^|\s)(ⓥ|Ⓥ|\(v\))(?=\s|$)/i.test(line));
        const emgMark = probeRole === "e" || (!probeRole && !capMark && !vcMark && oneName && /(^|\s)(ⓔ|Ⓔ|\(e\))(?=\s|$)/i.test(line));

        const prev = found.get(top.e.p.id);
        if (!prev || prev.score < top.score) {
          found.set(top.e.p.id, {
            player: top.e.p,
            score: Math.round(top.score * 100) / 100,
            confidence,
            line,
            bench: bench || !!(prev && prev.bench),
            slotHint: slotHint || (prev && prev.slotHint) || null,
            captain: capMark || !!(prev && prev.captain),
            vice: (!capMark && vcMark) || !!(prev && prev.vice && !capMark),
            emergency: (!capMark && !vcMark && emgMark) || !!(prev && prev.emergency && !capMark && !vcMark),
            teamCheck: top.teamCheck || null,
            alternatives: dominant ? [] : rivals.slice(0, 3).map((c) => c.e.p)
          });
        } else if (prev) {
          if (bench) prev.bench = true;
          if (slotHint && !prev.slotHint) prev.slotHint = slotHint;
          if (capMark) { prev.captain = true; prev.vice = false; prev.emergency = false; }
          else if (vcMark && !prev.captain) { prev.vice = true; prev.emergency = false; }
          else if (emgMark && !prev.captain && !prev.vice) prev.emergency = true;
        }

        matchedAny = true;
        lt = [...lt.slice(0, top.start), ...lt.slice(top.end)];
        cut = [...cut.slice(0, top.start), ...cut.slice(top.end)];
        init = [...init.slice(0, top.start), ...init.slice(top.end)];
      }

      if (!matchedAny) {
        const n = nameLike(nameSource);
        if (n) unmatched.push(n);
      }
    });

    const matches = [...found.values()].sort((a, b) => (a.confidence === b.confidence ? b.score - a.score : a.confidence === "high" ? -1 : 1));
    return { matches, unmatched };
  }

  // Join multi-line pasted SuperCoach list rows ("S Johnson" / "BWL | BNE v SY6")
  const GAME_RE = /\b(?:WKP|BAT|BWL|FLX)\s*\|\s*[A-Za-z0-9]{3}\b|\b[A-Za-z0-9]{3}\s*(?:[vV][sSeEvV]?|@)\.?\s*[A-Za-z0-9]{3}\b|\b[A-Za-z0-9]{3}\s*\|\s*(?:WKP|BAT|BWL)\b|\$\d{2,3},\d{3}\b/;
  const NAME_LINE = /^[^\d|]*\b(?:[A-Z][.,]?\s[A-Z][A-Za-z'’-]{2,}|[A-Z][a-z]{2,} [A-Z][a-z'’-]{2,})/;
  function joinRows(text) {
    const ls = String(text || "").split(/\r?\n/).map((l) => l.trim());
    const out = [];
    for (let i = 0; i < ls.length; i++) {
      const l = ls[i];
      if (!l) continue;
      if (NAME_LINE.test(l) && !GAME_RE.test(l)) {
        const extra = [];
        for (let j = i + 1, seen = 0; j < ls.length && seen < 3; j++) {
          const n = ls[j];
          if (!n) continue;
          seen++;
          if (NAME_LINE.test(n) && !GAME_RE.test(n)) break;
          if (GAME_RE.test(n)) { extra.push(n); ls[j] = ""; }
        }
        out.push(extra.length ? `${l} ${extra.join(" ")}` : l);
      } else {
        out.push(l);
      }
    }
    return out.join("\n");
  }

  // Exact bipartite assignment of imported rows into BBL's 12 field slots + 5 bench slots,
  // honouring bench flag, detected slotHint (WKP/BAT/BWL/FLX), Captain, VC, and 3 Emergencies.
  const FIELD_SLOTS = [
    { key: "WKP1", need: "WKP", group: "WKP" },
    { key: "BAT1", need: "BAT", group: "BAT" },
    { key: "BAT2", need: "BAT", group: "BAT" },
    { key: "BAT3", need: "BAT", group: "BAT" },
    { key: "BAT4", need: "BAT", group: "BAT" },
    { key: "BAT5", need: "BAT", group: "BAT" },
    { key: "BWL1", need: "BWL", group: "BWL" },
    { key: "BWL2", need: "BWL", group: "BWL" },
    { key: "BWL3", need: "BWL", group: "BWL" },
    { key: "BWL4", need: "BWL", group: "BWL" },
    { key: "BWL5", need: "BWL", group: "BWL" },
    { key: "FLX1", need: "FLX", group: "FLX" }
  ];
  const BENCH_SLOTS = [
    { key: "B_WKP1", need: "WKP", group: "WKP" },
    { key: "B_BAT1", need: "BAT", group: "BAT" },
    { key: "B_BAT2", need: "BAT", group: "BAT" },
    { key: "B_BWL1", need: "BWL", group: "BWL" },
    { key: "B_BWL2", need: "BWL", group: "BWL" }
  ];

  function canFill(p, need) {
    if (!p) return false;
    if (need === "FLX") return true;
    return Array.isArray(p.positions) && p.positions.includes(need);
  }

  function matchSubset(rows, slotList) {
    const byId = Object.fromEntries(rows.map((r) => [r.player.id, r]));
    const slotToId = {};
    const ordered = [...rows].sort((a, b) => {
      const aSpec = (a.player.positions || []).length;
      const bSpec = (b.player.positions || []).length;
      return aSpec - bSpec || ((b.player.projRound || b.player.price || 0) - (a.player.projRound || a.player.price || 0));
    });

    function slotsFor(row) {
      const p = row.player;
      const eligible = slotList.filter((s) => canFill(p, s.need));
      if (!row.slotHint) return eligible;
      return [
        ...eligible.filter((s) => s.need === row.slotHint),
        ...eligible.filter((s) => s.need !== row.slotHint)
      ];
    }

    function augment(pid, seen) {
      for (const slot of slotsFor(byId[pid])) {
        if (seen.has(slot.key)) continue;
        seen.add(slot.key);
        const cur = slotToId[slot.key];
        if (!cur || augment(cur, seen)) {
          slotToId[slot.key] = pid;
          return true;
        }
      }
      return false;
    }

    const unplaced = [];
    for (const r of ordered) {
      if (!augment(r.player.id, new Set())) unplaced.push(r);
    }
    return { slotToId, unplaced };
  }

  function assignImportedSquad(rows) {
    const clean = [];
    const seen = new Set();
    for (const r of rows || []) {
      if (!r || !r.player || seen.has(r.player.id)) continue;
      seen.add(r.player.id);
      clean.push(r);
    }

    const benchRows = clean.filter((r) => r.bench);
    const fieldRows = clean.filter((r) => !r.bench);
    const allSlots = [...FIELD_SLOTS, ...BENCH_SLOTS];

    let slots = {};
    let unplaced = [];

    if (benchRows.length && benchRows.length <= 5 && fieldRows.length <= 12) {
      const bRes = matchSubset(benchRows, BENCH_SLOTS);
      const fRes = matchSubset(fieldRows, FIELD_SLOTS);
      slots = { ...fRes.slotToId, ...bRes.slotToId };
      unplaced = [...fRes.unplaced, ...bRes.unplaced];
      // If any row couldn't fit its bench/field half, try placing across all 17 slots
      if (unplaced.length) {
        const fallback = matchSubset(clean, allSlots);
        if (fallback.unplaced.length < unplaced.length) {
          slots = fallback.slotToId;
          unplaced = fallback.unplaced;
        }
      }
    } else {
      const res = matchSubset(clean, allSlots);
      slots = res.slotToId;
      unplaced = res.unplaced;
    }

    const fieldSet = new Set(FIELD_SLOTS.map((s) => slots[s.key]).filter(Boolean));
    const benchByGroup = {};
    BENCH_SLOTS.forEach((s) => {
      if (slots[s.key]) benchByGroup[slots[s.key]] = s.group;
    });

    const capRow = clean.find((r) => r.captain && fieldSet.has(r.player.id)) || clean.find((r) => r.captain);
    const vcRow = clean.find((r) => r.vice && fieldSet.has(r.player.id) && (!capRow || r.player.id !== capRow.player.id))
      || clean.find((r) => r.vice && (!capRow || r.player.id !== capRow.player.id));

    const emergencies = {};
    const usedEmgGroup = new Set();
    for (const r of clean) {
      if (!r.emergency) continue;
      const grp = benchByGroup[r.player.id];
      if (grp && !usedEmgGroup.has(grp)) {
        emergencies[r.player.id] = true;
        usedEmgGroup.add(grp);
      }
    }

    return {
      slots,
      captainId: capRow ? capRow.player.id : null,
      vcId: vcRow ? vcRow.player.id : null,
      emergencies,
      unplaced: unplaced.map((r) => r.player),
      legal: unplaced.length === 0
    };
  }

  root.SCLabImportMatch = {
    norm,
    tokens,
    fixTeam,
    matchText,
    joinRows,
    assignImportedSquad,
    BENCH_MARK
  };
})(typeof window !== "undefined" ? window : globalThis);
