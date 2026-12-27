// @vitest-environment jsdom
// Faults that would mislead someone testing a real cube, or do something they did not ask for.
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { LabCube, LabState } from "../src/app/types";
import type { SyncReason } from "../src/device/types";
import { Lab } from "../src/ui/lab/Lab";
import { createFakeHold } from "../src/ui/lab/preview/fakeHold";
import { createFakeLab, type FakeLab } from "../src/ui/lab/preview/fakeLab";
import { scenarios, turnFacelets, type ScenarioName } from "../src/ui/lab/preview/scenarios";
import { describeStatus, statusInputs } from "../src/ui/lab/status";
import { MISSING_DELAY_MS } from "../src/ui/lab/StatusHeader";
import { DOUBLE_TAP_MS } from "../src/ui/lab/taps";

// Vitest gives an empty string for CSS imports, so read the file itself. The app has no types for Node.
const { readFileSync } = await vi.importActual<{ readFileSync(path: string, encoding: "utf8"): string }>("node:fs");
const css = readFileSync("src/look.css", "utf8") + readFileSync("src/ui/cube/cube.css", "utf8") + readFileSync("src/ui/lab/lab.css", "utf8");

beforeEach(() => {
  const style = document.createElement("style");
  style.textContent = css;
  document.head.append(style);
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.head.replaceChildren();
});

function show(state: ScenarioName | LabState): FakeLab {
  const lab = createFakeLab(typeof state === "string" ? scenarios[state] : state, { turn: turnFacelets });
  render(<Lab lab={lab} holding={createFakeHold()} />);
  return lab;
}

// `hidden` because the styles are loaded, so only the open section is visible.
const button = (name: string) => screen.getByRole<HTMLButtonElement>("button", { name, hidden: true });
const queryButton = (name: string) => screen.queryByRole("button", { name, hidden: true });
const click = (name: string) => fireEvent.click(button(name));
const openTab = (name: string) => fireEvent.click(document.querySelector(`[data-for=${name.toLowerCase()}]`)!);
const status = () => screen.getByRole("status", { name: "Cube status" }).textContent;
const header = () => document.querySelector<HTMLElement>(".lab-header")!;
const notice = () => screen.getByRole("alert", { name: "Tracking notice", hidden: true }).textContent;
const fact = (name: string) => screen.getAllByText(name).map((term) => term.nextSibling?.textContent);
const recordPanel = () => document.querySelector<HTMLElement>("[data-panel=record]")!;
const chips = () => [...document.querySelectorAll(".lab-chips li")].map((chip) => chip.textContent);
const field = (name: string) => screen.getByRole<HTMLInputElement>("textbox", { name, hidden: true });
const names = (lab: FakeLab) => lab.calls.map(([name]) => name);
const withCube = (lab: FakeLab, cube: Partial<LabCube>) => act(() => lab.set({ cube: { ...lab.getState().cube, ...cube } }));

