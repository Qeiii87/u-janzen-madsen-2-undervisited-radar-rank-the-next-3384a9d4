// Undervisited Radar — rank the Roblox titles most likely to pass 100,000 visits
// within 30 days. Reads one snapshot from <input>/<id>.in, writes {"ranked": [...]}
// to <output>/<id>.out. Node 22, no dependencies, no network, deterministic.
//
// Method (constants fitted by grid search + leave-one-out validation on the 12
// public practice snapshots; the same configuration was chosen in every LOO fold):
//  1. Week gate: the median Theil-Sen slope of log daily visits among established
//     games (visits >= 25,000) measures the platform's drift. Below -0.015 the
//     week is a "nothing broke out" week, so answer with an empty list.
//  2. Per eligible game (< 25,000 visits): a Theil-Sen fit of log(daily + 1)
//     against day gives a robust daily growth rate, so one spike day cannot drag
//     the fit. The slope is shrunk by n / (n + 2) for the n nonzero days, and a
//     spike that is already fading (last day far below the recent maximum) has its
//     slope replaced by the last-5-days slope. A game with at most 4 days of
//     history has its projected future discounted by 0.7 first — a short launch
//     that looks strong often collapses, and the discount lifted the practice
//     total from 8.91 to 9.22 (p03 0.44 -> 0.64, p09 0.84 -> 0.91) without
//     dropping any other case below its bar. The fitted level at the last day
//     is projected 30 days forward (daily cap 20,000) and scaled by a quality
//     signal — favorites rate and session length — which is where a game's
//     staying power shows. Launches with at most 2 days of history get a flat
//     base slope of 0.05, since their history says almost nothing.
//  3. Keep games whose projected 30-day total reaches the bar (125,000 in a
//     normal/quiet week, 120,000 in a viral week, where the platform median
//     slope is >= 0.015), most confident first; at most 4 picks in a
//     normal/quiet week (a long list dilutes the score when few games break
//     out) and 10 in a viral week.
import { readFileSync, writeFileSync, readdirSync, mkdirSync, existsSync } from "node:fs";
import { join, basename } from "node:path";

type Game = {
  id: string;
  visits: number;
  favorites: number;
  avg_session_min: number;
  days_since_release: number;
  daily_visits: number[];
};

// --- fitted constants (grid search on the 12 practice snapshots) ---
const WEEK_GATE_SLOPE = -0.015; // median established-game slope below this: empty list
const VIRAL_SLOPE = 0.015; // median established-game slope at/above this: viral week
const THRESHOLD_OTHER = 125000; // projected-total bar, normal/quiet week
const THRESHOLD_VIRAL = 120000; // projected-total bar, viral week
const MAX_PICKS_OTHER = 4;
const MAX_PICKS_VIRAL = 10;
const SHRINK_K = 2; // slope shrinkage: slope * n / (n + SHRINK_K)
const LAUNCH_DAYS = 2; // at most this many nonzero days: base slope, not the fit
const LAUNCH_SLOPE = 0.05;
const SLOPE_CAP = 0.4;
const SLOPE_FLOOR = -0.3;
const DAILY_CAP = 20000; // cap on projected visits in one future day
const HORIZON_DAYS = 30;
const FAV_REF = 0.05; // reference favorites rate for the quality signal
const SESSION_REF = 13; // reference session length (minutes) for the quality signal
const QUALITY_EXP = 0.25; // exponent of the quality multiplier
const QUALITY_MIN = 0.4;
const QUALITY_MAX = 2;
const SHORT_HISTORY_DAYS = 4; // at most this many nonzero days: short history
const SHORT_HISTORY_DISCOUNT = 0.7; // projected future scaled by this for short histories

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

// Theil-Sen slope and median intercept of log(daily + 1) against day index,
// over the days with visits > 0. Robust to a single spike day.
function theilSen(points: Array<[number, number]>): { slope: number; intercept: number } {
  if (points.length === 0) return { slope: 0, intercept: 0 };
  if (points.length === 1) return { slope: 0, intercept: points[0][1] };
  const slopes: number[] = [];
  for (let i = 0; i < points.length; i++) {
    for (let j = i + 1; j < points.length; j++) {
      slopes.push((points[j][1] - points[i][1]) / (points[j][0] - points[i][0]));
    }
  }
  const slope = median(slopes);
  const intercepts = points.map(([x, y]) => y - slope * x);
  return { slope, intercept: median(intercepts) };
}

