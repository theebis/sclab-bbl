"""Download a finished BBL SuperCoach season's per-round prices for the price-model tests.

  python scripts/fetch_price_history.py 2025 2637.1 tests/fixtures/bbl15_price_history.json

(URL year 2025 = the 2025-26 season = BBL|15; K = that season's magic number.)
One request per player (~170), 0.4 s apart. Only needed to add a season.
"""
import json
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from update_bbl import fetch_json  # noqa: E402


def main(year, K, out):
    base = f"https://www.supercoach.com.au/{year}/api/bbl/classic/v1"
    settings = fetch_json(f"{base}/settings")
    last = int(settings["game"].get("final_scoring_round") or 9)
    ids = set()
    for r in range(0, last + 1):
        ids |= {p["id"] for p in fetch_json(f"{base}/players-cf?embed=player_stats&round={r}")}
        time.sleep(0.3)
    players = {}
    for i in sorted(ids):
        d = fetch_json(f"{base}/players/{i}?embed=player_stats")
        rows = [[s["round"], s.get("games") or 0, s.get("points") or 0, s.get("price")] for s in d.get("player_stats") or []]
        rows.sort()
        if rows and rows[0][0] == 0 and rows[0][3]:
            players[str(i)] = rows
        time.sleep(0.4)
    season = settings["content"].get("season")
    with open(out, "w", encoding="utf-8") as f:
        json.dump({"season": season, "K": K, "note": "Per player: [round, games, points, price after the round]; round 0 = starting price.",
                   "players": players}, f, separators=(",", ":"))
    print(f"{season}: {len(players)} players -> {out}")


if __name__ == "__main__":
    main(sys.argv[1], float(sys.argv[2]), sys.argv[3])
