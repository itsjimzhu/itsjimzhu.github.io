/** His day, from 4 in the morning to the next, by the calendar where he is. */
const DAY_STARTS_AT = 4;

export function dayAround(now: Date): { startMs: number; endMs: number } {
  const at = (days: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, DAY_STARTS_AT).getTime();
  const isNight = now.getHours() < DAY_STARTS_AT;
  return { startMs: at(isNight ? -1 : 0), endMs: at(isNight ? 0 : 1) };
}
