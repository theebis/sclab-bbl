"""python -m pytest -q tests  (projection model v1, scoring port, Cricsheet parser, name matching)"""
import datetime as dt
import json
import os
import sys

import pytest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
sys.path.insert(0, os.path.join(ROOT, "scripts"))

import bbl_history as hist  # noqa: E402
import check_data  # noqa: E402
import cricsheet_bbl  # noqa: E402
import projection_bbl as proj  # noqa: E402
import scoring_bbl as scoring  # noqa: E402
import update_bbl as up  # noqa: E402

AEDT = dt.timezone(dt.timedelta(hours=11))


def load(rel):
    with open(os.path.join(ROOT, rel), encoding="utf-8") as f:
        return json.load(f)


@pytest.fixture(scope="module")
def model():
    params, ph = proj.load()
    assert params, "model/bbl_params.json missing: run python scripts/bbl_model.py"
    return params, ph


# ------------------------------------------------------------ scoring (Python port)
def test_python_scoring_matches_supercoach_cases():
    cases = load("tests/fixtures/scoring_cases.json")["cases"]
    assert len(cases) >= 100
    for c in cases:
        total, parts = scoring.score(c["line"])
        assert parts == c["sc"], c["line"]
        assert total == c["points"]


def test_scoring_bands():
    assert scoring.strike_rate_bonus(19, 5) == 0
    assert [scoring.strike_rate_bonus(r, 20) for r in (23, 24, 26, 28, 30, 32)] == [0, 5, 10, 15, 20, 25]
    assert [scoring.runs_bonus(r) for r in (49, 50, 100)] == [0, 10, 20]
    assert scoring.economy_bonus(10, 17) == 0
    assert [scoring.economy_bonus(c, 24) for c in (16, 17, 24, 28, 32, 33)] == [25, 20, 15, 10, 5, 0]


def test_saved_scoring_fit_is_near_exact():
    fit = load("model/scoring_fit.json")
    assert fit["all"]["rows"] >= 1700
    assert fit["all"]["exact_pct"] >= 99.0
    for k in ("sr_bonus", "runs_bonus", "economy_bonus", "wickets_bonus", "dots", "extras", "maidens"):
        assert fit["all"]["category_exact_pct"][k] == 100.0, k


# ------------------------------------------------------------ Cricsheet parser
def _ball(batter, bowler, bat=0, extras=None, wicket=None, ns="NS"):
    extras = extras or {}
    b = {"batter": batter, "bowler": bowler, "non_striker": ns,
         "runs": {"batter": bat, "extras": sum(extras.values()), "total": bat + sum(extras.values())}}
    if extras:
        b["extras"] = extras
    if wicket:
        b["wickets"] = [wicket]
    return b


def test_parse_match_dots_maidens_extras_and_shared_runouts():
    over1 = [_ball("A", "X") for _ in range(6)]  # maiden, 6 dots
    over2 = [_ball("A", "Y", extras={"legbyes": 1}),  # leg-bye: not a dot, not charged
             _ball("NS", "Y", extras={"wides": 1}),  # wide: extra, not a ball faced
             _ball("NS", "Y", bat=4),
             _ball("NS", "Y", wicket={"kind": "run out", "player_out": "NS", "fielders": [{"name": "K"}, {"name": "Y"}]}),
             _ball("A", "Y", wicket={"kind": "caught", "player_out": "A", "fielders": [{"name": "F"}]}),
             _ball("B", "Y"), _ball("B", "Y")]
    d = {"info": {"teams": ["T1", "T2"], "players": {"T1": ["A", "NS", "B"], "T2": ["X", "Y", "K", "F"]},
                  "dates": ["2025-12-14"], "season": "2025/26"},
         "innings": [{"team": "T1", "overs": [{"over": 0, "deliveries": over1}, {"over": 1, "deliveries": over2}]}]}
    m = cricsheet_bbl.parse_match(d, "t")
    X, Y = m["players"]["X"], m["players"]["Y"]
    assert X["maidens"] == 1 and X["dots"] == 6 and X["overs_balls"] == 6
    assert Y["overs_balls"] == 6 and Y["wides"] == 1 and Y["conceded"] == 5 and Y["wickets"] == 1
    assert Y["dots"] == 4  # run-out ball, caught ball, two from B; the leg-bye is not a dot
    assert Y["maidens"] == 0
    assert m["players"]["NS"]["balls"] == 2 and m["players"]["NS"]["runs"] == 4
    assert m["players"]["F"]["catches"] == 1
    assert m["shared_runouts"] == [{"fielders": ["K", "Y"], "bowler": "Y"}]
    credited = cricsheet_bbl.apply_shared_runouts(m, keepers={"K"})
    assert credited["K"]["runouts"] == 1 and credited["Y"]["runouts"] == 0  # not the bowler


def test_credit_runout_rule():
    assert cricsheet_bbl.credit_runout(["Keeper", "Bowler"], "Bowler", {"Keeper"}) == "Keeper"
    assert cricsheet_bbl.credit_runout(["Keeper", "Fielder"], "Other", {"Keeper"}) == "Fielder"
    assert cricsheet_bbl.credit_runout(["A", "B"], "Other") == "A"


