// SYNTHETIC: these sheets are made up for the tests. The algorithms are the well-known
// A-perms and U-perms, whose cycles are listed in tests/algs-pairs.test.ts, turned by y.
import { beforeAll, describe, expect, test } from "vitest";
import type { KPuzzle } from "cubing/kpuzzle";
import { MAX_CSV_LENGTH, readCsv } from "../src/algs/csv";
import { DEFAULT_SCHEME, readLettering, type Lettering } from "../src/algs/lettering";
import { checkSheet, type SheetReport } from "../src/algs/sheet";
import { loadCube } from "../src/cube/state";

const Aa = "x R' U R' D2 R U' R' D2 R2 x'";
const Ab = "x R2 D2 R U R' D2 R U' R x'";
const Ua = "M2 U M U2 M' U M2";
const Ub = "M2 U' M U2 M' U' M2";

/** Column first: the cell under UBL in row UBR is UFR > UBL > UBR, or AB. */
const CORNERS = [
  ["UFR>x>y", "", "UBL", "UBR", "UFL"],
  ["", "", "A", "B", "D"],
  ["UBL", "A", "", Ab, `[y2: ${Aa}]`],
  ["UBR", "B", Aa, "", `[y': ${Aa}]`],
  ["UFL", "D", `[y2: ${Ab}]`, `[y': ${Ab}]`, ""],
];
const EDGES = [
  ["UF>x>y", "", "UB", "UR", "UL"],
  ["", "", "A", "B", "D"],
  ["UB", "A", "", `[y: ${Ua}]`, `[y': ${Ub}]`],
  ["UR", "B", `[y: ${Ub}]`, "", Ub],
  ["UL", "D", `[y': ${Ua}]`, Ua, ""],
];

let cube: KPuzzle;
let lettering: Lettering;
beforeAll(async () => {
  cube = await loadCube();
  const result = readLettering(DEFAULT_SCHEME);
  if (result.ok) lettering = result.lettering;
});

