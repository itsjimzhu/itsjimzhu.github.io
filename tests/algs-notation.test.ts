import { Alg } from "cubing/alg";
import { describe, expect, test, vi } from "vitest";
import { parseAlg, type NotationProblemCode } from "../src/algs/notation";
import { random, read } from "./algs-helpers";

const spell = (text: string) => read(text).moves.map(({ family, amount }) => `${family}${amount}`).join(" ");

describe("reading", () => {
  // Written out by hand.
  test.each([
    ["R U2 F' D2'", "R1 U2 F-1 D-2"],
    ["Rw Uw2 r' M2' x", "r1 u2 r-1 M-2 x1"],
    ["[R, U]", "R1 U1 R-1 U-1"],
    ["[R: U]", "R1 U1 R-1"],
    ["[F: [R, U2]]", "F1 R1 U2 R-1 U-2 F-1"],
    ["(R U)2 F", "R1 U1 R1 U1 F1"],
    ["(R U')'", "U1 R-1"],
    ["(R U)2'", "U-1 R-1 U-1 R-1"],
    ["[R, U]2", "R1 U1 R-1 U-1 R1 U1 R-1 U-1"],
  ])("%s", (text, moves) => {
    expect(spell(text)).toBe(moves);
  });

  test.each([
    ["  R   U ", "R U"],
    ["UD'R2U", "U D' R2 U"],
    ["R\u2019 U\u2032 F\u00B4", "R' U' F'"],
    ["[R,U]", "[R, U]"],
    ["[ RU :[ D ,F ] ]L", "[R U: [D, F]] L"],
    ["(R U) 2 F", "(R U)2 F"],
    ["(R U)2F", "(R U)2 F"],
    ["(R U)(F)", "(R U) (F)"],
    ["R\u00A0U\nF", "R U F"],
  ])("tidies %j without changing moves", (text, tidy) => {
    expect(read(text).text).toBe(tidy);
    expect(read(tidy)).toEqual(read(text));
  });
});

describe("refusing", () => {
  const cases: [string, NotationProblemCode][] = [
    ["", "empty"],
    ["  \n ", "empty"],
    ["Q", "unknown-move"],
    ["R3", "unknown-move"],
    ["R'2", "unknown-move"],
    ["2R", "unknown-move"],
    ["Mw", "unknown-move"],
    ["X", "unknown-move"],
    ["R.U", "unknown-move"],
    ["R // note", "unknown-move"],
    ["R \u{1F600}", "unknown-move"],
    ["[R, U", "bracket"],
    ["R U]", "bracket"],
    ["(R U", "bracket"],
    ["[R, U)", "bracket"],
    ["(R, U)", "bracket"],
    ["R, U", "bracket"],
    ["[R U]", "bracket"],
    ["[R, U, F]", "bracket"],
    ["[R: U: F]", "bracket"],
    ["[, U]", "bracket"],
    ["[R, ]", "bracket"],
    ["()", "bracket"],
    ["(R U)0", "repeat"],
    ["(R U)00", "repeat"],
    ["(R U)02", "repeat"],
    ["(R U)007", "repeat"],
    ["(R U)01'", "repeat"],
    ["(R U) 02", "repeat"],
    ["[R, U]03", "repeat"],
    ["(R U) 2R", "repeat"],
    ["(R U)201", "too-many-repeats"],
    ["((R U)200)2", "too-many-moves"],
  ];
  test.each(cases)("%j: %s", (text, code) => {
    const result = parseAlg(text);
    expect(result).toMatchObject({ ok: false, problem: { code } });
    if (!result.ok) expect(result.problem.message).toMatch(/^.{10,90}\.$/u);
  });

  test("a message names the part that is wrong", () => {
    expect(parseAlg("R U Q2 F")).toMatchObject({ problem: { message: '"Q2" is not a move this app knows.' } });
  });

  test("a setup counts twice towards the limit, because it is undone", () => {
    expect(read("[(R)200 (R)49: U]").moves).toHaveLength(499);
    expect(parseAlg("[(R)200 (R)50: U]")).toMatchObject({ ok: false, problem: { code: "too-many-moves" } });
  });

  test("random short texts never cause an exception", () => {
    const next = random(3);
    const pick = <T,>(from: ArrayLike<T>) => from[Math.floor(next() * from.length)];
    const parts = ["R", "U'", "M2", "r", "Rw", "x", "[", "]", "(", ")", ",", ":", "'", " ", "0", "1", "2", "7", "\n", "[R, U]", "(R U)", "[R: ", ")2", "]'"];
    const anything = "RUFDLBurfdlbMESxyzw[](),:'’0123456789 \t\0\uFEFF\u200B\uD83D\uDE00é/*.^{}-+_~@#";
    let readable = 0;
    // Counted by hand, because an `expect` for each text would take most of the time.
    const threw: string[] = [];
    for (let i = 0; i < 400_000; i++) {
      const from = i % 2 ? parts : anything;
      const text = Array.from({ length: 1 + Math.floor(next() * 9) }, () => pick<string>(from)).join("");
      try {
        if (parseAlg(text).ok) readable++;
      } catch {
        threw.push(text);
      }
    }
    expect(threw).toEqual([]);
    expect(readable).toBeGreaterThan(10_000);
  }, 60_000);

  test("an error from the library is a problem, not an exception", () => {
    const spy = vi.spyOn(Alg, "fromString").mockImplementationOnce(() => {
      throw new Error("made up");
    });
    expect(parseAlg("R U")).toMatchObject({ ok: false, problem: { code: "unexpected" } });
    expect(spy).toHaveBeenCalledOnce();
    spy.mockRestore();
  });

  test("the limits allow anything reasonable", () => {
    expect(read("(R U)105").moves).toHaveLength(210);
    expect(read("(R)200").moves).toHaveLength(200);
    expect(read(`${"(".repeat(20)}R${")".repeat(20)}`).moves).toHaveLength(1);
  });

  test.each<[string, string, NotationProblemCode]>([
    ["huge repeat", "(R U)10000000", "too-many-repeats"],
    ["repeat too big for a number", `(R U)${"9".repeat(900)}`, "too-many-repeats"],
    ["nested repeats", `${"(".repeat(15)}R${")200".repeat(15)}`, "too-many-moves"],
    ["deep nesting", "(".repeat(900), "too-deep"],
    ["deep commutators", `${"[R,".repeat(30)}U${"]".repeat(30)}`, "too-deep"],
    ["doubling commutators", `${"[R,".repeat(18)}U${"]".repeat(18)}`, "too-many-moves"],
    ["long text", "R U ".repeat(5_000_000), "too-long"],
    ["long spaces", `(R)${" ".repeat(900)}2R`, "repeat"],
  ])("hostile input is refused quickly: %s", (_name, text, code) => {
    const started = performance.now();
    const result = parseAlg(text);
    expect(performance.now() - started).toBeLessThan(200);
    expect(result).toMatchObject({ ok: false, problem: { code } });
  });
});
