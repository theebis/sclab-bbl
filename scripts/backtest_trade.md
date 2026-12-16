# BBL Trade Advisor replay

**The new Balanced recommendation averaged 64.75 more team points over three rounds (+3.59%), at a cost of $2,161 less player price growth.** The median improvement for the same starting squad was 56 points. Most of the gain came from the first of two overlapping windows, so the result is sensitive to which rounds were played.

These results use historical BBL scores and simulated squads. Individual team outcomes will vary. The comparison is against the previous BBL advisor (da365fa). NBA was a design reference and does not have comparable matches or scoring.

## Results on BBL|15 rounds held out of development

The main comparison used one recommended swap per squad. Points are realised best-11 scores including the captain bonus. Price growth is the change in the purchased player's price minus the change in the sold player's price. It is measured relative to keeping the original squad, independent of the cost of the trade.

| Metric | Three rounds, prior | Three rounds, new | One round, prior | One round, new |
|---|---:|---:|---:|---:|
| Matched scenarios | 200 | 200 | 400 | 400 |
| Mean team points | 1,801.98 | 1,866.74 | 659.74 | 670.34 |
| Median team points | 1,798 | 1,839.5 | 651.5 | 655 |
| Mean points gained over holding | 25.86 | 90.61 | 46.18 | 56.79 |
| Beat holding on points | 56.5% | 77.5% | 65.75% | 73.25% |
| Mean incremental price growth | -$5,179.50 | -$7,340.50 | +$2,751.50 | +$1,844.25 |
| Purchases with zero games in first round | 1.5% | 0.5% | 18.25% | 2.5% |

| Paired comparison | Three rounds | One round |
|---|---:|---:|
| Mean points difference | +64.75 (+3.59%) | +10.61 (+1.61%) |
| Median points difference | +56 | 0 |
| New scored more | 128 (64%) | 125 (31.25%) |
| Equal points | 21 (10.5%) | 150 (37.5%) |
| Prior scored more | 51 (25.5%) | 125 (31.25%) |
| Mean growth difference | -$2,161 | -$907.25 |

Differences and percentages are calculated before rounding. The median paired difference need not equal the difference of separate medians.

## Sensitivity by start round

Each row contains 100 squads. Three-round windows use the same starting squads as their first-round counterparts. These comparisons overlap and must not be added into a single sample size.

| Window | Prior mean points | New mean points | Difference | Change | Incremental growth difference |
|---|---:|---:|---:|---:|---:|
| R6 to R8 | 1,824.39 | 1,945.83 | +121.44 | +6.66% | +$4,662 |
| R7 to R9 | 1,779.58 | 1,787.65 | +8.07 | +0.45% | -$8,984 |
| R6 | 712.44 | 659.60 | -52.84 | -7.42% | +$5,907 |
| R7 | 633.60 | 640.55 | +6.95 | +1.10% | -$1,615 |
| R8 | 673.23 | 673.69 | +0.46 | +0.07% | +$1,111 |
| R9 | 619.67 | 707.53 | +87.86 | +14.18% | -$9,032 |

## Additional plans over three rounds

The same 200 scenarios were replayed with exactly two or three trades at the start. For the prior advisor, the first affordable suggestion was added and the remaining budget updated before taking the next eligible suggestion. The new advisor searched combinations, including sales that fund a second purchase. Each row compares the same number of trades on both sides.

| Trades | Prior mean | New mean | Mean difference | Points change | New won | Growth difference |
|---|---:|---:|---:|---:|---:|---:|
| 1 | 1,801.98 | 1,866.74 | +64.75 | +3.59% | 64% | −$2,161 |
| 2 | 1,786.94 | 1,905.20 | +118.26 | +6.62% | 65% | −$12,184 |
| 3 | 1,742.42 | 1,885.55 | +143.13 | +8.21% | 65% | −$33,326.50 |

The two-trade plan improved by 244.86 points in R6–8 and fell by 8.34 in R7–9. Three trades gained 314.58 in R6–8 and lost 28.32 in R7–9. First-round non-participation among purchases increased from 1.75% to 7.50% with two trades and from 5.67% to 9.67% with three. This measure includes scheduled byes. The highest relative lift came against the weakest prior baseline. The new advisor's two-trade plans had the highest average points.

## Method and limitations

- The local 2025-26 SuperCoach archive contains 174 players, 40 fixtures and 881 player-match records. Career inputs use pre-season [Cricsheet](https://cricsheet.org/) data under CC BY 3.0, rescored using the repository's BBL formula. Player forecasts use the existing BBL|14-fitted v1 settings. The starting price conversion (2,637.1) comes from the median price to previous-average ratio for returning players above the floor with at least five games.
- Rounds 2 to 5 informed development. Rounds 6 to 9 were held back from this ranking comparison until the settings were frozen. The projection model had previously been evaluated on BBL|15. This replay is not an independent validation of the underlying projection model.
- Before each start, the pool included every player with an earlier published price. The model received career data through BBL|14, earlier completed rounds, current prices, positions and the fixture calendar. No future participation, points or price changes were provided to either ranking. Season-level club and position records substitute for weekly snapshots. Historical injury, signed-squad and lineup announcements were unavailable.
- Each seeded synthetic squad fits the current 17-player BBL roster rules and leaves $0 to $100,000 of a $2M cap. Field slots use an 80% preference for players who appeared earlier that season. The more expensive of two eligible random draws is selected. Bench picks favour players costing at most $80,000. These are plausible test rosters, not actual managers' teams.
- The previous advisor ranked same-slot swaps by projected player points plus one point per $1,000 of projected growth in the first round. It had no multi-round mode. The new one uses the specified horizon, position flexibility, estimated selection and the impact on the field. Each strategy takes its top affordable Balanced single trade. Both use the same post-trade lineup solver, captain selection and scoring. Holding uses that solver without a trade. All lineups for a window are chosen at its start. No subsequent trades or emergency substitutions are simulated.
- The expanded replay covers up to three trades. Four-trade boosts, probability calibration, other ranking modes and future performance remain unvalidated. Multi-trade searches are approximate. The same players and matches affect many squads, making scenarios correlated. One-round results were especially dependent on Round 9. The three-round ranking improved points but generated less cash on average.

## Reproduction

Use the local SuperCoach 2025 and Cricsheet archives created by the repository's match-history and Cricsheet scripts. Run from the BBL project root with Python and Node.js.

```sh
python scripts/backtest_trade.py --stage holdout --samples 100 --horizon 3
python scripts/backtest_trade.py --stage holdout --samples 100 --horizon 1
```

For the additional plans, append `--trades 2` or `--trades 3` to the three-round command. The script prints aggregate and window-level JSON and checks legal assignments, budget and history cutoffs. Use the development stage for exploratory work. Repeated tuning against these reported rounds would remove their holdout status.
