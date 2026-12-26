// @vitest-environment jsdom
import { beforeAll, expect, test } from "vitest";
import page from "../mollerz.html?raw";
import { achievements, matches, memberFile, TIERS, type Member } from "../src/mollerz/members";

const { exportDate, totals, members } = memberFile;

const synthetic: Member = {
  wcaId: "2003TEST01",
  name: "Zoë Łukasz Sørensen (黄文)",
  country: "Côte d'Ivoire",
  tier: "Platinum",
  averages: 12,
  means: 2,
  wins: 5,
  podium: true,
  record: true,
};

test("the data file has a date, totals and well-formed members", () => {
  expect(exportDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  expect(members.length).toBeGreaterThan(0);
  for (const member of members) {
    expect(member.wcaId).toMatch(/^\d{4}[A-Z]{4}\d{2}$/);
    expect(member.name.trim(), member.wcaId).not.toBe("");
    expect(member.country.trim(), member.wcaId).not.toBe("");
    expect(member.averages, member.wcaId).toBeLessThanOrEqual(totals.averages);
    expect(member.means, member.wcaId).toBeLessThanOrEqual(totals.means);
    expect(member.wins, member.wcaId).toBeLessThanOrEqual(totals.events);
  }
  expect(new Set(members.map((member) => member.wcaId)).size).toBe(members.length);
});

test("each tier equals the number of achievements shown", () => {
  for (const member of members) {
    const done = achievements(member, totals).filter((achievement) => achievement.done).length;
    expect(done, `${member.wcaId} is ${member.tier}`).toBe(TIERS[member.tier]);
  }
});

test("search ignores case and accents, and looks at name, WCA ID and country", () => {
  for (const search of ["", " ", "zoe", "ZOË", "lukasz sorensen", "黄文", "2003test", "cote d'ivoire", "sorensen cote"]) {
    expect(matches(synthetic, search), search).toBe(true);
  }
  for (const search of ["platinum", "zoe canada", "2004"]) {
    expect(matches(synthetic, search), search).toBe(false);
  }
});

function shownIds(): (string | null)[] {
  return [...document.querySelectorAll("tbody:not([hidden]) tr:not([hidden]) .id")].map((cell) => cell.textContent);
}

function searchFor(text: string) {
  const input = document.querySelector<HTMLInputElement>("#search")!;
  input.value = text;
  input.dispatchEvent(new Event("input"));
}

beforeAll(async () => {
  document.documentElement.innerHTML = page;
  await import("../src/mollerz/page");
});

test("the page lists every member in the file's order, linked to their WCA profile", () => {
  expect(shownIds()).toEqual(members.map((member) => member.wcaId));
  const link = document.querySelector<HTMLAnchorElement>(".id a")!;
  expect(link.href).toBe(`https://www.worldcubeassociation.org/persons/${members[0].wcaId}`);
  for (const row of document.querySelectorAll("tr:not(.tier)")) expect(row.children).toHaveLength(8);
});

test("the search box filters the table and says how many are shown", () => {
  const status = document.querySelector("#shown")!;
  searchFor(members[0].wcaId.toLowerCase());
  expect(shownIds()).toEqual([members[0].wcaId]);
  expect(status.textContent).toBe(`Showing 1 of ${members.length} members.`);
  searchFor("no such member");
  expect(shownIds()).toEqual([]);
  expect(status.textContent).toBe("No members match.");
  searchFor("");
  expect(shownIds()).toHaveLength(members.length);
});