describe("cube picture", () => {
  // Letters by place, U on top and F in the middle. Not worked out by the app: the first
  // can be checked by eye, and the second comes from a separate 3D model of the cube.
  const AFTER_R = `
    ...UUF......
    ...UUF......
    ...UUF......
    LLLFFDRRRUBB
    LLLFFDRRRUBB
    LLLFFDRRRUBB
    ...DDB......
    ...DDB......
    ...DDB......`;
  const AFTER_SCRAMBLE = `
    ...RRF......
    ...FUB......
    ...LRR......
    BDFUUUFRDRDD
    DLFLFLBRUBBL
    BFLBUDBULFBU
    ...UFL......
    ...RDL......
    ...RDD......`;
  const COLOURS: Record<string, string> = {
    U: "rgb(255, 255, 255)", // white
    R: "rgb(224, 15, 24)", // red
    F: "rgb(69, 230, 100)", // green
    D: "rgb(247, 236, 0)", // yellow
    L: "rgb(255, 125, 10)", // orange
    B: "rgb(10, 92, 240)", // blue
  };

  function expectNet(drawing: string) {
    const rows = drawing.trim().split(/\s+/);
    const stickers = [...document.querySelectorAll<HTMLElement>(".cube-picture span")];
    expect(stickers).toHaveLength(54);
    const shown = rows.map((row) => [...row].map(() => "."));
    for (const sticker of stickers) {
      const { gridColumn, gridRow } = sticker.style;
      const colour = sticker.dataset.colour!;
      shown[Number(gridRow) - 1][Number(gridColumn) - 1] = colour;
      expect(getComputedStyle(sticker).backgroundColor).toBe(COLOURS[colour]);
    }
    expect(shown.map((row) => row.join(""))).toEqual(rows);
  }

  test("shows the right colour in each place after R", () => {
    show("simulated");
    click("Flat picture");
    click("R, right face clockwise");
    expectNet(AFTER_R);
  });

  test("shows the right colour in each place after a scramble", () => {
    show("connected");
    click("Flat picture");
    expectNet(AFTER_SCRAMBLE);
  });

  test("a picture that may be wrong has a dashed border, and a right one does not, in both views", () => {
    const lab = show("connected");
    const border = () => getComputedStyle(document.querySelector(".cube-3d, .cube-picture")!).borderTopStyle;
    expect(border()).not.toBe("dashed");
    withCube(lab, { sync: "lost", syncReason: "missing-moves" });
    expect(border()).toBe("dashed");
    click("Flat picture");
    expect(border()).toBe("dashed");
  });

  test.each<[ScenarioName, string]>([
    ["connected", "Live cube"],
    ["simulated", "Simulated cube: solved"],
    ["replay-playing", "Recorded cube"],
  ])("%s is captioned %s", (name, text) => {
    show(name);
    expect(document.querySelector("figcaption")!.firstChild?.textContent).toBe(text);
  });
});

