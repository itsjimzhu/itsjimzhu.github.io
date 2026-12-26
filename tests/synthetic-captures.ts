/**
 * Builds the captures in fixtures/synthetic/. Everything here is made up: it comes
 * from the simulated cube and a pretend clock, not from a real cube.
 */
import { captureState, Recorder } from "../src/capture/recorder";
import type { CaptureDetails, CaptureFile } from "../src/capture/types";
import type { QuarterTurn } from "../src/cube/moves";
import { applyMoves, loadCube, solvedState, toFacelets } from "../src/cube/state";
import { SimulatedCube, type SimulatedCubeOptions } from "../src/device/simulated";
import { startTracking, track } from "../src/device/tracker";
import { FakeClock } from "./fake-clock";

const cube = await loadCube();

interface Session {
  device: SimulatedCube;
  clock: FakeClock;
  /** Makes each turn, `gapMs` apart. */
  turns(moves: string, gapMs: number): void;
}

/** Connects a simulated cube, asks for its state and records what `act` does. */
export async function record(
  details: CaptureDetails,
  options: Partial<SimulatedCubeOptions>,
  act: (session: Session) => void | Promise<void>,
): Promise<CaptureFile> {
  const clock = new FakeClock(5000);
  const device = new SimulatedCube({ cube, clock, ...options });
  let tracking = startTracking(cube);
  let recorder: Recorder | null = null;
  device.subscribe((event) => {
    tracking = track(tracking, event);
    recorder?.add(event);
  });
  await device.connect();
  await device.send("requestFacelets");
  clock.advance(100);
  recorder = new Recorder({
    app: { version: "0.0.1", commit: null },
    startedAt: new Date("2026-01-31T09:30:00.000Z"),
    startedAtHostMs: clock.now(),
    device: device.info,
    startState: captureState(tracking),
    details,
  });
  await act({
    device,
    clock,
    turns(moves, gapMs) {
      for (const move of moves.split(" ")) {
        clock.advance(gapMs);
        device.turn(move as QuarterTurn);
      }
    },
  });
  clock.advance(200);
  recorder.stop(clock.now(), captureState(tracking));
  return recorder.capture();
}

const notes = "SYNTHETIC: made by the simulated cube, not recorded from a real one.";

export const syntheticCaptures: Record<string, () => Promise<CaptureFile>> = {
  "synthetic-moves": () =>
    record({ label: "Synthetic: four turns", expectedAlgorithm: "R U R' U'", notes }, { batteryPercent: 80 }, async (s) => {
      await s.device.send("requestBattery");
      s.turns("R U R' U'", 150);
      await s.device.send("requestFacelets");
    }),

  "synthetic-lost-moves": () =>
    record(
      { label: "Synthetic: lost moves and a lost connection", expectedAlgorithm: null, notes },
      { facelets: toFacelets(applyMoves(solvedState(cube), ["F", "R2", "D'"])) },
      async (s) => {
        s.turns("R U", 120);
        s.device.loseNextMoves(2);
        s.turns("F L D", 120);
        await s.device.send("requestFacelets");
        s.device.loseConnection();
        s.turns("B", 400);
        await s.device.connect();
        await s.device.send("requestFacelets");
        s.turns("R' U'", 120);
      },
    ),

  "synthetic-gyro": () =>
    record({ label: "Synthetic: turns with gyro", expectedAlgorithm: "R L'", notes }, { gyro: { intervalMs: 20 } }, (s) => {
      s.turns("R L'", 130);
    }),
};
