// @vitest-environment jsdom
// The algorithm screens with the real logic and a made-up database. Everything is synthetic.
import { cleanup, configure, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { IDBObjectStore } from "fake-indexeddb";
import { StrictMode } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { LibraryPage } from "../src/app/library/LibraryPage";
import { madeUpSheet } from "../src/app/library/preview/madeUp";
import { loadCube, type KPuzzle } from "../src/cube/state";
import { addAlgorithm, editAlgorithm, listAlgorithms } from "../src/storage/algorithms";
import { declineBuiltIn } from "../src/storage/builtIn";
import { STEPS, transact } from "../src/storage/database";
import { addAttempt, startSession } from "../src/storage/history";
import { DEFAULT_SETTINGS, readSettings, saveSettings } from "../src/storage/settings";
import { exportTraining } from "../src/storage/transfer";
import { findPairs } from "../src/ui/library/search";
import { AA_BRACKET, AA_TURNED, AB, Aa, Ab, BA, freshBrowser, newAttempt, newSession, open, typed } from "./storage-helpers";

// Finding something by its role takes long with hundreds of rows on the page, and longer on a busy machine.
configure({ asyncUtilTimeout: 20_000 });
vi.setConfig({ testTimeout: 30_000 });

/**
 * Between two looks at the page. The made-up database needs one round of the event loop for each
 * algorithm. If a look at hundreds of rows takes longer than the usual 50 ms, as on a busy machine,
 * every round has one, and saving hundreds then takes minutes. A change of the page is seen at once anyway.
 */
const PATIENT = { interval: 500 };

let cube: KPuzzle;
let db: IDBDatabase;
let saved: string[];
beforeAll(async () => void (cube = await loadCube()));
beforeEach(async () => {
  freshBrowser();
  localStorage.clear();
  db = await open("one");
  // The built-in algorithms have their own tests, in built-in.test.tsx.
  await declineBuiltIn(db);
  saved = [];
  URL.createObjectURL = (blob) => {
    void (blob as Blob).text().then((text) => saved.push(text));
    return "blob:made-up";
  };
  URL.revokeObjectURL = () => {};
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>("button", { name });
const tap = async (name: string | RegExp) => void fireEvent.click(await screen.findByRole("button", { name }, PATIENT));
const tab = (name: string) => fireEvent.click(within(screen.getByRole("navigation", { name: "Sections" })).getByRole("button", { name }));
const seen = (text: string | RegExp) => screen.findByText(text, undefined, PATIENT);
const problem = () => screen.getByRole("alert", { name: "Problem" }).textContent;
const rows = () => [...document.querySelectorAll<HTMLElement>(".library-rows button")];
const choose = (label: string, text: string, name: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { files: [new File([text], name)] } });
const add = (text: string, name = AB) => addAlgorithm(db, cube, typed(name, text));

/** What a newer version of the app does. */
const upgradeInAnotherTab = () => open("one", { steps: [...STEPS, () => {}] });

async function show(leave = () => {}) {
  render(<StrictMode><LibraryPage db={db} leave={leave} leaveAnyway={leave} goTo={leave} beforeLeave={() => () => {}} /></StrictMode>);
  await screen.findByRole("navigation", { name: "Sections" });
  await waitFor(() => expect(rows().length).toBe(378));
}
async function openPair(letters: string) {
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: letters } });
  await waitFor(() => expect(rows()).toHaveLength(1));
  fireEvent.click(rows()[0]);
  await screen.findByRole("heading", { name: `Pair ${letters}` });
}