describe("honest status", () => {
  test.each<[ScenarioName, string, string]>([
    ["connected", "good", "✓"],
    ["simulated", "good", "✓"],
    ["reading", "busy", "…"],
    ["connecting", "busy", "…"],
    ["moves-arriving", "busy", "…"],
    ["out-of-sync", "problem", "!"],
    ["unreadable", "problem", "!"],
    ["unanswered", "problem", "!"],
    ["disagreed", "problem", "!"],
    ["lost-connection", "problem", "!"],
    ["failed", "problem", "!"],
    ["empty", "idle", "○"],
    ["cancelled", "idle", "○"],
  ])("%s has the %s tone and the icon %s", (name, tone, icon) => {
    show(name);
    expect(header().dataset.tone).toBe(tone);
    expect(header().querySelector(".lab-icon")!.textContent).toBe(icon);
  });

  test("a disagreement stays in the header after the state is adopted and agrees again, until closed", () => {
    const lab = show("connected");
    expect(notice()).toBe("");
    withCube(lab, scenarios.disagreed.cube);
    expect(notice()).toContain("The cube disagreed with the app.");
    expect(status()).toContain("In sync again");
    expect(status()).not.toContain("Connected and in sync");
    withCube(lab, { syncReason: "snapshot", lastReportMatched: true, lastReport: { ...lab.getState().cube.lastReport! } });
    expect(notice()).toContain("The cube disagreed with the app.");
    openTab("Log");
    expect(notice()).toContain("The cube disagreed with the app.");
    click("Close tracking notice");
    expect(notice()).toBe("");
    expect(status()).toContain("Connected and in sync");
    withCube(lab, { syncReason: "snapshot-mismatch", lastReportMatched: false, discontinuities: 2 });
    expect(notice()).toContain("The cube disagreed with the app.");
  });

  test("a disagreement between two drawings is not missed", () => {
    const lab = show("connected");
    act(() => {
      lab.set({ cube: scenarios.disagreed.cube });
      lab.set({ cube: { ...scenarios.connected.cube, discontinuities: 1 } });
    });
    expect(notice()).toContain("The cube disagreed");
  });

  test.each<[SyncReason, string]>([
    ["missing-moves", "Tracking broke, so moves may be missing"],
    ["disconnected", "The cube reconnected, so moves may be missing"],
  ])("a break after %s says so", (syncReason, text) => {
    const lab = show("connected");
    withCube(lab, { sync: "lost", syncReason });
    withCube(lab, { sync: "synced", syncReason: "snapshot", lastReportMatched: null, discontinuities: 1 });
    expect(notice()).toContain(text);
    expect(notice()).not.toContain("disagreed");
    // Neither a tick nor a mismatch: the tracker had nothing to compare it with.
    expect(fact("Last report from cube")).toEqual(["Received. Not compared with our moves"]);
  });

  test("an old report that contradicts known moves is a disagreement, though nothing was adopted", () => {
    const lab = show("recording");
    withCube(lab, { sync: "lost", syncReason: "snapshot-mismatch", lastReportMatched: false });
    expect(status()).toContain("Out of sync: the cube disagrees");
    expect(notice()).toContain("The cube disagreed with the app during this recording");
    expect(fact("Last report from cube")).toEqual(["! Did not match our moves"]);
    expect(recordPanel().textContent).toContain("The cube disagreed with the app during this recording");
  });

  test("another cube starts without the old notice", () => {
    const lab = show("disagreed");
    act(() => lab.actions.startSimulatedCube());
    expect(notice()).toBe("");
  });

  test("during a recording it fills the header, counts breaks, cannot be closed and stays with the recording", () => {
    const lab = show("disagreed");
    click("Start recording");
    // What happened before belongs to no recording.
    expect(notice()).toBe("");
    expect(header().dataset.alarm).toBe("false");
    const lastReport = { ...lab.getState().cube.lastReport! };
    withCube(lab, { lastReport, discontinuities: 2 });
    expect(notice()).toContain("The cube disagreed with the app during this recording");
    expect(header().dataset.alarm).toBe("true");
    expect(queryButton("Close tracking notice")).toBeNull();
    withCube(lab, { lastReport: { ...lastReport }, discontinuities: 3 });
    expect(notice()).toContain("2 breaks so far");
    expect(recordPanel().textContent).toContain("The cube disagreed with the app during this recording");
    expect(fact("Breaks in tracking")).toContain("! 2");

    click("Stop recording");
    click("Close tracking notice");
    expect(notice()).toBe("");
    openTab("Record");
    click("Save file");
    expect(recordPanel().textContent).toContain("The cube disagreed with the app during this recording");
    click("New recording");
    click("Yes, it is there");
    expect(recordPanel().textContent).not.toContain("disagreed");
    click("Start recording");
    expect(recordPanel().textContent).not.toContain("disagreed");
    expect(fact("Breaks in tracking")).toContain("None");
  });

  test("going out of sync during a recording fills the header too", () => {
    show("recording-out-of-sync");
    expect(header().dataset.alarm).toBe("true");
    openTab("Record");
    expect(queryButton("Check cube")).toBeTruthy();
  });

  test("a first state that cannot be read does not look like progress", () => {
    const lab = show("unreadable");
    expect(status()).toContain("could not be read");
    expect(status()).toContain("disconnect and connect again");
    withCube(lab, { request: "waiting" });
    expect(status()).toContain("could not be read");
  });

  test("a mismatch, a match and an older match are told apart", () => {
    const lab = show("disagreed");
    expect(fact("Last report from cube")).toEqual(["! Did not match our moves"]);
    withCube(lab, { lastReportMatched: true, syncReason: "snapshot" });
    expect(fact("Last report from cube")).toEqual(["✓ Matched our moves"]);
    withCube(lab, { sync: "lost", syncReason: "missing-moves" });
    expect(fact("Last report from cube")).toEqual(["Matched, but that was before sync was lost"]);
  });

  test("a start or end that is not known gets no tick", () => {
    const { recording } = scenarios["recording-stopped"];
    show({ ...scenarios["recording-stopped"], recording: { ...recording, startState: null, endState: null } });
    expect(fact("Cube at start")).toEqual(["! Not known"]);
    expect(fact("Cube at end")).toEqual(["! Not known"]);
  });

  test("chips say what is simulated, not saved, or out of sync in a replay", () => {
    show("simulated");
    expect(chips()).toContain("Simulated cube");
    cleanup();
    show("recording-stopped");
    expect(chips()).toContain("! Recording not saved");
    cleanup();
    const lab = show("replay-playing");
    expect(chips()).toContain("✓ In sync");
    withCube(lab, { sync: "lost", syncReason: "missing-moves" });
    expect(chips()).toContain("! Out of sync");
    withCube(lab, { sync: "unknown", syncReason: null });
    expect(chips()).toContain("? State not known");
  });

  test("a move recovered late is marked in All events", () => {
    show("connected");
    click("All events");
    expect(screen.getAllByText("Move R' (recovered late)")).toHaveLength(1);
  });

  test("moves that arrive a moment late do not change the header", () => {
    vi.useFakeTimers();
    const lab = show("connected");
    const before = status();
    withCube(lab, { missedMoves: 1 });
    act(() => vi.advanceTimersByTime(400));
    expect(status()).toBe(before);
    act(() => vi.advanceTimersByTime(200));
    expect(status()).toContain("moves still arriving");
    withCube(lab, { missedMoves: 0 });
    expect(status()).toBe(before);
  });

  test("moves that stay away are called missing, without telling him to wait", () => {
    vi.useFakeTimers();
    const lab = show("connected");
    withCube(lab, { missedMoves: 1 });
    act(() => vi.advanceTimersByTime(MISSING_DELAY_MS));
    expect(status()).toContain("In sync, but a turn is missing");
    expect(status()).toContain("You can carry on");
    expect(status()).not.toMatch(/wait|arriving/i);
    withCube(lab, { missedMoves: 3 });
    expect(status()).toContain("In sync, but 3 turns are missing");
    withCube(lab, { missedMoves: 0 });
    expect(status()).toContain("Connected and in sync");
  });

  test("a cube that does not answer is not called in sync, and its picture may be wrong", () => {
    show("unanswered");
    expect(status()).not.toContain("in sync");
    expect(document.querySelector("figcaption")!.textContent).toContain("It may be wrong");
  });

  test("the start and end get a tick only if the cube confirmed them", () => {
    const lab = show("recording-stopping");
    expect(fact("Cube at end")).toEqual(["… Asking the cube"]);
    const { recording } = lab.getState();
    const accumulated = { ...recording.endState!, source: "accumulated" as const };
    const set = (changes: Partial<LabState["recording"]>) => act(() => lab.set({ recording: { ...recording, ...changes } }));
    set({ endChecked: false });
    expect(fact("Cube at end")).toEqual(["! Worked out from moves, not checked"]);
    set({ endChecked: false, endState: { ...accumulated, source: "device" } });
    expect(fact("Cube at end")).toEqual(["! Sent by the cube before, not checked again"]);
    set({ endChecked: true, endState: { ...accumulated, source: "device" }, startChecked: true, startState: accumulated });
    expect(fact("Cube at end")).toEqual(["✓ Sent by the cube"]);
    expect(fact("Cube at start")).toEqual(["✓ Checked with the cube"]);
    set({ startChecked: false, startState: accumulated });
    expect(fact("Cube at start")).toEqual(["! Worked out from moves, not checked"]);
  });

  test("no breaks are claimed only if the end is known", () => {
    show("recording-end-unknown");
    expect(fact("Cube at end")).toEqual(["! Not known"]);
    expect(fact("Breaks in tracking")).toContain("! Not known");
    cleanup();
    show("recording-stopping");
    expect(fact("Breaks in tracking")).toContain("None");
  });

  test("a sent file gets no tick, before or after someone has seen it", () => {
    show("recording-saved");
    expect(recordPanel().textContent).toContain("Sent to your downloads. Check that the file is there");
    expect(recordPanel().querySelector("p")!.textContent).not.toContain("✓");
    cleanup();
    show("recording-file-seen");
    expect(recordPanel().textContent).toContain("You said that the file is in your downloads");
    expect(recordPanel().querySelector("p")!.textContent).not.toContain("✓");
  });

  test("the gyro rate goes when samples stop", () => {
    vi.useFakeTimers();
    show("connected");
    expect(screen.getByTestId("gyro").textContent).toContain("About 50 samples a second");
    act(() => vi.advanceTimersByTime(1100));
    expect(screen.getByTestId("gyro").textContent).toContain("No new samples now");
    expect(screen.getByTestId("gyro").textContent).not.toContain("samples a second");
  });

  test("after leaving a replay of a lost connection, nothing is said to be lost", () => {
    const { log } = scenarios["lost-connection"];
    const { connection } = scenarios.empty;
    show({ ...scenarios.empty, connection, log });
    expect(status()).toContain("No cube connected");
  });

  test("a lost simulated cube offers only what keeps the recording", () => {
    show("recording-simulated-lost");
    expect(status()).toContain("Tap Stop recording and save it");
    expect(queryButton("Stop recording")).toBeTruthy();
    expect(queryButton("Connect cube")).toBeNull();
  });

  test("a sync reason the screens do not know yet still reads as out of sync", () => {
    const inputs = { ...statusInputs(scenarios["out-of-sync"]), reason: "something-new" as SyncReason };
    expect(describeStatus(inputs, false)).toMatchObject({ tone: "problem", title: "Out of sync" });
  });
});

