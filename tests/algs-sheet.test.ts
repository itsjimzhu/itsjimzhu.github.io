// SYNTHETIC: these sheets are made up for the tests. The algorithms are the well-known
// A-perms and U-perms, whose cycles are listed in tests/algs-pairs.test.ts, turned by y.
import { beforeAll, describe, expect, test, vi } from "vitest";
import type { KPuzzle } from "cubing/kpuzzle";
import { MAX_CSV_LENGTH, readCsv } from "../src/algs/csv";
import { DEFAULT_SCHEME, readLettering, type Lettering } from "../src/algs/lettering";
import { MAX_SHEET_MOVES, checkSheet, type SheetReport } from "../src/algs/sheet";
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

describe("one cell cannot stop the check", () => {
  test("a repeat count with a leading zero", () => {
    const report = check(change(CORNERS, [3, 2, "(R U)02"]));
    expect(cellAt(report, 3, 2).result).toEqual({
      status: "unreadable",
      problem: { code: "repeat", message: "A repeat count cannot start with 0." },
    });
    expect(count(report, "right")).toBe(5);
  });

  test("an unforeseen error while working out an algorithm", () => {
    const spy = vi.spyOn(cube, "identityTransformation").mockImplementationOnce(() => {
      throw new Error("made up");
    });
    const report = check(CORNERS);
    spy.mockRestore();
    expect(cellAt(report, 2, 3).result).toMatchObject({ status: "unreadable", problem: { code: "unexpected" } });
    expect(count(report, "right")).toBe(5);
  });
});

