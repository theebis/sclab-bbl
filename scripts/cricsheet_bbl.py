"""Cricsheet BBL ball-by-ball -> per player per match raw stats.

Cricsheet (https://cricsheet.org, free, CC BY 3.0) publishes every BBL match ball by ball.
  python scripts/cricsheet_bbl.py            download (if needed) + summarise
                                             -> debug/hist/cricsheet_bbl.json (git-ignored)

Library use: load_matches() -> list of matches:
  {"id", "season": "2025/26", "date": "2025-12-14", "teams": [a, b], "stage": "...",
   "players": {name: {team, bat_pos, runs, balls, fours, sixes, out, dismissal,
                      overs_balls (legal balls bowled), conceded, wickets, maidens,
                      dots, wides, noballs, extras_runs, catches, runouts, runouts_direct,
                      stumpings, played: True}}}
Bowling follows the scorecard: a bowler is charged batter runs + wides + no-balls (not byes /
leg-byes); a maiden is a complete 6-ball over with nothing charged to the bowler; a dot ball is
a legal delivery with no runs of any kind (SuperCoach's count: a leg-bye is not a dot).
"runouts" counts run-outs with him as the only named fielder ("runouts_any": every one he was
in); run-outs with several fielders are listed in "shared_runouts" and credited by
apply_shared_runouts() once the wicketkeepers are known.
"""
import io
import json
import os
import sys
import urllib.request
import zipfile

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CACHE_DIR = os.path.join(HERE, "debug", "cricsheet")
ZIP_PATH = os.path.join(CACHE_DIR, "bbl_json.zip")
OUT = os.path.join(HERE, "debug", "hist", "cricsheet_bbl.json")
URL = "https://cricsheet.org/downloads/bbl_json.zip"
BOWLER_WICKETS = {"bowled", "caught", "lbw", "stumped", "caught and bowled", "hit wicket"}


def download(force=False):
    os.makedirs(CACHE_DIR, exist_ok=True)
    if force or not os.path.exists(ZIP_PATH):
        req = urllib.request.Request(URL, headers={"User-Agent": "sclab-bbl-data/1.0"})
        with urllib.request.urlopen(req, timeout=60) as res, open(ZIP_PATH, "wb") as f:
            f.write(res.read())
    return ZIP_PATH


def _blank(team):
    return {"team": team, "bat_pos": None, "runs": 0, "balls": 0, "fours": 0, "sixes": 0, "out": False,
            "dismissal": None, "overs_balls": 0, "conceded": 0, "wickets": 0, "maidens": 0, "dots": 0,
            "wides": 0, "noballs": 0, "extras_runs": 0, "catches": 0, "runouts": 0, "runouts_direct": 0, "runouts_any": 0,
            "stumpings": 0, "played": True}