describe("two taps in the same place", () => {
  // jsdom has no layout, so lay the visible buttons of the dock out in rows of equal parts.
  const WIDTH = 400;
  beforeEach(() => {
    vi.spyOn(HTMLButtonElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLButtonElement) {
      const row = [...this.parentElement!.children];
      const width = WIDTH / row.length;
      const y = this.closest(".lab-tabs") ? 860 : this.closest(".lab-actions") ? 800 : 0;
      return new DOMRect(row.indexOf(this) * width, y, width, 56);
    });
  });

  /** Taps whatever button is at a place, as a finger would. */
  function tapAt(x: number, y: number, at: number) {
    const target = [...document.querySelectorAll<HTMLButtonElement>(".lab-actions button, .lab-tabs button")].find((each) => {
      const { left, right, top, bottom } = each.getBoundingClientRect();
      return x >= left && x < right && y >= top && y < bottom;
    });
    if (!target) return;
    const event = new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1, clientX: x, clientY: y });
    Object.defineProperty(event, "timeStamp", { value: at });
    fireEvent(target, event);
  }
  const middle = (name: string) => {
    const { left, width, top } = button(name).getBoundingClientRect();
    return [left + width / 2, top + 20] as const;
  };

  test.each<[ScenarioName, "Cube" | "Record", string, string[]]>([
    ["empty", "Cube", "Connect cube", ["connect"]],
    ["empty", "Cube", "Use simulated cube", ["startSimulatedCube"]],
    ["connecting", "Cube", "Cancel", ["disconnect"]],
    ["connected", "Cube", "Start recording", ["startRecording"]],
    ["connected", "Cube", "Disconnect", ["disconnect"]],
    ["recording", "Cube", "Stop recording", ["stopRecording"]],
    ["recording", "Cube", "Disconnect", ["disconnect"]],
    ["recording-lost", "Cube", "Stop recording", ["stopRecording"]],
    ["recording-stopped", "Cube", "Save recording", []],
    ["out-of-sync", "Cube", "Start recording", []],
    ["connected", "Record", "Start recording", ["startRecording"]],
    ["recording", "Record", "Stop recording", ["stopRecording"]],
    ["recording", "Record", "Throw away", []],
    ["recording-stopped", "Record", "Save file", ["exportRecording"]],
    ["recording-stopped", "Record", "Throw away", []],
    // The first tap asks whether the file is there. No other tap in the same place answers.
    ["recording-saved", "Record", "New recording", []],
    ["recording-saved", "Record", "Throw away", []],
    ["recording-saved", "Cube", "Start recording", []],
    ["recording-file-seen", "Record", "New recording", ["discardRecording"]],
    ["recording-file-seen", "Record", "Throw away", ["discardRecording"]],
  ])("%s, %s: %s does only that", (name, tab, text, calls) => {
    const lab = show(name);
    openTab(tab);
    const [x, y] = middle(text);
    for (const at of [1000, 1120, 1300, 1700]) tapAt(x, y, at);
    expect(names(lab)).toEqual(calls);
  });

  test("throwing away does not start a new recording", () => {
    const lab = show("recording-stopped");
    openTab("Record");
    click("Throw away");
    const [x, y] = middle("Yes, throw away");
    tapAt(x, y, 1000);
    tapAt(x, y, 1120);
    expect(names(lab)).toEqual(["discardRecording"]);
  });

  test("a second tap that slips a little is still ignored", () => {
    const lab = show("connected");
    const { left, top } = button("Disconnect").getBoundingClientRect();
    tapAt(left + 2, top + 20, 1000);
    // Still on the old button's edge, but now over "Use simulated cube".
    tapAt(left - 10, top + 20, 1120);
    expect(names(lab)).toEqual(["disconnect"]);
  });

  test("Cancel works at once, because it is not where Connect cube was", () => {
    const lab = show("empty");
    tapAt(...middle("Connect cube"), 1000);
    tapAt(...middle("Cancel"), 1100);
    expect(names(lab)).toEqual(["connect", "disconnect"]);
  });

  test("the new button works after a moment", () => {
    const lab = show("connected");
    const place = middle("Start recording");
    tapAt(...place, 1000);
    tapAt(...place, 1000 + DOUBLE_TAP_MS);
    expect(names(lab)).toEqual(["startRecording", "stopRecording"]);
  });

  test("fast turns of the simulated cube all count, also on the next button", () => {
    const lab = show("simulated");
    const press = (name: string, at: number) => {
      const { left, top } = button(name).getBoundingClientRect();
      const event = new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1, clientX: left + 1, clientY: top + 5 });
      Object.defineProperty(event, "timeStamp", { value: at });
      fireEvent(button(name), event);
    };
    press("U, up face clockwise", 1000);
    press("U, up face clockwise", 1080);
    press("R, right face clockwise", 1160);
    expect(lab.calls).toEqual([
      ["turnSimulatedCube", "U"],
      ["turnSimulatedCube", "U"],
      ["turnSimulatedCube", "R"],
    ]);
  });
});

