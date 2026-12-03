"""Sanity checks for bbl_data.json (contract sclab-bbl/v1). Exit 1 on any failure.

  python scripts/check_data.py [path]

The data sync must not publish a file that fails these.
"""
import datetime as dt
import json
import os
import sys

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, HERE)
import pricing_bbl as pricing  # noqa: E402

TOP_KEYS = ["schema", "season", "competition", "lastUpdated", "scUpdated", "status", "rules", "pricing",
            "teams", "rounds", "fixtures", "players"]
PLAYER_KEYS = ["id", "first_name", "last_name", "name", "team", "team_id", "positions", "dpp", "price", "start_price",
               "price_change", "owned", "games", "total_points", "avg", "last_season", "rounds", "next_round",
               "next_games", "next_lock", "be", "proj", "locked", "active", "injury", "avail"]
POSITIONS = {"WKP", "BAT", "BWL"}
AVAIL_STATUSES = {"test", "out", "miss_g1", "early_exit", "doubt"}
AVAIL_KEYS = {"status", "tag", "unavailable_r1", "out_rounds", "note", "verified"}


def check_avail(a, n_rounds):
    """Schema of one p.avail entry (None = no news). Returns a list of problems."""
    if a is None:
        return []
    if not isinstance(a, dict):
        return [f"avail is {type(a).__name__}, expected object or null"]
    out = []
    if set(a) != AVAIL_KEYS:
        out.append(f"avail keys {sorted(a)} != {sorted(AVAIL_KEYS)}")
        return out
    if a["status"] not in AVAIL_STATUSES:
        out.append(f"avail.status {a['status']!r} not one of {sorted(AVAIL_STATUSES)}")
    if not isinstance(a["tag"], str) or not 1 <= len(a["tag"]) <= 12:
        out.append(f"avail.tag {a['tag']!r} must be 1-12 characters")
    if not isinstance(a["note"], str) or not 3 <= len(a["note"]) <= 120:
        out.append(f"avail.note must be 3-120 characters")
    if not isinstance(a["unavailable_r1"], bool) or not isinstance(a["verified"], bool):
        out.append("avail.unavailable_r1 / verified must be true or false")
    rs = a["out_rounds"]
    if not isinstance(rs, list) or rs != sorted(set(rs)) or any(not isinstance(r, int) or not 1 <= r <= n_rounds for r in rs):
        out.append(f"avail.out_rounds {rs!r} must be sorted unique rounds 1..{n_rounds}")
    elif a["unavailable_r1"] != (1 in rs):
        out.append(f"avail.unavailable_r1 is {a['unavailable_r1']} but out_rounds is {rs}")
    return out


def avail_warnings(data, path=None):
    """Curated entries in data/availability.json that no player carries (typo or player left the feed)."""
    path = path or os.path.join(HERE, "data", "availability.json")
    if not os.path.exists(path):
        return []
    with open(path, encoding="utf-8") as f:
        cur = json.load(f).get("players") or {}
    carried = {p["id"] for p in data["players"] if p.get("avail")}
    return [f"availability entry {n!r} (id {e.get('id')}) is not on any player" for n, e in cur.items()
            if e.get("id") not in carried]


