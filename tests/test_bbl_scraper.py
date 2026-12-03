"""python -m pytest -q tests"""
import datetime as dt
import json
import os
import sys

import pytest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
sys.path.insert(0, os.path.join(ROOT, "scripts"))

import check_data  # noqa: E402
import pricing_bbl as pricing  # noqa: E402
import update_bbl as up  # noqa: E402

AEDT = dt.timezone(dt.timedelta(hours=11))


def load(rel):
    with open(os.path.join(ROOT, rel), encoding="utf-8") as f:
        return json.load(f)


@pytest.fixture(scope="module")
def raw():
    return load("tests/fixtures/raw_sample.json")


def at(s):
    return dt.datetime.fromisoformat(s)


# ------------------------------------------------------------ rules
def test_rules_from_settings(raw):
    r = up.build_rules(raw["settings"])
    assert r["salary_cap"] == 2_000_000
    assert r["squad_size"] == 17 and r["field_size"] == 12 and r["scoring_players"] == 11
    assert r["positions"]["WKP"] == {"name": "Wicketkeeper", "squad": 2, "field": 1, "bench": 1}
    assert r["positions"]["BAT"]["squad"] == 7 and r["positions"]["BWL"]["field"] == 5
    assert r["positions"]["FLX"] == {"name": "Flex", "squad": 1, "field": 1, "bench": 0}
    assert r["trades_per_round"] == 3 and r["trades_total"] == 26
    assert r["scoring_rounds"] == 9 and r["rolling_lockout"] and r["vice_captains"]
    assert {s["id"] for s in r["scoring"]} >= {"runs", "wickets", "catches", "dotballs", "stumpings"}


# ------------------------------------------------------------ rounds / DGR / byes
def fx(i, rnd, start, home, away):
    return {"id": i, "round": rnd, "start": start, "home": home, "away": away}


def test_dgr_bye_and_team_lock():
    teams = {t: {} for t in ("ADL", "BNE", "HOB", "PER")}
    fixtures = [
        fx(1, 1, "2026-12-12T19:15:00+11:00", "ADL", "BNE"),
        fx(2, 1, "2026-12-14T19:15:00+11:00", "ADL", "HOB"),
        fx(3, 2, "2026-12-20T19:15:00+11:00", "PER", "HOB"),
    ]
    rounds = up.build_rounds(fixtures, teams, 2)
    r1, r2 = rounds
    assert r1["team_games"] == {"ADL": 2, "BNE": 1, "HOB": 1, "PER": 0}
    assert r1["dgr"] == ["ADL"] and r1["byes"] == ["PER"]
    assert r1["team_lock"]["ADL"] == "2026-12-12T19:15:00+11:00"   # first match locks a DGR team
    assert r1["team_lock"]["HOB"] == "2026-12-14T19:15:00+11:00"
    assert r1["team_lock"]["PER"] is None
    assert r1["start"] == "2026-12-12T19:15:00+11:00"
    assert r2["byes"] == ["ADL", "BNE"] and r2["dgr"] == []


def test_round_status_by_time():
    rnd = {"start": "2026-12-12T20:10:00+11:00", "end": "2026-12-19T22:45:00+11:00"}
    assert up.round_status(rnd, at("2026-12-12T20:09:00+11:00")) == "upcoming"
    assert up.round_status(rnd, at("2026-12-15T10:00:00+11:00")) == "live"
    assert up.round_status(rnd, at("2026-12-20T00:00:00+11:00")) == "finished"
    assert up.round_status({"start": None, "end": None}, at("2026-12-20T00:00:00+11:00")) == "empty"


def test_fixture_status_inferred_from_clock(raw):
    first = min(raw["fixtures"], key=lambda f: f["kickoff"])
    start = at(first["kickoff"])
    one = [dict(first, status="pre")]
    assert up.build_fixtures(one, {}, start - dt.timedelta(minutes=1))[0]["status"] == "pre"
    assert up.build_fixtures(one, {}, start + dt.timedelta(hours=1))[0]["status"] == "live"
    assert up.build_fixtures(one, {}, start + dt.timedelta(hours=5))[0]["status"] == "post_unconfirmed"


def test_espn_event_matching(raw):
    ids = up.match_espn(raw["fixtures"], raw["espn"])
    assert len(ids) == len(raw["fixtures"])          # every BBL|16 match has an ESPN event
    assert len(set(ids.values())) == len(ids)


# ------------------------------------------------------------ full build on the saved sample
def test_build_sample_before_round_1(raw):
    data = up.build(raw, now=at("2026-12-03T18:00:00+11:00"))
    assert data["schema"] == "sclab-bbl/v1"
    assert data["status"]["upcoming_round"] == 1 and data["status"]["live_round"] is None
    assert [r["round"] for r in data["rounds"]] == list(range(1, 10))
    assert all(r["status"] == "upcoming" for r in data["rounds"])
    assert len(data["fixtures"]) == 40 and len(data["teams"]) == 8
    r1 = data["rounds"][0]
    assert r1["dgr"] == ["ADL", "BNE", "SY6", "SYT"]
    p = data["players"][0]
    assert p["next_round"] == 1 and p["next_games"] == r1["team_games"][p["team"]]
    assert p["next_lock"] == r1["team_lock"][p["team"]]
    assert p["be"] == pricing.calc_breakeven(p["price"], p["next_games"], [])
    assert p["start_price"] == p["price"] and p["games"] == 0 and p["avg"] is None


def test_build_mid_round_uses_live_round(raw):
    data = up.build(raw, now=at("2026-12-16T12:00:00+11:00"))
    assert data["status"]["live_round"] == 1 and data["status"]["upcoming_round"] == 2
    assert {f["status"] for f in data["fixtures"] if f["start"] < "2026-12-16"} == {"post_unconfirmed"}
    assert all(p["next_round"] == 1 for p in data["players"])


# ------------------------------------------------------------ pricing port
def test_python_pricing_replays_bbl15_exactly():
    hist = load("tests/fixtures/bbl15_price_history.json")
    scales = {1: 1.002015, 2: 1.00273, 3: 0.99165, 4: 0.989405, 5: 0.98024, 6: 0.98037, 7: 1.01218, 8: 1.012305, 9: 1.01956}
    exact = total = 0
    for rows in hist["players"].values():
        rows = sorted(rows)
        price, form = rows[0][3], []
        for rnd, games, pts, after in rows[1:]:
            if games:
                total += 1
                exact += pricing.project_price(price, pts, games, form, scale=scales[rnd], k=hist["K"]) == after
                form.append([rnd, pts, games, after])
            price = after
    assert (exact, total) == (729, 729)


def test_breakeven_basics():
    be = pricing.calc_breakeven(137200, 2, [])
    assert be["G"] == 2 and be["prevPts"] == 0
    assert be["perGame"] == round(137200 / pricing.K, 1)
    assert pricing.calc_breakeven(137200, 0, [])["round"] is None
    assert pricing.project_price(150000, 0, 0) == 150000
    assert pricing.project_price(40000, 0, 2, scale=0.98) == pricing.MIN_PRICE


# ------------------------------------------------------------ the real file
def test_live_bbl_data_passes_check_data():
    data = load("bbl_data.json")
    assert check_data.check(data) == []


def test_check_data_catches_breakage():
    data = load("bbl_data.json")
    data["players"][0]["price"] = 123456
    data["rounds"][0]["dgr"] = []
    errs = check_data.check(data)
    assert any("price 123456" in e for e in errs)
    assert any("DGR/bye list wrong" in e for e in errs)
