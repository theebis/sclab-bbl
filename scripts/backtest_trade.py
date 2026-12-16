"""Walk-forward BBL|15 trade audit. Run python scripts/backtest_trade.py.

Requires local debug/hist archives, created by scripts/fetch_match_history.py 2025
and scripts/cricsheet_bbl.py. Only aggregate results should be published.
"""
import argparse
import json
from pathlib import Path
from statistics import median
import subprocess

import bbl_model as model
import bbl_history as hist
import projection_bbl as projections


def build_inputs(year=2025):
    sc = hist.load_sc(year)
    # Match names against preceding seasons only, even when the player never
    # appeared during BBL|15. A listing in the prior price file is sufficient.
    lines = model.career_lines([m for m in hist.load_cricsheet() if model.season_index(m["season"]) < year])
    players = [dict(id=int(pid), **p) for pid, p in sc["players"].items()]
    teams = {p["team"]: {"name": hist.team_name(sc, p["team"])} for p in players}
    careers = model.build_player_history({"players": players, "teams": teams}, lines)
    # Starting-price conversion using only returning players, excluding floor prices.
    k = round(median(p["start_price"] / p["prev_avg"] for p in players
                     if p["prev_avg"] and p["prev_games"] >= 5 and (p["start_price"] or 0) > 39500), 1)
    params, _ = projections.load()
    schedule = []
    for r in range(1, 10):
        games = dict.fromkeys(teams, 0)
        for f in sc["fixtures"]:
            if f["round"] == r:
                games[f["home"]] += 1
                games[f["away"]] += 1
        schedule.append({"round": r, "team_games": games})

    pools = {}
    for r in range(2, 10):
        pool = []
        for p in players:
            previous = sorted([h for h in p["rounds"] if h["round"] < r and h["price"]],
                              key=lambda h: h["round"])
            if not previous:
                continue
            price = previous[-1]["price"]
            history = [dict(h, final=True) for h in previous if h["round"] > 0]
            games = schedule[r - 1]["team_games"][p["team"]]
            proj = projections.project_player(params, careers[str(p["id"])], price, k,
                                               p["positions"], games, history, year)
            pool.append(dict(id=p["id"], name=p["name"], team=p["team"], positions=p["positions"],
                             lastGames=p["prev_games"], price=price, proj=proj, projPpg=proj["ppg"], projRound=proj["round"],
                             next_games=games, nextGames=games, rounds=history, active=True))
        pools[r] = pool

    # Outcomes stay separate and are never delivered to the recommendation engine.
    actual = {p["id"]: {h["round"]: h for h in p["rounds"] if h["round"]} for p in players}
    return {"year": year, "pools": pools, "actual": actual, "schedule": schedule, "k": k,
            "matches": len(sc["fixtures"]), "players": len(players),
            "player_games": sum(len(p["matches"]) for p in players)}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--stage", choices=["development", "holdout", "all"], default="all")
    parser.add_argument("--samples", type=int, default=100, help="Number of legal synthetic squads per round")
    parser.add_argument("--horizon", type=int, choices=(1, 3), default=1)
    parser.add_argument("--trades", type=int, choices=(1, 2, 3), default=1)
    parser.add_argument("--baseline", type=Path, help="Compare against an earlier trade_engine.js and its sibling pricing_bbl.js")
    parser.add_argument("--year", type=int, choices=(2024, 2025), default=2025)
    parser.add_argument("--seed", type=int, default=731)
    args = parser.parse_args()
    if args.samples < 1:
        parser.error("--samples must be positive")
    subprocess.run(["node", str(Path(__file__).with_suffix(".js")), args.stage, str(args.samples), str(args.horizon), str(args.trades), str(args.baseline.resolve()) if args.baseline else "", str(args.seed)],
                   input=json.dumps(build_inputs(args.year)), text=True, check=True)
