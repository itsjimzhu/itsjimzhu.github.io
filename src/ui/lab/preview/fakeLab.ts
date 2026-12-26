/**
 * A made-up `LabController` for tests and screenshots. It must never reach the real
 * app: only tests and this folder may import it.
 */
import type { LabActions, LabController, LabState } from "../../../app/types";
import type { QuarterTurn } from "../../../cube/moves";

export type Call = [name: keyof LabActions, ...args: unknown[]];

export interface FakeLab extends LabController {
  /** Every action called, in order. */
  readonly calls: Call[];
  /** Replaces whole parts of the state and tells the screens. */
  set(changes: Partial<LabState>): void;
}

export interface FakeOptions {
  /** Works out the stickers after a turn. Without it, turning does nothing. */
  turn?: (facelets: string, move: QuarterTurn) => string;
}

/** Only typing, turning and closing a message change the state. The rest is just noted. */
export function createFakeLab(initial: LabState, { turn }: FakeOptions = {}): FakeLab {
  let state = initial;
  const calls: Call[] = [];
  const listeners = new Set<() => void>();
  const set = (changes: Partial<LabState>) => {
    state = { ...state, ...changes };
    for (const listener of listeners) listener();
  };
  const note =
    <Name extends keyof LabActions>(name: Name) =>
    (...args: Parameters<LabActions[Name]>) =>
      void calls.push([name, ...args]);

  const actions: LabActions = {
    connect: note("connect"),
    disconnect: note("disconnect"),
    requestState: note("requestState"),
    submitMac: note("submitMac"),
    cancelMac: note("cancelMac"),
    startSimulatedCube: note("startSimulatedCube"),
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
    startRecording: note("startRecording"),
    stopRecording: note("stopRecording"),
    editRecording(details) {
      calls.push(["editRecording", details]);
      set({ recording: { ...state.recording, ...details } });
    },
    exportRecording: note("exportRecording"),
    discardRecording: note("discardRecording"),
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
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}
