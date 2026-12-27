// What the trainer makes is saved, with the real storage. Everything here is made up.
import { beforeEach, expect, test } from "vitest";
import { loadCube } from "../src/cube/state";
import { exportAttemptsCsv } from "../src/storage/csv";
import { addAttempt, listAttempts, listSessions, startSession } from "../src/storage/history";
import { exportTraining, readTrainingFile } from "../src/storage/transfer";
import { INVALID_REASONS, OUTCOMES } from "../src/storage/types";
import { DEFAULT_SETTINGS, settingsProblem, trainerOf, type TrainingSettings } from "../src/training/settings";
import { freshBrowser, newSession, open } from "./storage-helpers";
import { madeUpAlgs, RIG_JUDGE_MS, Rig, turnsOf, undo, WHITE_GREEN } from "./training-helpers";

const cube = await loadCube();
const algs = madeUpAlgs(cube, "UFR");
const names = [...algs.keys()];
let db: IDBDatabase;
beforeEach(async () => {
  freshBrowser();
  db = await open();
});

const start = (settings: TrainingSettings) =>
  startSession(db, { ...newSession(), settings: { ...newSession().settings, hold: settings.hold }, trainer: trainerOf(settings), caseCount: names.length });

test("every outcome and every reason for an invalid attempt is saved, exported and read again", async () => {
  const settings: TrainingSettings = { ...DEFAULT_SETTINGS, hold: WHITE_GREEN, judgeMs: RIG_JUDGE_MS, timeLimitMs: 60_000 };
  const rig = Rig.started(cube, { cases: names, settings });
  const alg = () => turnsOf(algs.get(rig.view.prompt!.name)!);
  const reconnect = () => { rig.connect("disconnected"); rig.connect(); rig.snapshot(); };
  // Correct, recovered, incorrect and undone, skipped with and without turns, and timed out.
  rig.turn(alg());
  rig.turn(["F", "L"]);
  rig.wait(300);
  rig.turn(alg());
  rig.wait(600);
  const wrong = undo(alg());
  rig.turn(wrong);
  rig.wait(600);
  rig.turn(undo(wrong));
  rig.act("show-algorithm");
  rig.turn(alg());
  rig.act("skip");
  rig.turn(["R"]);
  rig.act("skip");
  rig.wait(60_000);
  // Turns missing, disconnected, paused, and one that is never confirmed.
  rig.turn(["R"]);
  rig.makeMove("U");
  rig.turn(["F"]);
  rig.wait(100);
  rig.snapshot();
  rig.turn(["R"]);
  reconnect();
  rig.turn(["R"]);
  rig.act("pause");
  rig.act("resume");
  rig.wait(200);
  rig.answerMs = null;
  rig.turn(alg());
  reconnect();
  // The cube's state is another one, or cannot be read, then too many turns, and stopped.
  rig.turn(["R"]);
  rig.snapshot(cube.defaultPattern());
  rig.snapshot();
  rig.turn(["R"]);
  rig.feed({ ...rig.base(), type: "facelets", facelets: "?", source: "device", deviceSerial: rig.serial });
  rig.snapshot();
  for (let i = 0; i < 1000; i++) rig.turn([(["R", "U", "F"] as const)[i % 3]], 50);
  rig.turn(["R"]);
  rig.act("stop");
  rig.wait(5000);

  const made = rig.settled.map(({ record }) => record);
  expect(new Set(made.map(({ outcome }) => outcome))).toEqual(new Set(OUTCOMES));
  expect(new Set(made.flatMap(({ invalidReason }) => invalidReason ?? []))).toEqual(new Set(INVALID_REASONS));
  expect(made.some(({ recovered }) => recovered)).toBe(true);
  expect(made.some(({ hinted }) => hinted)).toBe(true);
  expect(made.some(({ leadIn }) => leadIn.length > 0)).toBe(true);

  const { id: sessionId } = await start(settings);
  for (const record of made) expect(await addAttempt(db, { ...record, sessionId })).toMatchObject(record);
  expect((await listSessions(db))[0].trainer).toEqual(trainerOf(settings));
  expect((await listSessions(db))[0].caseCount).toBe(names.length);
  expect(await listAttempts(db)).toHaveLength(made.length);
  const { json, problems } = await exportTraining(db, cube);
  expect(problems).toEqual([]);
  expect(readTrainingFile(cube, json).ok).toBe(true);
  expect((await exportAttemptsCsv(db)).problems).toEqual([]);
});

test("the trainer accepts exactly the settings that can be saved, apart from the hold", async () => {
  const change = async (changes: Partial<TrainingSettings>) => {
    const settings = { ...DEFAULT_SETTINGS, ...changes };
    const saved = await start(settings).then(() => true, () => false);
    expect(settingsProblem(settings) === null, JSON.stringify(changes)).toBe(saved);
    return saved;
  };
  expect(await change({})).toBe(true);
  for (const name of ["restMs", "judgeMs", "judgeRepeatedMs", "timeLimitMs", "lateMovesMs", "confirmMs", "clockToleranceMs", "avoidRecent", "missedAfter"] as const) {
    for (const value of [-1, 0, 0.5, 1, 149, 150, 499, 501, 1501, 1e9, 1e11, 1e300, Infinity, NaN]) await change({ [name]: value });
    expect(await change({ [name]: -1 })).toBe(false);
  }
  expect(await change({ timeLimitMs: null, besideInverse: true })).toBe(true);
});
