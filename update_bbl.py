"""SCLab BBL scraper: SuperCoach BBL public JSON feed -> bbl_data.json (contract v1).

Reads (curl_cffi, Chrome fingerprint; plain requests get 403 from some networks):
  {BASE}/settings                       rules, salary cap, squad shape, round status
  {BASE}/players-cf?embed=...&round=N   players, prices, ownership, round stat rows
  {BASE}/real_fixture                   the whole season's matches (no round = all)
  ESPN cricket scoreboard (best effort) event ids, team colours/logos for live scoring

Writes bbl_data.json (schema in docs/CONTRACT.md) and history/round_N.json once a
round is finished. Breakevens/price projections use pricing_bbl.py (a line-for-line
port of pricing_bbl.js; tests/pricing_bbl.test.js checks both agree on the data).

  python update_bbl.py            fetch + write
  python update_bbl.py --offline  rebuild from the last saved raw feed (debug/raw/)
"""
import datetime as dt
import json
import os
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import pricing_bbl as pricing  # noqa: E402
import projection_bbl  # noqa: E402

SCHEMA = "sclab-bbl/v1"
SEASON_PATH = "2026"  # SuperCoach URL year for the 2026-27 season (BBL|16)
BASE_URLS = [
    f"https://www.supercoach.com.au/{SEASON_PATH}/api/bbl/classic/v1",
    f"https://supercoach.com.au/{SEASON_PATH}/api/bbl/classic/v1",
]
HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    "Accept": "application/json, text/plain, */*",
    "Origin": "https://www.supercoach.com.au",
    "Referer": "https://www.supercoach.com.au/",
}
ESPN_SCOREBOARD = "https://site.api.espn.com/apis/site/v2/sports/cricket/8044/scoreboard?dates={year}&season=2026&limit=200"
EMBED = "notes,odds,player_stats,positions"
OUT = os.path.join(HERE, "bbl_data.json")
RAW_DIR = os.path.join(HERE, "debug", "raw")
HIST_DIR = os.path.join(HERE, "history")
AVAIL_PATH = os.path.join(HERE, "data", "availability.json")
AVAIL_STATUSES = ("test", "out", "miss_g1", "early_exit", "doubt")
AVAIL_FIELDS = ("status", "tag", "unavailable_r1", "out_rounds", "note", "verified")
MATCH_HOURS = 3.5  # a T20 lasts ~3h15m; a match is "probably finished" this long after the start
AEDT = dt.timezone(dt.timedelta(hours=11))


# ---------------------------------------------------------------- fetching
def fetch_json(url, extra_headers=None, timeout=30):
    from curl_cffi import requests  # imported here so tests don't need curl_cffi

    hdrs = dict(HEADERS)
    if extra_headers:
        hdrs.update(extra_headers)
    res = requests.get(url, headers=hdrs, impersonate="chrome", timeout=timeout)
    if res.status_code != 200:
        raise RuntimeError(f"HTTP {res.status_code} for {url}")
    try:
        return res.json()
    except Exception as err:
        raise RuntimeError(f"Non-JSON response from {url}: {res.text[:120]!r}") from err


def fetch_raw():
    last = None
    for base in BASE_URLS:
        try:
            settings = fetch_json(f"{base}/settings")
            fixtures = fetch_json(f"{base}/real_fixture")
            status = settings.get("competition") or {}
            final_round = int(settings["game"].get("final_scoring_round") or 9)
            upto = min(final_round, max(1, int(status.get("current_round") or 0), int(status.get("next_round") or 0)))
            rounds = {}
            for r in range(0, upto + 1):
                rounds[r] = fetch_json(f"{base}/players-cf?embed={EMBED}&round={r}")
                time.sleep(0.3)
            espn = []
            for year in (2026, 2027):
                try:
                    espn.append(fetch_json(ESPN_SCOREBOARD.format(year=year),
                                           {"Origin": "https://www.espn.com.au", "Referer": "https://www.espn.com.au/"}))
                except Exception as err:  # ESPN is optional
                    print(f"  ESPN scoreboard {year} unavailable: {err}")
            return {"base": base, "fetched_at": now_iso(), "settings": settings, "fixtures": fixtures,
                    "rounds": {str(k): v for k, v in rounds.items()}, "espn": espn}
        except Exception as err:
            last = err
            print(f"  {base} failed: {err}")
    raise RuntimeError(f"SuperCoach BBL feed unreachable: {last}")


# ---------------------------------------------------------------- helpers
def now_iso():
    return dt.datetime.now(AEDT).replace(microsecond=0).isoformat()


def parse_time(s):
    return dt.datetime.fromisoformat(s) if s else None


