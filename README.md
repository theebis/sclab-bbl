# SCLab BBL

SuperCoach BBL|16 breakeven terminal (prices, breakevens, Double Game Round / bye planner, squad builder).

- `update_bbl.py`: reads the public SuperCoach BBL feed and writes `bbl_data.json`.
- `pricing_bbl.js` (+ `pricing_bbl.py` port): price and breakeven model, exact on last season.
- `docs/CONTRACT.md`: the `bbl_data.json` schema, game rules, pricing API.

```
pip install curl_cffi pytest
python update_bbl.py            # refresh bbl_data.json
python scripts/check_data.py    # sanity checks (run before publishing data)
npm test                        # node --test + pytest
```

Historical ball-by-ball data for the projection model and scoring checks: [Cricsheet](https://cricsheet.org) (CC BY 3.0).
