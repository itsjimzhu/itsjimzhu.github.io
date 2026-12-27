// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, test } from "vitest";
import type { LabActions, LabState } from "../src/app/types";
import { REPLAY_SPEEDS } from "../src/capture/types";
import { FACES } from "../src/cube/moves";
import { Lab } from "../src/ui/lab/Lab";
import { createFakeHold } from "../src/ui/lab/preview/fakeHold";
import { createFakeLab, FAKE_ADDRESS, type FakeLab } from "../src/ui/lab/preview/fakeLab";
import { emptyState, gyroSample, scenarios, turnFacelets, type ScenarioName } from "../src/ui/lab/preview/scenarios";

afterEach(() => {
  cleanup();
  localStorage.clear();
});

const covered = new Set<string>();

/** Styles are not loaded here, so every section counts as visible, whichever is open. */
function show(state: ScenarioName | LabState): FakeLab {
  const lab = createFakeLab(typeof state === "string" ? scenarios[state] : state, { turn: turnFacelets });
  render(<Lab lab={lab} holding={createFakeHold()} />);
  return lab;
}

const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>("button", { name });
const noButton = (name: string | RegExp) => expect(screen.queryByRole("button", { name })).toBeNull();
const tap = (name: string | RegExp) => userEvent.click(button(name));
const open = (tab: "Cube" | "Log" | "Record" | "Replay") =>
  userEvent.click(within(screen.getByRole("navigation", { name: "Lab sections" })).getByRole("button", { name: tab }));
const caption = () => document.querySelector("figcaption")!.textContent;
const status = () => screen.getByRole("status", { name: "Cube status" }).textContent;

/** Checks the calls so far, then forgets them. */
function expectCalls(lab: FakeLab, ...calls: FakeLab["calls"]) {
  expect(lab.calls).toEqual(calls);
  for (const [name] of calls) covered.add(name);
  lab.calls.length = 0;
}

describe("states say what is going on and what to do next", () => {
  test.each<[ScenarioName, string, string]>([
    ["empty", "No cube connected", "tap Connect cube"],
    ["connecting", "Connecting", "turn a face to wake it"],
    ["reading", "Connected, reading the cube", "Hold the cube still"],
    ["connected", "Connected and in sync", "Turn the cube"],
    ["moves-arriving", "In sync, moves still arriving", "Wait a moment"],
    ["out-of-sync", "Out of sync: moves may be missing", "Stop turning, then tap Check cube"],
    ["unanswered", "The cube is not answering", "disconnect and connect again"],
    ["lost-connection", "Connection lost", "then tap Connect cube"],
    ["failed", "Could not connect", "then tap Connect cube"],
    ["cancelled", "Connecting cancelled", "Tap Connect cube to try again"],
    ["recording-lost", "Connection lost", "The recording is still running"],
    ["replay-paused", "Replay ready", "Tap Play"],
    ["replay-playing", "Playing a recording", "not a live cube"],
    ["replay-finished", "Replay finished", "Tap Play again"],
  ])("%s", (name, title, next) => {
    show(name);
    expect(status()).toContain(title);
    expect(status()).toContain(next);
  });

  test("a status change happens inside the same live region, so it is announced", () => {
    const lab = show("connected");
    const region = screen.getByRole("status", { name: "Cube status" });
    act(() => lab.set({ cube: scenarios["out-of-sync"].cube }));
    expect(screen.getByRole("status", { name: "Cube status" })).toBe(region);
    expect(region.textContent).toContain("Out of sync");
  });

  test("a cube that cannot be asked for its state is never told to be checked", () => {
    const { connection } = scenarios["out-of-sync"];
    const info = connection.info!;
    const commands = { ...info.capabilities.commands, requestFacelets: false };
    show({
      ...scenarios["out-of-sync"],
      connection: { ...connection, info: { ...info, capabilities: { ...info.capabilities, commands } } },
    });
    expect(status()).toContain("cannot be asked");
    noButton("Check cube");
  });

  test("connection progress is shown only while connecting", () => {
    const lab = show("connecting");
    expect(screen.getByText("Reading the cube's address")).toBeTruthy();
    act(() => lab.set({ connection: { ...scenarios.connected.connection, progress: "Reading the cube's address" } }));
    expect(screen.queryByText("Reading the cube's address")).toBeNull();
  });
});