describe("algorithms that leave the cube turned", () => {
  test("the cell stays right, and says so", () => {
    const report = check(change(CORNERS, [3, 2, Aa.replace(/ x'$/, "")]));
    expect(cellAt(report, 3, 2)).toMatchObject({ result: { status: "right" }, endsTurned: true });
    expect(count(report, "right")).toBe(6);
    expect(report.cells.filter(({ endsTurned }) => endsTurned)).toHaveLength(1);
  });

  test("cells without a readable algorithm do not", () => {
    const report = check(change(CORNERS, [3, 2, "x ("], [2, 2, "x"]));
    expect(report.cells.some(({ endsTurned }) => endsTurned)).toBe(false);
  });
});

describe("rows and columns swapped", () => {
  test("it says so, and changes nothing", () => {
    const report = check(transpose(CORNERS));
    expect(report.looksSwapped).toBe(true);
    expect(count(report, "inverse")).toBe(6);
    expect(cellAt(report, 3, 2)).toMatchObject({ text: Ab, pair: { first: "UBL", second: "UBR" } });
  });

  test("many inverses are not enough unless they outnumber everything else", () => {
    // Three of the six cells do the inverse of their pair.
    const half = change(CORNERS, [3, 2, Ab], [2, 3, Aa], [4, 2, `[y2: ${Aa}]`]);
    expect(count(check(half), "inverse")).toBe(3);
    expect(count(check(half), "right")).toBe(3);
    expect(check(half).looksSwapped).toBe(false);
    const most = change(half, [2, 4, `[y2: ${Ab}]`]);
    expect(count(check(most), "inverse")).toBe(4);
    expect(check(most).looksSwapped).toBe(true);
  });

  test("two inverses are not enough, even with nothing else in the sheet", () => {
    const report = check([["", "UBL", "UBR"], ["UBL", "", Aa], ["UBR", Ab, ""]]);
    expect(count(report, "inverse")).toBe(2);
    expect(report.looksSwapped).toBe(false);
  });

  test("a few inverses are not enough", () => {
    expect(check(change(CORNERS, [3, 2, Ab], [2, 3, Aa])).looksSwapped).toBe(false);
  });
});

describe("headings", () => {
  /** One row of names, and names then letters down the side. */
  const LETTERS_BESIDE = CORNERS.filter((_, i) => i !== 1);
  const PLAIN = LETTERS_BESIDE.map((row) => row.filter((_, i) => i !== 1));

  test("a blank first row heading does not hide the row", () => {
    // The names column is empty, so the letters in the second column are the headings.
    const lettersOnly = LETTERS_BESIDE.map((row) => ["", ...row.slice(1)]);
    const report = check(lettersOnly);
    expect(report.headingProblems).toEqual([]);
    expect(count(report, "right")).toBe(6);
    expect(cellAt(report, 1, 3)).toMatchObject({ text: Ab, pair: { first: "UBR", second: "UBL" } });

    // The review's example: the first row has a heading but no algorithms.
    const blankRow = check(change(lettersOnly, [1, 3, ""], [1, 4, ""]));
    expect(blankRow.headingProblems).toEqual([]);
    expect(blankRow.cells).toHaveLength(9);
    expect(cellAt(blankRow, 1, 3).result).toEqual({ status: "blank", missing: true });
  });

  test("a blank first column heading does not hide the column", () => {
    const report = check(transpose(LETTERS_BESIDE.map((row) => ["", ...row.slice(1)])));
    expect(report.headingProblems).toEqual([]);
    expect(report.cells).toHaveLength(9);
    expect(count(report, "inverse")).toBe(6);
  });

  test("algorithms with no heading at all are listed and reported", () => {
    const row = check(change(PLAIN, [1, 0, ""]));
    expect(row.headingProblems).toEqual(["Row 2 has algorithms but no heading."]);
    expect(cellAt(row, 1, 2)).toMatchObject({ text: Ab, pair: null, result: { problem: { code: "heading" } } });
    expect(count(row, "right")).toBe(4);

    const column = check(change(PLAIN, [0, 1, ""]));
    expect(column.headingProblems).toEqual(["Column 2 has algorithms but no heading."]);
    expect(cellAt(column, 2, 1)).toMatchObject({ text: Aa, pair: null, result: { problem: { code: "heading" } } });
    expect(count(column, "right")).toBe(4);

    const both = check(change(PLAIN, [1, 0, ""], [0, 1, ""], [1, 1, Aa]));
    expect(both.headingProblems).toEqual(["Column 2 has algorithms but no heading.", "Row 2 has algorithms but no heading."]);
    expect(cellAt(both, 1, 1).text).toBe(Aa);
  });

  test("a heading in its first cell settles what a row or column is, however short the rest", () => {
    // "R" is as short as a heading, but this row and column have their own.
    const row = check([["", "UBL", "UBR"], ["UBL", "", "R"]]);
    expect(row.headingProblems).toEqual([]);
    expect(cellAt(row, 1, 2)).toMatchObject({ text: "R", result: { status: "not-a-3-cycle" } });
    const column = check([["", "UBL"], ["UBL", ""], ["UBR", "R"]]);
    expect(column.headingProblems).toEqual([]);
    expect(cellAt(column, 2, 1)).toMatchObject({ text: "R", result: { status: "not-a-3-cycle" } });
  });

  test("letters beside the names are headings even with one row or column of algorithms", () => {
    const row = check([["", "", "UBL", "UBR"], ["UBR", "B", Aa, ""]]);
    expect(row.headingProblems).toEqual([]);
    expect(cellAt(row, 1, 2).result.status).toBe("right");
    const column = check([["", "UBL"], ["", "A"], ["UBR", Aa]]);
    expect(column.headingProblems).toEqual([]);
    expect(cellAt(column, 2, 1).result.status).toBe("right");
  });

  test("a sticker name wins over a letter whichever comes first", () => {
    const report = check(change(CORNERS, [0, 2, "E"], [1, 2, "UBL"]));
    expect(report.headingProblems).toEqual(['Column 3: "E" means FUL, but the other heading says UBL.']);
    expect(count(report, "right")).toBe(6);
  });

  test("text in the corner between the headings is reported", () => {
    const report = check(change(CORNERS, [1, 1, Aa]));
    expect(report.headingProblems).toEqual([
      `Row 2, column 2: "${Aa.slice(0, 20)}" is in the corner between the headings, so it was not used.`,
    ]);
    expect(count(report, "right")).toBe(6);
  });

  test("letters the scheme does not know are still taken for headings", () => {
    const report = check(change(CORNERS, [1, 2, "1"], [1, 3, "2"], [1, 4, "3"]));
    expect(report.headingProblems).toHaveLength(3);
    expect(count(report, "right")).toBe(6);
  });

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

describe("other separators", () => {
  const joined = (separator: string) => CORNERS.map((row) => row.join(separator)).join("\n");

  test.each([[";", "semicolons"], ["\t", "tabs"]])("%j is named, not guessed at", (separator, name) => {
    const message = `This sheet seems to have ${name} between its cells. Save it with commas instead.`;
    // With quotes round the cells that hold commas, the quotes would otherwise get the blame.
    const quoted = joined(separator).replace(/\[.*?\]/g, '"$&"');
    for (const csv of [joined(separator), quoted, joined(separator).replace("UFR>x>y", "")]) {
      expect(checkSheet(cube, csv, { buffer: "UFR", lettering })).toEqual({ ok: false, message });
    }
  });

  test("other refusals keep their own message", () => {
    for (const csv of ["hello", ",Q1,Q2\nQ3,R;U,R", ',UBL\nUBR,"R;U;F']) {
      const result = checkSheet(cube, csv, { buffer: "UFR", lettering });
      expect(result.ok || result.message).not.toMatch(/seems to have/);
      expect(result.ok).toBe(false);
    }
  });

  test("a sheet that can be read is not refused for a stray semicolon", () => {
    expect(count(check(change(CORNERS, [0, 0, "UFR>x>y;;;;;;"])), "right")).toBe(6);
  });
});

describe("CSV", () => {
  test("a byte order mark before a quoted cell", () => {
    expect(readCsv('\uFEFF"a",b')).toEqual({ ok: true, rows: [["a", "b"]] });
  });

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

  /** Every heading is legal, and they repeat to fill the largest sheet allowed. */
  const filled = (size: number, cell: string) => {
    const names = Object.keys(DEFAULT_SCHEME.edge).filter((name) => name !== "UF" && name !== "FU");
    const headings = Array.from({ length: size }, (_, i) => names[i % names.length]);
    return toCsv([["", ...headings], ...headings.map((name) => [name, ...headings.map(() => cell)])]);
  };
  const timed = (csv: string) => {
    const started = performance.now();
    const result = checkSheet(cube, csv, { buffer: "UF", lettering });
    return { result, ms: performance.now() - started };
  };

  // Much looser than the real times, because the tests share the processor.
  test("a sheet with too many moves is refused quickly", () => {
    const { result, ms } = timed(filled(39, "((R U)125)2"));
    // Only the message, because printing the whole report on failure takes minutes.
    expect(result.ok ? "accepted" : result.message).toBe(`Written out in full, this sheet has more than ${MAX_SHEET_MOVES} moves.`);
    expect(ms).toBeLessThan(2000);
  });

  test("a full sheet of long algorithms is accepted", () => {
    const { result, ms } = timed(filled(24, "(R U)25"));
    expect(result.ok && count(result.report, "not-a-3-cycle")).toBeGreaterThan(440);
    expect(ms).toBeLessThan(2000);
  });
});
