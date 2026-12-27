/* Fast Travel — service worker.
 *
 * Makes repeat visits instant and lets the page work offline: every file of
 * this site is answered from the cache straight away, and a copy older than a
 * few minutes is refreshed from the network in the background
 * (stale-while-revalidate). A search from the address bar therefore redirects
 * without waiting on the network at all.
 *
 * The trade-off: after a deploy (or an edit to config.json) visitors keep the
 * cached version for up to FRESH_MS, and the load after that still shows it
 * while the new one is fetched. A reload skips all of that: it refreshes every
 * cached file before the page is served, so the page, its scripts and
 * config.json always come from the same deploy.
 *
 * Query strings are ignored — "/?q=cats" is the same file as "/" — which also
 * means searches are never sent to the host once the worker is installed. */

const PREFIX = "fast-travel-";
const CACHE = PREFIX + "v1";
const SHELL = [
  "./",
  "index.html",
  "config.json",
  "js/data.js",
  "js/core.js",
  "js/ui.js",
  "js/app.js",
  "css/theme.css",
  "css/search.css",
  "settings.html",
  "js/settings.js",
  "css/settings.css",
];
/** How long a cached file is served without checking the network for a newer one. */
const FRESH_MS = 5 * 60 * 1000;
/** Response header recording when a cached copy was fetched. */
const FETCHED_AT = "x-fast-travel-fetched-at";
/** A reload waits at most this long for the rest of the site to refresh. */
const REFRESH_ALL_MS = 4000;

/** What a file of each kind must be served as. A "200 OK" that is something
 * else (a captive portal's login page answering for config.json, say) must
 * not replace a good cached copy. */
function looksRight(key, response) {
  const path = new URL(key).pathname;
  const expected = path.endsWith("/") || path.endsWith(".html")
    ? "html"
    : path.endsWith(".js")
      ? "javascript"
      : path.endsWith(".css")
        ? "css"
        : path.endsWith(".json")
          ? "json"
          : "";
  return (response.headers.get("content-type") || "").includes(expected);
}

/** Fetch `key` from the network (revalidating, not trusting the HTTP cache),
 * store it if it is a good response, and return what the network said. */
async function refresh(cache, key, navigation) {
  // A navigation leaves redirects to the browser, so that a site which has
  // moved is followed to its new address instead of being served from here.
  const fetched = await fetch(key, { cache: "no-cache", redirect: navigation ? "manual" : "follow" });
  if (fetched.type === "opaqueredirect") {
    await cache.delete(key);
    return fetched;
  }
  if (!fetched.ok || !looksRight(key, fetched)) return fetched;
  const headers = new Headers(fetched.headers);
  headers.set(FETCHED_AT, String(Date.now()));
  // This cache decides freshness from here on. Left as served (GitHub Pages
  // says max-age=600), the browser would reuse its own in-memory copy of a
  // script on reload without ever asking the worker.
  headers.set("cache-control", "no-cache");
  const stored = new Response(await fetched.blob(), {
    status: fetched.status,
    statusText: fetched.statusText,
    headers,
  });
  await cache.put(key, stored.clone());
  return stored;
}

/** Refresh every cached file except `key`, giving up after REFRESH_ALL_MS. */
async function refreshOthers(cache, key) {
  const requests = await cache.keys();
  const all = Promise.all(
    requests.filter((r) => r.url !== key).map((r) => refresh(cache, r.url, false).catch(() => {})),
  );
  await Promise.race([all, new Promise((resolve) => setTimeout(resolve, REFRESH_ALL_MS))]);
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) =>
        // One missing file must not keep the worker from installing.
        Promise.all(
          SHELL.map((path) => refresh(cache, new URL(path, self.registration.scope).href, false).catch(() => {})),
        ),
      )
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      // Only this site's own old caches: the origin may host other apps too.
      .then((names) =>
        Promise.all(names.filter((name) => name.startsWith(PREFIX) && name !== CACHE).map((name) => caches.delete(name))),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);
  // Only this site's own files; suggestion APIs, favicons and remote configs
  // go straight to the network.
  if (request.method !== "GET" || url.origin !== self.location.origin) return;
  if (!url.href.startsWith(self.registration.scope)) return;

  const key = url.origin + url.pathname;
  const navigation = request.mode === "navigate";
  // An explicit reload or cache-busting fetch wants the network's answer.
  const wantsFresh = request.cache === "reload" || request.cache === "no-cache" || request.cache === "no-store";

  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE);
      if (wantsFresh) {
        // Reloading a page asks for the current site, not just the current
        // document: the scripts and config it is about to request must not be
        // older than it is.
        if (navigation) await refreshOthers(cache, key);
        try {
          return await refresh(cache, key, navigation);
        } catch (error) {
          const offline = await cache.match(key);
          if (offline) return offline;
          throw error;
        }
      }
      const cached = await cache.match(key);
      if (!cached) return refresh(cache, key, navigation);
      if (Date.now() - Number(cached.headers.get(FETCHED_AT) || 0) > FRESH_MS) {
        // Refresh behind the response; this keeps the worker alive until it lands.
        event.waitUntil(refresh(cache, key, navigation).catch(() => {}));
      }
      return cached;
    })(),
  );
});
