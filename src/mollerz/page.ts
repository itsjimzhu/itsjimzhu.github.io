// Fills in mollerz.html. Plain DOM code, so this page does not load React.
import { achievements, matches, memberFile, TIERS, type Member, type Tier } from "./members";

const { exportDate, totals, members } = memberFile;

function find<T extends Element>(selector: string): T {
  const element = document.querySelector<T>(selector);
  if (!element) throw new Error(`Missing element ${selector}`);
  return element;
}

function make<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attributes: Record<string, string> = {},
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  element.append(...children);
  return element;
}

function memberRow(member: Member): HTMLTableRowElement {
  const profile = `https://www.worldcubeassociation.org/persons/${member.wcaId}`;
  return make(
    "tr",
    { role: "row" },
    make("th", { role: "rowheader", scope: "row" }, member.name),
    make("td", { role: "cell", class: "id" }, make("a", { href: profile }, member.wcaId)),
    make("td", { role: "cell", class: "country" }, member.country),
    ...achievements(member, totals).map(({ label, done, text }) =>
      make(
        "td",
        { role: "cell", class: "achievement", "data-label": label, "data-done": String(done) },
        make("span", { "aria-hidden": "true" }, done ? "✓ " : "✗ "),
        text,
      ),
    ),
  );
}

function tierGroup(tier: Tier) {
  const rows = members
    .filter((member) => member.tier === tier)
    .map((member) => ({ member, row: memberRow(member) }));
  const count = make("span");
  const heading = make("th", { role: "rowheader", scope: "rowgroup", colspan: "8" }, `${tier}: `, count);
  const body = make(
    "tbody",
    { role: "rowgroup", id: tier.toLowerCase() },
    make("tr", { role: "row", class: "tier" }, heading),
    ...rows.map(({ row }) => row),
  );

  /** Shows only the matching members, and returns how many there are. */
  function filter(search: string): number {
    let shown = 0;
    for (const { member, row } of rows) {
      row.hidden = !matches(member, search);
      if (!row.hidden) shown += 1;
    }
    body.hidden = shown === 0;
    count.textContent = shown === rows.length ? String(shown) : `${shown} of ${rows.length}`;
    return shown;
  }

  return { tier, body, total: rows.length, filter };
}

const date = new Date(exportDate).toLocaleDateString("en-GB", { dateStyle: "long", timeZone: "UTC" });
for (const time of document.querySelectorAll<HTMLTimeElement>("[data-export-date]")) {
  time.dateTime = exportDate;
  time.textContent = date;
}

const groups = (Object.keys(TIERS) as Tier[]).map(tierGroup);
find("#members").append(...groups.map(({ body }) => body));
find("#counts").append(
  ...groups.map(({ tier, body, total }) =>
    make("li", {}, make("a", { class: "tap", href: `#${body.id}` }, `${tier}: ${total}`)),
  ),
);

const search = find<HTMLInputElement>("#search");
function update() {
  const shown = groups.reduce((sum, group) => sum + group.filter(search.value), 0);
  find("#members").toggleAttribute("hidden", shown === 0);
  find("#shown").textContent =
    shown === 0 ? "No members match." : `Showing ${shown} of ${members.length} members.`;
}
search.addEventListener("input", update);
update();
