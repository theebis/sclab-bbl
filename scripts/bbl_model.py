"""SCLab BBL projection model v1: fitted on BBL|14, tested out-of-sample on BBL|15.

Idea: SuperCoach only has BBL|14 and BBL|15, but Cricsheet has every BBL match ball by ball
since 2011-12, and the SuperCoach BBL scoring formula (scoring_bbl.py) reproduces SuperCoach's
own match scores 99.5% exactly. So every player gets his whole BBL career re-scored in SuperCoach
points, plus his role (batting position, overs bowled), instead of one season's average.

  ppg  = (sum_j w_j * pts_j + k * prior) / (sum_j w_j + k)
         w_j   = match_decay ^ (his matches since j) * season_decay ^ (seasons ago)
         prior = a * price / K + (1 - a) * role_mean[role]
                 (price during the round; K = that season's magic number; role = bat/wk/ar/bowl)
  ppg_lo / ppg_hi = middle 80% of one match: ppg x role quantiles of (actual / projection)
  round_lo / round_hi = middle 80% of the round total (each match drawn from the role spread)

Honest tests (only data from before each round's first match is used for that round):
  fit    = grid search on BBL|14 walk-forward (rounds 1-9), MAE per match
  test   = BBL|15 walk-forward with the BBL|14 settings (never seen by the fit)
  vs     v0-shrink (the Day 1 placeholder) and price / K, on exactly the same match rows

  python scripts/bbl_model.py            fit + test, write model/bbl_params.json and
                                         model/bbl_player_history.json (BBL|16 players' career lines)
  python scripts/bbl_model.py --report   print the saved results only
"""
import datetime as dt
import json
import math
import os
import statistics as st
import sys

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, "scripts"))
import bbl_history as hist  # noqa: E402
import cricsheet_bbl  # noqa: E402
import projection_bbl as P  # noqa: E402
import scoring_bbl as scoring  # noqa: E402
from projection_bbl import prior_of, project_ppg, quantile, season_index  # noqa: E402,F401

PARAMS_OUT = os.path.join(HERE, "model", "bbl_params.json")
PLAYER_HIST_OUT = os.path.join(HERE, "model", "bbl_player_history.json")
SEASON_K = {2024: 2953.9, 2025: 2637.1}  # pricing_bbl.py CALIBRATED_ON; BBL|16 uses pricing.K
ROLES = ("bat", "wk", "ar", "bowl")
QGRID = [i / 20 for i in range(1, 20)]  # 0.05 .. 0.95
CURRENT_SEASON = 2026  # BBL|16 = 2026/27
AEDT = dt.timezone(dt.timedelta(hours=11))

GRID = {
    "match_decay": [0.97, 0.98, 0.99, 0.995, 1.0],
    "season_decay": [0.5, 0.7, 0.85, 1.0],
    "k": [8, 12, 16, 24, 32, 48, 64, 96, 128],
    "a": [0.0, 0.2, 0.35, 0.5, 0.65, 0.8, 1.0],
}
ROUND_SPREAD_GRID = [1.0, 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.8, 2.0]


# ------------------------------------------------------------ career lines from Cricsheet
def career_lines(cs_matches):
    """{cricsheet name: [match line, ...]} sorted by date; each line carries SuperCoach points."""
    out = {}
    for m in cs_matches:
        if m.get("no_result") and not any(p["balls"] or p["overs_balls"] for p in m["players"].values()):
            continue
        players = cricsheet_bbl.apply_shared_runouts(m)  # keepers unknown here: bowler rule only
        for name, s in players.items():
            pts, _ = scoring.score(s)
            out.setdefault(name, []).append({
                "date": m["date"], "season": m["season"], "pts": pts,
                "bat_pos": s["bat_pos"], "balls": s["balls"], "bowl_balls": s["overs_balls"],
                "team": s["team"],
            })
    for v in out.values():
        v.sort(key=lambda x: x["date"])
    return out