describe("cube", () => {
  test("shows the stickers, last move, tracking, battery and name", () => {
    show("connected");
    const net = screen.getByRole("img", { name: /^Cube stickers\. Up: / });
    expect(net.querySelectorAll("[data-colour]")).toHaveLength(54);
    expect(net.textContent).toBe("");
    expect(caption()).toBe("Live cubeIts position is approximate. To put it right, hold your cube with white on top and green in front and tap Reset.");
    expect(screen.getByText("Last move").nextSibling?.textContent).toBe("U'");
    expect(screen.getByText("Moves missing now").nextSibling?.textContent).toBe("0");
    expect(screen.getByText("Breaks in tracking").nextSibling?.textContent).toBe("0");
    expect(screen.getByText("✓ Matched our moves")).toBeTruthy();
    expect(screen.getByText("Battery 82%")).toBeTruthy();
    expect(screen.getByText("GAN-SYNTHETIC")).toBeTruthy();
  });

  test("the flat picture puts each sticker where cube/facelets.ts draws it", async () => {
    // Each facelet index in its place, as in the drawing there.
    const drawing = [
      [, , , 0, 1, 2],
      [, , , 3, 4, 5],
      [, , , 6, 7, 8],
      [36, 37, 38, 18, 19, 20, 9, 10, 11, 45, 46, 47],
      [39, 40, 41, 21, 22, 23, 12, 13, 14, 48, 49, 50],
      [42, 43, 44, 24, 25, 26, 15, 16, 17, 51, 52, 53],
      [, , , 27, 28, 29],
      [, , , 30, 31, 32],
      [, , , 33, 34, 35],
    ];
    show("connected");
    await tap("Flat picture");
    const stickers = [...screen.getByRole("img", { name: /^Cube stickers/ }).children] as HTMLElement[];
    drawing.forEach((line, row) =>
      line.forEach((index, column) => {
        if (index === undefined) return;
        expect([stickers[index].style.gridColumn, stickers[index].style.gridRow]).toEqual([`${column + 1}`, `${row + 1}`]);
      }),
    );
  });

  test("an untrusted or missing state is marked in words", () => {
    const lab = show("out-of-sync");
    expect(caption()).toContain("! Last known state. It may be wrong.");
    act(() => lab.set({ cube: emptyState.cube }));
    expect(screen.getByText("No cube state yet")).toBeTruthy();
    expect(screen.getByRole("img", { name: "Blank cube, white on top and green in front" })).toBeTruthy();
  });

  test("a low battery is marked in words", () => {
    show({ ...scenarios.connected, batteryPercent: 15 });
    expect(screen.getByText("! Battery low: 15%")).toBeTruthy();
  });

  test("gyro samples change only the gyro readout and how the cube is turned, even when every slice is copied", async () => {
    let reads = 0;
    // The log panel reads every `type` when it renders, and each row reads its time.
    const events = scenarios.recording.log.events.map((event) =>
      Object.defineProperties({ ...event }, {
        type: { get: () => (reads++, event.type), enumerable: true },
        hostReceivedMs: { get: () => (reads++, event.hostReceivedMs), enumerable: true },
      }),
    );
    const lab = show({ ...scenarios.recording, log: { events, gyro: [] } });
    expect(reads).toBeGreaterThan(0);
    reads = 0;
    const changed = new Set<Element | null>();
    const observer = new MutationObserver((records) =>
      records.forEach(({ target }) => changed.add(target instanceof Element ? target : target.parentElement)),
    );
    observer.observe(document.body, { childList: true, characterData: true, attributes: true, subtree: true });

    for (let i = 0; i < 100; i++) {
      const now = lab.getState();
      const gyro = gyroSample(100 + i);
      act(() =>
        lab.set({
          gyro,
          connection: { ...now.connection },
          cube: { ...now.cube },
          log: { events: [...now.log.events], gyro: [...now.log.gyro, gyro] },
        }),
      );
    }
    await waitFor(() => expect(changed.size).toBeGreaterThan(0));
    observer.disconnect();
    const readout = screen.getByTestId("gyro");
    const cube = document.querySelector(".cube-3d-cube");
    expect([...changed].filter((element) => !readout.contains(element) && element !== cube)).toEqual([]);
    expect(reads).toBe(0);
  });
});

