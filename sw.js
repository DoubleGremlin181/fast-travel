/* Fast Travel — service worker.
 *
 * Makes repeat visits instant and lets the page work offline: every file of
 * this site is answered from the cache straight away and refreshed from the
 * network in the background (stale-while-revalidate). A search from the
 * address bar therefore redirects without waiting on the network at all.
 *
 * The trade-off: after a deploy (or an edit to config.json) the first load
 * still shows the previous version and the next one shows the new one. A
 * reload, or Settings → Configuration → "Check for updates", fetches fresh
 * copies immediately.
 *
 * Query strings are ignored — "/?q=cats" is the same file as "/" — which also
 * means searches are never sent to the host once the worker is installed. */

const CACHE = "fast-travel-v1";
const SHELL = [
  "./",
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

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      // One missing file must not keep the worker from installing.
      .then((cache) => Promise.all(SHELL.map((url) => cache.add(url).catch(() => {}))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) => Promise.all(names.filter((name) => name !== CACHE).map((name) => caches.delete(name))))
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
  // An explicit reload or cache-busting fetch wants the network's answer.
  const wantsFresh = request.cache === "reload" || request.cache === "no-cache" || request.cache === "no-store";

  event.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const cached = await cache.match(key);
      const network = fetch(key, wantsFresh ? { cache: "no-cache" } : {}).then((fetched) => {
        // A navigation may not be answered with a response that was redirected.
        const response = fetched.redirected
          ? new Response(fetched.body, { status: fetched.status, statusText: fetched.statusText, headers: fetched.headers })
          : fetched;
        if (response.ok) cache.put(key, response.clone());
        return response;
      });
      if (cached && !wantsFresh) {
        // Refresh behind the response; keep the worker alive until it lands.
        event.waitUntil(network.catch(() => {}));
        return cached;
      }
      return network.catch((error) => cached || Promise.reject(error));
    }),
  );
});