def iso(t):
    return t.astimezone(AEDT).isoformat() if t else None


def norm_name(s):
    return "".join(ch for ch in (s or "").lower() if ch.isalnum())


# ---------------------------------------------------------------- building
def build_rules(settings):
    g = settings["game"]
    comp = g["competitions"][0]
    layout = comp["available_field_layout"][0]
    positions = {}
    for lim in layout["limits"]:
        positions[lim["id"]] = {
            "name": comp["positions"][lim["id"]]["name"],
            "squad": lim["max_players"],
            "field": lim["active_max_players"],
            "bench": lim["max_players"] - lim["active_max_players"],
        }
    scoring = [{"id": s["id"], "abbrev": s["abbrev"], "name": s["name"], "pts": s["pts"]} for s in comp["player_stats"]]
    return {
        "salary_cap": int(layout["starting_salarycap"]),
        "currency": settings["system"].get("currency", "AUD"),
        "squad_size": int(layout["team_size"]),
        "field_size": int(g.get("max_active_players_for_team") or sum(p["field"] for p in positions.values())),
        "scoring_players": int(layout["limit_scoring_players"]),
        "layout": layout["description"],
        "positions": positions,
        "flex_eligible": ["WKP", "BAT", "BWL"],
        "dual_position_players": bool(g.get("dual_position_players")),
        "captains": bool(g.get("captains")),
        "vice_captains": bool(g.get("vice_captains")),
        "rolling_lockout": bool(g.get("rolling_lockout")),
        "emergencies": int(g.get("game_num_emergencies") or 0),
        "emergencies_per_position": int(g.get("position_emergency_limit") or 0),
        "auto_emergency": bool(g.get("auto_emergency")),
        "trades_per_round": int(g.get("game_max_changes") or 0),
        "trades_total": int(g.get("game_max_total_changes") or 0),
        "boosts": int(g.get("max_boosts") or 0),
        "scoring_rounds": int(g.get("final_scoring_round") or comp.get("final_scoring_round") or 0),
        "league_finals_round": int(g.get("game_finals_round") or 0),
        "price_rounding": int(g.get("rounding_price") or 100),
        "price_change_games": int(g.get("price_change_games") or 1),
        "scoring": scoring,
        "score_breakpoints": comp.get("score_breakpoints") or [],
    }


def build_teams(players_raw, fixtures_raw, espn_feeds):
    teams = {}
    for f in fixtures_raw:
        for side in ("team1", "team2"):
            t = f[side]
            teams[t["abbrev"]] = {"id": t["id"], "abbrev": t["abbrev"], "name": t["name"]}
    for p in players_raw:
        t = p["team"]
        teams.setdefault(t["abbrev"], {"id": t["id"], "abbrev": t["abbrev"], "name": t["name"]})
    espn_by_name = {}
    for feed in espn_feeds:
        for ev in feed.get("events") or []:
            for c in (ev.get("competitions") or [{}])[0].get("competitors") or []:
                t = c.get("team") or {}
                espn_by_name[norm_name(t.get("displayName"))] = t
    for t in teams.values():
        e = espn_by_name.get(norm_name(t["name"]))
        t["espn"] = ({"id": e.get("id"), "abbrev": e.get("abbreviation"), "color": e.get("color"), "logo": e.get("logo")}
                     if e else None)
    return dict(sorted(teams.items()))


def match_espn(fixtures, espn_feeds):
    """SuperCoach fixture id -> ESPN event id (same teams, start within 3 h)."""
    events = []
    for feed in espn_feeds:
        for ev in feed.get("events") or []:
            comp = (ev.get("competitions") or [{}])[0]
            names = {norm_name((c.get("team") or {}).get("displayName")) for c in comp.get("competitors") or []}
            try:
                start = dt.datetime.fromisoformat(ev["date"].replace("Z", "+00:00"))
            except Exception:
                continue
            events.append((ev["id"], names, start))
    out = {}
    for f in fixtures:
        start = parse_time(f["kickoff"])
        names = {norm_name(f["team1"]["name"]), norm_name(f["team2"]["name"])}
        for eid, enames, estart in events:
            if enames == names and abs((estart - start).total_seconds()) <= 3 * 3600:
                out[f["id"]] = eid
                break
    return out


