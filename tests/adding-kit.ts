/** The page for adding an algorithm, with the real Lab controller and database, a made-up cube and pretend time. All synthetic. */
import { expect } from "vitest";
import type { Hold } from "../src/algs/hold";
import { Adding } from "../src/app/adding/controller";
import type { ResultView, Stage } from "../src/app/addingTypes";
import { PAUSE_MS } from "../src/app/lab";
import type { QuarterTurn } from "../src/cube/moves";
import { listAlgorithms } from "../src/storage/algorithms";
import { DEFAULT_SETTINGS, saveSettings } from "../src/storage/settings";
import { FakeStorage } from "./fake-browser";
import { ANSWER_MS, AnsweringCube, cube, setUp } from "./lab-kit";
import { ALGS, settle } from "./practice-kit";
import { freshBrowser, open } from "./storage-helpers";
import { turnsOf } from "./training-helpers";

export const HOLD: Hold = { top: "U", front: "L" };
const names = [...ALGS.keys()];
export const CORNER = names.filter((name) => name.startsWith("UFR>"))[5];
export const EDGE = names.filter((name) => name.startsWith("UF>"))[7];

interface KitOptions {
  connect?: boolean;
  wanted?: string | null;
  prepare?: (db: IDBDatabase) => Promise<unknown>;
}

export async function addingKit({ connect = true, wanted = null, prepare }: KitOptions = {}) {
  freshBrowser();
  const db = await open("adding");
  await saveSettings(db, { hold: HOLD }, DEFAULT_SETTINGS);
  await prepare?.(db);
  const cubes: AnsweringCube[] = [];
  const kit = setUp({ createBluetoothCube: () => (cubes.push(new AnsweringCube(kit.clock)), cubes.at(-1)!) });
  const { clock, lab } = kit;
  const storage = new FakeStorage();
  const connectCube = () => {
    kit.actions.connect();
    cubes.at(-1)!.succeed();
    clock.advance(ANSWER_MS);
    expect(kit.state().cube.sync).toBe("synced");
  };
  if (connect) connectCube();
  const adding = new Adding({ db, cube, lab, clock, wanted, storage: () => storage, askToKeepData: async () => true });
  adding.actions.refresh();
  await settle();
  const page = {
    ...kit, db, cubes, adding, pageStorage: storage,
    get device() {
      return cubes.at(-1)!;
    },
    get view() {
      return adding.getState();
    },
    /** The stage, which must have this name. */
    stage<N extends Stage["name"]>(name: N): Extract<Stage, { name: N }> {
      const { stage } = adding.getState();
      expect(stage.name).toBe(name);
      return stage as Extract<Stage, { name: N }>;
    },
    get phase(): string {
      return page.stage("doing").phase;
    },
    get result(): ResultView {
      return page.stage("result").result;
    },
    turn(moves: readonly QuarterTurn[], gap = 60) {
      for (const move of moves) {
        clock.advance(gap);
        page.device.turn(move);
      }
    },
    turnsFor: (name: string) => turnsOf(ALGS.get(name)!, HOLD),
    /** Starts, and waits for the word to go. */
    go() {
      adding.actions.start();
      clock.advance(200);
      expect(page.phase).toBe("go");
    },
    async finish() {
      adding.actions.done();
      clock.advance(500);
      // Looking for notation takes as many rounds as it needs.
      for (let i = 0; i < 50; i++) {
        await settle();
        const { stage } = adding.getState();
        if (stage.name !== "result" || stage.result.notations || stage.result.same) break;
      }
    },
    async take(moves: readonly QuarterTurn[]) {
      page.go();
      page.turn(moves);
      await page.finish();
    },
    async save() {
      adding.actions.save();
      await settle();
    },
    settle: () => settle(),
    saved: () => listAlgorithms(db),
    sleep(meanwhile = () => {}) {
      lab.setHidden(true);
      meanwhile();
      clock.stall(PAUSE_MS + 1000);
      lab.setHidden(false);
    },
    /** Another cube object, by way of the simulated one. */
    replace() {
      kit.actions.startSimulatedCube();
      kit.actions.disconnect();
      lab.leavePage();
      connectCube();
    },
    /** Loses a turn, and says whether the regular checks notice, as they do unless they are paused. */
    checksRun() {
      if (page.device.status !== "connected") connectCube();
      page.device.turn("D", { lose: true });
      clock.advance(10_000);
      const { current, sync } = kit.state().cube;
      return sync === "synced" && current!.facelets === page.device.facelets;
    },
  };
  return page;
}
export type AddingKit = Awaited<ReturnType<typeof addingKit>>;
