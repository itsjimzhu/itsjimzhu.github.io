/** The practice page's controller with the real Lab controller and database, a made-up cube and pretend time. All synthetic. */
import { expect } from "vitest";
import { PAUSE_MS } from "../src/app/lab";
import { Practice } from "../src/app/practice/controller";
import { CHOICE_KEY } from "../src/app/practice/remember";
import type { Feedback, Which } from "../src/app/practiceTypes";
import { inverseCase } from "../src/training/cases";
import type { QuarterTurn } from "../src/cube/moves";
import { addAlgorithm } from "../src/storage/algorithms";
import { listAttempts, listSessions } from "../src/storage/history";
import { saveSettings, DEFAULT_SETTINGS } from "../src/storage/settings";
import type { Hold } from "../src/algs/hold";
import { FakeStorage } from "./fake-browser";
import { ANSWER_MS, AnsweringCube, cube, setUp } from "./lab-kit";
import { freshBrowser, open } from "./storage-helpers";
import { madeUpAlgs, turnsOf, undo } from "./training-helpers";

export const WHITE_ORANGE: Hold = { top: "U", front: "L" };
export const ALGS = new Map([...madeUpAlgs(cube, "UFR"), ...madeUpAlgs(cube, "UF")]);
const CORNERS = [...ALGS.keys()].filter((name) => name.startsWith("UFR>"));

/** Lets the database and promises finish, without moving the pretend time. */
export async function settle(rounds = 12) {
  for (let i = 0; i < rounds; i++) await new Promise((done) => setTimeout(done, 0));
}

interface KitOptions {
  /** What is chosen when the page opens. Free practice with everything, unless a test is about something else. */
  which?: Which;
  /** The cases that have an algorithm. */
  cases?: readonly string[];
  connect?: boolean;
  hold?: Hold;
}

export async function practiceKit({ cases = CORNERS.slice(0, 12), connect = true, hold = WHITE_ORANGE, which = "all" }: KitOptions = {}) {
  freshBrowser();
  const db = await open("practice");
  for (const name of cases) await addAlgorithm(db, cube, { source: "typed", case: name, text: ALGS.get(name)! });
  await saveSettings(db, { hold, lettering: DEFAULT_SETTINGS.lettering }, DEFAULT_SETTINGS);
  const cubes: AnsweringCube[] = [];
  const kit = setUp({ createBluetoothCube: () => (cubes.push(new AnsweringCube(kit.clock)), cubes.at(-1)!) });
  const { clock, lab } = kit;
  const storage = new FakeStorage();
  storage.setItem(CHOICE_KEY, JSON.stringify({ which, minutes: 10 }));
  const opened: Practice[] = [];
  const startedAt = Date.parse("2026-01-31T09:30:00.000Z") - clock.now();
  const openPage = async (only: string | null = null, speed = false, compare: readonly string[] | null = null) => {
    const practice = new Practice({
      db, cube, lab, clock, storage: () => storage, seed: () => 7,
      wallClock: () => new Date(startedAt + clock.now()),
      app: { version: "0.0.1", commit: null },
      askToKeepData: async () => true, only, speed, compare, builtIn: false,
    });
    opened.push(practice);
    practice.actions.refresh();
    await settle();
    return practice;
  };
  const practice = await openPage();
  const page = {
    ...kit, db, cubes, practice, openPage, pageStorage: storage, hold,
    get device() {
      return cubes.at(-1)!;
    },
    get view() {
      return practice.getState();
    },
    get drill() {
      return practice.getState().drill;
    },
    /** The case that is asked, found by its letters. */
    get asked(): string {
      const letters = page.drill.prompt!.letters;
      return practice.getState().setup.pairs.find((each) => each.letters === letters)!.case;
    },
    async connected() {
      cubes.at(-1)!.succeed();
      await page.pass(ANSWER_MS);
    },
    /** Time passes in small steps, with room for promises in between. */
    async pass(ms: number) {
      for (let left = ms; left > 0; left -= 50) {
        clock.advance(Math.min(left, 50));
        await Promise.resolve().then(() => {}).then(() => {}).then(() => {});
      }
      await settle(2);
    },
    turn(moves: readonly QuarterTurn[], gap = 60) {
      for (const move of moves) {
        clock.advance(gap);
        page.device.turn(move);
      }
    },
    turnsFor: (name: string) => turnsOf(ALGS.get(name)!, hold),
    /** Waits until taps count, then does it right. */
    async right() {
      const name = page.asked;
      await page.pass(600);
      page.turn(page.turnsFor(name));
      await page.pass(200);
      return name;
    },
    async wrong() {
      const name = page.asked;
      await page.pass(600);
      page.turn(page.turnsFor(inverseCase(name)));
      await page.pass(1300);
      return name;
    },
    async undoLast(turns: readonly QuarterTurn[]) {
      page.turn(undo(turns));
      await page.pass(300);
    },
    feedback: () => page.drill.feedback as Feedback | null,
    async saved() {
      await settle();
      const sessions = await listSessions(db);
      const attempts = (await listAttempts(db)).sort((a, b) => a.number - b.number);
      return { sessions, attempts };
    },
    /** As the owner's cube does: it sends its state about once a second without being asked. */
    sendStates() {
      const { device } = page;
      const send = () => {
        if (device.status === "connected") device.report();
        clock.setTimeout(send, 1000);
      };
      clock.setTimeout(send, 1000);
    },
    hide(hidden: boolean) {
      lab.setHidden(hidden);
      practice.setHidden(hidden);
    },
    /** The phone is locked for a while, and the cube may be turned meanwhile. */
    async lock(meanwhile = () => {}) {
      page.hide(true);
      await page.pass(20);
      meanwhile();
      clock.stall(PAUSE_MS + 1000);
      page.hide(false);
    },
  };
  if (connect) {
    kit.actions.connect();
    await page.connected();
    expect(kit.state().cube.sync).toBe("synced");
  }
  return page;
}
export type Kit = Awaited<ReturnType<typeof practiceKit>>;

/** Started with everything there is. */
export async function drilling(options: KitOptions = {}) {
  const kit = await practiceKit(options);
  kit.practice.actions.setSize(null);
  kit.practice.actions.start();
  await kit.pass(20);
  return kit;
}
