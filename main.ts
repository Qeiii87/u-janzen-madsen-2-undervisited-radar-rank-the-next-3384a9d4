// Undervisited Radar — rank the Roblox games most likely to pass 100,000
// visits in the 30 days after the snapshot.
//
// The program reads one snapshot from MAKEFUN_INPUT_DIR/<id>.in (a single
// JSON object {"snapshot_date", "games": [...]}) and writes
// {"ranked": [...]} to MAKEFUN_OUTPUT_DIR/<id>.out. Offline, deterministic,
// no network, no randomness.
//
// Method (fitted on the kit's 12 practice snapshots; see README.md):
//   1. Week gate: the median Theil-Sen slope of log daily visits over the
//      established games (>= 25,000 visits). Below -0.015 the week is a
//      nothing-week and the answer is the empty list.
//   2. Per eligible game (< 25,000 visits): Theil-Sen slope of
//      log(daily+1) over its nonzero days, shrunk by n/(n+2). A fading
//      spike (last day below 0.7x the recent peak, which towers over the
//      first week) is replaced by the last-5-day slope. Launches with at
//      most 2 nonzero days get a flat slope of 0.05. The fitted level at
//      the last day is projected 30 days forward (daily cap 20,000),
//      discounted by 0.6 when the game has at most 4 nonzero days, and
//      scaled by a quality multiplier from its favorites ratio and its
//      average session length.
//   3. Shortlist: projected total (visits + projected future) of at least
//      125,000 (normal/quiet weeks, at most 4 picks) or 120,000 (viral
//      weeks, platform slope >= 0.015, at most 10 picks), ranked by
//      projected total, ties broken by game id.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";

const ELIGIBLE_MAX = 25000;
const ESTABLISHED_MIN = 25000;
const NOTHING_SLOPE = -0.015;
const VIRAL_SLOPE = 0.015;
const SLOPE_MIN = -0.3;
const SLOPE_MAX = 0.4;
const LAUNCH_DAYS = 2;
const LAUNCH_SLOPE = 0.05;
const SHORT_HISTORY_DAYS = 4;
const SHORT_HISTORY_DISCOUNT = 0.6;
const DAILY_CAP = 20000;
const HORIZON_DAYS = 30;
const NORMAL_THRESHOLD = 125000;
const VIRAL_THRESHOLD = 120000;
const NORMAL_MAX_PICKS = 4;
const VIRAL_MAX_PICKS = 10;
const QUALITY_FAV_REF = 0.05;
const QUALITY_SESSION_REF = 13;
const QUALITY_MIN = 0.4;
const QUALITY_MAX = 2;
const FADE_RATIO = 0.7;
const FADE_SPIKE = 3;

interface Game {
  id: string;
  visits: number;
  favorites: number;
  avg_session_min: number;
  daily_visits: number[];
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
}

// Theil-Sen slope of log(value + 1) over (day, value) points.
function theilSen(points: Array<[number, number]>): number {
  if (points.length < 2) return 0;
  const slopes: number[] = [];
  for (let i = 0; i < points.length; i++) {
    for (let j = i + 1; j < points.length; j++) {
      const dt = points[j][0] - points[i][0];
      if (dt > 0) {
        slopes.push(
          (Math.log(points[j][1] + 1) - Math.log(points[i][1] + 1)) / dt,
        );
      }
    }
  }
  return slopes.length === 0 ? 0 : median(slopes);
}

// (day, value) points for the nonzero days of a series, days numbered
// from the first day of the series (0-based) unless `offset` is given.
function pointsOf(daily: number[], offset = 0): Array<[number, number]> {
  const points: Array<[number, number]> = [];
  daily.forEach((value, i) => {
    if (value > 0) points.push([offset + i, value]);
  });
  return points;
}

// Median platform drift: the median Theil-Sen slope of log daily visits
// over the established games. 0 when the snapshot has none.
function platformSlope(games: Game[]): number {
  const established = games.filter((g) => g.visits >= ESTABLISHED_MIN);
  if (established.length === 0) return 0;
  return median(
    established.map((g) => theilSen(pointsOf(g.daily_visits))),
  );
}