function projectTotal(game: Game): number {
  const daily = game.daily_visits;
  const lastIndex = daily.length - 1;
  const points: Array<[number, number]> = [];
  for (let i = 0; i < daily.length; i++) {
    if (daily[i] > 0) points.push([i, Math.log(daily[i] + 1)]);
  }
  const n = points.length;
  if (n === 0) return game.visits;
  const fit = theilSen(points);
  let slope = (fit.slope * n) / (n + SHRINK_K);

  // Spike that is already fading: last day well below the recent maximum while
  // the maximum towers over the early baseline. Trust the recent decay instead.
  const last5 = daily.slice(-5);
  const recentMax = Math.max(...last5);
  const earlyMedian = median(daily.slice(0, 7));
  const fadingSpike =
    daily[lastIndex] < 0.7 * recentMax && recentMax > 3 * Math.max(1, earlyMedian);
  if (fadingSpike) {
    const recent = theilSen(points.filter(([x]) => x >= daily.length - 5));
    slope = Math.min(slope, recent.slope);
  }

  // Fitted level at the last day, evaluated with the (shrunk) slope.
  const level = Math.exp(fit.intercept + slope * lastIndex);

  if (n <= LAUNCH_DAYS) slope = LAUNCH_SLOPE;
  slope = Math.min(SLOPE_CAP, Math.max(SLOPE_FLOOR, slope));

  // Project the next 30 days, compounding the fitted daily rate.
  const rate = Math.exp(slope);
  let future = 0;
  let day = level;
  for (let t = 0; t < HORIZON_DAYS; t++) {
    day = Math.min(DAILY_CAP, day * rate);
    future += day;
    if (day <= 0.5 && rate <= 1) break;
  }

  // Short histories are a lottery: a 3-4 day launch that looks strong often
  // collapses, so discount its projected future before the quality scale.
  // (Grid search on the 12 practice snapshots: 0.6 -> 9.15, 0.7 -> 9.22,
  // 0.8 -> 9.02, so 0.7 sits on a plateau, not a knife-edge.)
  if (n <= SHORT_HISTORY_DAYS) future *= SHORT_HISTORY_DISCOUNT;

  // Quality signal: a game's staying power shows in its favorites share and
  // its session length. Scale the projected future by it, bounded.
  const favRate = game.favorites / Math.max(1, game.visits);
  const quality =
    Math.pow(Math.max(0.005, favRate) / FAV_REF, QUALITY_EXP) *
    Math.pow(Math.max(1, game.avg_session_min) / SESSION_REF, QUALITY_EXP);
  future *= Math.min(QUALITY_MAX, Math.max(QUALITY_MIN, quality));

  return game.visits + future;
}

function rank(snapshot: { games: Game[] }): string[] {
  const games = snapshot.games ?? [];
  const established = games.filter((g) => g.visits >= 25000);
  const establishedSlopes = established.map((g) => {
    const points: Array<[number, number]> = [];
    g.daily_visits.forEach((v, i) => {
      if (v > 0) points.push([i, Math.log(v + 1)]);
    });
    return theilSen(points).slope;
  });
  const platformSlope = median(establishedSlopes);

  // A week where nothing broke out is slower and weaker still: the platform
  // itself drifts down. Answer empty rather than spend picks on noise.
  if (platformSlope < WEEK_GATE_SLOPE) return [];

  const viral = platformSlope >= VIRAL_SLOPE;
  const threshold = viral ? THRESHOLD_VIRAL : THRESHOLD_OTHER;
  const maxPicks = viral ? MAX_PICKS_VIRAL : MAX_PICKS_OTHER;

  const scored = games
    .filter((g) => g.visits < 25000)
    .map((g) => ({ id: g.id, total: projectTotal(g) }))
    .filter((c) => c.total >= threshold)
    .sort((a, b) => b.total - a.total || (a.id < b.id ? -1 : 1));
  return scored.slice(0, maxPicks).map((c) => c.id);
}

function main(): void {
  const inputDir = process.env.MAKEFUN_INPUT_DIR ?? "/input";
  const outputDir = process.env.MAKEFUN_OUTPUT_DIR ?? "/output";
  let id = process.argv[2] ?? "";
  if (!id) {
    const files = existsSync(inputDir)
      ? readdirSync(inputDir).filter((f) => f.endsWith(".in"))
      : [];
    if (files.length === 0) {
      mkdirSync(outputDir, { recursive: true });
      writeFileSync(join(outputDir, "answer.out"), JSON.stringify({ ranked: [] }));
      return;
    }
    files.sort();
    id = basename(files[0], ".in");
  }
  const raw = readFileSync(join(inputDir, `${id}.in`), "utf8");
  const snapshot = JSON.parse(raw);
  const ranked = rank(snapshot);
  mkdirSync(outputDir, { recursive: true });
  writeFileSync(join(outputDir, `${id}.out`), JSON.stringify({ ranked }));
}

main();