def build_fixtures(fixtures_raw, espn_ids, now):
    out = []
    for f in sorted(fixtures_raw, key=lambda x: (x["kickoff"], x["id"])):
        start = parse_time(f["kickoff"])
        st = (f.get("status") or "pre").lower()
        if st == "pre" and now >= start:
            st = "live" if now < start + dt.timedelta(hours=MATCH_HOURS) else "post_unconfirmed"
        venue = f.get("venue") or {}
        out.append({
            "id": f["id"],
            "round": f["round"],
            "start": iso(start),
            "home": f["team1"]["abbrev"],
            "away": f["team2"]["abbrev"],
            "venue": venue.get("display_name") or f.get("location"),
            "venue_short": venue.get("short_name") or f.get("location"),
            "status": st,
            "home_score": f.get("team1_score_verbose") or f.get("team1_score"),
            "away_score": f.get("team2_score_verbose") or f.get("team2_score"),
            "home_odds": f.get("team1_odds"),
            "away_odds": f.get("team2_odds"),
            "espn_event_id": espn_ids.get(f["id"]),
        })
    return out


def build_rounds(fixtures, teams, scoring_rounds):
    abbrevs = list(teams)
    rounds = []
    for r in range(1, scoring_rounds + 1):
        fx = [f for f in fixtures if f["round"] == r]
        games = {t: 0 for t in abbrevs}
        first = {}
        for f in fx:
            for t in (f["home"], f["away"]):
                games[t] += 1
                first.setdefault(t, f["start"])
        starts = [parse_time(f["start"]) for f in fx]
        rounds.append({
            "round": r,
            "start": iso(min(starts)) if starts else None,
            "end": iso(max(starts) + dt.timedelta(hours=MATCH_HOURS)) if starts else None,
            "matches": [f["id"] for f in fx],
            "team_games": games,
            "dgr": sorted(t for t, n in games.items() if n >= 2),
            "byes": sorted(t for t, n in games.items() if n == 0),
            "team_lock": {t: first.get(t) for t in abbrevs},  # each team's first start = its players' lockout
        })
    return rounds


def round_status(rnd, now):
    if not rnd["start"]:
        return "empty"
    if now < parse_time(rnd["start"]):
        return "upcoming"
    if now < parse_time(rnd["end"]):
        return "live"
    return "finished"


def stat_row(raw_rounds, pid, r):
    for p in raw_rounds.get(str(r)) or []:
        if p["id"] == pid:
            for s in p.get("player_stats") or []:
                if s.get("round") == r:
                    return s
    return None


def load_availability(path=AVAIL_PATH):
    """data/availability.json (hand-curated) -> its "players" dict, or {} if the file is missing."""
    if not path or not os.path.exists(path):
        return {}
    with open(path, encoding="utf-8") as f:
        doc = json.load(f)
    return doc.get("players") or {}


def attach_availability(players, avail):
    """Set p["avail"] on every player: the curated entry (fields in AVAIL_FIELDS) or None.
    An entry matches by "id" first, else by normalised name (+ "team" when given, so the two
    Tom Rogers can't be mixed up). Returns the names that matched nobody (printed by the scraper)."""
    by_id = {p["id"]: p for p in players}
    for p in players:
        p["avail"] = None
    unmatched = []
    for name, e in (avail or {}).items():
        hit = by_id.get(e.get("id"))
        if hit is None or norm_name(hit["name"]) != norm_name(name):
            cands = [p for p in players if norm_name(p["name"]) == norm_name(name)
                     and (not e.get("team") or p["team"] == e["team"])]
            hit = cands[0] if len(cands) == 1 else None
        if hit is None:
            unmatched.append(name)
            continue
        hit["avail"] = {k: e.get(k) for k in AVAIL_FIELDS}
        hit["avail"]["out_rounds"] = sorted(int(r) for r in e.get("out_rounds") or [])
        hit["avail"]["unavailable_r1"] = bool(e.get("unavailable_r1"))
        hit["avail"]["verified"] = bool(e.get("verified"))
    return unmatched


