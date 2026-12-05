# Undervisited Radar — Rank the Next Roblox Breakout

[![make.fun](https://make.fun/badge/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4.svg)](https://make.fun/bounty/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4?utm_source=github&utm_medium=readme&utm_campaign=u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4)
[![rank](https://make.fun/badge/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4/Qeiii87/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4/rank.svg)](https://make.fun/bounty/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4)
[![reward](https://make.fun/badge/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4/Qeiii87/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4/reward.svg)](https://make.fun/bounty/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4?utm_source=github&utm_medium=readme&utm_campaign=u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4)

Entry for the [Undervisited Radar bounty on make.fun](https://make.fun/bounty/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4): an offline program (`main.ts`, Node 22, no dependencies, no network) that reads one snapshot of Roblox game records and ranks the new titles under 25,000 visits most likely to pass 100,000 visits within the following 30 days.

## How it works

1. **Week gate.** The median Theil–Sen slope of log daily visits among established games (25,000+ visits) measures the platform's drift. In a week where nothing broke out the platform drifts down, so the program answers with an empty list instead of spending picks on noise.
2. **Robust growth fit.** For each eligible game, a Theil–Sen fit of `log(daily visits + 1)` against day gives a daily growth rate that one spike day cannot drag. The slope is shrunk for short histories, and a spike that is already fading (last day far below the recent maximum) has its slope replaced by the recent decay. A game with at most 4 days of history has its projected future discounted by 0.7 — a short launch that looks strong often collapses. The fitted level is projected 30 days forward (daily cap 20,000) and scaled by a quality signal — favorites rate and session length, where a game's staying power shows. Launches with at most 2 days of history get a flat base slope, since their history says almost nothing.
3. **Shortlist.** Games whose projected 30-day total reaches the bar (125,000 in a normal/quiet week, 120,000 in a viral week) are kept, most confident first — at most 4 picks in a normal/quiet week (a long list dilutes the score when few games break out) and 10 in a viral week.

## Fitting

All constants were fitted by grid search with leave-one-out validation on the kit's 12 public practice snapshots — the same configuration was chosen in every fold. Practice results (score per case, bar 0.4): p01 0.30, p02 1.00, p03 0.64, p04 0.72, p05 0.64, p06 0.43, p07 0.64, p08 0.94, p09 0.91, p10 1.00, p11 1.00, p12 1.00 — 11 of 12 cases pass, total score 9.22 / 12. The one miss (p01, a quiet week with 2 breakouts) is a launch whose 3 declining days give no visible signal and a 4-day launch that looked strong and then collapsed; the short-history discount (0.7) could not drop that false pick because its projection sits far above the bar, so p01 stays a lottery loss — but the same discount lifted p03 and p09 and no other case regressed.

## Usage

The grader runs `node main.ts` with the snapshot mounted at `/input/<id>.in`; the program writes `{"ranked": [...]}` to `/output/<id>.out`. `MAKEFUN_INPUT_DIR` and `MAKEFUN_OUTPUT_DIR` override the directories, and a case id may be passed as the first argument.