// Projected total visits 30 days out: current visits plus the projected
// future, after the short-history discount and the quality multiplier.
function projectedTotal(g: Game): number {
  const daily = g.daily_visits;
  const points = pointsOf(daily);
  const n = points.length;
  const lastDay = daily.length - 1;
  const lastValue = daily[lastDay] ?? 0;

  let slope: number;
  let level: number;
  if (n <= LAUNCH_DAYS) {
    // A launch has too little history to fit: flat modest growth from
    // its last observed day.
    slope = LAUNCH_SLOPE;
    level = lastValue;
  } else {
    slope = theilSen(points) * (n / (n + 2));
    // Fading spike: the last day has collapsed from a recent peak that
    // towers over the first week, so the recent slope is the honest one.
    const lastFive = daily.slice(-5);
    const firstWeek = daily.slice(0, 7).filter((v) => v > 0);
    const peak = Math.max(...lastFive);
    const base = firstWeek.length === 0 ? 0 : median(firstWeek);
    if (base > 0 && lastValue < FADE_RATIO * peak && peak > FADE_SPIKE * base) {
      const recent = theilSen(pointsOf(lastFive, daily.length - 5));
      slope = Math.min(slope, recent);
    }
    slope = Math.min(SLOPE_MAX, Math.max(SLOPE_MIN, slope));
    // Fitted level at the last day: median residual of the log series.
    const intercept = median(
      points.map(([day, value]) => Math.log(value + 1) - slope * day),
    );
    level = Math.exp(intercept + slope * lastDay) - 1;
  }

  let future = 0;
  for (let k = 1; k <= HORIZON_DAYS; k++) {
    future += Math.min(level * Math.exp(slope * k), DAILY_CAP);
  }
  if (n <= SHORT_HISTORY_DAYS) future *= SHORT_HISTORY_DISCOUNT;

  const favRatio = g.visits > 0 ? g.favorites / g.visits : 0;
  const quality = Math.min(
    QUALITY_MAX,
    Math.max(
      QUALITY_MIN,
      Math.pow(favRatio / QUALITY_FAV_REF, 0.2) *
        Math.pow(g.avg_session_min / QUALITY_SESSION_REF, 0.2),
    ),
  );
  return g.visits + future * quality;
}

function main(): void {
  const inputDir = process.env.MAKEFUN_INPUT_DIR ?? "/input";
  const outputDir = process.env.MAKEFUN_OUTPUT_DIR ?? "/output";
  const inputs = readdirSync(inputDir).filter((f) => f.endsWith(".in")).sort();
  if (inputs.length === 0) {
    mkdirSync(outputDir, { recursive: true });
    writeFileSync(join(outputDir, "answer.out"), '{"ranked":[]}\n');
    return;
  }
  const inFile = inputs[0];
  const caseId = basename(inFile, ".in");
  const snapshot = JSON.parse(readFileSync(join(inputDir, inFile), "utf8"));
  const games = (snapshot.games ?? []) as Game[];

  let ranked: string[] = [];
  const drift = platformSlope(games);
  if (drift >= NOTHING_SLOPE) {
    const viral = drift >= VIRAL_SLOPE;
    const threshold = viral ? VIRAL_THRESHOLD : NORMAL_THRESHOLD;
    const maxPicks = viral ? VIRAL_MAX_PICKS : NORMAL_MAX_PICKS;
    ranked = games
      .filter((g) => g.visits < ELIGIBLE_MAX)
      .map((g) => ({ id: g.id, total: projectedTotal(g) }))
      .filter((s) => s.total >= threshold)
      .sort((a, b) => b.total - a.total || (a.id < b.id ? -1 : 1))
      .slice(0, maxPicks)
      .map((s) => s.id);
  }

  mkdirSync(outputDir, { recursive: true });
  writeFileSync(join(outputDir, `${caseId}.out`), JSON.stringify({ ranked }) + "\n");
}

main();
