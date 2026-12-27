// Makes the app work without internet after one visit. It must never hold back an update:
// the pages come from the network whenever there is one, and only files whose name changes with
// their content come from the store. Each version has a store of its own, so two versions never mix.
// The build fills in the two values below: `offline` in vite.config.ts.
const FILES = "__FILES__"; // { "index.html": "sha256-...", ... }
const STORE = "app-__VERSION__";
const SCOPE = new URL("./", location.href).pathname;

const neverChanges = (path) => path.startsWith("assets/");
const stored = async (path) => (await caches.open(STORE)).match(path);

self.addEventListener("install", (event) => {
  // Without this it would wait until every tab of the app is closed.
  self.skipWaiting();
  event.waitUntil(
    (async () => {
      const store = await caches.open(STORE);
      await Promise.all(
        Object.entries(FILES).map(async ([path, integrity]) => {
          const kept = neverChanges(path) && (await caches.match(path));
          // A file of another version does not have this hash. Then this fails, the version before
          // stays, and the browser tries again on the next visit.
          await store.put(path, kept || (await fetch(path, { integrity, cache: neverChanges(path) ? "default" : "reload" })));
        }),
      );
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      // "chirpy-" is the Jekyll site that was here before.
      const old = (await caches.keys()).filter((name) => /^(app|chirpy)-/.test(name) && name !== STORE);
      await Promise.all(old.map((name) => caches.delete(name)));
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("fetch", (event) => {
  const { origin, pathname } = new URL(event.request.url);
  const path = pathname.slice(SCOPE.length) || "index.html";
  if (origin !== location.origin || !pathname.startsWith(SCOPE) || !Object.hasOwn(FILES, path)) return;
  event.respondWith(
    neverChanges(path)
      ? stored(path).then((file) => file ?? fetch(event.request))
      : fetch(event.request, { cache: "no-cache" }).catch(() => stored(path)),
  );
});