const toCsv = (grid: string[][]) =>
  grid.map((row) => row.map((cell) => (/[",\n]/.test(cell) ? `"${cell.replaceAll('"', '""')}"` : cell)).join(",")).join("\r\n");

function check(grid: string[][], buffer = "UFR"): SheetReport {
  const result = checkSheet(cube, toCsv(grid), { buffer, lettering });
  if (!result.ok) throw new Error(result.message);
  return result.report;
}

/** The sheet with some cells replaced, given as [row, column, text] from 0. */
function change(grid: string[][], ...changes: [number, number, string][]): string[][] {
  const copy = grid.map((row) => [...row]);
  for (const [row, column, text] of changes) copy[row][column] = text;
  return copy;
}

const statuses = (report: SheetReport) => report.cells.map(({ result }) => result.status);
const count = (report: SheetReport, status: string) => statuses(report).filter((s) => s === status).length;
const cellAt = (report: SheetReport, row: number, column: number) =>
  report.cells.find((cell) => cell.row === row + 1 && cell.column === column + 1)!;
const transpose = (grid: string[][]) => grid[0].map((_, i) => grid.map((row) => row[i]));

describe("a correct sheet", () => {
  test.each([["corners", CORNERS, "UFR"], ["edges", EDGES, "UF"]] as const)("%s", (_name, grid, buffer) => {
    const report = check(grid as string[][], buffer);
    expect(report.headingProblems).toEqual([]);
    expect(report.looksSwapped).toBe(false);
    expect(count(report, "right")).toBe(6);
    expect(count(report, "blank")).toBe(3);
    expect(report.cells).toHaveLength(9);
  });

  test("the column is the first target", () => {
    const cell = cellAt(check(CORNERS), 3, 2);
    expect(cell).toMatchObject({
      row: 4,
      column: 3,
      text: Aa,
      pair: { buffer: "UFR", first: "UBL", second: "UBR" },
      result: { status: "right", alg: { text: Aa } },
    });
  });

  test("other heading layouts give the same answers", () => {
    const layouts = {
      "no sticker row": CORNERS.slice(1),
      "no sticker row or column": CORNERS.slice(1).map((row) => row.slice(1)),
      "no letters": CORNERS.filter((_, i) => i !== 1).map((row) => row.filter((_, i) => i !== 1)),
      "no letter row": CORNERS.filter((_, i) => i !== 1),
      "names in another order": change(CORNERS, [0, 2, "ulb"], [2, 0, "ULB"]),
    };
    const wanted = check(CORNERS).cells.map(({ pair, result }) => [pair, result.status]);
    for (const [name, grid] of Object.entries(layouts)) {
      const report = check(grid);
      expect(report.cells.map(({ pair, result }) => [pair, result.status]), name).toEqual(wanted);
      expect(report.headingProblems, name).toEqual([]);
    }
  });

  test("blank cells say whether an algorithm is missing", () => {
    const report = check(change(CORNERS, [2, 3, "  "]));
    expect(cellAt(report, 2, 3).result).toEqual({ status: "blank", missing: true });
    expect(cellAt(report, 2, 2).result).toEqual({ status: "blank", missing: false });
  });

  test("short rows and extra empty cells are fine", () => {
    const csv = `${toCsv(CORNERS).replace(/,+(?=\r\n|$)/g, "")}\r\n,,,,,,,\r\n\r\n`;
    const result = checkSheet(cube, `\uFEFF${csv}`, { buffer: "UFR", lettering });
    expect(result.ok && count(result.report, "right")).toBe(6);
  });
});

describe("problems in cells", () => {
  test("each kind is reported, and the rest are unaffected", () => {
    const report = check(
      change(
        CORNERS,
        [3, 2, Ab],
        [4, 2, Aa],
        [2, 3, "R U R' U'"],
        [4, 3, `[y': ${Ab}`],
        [2, 2, Aa],
      ),
    );
    expect(cellAt(report, 3, 2).result.status).toBe("inverse");
    expect(cellAt(report, 4, 2).result).toMatchObject({
      status: "other-pair",
      does: { buffer: "UFR", first: "UBL", second: "UBR" },
    });
    expect(cellAt(report, 2, 3).result.status).toBe("not-a-3-cycle");
    expect(cellAt(report, 4, 3)).toMatchObject({
      text: `[y': ${Ab}`,
      result: { status: "unreadable", problem: { code: "bracket", message: 'A "[" is never closed.' } },
    });
    expect(cellAt(report, 2, 2).result.status).toBe("same-piece");
    expect(count(report, "right")).toBe(2);
    expect(report.looksSwapped).toBe(false);
  });

  test("a different sticker of the same corner, or of the buffer, is a same-piece cell", () => {
    const report = check(change(CORNERS, [0, 3, "LUB"], [1, 3, "Q"], [0, 4, "FUR"], [1, 4, "F"]));
    expect(cellAt(report, 2, 3).result.status).toBe("same-piece");
    expect(cellAt(report, 3, 4).result.status).toBe("same-piece");
  });

  test("a hostile cell is only that cell's problem", () => {
    const report = check(change(CORNERS, [3, 2, "(R U)10000000"]));
    expect(cellAt(report, 3, 2).result).toMatchObject({ status: "unreadable", problem: { code: "too-many-repeats" } });
    expect(count(report, "right")).toBe(5);
  });
});

describe("rows and columns swapped", () => {
  test("it says so, and changes nothing", () => {
    const report = check(transpose(CORNERS));
    expect(report.looksSwapped).toBe(true);
    expect(count(report, "inverse")).toBe(6);
    expect(cellAt(report, 3, 2)).toMatchObject({ text: Ab, pair: { first: "UBL", second: "UBR" } });
  });

  test("a few inverses are not enough", () => {
    expect(check(change(CORNERS, [3, 2, Ab], [2, 3, Aa])).looksSwapped).toBe(false);
  });
});

describe("headings", () => {
  test("a wrong letter is reported and the sticker name is used", () => {
    const report = check(change(CORNERS, [1, 2, "E"]));
    expect(report.headingProblems).toEqual(['Column 3: "E" means FUL, but the other heading says UBL.']);
    expect(count(report, "right")).toBe(6);
  });

  test("an unknown heading leaves its cells unjudged", () => {
    const report = check(change(CORNERS, [2, 0, "UXL"], [2, 1, ""]));
    expect(report.headingProblems).toEqual(['Row 3: "UXL" is not a corner sticker or letter.']);
    expect(cellAt(report, 2, 3)).toMatchObject({ pair: null, result: { status: "unreadable", problem: { code: "heading" } } });
    expect(count(report, "right")).toBe(4);
  });

  test("missing and repeated headings are reported", () => {
    expect(check(change(CORNERS, [0, 2, ""], [1, 2, ""])).headingProblems).toEqual(["Column 3 has algorithms but no heading."]);
    expect(check(change(CORNERS, [0, 3, "UBL"], [1, 3, "A"])).headingProblems).toEqual(["2 columns are headed UBL."]);
  });

  test("a sheet for another buffer is reported", () => {
    expect(check(CORNERS, "UBR").headingProblems).toEqual(["The sheet's corner says its buffer is UFR, not UBR."]);
  });

  test("a sheet of the wrong kind, or none at all, is refused", () => {
    expect(() => check(change(EDGES, [1, 2, ""], [1, 3, ""], [1, 4, ""]), "UFR")).toThrow("None of the columns");
    for (const csv of ["", "\n\n", "hello", "a;b;c\n1;2;3"]) {
      expect(checkSheet(cube, csv, { buffer: "UFR", lettering }).ok).toBe(false);
    }
  });
});

describe("CSV", () => {
  test("quotes, commas and line breaks", () => {
    expect(readCsv('a,"b, ""c""",\r\n"d\ne",f\rg')).toEqual({
      ok: true,
      rows: [["a", 'b, "c"'], ["d\ne", "f"], ["g"]],
    });
  });

  test.each([
    ['a\n"b,c\nd', 2],
    ['a,"b"c', 1],
    ['a,b"c', 1],
    ['a, "b"', 1],
    ['a,"b"" ', 1],
  ])("broken quotes in %j are refused", (csv, row) => {
    expect(readCsv(csv)).toEqual({ ok: false, message: `Row ${row} has a quote mark that is out of place or never closed.` });
  });

  test.each([
    ["never-closed quote", `"${"a,".repeat(MAX_CSV_LENGTH / 2 - 1)}`],
    ["many quotes, never closed", `"${'""'.repeat(MAX_CSV_LENGTH / 2 - 1)}`],
    ["too long", "a".repeat(20_000_000)],
    ["too many rows", "a\n".repeat(MAX_CSV_LENGTH / 2)],
    ["too many columns", "a,".repeat(MAX_CSV_LENGTH / 2)],
  ])("hostile input is refused quickly: %s", (_name, csv) => {
    const started = performance.now();
    expect(readCsv(csv).ok).toBe(false);
    expect(performance.now() - started).toBeLessThan(500);
  });

  test("the slowest sheet the limits allow is still checked in reasonable time", () => {
    const names = Object.keys(DEFAULT_SCHEME.edge);
    const grid = [["", ...names], ...names.map((name) => [name, ...names.map(() => "((R U)125)2")])];
    const started = performance.now();
    expect(count(check(grid, "UF"), "not-a-3-cycle")).toBe(440);
    expect(performance.now() - started).toBeLessThan(5000);
  });
});
