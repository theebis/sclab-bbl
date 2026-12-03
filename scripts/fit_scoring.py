"""Check the SuperCoach BBL scoring formula (scoring_bbl.py / .js) against SuperCoach's own
per-match rows for finished seasons, using Cricsheet ball-by-ball as the raw stat line.

  python scripts/fit_scoring.py              BBL|14 + BBL|15 -> prints accuracy, writes
                                             model/scoring_fit.json (numbers only, no raw rows)
  python scripts/fit_scoring.py --show 20    also print the first 20 mismatches

Needs debug/hist/sc_{2024,2025}.json (scripts/fetch_match_history.py) and Cricsheet
(downloaded automatically by scripts/cricsheet_bbl.py).
"""
import datetime as dt
import json
import os
import sys

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, "scripts"))
import bbl_history as hist  # noqa: E402
import scoring_bbl as scoring  # noqa: E402

OUT = os.path.join(HERE, "model", "scoring_fit.json")


def evaluate(years=(2024, 2025), show=0):
    cs = hist.load_cricsheet()
    report = {"fitted": dt.date.today().isoformat(), "source": "SuperCoach per-match rows vs Cricsheet ball-by-ball",
              "seasons": {}}
    allrows = []
    for y in years:
        rows = hist.join_season(hist.load_sc(y), cs)
        joined = [r for r in rows if r["raw"]]
        allrows += joined
        report["seasons"][hist.SEASON_OF_YEAR.get(y, str(y))] = summarise(joined, len(rows))
    report["all"] = summarise(allrows, None)
    if show:
        bad = [r for r in allrows if scoring.score(r["raw"])[0] != r["sc"]["points"]]
        for r in bad[:show]:
            tot, parts = scoring.score(r["raw"])
            diff = {k: (parts[k], r["sc"][scoring.FEED_KEYS[k]]) for k in scoring.PART_KEYS
                    if parts[k] != r["sc"][scoring.FEED_KEYS[k]]}
            print(f"  R{r['round']} {r['name']}: ours {tot} vs SC {r['sc']['points']}  {diff}")
    return report


def summarise(rows, total_rows):
    n = len(rows)
    exact = 0
    abs_err = 0
    within5 = 0
    cats = {k: 0 for k in scoring.PART_KEYS}
    for r in rows:
        tot, parts = scoring.score(r["raw"])
        err = tot - r["sc"]["points"]
        exact += err == 0
        within5 += abs(err) <= 5
        abs_err += abs(err)
        for k in scoring.PART_KEYS:
            cats[k] += parts[k] == r["sc"][scoring.FEED_KEYS[k]]
    out = {"rows": n, "exact": exact, "exact_pct": round(100 * exact / n, 2) if n else None,
           "within_5_pct": round(100 * within5 / n, 2) if n else None,
           "mean_abs_error": round(abs_err / n, 3) if n else None,
           "category_exact_pct": {k: round(100 * v / n, 2) for k, v in cats.items()} if n else {}}
    if total_rows is not None:
        out["sc_rows"] = total_rows
        out["joined_pct"] = round(100 * n / total_rows, 1) if total_rows else None
    return out


def main(argv):
    show = int(argv[argv.index("--show") + 1]) if "--show" in argv else 0
    rep = evaluate(show=show)
    for s, v in list(rep["seasons"].items()) + [("all", rep["all"])]:
        print(f"{s}: {v['exact']}/{v['rows']} match rows exact ({v['exact_pct']}%), "
              f"mean error {v['mean_abs_error']} pts, within 5 pts {v['within_5_pct']}%"
              + (f"  [joined {v['rows']}/{v['sc_rows']} SuperCoach rows]" if "sc_rows" in v else ""))
    print("by category:", ", ".join(f"{k} {p}%" for k, p in rep["all"]["category_exact_pct"].items()))
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(rep, f, indent=1)
    print(f"-> {OUT}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
