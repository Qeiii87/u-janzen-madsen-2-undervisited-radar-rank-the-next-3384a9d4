# Undervisited Radar — Rank the Next Roblox Breakout

[![bounty](https://make.fun/badge/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4.svg)](https://make.fun/c/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4)
[![rank](https://make.fun/badge/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4/Qeiii87/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4/rank.svg)](https://make.fun/c/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4/leaderboard)
[![reward](https://make.fun/badge/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4/Qeiii87/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4/reward.svg)](https://make.fun/c/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4)

Entry for the [Undervisited Radar bounty](https://make.fun/c/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4): an offline, deterministic program that reads one snapshot of Roblox game records and ranks the under-25,000-visit games most likely to pass 100,000 visits within the next 30 days.

## Run

```sh
mkdir -p out
MAKEFUN_INPUT_DIR=<dir with <id>.in> MAKEFUN_OUTPUT_DIR=out node main.ts
```

The program reads the single `<id>.in` file in the input directory and writes `{"ranked": [...]}` to `out/<id>.out`. It needs no network and no other files.

## Approach

1. **Week gate.** The median Theil–Sen slope of log daily visits over the established games (≥ 25,000 visits) measures the platform's drift. Below −0.015 the week is a nothing-week and the answer is the empty list.
2. **Per game.** Theil–Sen slope of log(daily + 1) over the game's nonzero days, shrunk by n/(n + 2). A fading spike — last day below 0.7× the recent peak, which towers over the first week — is replaced by the last-5-day slope. Launches with at most 2 nonzero days get a flat slope of 0.05. The fitted level at the last day is projected 30 days forward (daily cap 20,000), discounted by 0.6 when the game has at most 4 nonzero days, and scaled by a quality multiplier `clamp((favRatio/0.05)^0.2 × (avgSession/13)^0.2, 0.4, 2)`.
3. **Shortlist.** Projected total (visits + projected future) of at least 125,000 (normal/quiet weeks, at most 4 picks) or 120,000 (viral weeks, platform slope ≥ 0.015, at most 10 picks), ranked by projected total, ties broken by game id.

## Fitting

Constants were fitted by grid search on the kit's 12 practice snapshots. The short-history discount and the quality exponent sit on plateaus, not knife-edges: discount 0.55 and 0.6 give the same total (9.33), 0.65–0.7 give 9.23, 0.8 drops to 9.06; quality exponent 0.20 gives 9.33, 0.25 gives 9.23, 0.30 drops to 8.70. Measured grade-local: **9.33 / 12** practice points, 11 of 12 cases above the 0.4 bar, 92 points, 12/13 tests passed.

| case | score |
| ---- | ----- |
| ex1  | 1.00  |
| p01  | 0.30  |
| p02  | 1.00  |
| p03  | 0.77  |
| p04  | 0.72  |
| p05  | 0.64  |
| p06  | 0.43  |
| p07  | 0.64  |
| p08  | 0.94  |
| p09  | 0.91  |
| p10  | 1.00  |
| p11  | 1.00  |
| p12  | 1.00  |

p01 is the only miss: a quiet week whose two breakouts are a 3-day launch with declining days (no visible signal) and a 4-day launch that looked strong and then collapsed — both near-unpredictable from the snapshot.