def role_of(lines, positions):
    """bat / wk / ar / bowl from his recent matches (else his SuperCoach positions)."""
    if "WKP" in (positions or []):
        return "wk"
    recent = lines[-20:]
    if len(recent) >= 3:
        bowl = st.mean(x["bowl_balls"] for x in recent)
        pos = [x["bat_pos"] for x in recent if x["bat_pos"]]
        top = (sum(1 for p in pos if p <= 6) / len(recent)) if recent else 0
        if bowl >= 12 and top >= 0.4:
            return "ar"
        if bowl >= 12:
            return "bowl"
        if bowl >= 6 and top >= 0.3:
            return "ar"
        if bowl >= 6:
            return "bowl"  # a part-time bowler batting low (e.g. a spinner bowling 1-2 overs)
        return "bat"
    ps = set(positions or [])
    if ps == {"BAT", "BWL"}:
        return "ar"
    if "BWL" in ps:
        return "bowl"
    return "bat"


# ------------------------------------------------------------ backtest
def round_starts(sc):
    out = {}
    for f in sc["fixtures"]:
        t = dt.datetime.fromisoformat(f["kickoff"])
        out[f["round"]] = min(out.get(f["round"], t), t)
    return out


def price_during(p, r):
    """Price during round r = row r price - row r price_change (row 0 = start price)."""
    rows = {x["round"]: x for x in p["rounds"]}
    if r in rows and rows[r].get("price"):
        return rows[r]["price"] - (rows[r].get("price_change") or 0)
    prev = [x for x in p["rounds"] if x["round"] < r and x.get("price")]
    return prev[-1]["price"] if prev else p.get("start_price")


def season_rows(year, cs_matches, lines_by_name):
    """Every SuperCoach match row of a season with what was known before its round started."""
    sc = hist.load_sc(year)
    rows = hist.join_season(sc, cs_matches)
    names = hist.cricsheet_name_map(rows)
    starts = round_starts(sc)
    K = SEASON_K[year]
    out = []
    for r in rows:
        p = sc["players"][str(r["pid"])]
        start = starts[r["round"]].astimezone(AEDT).date().isoformat()
        cs_name = names.get(r["pid"])
        lines = [x for x in lines_by_name.get(cs_name, []) if x["date"] < start] if cs_name else []
        # this season so far, SuperCoach's own per-match points (in case Cricsheet missed a match)
        price = price_during(p, r["round"])
        prev_avg, prev_games = p.get("prev_avg") or 0, p.get("prev_games") or 0
        season_rows_before = [m for m in p["matches"] if m["round"] < r["round"]]
        out.append({
            "year": year, "pid": r["pid"], "round": r["round"], "actual": r["sc"]["points"],
            "price": price, "K": K, "lines": lines, "positions": p["positions"],
            "prev_avg": prev_avg, "prev_games": prev_games,
            "season_pts": sum(m["points"] for m in season_rows_before),
            "season_games": sum(m.get("games") or 1 for m in season_rows_before),
        })
    return out


def v0_shrink(x):
    prior = x["prev_avg"] if x["prev_games"] >= 3 and x["prev_avg"] > 0 else x["price"] / x["K"]
    return (x["season_pts"] + 3 * prior) / (x["season_games"] + 3)


def v1(params, x):
    if "_role" not in x:
        x["_role"] = role_of(x["lines"], x["positions"])
    return project_ppg(params, x["lines"], prior_of(params, x["price"] / x["K"], x["_role"]), x["year"])


def role_means(rows):
    by = {}
    for x in rows:
        by.setdefault(role_of(x["lines"], x["positions"]), []).append(x["actual"])
    return {r: round(st.mean(v), 2) for r, v in sorted(by.items())}


def mae(pred, rows):
    return sum(abs(pred(x) - x["actual"]) for x in rows) / len(rows)


def bias(pred, rows):
    return sum(pred(x) - x["actual"] for x in rows) / len(rows)


def fit(train):
    import itertools
    rm = role_means(train)
    best = None
    for d, sd, k, a in itertools.product(GRID["match_decay"], GRID["season_decay"], GRID["k"], GRID["a"]):
        p = {"match_decay": d, "season_decay": sd, "k": k, "a": a, "role_mean": rm}
        e = mae(lambda x: v1(p, x), train)
        if best is None or e < best[0] - 1e-9:
            best = (e, p)
    return best[1], best[0]


def fit_round_spread(params, rq, rows):
    """Widen the round-total spread around its median so 80% of BBL|14 round totals land inside
    (a player's matches in one round aren't independent: the projection miss is shared)."""
    best = None
    for f in ROUND_SPREAD_GRID:
        rq2 = {**rq, "_round_spread": f}
        cov, _n = round_coverage(params, rq2, rows)
        if cov is not None and (best is None or abs(cov - 80) < abs(best[1] - 80)):
            best = (f, cov)
    return best