describe("several recordings in a row", () => {
  test("each keeps its own label, and the next starts empty", async () => {
    const lab = show("connected");
    openTab("Record");
    await userEvent.type(field("Label"), "test 1");
    click("Start recording");
    expect(lab.getState().recording.label).toBe("test 1");
    click("Stop recording");
    click("Save file");
    // Nothing to type in, so the next label cannot land on this recording.
    expect(within(recordPanel()).queryAllByRole("textbox")).toEqual([]);
    expect(within(recordPanel()).getByText("test 1")).toBeTruthy();
    click("New recording");
    click("Yes, it is there");
    for (const name of ["Label", "Moves you plan to do", "Notes"]) expect(field(name).value).toBe("");
    await userEvent.type(field("Label"), "test 2");
    click("Start recording");
    expect(lab.getState().recording).toMatchObject({ status: "recording", label: "test 2", notes: null });
  });

  test("changing a saved recording is a clear choice, and locks again once saved", async () => {
    const lab = show("recording-saved");
    openTab("Record");
    click("Edit saved details");
    expect(lab.getState().recording.exported).toBe(true);
    expect(recordPanel().textContent).toContain("You are changing the saved recording");
    await userEvent.type(field("Label"), "!");
    expect(lab.getState().recording).toMatchObject({ exported: false, label: "Synthetic: slow sexy move!" });
    click("Save file");
    expect(within(recordPanel()).queryAllByRole("textbox")).toEqual([]);
  });

  test("starting from the Cube screen after saving does not carry the label over", () => {
    const lab = show("recording-saved");
    click("Start recording");
    click("Yes, it is there");
    expect(lab.getState().recording).toMatchObject({ status: "recording", label: null });
  });
});