def build_players(raw, rules, rounds, now, model=None, player_hist=None):
    raw_rounds = raw["rounds"]
    player_hist = player_hist or {}
    season_now = int(SEASON_PATH)
    by_round = {int(r): {p["id"]: p for p in rows} for r, rows in raw_rounds.items()}
    latest_r = max(by_round)
    latest = by_round[latest_r]
    round_state = {x["round"]: round_status(x, now) for x in rounds}
    team_games = {x["round"]: x["team_games"] for x in rounds}
    team_lock = {x["round"]: x["team_lock"] for x in rounds}
    players = []
    for pid, p in sorted(latest.items()):
        team = p["team"]["abbrev"]
        positions = [x["position"] for x in sorted(p.get("positions") or [], key=lambda x: x.get("sort", 9))]
        start_row = (by_round.get(0, {}).get(pid) or {}).get("player_stats") or []
        start_price = start_row[0]["price"] if start_row else None
        hist = []
        cur = None
        for r in sorted(k for k in by_round if k >= 1):
            pr = by_round[r].get(pid)
            row = next((s for s in (pr or {}).get("player_stats") or [] if s.get("round") == r), None)
            if not row:
                continue
            g = int(row.get("games") or 0)
            fin = round_state.get(r) == "finished"
            entry = {
                "round": r,
                "games": g,
                "points": int(row.get("points") or 0),
                "price": int(row["price"]),
                "price_change": int(row.get("price_change") or 0),
                "final": fin,
            }
            hist.append(entry)
            cur = row
        cur = cur or (start_row[0] if start_row else {})
        price = int(cur.get("price") or start_price or 0)
        # price DURING the latest round = row price - row price_change (the row holds the after-round price once priced)
        rows_done = [h for h in hist if h["final"]]
        next_round = next((x["round"] for x in rounds if round_state[x["round"]] in ("upcoming", "live")), None)
        form = [[h["round"], h["points"], h["games"], h["price"]] for h in rows_done if next_round is None or h["round"] < next_round]
        games_next = team_games.get(next_round, {}).get(team, 0) if next_round else 0
        be = pricing.calc_breakeven(price, games_next, form) if next_round else None
        tot_games = sum(h["games"] for h in rows_done)
        tot_pts = sum(h["points"] for h in rows_done)
        prev_avg = float(p.get("previous_average") or 0)
        prev_games = int(p.get("previous_games") or 0)
        players.append({
            "id": pid,
            "first_name": p["first_name"],
            "last_name": p["last_name"],
            "name": f"{p['first_name']} {p['last_name']}",
            "team": team,
            "team_id": p["team"]["id"],
            "positions": positions,
            "dpp": len(positions) > 1,
            "price": price,
            "start_price": start_price,
            "price_change": int(cur.get("price_change") or 0),
            "season_price_change": int(cur.get("total_price_change") or 0),
            "owned": round(float(cur.get("owned") or 0), 2),
            "own_raw": cur.get("own_raw"),
            "games": tot_games,
            "total_points": tot_pts,
            "avg": round(tot_pts / tot_games, 2) if tot_games else None,
            "avg3": cur.get("avg3") or None,
            "avg5": cur.get("avg5") or None,
            "last_season": {"games": prev_games, "avg": prev_avg, "total": int(p.get("previous_total") or 0)},
            "rounds": hist,
            "next_round": next_round,
            "next_games": games_next,
            "next_lock": team_lock.get(next_round, {}).get(team) if next_round else None,
            "be": be,
            "proj": (projection_bbl.project_player(model, player_hist.get(str(pid)), price, pricing.K, positions,
                                                   games_next, [h for h in rows_done if next_round is None or h["round"] < next_round],
                                                   season_now)
                     if model else project(prev_avg, prev_games, tot_pts, tot_games, price, games_next)),
            "locked": bool(p.get("locked")),
            "active": bool(p.get("active", True)),
            "played_status": (p.get("played_status") or {}).get("status"),
            "injury": p.get("injury_suspension_status"),
            "injury_text": p.get("injury_suspension_status_text"),
            "feed_id": p.get("feed_id"),
            "notes": [n.get("note") or n.get("text") for n in p.get("notes") or [] if isinstance(n, dict)],
        })
    return players


def project(prev_avg, prev_games, pts, games, price, games_next):
    """Naive v0 projection: this season's average shrunk toward last season's
    (3 games' weight; falls back to price-implied average). Placeholder until a
    fitted model exists; the frontend should label it 'SCLab v0'."""
    prior = prev_avg if prev_games >= 3 and prev_avg > 0 else price / pricing.K
    ppg = (pts + 3 * prior) / (games + 3)
    return {"ppg": round(ppg, 1), "round": round(ppg * games_next, 1), "model": "v0-shrink"}


