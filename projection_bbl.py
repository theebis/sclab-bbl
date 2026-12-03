"""SCLab BBL projection v1 ("v1-career"): used by update_bbl.py; fitted and tested by
scripts/bbl_model.py (settings in model/bbl_params.json, career lines in
model/bbl_player_history.json). Standard library only.

  ppg   = (sum_j w_j * pts_j + k * prior) / (sum_j w_j + k)
          pts_j = his BBL matches in SuperCoach points (past seasons re-scored from Cricsheet,
                  this season SuperCoach's own round scores), w_j = recency weights
  prior = a * price / K + (1 - a) * role_mean[role]
  ranges: ppg x the role's quantiles of (actual / projection) -> middle 80% of one match;
          round total = sum of his matches drawn from that spread, widened by round_spread.
"""
import json
import math
import os

HERE = os.path.dirname(os.path.abspath(__file__))
PARAMS_PATH = os.path.join(HERE, "model", "bbl_params.json")
PLAYER_HIST_PATH = os.path.join(HERE, "model", "bbl_player_history.json")
MODEL_NAME = "v1-career"


def season_index(season):
    """'2025/26' or '2025-26' -> 2025."""
    return int(str(season)[:4])


def quantile(v, q):
    if not v:
        return 1.0
    i = q * (len(v) - 1)
    lo, hi = math.floor(i), math.ceil(i)
    return v[lo] + (v[hi] - v[lo]) * (i - lo)


def role_from_positions(positions):
    ps = set(positions or [])
    if "WKP" in ps:
        return "wk"
    if ps == {"BAT", "BWL"}:
        return "ar"
    if "BWL" in ps:
        return "bowl"
    return "bat"


def prior_of(params, price_over_k, role):
    a = params.get("a", 1.0)
    return a * price_over_k + (1 - a) * params.get("role_mean", {}).get(role, price_over_k)


def project_ppg(params, lines, prior, season_now):
    """lines: [{"season", "pts"}, ...] oldest first."""
    d, sd, k = params["match_decay"], params["season_decay"], params["k"]
    num = den = 0.0
    n = len(lines)
    for i, x in enumerate(lines):
        w = d ** (n - 1 - i) * sd ** max(0, season_now - season_index(x["season"]))
        num += w * x["pts"]
        den += w
    return (num + k * prior) / (den + k)


def ranges(ppg, games, role, rq, grid, round_spread=1.0, lo_q=0.10, hi_q=0.90):
    """Middle-80% ranges: per match (ppg_lo/hi) and for the round total (round_lo/hi)."""
    q = (rq.get(role) or rq.get("bat"))["q"]
    ilo = min(range(len(grid)), key=lambda i: abs(grid[i] - lo_q))
    ihi = min(range(len(grid)), key=lambda i: abs(grid[i] - hi_q))
    out = {"ppg_lo": round(ppg * q[ilo], 1), "ppg_hi": round(ppg * q[ihi], 1)}
    if games <= 0:
        out.update(round_lo=0.0, round_hi=0.0)
    elif games == 1:
        out.update(round_lo=out["ppg_lo"], round_hi=out["ppg_hi"])
    else:
        sums = [0.0]
        for _ in range(games):
            sums = [a + b for a in sums for b in q]
        sums.sort()
        med = quantile(sums, 0.5)
        lo = max(0.0, med + round_spread * (quantile(sums, lo_q) - med))
        hi = med + round_spread * (quantile(sums, hi_q) - med)
        out.update(round_lo=round(ppg * lo, 1), round_hi=round(ppg * hi, 1))
    return out


def load(params_path=PARAMS_PATH, hist_path=PLAYER_HIST_PATH):
    """(params, player_history) or (None, {}) when the model hasn't been fitted."""
    try:
        with open(params_path, encoding="utf-8") as f:
            params = json.load(f)
    except (OSError, ValueError):
        return None, {}
    try:
        with open(hist_path, encoding="utf-8") as f:
            ph = json.load(f).get("players") or {}
    except (OSError, ValueError):
        ph = {}
    return params, ph


def project_player(model, player_hist, price, K, positions, games_next, season_rows, season_now):
    """One player's v1 projection. season_rows = this season's finished rounds
    [{"games", "points"}, ...]; player_hist = his entry in bbl_player_history.json (or None)."""
    p = model["params"]
    role = (player_hist or {}).get("role") or role_from_positions(positions)
    lines = [{"season": s, "pts": pts} for s, pts_list in (player_hist or {}).get("seasons") or []
             if season_index(s) < season_now for pts in pts_list]
    cur = f"{season_now}/{str(season_now + 1)[-2:]}"
    for r in season_rows:
        g = int(r.get("games") or 0)
        for _ in range(g):
            lines.append({"season": cur, "pts": r["points"] / g})
    ppg = project_ppg(p, lines, prior_of(p, price / K, role), season_now)
    rq = model["role_ratio_quantiles"]
    rg = ranges(ppg, games_next, role, rq, rq["grid"], model.get("round_spread", 1.0),
                model.get("range", {}).get("lo_q", 0.10), model.get("range", {}).get("hi_q", 0.90))
    return {
        "ppg": round(ppg, 1),
        "round": round(ppg * games_next, 1),
        "model": MODEL_NAME,
        **rg,
        "role": role,
        "bbl_games": len(lines),
    }