describe("recording while not in sync", () => {
  test.each<["Cube" | "Record", ScenarioName, string]>([
    ["Cube", "out-of-sync", "The cube is out of sync."],
    ["Record", "out-of-sync", "The cube is out of sync."],
    ["Record", "unreadable", "The cube's state is not known."],
  ])("%s, %s: warns, offers a check, and still allows it", (tab, name, text) => {
    const lab = show(name);
    openTab(tab);
    expect(recordPanel().textContent).toContain("not in sync");
    click("Start recording");
    expect(names(lab)).toEqual([]);
    expect(screen.getByRole("group", { name: /no known start/ }).textContent).toContain(text);
    click("Back");
    expect(names(lab)).toEqual([]);
    click("Start recording");
    click("Check cube first");
    expect(names(lab)).toEqual(["requestState"]);
    withCube(lab, { request: "unanswered" });
    expect(screen.getByRole("group", { name: /did not answer/ })).toBeTruthy();
    click("Record anyway");
    expect(names(lab)).toEqual(["requestState", "startRecording"]);
  });

  test("the question goes away once in sync, and does not come back by itself", () => {
    const lab = show("out-of-sync");
    click("Start recording");
    withCube(lab, { sync: "synced", syncReason: "snapshot" });
    expect(queryButton("Record anyway")).toBeNull();
    withCube(lab, { sync: "lost", syncReason: "missing-moves" });
    expect(queryButton("Record anyway")).toBeNull();
  });
});

