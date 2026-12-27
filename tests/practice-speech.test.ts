// What practice says aloud, with a made-up speech object, a made-up cube and pretend time. All synthetic.
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { sayPairs } from "../src/app/practice/speech";
import { practiceKit } from "./practice-kit";

beforeEach(() => void vi.stubGlobal("SpeechSynthesisUtterance", class { constructor(readonly text: string) {} }));
afterEach(() => void vi.unstubAllGlobals());

async function speaking(sayThem: boolean) {
  const kit = await practiceKit();
  const said: string[] = [];
  const speech = { cancel: () => said.push("(cancel)"), speak: ({ text }: { text: string }) => said.push(text) };
  sayPairs(kit.practice, speech as unknown as SpeechSynthesis);
  kit.practice.actions.setOptions({ sayPairs: sayThem });
  kit.practice.actions.start();
  await kit.pass(20);
  const pair = () => [...kit.drill.prompt!.letters].join(", ");
  /** What was said since the last call. */
  const news = () => said.splice(0);
  return { kit, pair, news };
}

test("says each new pair, and DNF for a mistake, and each message cuts off the one before", async () => {
  const { kit, pair, news } = await speaking(true);
  expect(news()).toEqual(["(cancel)", pair()]);
  await kit.right();
  expect(news()).toEqual(["(cancel)", pair()]);
  await kit.wrong();
  expect(news()).toEqual(["(cancel)", `DNF. ${pair()}`]);
  // Turns that are no pair: the pair stays.
  await kit.pass(600);
  kit.turn(["F", "R", "B"]);
  await kit.pass(1200);
  expect(news()).toEqual(["(cancel)", "DNF"]);
});

test("says nothing when it is off", async () => {
  const { kit, news } = await speaking(false);
  await kit.right();
  await kit.wrong();
  expect(news()).toEqual([]);
});
