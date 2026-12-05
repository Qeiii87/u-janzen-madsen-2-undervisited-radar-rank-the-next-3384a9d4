// Undervisited Radar — rank the next Roblox breakout.
//
// Reads one snapshot of Roblox game records from /input/<id>.in and writes
// a ranked shortlist of at most 10 game ids to /output/<id>.out:
// {"ranked": ["g123", ...]}. Only games under 25,000 total visits may be
// picked: the ones the program expects to pass 100,000 visits within the
// 30 days after the snapshot.
//
// How it decides, in three steps:
//
//  1. Week gate. A week in which nothing breaks out is slower and weaker
//     across the whole platform, and that shows in the established games
//     (25,000 visits or more): their median ratio of last-week to
//     previous-week daily visits sits well below 0.9, while quiet weeks
//     and better sit at 0.92 and up. Below the gate the answer is an
//     empty list, because any pick on such a week scores 0.
//
//  2. Robust growth fit. For each eligible game the daily series is
//     fitted with a Theil-Sen slope on log(daily + 1) over the days with
//     visits, which a single spike day cannot drag around the way a
//     least-squares fit can. The fitted level at the last day is the
//     launchpad. Games with only a day or two of history get their slope
//     shrunk toward zero, because two points say almost nothing about
//     staying power.
//
//  3. Projection with staying power. The fitted daily rate is scaled by
//     the game's favorites share (a game people favorite keeps growing
//     longer), capped at 0.14/day, then compounded for 30 days. The
//     projected total is the game's visits plus those 30 projected days.
//     Only games projected to reach 175,000 visits — comfortably past the
//     100,000 breakout line — are picked, likeliest first, at most 10.
//
// The program is deterministic: same input bytes, same output bytes.
// It reads no files besides its input snapshot and needs no network.