def ratio_quantiles(params, rows):
    """Per role: quantiles of actual / projection over the training rows."""
    by = {r: [] for r in ROLES}
    for x in rows:
        pr = v1(params, x)
        if pr > 1:
            by[x["_role"]].append(x["actual"] / pr)
    out = {}
    for role, v in by.items():
        v.sort()
        out[role] = {"n": len(v), "q": [round(quantile(v, q), 4) for q in QGRID]}
    return out


def ranges(ppg, games, role, rq, lo_q=0.10, hi_q=0.90):
    """Same code as the scraper (projection_bbl.ranges)."""
    return P.ranges(ppg, games, role, rq, QGRID, rq.get("_round_spread", 1.0), lo_q, hi_q)


def coverage(params, rq, rows):
    inside = 0
    by = {r: [0, 0] for r in ROLES}
    for x in rows:
        pr = v1(params, x)
        role = role_of(x["lines"], x["positions"])
        rg = ranges(pr, 1, role, rq)
        ok = rg["ppg_lo"] <= x["actual"] <= rg["ppg_hi"]
        inside += ok
        by[role][0] += ok
        by[role][1] += 1
    return round(100 * inside / len(rows), 1), {r: round(100 * a / b, 1) if b else None for r, (a, b) in by.items()}


def round_coverage(params, rq, rows):
    """Round totals (players with 2+ matches in a round): share inside round_lo..round_hi."""
    groups = {}
    for x in rows:
        groups.setdefault((x["year"], x["pid"], x["round"]), []).append(x)
    inside = n = 0
    for g in groups.values():
        if len(g) < 2:
            continue
        x = g[0]
        pr = v1(params, x)
        rg = ranges(pr, len(g), role_of(x["lines"], x["positions"]), rq)
        inside += rg["round_lo"] <= sum(y["actual"] for y in g) <= rg["round_hi"]
        n += 1
    return (round(100 * inside / n, 1) if n else None), n


def by_round_mae(preds, rows):
    out = {}
    for r in sorted({x["round"] for x in rows}):
        sub = [x for x in rows if x["round"] == r]
        out[r] = {name: round(mae(f, sub), 2) for name, f in preds.items()}
        out[r]["rows"] = len(sub)
    return out


def summary(preds, rows):
    r1 = [x for x in rows if x["round"] == 1]
    rest = [x for x in rows if x["round"] > 1]
    hist_known = [x for x in rows if len(x["lines"]) >= 5]
    newbies = [x for x in rows if len(x["lines"]) < 5]
    out = {}
    for name, f in preds.items():
        out[name] = {"mae": round(mae(f, rows), 3), "bias": round(bias(f, rows), 2),
                     "mae_round1": round(mae(f, r1), 3), "mae_rounds2_9": round(mae(f, rest), 3),
                     "mae_5plus_bbl_games": round(mae(f, hist_known), 3) if hist_known else None,
                     "mae_under5_bbl_games": round(mae(f, newbies), 3) if newbies else None}
    out["rows"] = len(rows)
    out["rows_5plus_bbl_games"] = len(hist_known)
    return out


def bootstrap_gain(f_new, f_old, rows, n=2000, seed=7):
    """Mean MAE gain (old - new) with a 90% interval, resampling players (clustered)."""
    import random
    rnd = random.Random(seed)
    by = {}
    for x in rows:
        by.setdefault(x["pid"], []).append(abs(f_old(x) - x["actual"]) - abs(f_new(x) - x["actual"]))
    keys = list(by)
    gains = []
    for _ in range(n):
        s = c = 0
        for _k in keys:
            v = by[keys[rnd.randrange(len(keys))]]
            s += sum(v)
            c += len(v)
        gains.append(s / c)
    gains.sort()
    tot = sum(sum(v) for v in by.values()) / sum(len(v) for v in by.values())
    return round(tot, 3), round(gains[int(0.05 * n)], 3), round(gains[int(0.95 * n)], 3)