def parse_match(d, mid=""):
    info = d["info"]
    teams = info["teams"]
    stats = {}
    for team, names in (info.get("players") or {}).items():
        for n in names:
            stats[n] = _blank(team)
    other = {teams[0]: teams[1], teams[1]: teams[0]}
    shared = []
    for inn in d.get("innings") or []:
        if inn.get("super_over"):
            continue
        bat_team = inn["team"]
        order = []
        for over in inn.get("overs") or []:
            per_bowler = {}
            legal_in_over = 0
            for b in over.get("deliveries") or []:
                bat, bowl, ns = b["batter"], b["bowler"], b.get("non_striker")
                for n, t in ((bat, bat_team), (ns, bat_team), (bowl, other[bat_team])):
                    if n and n not in stats:
                        stats[n] = _blank(t)
                for n in (bat, ns):
                    if n and n not in order:
                        order.append(n)
                ex = b.get("extras") or {}
                r = b["runs"]
                wide = ex.get("wides", 0)
                nb = ex.get("noballs", 0)
                legal = not wide and not nb
                s = stats[bat]
                if not wide:
                    s["balls"] += 1
                s["runs"] += r["batter"]
                if r["batter"] == 4 and not r.get("non_boundary"):
                    s["fours"] += 1
                if r["batter"] == 6:
                    s["sixes"] += 1
                bw = stats[bowl]
                charged = r["batter"] + wide + nb
                bw["conceded"] += charged
                bw["wides"] += 1 if wide else 0
                bw["noballs"] += 1 if nb else 0
                bw["extras_runs"] += wide + nb
                if legal:
                    bw["overs_balls"] += 1
                    legal_in_over += 1
                    if r["total"] == 0:  # SuperCoach: a leg-bye / bye off a legal ball is not a dot
                        bw["dots"] += 1
                per_bowler.setdefault(bowl, [0, 0])
                per_bowler[bowl][0] += 1 if legal else 0
                per_bowler[bowl][1] += charged
                for w in b.get("wickets") or []:
                    kind = w["kind"]
                    out = w["player_out"]
                    if out in stats and kind not in ("retired hurt", "retired not out"):
                        stats[out]["out"] = True
                        stats[out]["dismissal"] = kind
                    if kind in BOWLER_WICKETS:
                        bw["wickets"] += 1
                    fielders = [f.get("name") for f in w.get("fielders") or [] if f.get("name") and not f.get("substitute")]
                    if kind == "caught and bowled":
                        bw["catches"] += 1
                    elif kind == "caught":
                        for f in fielders[:1]:
                            stats.setdefault(f, _blank(other[bat_team]))["catches"] += 1
                    elif kind == "stumped":
                        for f in fielders[:1]:
                            stats.setdefault(f, _blank(other[bat_team]))["stumpings"] += 1
                    elif kind == "run out":
                        # SuperCoach credits ONE fielder per run-out. A single named fielder gets it
                        # here; two or more are left to credit_runout() (needs who kept wicket)
                        for f in fielders:
                            stats.setdefault(f, _blank(other[bat_team]))["runouts_any"] += 1
                        if len(fielders) == 1:
                            stats[fielders[0]]["runouts"] += 1
                            stats[fielders[0]]["runouts_direct"] += 1
                        elif fielders:
                            shared.append({"fielders": fielders, "bowler": bowl})
            # maiden: one bowler bowled the whole 6-ball over and was charged nothing
            if len(per_bowler) == 1:
                (bowl, (legal_b, charged)), = per_bowler.items()
                if legal_b >= 6 and charged == 0:
                    stats[bowl]["maidens"] += 1
        for i, n in enumerate(order):
            stats[n]["bat_pos"] = i + 1
    return {
        "id": mid,
        "season": info.get("season"),
        "date": (info.get("dates") or [None])[0],
        "teams": teams,
        "stage": (info.get("event") or {}).get("stage") or (info.get("event") or {}).get("match_number"),
        "no_result": "result" in (info.get("outcome") or {}) and info["outcome"]["result"] == "no result",
        "players": stats,
        "shared_runouts": shared,
    }


def credit_runout(fielders, bowler, keepers=()):
    """Which fielder SuperCoach credits for a run-out with several named fielders (BBL|14-15:
    25 of 28): not the bowler; else not the wicketkeeper; else the first named."""
    pool = [f for f in fielders if f != bowler] or list(fielders)
    pool2 = [f for f in pool if f not in keepers] or pool
    return pool2[0]


def apply_shared_runouts(match, keepers=()):
    """Add credit_runout()'s pick to each player's "runouts" (returns a new players dict)."""
    players = {n: dict(s) for n, s in match["players"].items()}
    for ro in match.get("shared_runouts") or []:
        f = credit_runout(ro["fielders"], ro["bowler"], keepers)
        if f in players:
            players[f]["runouts"] += 1
    return players


def load_matches(seasons=None, path=None):
    path = path or download()
    out = []
    with zipfile.ZipFile(path) as z:
        for name in z.namelist():
            if not name.endswith(".json"):
                continue
            d = json.load(io.TextIOWrapper(z.open(name), encoding="utf-8"))
            if seasons and d["info"].get("season") not in seasons:
                continue
            if d["info"].get("gender") not in (None, "male"):
                continue
            out.append(parse_match(d, name[:-5]))
    out.sort(key=lambda m: (m["date"] or "", m["id"]))
    return out


def main():
    ms = load_matches()
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(ms, f, ensure_ascii=False, separators=(",", ":"))
    by = {}
    for m in ms:
        by[m["season"]] = by.get(m["season"], 0) + 1
    print(f"{len(ms)} BBL matches -> {OUT}")
    print("  " + ", ".join(f"{k}: {v}" for k, v in sorted(by.items())))


if __name__ == "__main__":
    sys.exit(main())
