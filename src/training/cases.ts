/** Cases as text, written by `caseOf` in storage/cases.ts: "UFR>UBL>FDR" is the cycle from UFR to UBL to FDR. */
import type { Pair } from "../algs/pairs";
import { caseOf } from "../storage/cases";

/** Only for names made by `caseOf`. */
export function pairOfCase(name: string): Pair {
  const [buffer, first, second] = name.split(">");
  return { buffer, first, second };
}

export function inverseCase(name: string): string {
  const { buffer, first, second } = pairOfCase(name);
  return caseOf({ buffer, first: second, second: first });
}