# ------------------------------------------------------------ BBL|16 player career lines
def map_current_players(data_players, lines_by_name):
    """BBL|16 SuperCoach players -> Cricsheet names (name fit, then same team last season)."""
    recent = {n: v for n, v in lines_by_name.items() if season_index(v[-1]["season"]) >= 2019}
    out = {}
    for p in data_players:
        team = p.get("team_name")
        cands = []
        for n, v in recent.items():
            s = hist.name_score(p["name"], n)
            if s >= 7:
                same_team = v[-1]["team"] == team
                # a full-name and an initials fit count the same (Cricsheet lists some players both ways)
                cands.append((min(s, 9), same_team, v[-1]["date"], n))
        cands.sort(reverse=True)
        if not cands:
            continue
        if len(cands) > 1 and cands[0][:3] == cands[1][:3]:
            continue  # two equally good fits, same last appearance: don't guess
        out[p["id"]] = cands[0][3]
    return out


def build_player_history(data, lines_by_name):
    teams = data.get("teams") or {}
    players = [{"id": p["id"], "name": p["name"], "team_name": (teams.get(p["team"]) or {}).get("name")}
               for p in data["players"]]
    names = map_current_players(players, lines_by_name)
    out = {}
    for p in data["players"]:
        n = names.get(p["id"])
        # past seasons only: this season comes from SuperCoach's own round scores
        lines = [x for x in lines_by_name.get(n, []) if season_index(x["season"]) < CURRENT_SEASON] if n else []
        seasons = {}
        for x in lines:
            seasons.setdefault(x["season"], []).append(x["pts"])
        out[str(p["id"])] = {
            "name": p["name"], "cricsheet": n,
            "role": role_of(lines, p["positions"]),
            "bbl_games": len(lines),
            "seasons": [[k, v] for k, v in sorted(seasons.items())],  # [season, [points per match, oldest first]]
        }
    return out


# ------------------------------------------------------------ main
def run():
    cs = hist.load_cricsheet()
    lines_by_name = career_lines(cs)
    train = season_rows(2024, cs, lines_by_name)
    test = season_rows(2025, cs, lines_by_name)
    params, train_mae = fit(train)
    rq = ratio_quantiles(params, train)
    spread, train_rcov = fit_round_spread(params, rq, train)
    rq["_round_spread"] = spread
    no_hist = {**params, "k": 1e12}  # ablation: same prior, career history switched off
    preds = {"v1": lambda x: v1(params, x), "v0_shrink": v0_shrink, "price_over_K": lambda x: x["price"] / x["K"],
             "v1_no_history": lambda x: v1(no_hist, x)}
    cov, cov_role = coverage(params, rq, test)
    rcov, rn = round_coverage(params, rq, test)
    gain_v0 = bootstrap_gain(preds["v1"], v0_shrink, test)
    gain_pk = bootstrap_gain(preds["v1"], preds["price_over_K"], test)
    gain_v0_r1 = bootstrap_gain(preds["v1"], v0_shrink, [x for x in test if x["round"] == 1])
    gain_hist = bootstrap_gain(preds["v1"], preds["v1_no_history"], test)
    out = {
        "model": P.MODEL_NAME,
        "fitted": dt.date.today().isoformat(),
        "params": params,
        "season_K": {str(k): v for k, v in SEASON_K.items()},
        "role_ratio_quantiles": {"grid": QGRID, **{k: v for k, v in rq.items() if not k.startswith("_")}},
        "round_spread": spread,
        "range": {"lo_q": 0.10, "hi_q": 0.90},
        "backtest": {
            "method": "walk-forward: each round uses only matches before its first match; settings fitted on BBL|14 only",
            "train_bbl14": {"mae_v1_fitted": round(train_mae, 3), "round_coverage_pct": train_rcov,
                            **summary(preds, train)},
            "test_bbl15": summary(preds, test),
            "test_bbl15_by_round": by_round_mae(preds, test),
            "test_bbl15_gain_vs_v0": {"mean": gain_v0[0], "ci90": [gain_v0[1], gain_v0[2]]},
            "test_bbl15_gain_vs_price_over_K": {"mean": gain_pk[0], "ci90": [gain_pk[1], gain_pk[2]]},
            "test_bbl15_gain_from_career_history": {"mean": gain_hist[0], "ci90": [gain_hist[1], gain_hist[2]]},
            "test_bbl15_round1_gain_vs_v0": {"mean": gain_v0_r1[0], "ci90": [gain_v0_r1[1], gain_v0_r1[2]]},
            "test_bbl15_range_coverage_pct": {"per_match": cov, "by_role": cov_role,
                                              "round_2plus_games": rcov, "round_2plus_rows": rn,
                                              "target": 80},
        },
        "notes": [
            "MAE = mean absolute miss per match, only matches the player played (availability is not modelled).",
            "SuperCoach points for past matches are re-scored from Cricsheet ball-by-ball with scoring_bbl.py "
            "(99.5% exact vs SuperCoach on BBL|14-15).",
            "Honest read: the gain over v0 comes from the prior (half price / K, half the role's average: "
            "SuperCoach prices under-rate all-rounders and bowlers); the re-scored career average adds "
            "nothing measurable on BBL|15 (see test_bbl15_gain_from_career_history). Cricsheet's main use "
            "is the role (batting position, overs bowled) that sets the prior and the ranges.",
            "Cricsheet data: cricsheet.org, CC BY 3.0.",
        ],
    }
    return out, lines_by_name