describe("log", () => {
  test("lists moves newest first, and marks a time nobody reported", () => {
    show("connected");
    const rows = within(screen.getByRole("table")).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(14);
    expect(rows[0].textContent).toMatch(/^U'/);
    expect(rows.filter((row) => row.textContent?.includes("late")).map((row) => row.textContent)).toEqual([
      "R' late3none22.890",
    ]);
  });

  test("lists all events on request", async () => {
    show("lost-connection");
    await tap("All events");
    const items = within(screen.getByRole("region", { name: /All events/ })).getAllByRole("listitem");
    expect(items[0].textContent).toContain("Connection lost");
    expect(items[1].textContent).toContain("Battery 82%");
    expect(items[2].textContent).toContain("State sent by the cube");
  });

  test("events from two cubes with the same numbers are both kept", () => {
    const { events, gyro } = scenarios.connected.log;
    show({ ...scenarios.connected, log: { events: [...events, ...events.map((event) => ({ ...event }))], gyro } });
    expect(within(screen.getByRole("table")).getAllByRole("row")).toHaveLength(29);
  });
});

describe("actions", () => {
  test("connect, and use a simulated cube", async () => {
    const lab = show("failed");
    await tap("Connect cube");
    expect(screen.queryByText("The cube did not answer in time.")).toBeNull();
    await tap("Cancel");
    expect(status()).toContain("Connecting cancelled");
    expectCalls(lab, ["connect"], ["disconnect"]);
    await tap("Use simulated cube");
    expectCalls(lab, ["startSimulatedCube"]);
  });

  test("connect is called inside the click, as the Bluetooth chooser needs", () => {
    const lab = show("empty");
    fireEvent.click(button("Connect cube"));
    expectCalls(lab, ["connect"]);
  });

  test("cancel a connection attempt", async () => {
    const lab = show("connecting");
    await tap("Cancel");
    expectCalls(lab, ["disconnect"]);
  });

  test("check the cube, record and disconnect", async () => {
    const lab = show("connected");
    await tap("Check cube");
    expect(button("Checking…").getAttribute("aria-busy")).toBe("true");
    await tap("Start recording");
    await tap("Disconnect");
    expectCalls(lab, ["requestState"], ["startRecording"], ["disconnect"]);
  });

  test("all 12 turns of the simulated cube, which the picture follows", async () => {
    const lab = show("simulated");
    expect(screen.getByText("Simulated cube: solved")).toBeTruthy();
    const turns = within(screen.getByRole("group", { name: "Turn the simulated cube" })).getAllByRole("button");
    for (const turn of turns) await userEvent.click(turn);
    expectCalls(
      lab,
      ...FACES.map((face): FakeLab["calls"][number] => ["turnSimulatedCube", face]),
      ...FACES.map((face): FakeLab["calls"][number] => ["turnSimulatedCube", `${face}'`]),
    );
    expect(caption()).toBe("Simulated cubeShown with white on top and green in front.");
    expect(screen.getByText("Last move").nextSibling?.textContent).toBe("B'");
    expect(button("U', up face anticlockwise")).toBeTruthy();
  });

  test("a real cube has no turn buttons", () => {
    show("connected");
    expect(screen.queryByRole("group", { name: "Turn the simulated cube" })).toBeNull();
  });

  test("answer or cancel the MAC prompt", async () => {
    const lab = show("mac-prompt");
    const dialog = screen.getByRole("dialog", { name: "Enter the cube's MAC address" });
    const input = within(dialog).getByRole("textbox", { name: "MAC address" });
    expect(document.activeElement).toBe(input);
    await userEvent.type(input, " aa:bb:cc:dd:ee:ff {Enter}");
    await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await userEvent.type(input, "{Escape}");
    expectCalls(lab, ["submitMac", "aa:bb:cc:dd:ee:ff"], ["cancelMac"], ["cancelMac"]);
  });

  test("a saved address fills in the prompt, and can be forgotten", async () => {
    const lab = show({ ...scenarios["mac-prompt"], macRemembered: true });
    expect(within(screen.getByRole("dialog")).getByRole<HTMLInputElement>("textbox").value).toBe(FAKE_ADDRESS);
    act(() => lab.set({ macPrompt: null, connection: scenarios.failed.connection }));
    await tap("Forget the address");
    expectCalls(lab, ["forgetMac"]);
    expect(screen.queryByText("Saved MAC address")).toBeNull();
  });

  test("without Web Bluetooth it says what works, and offers the rest", async () => {
    const lab = show("no-bluetooth");
    expect(status()).toContain("This browser cannot connect to a cube");
    expect(status()).toContain("Chrome on Android or Windows");
    noButton("Connect cube");
    expect(screen.queryByText("Find your cube's MAC address")).toBeNull();
    expect(button("Load a recording")).toBeTruthy();
    await tap("Use simulated cube");
    expectCalls(lab, ["startSimulatedCube"]);
  });

  test("a bad address keeps what was typed and explains inside the prompt", async () => {
    const lab = show("mac-prompt");
    const dialog = screen.getByRole("dialog");
    const input = within(dialog).getByRole<HTMLInputElement>("textbox");
    await userEvent.type(input, "AA:BB");
    act(() => lab.set({ macPrompt: { ...lab.getState().macPrompt!, isRetry: true }, message: scenarios["mac-retry"].message }));
    expect(input.value).toBe("AA:BB");
    expect(within(dialog).getByRole("alert").textContent).toContain("not a MAC address");
    expect(dialog.textContent).toContain("The last address may be wrong");
  });

  test("type recording details, even if the controller answers late", async () => {
    const lab = show("connected");
    const note = lab.actions.editRecording;
    const waiting: (() => void)[] = [];
    lab.actions.editRecording = (details) => void waiting.push(() => note(details));
    const label = screen.getByRole<HTMLInputElement>("textbox", { name: "Label" });
    await userEvent.type(label, "abc");
    expect(label.value).toBe("abc");
    act(() => waiting.forEach((answer) => answer()));
    await userEvent.tab();
    expect(label.value).toBe("abc");
    expectCalls(lab, ["editRecording", { label: "a" }], ["editRecording", { label: "ab" }], ["editRecording", { label: "abc" }]);
    lab.actions.editRecording = note;

    fireEvent.change(screen.getByRole("textbox", { name: "Moves you plan to do" }), { target: { value: "R U" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Notes" }), { target: { value: "odd" } });
    fireEvent.change(label, { target: { value: "" } });
    expectCalls(
      lab,
      ["editRecording", { expectedAlgorithm: "R U" }],
      ["editRecording", { notes: "odd" }],
      ["editRecording", { label: null }],
    );
  });

  test("stop and save a recording", async () => {
    const lab = show("recording");
    expect(screen.getByText("● Recording 1:14")).toBeTruthy();
    await tap("Stop recording");
    expectCalls(lab, ["stopRecording"]);
    expect(screen.getByRole("status", { name: "Recording status" }).textContent).toContain("not saved yet");
    await tap("Save recording");
    await tap("Save file");
    await tap("Save again");
    expectCalls(lab, ["exportRecording"], ["exportRecording"]);
    await tap("Throw away");
    expect(document.activeElement).toBe(button("Yes, it is there"));
    await tap("Back");
    expectCalls(lab);
    await tap("New recording");
    await tap("No, save again");
    expectCalls(lab, ["exportRecording"]);
    await tap("New recording");
    await tap("Yes, it is there");
    expectCalls(lab, ["confirmFile"], ["discardRecording"]);
    expect(lab.getState().recording.status).toBe("none");
  });

  test.each<ScenarioName>(["recording", "recording-stopped"])("%s: asks before throwing it away", async (name) => {
    const lab = show(name);
    await open("Record");
    await tap("Throw away");
    expect(document.activeElement).toBe(button("Keep it"));
    await tap("Keep it");
    expectCalls(lab);
    await tap("Throw away");
    await tap("Yes, throw away");
    expectCalls(lab, ["discardRecording"]);
  });

  test("recording needs a live cube", async () => {
    show("empty");
    await open("Record");
    expect(button("Start recording").disabled).toBe(true);
    expect(screen.getByText("Connect a cube before you record.")).toBeTruthy();
  });

  test("load a recording, and the same file again", async () => {
    const lab = show("connected");
    await open("Replay");
    expect(screen.getByText("! Loading one disconnects your cube.")).toBeTruthy();
    expect(button("Load a recording")).toBeTruthy();
    const input = screen.getByLabelText<HTMLInputElement>("Recording file");
    const file = new File(["{}"], "synthetic.json", { type: "application/json" });
    await userEvent.upload(input, file);
    await userEvent.upload(input, file);
    expectCalls(lab, ["loadReplay", file], ["loadReplay", file]);
  });

  test("play, pause, restart, change speed and leave a replay", async () => {
    const lab = show("replay-paused");
    await open("Replay");
    await tap("Play");
    act(() => lab.set({ replay: scenarios["replay-playing"].replay }));
    expect(screen.getByText("0:30 of 1:14")).toBeTruthy();
    expect(button("2×").getAttribute("aria-pressed")).toBe("true");
    await tap("Pause");
    for (const speed of REPLAY_SPEEDS) await tap(`${speed}×`);
    act(() => lab.set({ replay: scenarios["replay-finished"].replay }));
    await tap("Play again");
    await tap("Restart");
    await tap("Leave");
    expectCalls(
      lab,
      ["playReplay"],
      ["pauseReplay"],
      ...REPLAY_SPEEDS.map((speed): FakeLab["calls"][number] => ["setReplaySpeed", speed]),
      ["playReplay"],
      ["restartReplay"],
      ["disconnect"],
    );
  });

  test("messages are announced again when repeated, and can be closed", async () => {
    const lab = show("failed");
    const alert = screen.getByRole("alert", { name: "Problem" });
    const first = alert.firstElementChild;
    expect(alert.textContent).toBe("The cube did not answer in time.");
    act(() => lab.set({ message: { ...lab.getState().message!, id: 99 } }));
    expect(alert.firstElementChild).not.toBe(first);
    await tap("Close message");
    expect(alert.textContent).toBe("");
    expectCalls(lab, ["dismissMessage"]);
    act(() => lab.set({ message: { id: 100, kind: "info", text: "Saved." } }));
    expect(screen.getByRole("status", { name: "Message" }).textContent).toBe("Saved.");
  });

  test("every action in LabActions was called by a test above", () => {
    const all = Object.keys(createFakeLab(emptyState).actions) as (keyof LabActions)[];
    expect(all.filter((name) => !covered.has(name))).toEqual([]);
  });
});

test("every scenario gives every control a name", () => {
  for (const name of Object.keys(scenarios) as ScenarioName[]) {
    show(name);
    for (const role of ["button", "textbox", "progressbar", "img"] as const) {
      const all = screen.queryAllByRole(role);
      expect(screen.queryAllByRole(role, { name: /\S/ })).toHaveLength(all.length);
    }
    cleanup();
  }
});

test("only the preview folder uses the fake, so it cannot reach the real app", () => {
  const sources = import.meta.glob<string>(["../src/**/*.{ts,tsx}", "!../src/ui/lab/preview/**"], {
    query: "?raw",
    import: "default",
    eager: true,
  });
  expect(Object.keys(sources).length).toBeGreaterThan(15);
  const users = Object.entries(sources).filter(([, source]) => /["'][^"']*(\/preview\/|fakeLab)[^"']*["']/.test(source));
  expect(users.map(([path]) => path)).toEqual([]);
});