def build(raw, now=None, model="auto", avail="auto"):
    """model: "auto" = model/bbl_params.json if fitted (else v0), None = force v0, or (params, history).
    avail: "auto" = data/availability.json, None/{} = none, or a {name: entry} dict."""
    now = (now or dt.datetime.now(AEDT)).replace(microsecond=0)
    params, player_hist = projection_bbl.load() if model == "auto" else (model or (None, {}))
    settings = raw["settings"]
    rules = build_rules(settings)
    latest_r = max(int(k) for k in raw["rounds"])
    latest_players = raw["rounds"][str(latest_r)]
    teams = build_teams(latest_players, raw["fixtures"], raw.get("espn") or [])
    espn_ids = match_espn(raw["fixtures"], raw.get("espn") or [])
    fixtures = build_fixtures(raw["fixtures"], espn_ids, now)
    rounds = build_rounds(fixtures, teams, rules["scoring_rounds"])
    for x in rounds:
        x["status"] = round_status(x, now)
    players = build_players(raw, rules, rounds, now, params, player_hist)
    unmatched = attach_availability(players, load_availability() if avail == "auto" else avail)
    for name in unmatched:
        print(f"  availability: no player matches {name!r} (check data/availability.json)")
    st = settings.get("competition") or {}
    min_price = min((p["price"] for p in players if p["price"]), default=pricing.MIN_PRICE)
    return {
        "schema": SCHEMA,
        "season": settings["content"].get("season") or settings["game"]["competitions"][0].get("season"),
        "competition": "BBL|16",
        "source": "SuperCoach BBL public player feed",
        "lastUpdated": iso(now),
        "scUpdated": raw.get("fetched_at"),
        "status": {
            "current_round": int(st.get("current_round") or 0),
            "next_round": int(st.get("next_round") or 0),
            "is_lockout": bool(st.get("is_lockout")),
            "is_partial_lockout": bool(st.get("is_partial_lockout")),
            "lockout_start": st.get("lockout_start"),
            "season_status": st.get("status"),
            "live_round": next((x["round"] for x in rounds if x["status"] == "live"), None),
            "upcoming_round": next((x["round"] for x in rounds if x["status"] == "upcoming"), None),
        },
        "rules": rules,
        "pricing": {
            "K": pricing.K,
            "window_games": pricing.WINDOW_GAMES,
            "divisor": pricing.DIVISOR,
            "min_price": pricing.MIN_PRICE,
            "base_scale": pricing.BASE_SCALE,
            "observed_min_price": min_price,
            "calibrated_on": pricing.CALIBRATED_ON,
            "verified_this_season": False,
        },
        "projection": ({"model": projection_bbl.MODEL_NAME, "fitted": params.get("fitted"),
                        "range": "middle 80%: ppg_lo/ppg_hi one match, round_lo/round_hi the round total",
                        "backtest_mae_bbl15": {k: params["backtest"]["test_bbl15"][k]["mae"]
                                               for k in ("v1", "v0_shrink", "price_over_K")}}
                       if params else {"model": "v0-shrink"}),
        "teams": teams,
        "rounds": rounds,
        "fixtures": fixtures,
        "players": players,
    }


def retain_event_ids(data, previous):
    """A partial ESPN response must not disconnect unchanged fixtures from Live."""
    if data["season"] != previous.get("season"):
        return

    def key(f):
        return f["id"], f["home"], f["away"], f["start"]

    known = {key(f): f["espn_event_id"] for f in previous.get("fixtures", []) if f.get("espn_event_id")}
    for fixture in data["fixtures"]:
        if not fixture.get("espn_event_id") and key(fixture) in known:
            fixture["espn_event_id"] = known[key(fixture)]


def save_history(data):
    os.makedirs(HIST_DIR, exist_ok=True)
    for r in data["rounds"]:
        if r["status"] != "finished":
            continue
        path = os.path.join(HIST_DIR, f"round_{r['round']}.json")
        snap = {"round": r["round"], "saved": data["lastUpdated"],
                "players": [{"id": p["id"], **next(h for h in p["rounds"] if h["round"] == r["round"])}
                            for p in data["players"] if any(h["round"] == r["round"] for h in p["rounds"])]}
        with open(path, "w", encoding="utf-8") as f:
            json.dump(snap, f, ensure_ascii=False, separators=(",", ":"))


def main(argv):
    os.makedirs(RAW_DIR, exist_ok=True)
    raw_path = os.path.join(RAW_DIR, "last_raw.json")
    if "--offline" in argv:
        with open(raw_path, encoding="utf-8") as f:
            raw = json.load(f)
    else:
        raw = fetch_raw()
        with open(raw_path, "w", encoding="utf-8") as f:
            json.dump(raw, f, ensure_ascii=False)
    data = build(raw)
    if os.path.isfile(OUT):
        with open(OUT, encoding="utf-8") as f:
            retain_event_ids(data, json.load(f))
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=1)
    save_history(data)
    r1 = data["rounds"][0]
    flagged = [p for p in data["players"] if p.get("avail")]
    print(f"  availability: {len(flagged)} flagged, {sum(p['avail']['unavailable_r1'] for p in flagged)} out for Round 1")
    print(f"Saved {OUT}: {len(data['players'])} players, {len(data['fixtures'])} matches, "
          f"{len(data['rounds'])} rounds; Round 1 DGR {r1['dgr']} starts {r1['start']}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
