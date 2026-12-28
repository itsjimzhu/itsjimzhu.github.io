// @vitest-environment jsdom
// The practice screens with their real controller, a made-up cube and pretend time. All synthetic.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { IDBFactory, IDBObjectStore } from "fake-indexeddb";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { App } from "../src/app/App";
import { TAB_KEY } from "../src/app/TimerPage";
import { madeUpAlgorithms } from "../src/app/library/preview/madeUp";
import { CHOICE_KEY } from "../src/app/practice/remember";
import type { EndView } from "../src/app/practiceTypes";
import { addAlgorithm } from "../src/storage/algorithms";
import { openDatabase } from "../src/storage/database";
import { listAttempts } from "../src/storage/history";
import { PracticeScreens } from "../src/ui/practice/PracticeScreens";
import { endPoints, feedbackWords } from "../src/ui/practice/words";
import { inverseCase } from "../src/training/cases";
import { cube } from "./lab-kit";
import { FakeBluetooth } from "./fake-browser";
import { FAKE_MAC, FakeGanCube } from "./fake-gan-cube";
import { ALGS, practiceKit, type Kit } from "./practice-kit";
import { answerQuestions } from "./storage-helpers";
import { turnsOf, WHITE_GREEN } from "./training-helpers";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  Reflect.deleteProperty(navigator, "bluetooth");
});

const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>("button", { name });
const tap = (name: string | RegExp) => fireEvent.click(button(name));
const last = () => screen.getByRole("status", { name: "Last pair" }).textContent;
const about = () => screen.getByRole("status", { name: "This pair" }).textContent;
const letters = () => document.querySelector(".practice-letters")?.textContent;

async function show(options?: Parameters<typeof practiceKit>[0]) {
  const kit = await practiceKit(options);
  render(<PracticeScreens practice={kit.practice} lab={kit.lab} asking={false} stay={() => {}} leaveAnyway={() => {}} />);
  return { kit };
}
const during = (run: () => Promise<unknown>) => act(async () => void (await run()));
async function start(kit: Kit) {
  tap(/^(Connect and start|Start)/);
  await during(() => kit.pass(600));
}

describe("setting up", () => {
  test("shows what will be done and in which hold, and the start button says how many", async () => {
    const { kit } = await show();
    expect(screen.getByText("White on top, orange in front")).toBeTruthy();
    expect(button("Start: 12 pairs").disabled).toBe(false);
    tap("First letter");
    expect(button("Choose pairs first").disabled).toBe(true);
    const { letter } = kit.view.setup.firsts[0];
    tap(letter);
    expect(button(letter).getAttribute("aria-pressed")).toBe("true");
    tap("By hand");
    tap(kit.view.setup.pairs[0].letters);
    expect(button("Start: 1 pair")).toBeTruthy();
    tap("Clear the picked pairs");
    expect(button("Choose pairs first")).toBeTruthy();
  });

  test("says that practice goes on until he stops", async () => {
    const { kit } = await show();
    expect(document.body.textContent).toContain("Practice goes on until you stop: tap Stop.");
    await start(kit);
    await during(() => kit.right());
    expect(screen.getByLabelText("1 right of 1").textContent).toBe("1 of 1right");
    tap("Tap or space: pause");
    expect(document.body.textContent).toContain("Practice goes on until you tap Stop.");
  });

  test("the hold is changed by colours, and an impossible one cannot be chosen", async () => {
    const { kit } = await show();
    const pickColour = (label: string, colour: string) =>
      fireEvent.click([...screen.getByRole("group", { name: label }).querySelectorAll("button")].find((each) => each.textContent === colour)!);
    tap("Change");
    // Nothing starts while it is open, so no colour can look chosen without being used.
    expect(button("Choose the orientation first").disabled).toBe(true);
    pickColour("On top", "Orange");
    expect(screen.getByRole("group", { name: "In front" }).querySelector('[aria-pressed="true"]')).toBeNull();
    expect(button("Choose the orientation first").disabled).toBe(true);
    const front = screen.getByRole("group", { name: "In front" }).textContent;
    expect(front).not.toMatch(/Orange|Red/);
    await during(async () => (pickColour("In front", "Blue"), kit.saved()));
    expect(kit.view.setup.hold).toEqual({ top: "L", front: "B" });
    expect(screen.getByText("Orange on top, blue in front")).toBeTruthy();
    await start(kit);
    expect(kit.drill.hold).toEqual({ top: "L", front: "B" });
  });

  test("the switch for saying the pairs is remembered, and hidden if the browser has no speech", async () => {
    await show();
    expect(screen.queryByRole("group", { name: "Say the pairs" })).toBeNull();
    cleanup();
    vi.stubGlobal("speechSynthesis", {});
    const { kit } = await show();
    const pressed = () => screen.getByRole("group", { name: "Say the pairs" }).querySelector('[aria-pressed="true"]')!.textContent;
    expect(pressed()).toBe("Off");
    tap("On");
    expect(pressed()).toBe("On");
    expect((await kit.openPage()).getState().setup.options.sayPairs).toBe(true);
    vi.unstubAllGlobals();
  });

  test("without algorithms it sends him to where he can put them in", async () => {
    await show({ cases: [] });
    expect(screen.getByRole("link", { name: "Open Algorithms" }).getAttribute("href")).toBe("#algorithms");
    expect(button("Choose pairs first").disabled).toBe(true);
  });

  test("nothing on the page offers the simulated cube", async () => {
    const { kit } = await show({ connect: false });
    expect(document.body.textContent).not.toMatch(/simulated/i);
    await start(kit);
    expect(document.body.textContent).not.toMatch(/simulated/i);
  });
});