describe("MAC address prompt", () => {
  test("the screen behind it cannot be used", () => {
    const lab = show("mac-prompt");
    const behind = document.querySelector(".lab-screen")!;
    expect(behind.hasAttribute("inert")).toBe(true);
    expect(behind.contains(screen.getByRole("dialog"))).toBe(false);
    act(() => lab.set({ macPrompt: null }));
    expect(behind.hasAttribute("inert")).toBe(false);
  });

  test("says to cancel first, how to find the address, and when it is remembered", () => {
    const lab = show("mac-prompt");
    const text = screen.getByRole("dialog").textContent!;
    expect(text).toContain("Tap Cancel first, find and copy the address, then connect again");
    expect(text).toContain("only after a connection succeeds");
    const steps = [...screen.getByRole("dialog").querySelectorAll("li")].map((step) => step.textContent);
    expect(steps[0]).toContain("Tap Cancel first");
    expect(steps.join(" ")).toMatch(/chrome:\/\/bluetooth-internals\/#devices.*GAN-SYNTHETIC.*Address column.*Connect cube/);
    // The steps are still there once cancelled.
    act(() => lab.set({ macPrompt: null, connection: scenarios.cancelled.connection }));
    expect(document.querySelector("[data-panel=cube]")!.textContent).toContain("chrome://bluetooth-internals/#devices");
  });

  test("a retry shows the last address, which can be cleared, and a new prompt is empty", async () => {
    const lab = show("mac-prompt");
    const input = () => screen.getByRole<HTMLInputElement>("textbox", { name: "MAC address" });
    await userEvent.type(input(), "AA:BB:CC:DD:EE:01{Enter}");
    act(() => lab.set({ macPrompt: null }));
    act(() => lab.set({ macPrompt: { deviceName: null, isRetry: true } }));
    expect(input().value).toBe("AA:BB:CC:DD:EE:01");
    fireEvent.click(screen.getByRole("button", { name: "Clear the address" }));
    expect(input().value).toBe("");
    expect(document.activeElement).toBe(input());
    // Forgotten once a cube is connected.
    act(() => lab.set({ macPrompt: null, connection: scenarios.connected.connection }));
    act(() => lab.set({ macPrompt: { deviceName: null, isRetry: true } }));
    expect(input().value).toBe("");
  });
});
