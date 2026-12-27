// The user reads "solving orientation" or "orientation", never "hold". Only the code and JSON files say `hold`.
import { parseAst } from "vite";
import { expect, test } from "vitest";

const sources = import.meta.glob<string>("../src/**/*.{ts,tsx}", { query: "?raw", import: "default", eager: true });
const pages = import.meta.glob<string>("../*.html", { query: "?raw", import: "default", eager: true });

const spec = Object.values(import.meta.glob<string>("../docs/SPEC.md", { query: "?raw", import: "default", eager: true }))[0];

const OLD = /\b(hold|holds|held|holding)\b/i;
/** An instruction, and three texts about files in which the word means "contain". */
const OTHER_MEANING = /Hold the cube still|could hold a name or address|held what looks like an address|must hold only the letters/g;

/** Where the one word "hold" is the name of the setting and not a text. */
const NAMES_A_SETTING = ["CallExpression", "ArrayExpression", "TSAsExpression"];

/** The texts in this code that have the old word, wherever they are shown. */
function oldWords(code: string, lang: "ts" | "tsx"): string[] {
  const found: string[] = [];
  const look = (node: unknown, parent: string): void => {
    if (Array.isArray(node)) return node.forEach((each) => look(each, parent));
    if (typeof node !== "object" || node === null) return;
    const { type, value, name } = node as { type?: string; value?: unknown; name?: { name?: unknown } };
    if (type === "ImportDeclaration" || (type === "JSXAttribute" && name?.name === "className")) return;
    const text = type === "TemplateElement" ? (value as { raw: string }).raw : type === "Literal" || type === "JSXText" ? value : null;
    if (typeof text === "string") {
      const isName = parent === "TSLiteralType" || text === ".hold" || (text === "hold" && NAMES_A_SETTING.includes(parent));
      if (!isName && OLD.test(text.replace(OTHER_MEANING, ""))) found.push(text.trim());
      return;
    }
    Object.values(node).forEach((each) => look(each, type ?? parent));
  };
  look(parseAst(code, { lang }), "");
  return found;
}

test("no text in the app says hold for the solving orientation", () => {
  const files = Object.entries(sources);
  expect(files.length).toBeGreaterThan(50);
  expect(files.flatMap(([file, code]) => oldWords(code, file.endsWith("x") ? "tsx" : "ts").map((text) => `${file}: ${text}`))).toEqual([]);
  expect(Object.keys(pages)).toContain("../index.html");
  expect(Object.entries(pages).filter(([, page]) => OLD.test(page)).map(([file]) => file)).toEqual([]);
});

test("the spec says hold only where it names the word itself", () => {
  const lines = spec.split("\n").filter((line) => OLD.test(line.replace(/how the cube is held to solve it|"Hold the cube still"|(never|not) "hold"/g, "")));
  expect(spec).toContain("solving orientation");
  expect(lines).toEqual([]);
});

test("the check finds the old word in every kind of text, and leaves names in the code alone", () => {
  const shown = [
    "<h2>How you hold the cube</h2>",
    '<p aria-label="Saved hold" />',
    "<p>Hold: {words}</p>",
    "<p>{`. Hold: ${words}.`}</p>",
    '<p>{open ? "Keep it" : "Change how you hold it"}</p>',
    '<p>{"hold"}</p>',
  ];
  for (const text of shown) expect(oldWords(`const a = ${text};`, "tsx"), text).toHaveLength(1);
  expect(oldWords('const names = { hold: "hold" };', "ts")).toHaveLength(1);
  expect(oldWords('say("Hold the cube still, or hold it another way.");', "ts")).toHaveLength(1);

  expect(oldWords('import { a } from "./hold"; type A = "hold"; b.includes("hold"); const c = ["hold" as const]; d(`${e}.hold`);', "ts")).toEqual([]);
  expect(oldWords('const a = <p className="practice-hold">Hold the cube still.</p>;', "tsx")).toEqual([]);
});
