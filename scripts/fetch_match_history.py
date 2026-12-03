"""Download a finished SuperCoach BBL season's per-match stat rows (for the projection
model and the scoring-formula fit).

  python scripts/fetch_match_history.py 2025        # BBL|15 (URL year 2025 = 2025-26)
  python scripts/fetch_match_history.py 2024 2025   # several seasons

Writes debug/hist/sc_{year}.json (git-ignored; raw SuperCoach rows stay local):
  {"season", "fixtures": [...], "players": {id: {name, team, positions, prev_avg, prev_games,
   start_price, rounds: [...], matches: [...]}}}
One request per player (~170), 0.4 s apart.
"""
import json
import os
import sys
import time

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, HERE)
from update_bbl import fetch_json  # noqa: E402

OUT_DIR = os.path.join(HERE, "debug", "hist")
MATCH_KEYS = ("round", "fixture_id", "points", "games", "runs", "runs_bonus", "fours", "wickets",
              "wickets_bonus", "maiden_overs", "dotballs", "extras_conceded", "economy_rate",
              "catches", "runouts", "stumpings")
ROUND_KEYS = ("round", "games", "points", "price", "price_change")


def fetch_season(year):
    base = f"https://www.supercoach.com.au/{year}/api/bbl/classic/v1"
    settings = fetch_json(f"{base}/settings")
    last = int(settings["game"].get("final_scoring_round") or 9)
    fixtures = fetch_json(f"{base}/real_fixture")
    ids = set()
    for r in range(0, last + 1):
        ids |= {p["id"] for p in fetch_json(f"{base}/players-cf?embed=player_stats&round={r}")}
        time.sleep(0.3)
    players = {}
    for i in sorted(ids):
        try:
            d = fetch_json(f"{base}/players/{i}?embed=player_stats,positions,player_match_stats")
        except Exception as err:
            print(f"  player {i}: {err}")
            continue
        stats = sorted(d.get("player_stats") or [], key=lambda s: s["round"])
        players[str(i)] = {
            "name": f"{d['first_name']} {d['last_name']}",
            "team": d["team"]["abbrev"],
            "positions": [x["position"] for x in sorted(d.get("positions") or [], key=lambda x: x.get("sort", 9))],
            "prev_avg": d.get("previous_average"),
            "prev_games": d.get("previous_games"),
            "start_price": next((s.get("price") for s in stats if s["round"] == 0), None),
            "rounds": [{k: s.get(k) for k in ROUND_KEYS} for s in stats],
            "matches": [{k: m.get(k) for k in MATCH_KEYS} for m in d.get("player_match_stats") or []],
        }
        time.sleep(0.4)
    fx = [{"id": f["id"], "round": f["round"], "kickoff": f["kickoff"],
           "home": f["team1"]["abbrev"], "away": f["team2"]["abbrev"],
           "home_name": f["team1"]["name"], "away_name": f["team2"]["name"]} for f in fixtures]
    return {"season": settings["content"].get("season"), "year": int(year), "fixtures": fx, "players": players}


def main(years):
    os.makedirs(OUT_DIR, exist_ok=True)
    for y in years:
        data = fetch_season(y)
        path = os.path.join(OUT_DIR, f"sc_{y}.json")
        with open(path, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, separators=(",", ":"))
        n = sum(len(p["matches"]) for p in data["players"].values())
        print(f"{data['season']}: {len(data['players'])} players, {n} match rows -> {path}")


if __name__ == "__main__":
    main(sys.argv[1:] or ["2024", "2025"])
