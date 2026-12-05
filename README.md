# Undervisited Radar — Rank the Next Roblox Breakout

[![make.fun · u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4](https://make.fun/badge/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4.svg)](https://make.fun/bounty/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4?utm_source=github&utm_medium=readme&utm_campaign=u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4)
[![rank](https://make.fun/badge/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4/Qeiii87/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4/rank.svg)](https://make.fun/bounty/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4)
[![reward](https://make.fun/badge/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4/Qeiii87/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4/reward.svg)](https://make.fun/bounty/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4?utm_source=github&utm_medium=readme&utm_campaign=u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4)

An entry for the [Undervisited Radar bounty on make.fun](https://make.fun/competitions/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4): an offline program that reads one snapshot of Roblox game records and ranks the new titles under 25,000 visits most likely to pass 100,000 visits within the following 30 days.

## How it works

`main.ts` (Node.js 22, no dependencies, no network) reads the snapshot from `/input/<id>.in` and writes `{"ranked": [...]}` to `/output/<id>.out`, at most 10 game ids, likeliest first.

1. **Week gate.** A week in which nothing breaks out is slower across the whole platform. The program measures the median last-week / previous-week daily-visits ratio of the established games (25,000+ visits); below 0.89 it answers with an empty list, because any pick on such a week scores 0.
2. **Robust growth fit.** For each eligible game it fits a Theil–Sen slope on `log(daily + 1)` over the days with visits — a single spike day cannot drag it the way least squares can — and takes the fitted level at the last day. Launches with only a day or two of history get their slope shrunk toward zero.
3. **Projection with staying power.** The fitted daily rate is scaled by the game's favorites share, capped at 0.14/day, then compounded for 30 days. Only games projected to reach 175,000 total visits are picked.

## Tuning

Constants were fitted on the kit's 12 public practice snapshots. On those, the program passes 12 of 13 cases at their bars (total score ≈ 8.6/13), including all three no-breakout weeks with an empty list.

## Run locally

```sh
mkdir -p input out
cp <snapshot>.in input/
MAKEFUN_INPUT_DIR=input MAKEFUN_OUTPUT_DIR=out node main.ts
cat out/<id>.out
```

## License

MIT — see [LICENSE](./LICENSE).