describe("importing", () => {
  test("from nothing to 378 pairs, saved only after Save", async () => {
    await show();
    await tap("Import a sheet");
    choose("Sheet file", madeUpSheet(cube, "corner"), "corners.csv");
    await seen("Corners: check before saving");
    expect(screen.getByLabelText("Counts").textContent).toBe("New, will be saved378Need a look, not saved0Already saved0Pairs left blank0");
    expect(await listAlgorithms(db)).toEqual([]);
    await tap("Save 378 algorithms");
    await seen("✓ Saved 378 corner algorithms");
    expect(await listAlgorithms(db)).toHaveLength(378);
    await tap("See them");
    // The list is read again only after it says that they are saved.
    await screen.findByRole("button", { name: "Without one: 0" }, PATIENT);
    expect(rows()[0].textContent).toContain("AB");
  }, 60_000);

  test("each kind of cell has its own heading, words and what to do", async () => {
    await add(AA_BRACKET);
    await add(Ab, BA);
    await show();
    tab("Import");
    const body = [[Aa, Ab, Aa, ""], [AA_TURNED, "", "R U Q", ""], ["R U R'", "", "", ""], ["", "", Ab, ""]];
    const names = ["UBL", "UBR", "UFL", "FDR"];
    choose("Sheet file", [["UFR>x>y", ...names], ...names.map((name, i) => [name, ...body[i]])].map((line) => line.join(",")).join("\n"), "mixed.csv");
    for (const [title, words] of [
      ["Do another pair, not saved: 2", "This does AB, not DA."],
      ["Do not do a pair, not saved: 1", "something other than one 3-cycle"],
      ["Cannot be read, not saved: 1", '"Q" is not a move this app knows.'],
      ["Should be blank, not saved: 1", "no pair exists"],
      ["Leave the cube turned: 1", "turn the whole cube back"],
      ["Pairs that already have another one: 1", "saved next to it"],
    ]) {
      const group = (await seen(title)).closest("details")!;
      expect(group.open).toBe(true);
      expect(group.textContent).toContain(words);
    }
    const already = (await seen("Already saved: 1")).closest("details")!;
    expect(already.open).toBe(false);
    expect(button("Save 1 algorithm")).toBeTruthy();
    await tap("Cancel");
    expect(await listAlgorithms(db)).toHaveLength(2);
  });

  test("the same one twice is not said to be saved already, and of two for a pair it says which becomes the main one", async () => {
    await show();
    tab("Import");
    choose("Sheet file", `UFR>x>y,UBL,UBR\nUBR,"${Aa}",\nUBR,"${Aa}",\nUBR,"${AA_BRACKET}",`, "twice.csv");
    await seen("Corners: check before saving");
    const counts = screen.getByLabelText("Counts").textContent;
    expect(counts).toContain("Already saved0Twice in this sheet, saved once1");
    expect(screen.queryByText(/^Already saved: /)).toBeNull();
    const group = (await seen("Several new ones for a pair: 2")).closest("details")!;
    expect([...group.querySelectorAll("li")].map((each) => each.textContent)).toEqual([
      `AB, cell B2${Aa}This becomes the main one.`, `AB, cell B4${AA_BRACKET}This is saved next to the main one.`,
    ]);
    fireEvent.click(await seen("Twice in this sheet: 1"));
    await seen("The same as in cell B2.");
    await tap("Save 2 algorithms");
    await seen("✓ Saved 2 corner algorithms");
    expect((await listAlgorithms(db)).map(({ text, isMain }) => [text, isMain]).sort()).toEqual([[AA_BRACKET, false], [Aa, true]].sort());
  });

  test("the inverse in most cells means that rows and columns are swapped", async () => {
    await show();
    tab("Import");
    const csv = madeUpSheet(cube, "corner").split("\r\n").map((line) => line.split(","));
    choose("Sheet file", csv.map((cells, r) => cells.map((cell, c) => (r > 1 && c > 1 ? csv[c][r] : cell)).join(",")).join("\n"), "swapped.csv");
    expect((await seen(/probably swapped/)).textContent).toContain("then choose the file again");
    expect((await seen("Do the inverse, not saved: 378")).closest("details")!.open).toBe(false);
    expect(screen.queryByRole("button", { name: /^Save/ })).toBeNull();
  });

  test("asks when there are only letters", async () => {
    await show();
    tab("Import");
    choose("Sheet file", `,A,B\nA,,"${Ab}"\nB,"${Aa}",`, "letters.csv");
    await seen("Corners or edges?");
    await tap("Edges");
    await tap("Read it as corners instead");
    await tap("Save 2 algorithms");
    await seen("✓ Saved 2 corner algorithms");
  });

  test.each([
    ["too large", "a".repeat(700_000), "too large"],
    ["not a sheet", "eggs,milk\n2,1", "Correct the sheet, then choose it again"],
  ])("a file that is %s", async (_, text, words) => {
    await show();
    tab("Import");
    choose("Sheet file", text, "x.csv");
    await waitFor(() => expect(problem()).toContain(words));
    expect(button("Choose a CSV file")).toBeTruthy();
  });
});