import { readdirSync, readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";

// --- tuned constants (fitted on the kit's 12 public practice snapshots) ---
const GATE = 0.89; // week-gate: median established-game growth below this -> []
const RATE_CAP = 0.14; // fastest daily log-growth rate trusted, per day
const RATE_FLOOR = -0.3; // fastest daily decline kept in the projection
const SHRINK_DAYS = 5; // slope is shrunk by nonzeroDays / this while below it
const FAV_REF = 0.05; // favorites share the quality factor is measured against
const SESSION_REF = 13.0; // average session minutes the factor is measured against
const FAV_POWER = 0.6;
const SESSION_POWER = 0.0;
const QUALITY_LOW = 0.5;
const QUALITY_HIGH = 1.8;
const PROJECT_DAYS = 30;
const PICK_THRESHOLD = 175000; // projected total visits needed to be picked
const MAX_PICKS = 10;
const ELIGIBLE_VISITS = 25000;

type Game = {
  id: string;
  visits: number;
  favorites: number;
  avg_session_min: number;
  daily_visits: number[];
};

// Theil-Sen slope and intercept of y on x: the median pairwise slope,
// which one wild day cannot move, unlike least squares.
function theilSen(xs: number[], ys: number[]): { slope: number; intercept: number } {
  const slopes: number[] = [];
  for (let i = 0; i < xs.length; i++) {
    for (let j = i + 1; j < xs.length; j++) {
      if (xs[j] !== xs[i]) slopes.push((ys[j] - ys[i]) / (xs[j] - xs[i]));
    }
  }
  if (slopes.length === 0) return { slope: 0, intercept: ys[0] ?? 0 };
  slopes.sort((a, b) => a - b);
  const slope = slopes[Math.floor(slopes.length / 2)];
  const intercepts = xs.map((x, i) => ys[i] - slope * x).sort((a, b) => a - b);
  return { slope, intercept: intercepts[Math.floor(intercepts.length / 2)] };
}

function median(values: number[]): number {
  if (values.length === 0) return 1;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

// Projected total visits 30 days out for one game.
function projectedTotal(game: Game): number {
  const daily = game.daily_visits;
  const n = daily.length;
  const nz: number[] = [];
  for (let i = 0; i < n; i++) if (daily[i] > 0) nz.push(i);

  let level: number;
  let rate = 0;
  if (nz.length === 0) {
    return game.visits;
  }
  if (nz.length === 1) {
    level = daily[nz[0]];
  } else {
    const fit = theilSen(
      nz,
      nz.map((i) => Math.log(daily[i] + 1)),
    );
    rate = fit.slope;
    level = Math.exp(fit.intercept + rate * (n - 1)) - 1;
    if (nz.length < 3) {
      // Barely any history: trust the observed days, not the fitted level.
      level = nz.reduce((sum, i) => sum + daily[i], 0) / nz.length;
    }
  }

  // A launch with only a few days of history has an unreliable slope.
  rate *= Math.min(1, nz.length / SHRINK_DAYS);

  // Staying power: favorites share and session length scale the growth rate.
  const favRate = game.favorites / Math.max(1, game.visits);
  let quality = Math.pow(favRate / FAV_REF, FAV_POWER);
  quality *= Math.pow(game.avg_session_min / SESSION_REF, SESSION_POWER);
  quality = Math.max(QUALITY_LOW, Math.min(QUALITY_HIGH, quality));
  rate = Math.max(RATE_FLOOR, Math.min(RATE_CAP, rate * quality));

  let total = game.visits;
  let today = Math.max(level, 1);
  for (let t = 0; t < PROJECT_DAYS; t++) {
    today *= Math.exp(rate);
    total += today;
  }
  return total;
}

// Median last-week / previous-week daily-visits ratio of the established
// games (25,000 visits or more). Tells a dead week from a live one.
function weekGrowth(games: Game[]): number {
  const ratios: number[] = [];
  for (const game of games) {
    if (game.visits < ELIGIBLE_VISITS) continue;
    const daily = game.daily_visits;
    if (daily.length < 4) continue;
    const half = Math.floor(daily.length / 2);
    const recent = daily.slice(half).reduce((a, b) => a + b, 0);
    const prior = daily.slice(0, half).reduce((a, b) => a + b, 0);
    if (prior > 0) ratios.push(recent / prior);
  }
  return median(ratios);
}

function findInputDir(): string {
  const candidates = [
    process.env.MAKEFUN_INPUT_DIR,
    "/input",
    join(process.env.MAKEFUN_BOT_DIR ?? ".", "input"),
    "input",
  ];
  for (const dir of candidates) {
    if (dir && existsSync(dir)) return dir;
  }
  return "/input";
}

function findOutputDir(): string {
  const candidates = [
    process.env.MAKEFUN_OUTPUT_DIR,
    "/output",
    join(process.env.MAKEFUN_BOT_DIR ?? ".", "out"),
    "out",
  ];
  for (const dir of candidates) {
    if (dir && existsSync(dir)) return dir;
  }
  return "/output";
}

function main(): void {
  const inputDir = findInputDir();
  const outputDir = findOutputDir();
  const inputs = readdirSync(inputDir)
    .filter((name) => name.endsWith(".in"))
    .sort();
  if (inputs.length === 0) {
    throw new Error(`no .in file in ${inputDir}`);
  }
  const inputName = inputs[0];
  const caseId = inputName.slice(0, -".in".length);
  const snapshot = JSON.parse(readFileSync(join(inputDir, inputName), "utf8"));
  const games: Game[] = Array.isArray(snapshot?.games) ? snapshot.games : [];

  let ranked: string[] = [];
  if (weekGrowth(games) >= GATE) {
    const scored = games
      .filter((g) => typeof g.id === "string" && g.visits < ELIGIBLE_VISITS)
      .map((g) => ({ id: g.id, total: projectedTotal(g) }))
      .filter((s) => s.total >= PICK_THRESHOLD)
      .sort((a, b) => (b.total - a.total) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    ranked = scored.slice(0, MAX_PICKS).map((s) => s.id);
  }

  mkdirSync(outputDir, { recursive: true });
  writeFileSync(
    join(outputDir, `${caseId}.out`),
    JSON.stringify({ ranked }) + "\n",
    "utf8",
  );
}

main();
