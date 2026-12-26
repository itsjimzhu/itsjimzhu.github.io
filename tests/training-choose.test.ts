import { describe, expect, test } from "vitest";
import { legalPairs, type Pair } from "../src/algs/pairs";
import { caseOf } from "../src/storage/cases";
import { inverseCase, pairOfCase } from "../src/training/cases";
import { choose, forget, newChooser, noteResult, seededRandom, type Chooser, type ChooseSettings } from "../src/training/choose";

const SETTINGS: ChooseSettings = { avoidRecent: 3, missedAfter: 4, besideInverse: false };
const some = (count: number) => legalPairs("UFR").filter((_, i) => i % 7 === 0).slice(0, count).map(caseOf);

/** The next `count` choices. `missed` says whether each one is then missed. */
function run(chooser: Chooser, settings: ChooseSettings, count: number, missed: (name: string, i: number) => boolean = () => false) {
  const names: string[] = [];
  for (let i = 0; i < count; i++) {
    const next = choose(chooser, settings);
    names.push(next.name);
    const wasMissed = missed(next.name, i);
    chooser = noteResult(next.chooser, next.name, wasMissed, settings);
    if (!wasMissed) chooser = forget(chooser, new Set([next.name]));
  }
  return names;
}

describe("case names", () => {
  test("are the usual sticker names, whatever order the pair uses", () => {
    const pair: Pair = { buffer: "URF", first: "ULB", second: "FRD" };
    expect(caseOf(pair)).toBe("UFR>UBL>FDR");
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

  test("a list of one repeats it", () => {
    const [a] = some(1);
    for (const missed of [false, true]) expect(new Set(run(newChooser([a], seededRandom(5)), SETTINGS, 10, () => missed))).toEqual(new Set([a]));
  });

  test("short lists are random too, even if some or all are always missed", () => {
    const [first] = some(1);
    for (const size of [2, 3, 4, 5, 6]) {
      for (const missed of [() => false, () => true, (name: string) => name === first]) {
        const names = run(newChooser(some(size), seededRandom(12)), SETTINGS, 2000, missed);
        // What came next, after each run of three.
        const after = new Map<string, string[]>();
        names.slice(3).forEach((name, i) => {
          const key = names.slice(i, i + 3).join();
          if (!after.has(key)) after.set(key, []);
          after.get(key)!.push(name);
        });
        const certain = [...after.values()].filter((next) => new Set(next).size === 1).flat().length;
        expect(certain / names.length, `${size} cases`).toBeLessThan(0.05);
        for (const name of some(size)) expect(names.filter((n) => n === name).length).toBeGreaterThan(2000 / size / 2);
      }
    }
  });

  test("on a short list a missed case comes more often, but others too", () => {
    const list = some(6);
    const names = run(newChooser(list, seededRandom(3)), SETTINGS, 3000, (name) => name === list[0]);
    const [missed, ...others] = list.map((name) => names.filter((n) => n === name).length);
    expect(missed).toBeGreaterThan(1.1 * Math.max(...others));
    expect(missed).toBeLessThan(2 * Math.min(...others));
  });

  test("a case listed twice comes no more often", () => {
    const [a, b, c] = some(3);
    const names = run(newChooser([a, a, a, b, c], seededRandom(5)), { ...SETTINGS, avoidRecent: 0 }, 900);
    expect(names.filter((name) => name === a).length).toBeLessThan(400);
  });

  test("a missed case comes back after exactly the set number of others, once", () => {
    const list = some(54);
    for (const missedAfter of [4, 9]) {
      const names = run(newChooser(list, seededRandom(6)), { ...SETTINGS, missedAfter }, 40, (_, i) => i === 5);
      const at = names.flatMap((name, i) => (name === names[5] && i > 5 ? [i] : []));
      expect(at[0]).toBe(5 + missedAfter + 1);
    }
  });

  test("nine cases are enough to wait for that, and eight are not", () => {
    const back = (size: number) =>
      new Set(Array.from({ length: 30 }, (_, seed) => {
        const names = run(newChooser(some(size), seededRandom(seed)), SETTINGS, 20, (_, i) => i === 5);
        return names.indexOf(names[5], 6) - 5;
      }));
    expect(back(9)).toEqual(new Set([5]));
    expect(back(8).size).toBeGreaterThan(1);
  });

  test("if everything is missed, the whole list still gets its turn, in a varied order", () => {
    for (const size of [9, 12, 54]) {
      const names = run(newChooser(some(size), seededRandom(5)), SETTINGS, 1200, () => true);
      expect(new Set(names.slice(0, 2 * size)).size, `${size} cases`).toBe(size);
      const counts = some(size).map((name) => names.slice(-600).filter((n) => n === name).length);
      expect(Math.min(...counts), `${size} cases`).toBeGreaterThan(600 / size / 2);
      // What follows one case is not always the same.
      const after = new Map<string, Set<string>>();
      names.slice(-600).forEach((name, i, all) => { if (i) after.set(all[i - 1], (after.get(all[i - 1]) ?? new Set()).add(name)); });
      for (const next of after.values()) expect(next.size).toBeGreaterThan(1);
      names.forEach((name, i) => expect(names.slice(Math.max(0, i - 3), i)).not.toContain(name));
    }
  });

  test("a new case comes after each one that returns, and of those the longest waiting come first", () => {
    const names = run(newChooser(some(54), seededRandom(6)), SETTINGS, 12, (_, i) => i < 4);
    expect([5, 7, 9, 11].map((i) => names.indexOf(names[i]))).toEqual([0, 1, 2, 3]);
    expect(new Set(names).size).toBe(8);
  });

  test("a missed case keeps coming back until it was done for certain", () => {
    const list = some(54);
    let chooser = newChooser(list, seededRandom(6));
    const next = () => {
      const chosen = choose(chooser, SETTINGS);
      ({ chooser } = chosen);
      return chosen.name;
    };
    const missed = next();
    chooser = noteResult(chooser, missed, true, SETTINGS);
    expect([next(), next(), next(), next(), next()].indexOf(missed)).toBe(4);
    // Cut short, so there is no result: again as soon as the last few allow.
    expect([next(), next(), next(), next()].indexOf(missed)).toBe(3);
    // Done, but not certain yet: again after the usual number of others.
    chooser = noteResult(chooser, missed, false, SETTINGS);
    expect([next(), next(), next(), next(), next()].indexOf(missed)).toBe(4);
    chooser = forget(noteResult(chooser, missed, false, SETTINGS), new Set([missed]));
    expect(chooser.missed).toEqual([]);
    expect(Array.from({ length: 12 }, next)).not.toContain(missed);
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

  test("but the inverse is not followed by the same pair again, over and over", () => {
    const list = some(5).flatMap((name) => [name, inverseCase(name)]);
    const names = run(newChooser(list, seededRandom(9)), { ...SETTINGS, besideInverse: true }, 200);
    expect(new Set(names).size).toBe(10);
    for (let i = 0; i < names.length; i += 2) expect(names[i + 1]).toBe(inverseCase(names[i]));
  });
});