describe("drilling", () => {
  test("says in words what he did, with the next pair at once", async () => {
    const { kit } = await show();
    await start(kit);
    const asked = letters();
    expect(asked).toHaveLength(2);
    await during(() => kit.right());
    expect(last()).toMatch(new RegExp(`^${asked} correct\\d+\\.\\d\\d s, after \\d`));
    expect(letters()).not.toBe(asked);
    const missed = letters()!;
    await during(() => kit.wrong());
    expect(last()).toBe(`You did ${missed[1]}${missed[0]}, not ${missed}That is the inverse.`);
    expect(button(`Retry ${missed}`).disabled).toBe(false);
    const wrong = kit.practice.getState().setup.pairs.find((each) => each.letters === missed)!.case;
    await during(() => kit.undoLast(kit.turnsFor(inverseCase(wrong))));
    expect(last()).toContain("Undone");
    expect(screen.getByLabelText("1 right of 2").textContent).toBe("1 of 2right");
  });

  test("the algorithm on request, then skip, then something that is no pair", async () => {
    const { kit } = await show();
    await start(kit);
    expect(about()).toBe("");
    const name = kit.asked;
    tap("Show");
    expect(about()).toBe(ALGS.get(name));
    expect(button("Show").disabled).toBe(true);
    const skipped = letters();
    tap("Skip");
    expect(last()).toContain(`${skipped} skipped`);
    await during(() => kit.pass(600));
    await during(async () => (kit.turn(["F", "R", "B"]), await kit.pass(1200)));
    expect(about()).toContain(`Not ${letters()} so far. Go on, or tap Retry ${letters()}.`);
    expect(about()).toContain("white on top, orange in front");
  });

  test("a turn put back first is not in the time, and it says so", async () => {
    const { kit } = await show();
    await start(kit);
    const [asked, turns] = [letters(), kit.turnsFor(kit.asked)];
    await during(async () => (kit.turn(["U", "U'"]), await kit.pass(2000), kit.turn(turns), await kit.pass(100)));
    expect(last()).toBe(`${asked} correct${(((turns.length - 1) * 60) / 1000).toFixed(2)} s, without what you put back`);
  });

  test("held another way: after three it says so on the drill screen, and the pause screen offers to change it", async () => {
    const { kit } = await show();
    await start(kit);
    for (let i = 0; i < 3; i++) {
      expect(about()).not.toContain("are right with");
      await during(async () => (kit.turn(turnsOf(ALGS.get(kit.asked)!, WHITE_GREEN)), await kit.pass(1700)));
      if (i < 2) await during(async () => (tap(/^Skip/), await kit.pass(600)));
    }
    expect(about()).toBe("Your last few pairs are right with white on top, green in front. Pause to change the orientation.");
    tap("Tap or space: pause");
    expect(screen.getByText("White on top, orange in front")).toBeTruthy();
    await during(async () => (tap("Use white on top, green in front"), await kit.saved(), await kit.pass(600)));
    expect(letters()).toHaveLength(2);
    expect(kit.drill.hold).toEqual(WHITE_GREEN);
  });

  test("after an algorithm that leaves the cube turned, it says to turn it back and how", async () => {
    const { kit } = await show({ cases: [] });
    const [[name, text], [other, second]] = [...ALGS];
    await during(async () => {
      await addAlgorithm(kit.db, cube, { source: "typed", case: name, text: `${text} y` });
      await addAlgorithm(kit.db, cube, { source: "typed", case: other, text: `${second} y` });
      kit.practice.actions.refresh();
      await kit.saved();
    });
    expect(document.body.textContent).toContain("leave the whole cube turned");
    await start(kit);
    await during(() => kit.right());
    expect(about()).toBe("! Turn the cube back: white on top, orange in front.");
  });

  test("space or a tap on the middle starts a round, pauses it and goes on, on release, and a double tap counts once", async () => {
    const { kit } = await show();
    let now = 1000;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    const later = async () => void ((now += 600), await during(() => kit.pass(600)));
    const middle = () => document.querySelector("[data-press]")!;
    const paused = () => screen.queryByRole("heading", { name: "Paused" }) !== null;
    const space = async (target: Element = document.body) => {
      fireEvent.keyDown(target, { key: " " });
      expect(screen.getByRole("button", { name: "Let go" })).toBeTruthy();
      fireEvent.keyUp(target, { key: " " });
      await later();
    };
    // Also while a button that was just tapped still has the focus.
    button("Edges").focus();
    await space(button("Edges"));
    expect(kit.view.setup.choice.kind).toBe("corner");
    expect(letters()).toHaveLength(2);
    await space();
    expect(paused()).toBe(true);
    await space();
    expect(letters()).toHaveLength(2);
    fireEvent.click(middle());
    expect(paused()).toBe(true);
    fireEvent.click(middle());
    expect(paused()).toBe(true);
    await later();
    fireEvent.click(middle());
    expect(paused()).toBe(false);
    // The buttons keep their own meaning.
    await later();
    tap("Show");
    expect(paused()).toBe(false);
  });

  test("space in a text field is only a space", async () => {
    const { kit } = await show();
    const field = document.body.appendChild(document.createElement("input"));
    expect(fireEvent.keyDown(field, { key: " " })).toBe(true);
    fireEvent.keyUp(field, { key: " " });
    await during(() => kit.pass(600));
    expect(kit.practice.getState().stage).toBe("setup");
    field.remove();
  });

  test("pause, resume, finish, and the pairs to practise again", async () => {
    const { kit } = await show();
    await start(kit);
    const missed = letters();
    await during(() => kit.wrong());
    tap("Tap or space: pause");
    expect(screen.getByRole("heading", { name: "Paused" })).toBeTruthy();
    expect(letters()).toBeUndefined();
    tap("Resume");
    await during(() => kit.right());
    tap("Tap or space: pause");
    await during(() => kit.pass(600));
    tap("Stop");
    await during(() => kit.pass(200));
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("1 of 2 right");
    expect(screen.getByText("Everything is saved.")).toBeTruthy();
    tap(`Practise ${missed} again`);
    await during(() => kit.pass(100));
    expect(letters()).toBe(missed);
  });

  test("a lost connection shows the way back, and the pair returns", async () => {
    const { kit } = await show();
    await start(kit);
    act(() => kit.device.end("lost"));
    expect(screen.getByRole("status", { name: "Cube status" }).textContent).toContain("Connection lost");
    expect(letters()).toBeUndefined();
    tap("Connect cube");
    await during(() => kit.connected());
    expect(letters()).toHaveLength(2);
  });

  test("saving that fails is said while practice goes on", async () => {
    const { kit } = await show();
    await start(kit);
    const put = vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(() => {
      throw new DOMException("synthetic", "QuotaExceededError");
    });
    await during(async () => (await kit.right(), await kit.saved()));
    expect(letters()).toHaveLength(2);
    expect(about()).toContain("1 not saved. Pause to see why.");
    tap("Tap or space: pause");
    expect(screen.getByRole("alert", { name: "Saving" }).textContent).toContain("1 attempt not saved. There is no space left");
    put.mockRestore();
    await during(async () => (tap("Save again"), await kit.saved()));
    expect(screen.queryByRole("alert", { name: "Saving" })).toBeNull();
  });
});

