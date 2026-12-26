import file from "./members.json";

/** Highest first, with how many of the five achievements each tier takes. */
export const TIERS = { Diamond: 5, Opal: 4, Platinum: 3 } as const;
export type Tier = keyof typeof TIERS;

export interface Member {
  wcaId: string;
  name: string;
  country: string;
  tier: Tier;
  /** Events with an average, events with a mean, and events won. The totals are in the file. */
  averages: number;
  means: number;
  wins: number;
  podium: boolean;
  record: boolean;
}

export interface MemberFile {
  /** YYYY-MM-DD */
  exportDate: string;
  totals: { events: number; averages: number; means: number };
  members: Member[];
}

export const memberFile = file as MemberFile;

export interface Achievement {
  /** Short column name for the phone layout. */
  label: string;
  done: boolean;
  text: string;
}

/** The five achievements, in column order. */
export function achievements(member: Member, totals: MemberFile["totals"]): Achievement[] {
  const count = (label: string, value: number, total: number) => ({
    label,
    done: value === total,
    text: `${value}/${total}`,
  });
  const yesNo = (label: string, done: boolean) => ({ label, done, text: done ? "Yes" : "No" });
  return [
    count("Averages", member.averages, totals.averages),
    count("Means", member.means, totals.means),
    yesNo("Podium", member.podium),
    yesNo("Record", member.record),
    count("Wins", member.wins, totals.events),
  ];
}

// Letters that Unicode does not split into a base letter and an accent.
const PLAIN: Record<string, string> = {
  æ: "ae", œ: "oe", ø: "o", ł: "l", đ: "d", ð: "d", þ: "th", ß: "ss", ı: "i",
};

/** Text without case or accents, for searching. */
export function plain(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[æœøłđðþßı]/g, (letter) => PLAIN[letter]);
}

/** Short names people type, and the country as the data file writes it. */
const SHORT_COUNTRIES = new Map([
  ["us", "United States"],
  ["usa", "United States"],
  ["uk", "United Kingdom"],
  ["nz", "New Zealand"],
]);

const CHINESE_OR_JAPANESE = /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;

/** Whether a word in the text starts with this. Chinese and Japanese have no spaces, so any part will do. */
function hasWordStart(text: string, start: string): boolean {
  if (CHINESE_OR_JAPANESE.test(start)) return text.includes(start);
  for (let at = text.indexOf(start); at !== -1; at = text.indexOf(start, at + 1)) {
    if (at === 0 || !/[\p{L}\p{N}]/u.test(text[at - 1])) return true;
  }
  return false;
}

/**
 * Whether every word of the search starts a word of the member's name or country, or is any
 * part of their WCA ID. A short country name finds only that country, not IDs such as 2006BUUS01.
 */
export function matches(member: Member, search: string): boolean {
  const text = plain(`${member.name} ${member.country}`);
  const id = plain(member.wcaId);
  return plain(search)
    .trim()
    .split(/\s+/)
    .every((word) => {
      const country = SHORT_COUNTRIES.get(word);
      return country ? member.country === country : id.includes(word) || hasWordStart(text, word);
    });
}