describe("pairs", () => {
  test("found by letters, and says why there are none", async () => {
    await show();
    const find = (typed: string) => fireEvent.change(screen.getByRole("searchbox"), { target: { value: typed } });
    find("a");
    await waitFor(() => expect(rows()).toHaveLength(18));
    for (const [typed, why] of [
      ["ae", null], ["aa", "same piece"], ["ac", "C is on your buffer, UFR"], ["a?", "No corner sticker has the letter ?"], ["abd", "two letters"],
    ] as const) {
      find(typed);
      if (why) await seen(new RegExp(why.replace("?", "\\?")));
      await waitFor(() => expect(rows()).toHaveLength(why ? 0 : 1));
    }
  });

  test("only those without an algorithm", async () => {
    await add(Aa);
    await show();
    expect(rows()[0].textContent).toBe(`AB${Aa}`);
    expect(rows()[1].textContent).toBe("ADNone yet");
    await tap("Without one: 377");
    await waitFor(() => expect(rows()).toHaveLength(377));
    const { lettering } = (await readSettings(db)).settings;
    const row = { case: AB, letters: "AB", first: "UBL", second: "UBR", algorithms: [{} as never], main: null };
    expect(findPairs({ buffer: "UFR", rows: [row], without: 0, elsewhere: 0 }, "corner", lettering, "ab", true).why).toContain("has an algorithm");
  });

  test("add by typing, make it the main one, edit and delete", async () => {
    await add(Aa);
    await show();
    await openPair("AB");
    await tap("Add algorithm");
    const box = () => screen.getByRole("textbox", { name: "Algorithm" });
    expect(document.activeElement).toBe(box());
    fireEvent.change(box(), { target: { value: Ab } });
    await seen("! This does BA, not AB. That is the inverse.");
    expect(button("Save").disabled).toBe(true);
    await userEvent.type(box(), "{Enter}");
    fireEvent.change(box(), { target: { value: AA_BRACKET } });
    await seen("✓ This does AB.");
    await tap("Save");
    await tap(`Make main: ${AA_BRACKET}`);
    await waitFor(() => expect(document.querySelector('[data-main="true"]')!.textContent).toContain(AA_BRACKET));
    await tap(`Edit: ${Aa}`);
    fireEvent.change(box(), { target: { value: AA_TURNED } });
    await seen(/But it leaves the whole cube turned/);
    await tap("Save");
    await seen("! This leaves the whole cube turned. Turn the cube back before the next pair.");
    await tap(`Delete: ${AA_TURNED}`);
    expect(document.activeElement).toBe(button("Keep it"));
    await tap("Keep it");
    await tap(`Delete: ${AA_BRACKET}`);
    await tap("Yes, delete");
    await seen(/No main algorithm is chosen/);
    expect((await listAlgorithms(db)).map(({ text, isMain }) => [text, isMain])).toEqual([[AA_TURNED, false]]);
    await tap("Back to the list");
    await waitFor(() => expect(document.activeElement).toBe(rows()[0]));
    expect(rows()[0].textContent).toBe("AB! No main one chosen");
  });

  test("changed in another tab while editing: says so, keeps what was typed, and can then save it", async () => {
    const first = await add(Aa);
    if (!first.ok) throw new Error();
    await show();
    await openPair("AB");
    await tap(`Edit: ${Aa}`);
    await editAlgorithm(db, cube, first.value, AA_BRACKET);
    const box = screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Algorithm" });
    fireEvent.change(box, { target: { value: AA_TURNED } });
    await tap("Save");
    await waitFor(() => expect(problem()).toContain("changed in another tab"));
    expect((await seen(/It is now/)).textContent).toContain(AA_BRACKET);
    expect(box.value).toBe(AA_TURNED);
    await tap("Save");
    await waitFor(async () => expect((await listAlgorithms(db)).map(({ text }) => text)).toEqual([AA_TURNED]));
  });

  test("storage full: says so, and what was typed stays", async () => {
    await show();
    await openPair("AB");
    await tap("Add algorithm");
    const box = screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Algorithm" });
    fireEvent.change(box, { target: { value: Aa } });
    vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(() => {
      throw new DOMException("made up", "QuotaExceededError");
    });
    await tap("Save");
    await waitFor(() => expect(problem()).toContain("no space left to save this. Nothing was changed. Delete files"));
    expect(box.value).toBe(Aa);
  });
});

describe("the page", () => {
  test("another tab closes the database: only a reload or Home is left", async () => {
    const leave = vi.fn();
    await show(leave);
    await upgradeInAnotherTab();
    const dialog = await screen.findByRole("alertdialog", { name: "Reload the page to carry on" });
    expect(document.querySelector(".lab-screen")!.hasAttribute("inert")).toBe(true);
    fireEvent.click(within(dialog).getByRole("button", { name: "Home" }));
    expect(leave).toHaveBeenCalledTimes(1);
  });

  test("saved data that cannot be read", async () => {
    vi.spyOn(IDBObjectStore.prototype, "getAll").mockImplementation(() => {
      throw new Error("made up");
    });
    render(<LibraryPage db={db} leave={() => {}} leaveAnyway={() => {}} goTo={() => {}} beforeLeave={() => () => {}} />);
    await seen(/could not be read/);
    expect(button("Reload the page")).toBeTruthy();
  });

  test("shows changes from another tab when it is looked at again, and stops listening when left", async () => {
    await show();
    await add(Aa);
    fireEvent.focus(window);
    await waitFor(() => expect(rows()[0].textContent).toContain(Aa));
    cleanup();
    const read = vi.spyOn(IDBObjectStore.prototype, "getAll");
    fireEvent.focus(window);
    document.dispatchEvent(new Event("visibilitychange"));
    await upgradeInAnotherTab();
    expect(read).not.toHaveBeenCalled();
  });
});