# ------------------------------------------------------------ name matching
def test_name_score():
    assert hist.name_score("Sam Harper", "SB Harper") >= 9
    assert hist.name_score("Tom Balkin", "Thomas Balkin") >= 9
    assert hist.name_score("Mustafizur Rahman", "Mujeeb Ur Rahman") == 0  # full first names must agree
    assert hist.name_score("Sam Harper", "JB Harper") < 7
    assert hist.name_score("Jake Fraser-McGurk", "J Fraser-McGurk") >= 9


# ------------------------------------------------------------ projection v1
def test_backtest_record_is_honest_and_beats_v0(model):
    params, _ = model
    bt = params["backtest"]
    t = bt["test_bbl15"]
    assert t["rows"] >= 850
    assert t["v1"]["mae"] < t["v0_shrink"]["mae"]  # out-of-sample (settings fitted on BBL|14)
    assert bt["test_bbl15_range_coverage_pct"]["per_match"] == pytest.approx(80, abs=5)
    assert "test_bbl15_gain_from_career_history" in bt  # the ablation stays recorded


def test_project_player_fields_and_ranges(model):
    params, _ = model
    batter = {"role": "bat", "seasons": [["2024/25", [80, 10, 60, 5, 100]], ["2025/26", [70, 20]]]}
    out = proj.project_player(params, batter, 150000, 2755.75, ["BAT"], 2, [], 2026)
    assert out["model"] == "v1-career" and out["role"] == "bat" and out["bbl_games"] == 7
    assert out["round"] == pytest.approx(out["ppg"] * 2, abs=0.11)
    assert 0 <= out["ppg_lo"] < out["ppg"] < out["ppg_hi"]
    assert 0 <= out["round_lo"] < out["round"] < out["round_hi"]
    # the round range is narrower than 2 x the single-match range (two matches average out)
    assert out["round_hi"] - out["round_lo"] < 2 * (out["ppg_hi"] - out["ppg_lo"])
    bye = proj.project_player(params, batter, 150000, 2755.75, ["BAT"], 0, [], 2026)
    assert bye["round"] == 0 and bye["round_lo"] == 0 and bye["round_hi"] == 0


def test_history_and_this_season_move_the_projection(model):
    params, _ = model
    none = proj.project_player(params, None, 100000, 2755.75, ["BWL"], 1, [], 2026)
    hot = proj.project_player(params, {"role": "bowl", "seasons": [["2025/26", [90] * 30]]}, 100000, 2755.75, ["BWL"], 1, [], 2026)
    cold = proj.project_player(params, {"role": "bowl", "seasons": [["2025/26", [10] * 30]]}, 100000, 2755.75, ["BWL"], 1, [], 2026)
    assert cold["ppg"] < none["ppg"] < hot["ppg"]
    assert none["role"] == "bowl" and none["bbl_games"] == 0
    in_season = proj.project_player(params, None, 100000, 2755.75, ["BWL"], 1, [{"games": 2, "points": 200}], 2026)
    assert in_season["ppg"] > none["ppg"] and in_season["bbl_games"] == 2
    # this season's Cricsheet lines are never double counted with SuperCoach's own rows
    dup = proj.project_player(params, {"role": "bowl", "seasons": [["2026/27", [200] * 5]]}, 100000, 2755.75, ["BWL"], 1, [], 2026)
    assert dup["ppg"] == none["ppg"]


def test_role_fallback_from_positions():
    assert proj.role_from_positions(["WKP", "BAT"]) == "wk"
    assert proj.role_from_positions(["BAT", "BWL"]) == "ar"
    assert proj.role_from_positions(["BWL"]) == "bowl"
    assert proj.role_from_positions(["BAT"]) == "bat"


# ------------------------------------------------------------ scraper wiring keeps contract v1
def test_build_keeps_v1_fields_and_adds_ranges(model):
    raw = load("tests/fixtures/raw_sample.json")
    data = up.build(raw, now=dt.datetime(2026, 12, 3, 18, tzinfo=AEDT))
    assert data["schema"] == "sclab-bbl/v1"
    assert data["projection"]["model"] == "v1-career"
    for p in data["players"]:
        pj = p["proj"]
        for k in ("ppg", "round", "model", "ppg_lo", "ppg_hi", "round_lo", "round_hi"):
            assert k in pj, (p["name"], k)
    # the sample is a 30-player cut, so only the projection checks apply
    proj_errors = lambda d: [e for e in check_data.check(d) if "proj" in e or "range" in e]  # noqa: E731
    assert proj_errors(data) == []
    v0 = up.build(raw, now=dt.datetime(2026, 12, 3, 18, tzinfo=AEDT), model=None)
    assert all(p["proj"]["model"] == "v0-shrink" for p in v0["players"])
    assert proj_errors(v0) == []


def test_live_bbl_data_uses_v1():
    data = load("bbl_data.json")
    assert data["schema"] == "sclab-bbl/v1"
    assert all(p["proj"]["model"] == "v1-career" for p in data["players"])
    assert check_data.check(data) == []
