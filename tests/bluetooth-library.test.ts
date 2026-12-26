// The device contract was written against these parts of the library. If a new
// version changes them, `tsc` or this test fails and the contract needs another look.
import { connectSmartCube, type SmartCubeCapabilities, type SmartCubeEvent } from "smartcube-web-bluetooth";
import { expect, expectTypeOf, test } from "vitest";

type LibraryEvent<Type extends SmartCubeEvent["type"]> = Extract<SmartCubeEvent, { type: Type }>;

test("the library loads and reports what the contract expects", () => {
  expect(typeof connectSmartCube).toBe("function");

  expectTypeOf<SmartCubeEvent["type"]>().toEqualTypeOf<
    "MOVE" | "FACELETS" | "GYRO" | "BATTERY" | "HARDWARE" | "DISCONNECT"
  >();
  expectTypeOf<SmartCubeEvent["timestamp"]>().toEqualTypeOf<number>();
  expectTypeOf<LibraryEvent<"MOVE">["localTimestamp"]>().toEqualTypeOf<number | null>();
  expectTypeOf<LibraryEvent<"MOVE">["cubeTimestamp"]>().toEqualTypeOf<number | null>();
  expectTypeOf<LibraryEvent<"MOVE">["serial"]>().toEqualTypeOf<number | undefined>();
  expectTypeOf<LibraryEvent<"FACELETS">["source"]>().toEqualTypeOf<"device" | "moves" | undefined>();
  expectTypeOf<keyof SmartCubeCapabilities>().toEqualTypeOf<
    "gyroscope" | "battery" | "facelets" | "hardware" | "reset"
  >();
});
