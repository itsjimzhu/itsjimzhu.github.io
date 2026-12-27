// What practice says aloud, with a made-up speech object, a made-up cube and pretend time. All synthetic.
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { sayPairs } from "../src/app/practice/speech";
import { inverseCase } from "../src/training/cases";
import { practiceKit } from "./practice-kit";

class Utterance {
  lang = "";
  onstart: (() => void) | null = null;
  onend: (() => void) | null = null;
  constructor(readonly text: string) {}
}

beforeEach(() => void vi.stubGlobal("SpeechSynthesisUtterance", Utterance));
afterEach(() => void vi.unstubAllGlobals());

async function speaking({ on = true, takesMs = 300 } = {}) {
  const kit = await practiceKit();
  const said: string[] = [];
  let now: Utterance | null = null;
  const speech = {
    cancel() {
      if (now) said.push("(cut off)");
      now = null;
    },
    speak(message: Utterance) {
      said.push(message.text);
      now = message;
      message.onstart?.();
      kit.clock.setTimeout(() => {
        if (now !== message) return;
        now = null;
        message.onend?.();
      }, takesMs);
    },
  };
  sayPairs(kit.practice, speech as unknown as SpeechSynthesis);
  kit.practice.actions.setSize(null);
  if (on) kit.practice.actions.setOptions({ sayPairs: true });
  kit.practice.actions.start();
  await kit.pass(20);
  const pair = () => [...kit.drill.prompt!.letters].join(", ");
  /** What was said since the last call. */
  const news = () => said.splice(0);
  return { kit, pair, news };
}

test("says each pair, right, wrong with what it was, undone and paused", async () => {
  const { kit, pair, news } = await speaking();
  expect(news()).toEqual([pair()]);
  await kit.right();
  expect(news()).toEqual([`Right. ${pair()}`]);
  const [first, second] = kit.drill.prompt!.letters;
  const wrong = await kit.wrong();
  expect(news()).toEqual([`Wrong, that was ${second}, ${first}. ${pair()}`]);
  await kit.pass(600);
  await kit.undoLast(kit.turnsFor(inverseCase(wrong)));
  expect(news()).toEqual([`Undone. ${pair()}`]);
  await kit.pass(600);
  kit.practice.actions.pause();
  expect(news()).toEqual(["Paused"]);
  await kit.pass(600);
  kit.practice.actions.resume();
  await kit.pass(20);
  expect(news()).toEqual([pair()]);
  await kit.pass(600);
  kit.turn(["F", "R", "B"]);
  await kit.pass(1200);
  expect(news()).toEqual(["Wrong"]);
  await kit.pass(400);
  kit.device.end("lost");
  await kit.pass(20);
  expect(news()).toEqual(["Connection lost"]);
});

test("says nothing when it is off", async () => {
  const { kit, news } = await speaking({ on: false });
  await kit.right();
  await kit.wrong();
  kit.practice.actions.pause();
  expect(news()).toEqual([]);
});

test("a new message cuts off the old one", async () => {
  const { kit, pair, news } = await speaking({ takesMs: 5000 });
  const first = pair();
  await kit.right();
  expect(news()).toEqual([first, "(cut off)", `Right. ${pair()}`]);
});

test("the recall starts when the letters were said, or at the first turn if that is earlier", async () => {
  const recall = async (takesMs: number) => {
    const { kit } = await speaking({ takesMs });
    await kit.right();
    return (await kit.saved()).attempts[0].recallMs!;
  };
  const silent = await speaking({ on: false });
  await silent.kit.right();
  const whole = (await silent.kit.saved()).attempts[0].recallMs!;
  expect(await recall(300)).toBe(whole - 300);
  expect(await recall(5000)).toBe(0);
});

test("a pause inside an algorithm, which is said to be wrong, does not change the recall", async () => {
  const { kit, news } = await speaking();
  const turns = kit.turnsFor(kit.asked);
  await kit.pass(1000);
  kit.turn(turns.slice(0, 3));
  await kit.pass(1600);
  expect(news()).toContain("Wrong");
  kit.turn(turns.slice(3));
  await kit.pass(200);
  expect((await kit.saved()).attempts[0].recallMs).toBeGreaterThan(500);
});