describe("settings", () => {
  const chosen = async () => (await readSettings(db)).saved;

  test("the usual hold can be confirmed, and only that is saved", async () => {
    await add(Aa);
    await show();
    await seen(/white on top and orange in front. If that is wrong, every pair will be judged wrong/);
    await tap("Check it under Settings");
    await tap("Check or change: solving orientation");
    await tap("Yes, this is right");
    await tap("Change: solving orientation");
    expect(button("Save").disabled).toBe(true);
    expect(await chosen()).toEqual(["hold"]);
  });

  test("another hold: impossible fronts cannot be chosen", async () => {
    await show();
    tab("Settings");
    await tap("Check or change: solving orientation");
    const top = within(screen.getByRole("group", { name: "On top" }));
    const front = within(screen.getByRole("group", { name: "In front" }));
    fireEvent.click(top.getByRole("button", { name: "Red" }));
    await seen("! Now choose the colour in front.");
    expect(button("Save").disabled).toBe(true);
    expect(front.getByRole<HTMLButtonElement>("button", { name: "Orange" }).disabled).toBe(true);
    fireEvent.click(front.getByRole("button", { name: "Blue" }));
    await seen("Orientation: red on top and blue in front.");
    await tap("Save");
    await seen("Red on top and blue in front");
    expect((await readSettings(db)).settings.hold).toEqual({ top: "R", front: "B" });
  });

  test("a buffer: only the changed one is saved, and says what happens to the algorithms", async () => {
    await add(Aa);
    await show();
    tab("Settings");
    await tap("Change: buffers");
    fireEvent.change(screen.getByLabelText("Corner buffer"), { target: { value: "UBL" } });
    await seen(/What you have for UFR stays saved \(1 algorithm\)/);
    await tap("Save");
    await seen("Edges UF (C), corners UBL (A)");
    expect(await chosen()).toEqual(["cornerBuffer"]);
    tab("Algorithms");
    await seen(/1 saved algorithm for another corner buffer than UBL/);
  });

  test("letters: mistakes are named and cannot be saved", async () => {
    await show();
    tab("Settings");
    await tap("Edit single letters: letters");
    const field = (name: string) => screen.getByLabelText<HTMLInputElement>(name);
    fireEvent.change(field("UBL"), { target: { value: "Ab" } });
    expect(field("UBL").value).toBe("B");
    await seen("! UBR and UBL share the letter B.");
    expect(button("Save").disabled).toBe(true);
    fireEvent.change(field("UBR"), { target: { value: "a" } });
    await tap("Save");
    await waitFor(() => expect(button(/^Your own letters/).getAttribute("aria-pressed")).toBe("true"));
    expect(await chosen()).toEqual(["lettering"]);
    tab("Algorithms");
    await add(Aa);
    fireEvent.focus(window);
    await waitFor(() => expect(rows().find((row) => row.textContent!.startsWith("BA"))!.textContent).toContain(Aa));
  });

  test("letters: a ready choice is saved with one tap, but asks before the user's own are replaced", async () => {
    const saved = async () => (await readSettings(db)).settings.lettering.corner;
    await saveSettings(db, { lettering: { ...DEFAULT_SETTINGS.lettering, corner: { ...DEFAULT_SETTINGS.lettering.corner, UBL: "?" } } }, DEFAULT_SETTINGS);
    await show();
    tab("Settings");
    await tap(/^Speffz/);
    await tap("Keep mine");
    expect((await saved()).UBL).toBe("?");
    await tap(/^Speffz/);
    await tap("Yes, replace");
    await waitFor(async () => expect((await saved()).LUB).toBe("E"));
    await waitFor(() => expect(button(/^Speffz/).getAttribute("aria-pressed")).toBe("true"));
    expect(screen.queryByRole("button", { name: /^Your own letters/ })).toBeNull();
    await tap(/^Sticker names/);
    await seen("Edges UF, corners UFR");
    expect(screen.queryByRole("button", { name: /^Edit single letters/ })).toBeNull();
    tab("Algorithms");
    await openPair("BDL-BUR");
  });

  test("a damaged setting is pointed out until it is chosen again", async () => {
    await transact(db, "readwrite", ["settings"], (tx) => void tx.objectStore("settings").put({ key: "hold", value: "damaged" }));
    await show();
    await seen(/A saved setting is damaged/);
    await tap("Open Settings");
    await tap("Check or change: solving orientation");
    await tap("Yes, this is right");
    await waitFor(async () => expect(await readSettings(db)).toMatchObject({ saved: ["hold"], damaged: [] }));
  });
});

