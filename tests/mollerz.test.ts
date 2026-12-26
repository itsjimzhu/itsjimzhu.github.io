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
  for (const search of ["文", "文)", "2003", "test01", "st01", "zoë 文", "d'iv", "ivoire"]) {
    expect(matches(synthetic, search), search).toBe(true);
  }
  for (const search of ["platinum", "zoe canada", "2004", "ukasz", "voire", "林"]) {
    expect(matches(synthetic, search), search).toBe(false);
  }
});

test("a short country name finds that country's members and nobody else", () => {
  const countries = { us: "United States", usa: "United States", USA: "United States", uk: "United Kingdom", nz: "New Zealand" };
  for (const [search, country] of Object.entries(countries)) {
    const found = members.filter((member) => matches(member, search));
    expect(found, search).toEqual(members.filter((member) => member.country === country));
    // Made-up people who have it in their name or WCA ID.
    const other = { ...synthetic, wcaId: "2003BUUS01", name: `Oo${search} ${search}`, country: "Japan" };
    expect(matches(other, search), search).toBe(false);
    expect(matches({ ...other, country }, search), search).toBe(true);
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

test("each value has a tick or a cross that agrees with its text", () => {
  const cells = [...document.querySelectorAll(".achievement")].map((cell) => cell.textContent);
  const expected = members.flatMap((member) =>
    achievements(member, totals).map(({ done, text }) => `${done ? "✓" : "✗"} ${text}`),
  );
  expect(cells).toEqual(expected);
  expect(cells).toContain("✓ Yes");
  expect(cells).toContain("✗ No");
});

test("the page gives the export date, the WCA notice and the number of events", () => {
  const [year, month, day] = exportDate.split("-").map(Number);
  const monthName = new Date(Date.UTC(year, month - 1, 1)).toLocaleString("en-GB", { month: "long", timeZone: "UTC" });
  const date = `${day} ${monthName} ${year}`;
  const text = document.querySelector("main")!.textContent!.replace(/\s+/g, " ");
  expect(text).toContain(`Results as of ${date}.`);
  expect(text).toContain(
    "This information is based on competition results owned and maintained by the World Cube Association, " +
      `published at https://worldcubeassociation.org/results as of ${date}.`,
  );
  expect(text).toContain(`every current WCA event. There were ${totals.events} on ${date}.`);
  expect(text).toContain(`the final of all ${totals.events} events.`);
  expect(text).toContain("Face Turning Octahedron (FTO) counts from 2 January 2027, when it becomes an official event.");
  expect(text.includes("This table is from before that.")).toBe(exportDate < "2027-01-02");
});

test("a search updates the tier links, and hides tiers with no matches", () => {
  const links = () =>
    [...document.querySelectorAll("#counts a")].map((link) => [link.textContent, link.getAttribute("href")]);
  const tiers = Object.keys(TIERS).map((tier) => {
    const total = members.filter((member) => member.tier === tier).length;
    return { tier, total, id: tier.toLowerCase() };
  });
  const all = tiers.map(({ tier, total, id }) => [`${tier}: ${total}`, `#${id}`]);
  expect(links()).toEqual(all);

  const only = members[0];
  searchFor(only.wcaId);
  expect(links()).toEqual(
    tiers.map(({ tier, total, id }) =>
      tier === only.tier ? [`${tier}: 1 of ${total}`, `#${id}`] : [`${tier}: 0 of ${total}`, null],
    ),
  );
  for (const { tier, id } of tiers) {
    expect(document.getElementById(id)!.hidden, tier).toBe(tier !== only.tier);
  }
  searchFor("");
  expect(links()).toEqual(all);
});