describe("words", () => {
  const said = (feedback: object) => feedbackWords({ id: 1, ...feedback } as Parameters<typeof feedbackWords>[0]);
  test("every kind has its own sign and title", () => {
    const right = { kind: "correct", letters: "AB", recovered: false, hinted: false, putBack: false, executionMs: 1234, recallMs: null, turned: false };
    const kinds = [
      right,
      { ...right, recovered: true },
      { kind: "incorrect", letters: "AB", did: "CD", inverse: false },
      { kind: "skipped", letters: "AB" },
      { kind: "undone", letters: "AB", maybeMistake: true },
      { kind: "invalid", letters: "AB", reason: "connection", takenBack: false, count: 1 },
    ].map(said);
    expect(new Set(kinds.map(({ sign }) => sign)).size).toBe(kinds.length);
    expect(kinds.every(({ title }) => title !== "")).toBe(true);
    expect(said({ kind: "invalid", letters: "AB", reason: "unconfirmed", takenBack: true, count: 1 }).title).toBe("AB does not count after all");
    expect(said({ kind: "invalid", letters: "AB", reason: "unconfirmed", takenBack: true, count: 3 }).title).toBe("The last 3 do not count");
  });
  test("the end says in short points what there was", () => {
    const none: EndView = { round: "free", stopped: true, asked: 1, known: 1, after: null, done: 1, right: 1, recovered: 0, turnedBefore: 0, hinted: 0, skipped: 0, notCounted: 0, recallMs: null, executionMs: null, recallAverageMs: null, executionAverageMs: null, onePair: false, again: [], settling: false, speed: null };
    expect(endPoints(none)).toEqual([]);
    const counts = { ...none, recovered: 1, turnedBefore: 5, hinted: 2, skipped: 3, notCounted: 4 };
    const how = ["1 right after a false start (not timed)", "5 with extra turns first (recog not timed)", "2 with alg shown (counts as missed)"];
    expect(endPoints(counts)).toEqual([...how, "3 skipped", "4 not judged"]);
    const after = { tomorrow: 14, next: { kind: "edge", count: 8 }, unsorted: 120 } as const;
    expect(endPoints({ ...none, after })).toEqual([]);
    expect(endPoints({ ...none, round: "today", asked: 15, known: 12, after })).toEqual(["12/15 right first try", "Still today: 8 edge pairs", "Tomorrow: 14 to review"]);
    expect(endPoints({ ...none, round: "today", after: { tomorrow: 0, next: null, unsorted: 0 } })).toEqual(["1/1 right first try"]);
    expect(endPoints({ ...counts, round: "sort", asked: 15, known: 9, after })).toEqual(["9/15 known", ...how, "4 not judged", "Not asked yet: 120"]);
  });
});

