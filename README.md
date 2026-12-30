# Fast Travel

**Supercharge your search bar**

Fast Travel turns your search bar into a command line for the web. Define short triggers and jump straight to the sites and searches you use most. This repository is the self-hosted web version: a static page you can host on GitHub Pages and set as your browser's search engine. No server, no accounts, no tracking.

| Type… | …and go to |
|---|---|
| `g kittens` | a Google search for "kittens" |
| `ddg privacy` | the same search on DuckDuckGo |
| `r/technology` | the r/technology subreddit |
| `$AAPL` | an Apple stock quote |
| `yt lofi beats` | a YouTube search |
| `gh u/DoubleGremlin181` | a GitHub user search |
| `ap balatro` | the app on the right store for your device |
| `kavi.sh` | that site, directly |
| `hn` | Hacker News |

> Prefer something you install? [fast-travel-app](https://github.com/DoubleGremlin181/fast-travel-app) is the same idea as a browser extension (Firefox, Chrome) and a native Android app. This site shares its command format, default commands, parsing rules and look with them; [the differences are below](#this-site-or-the-app).

## Features

- **Command-based navigation** — short triggers route to any site or search you set up; anything else goes to your default search engine.
- **Fast** — a search from the address bar is redirected before the page even renders. After the first visit a service worker answers from cache, so the redirect doesn't wait on the network at all (and works offline).
- **Inline suggestions** — command matches, your recent searches and search-engine autocomplete as you type, with full keyboard navigation.
- **"I'm feeling lucky"** — <kbd>Ctrl</kbd>/<kbd>Cmd</kbd>+<kbd>Enter</kbd> opens the first result (the config's `defaultLuckyUrl`).
- **Bring your own config** — edit `config.json` in your fork, point the page at a JSON file hosted anywhere, import a file, or edit the JSON in the page. The same file works in the extension and the Android app.
- **Device-aware routing** — one command can resolve differently per device (`ap` searches Steam on desktop, the Play Store on Android, the App Store on iOS).
- **Typo detection** — a mistyped trigger gets a "did you mean" prompt, with an ignore list that also learns from the prompts you dismiss.
- **Quick commands** — chips for the commands you use most, ranked by frequency and recency.
- **Themes** — light / dark / system, nine styles and four search-bar shapes.
- **Private by design** — settings and history stay in your browser's local storage.

## This site or the app?

Both resolve the same commands from the same config in the same way. What differs is where they run, and so what they can reach.

| | This site (`fast-travel`) | Extension and Android app ([`fast-travel-app`](https://github.com/DoubleGremlin181/fast-travel-app)) |
|---|---|---|
| What it is | A static web page you set as your search engine | A browser extension and a native Android app |
| Getting it | Fork, deploy to GitHub Pages, add it as a search engine | Firefox Add-ons, Google Play, or GitHub Releases (Chrome) |
| Hosting | Yours (GitHub Pages or any static host) | None |
| Works in | Any browser that accepts a custom search engine | Firefox, Chromium browsers, Android |
| Commands and parsing | Identical: same config format, same default commands, same shared test cases | Identical |
| Changing commands | `config.json` in your fork, a config URL, a file, or the JSON editor in settings | A config URL, a file, or a visual editor |
| Suggestions while typing | On the page, from engines that let a web page read them (Google, YouTube, Wikipedia, Urban Dictionary); others show the default engine's | From every command's own engine, plus your browser history if you allow it |
| Address bar | Runs the command when you press Enter; no command suggestions as you type | The same, plus an `ft` keyword with live command suggestions |
| New tab page | No | Yes |
| "I'm feeling lucky" | Opens the lucky URL; Google may show its redirect notice first | Goes straight to the result |
| On Android | A web page | Home-screen widget; opens installed apps directly |
| Themes | Light / dark / system, nine styles, four shapes | The same, with a full Material You palette |
| Where your data lives | This browser's local storage | The extension's or app's own storage |

- **Use this site** if you want no extension, any-browser support, or something you host and control yourself.
- **Use the app** if you want a new tab page, suggestions in the address bar, or a native Android app.

One hosted config file can drive all of them: point each at the same config URL.

## Setup

1. **Fork the repository.**

2. **Deploy on GitHub Pages.**
   - Set your domain in `Settings > Pages > Custom domain`, or edit the `CNAME` file.
   - A subdomain (`fast-travel.yourdomain.com`) or a root domain works best. A subdirectory deployment (`yourdomain.com/fast-travel`) works too, but not every platform recognizes subdirectory URLs as search engines.
   - No custom domain? Delete the `CNAME` file (it names this project's domain); your site is then at `<you>.github.io/fast-travel`.
   - Changing or deleting `CNAME` triggers a workflow that updates the site's address in `index.html` and `opensearch.xml`. If it fails, allow GitHub Actions write access in the repository settings.

3. **Optional — make the commands yours.** Edit `config.json` (see [Configuration](#configuration)).

4. **Make it your search engine.** Open your page and go to **Settings (⚙) → Set as default**: it shows the exact search URL for your deployment and the steps for your browser. In short:

   <details>
   <summary><strong>Chrome, Edge, Brave (desktop)</strong></summary>

   1. Open **Settings > Search engine > Manage search engines and site search** (`chrome://settings/searchEngines`).
   2. Next to "Site search", click **Add**.
   3. Name: `Fast Travel`, shortcut: e.g. `ft`, URL: `https://fast-travel.yourdomain.com/?q=%s`
   4. Open the new entry's menu and choose **Make default**.
   </details>

   <details>
   <summary><strong>Chrome on Android / iOS</strong></summary>

   1. Visit your Fast Travel page and run any search from it. (Don't skip this step.)
   2. Open **⋮ > Settings > Search engine**.
   3. Select **Fast Travel** under "Recently visited".
   </details>

   <details>
   <summary><strong>Firefox (desktop)</strong></summary>

   1. Visit your Fast Travel page, right-click the address bar and choose **Add "Fast Travel"**.
   2. Open **Settings > Search**.
   3. Under "Default Search Engine", select **Fast Travel**.
   </details>

   <details>
   <summary><strong>Firefox on Android / iOS</strong></summary>

   1. Open **⋮ > Settings > Search > Default search engine**.
   2. Tap **Add search engine**, name it `Fast Travel` and enter `https://fast-travel.yourdomain.com/?q=%s`.
   3. Select Fast Travel.
   </details>

## How commands work

- **`<trigger>`** opens the command's page: `g` opens Google.
- **`<trigger> <query>`** searches it: `g kittens`.
- **Patterns** give a command sub-commands: `yt subs` opens your subscriptions, `gh u/DoubleGremlin181` searches GitHub users.
- **Prefix commands** attach directly to the term: `r/technology`, `$AAPL`. Extra words search within it: `r/technology rust`.
- **Redirect commands** only match on their own (`ip` opens a what's-my-IP page); with more words (`ip address lookup`) they are an ordinary search.
- **A bare address** (`kavi.sh`, `localhost:3000`, `https://…`) is opened directly.
- **Anything else** is searched with the default command.

If the first word is one or two letters off from a trigger (and isn't a common English word or on your ignore list), Fast Travel asks before guessing:

| Key | Action |
|---|---|
| <kbd>Y</kbd> | Use the suggested command |
| <kbd>Enter</kbd> | Search what you typed with the default command. Counts as a dismissal: after three (configurable) the word is ignored automatically |
| <kbd>I</kbd> | Ignore the word permanently |

Manage both lists under **Settings → Ignore list**.

In the search bar: <kbd>↑</kbd>/<kbd>↓</kbd> move through suggestions (with <kbd>Ctrl</kbd>/<kbd>Cmd</kbd>: jump between sections), <kbd>Tab</kbd> completes without searching, <kbd>Esc</kbd> restores what you typed.

## Configuration

Commands live in `config.json`, in the Fast Travel v2 format described by [`config.schema.json`](config.schema.json). The file is identical to the default config of the extension and the Android app.

```jsonc
{
  "version": 2,
  "defaultCommand": "g",                    // trigger used when nothing else matches
  "defaultSuggestionsApi": "https://…{query}",
  "defaultLuckyUrl": "https://…{query}…",   // Ctrl/Cmd+Enter
  "ignoreList": [],                         // words never treated as typos
  "groups": [
    {
      "id": "dev-tools",
      "name": "Dev Tools",
      "color": "#C2185B",                   // tints the group's chips
      "commands": [
        {
          "id": "gh",
          "triggers": ["gh"],               // first is primary, the rest are aliases
          "name": "GitHub",
          "type": "standard",               // "standard" | "prefix" | "redirect"
          "iconUrl": "https://…",
          "suggestionsApi": "https://…{query}",
          "normalize": ["trim"],            // optional clean-up of the query
          "routes": [
            {
              "devices": "*",               // or ["Windows", "MacOS", "Linux", "Android", "iOS", "Unknown"]
              "defaultUrl": "https://github.com",
              "searchUrl": "https://github.com/search?q={query}",
              "patterns": [
                { "match": "u/{username}", "url": "https://github.com/{username}" }
              ]
            }
          ]
        }
      ]
    }
  ]
}
```

- **Routes** are picked per device: an exact device match first, then `"*"`, then a route listing `"Unknown"`.
- **Patterns** are tried before `searchUrl`. `{name}` matches up to the next `/`; `{name:3}` and `{name:2-4}` constrain the length.
- **Prefix commands** use `{term}` in `defaultUrl` and `{term}` + `{query}` in `searchUrl`.
- Allowed URL schemes: `http`, `https`, `mailto`, `tel`, `file`. Browsers do not let a web page open `file:` links, so those commands (`fl` in the default config) cannot work here; they explain that instead.
- A config loaded from a URL or a file is checked before it is used, and rejected if anything in it is malformed. A pattern needs text between its placeholders, and may have at most four that are not followed by a `/` (more would make matching a long query slow).

There are four ways to change the active config, all under **Settings → Configuration**:

| | Where it lives | Good for |
|---|---|---|
| Edit `config.json` in your fork | Your deployment | Your own instance, every browser |
| **Config URL** | A JSON file hosted anywhere that allows cross-origin requests (a raw GitHub or gist URL does); re-downloaded daily | One config shared with the extension / Android app, or using someone else's deployment with your commands |
| **Import file** | This browser | Trying a config out |
| **Edit as JSON** | This browser | Quick local changes |

**Upgrading a fork from Fast Travel v1:** an old-format `config.json` keeps working — it is converted on load. To move to the new format, open your page and use **Settings → Configuration → Export current config**, then commit the result as `config.json`. Your v1 typo ignore list is carried over automatically.

Adding `debug=true` to the URL (`/?q=gh&debug=true`) logs how the query was resolved, checks the config for problems, and delays the redirect by 3 seconds.

## How it stays fast

- `index.html` starts downloading `config.json` and runs the parser (`js/core.js`) at the top of `<head>`, ahead of any stylesheet, and the rest of the page downloads alongside them. A `?q=` search is resolved as soon as the config arrives and redirects without anything being drawn. (It gives the rest of the page up to 150 ms to finish arriving first, so that if the destination never replaces the page — it opened an app, or was a download — you are left with a working search page rather than a blank one.)
- `sw.js` caches the whole site and answers from the cache first. The catch: after you deploy a change, visitors keep the cached copy for up to five minutes, and the first load after that still shows it while the new one is fetched in the background. Reloading the page fetches the whole site fresh at once, and **Settings → Configuration → Check for updates** does the same for `config.json`.
- No build step, no framework, no dependencies: what is in the repository is what is served.

## Suggestions and privacy

- Your history (the last 50 searches), settings and ignore lists are kept in `localStorage` and never leave the browser. Clear history from the recent-searches list or **Settings → History**.
- With the service worker installed, your searches are not sent to the host of the page either: the redirect is computed locally.
- Search-engine autocomplete sends what you type to that engine's suggestion API as you type (Google by default). Turn it off under **Settings → Suggestions**.
- A web page can only read suggestion APIs that permit it. Google, YouTube, Wikipedia and Urban Dictionary work; engines that don't allow it (DuckDuckGo, Bing) show the default engine's suggestions instead. Google's API is read with JSONP, which is permitted for Google's suggestion host only.
- "I'm feeling lucky" opens the lucky URL directly. Google may show its redirect notice first; the extension can skip that, a web page cannot.

## Development

```bash
python3 -m http.server 8000      # any static server works; then open http://localhost:8000
node --test                      # parser, config and storage tests
```

| Path | |
|---|---|
| `index.html`, `css/search.css`, `js/app.js` | The search page |
| `settings.html`, `css/settings.css`, `js/settings.js` | Settings |
| `js/core.js` | Parser, config loading, storage, the `?q=` redirect |
| `js/ui.js`, `css/theme.css` | Shared helpers and design tokens |
| `js/data.js` | Generated: common words and TLDs |
| `sw.js` | Service worker |
| `config.json`, `config.schema.json` | Default commands and their schema |

`config.json`, `config.schema.json`, `js/data.js` and `tests/fixtures/` come from [fast-travel-app](https://github.com/DoubleGremlin181/fast-travel-app)'s `shared/` directory. The fixtures are the same cases the extension and the Android app are tested against, so the three stay behaviourally identical.

The **Sync config from fast-travel-app** workflow re-imports them every Monday and commits the result if the tests pass. It only runs on a schedule in this repository, never in a fork, so it will not overwrite a `config.json` you have customized; run it by hand from the Actions tab if you want the upstream defaults. To do the same locally:

```bash
node tools/sync-from-app.mjs ../fast-travel-app && node --test
```

## Credits

Thanks to [Ten Blue Links](https://tenbluelinks.org/) for serving as a valuable reference on how to replace the default search engine.
