import { describe, expect, test } from "vitest";
import { legalPairs, type Pair } from "../src/algs/pairs";
import { caseName, inverseCase, pairOfCase } from "../src/training/cases";
import { choose, newChooser, noteResult, seededRandom, type Chooser, type ChooseSettings } from "../src/training/choose";

const SETTINGS: ChooseSettings = { avoidRecent: 3, missedAfter: 4, besideInverse: false };
const some = (count: number) => legalPairs("UFR").filter((_, i) => i % 7 === 0).slice(0, count).map(caseName);

/** The next `count` choices. `missed` says whether each one is then missed. */
function run(chooser: Chooser, settings: ChooseSettings, count: number, missed: (name: string, i: number) => boolean = () => false) {
  const names: string[] = [];
  for (let i = 0; i < count; i++) {
    const next = choose(chooser, settings);
    names.push(next.name);
    chooser = noteResult(next.chooser, next.name, missed(next.name, i), settings);
  }
  return names;
}

describe("case names", () => {
  test("are the usual sticker names, whatever order the pair uses", () => {
    const pair: Pair = { buffer: "URF", first: "ULB", second: "FRD" };
    expect(caseName(pair)).toBe("UFR>UBL>FDR");
    expect(pairOfCase("UFR>UBL>FDR")).toEqual({ buffer: "UFR", first: "UBL", second: "FDR" });
    expect(inverseCase("UFR>UBL>FDR")).toBe("UFR>FDR>UBL");
  });
});

describe("choosing", () => {
  test("the same random source gives the same order, and another gives another", () => {
    const order = (seed: number) => run(newChooser(some(20), seededRandom(seed)), SETTINGS, 50);
    expect(order(1)).toEqual(order(1));
    expect(order(1)).not.toEqual(order(2));
  });

  test("choosing twice from the same point gives the same case", () => {
    const chooser = newChooser(some(20), seededRandom(3));
    expect(choose(chooser, SETTINGS).name).toBe(choose(chooser, SETTINGS).name);
  });

  test("none of the last few is repeated, and every case turns up about equally often", () => {
    const names = run(newChooser(some(20), seededRandom(4)), SETTINGS, 4000);
    names.forEach((name, i) => expect(names.slice(Math.max(0, i - 3), i)).not.toContain(name));
    const counts = some(20).map((name) => names.filter((n) => n === name).length);
    expect(Math.min(...counts)).toBeGreaterThan(140);
    expect(Math.max(...counts)).toBeLessThan(260);
  });

  test("short lists still work: one case repeats, and two take turns", () => {
    const [a, b] = some(2);
    expect(new Set(run(newChooser([a], seededRandom(5)), SETTINGS, 10))).toEqual(new Set([a]));
    const two = run(newChooser([a, b], seededRandom(5)), SETTINGS, 10, () => true);
    two.slice(1).forEach((name, i) => expect(name).not.toBe(two[i]));
  });

  test("a missed case comes back after exactly the set number of others, once", () => {
    const list = some(54);
    for (const missedAfter of [4, 9]) {
      const names = run(newChooser(list, seededRandom(6)), { ...SETTINGS, missedAfter }, 40, (_, i) => i === 5);
      const at = names.flatMap((name, i) => (name === names[5] && i > 5 ? [i] : []));
      expect(at[0]).toBe(5 + missedAfter + 1);
    }
  });

  test("a case missed again comes back again", () => {
    const names = run(newChooser(some(54), seededRandom(7)), SETTINGS, 21, (_, i) => i % 5 === 0);
    expect(new Set([0, 5, 10, 15, 20].map((i) => names[i])).size).toBe(1);
  });

  test("a missed case never breaks the rule about the last few", () => {
    const settings = { ...SETTINGS, missedAfter: 0 };
    const names = run(newChooser(some(20), seededRandom(8)), settings, 200, () => true);
    names.forEach((name, i) => expect(names.slice(Math.max(0, i - 3), i)).not.toContain(name));
  });

  test("a pair can be followed by its inverse, when that is in the list", () => {
    const list = [...some(10), ...some(9).map(inverseCase)];
    const names = run(newChooser(list, seededRandom(9)), { ...SETTINGS, besideInverse: true }, 300, (_, i) => i % 11 === 0);
    let i = 0;
    let couples = 0;
    while (i < names.length - 1) {
      if (list.includes(inverseCase(names[i]))) {
        expect(names[i + 1]).toBe(inverseCase(names[i]));
        couples++;
        i++;
      }
      i++;
    }
    expect(couples).toBeGreaterThan(100);
  });
});
