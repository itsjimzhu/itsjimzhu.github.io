// Runs public/sw.js with a made-up store and network. What matters most: it never holds back an update.
import { expect, test, vi } from "vitest";
import source from "../public/sw.js?raw";

const SITE = "https://example.test/";

function startWorker(old: Record<string, Record<string, string>> = {}) {
  const stores = new Map(Object.entries(old).map(([name, files]) => [name, new Map(Object.entries(files))]));
  const open = (name: string) => {
    if (!stores.has(name)) stores.set(name, new Map());
    const files = stores.get(name)!;
    return { match: async (path: string) => files.get(path), put: async (path: string, file: string) => void files.set(path, file) };
  };
  const caches = {
    open: async (name: string) => open(name),
    keys: async () => [...stores.keys()],
    delete: async (name: string) => stores.delete(name),
    match: async (path: string) => [...stores.values()].map((files) => files.get(path)).find(Boolean),
  };
  const fetch = vi.fn(async (request: string | { url: string }, _options?: RequestInit) => `new ${typeof request === "string" ? request : request.url}`);
  const listeners: Record<string, (event: object) => void> = {};
  const self = { addEventListener: (name: string, listener: () => void) => (listeners[name] = listener), skipWaiting: vi.fn(), clients: { claim: async () => {} } };
  const files = JSON.stringify({ "index.html": "sha256-page", "assets/a-1.js": "sha256-a", "assets/b-2.js": "sha256-b" });
  const built = source.replace('"__FILES__"', files).replace("__VERSION__", "2");
  new Function("self", "caches", "fetch", "location", built)(self, caches, fetch, new URL("sw.js", SITE));
  const during = async (name: string) => {
    let work: Promise<unknown> | undefined;
    listeners[name]({ waitUntil: (promise: Promise<unknown>) => (work = promise) });
    await work;
  };
  const ask = (path: string) => {
    let answer: Promise<unknown> | undefined;
    listeners.fetch({ request: { url: SITE + path }, respondWith: (promise: Promise<unknown>) => (answer = promise) });
    return answer;
  };
  return { stores, fetch, self, during, ask };
}

test("a new version takes over at once, reuses what is the same, and removes the old one", async () => {
  const { stores, fetch, self, during } = startWorker({ "app-1": { "index.html": "old", "assets/a-1.js": "kept" }, "chirpy-x": {}, other: {} });
  await during("install");
  expect(self.skipWaiting).toHaveBeenCalled();
  expect(fetch.mock.calls).toEqual([
    ["index.html", { integrity: "sha256-page", cache: "reload" }],
    ["assets/b-2.js", { integrity: "sha256-b", cache: "default" }],
  ]);
  await during("activate");
  expect([...stores.keys()]).toEqual(["other", "app-2"]);
  expect(Object.fromEntries(stores.get("app-2")!)).toEqual({ "index.html": "new index.html", "assets/a-1.js": "kept", "assets/b-2.js": "new assets/b-2.js" });
});

test("the page comes from the network, and from the store only without one", async () => {
  const { fetch, ask } = startWorker({ "app-2": { "index.html": "stored page", "assets/a-1.js": "stored file" } });
  expect(await ask("")).toBe(`new ${SITE}`);
  expect(fetch).toHaveBeenLastCalledWith({ url: SITE }, { cache: "no-cache" });
  fetch.mockClear();
  expect(await ask("assets/a-1.js")).toBe("stored file");
  expect(fetch).not.toHaveBeenCalled();
  fetch.mockRejectedValue(new Error("offline"));
  expect(await ask("")).toBe("stored page");
});

test("it leaves everything else alone", () => {
  const { ask } = startWorker();
  expect(ask("assets/of-another-version.js")).toBeUndefined();
  expect(ask("another-project/")).toBeUndefined();
});
