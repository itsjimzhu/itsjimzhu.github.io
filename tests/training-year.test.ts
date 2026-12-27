// Months of practice by a made-up person, through the real schedule, lists and trainer.
// SYNTHETIC. For a whole year, with a table: VITE_REVIEW_DAYS=365 and --disable-console-intercept.
import { expect, test } from "vitest";
import { loadCube } from "../src/cube/state";
import { live, type DayLog } from "./review-person";
import { madeUpAlgs, turnsOf } from "./training-helpers";

const cube = await loadCube();
const algs = new Map([...madeUpAlgs(cube, "UFR"), ...madeUpAlgs(cube, "UF")].map(([name, text]) => [name, turnsOf(text)]));
const DAYS = Number(import.meta.env.VITE_REVIEW_DAYS ?? 40);
const SHOW = import.meta.env.VITE_REVIEW_DAYS !== undefined;

const sum = (log: readonly DayLog[], key: keyof DayLog) => log.reduce((total, row) => total + row[key], 0);
function table(title: string, log: readonly DayLog[]) {
  if (!SHOW) return;
  const lines = log
    .filter(({ day }) => day < 30 || day % 30 === 29 || day === log.length - 1)
    .map((r) => [r.day + 1, r.minutes.toFixed(1), r.due, r.tooMany, r.sorted, r.knew, r.reviews, r.right, r.learned, r.appKnows, Math.round(r.can), Math.round(r.scheduleMs)].map((x) => String(x).padStart(7)).join(""));
  console.log([title, ["day", "min", "due", "left", "sorted", "knew", "asked", "right", "+new", "app", "can do", "ms"].map((x) => x.padStart(7)).join(""), ...lines].join("\n"));
  const after = log.filter(({ sorted, day }) => sorted === 0 && day > 0);
  const most = Math.max(...log.map((r) => r.minutes));
  console.log(
    `minutes a day: ${(sum(log, "minutes") / log.length).toFixed(1)} on average, at most ${most.toFixed(1)}, over 12 on ${log.filter((r) => r.minutes > 12).length} days. ` +
      `Something due was left on ${log.filter((r) => r.tooMany > 0).length} days, at most ${Math.max(...log.map((r) => r.tooMany))}. ` +
      `Right at the first try after sorting: ${((100 * sum(after, "right")) / Math.max(1, sum(after, "reviews"))).toFixed(0)}%. ` +
      `Last 30 days: ${(sum(log.slice(-30), "minutes") / 30).toFixed(1)} minutes.`,
  );
}

test(`${DAYS} days at 10 minutes, knowing 650 of 818`, () => {
  expect(algs.size).toBe(818);
  const { log, attempts } = live({ cube, algs, knows: 650, minutes: 10, days: DAYS, seed: 1 });
  table("KNOWS 650, 10 MINUTES A DAY", log);
  if (SHOW) console.log(`${attempts.length} attempts`);
  // One can be asked twice, if the connection was lost after he had turned.
  expect(sum(log, "sorted")).toBeGreaterThanOrEqual(818);
  expect(log.findIndex(({ day }) => sum(log.slice(0, day + 1), "sorted") >= 818)).toBeLessThan(12);
  // It asks for the time that he gave it, and never more than he can do.
  expect(Math.max(...log.map((row) => row.minutes))).toBeLessThan(12);
  expect(Math.max(...log.map((row) => row.tooMany))).toBeLessThan(10);
  expect(log.at(-1)!.appKnows).toBeGreaterThan(740);
}, 600_000);

test("sorting everything in one day", () => {
  const { log } = live({ cube, algs, knows: 650, minutes: 10, days: Math.min(DAYS, 60), seed: 2, sortAtOnce: true });
  table("KNOWS 650, SORTS ALL ON THE FIRST DAY", log);
  expect(log[0].sorted).toBe(818);
  expect(log[0].knew).toBeGreaterThan(550);
  // Without a limit for one day, over 500 came back at once.
  expect(Math.max(...log.map((row) => row.due))).toBeLessThan(100);
  expect(Math.max(...log.slice(1).map((row) => row.minutes))).toBeLessThan(12);
}, 600_000);
