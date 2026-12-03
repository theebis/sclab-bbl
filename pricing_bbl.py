"""Python port of pricing_bbl.js (same constants, same maths). Keep the two in step:
tests/pricing_bbl.test.js recomputes every breakeven in bbl_data.json with the JS
version and fails on any difference."""
import math

K = 2755.75            # BBL|16 magic number (estimated from starting prices; verify after Round 1)
WINDOW_GAMES = 3
DIVISOR = 12
MIN_PRICE = 39500
ROUNDING = 100
BASE_SCALE = 1.0
MIN_GAMES_TO_MOVE = 1
CALIBRATED_ON = "BBL|15 (2025-26) Rounds 1-9: 729/729 exact; BBL|14 (2024-25): 673/710"


def round100(x):
    return math.floor(x / ROUNDING + 0.5) * ROUNDING


def js_round(x):
    """Math.round semantics (half rounds up, also for negatives)."""
    return math.floor(x + 0.5)


def window_for(form_history, round_games):
    G = max(0, int(round_games or 0))
    prev_pts = prev_games = 0
    hist = sorted(([int(r[0]), int(r[1] or 0), int(r[2] or 0)] for r in form_history or [] if int(r[2] or 0) > 0),
                  key=lambda r: r[0])
    for rnd, pts, games in reversed(hist):
        if G >= WINDOW_GAMES:
            break
        G += games
        prev_pts += pts
        prev_games += games
    return G, prev_pts, prev_games


def project_price(price, points, games, form_history=None, scale=None, k=None):
    if not price or price <= 0 or (games or 0) < MIN_GAMES_TO_MOVE:
        return price
    k = k or K
    A = scale or BASE_SCALE
    G, prev_pts, _ = window_for(form_history, games)
    raw = price * (1 - G / DIVISOR) + (k / DIVISOR) * ((points or 0) + prev_pts)
    step1 = round100(max(MIN_PRICE, raw))
    return max(MIN_PRICE, round100(step1 * A))


def calc_breakeven(price, games, form_history=None, scale=None, k=None):
    if not price or price <= 0 or (games or 0) < MIN_GAMES_TO_MOVE:
        return {"round": None, "perGame": None, "G": 0, "prevPts": 0, "atFloor": False}
    k = k or K
    A = scale or BASE_SCALE
    G, prev_pts, _ = window_for(form_history, games)
    be = (DIVISOR / k) * (price / A - price * (1 - G / DIVISOR)) - prev_pts
    return {
        "round": js_round(be),
        "perGame": js_round(be / games * 10) / 10,
        "G": G,
        "prevPts": prev_pts,
        "atFloor": price <= MIN_PRICE,
    }
