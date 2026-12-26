/**
 * A made-up `LabController` for tests and screenshots. It must never reach the real
 * app: only tests and this folder may import it.
 */
import type { LabActions, LabController, LabState } from "../../../app/types";
import type { QuarterTurn } from "../../../cube/moves";
import { emptyState, scenarios, SENT } from "./scenarios";

export type Call = [name: keyof LabActions, ...args: unknown[]];

export interface FakeLab extends LabController {
  /** Every action called, in order. */
  readonly calls: Call[];
  /** Replaces whole parts of the state and tells the screens. */
  set(changes: Partial<LabState>): void;
}

/** Synthetic. */
export const FAKE_ADDRESS = "AA:BB:CC:DD:EE:02";

export interface FakeOptions {
  /** Works out the stickers after a turn. Without it, turning does nothing. */
  turn?: (facelets: string, move: QuarterTurn) => string;
}

/**
 * Follows src/app/types.ts for connecting, the simulated cube, asking for the state,
 * recording and messages. The MAC prompt and replays are only noted.
 */
export function createFakeLab(initial: LabState, { turn }: FakeOptions = {}): FakeLab {
  let state = initial;
  const calls: Call[] = [];
  const listeners = new Set<() => void>();
  const set = (changes: Partial<LabState>) => {
    state = { ...state, ...changes };
    const { recording, cube } = state;
    if (recording.status === "recording" && changes.cube) {
      const discontinuities = cube.discontinuities - breaksAtStart;
      if (discontinuities !== recording.discontinuities) state = { ...state, recording: { ...recording, discontinuities } };
    }
    for (const listener of listeners) listener();
  };
  const note =
    <Name extends keyof LabActions>(name: Name) =>
    (...args: Parameters<LabActions[Name]>) =>
      void calls.push([name, ...args]);

  let nextMessage = 1000;
  const say = (kind: "info" | "problem", text: string) => set({ message: { id: nextMessage++, kind, text } });
  const record = (changes: Partial<LabState["recording"]>) => set({ recording: { ...state.recording, ...changes } });
  const knownState = () => (state.cube.sync === "synced" ? state.cube.current : null);
  let breaksAtStart = state.cube.discontinuities - state.recording.discontinuities;
  let clock: ReturnType<typeof setInterval> | undefined;

  const actions: LabActions = {
    connect() {
      calls.push(["connect"]);
      if (state.connection.status !== "disconnected") return;
      set({ connection: scenarios.connecting.connection, message: null });
    },
    disconnect() {
      calls.push(["disconnect"]);
      const { connection, cube } = state;
      if (connection.kind === "replay") {
        const { cube, log, gyro, batteryPercent, replay } = emptyState;
        return set({ connection: emptyState.connection, cube, log, gyro, batteryPercent, replay });
      }
      if (connection.status === "disconnected") return;
      const endReason = connection.status === "connecting" ? "cancelled" : "requested";
      set({
        connection: { ...connection, status: "disconnected", info: null, progress: null, endReason },
        cube: { ...cube, sync: cube.current ? "lost" : "unknown", syncReason: "disconnected", missedMoves: null, request: "idle" },
      });
    },
    requestState() {
      calls.push(["requestState"]);
      if (state.connection.status === "connected") set({ cube: { ...state.cube, request: "waiting" } });
    },
    submitMac: note("submitMac"),
    cancelMac: note("cancelMac"),
    forgetMac() {
      calls.push(["forgetMac"]);
      set({ macRemembered: false });
    },
    startSimulatedCube() {
      calls.push(["startSimulatedCube"]);
      const { recording } = state;
      set({ ...scenarios.simulated, recording: recording.status === "recording" ? { ...recording, status: "stopped" } : recording });
    },
    turnSimulatedCube(move) {
      calls.push(["turnSimulatedCube", move]);
      const { current } = state.cube;
      if (!turn || !current) return;
      const seq = (state.log.events.at(-1)?.seq ?? -1) + 1;
      const deviceSerial = ((current.deviceSerial ?? 0) + 1) & 255;
      const now = performance.now();
      const event = { type: "move", seq, hostReceivedMs: now, deviceMs: now, move, hostMoveMs: now, deviceSerial } as const;
      set({
        cube: {
          ...state.cube,
          current: { facelets: turn(current.facelets, move), source: "accumulated", deviceSerial },
          lastMove: event,
          moveCount: state.cube.moveCount + 1,
        },
        log: { ...state.log, events: [...state.log.events, event] },
      });
    },
    startRecording() {
      calls.push(["startRecording"]);
      const { connection, recording, cube } = state;
      if (connection.status !== "connected" || connection.kind === "replay") return say("problem", "Connect a cube first.");
      if (recording.status === "recording") return;
      if (recording.status === "stopped" && !recording.exported) {
        return say("problem", "Save or throw away the last recording first.");
      }
      if (recording.exported && !recording.fileSeen) return say("problem", "Check that the last file is in your downloads first.");
      const { label, expectedAlgorithm, notes } = recording.exported ? emptyState.recording : recording;
      breaksAtStart = cube.discontinuities;
      set({
        recording: { ...emptyState.recording, label, expectedAlgorithm, notes, status: "recording", startState: knownState(), startChecked: true },
        message: null,
      });
      const start = performance.now();
      clearInterval(clock);
      clock = setInterval(() => {
        if (state.recording.status !== "recording") return clearInterval(clock);
        record({ durationMs: performance.now() - start });
      }, 1000);
    },
    stopRecording() {
      calls.push(["stopRecording"]);
      if (state.recording.status === "recording") record({ status: "stopped", endState: knownState(), endChecked: true });
    },
    editRecording(details) {
      calls.push(["editRecording", details]);
      record({ ...details, exported: false, fileSeen: false });
    },
    exportRecording() {
      calls.push(["exportRecording"]);
      if (state.recording.status !== "stopped") return;
      record({ exported: true, fileSeen: false });
      say("info", SENT);
    },
    confirmFile() {
      calls.push(["confirmFile"]);
      if (state.recording.exported) record({ fileSeen: true });
    },
    discardRecording() {
      calls.push(["discardRecording"]);
      set({ recording: emptyState.recording, message: null });
    },
    loadReplay: note("loadReplay"),
    playReplay: note("playReplay"),
    pauseReplay: note("pauseReplay"),
    restartReplay: note("restartReplay"),
    setReplaySpeed: note("setReplaySpeed"),
    dismissMessage() {
      calls.push(["dismissMessage"]);
      set({ message: null });
    },
  };

  return {
    calls,
    set,
    actions,
    rememberedMac: () => (state.macRemembered ? FAKE_ADDRESS : null),
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}
