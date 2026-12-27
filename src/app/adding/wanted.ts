/** The pair that someone wants to add or to practise, in the address: "UFR>UBL>FDR" is #add/UFR-UBL-FDR. */
import { pairOf } from "../../storage/cases";

export const detailOf = (name: string): string => name.replaceAll(">", "-");

/** Null unless it is a pair. */
export function caseIn(detail: string | null): string | null {
  const name = detail?.replaceAll("-", ">") ?? "";
  return pairOf(name) && name;
}