def check(data):
    errors = []
    err = errors.append

    for k in TOP_KEYS:
        if k not in data:
            err(f"missing top-level key {k!r}")
    if errors:
        return errors
    if data["schema"] != "sclab-bbl/v1":
        err(f"schema is {data['schema']!r}, expected 'sclab-bbl/v1'")
    for k in ("lastUpdated", "scUpdated"):
        try:
            dt.datetime.fromisoformat(data[k])
        except Exception:
            err(f"{k} is not an ISO time: {data[k]!r}")

    rules = data["rules"]
    if rules.get("salary_cap", 0) <= 0:
        err("rules.salary_cap missing")
    squad = sum(p["squad"] for p in rules["positions"].values())
    field = sum(p["field"] for p in rules["positions"].values())
    if squad != rules["squad_size"]:
        err(f"positions add to {squad} squad spots, squad_size says {rules['squad_size']}")
    if field != rules["field_size"]:
        err(f"positions add to {field} field spots, field_size says {rules['field_size']}")
    if not 0 < rules["scoring_players"] <= rules["field_size"]:
        err("scoring_players out of range")
    if set(rules["positions"]) - POSITIONS != {"FLX"}:
        err(f"unexpected positions {sorted(rules['positions'])}")

    pr = data["pricing"]
    if abs(pr["K"] - pricing.K) > 1e-9 or pr["min_price"] != pricing.MIN_PRICE:
        err("pricing block disagrees with pricing_bbl.py")

    teams = data["teams"]
    if len(teams) != 8:
        err(f"expected 8 BBL teams, got {len(teams)}")
    ids = {t["id"] for t in teams.values()}
    if len(ids) != len(teams):
        err("duplicate team ids")

    fixtures = data["fixtures"]
    fx_ids = set()
    for f in fixtures:
        if f["id"] in fx_ids:
            err(f"duplicate fixture id {f['id']}")
        fx_ids.add(f["id"])
        if f["home"] not in teams or f["away"] not in teams or f["home"] == f["away"]:
            err(f"fixture {f['id']} has bad teams {f['home']} v {f['away']}")
        try:
            dt.datetime.fromisoformat(f["start"])
        except Exception:
            err(f"fixture {f['id']} start is not ISO: {f['start']!r}")
        if not 1 <= f["round"] <= rules["scoring_rounds"]:
            err(f"fixture {f['id']} round {f['round']} outside 1..{rules['scoring_rounds']}")
    starts = [f["start"] for f in fixtures]
    if starts != sorted(starts, key=lambda s: dt.datetime.fromisoformat(s)):
        err("fixtures not sorted by start time")

    rounds = data["rounds"]
    if [r["round"] for r in rounds] != list(range(1, rules["scoring_rounds"] + 1)):
        err("rounds must be 1..scoring_rounds in order")
    per_team_total = {t: 0 for t in teams}
    prev_end = None
    for r in rounds:
        fx = [f for f in fixtures if f["round"] == r["round"]]
        if sorted(r["matches"]) != sorted(f["id"] for f in fx):
            err(f"round {r['round']} match list disagrees with fixtures")
        if sum(r["team_games"].values()) != 2 * len(fx):
            err(f"round {r['round']} team_games don't add to 2 x matches")
        if set(r["team_games"]) != set(teams):
            err(f"round {r['round']} team_games missing teams")
        for t, n in r["team_games"].items():
            per_team_total[t] += n
            if (n >= 2) != (t in r["dgr"]) or (n == 0) != (t in r["byes"]):
                err(f"round {r['round']} DGR/bye list wrong for {t}")
            lock = r["team_lock"].get(t)
            if n and not lock:
                err(f"round {r['round']} {t} plays but has no lock time")
            if not n and lock:
                err(f"round {r['round']} {t} has a bye but a lock time")
        if r["start"] and prev_end and dt.datetime.fromisoformat(r["start"]) < dt.datetime.fromisoformat(prev_end) - dt.timedelta(hours=4):
            err(f"round {r['round']} starts before round {r['round'] - 1} ends")
        prev_end = r["end"] or prev_end
        if r["status"] not in ("upcoming", "live", "finished", "empty"):
            err(f"round {r['round']} bad status {r['status']!r}")
    if len(set(per_team_total.values())) != 1:
        err(f"teams play different numbers of matches: {per_team_total}")

    players = data["players"]
    if len(players) < 100:
        err(f"only {len(players)} players (expected 100+)")
    seen = set()
    for p in players:
        tag = f"player {p.get('id')} {p.get('name')}"
        for k in PLAYER_KEYS:
            if k not in p:
                err(f"{tag}: missing {k!r}")
        if errors and len(errors) > 50:
            break
        if p["id"] in seen:
            err(f"{tag}: duplicate id")
        seen.add(p["id"])
        if p["team"] not in teams:
            err(f"{tag}: unknown team {p['team']}")
        if not p["positions"] or set(p["positions"]) - POSITIONS:
            err(f"{tag}: bad positions {p['positions']}")
        if p["dpp"] != (len(p["positions"]) > 1):
            err(f"{tag}: dpp flag wrong")
        if p["price"] % 100 or not pricing.MIN_PRICE <= p["price"] <= 400000:
            err(f"{tag}: price {p['price']} not a $100 step in range")
        if not 0 <= p["owned"] <= 100:
            err(f"{tag}: owned {p['owned']}")
        rs = [h["round"] for h in p["rounds"]]
        if rs != sorted(set(rs)):
            err(f"{tag}: rounds not unique/sorted")
        prev_price = p["start_price"]
        for h in p["rounds"]:
            if h["games"] == 0 and h["final"] and prev_price and h["price"] != prev_price:
                err(f"{tag}: price moved in round {h['round']} without a game")
            prev_price = h["price"]
        if sum(h["games"] for h in p["rounds"] if h["final"]) != p["games"]:
            err(f"{tag}: games total disagrees with rounds")
        if p["next_round"]:
            exp = next(r["team_games"][p["team"]] for r in rounds if r["round"] == p["next_round"])
            if p["next_games"] != exp:
                err(f"{tag}: next_games {p['next_games']} but team plays {exp}")
            form = [[h["round"], h["points"], h["games"], h["price"]] for h in p["rounds"] if h["final"] and h["round"] < p["next_round"]]
            want = pricing.calc_breakeven(p["price"], p["next_games"], form)
            if p["be"] != want:
                err(f"{tag}: be {p['be']} != recomputed {want}")
        for problem in check_avail(p.get("avail"), rules["scoring_rounds"]):
            err(f"{tag}: {problem}")
        pj = p["proj"] or {}
        for k in ("ppg", "round", "model"):
            if k not in pj:
                err(f"{tag}: proj missing {k!r}")
        if pj.get("ppg") is not None and p["next_round"] is not None and abs(pj["ppg"] * p["next_games"] - pj["round"]) > 0.11:
            err(f"{tag}: proj.round {pj['round']} != ppg x next_games")
        if "ppg_lo" in pj:  # v1 ranges (optional fields): lo <= projection <= hi
            if not (0 <= pj["ppg_lo"] <= pj["ppg"] <= pj["ppg_hi"]):
                err(f"{tag}: per-match range {pj['ppg_lo']}..{pj['ppg_hi']} doesn't hold ppg {pj['ppg']}")
            if not (0 <= pj["round_lo"] <= pj["round"] <= pj["round_hi"]) and p["next_games"]:
                err(f"{tag}: round range {pj['round_lo']}..{pj['round_hi']} doesn't hold {pj['round']}")
            if pj["ppg"] > 150 or pj["ppg_hi"] > 400:
                err(f"{tag}: projection out of range {pj}")
    by_team = {}
    for p in players:
        by_team[p["team"]] = by_team.get(p["team"], 0) + 1
    for t in teams:
        if by_team.get(t, 0) < 11:
            err(f"team {t} has only {by_team.get(t, 0)} players (needs 11+)")
    # a legal squad must be affordable: the cheapest 17 that fill the positions
    cheapest = sorted(p["price"] for p in players)[: rules["squad_size"]]
    if sum(cheapest) > rules["salary_cap"]:
        err("even the 17 cheapest players exceed the salary cap")
    return errors


def main(argv):
    path = argv[0] if argv else os.path.join(HERE, "bbl_data.json")
    with open(path, encoding="utf-8") as f:
        data = json.load(f)
    errors = check(data)
    if errors:
        print(f"check_data: {len(errors)} problem(s) in {path}")
        for e in errors[:60]:
            print("  -", e)
        return 1
    for w in avail_warnings(data):
        print("  warning:", w)
    r1 = data["rounds"][0]
    flagged = [p for p in data["players"] if p.get("avail")]
    print(f"availability: {len(flagged)} flagged, {sum(p['avail']['unavailable_r1'] for p in flagged)} out for Round 1")
    print(f"check_data OK: {len(data['players'])} players, {len(data['fixtures'])} matches, {len(data['rounds'])} rounds, "
          f"Round 1 DGR {', '.join(r1['dgr']) or 'none'}, first lock {r1['start']}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
