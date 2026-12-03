"""Check / re-fit the SuperCoach BBL price formula against real price changes.

Usage:
  python scripts/fit_price.py                      # live bbl_data.json (this season)
  python scripts/fit_price.py tests/fixtures/bbl15_price_history.json
  python scripts/fit_price.py FILE --fit-k         # also search K (magic number)

Input: bbl_data.json (players[].rounds + pricing.K) or a compact history file
{"K": .., "players": {id: [[round, games, points, price_after], ...]}} where the
round-0 row holds the starting price.

For every round it finds the scale A that reproduces the most changes and reports
how many are exact to the $100. Run it after Round 1's first price move: if the
exact share is below ~98%, K or the window rules have changed.
"""
import json
import math
import os
import sys

WINDOW_GAMES = 3
DIVISOR = 12.0
MIN_PRICE = 39500


def r100(x):
    return math.floor(x / 100 + 0.5) * 100


def load(path):
    with open(path, encoding="utf-8") as f:
        d = json.load(f)
    if "players" in d and isinstance(d["players"], dict):
        return float(d["K"]), {str(k): v for k, v in d["players"].items()}
    K = float(d["pricing"]["K"])
    players = {}
    for p in d["players"]:
        rows = [[0, 0, 0, p.get("start_price") or p["price"]]]
        rows += [[r["round"], r["games"], r["points"], r["price"]] for r in p.get("rounds") or [] if r.get("final")]
        players[str(p["id"])] = rows
    return K, players


def cases(players, K):
    """(round, old_price, step1, actual_new) for every player-round with games."""
    out = []
    for rows in players.values():
        rows = sorted(rows, key=lambda r: r[0])
        if not rows or rows[0][0] != 0 or not rows[0][3]:
            continue
        price = rows[0][3]
        done = []
        for rnd, games, pts, new in rows[1:]:
            if not new:
                continue
            if games:
                done.append((pts, games))
                G = tot = 0
                for p, g in reversed(done):
                    G += g
                    tot += p
                    if G >= WINDOW_GAMES:
                        break
                raw = price * (1 - G / DIVISOR) + K / DIVISOR * tot
                out.append((rnd, price, r100(max(MIN_PRICE, raw)), new))
            price = new
    return out


def fit_scales(players, K):
    by_round = {}
    for c in cases(players, K):
        by_round.setdefault(c[0], []).append(c)
    result = {}
    for rnd, L in sorted(by_round.items()):
        grid = [0.95 + i * 0.00001 for i in range(10001)]
        scores = [sum(1 for _, _, s1, new in L if max(MIN_PRICE, r100(s1 * A)) == new) for A in grid]
        best = max(scores)
        good = [A for A, s in zip(grid, scores) if s == best]
        result[rnd] = {"exact": best, "n": len(L), "A": round((min(good) + max(good)) / 2, 6),
                       "A_lo": round(min(good), 6), "A_hi": round(max(good), 6)}
    return result


def main(argv):
    here = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    path = next((a for a in argv if not a.startswith("--")), os.path.join(here, "bbl_data.json"))
    K, players = load(path)
    Ks = [K]
    if "--fit-k" in argv:
        Ks = [K + d / 10 for d in range(-50, 51)]
    best = None
    for k in Ks:
        res = fit_scales(players, k)
        tot = sum(r["n"] for r in res.values())
        ok = sum(r["exact"] for r in res.values())
        if best is None or ok > best[0]:
            best = (ok, tot, k, res)
    ok, tot, k, res = best
    if not tot:
        print(f"No finished rounds with price changes in {path} yet (K = {K}).")
        return 0
    print(f"K = {k}  exact {ok}/{tot} ({100 * ok / tot:.1f}%)")
    for rnd, r in res.items():
        print(f"  Round {rnd}: A = {r['A']} [{r['A_lo']}..{r['A_hi']}]  exact {r['exact']}/{r['n']}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