describe("the times at the end", () => {
  // Milliseconds of recog and turning. The medians and averages below are worked out by hand.
  const TRIES = [[1000, 2000], [2300, 1000], [1200, 1500], [3000, 4000], [1600, 1300]];
  test.each([
    [2, ["Recog 1.65 –", "Turning 1.50 –"]],
    [5, ["Recog 1.60 1.70", "Turning 1.50 1.60"]],
  ])("of %i pairs: the median, and the average without the best and the worst", async (count, rows) => {
    const { kit } = await show();
    tap(/^Start/);
    for (const [recog, turning] of TRIES.slice(0, count)) {
      await during(() => kit.pass(recog));
      const [first, ...rest] = kit.turnsFor(kit.asked);
      kit.turn([first], 0);
      await during(async () => kit.turn(rest, turning / rest.length));
    }
    await during(() => kit.pass(200));
    tap("Stop");
    await during(() => kit.pass(2000));
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(`${count} of ${count} right`);
    expect([...document.querySelectorAll(".lab-times tr")].map((row) => [...row.children].map((cell) => cell.textContent).join(" ").trim())).toEqual(["Median Average", ...rows]);
  });
});

/** The whole app, with the real Bluetooth library and browser clock. */
describe("in the app", () => {
  let gan: FakeGanCube;
  beforeEach(async () => {
    history.pushState(null, "", "/");
    localStorage.clear();
    localStorage.setItem(CHOICE_KEY, JSON.stringify({ which: "all", minutes: 10 }));
    globalThis.indexedDB = new IDBFactory();
    const db = await openDatabase();
    for (const [name, text] of [...madeUpAlgorithms(cube, "UFR")].slice(0, 12)) await addAlgorithm(db, cube, { source: "typed", case: name, text });
    await answerQuestions(db);
    db.close();
    vi.useFakeTimers();
    gan = new FakeGanCube(4, cube, { canListen: false });
    gan.connectMs = 5;
    Object.defineProperty(navigator, "bluetooth", { configurable: true, value: Object.assign(new FakeBluetooth(async () => gan.device), { getAvailability: async () => true }) });
  });
  const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

  test("leaving asks first if attempts could not be saved, also on a reload", async () => {
    history.replaceState(null, "", "/#practice");
    render(<StrictMode><App /></StrictMode>);
    await pass(200);
    tap("Connect and start: 12 pairs");
    await pass(100);
    fireEvent.change(screen.getByRole("textbox", { name: "MAC address" }), { target: { value: FAKE_MAC } });
    tap("Connect");
    await pass(2000);
    const put = vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(() => {
      throw new DOMException("synthetic", "QuotaExceededError");
    });
    const reload = () => {
      const event = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(reload()).toBe(false);
    tap("Skip");
    await pass(500);
    expect(reload()).toBe(true);
    history.back();
    await pass(500);
    const lab = () => fireEvent.click(screen.getByRole("link", { name: "Lab" }));
    lab();
    await pass(100);
    expect(screen.getByRole("alertdialog").textContent).toContain("Not saved yet: 1");
    tap("Stay here");
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(location.hash).toBe("#practice");
    lab();
    await pass(100);
    tap("Leave and lose it");
    await pass(500);
    expect(location.hash).toBe("#lab");
    expect(reload()).toBe(false);
    put.mockRestore();
  });

  test("from home to a saved attempt, then back ends the drill, and back again leads home", async () => {
    localStorage.setItem(TAB_KEY, "algs");
    render(<StrictMode><App /></StrictMode>);
    await pass(300);
    tap("Connect and start: 12 pairs");
    await pass(100);
    fireEvent.change(screen.getByRole("textbox", { name: "MAC address" }), { target: { value: FAKE_MAC } });
    tap("Connect");
    await pass(2000);
    const asked = letters()!;
    const db = await Promise.all([openDatabase(), pass(50)]).then(([opened]) => opened);
    const [name, text] = [...madeUpAlgorithms(cube, "UFR")].slice(0, 12).find(([each]) => last() !== null && caseLetters(each) === asked)!;
    // The app's assumed hold.
    const { readSettings } = await import("../src/storage/settings");
    const { settings } = await Promise.all([readSettings(db), pass(50)]).then(([read]) => read);
    for (const move of turnsOf(text, settings.hold)) {
      act(() => gan.turn(move));
      await pass(60);
    }
    await pass(300);
    expect(last()).toContain(`${asked} correct`);
    history.back();
    await pass(300);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("1 of 1 right");
    expect(location.hash).toBe("#practice");
    history.back();
    await pass(2000);
    expect(location.hash).toBe("");
    expect(button("Start: 12 pairs")).toBeTruthy();
    const attempts = await Promise.all([listAttempts(db), pass(50)]).then(([all]) => all);
    expect(attempts).toMatchObject([{ case: name, outcome: "correct" }]);
    db.close();
  });
});

const STICKERS = "UBL UBR UFR UFL FUL FUR FDR FDL RUF RUB RDB RDF BUR BUL BDL BDR LUB LUF LDF LDB DFL DFR DBR DBL".split(" ");
const caseLetters = (name: string) => name.split(">").slice(1).map((each) => String.fromCharCode(65 + STICKERS.indexOf(each))).join("");
