"""SuperCoach BBL match scoring: line-for-line Python port of scoring_bbl.js
(tests/scoring_bbl.test.js checks both agree; scripts/fit_scoring.py checks them against SuperCoach).
"""
SR_MIN_RUNS = 20
SR_BANDS = ((160, 25), (150, 20), (140, 15), (130, 10), (120, 5))   # strike rate >= t
RUNS_BANDS = ((100, 20), (50, 10))                                  # runs >= t
WICKET, WICKETS_BONUS_MIN, WICKETS_BONUS = 20, 3, 10
MAIDEN, DOT, EXTRA = 15, 1, -1
ER_MIN_BALLS = 18
ER_BANDS = ((4, 25), (5, 20), (6, 15), (7, 10), (8, 5))             # economy <= t
CATCH, RUNOUT, STUMPING = 10, 20, 15
PART_KEYS = ("runs", "sr_bonus", "runs_bonus", "wickets", "wickets_bonus", "maidens", "dots",
             "extras", "economy_bonus", "catches", "runouts", "stumpings")
FEED_KEYS = {"runs": "runs", "sr_bonus": "runs_bonus", "runs_bonus": "fours", "wickets": "wickets",
             "wickets_bonus": "wickets_bonus", "maidens": "maiden_overs", "dots": "dotballs",
             "extras": "extras_conceded", "economy_bonus": "economy_rate", "catches": "catches",
             "runouts": "runouts", "stumpings": "stumpings"}


def strike_rate_bonus(runs, balls):
    if runs < SR_MIN_RUNS or balls <= 0:
        return 0
    sr = 100 * runs / balls
    return next((b for t, b in SR_BANDS if sr >= t - 1e-9), 0)


def runs_bonus(runs):
    return next((b for t, b in RUNS_BANDS if runs >= t), 0)


def economy_bonus(conceded, balls):
    if balls < ER_MIN_BALLS:
        return 0
    econ = 6 * conceded / balls
    return next((b for t, b in ER_BANDS if econ <= t + 1e-9), 0)


def score(line):
    """line: Cricsheet-style dict (scripts/cricsheet_bbl.py): runs, balls, wickets, maidens, dots,
    wides, noballs, conceded, overs_balls, catches, runouts, stumpings. Returns (total, parts)."""
    g = lambda k: line.get(k) or 0  # noqa: E731
    wk = g("wickets")
    parts = {
        "runs": g("runs"),
        "sr_bonus": strike_rate_bonus(g("runs"), g("balls")),
        "runs_bonus": runs_bonus(g("runs")),
        "wickets": WICKET * wk,
        "wickets_bonus": WICKETS_BONUS if wk >= WICKETS_BONUS_MIN else 0,
        "maidens": MAIDEN * g("maidens"),
        "dots": DOT * g("dots"),
        "extras": EXTRA * (g("wides") + g("noballs")),
        "economy_bonus": economy_bonus(g("conceded"), g("overs_balls")),
        "catches": CATCH * g("catches"),
        "runouts": RUNOUT * g("runouts"),
        "stumpings": STUMPING * g("stumpings"),
    }
    return sum(parts.values()), parts
