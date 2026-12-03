"""Curated availability overlay: data/availability.json -> p.avail (python -m pytest -q tests)."""
import copy
import json
import os
import sys

import pytest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
sys.path.insert(0, os.path.join(ROOT, "scripts"))

import check_data  # noqa: E402
import update_bbl as up  # noqa: E402


def load(rel):
    with open(os.path.join(ROOT, rel), encoding="utf-8") as f:
        return json.load(f)


@pytest.fixture(scope="module")
def data():
    return load("bbl_data.json")


@pytest.fixture(scope="module")
def curated():
    return load("data/availability.json")["players"]


def players():
    return [
        {"id": 1, "name": "Alex Carey", "team": "ADL"},
        {"id": 58, "name": "Tom Rogers", "team": "MLR"},
        {"id": 140, "name": "Tom Rogers", "team": "MLS"},
        {"id": 9, "name": "Ben Stokes", "team": "ADL"},
    ]


def entry(**kw):
    e = {"status": "out", "tag": "OUT", "unavailable_r1": True, "out_rounds": [1], "note": "Hamstring", "verified": True}
    e.update(kw)
    return e


# ------------------------------------------------------------ matching
def test_attach_by_id_and_nulls_everyone_else():
    ps = players()
    miss = up.attach_availability(ps, {"Alex Carey": entry(id=1)})
    assert miss == []
    assert ps[0]["avail"] == entry()
    assert all(p["avail"] is None for p in ps[1:])


def test_attach_by_name_needs_team_when_two_share_it():
    ps = players()
    assert up.attach_availability(ps, {"Tom Rogers": entry()}) == ["Tom Rogers"]  # ambiguous: never guess
    assert all(p["avail"] is None for p in ps)
    ps = players()
    assert up.attach_availability(ps, {"Tom Rogers": entry(team="MLS")}) == []
    assert ps[2]["avail"]["tag"] == "OUT" and ps[1]["avail"] is None


def test_wrong_id_falls_back_to_name():
    ps = players()
    assert up.attach_availability(ps, {"Ben Stokes": entry(id=1)}) == []  # id 1 is Carey: name wins
    assert ps[3]["avail"] and ps[0]["avail"] is None


def test_unknown_name_reported():
    ps = players()
    assert up.attach_availability(ps, {"Pat Cummins": entry()}) == ["Pat Cummins"]


def test_extra_fields_dropped_and_rounds_sorted():
    ps = players()
    up.attach_availability(ps, {"Alex Carey": entry(id=1, out_rounds=[3, 1, 2], source="x", team="ADL")})
    assert set(ps[0]["avail"]) == set(check_data.AVAIL_KEYS)
    assert ps[0]["avail"]["out_rounds"] == [1, 2, 3]


# ------------------------------------------------------------ schema check
@pytest.mark.parametrize("bad", [
    {"status": "injured"},
    {"tag": ""},
    {"tag": "THIRTEEN CHARS"},
    {"note": ""},
    {"unavailable_r1": "yes"},
    {"out_rounds": [2, 1]},
    {"out_rounds": [10]},
    {"unavailable_r1": False},          # says available for Round 1 but out_rounds has 1
    {"unavailable_r1": True, "out_rounds": [2]},
])
def test_check_avail_rejects(bad):
    a = entry()
    a.update(bad)
    assert check_data.check_avail(a, 9)


def test_check_avail_accepts_null_and_good():
    assert check_data.check_avail(None, 9) == []
    assert check_data.check_avail(entry(), 9) == []
    assert check_data.check_avail(entry(status="doubt", unavailable_r1=False, out_rounds=[]), 9) == []


def test_check_data_fails_on_broken_avail(data):
    d = copy.deepcopy(data)
    d["players"][0]["avail"] = {"status": "gone"}
    assert any("avail" in e for e in check_data.check(d))
    del d["players"][0]["avail"]
    assert any("'avail'" in e for e in check_data.check(d))


# ------------------------------------------------------------ the real curated file
def test_every_curated_entry_lands_on_its_player(data, curated):
    by_id = {p["id"]: p for p in data["players"]}
    for name, e in curated.items():
        p = by_id.get(e["id"])
        assert p, f"{name}: id {e['id']} not in bbl_data.json"
        assert up.norm_name(p["name"]) == up.norm_name(name), f"{name}: id {e['id']} is {p['name']}"
        assert p["team"] == e["team"], f"{name}: team {e['team']} but feed says {p['team']}"
        assert p["avail"] and p["avail"]["tag"] == e["tag"], f"{name}: avail not attached (re-run update_bbl.py)"
    assert check_data.avail_warnings(data) == []
    assert sum(1 for p in data["players"] if p["avail"]) == len(curated)


def test_test_squad_players_all_out_for_round_1(data):
    test = {p["name"] for p in data["players"] if p["avail"] and p["avail"]["status"] == "test"}
    assert {"Steve Smith", "Alex Carey", "Matt Renshaw", "Michael Neser", "Corey Rocchiccioli"} <= test
    assert all(p["avail"]["unavailable_r1"] for p in data["players"] if p["avail"] and p["avail"]["status"] == "test")


def test_round1_flag_agrees_with_fixture(data):
    """A player who misses his team's first N matches is out for Round 1 if the team plays <= N games in it
    (Mustafizur: Renegades play only the Chennai opener in Round 1)."""
    r1 = data["rounds"][0]["team_games"]
    misses_first = {"miss_g1": 1}
    for p in data["players"]:
        a = p["avail"]
        if a and a["status"] in misses_first and r1[p["team"]] <= misses_first[a["status"]]:
            assert a["unavailable_r1"], f"{p['name']} misses all of {p['team']}'s Round 1 matches"