def print_report(rep):
    b = rep["backtest"]
    print(f"params {rep['params']}")
    for name, key in (("BBL|14 (fit)", "train_bbl14"), ("BBL|15 (test)", "test_bbl15")):
        s = b[key]
        print(f"{name}: {s['rows']} match rows")
        for m in ("v1", "v1_no_history", "v0_shrink", "price_over_K"):
            v = s[m]
            print(f"  {m:13s} MAE {v['mae']:6.2f}  (Round 1 {v['mae_round1']:6.2f}, Rounds 2-9 {v['mae_rounds2_9']:6.2f}, "
                  f"5+ BBL games {v['mae_5plus_bbl_games']}, <5 {v['mae_under5_bbl_games']})  bias {v['bias']:+.2f}")
    g = b["test_bbl15_gain_vs_v0"]
    print(f"BBL|15 gain v1 vs v0: {g['mean']:+.2f} pts/match (90% {g['ci90'][0]:+.2f} .. {g['ci90'][1]:+.2f}, clustered by player)")
    g = b["test_bbl15_round1_gain_vs_v0"]
    print(f"  Round 1 only:        {g['mean']:+.2f} (90% {g['ci90'][0]:+.2f} .. {g['ci90'][1]:+.2f})")
    g = b["test_bbl15_gain_from_career_history"]
    print(f"BBL|15 gain from the career history alone (v1 vs v1 without it): {g['mean']:+.2f} "
          f"(90% {g['ci90'][0]:+.2f} .. {g['ci90'][1]:+.2f})")
    g = b["test_bbl15_gain_vs_price_over_K"]
    print(f"BBL|15 gain v1 vs price/K: {g['mean']:+.2f} (90% {g['ci90'][0]:+.2f} .. {g['ci90'][1]:+.2f})")
    c = b["test_bbl15_range_coverage_pct"]
    print(f"80% range coverage on BBL|15: per match {c['per_match']}% {c['by_role']}; "
          f"round totals (2+ matches) {c['round_2plus_games']}% of {c['round_2plus_rows']}")
    print("by round (BBL|15):", {r: (v['v1'], v['v0_shrink']) for r, v in b["test_bbl15_by_round"].items()})


def main(argv):
    if "--report" in argv:
        with open(PARAMS_OUT, encoding="utf-8") as f:
            print_report(json.load(f))
        return 0
    rep, lines_by_name = run()
    os.makedirs(os.path.dirname(PARAMS_OUT), exist_ok=True)
    with open(PARAMS_OUT, "w", encoding="utf-8") as f:
        json.dump(rep, f, indent=1)
    data_path = os.path.join(HERE, "bbl_data.json")
    if os.path.exists(data_path):
        with open(data_path, encoding="utf-8") as f:
            data = json.load(f)
        ph = build_player_history(data, lines_by_name)
        with open(PLAYER_HIST_OUT, "w", encoding="utf-8") as f:
            json.dump({"note": "BBL career matches re-scored in SuperCoach points from Cricsheet (CC BY 3.0); "
                               "seasons = [season, [points per match, oldest first]].",
                       "built": dt.date.today().isoformat(), "players": ph}, f, separators=(",", ":"))
        n = sum(1 for v in ph.values() if v["bbl_games"])
        print(f"BBL|16 players with a BBL career found: {n}/{len(ph)} -> {PLAYER_HIST_OUT}")
    print_report(rep)
    print(f"-> {PARAMS_OUT}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