describe("backup", () => {
  async function fill() {
    await add(Aa);
    await add(Ab, BA);
    const session = await startSession(db, newSession());
    await addAttempt(db, newAttempt(session.id));
  }

  test("asks whether the file arrived, and can save it again", async () => {
    await fill();
    await show();
    tab("Backup");
    await tap("Save a backup");
    await seen("Is the file in your downloads?");
    await seen("None that you confirmed");
    await tap("No, save again");
    await waitFor(() => expect(saved).toHaveLength(2));
    expect(saved[1]).toBe((await exportTraining(db, cube)).json);
    await tap("Yes, it is there");
    await seen("✓ Nothing changed");
    await tap("Save attempts as CSV");
    await waitFor(() => expect(saved[2]).toContain("sessionId"));
    await seen("Is the file in your downloads?");
  });

  test("damaged records are named", async () => {
    await fill();
    // Records are read in the order of their ids. This one comes after any random id, so it is always the second.
    await transact(db, "readwrite", ["attempts"], (tx) => void tx.objectStore("attempts").put({ id: "z-damaged" }));
    await show();
    tab("Backup");
    await tap("Save a backup");
    expect((await screen.findByRole("group", { name: /Damaged data was left out/ })).textContent).toContain("Attempt 2 is damaged.");
  });

  test("replacing says what is lost, and asks first", async () => {
    await fill();
    const file = (await exportTraining(db, cube)).json;
    await add(AA_BRACKET);
    await saveSettings(db, { hold: { top: "D", front: "F" } }, DEFAULT_SETTINGS);
    await show();
    tab("Backup");
    choose("Backup file", file, "b.json");
    await seen("Load this backup?");
    await seen("Adds no algorithms, sessions, attempts or solves.");
    await seen("Already here: 2 algorithms, 1 session and 1 attempt.");
    await seen("Deletes everything here: 3 algorithms, 1 session and 1 attempt, and your solving orientation.");
    await tap("Replace…");
    expect(document.activeElement).toBe(button("Keep it"));
    const question = screen.getByRole("group", { name: /^Delete everything here first/ }).textContent;
    expect(question).toContain("This deletes 3 algorithms, 1 session and 1 attempt, and your solving orientation. It cannot be undone, and not all of it is in your last backup.");
    await tap("Keep it");
    expect(await listAlgorithms(db)).toHaveLength(3);
    await tap("Replace…");
    await tap("Yes, replace");
    await seen("✓ Backup loaded");
    expect((await exportTraining(db, cube)).json).toBe(file);
  });

  test("a file that is not ours", async () => {
    await show();
    tab("Backup");
    choose("Backup file", "{}", "b.json");
    await waitFor(() => expect(problem()).toContain("Nothing was changed. Choose the .json file"));
  });
});

test("a pair's page says when it is reviewed next", async () => {
  await add(Aa);
  await show();
  await openPair("AB");
  await seen("New");
  const { id } = await startSession(db, { ...newSession(), cube: "bluetooth" });
  const doneAgo = async (days: number, number: number) => {
    const at = new Date(Date.now() - days * 86_400_000).toISOString();
    await addAttempt(db, { ...newAttempt(id), number, promptedAt: at, endedAt: at });
    cleanup();
    await show();
    await openPair("AB");
  };
  await doneAgo(100, 1);
  await seen("Due");
  await doneAgo(0, 2);
  await seen(/^Next review: \d+ [A-Z][a-z]+$/);
});

test("the second tap of a double tap does not press what has appeared there", async () => {
  await add(Aa);
  await show();
  await openPair("AB");
  const place = { left: 0, right: 100, top: 0, bottom: 50, width: 100, height: 50, x: 0, y: 0 } as DOMRect;
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(place);
  const at = { clientX: 50, clientY: 25, detail: 1 };
  fireEvent.click(button(`Delete: ${Aa}`), at);
  fireEvent.click(button("Yes, delete"), at);
  expect(button("Yes, delete")).toBeTruthy();
  expect(await listAlgorithms(db)).toHaveLength(1);
});
