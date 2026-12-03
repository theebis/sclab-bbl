"""Shared loader: SuperCoach BBL seasons (debug/hist/sc_{year}.json, from
scripts/fetch_match_history.py) joined to Cricsheet ball-by-ball (scripts/cricsheet_bbl.py).

  load_sc(year)                      -> SuperCoach season dict (raises if not downloaded)
  join_season(sc, cricsheet_matches) -> rows: one per SuperCoach player-match row, with the
                                        Cricsheet raw line ("raw") when the player was found
  cricsheet_name_map(sc, matches)    -> {sc player id: cricsheet name} learned from the joins
"""
import datetime as dt
import json
import os
import re
import unicodedata

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
HIST = os.path.join(HERE, "debug", "hist")
SEASON_OF_YEAR = {2024: "2024/25", 2025: "2025/26", 2026: "2026/27"}


def load_sc(year):
    path = os.path.join(HIST, f"sc_{year}.json")
    if not os.path.exists(path):
        raise FileNotFoundError(f"{path} missing: run python scripts/fetch_match_history.py {year}")
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def load_cricsheet():
    path = os.path.join(HIST, "cricsheet_bbl.json")
    if not os.path.exists(path):
        import cricsheet_bbl  # noqa: F401  (same folder)
        cricsheet_bbl.main()
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def norm(s):
    s = unicodedata.normalize("NFKD", s or "").encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z ]", "", s.replace("-", " ").replace("'", ""))


def tokens(s):
    return [t for t in norm(s).split() if t]


NICK = [{"tom", "thomas", "tommy"}, {"matt", "matthew"}, {"mitch", "mitchell"}, {"ollie", "oli", "oliver"},
        {"will", "william", "billy"}, {"ben", "benjamin"}, {"sam", "samuel"}, {"josh", "joshua"},
        {"nic", "nick", "nicholas"}, {"chris", "christopher"}, {"jake", "jacob"}, {"alex", "alexander"},
        {"dan", "daniel"}, {"jimmy", "james", "jim"}, {"mac", "mackenzie"}, {"cam", "cameron"},
        {"harry", "henry"}, {"lachie", "lachlan"}, {"fergus", "gus"}]


def same_first(a, b):
    return a == b or a.startswith(b) or b.startswith(a) or any(a in g and b in g for g in NICK)


def name_score(sc_name, cs_name):
    """How well a SuperCoach full name ('Sam Harper') fits a Cricsheet name ('SB Harper').
    Cricsheet writes most players as initials + surname; some by full name ('Mujeeb Ur Rahman'),
    and then the first name has to agree."""
    a, b = tokens(sc_name), tokens(cs_name)
    if not a or not b:
        return 0
    if a == b:
        return 10
    sur_a, sur_b = a[-1], b[-1]
    if sur_a != sur_b:
        # double-barrel / multi-word surnames ("Fraser-McGurk", "Rashid Khan")
        if sur_a not in b and sur_b not in a:
            return 0
        score = 4
    else:
        score = 6
    raw_first = (cs_name or "").split()[0] if len((cs_name or "").split()) > 1 else ""
    if raw_first and raw_first.isupper() and len(raw_first) <= 4:   # initials: "SB"
        score += 3 if raw_first[0].lower() == a[0][0] else -3
    elif len(b) > 1:                                                # a full first name
        if not same_first(a[0], b[0]):
            return 0
        score += 3
    return score


def fixture_date(kickoff):
    t = dt.datetime.fromisoformat(kickoff)
    return t.astimezone(dt.timezone(dt.timedelta(hours=11))).date()


def match_fixtures(sc, cs_matches):
    """SuperCoach fixture id -> Cricsheet match (same two teams, date within a day)."""
    by_teams = {}
    for m in cs_matches:
        by_teams.setdefault(frozenset(m["teams"]), []).append(m)
    out = {}
    for f in sc["fixtures"]:
        d = fixture_date(f["kickoff"])
        best = None
        for m in by_teams.get(frozenset((f["home_name"], f["away_name"])), []):
            md = dt.date.fromisoformat(m["date"])
            gap = abs((md - d).days)
            if gap <= 1 and (best is None or gap < best[0]):
                best = (gap, m)
        if best:
            out[f["id"]] = best[1]
    return out


def team_name(sc, abbrev):
    for f in sc["fixtures"]:
        if f["home"] == abbrev:
            return f["home_name"]
        if f["away"] == abbrev:
            return f["away_name"]
    return None


def join_season(sc, cs_matches):
    import cricsheet_bbl
    fx = match_fixtures(sc, cs_matches)
    # credit shared run-outs (needs who kept wicket: a SuperCoach WKP in that match's XI)
    keeper_names = {}
    for p in sc["players"].values():
        if "WKP" in p["positions"]:
            keeper_names.setdefault(team_name(sc, p["team"]), []).append(p["name"])
    credited = {}
    for fid, cm in fx.items():
        keepers = {n for n, s in cm["players"].items()
                   if any(name_score(k, n) >= 7 for k in keeper_names.get(s["team"], []))}
        credited[fid] = cricsheet_bbl.apply_shared_runouts(cm, keepers)
    fixtures = {f["id"]: f for f in sc["fixtures"]}
    rows = []
    for pid, p in sc["players"].items():
        team = team_name(sc, p["team"])
        used = {m["fixture_id"] for m in p["matches"]}
        for m in p["matches"]:
            f = fixtures.get(m["fixture_id"])
            if f and p["team"] not in (f["home"], f["away"]):
                # SuperCoach occasionally files a row under the wrong fixture id: use his team's
                # match in that round that has no row of its own
                alt = [x for x in sc["fixtures"] if x["round"] == m["round"] and p["team"] in (x["home"], x["away"])
                       and x["id"] not in used]
                if len(alt) == 1:
                    f = alt[0]
                    used.add(f["id"])
            fid = f["id"] if f else m["fixture_id"]
            cm = fx.get(fid)
            raw, cs_name = None, None
            if cm:
                side = [n for n, s in cm["players"].items() if s["team"] == team] or list(cm["players"])
                cands = sorted(((name_score(p["name"], n), n) for n in side), reverse=True)
                cands = [c for c in cands if c[0] >= 7]
                if cands and (len(cands) == 1 or cands[0][0] > cands[1][0]):
                    cs_name = cands[0][1]
                    raw = credited[fid][cs_name]
            rows.append({"pid": int(pid), "name": p["name"], "team": p["team"], "team_name": team,
                         "positions": p["positions"], "fixture_id": fid, "round": m["round"],
                         "kickoff": f["kickoff"] if f else None, "sc": m, "cs_match": cm["id"] if cm else None,
                         "cs_name": cs_name, "raw": raw})
    return rows


def cricsheet_name_map(rows):
    """{sc pid: cricsheet name} by majority vote over joined rows."""
    votes = {}
    for r in rows:
        if r["cs_name"]:
            votes.setdefault(r["pid"], {}).setdefault(r["cs_name"], 0)
            votes[r["pid"]][r["cs_name"]] += 1
    return {pid: max(v, key=v.get) for pid, v in votes.items()}
