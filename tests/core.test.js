// Run with: node --test tests/
//
// The fixtures in tests/fixtures are copied verbatim from
// fast-travel-app/shared/test-fixtures (tools/sync-from-app.mjs). They are the
// same cases the browser extension and the Android app are tested against, so
// passing them is what "parity" means for the parser.

const { test, describe, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");

// core.js reads localStorage lazily; give it an in-memory one.
const memory = new Map();
globalThis.localStorage = {
  getItem: (k) => (memory.has(k) ? memory.get(k) : null),
  setItem: (k, v) => void memory.set(k, String(v)),
  removeItem: (k) => void memory.delete(k),
};

const FT = require("../js/core.js");

const readJson = (...parts) => JSON.parse(readFileSync(join(__dirname, "..", ...parts), "utf8"));
const fixture = (name) => readJson("tests", "fixtures", `${name}.fixtures.json`);
const config = FT.normalizeConfig(readJson("config.json"));

describe("parseCommand — shared fixtures", () => {
  for (const f of fixture("parse-command")) {
    test(f.description, () => {
      const result = FT.parseCommand({ rawQuery: f.input.rawQuery, device: f.input.device, config });
      assert.equal(result.type, f.expected.type);
      for (const key of ["url", "commandId", "matchType", "suggestedTrigger"]) {
        if (f.expected[key] !== undefined) assert.equal(result[key], f.expected[key], key);
      }
    });
  }
});

describe("typo detection — shared fixtures", () => {
  for (const f of fixture("typo-detection")) {
    test(f.description, () => {
      const result = FT.parseCommand({ ...f.input, config });
      assert.equal(result.type, f.expected.type);
      for (const key of ["matchType", "suggestedTrigger"]) {
        if (f.expected[key] !== undefined) assert.equal(result[key], f.expected[key], key);
      }
    });
  }
});

describe("normalizeArgs — shared fixtures", () => {
  for (const f of fixture("normalize")) {
    test(f.description, () => assert.equal(FT.normalizeArgs(f.input, f.steps), f.expected));
  }
});

describe("rankByFrecency — shared fixtures", () => {
  for (const f of fixture("frecency")) {
    test(f.description, () => {
      const history = f.history.map((h) => ({ commandId: h.commandId, timestamp: f.nowMs - h.ageDays * 86400000 }));
      assert.deepEqual(FT.rankByFrecency(f.commandIds, history, f.nowMs), f.expected);
    });
  }
});

describe("buildLuckyUrl — shared fixtures", () => {
  for (const f of fixture("lucky")) {
    test(f.description, () => {
      const cfg = {
        version: 2,
        defaultCommand: f.input.defaultCommand,
        ...(f.input.defaultLuckyUrl != null ? { defaultLuckyUrl: f.input.defaultLuckyUrl } : {}),
        groups: [
          {
            id: "grp",
            name: "Group",
            commands: [
              {
                id: "google",
                triggers: ["g"],
                name: "Google",
                type: "standard",
                routes: [{ devices: "*", defaultUrl: "https://www.google.com" }],
              },
            ],
          },
        ],
        ignoreList: [],
      };
      assert.deepEqual(FT.buildLuckyUrl(cfg, f.input.query), f.expected);
    });
  }
});

describe("resolveIconUrl — shared fixtures", () => {
  for (const f of fixture("icon-resolution").cases) {
    test(f.name, () => assert.equal(FT.resolveIconUrl(f.command, f.device) ?? null, f.expected));
  }
});

describe("config", () => {
  test("the bundled config.json is valid", () => {
    assert.deepEqual(FT.validateConfig(config), []);
  });

  test("every device resolves every command to an allowed URL", () => {
    for (const device of ["Windows", "MacOS", "Linux", "Android", "iOS", "Unknown"]) {
      for (const { cmd } of FT.flattenCommands(config)) {
        const result = FT.parseCommand({ rawQuery: cmd.triggers[0], device, config });
        assert.equal(result.type, "redirect", `${cmd.id} on ${device}`);
        assert.match(result.url, FT.ALLOWED_URL_RE, `${cmd.id} on ${device}`);
      }
    }
  });

  test("validateConfig reports structural and semantic problems", () => {
    const broken = structuredClone(config);
    const [first, second] = broken.groups[0].commands;
    second.triggers = [first.triggers[0].toUpperCase()];
    first.routes[0].defaultUrl = "javascript:alert(1)";
    broken.defaultCommand = "nope";
    const errors = FT.validateConfig(broken).join("\n");
    assert.match(errors, /Duplicate trigger/);
    assert.match(errors, /defaultUrl must be/);
    assert.match(errors, /defaultCommand "nope"/);
    assert.deepEqual(FT.validateConfig({ version: 2, defaultCommand: "g" }), ["groups must be a non-empty array"]);
  });

  test("normalizeConfig rejects documents it cannot use", () => {
    assert.throws(() => FT.normalizeConfig(null));
    assert.throws(() => FT.normalizeConfig({ version: 3, groups: [] }), /version/);
    assert.deepEqual(FT.normalizeConfig({ version: 2, defaultCommand: "g", groups: [] }).ignoreList, []);
  });

  test("a Fast Travel v1 config is migrated to the v2 schema", () => {
    const migrated = FT.normalizeConfig({
      commands: {
        __section_1__: "Search Engines",
        g: {
          name: "Google",
          type: "default",
          routes: [
            {
              supportedDevices: "*",
              defaultUrl: "https://www.google.com",
              customPatterns: [],
              fallbackUrl: "https://www.google.com/search?q={args}",
            },
          ],
        },
        __section_2__: "Social",
        "r/": {
          name: "Subreddit",
          type: "prefix",
          routes: [
            {
              supportedDevices: "*",
              defaultUrl: "https://www.reddit.com/r/{term}",
              fallbackUrl: "https://www.reddit.com/r/{term}/search?q={args}",
            },
          ],
        },
        gh: {
          name: "GitHub",
          type: "default",
          routes: [
            {
              supportedDevices: ["Android"],
              defaultUrl: "https://m.github.com",
              fallbackUrl: "https://m.github.com/search?q={args}",
            },
            {
              supportedDevices: "*",
              defaultUrl: "https://github.com",
              customPatterns: [{ pattern: "u/{user}", targetUrl: "https://github.com/{user}" }],
              fallbackUrl: "https://github.com/search?q={args}",
            },
          ],
        },
      },
    });
    assert.deepEqual(FT.validateConfig(migrated), []);
    assert.deepEqual(
      migrated.groups.map((g) => [g.id, g.name, g.commands.map((c) => c.id)]),
      [
        ["search-engines", "Search Engines", ["g"]],
        ["social", "Social", ["r", "gh"]],
      ],
    );
    const go = (rawQuery, device = "Linux") => FT.parseCommand({ rawQuery, device, config: migrated }).url;
    assert.equal(go("g kittens"), "https://www.google.com/search?q=kittens");
    assert.equal(go("r/technology"), "https://www.reddit.com/r/technology");
    assert.equal(go("r/technology rust"), "https://www.reddit.com/r/technology/search?q=rust");
    assert.equal(go("gh u/octocat"), "https://github.com/octocat");
    assert.equal(go("gh fast travel", "Android"), "https://m.github.com/search?q=fast%20travel");
    assert.equal(go("unknown words"), "https://www.google.com/search?q=unknown%20words");
  });
});

describe("device-local state", () => {
  beforeEach(() => memory.clear());

  test("history keeps the 50 newest searches, newest first", () => {
    for (let i = 0; i < 60; i++) FT.addHistory(` query ${i} `, i % 2 ? "google" : null);
    FT.addHistory("   ", null);
    const history = FT.getHistory();
    assert.equal(history.length, 50);
    assert.deepEqual({ ...history[0], timestamp: 0 }, { query: "query 59", commandId: "google", timestamp: 0 });
    FT.clearHistory();
    assert.deepEqual(FT.getHistory(), []);
  });

  test("the v1 ignore list is carried over once", () => {
    memory.set("typoIgnoreList", JSON.stringify(["Gti", "wat"]));
    FT.addLocalIgnore("  NPM ");
    assert.deepEqual(FT.loadLocalIgnores(), ["gti", "wat", "npm"]);
    assert.equal(memory.has("typoIgnoreList"), false);
    FT.removeLocalIgnore("WAT");
    assert.deepEqual(FT.loadLocalIgnores(), ["gti", "npm"]);
  });

  test("dismissals auto-ignore a trigger at the threshold unless pinned", () => {
    const typo = () => FT.parseCommand({ rawQuery: "gg cats", device: "Linux", config, ignoreList: FT.currentIgnoreList() });
    assert.equal(typo().type, "typo");
    FT.incrementCandidate("GG");
    FT.incrementCandidate("gg");
    assert.equal(typo().type, "typo");
    FT.incrementCandidate("gg");
    assert.equal(typo().matchType, "default-search");

    FT.setDoNotIgnore("gg", true);
    assert.equal(typo().type, "typo");
    FT.setDoNotIgnore("gg", false);
    FT.setAutoIgnoreThreshold(99);
    assert.equal(FT.getAutoIgnoreThreshold(), 20);
    assert.equal(typo().type, "typo");

    FT.decrementCandidate("gg");
    assert.deepEqual(FT.loadCandidates(), { gg: { count: 2, doNotIgnore: false } });
    FT.removeCandidate("gg");
    FT.setDoNotIgnore("never-seen", false);
    FT.decrementCandidate("never-seen");
    assert.deepEqual(FT.loadCandidates(), {});
    FT.setDoNotIgnore("pinned", true);
    assert.deepEqual(FT.loadCandidates(), { pinned: { count: 0, doNotIgnore: true } });
  });

  test("a permanently ignored trigger is searched as typed", () => {
    FT.addLocalIgnore("gg");
    const result = FT.parseCommand({ rawQuery: "gg cats", device: "Linux", config, ignoreList: FT.currentIgnoreList() });
    assert.equal(result.url, "https://www.google.com/search?q=gg%20cats");
  });

  test("a custom config round-trips through storage", () => {
    assert.equal(FT.getCustomConfig(), null);
    assert.equal(FT.saveCustomConfig("remote", config, "https://example.com/config.json"), true);
    const stored = FT.getCustomConfig();
    assert.equal(stored.source, "remote");
    assert.equal(stored.url, "https://example.com/config.json");
    assert.equal(stored.config.defaultCommand, config.defaultCommand);
    FT.clearCustomConfig();
    assert.equal(FT.getCustomConfig(), null);
  });

  test("appearance falls back to defaults for unknown values", () => {
    memory.set("fast-travel-appearance", JSON.stringify({ mode: "sepia", variant: "glass", accent: "red" }));
    assert.deepEqual(FT.getAppearance(), { mode: "system", variant: "glass", shape: "pill", accent: undefined });
  });
});

describe("hostile and damaged input", () => {
  beforeEach(() => memory.clear());

  const resolve = (rawQuery, cfg = config) => FT.resolveQuery(cfg, "Linux", rawQuery, []);
  const withCommand = (patch) => {
    const cfg = structuredClone(config);
    Object.assign(cfg.groups[0].commands[0], patch);
    return cfg;
  };

  test("an address no browser can open becomes a search for the text", () => {
    for (const q of ["localhost:99999", "example.com:70000", "1.2.3.4:65536", "http://foo:bar", "https://[", "http://%"]) {
      // The parser, like the extension's, reads these as URLs…
      assert.equal(FT.parseCommand({ rawQuery: q, device: "Linux", config }).matchType, "url", q);
      // …but what the page acts on is always something it can navigate to.
      const result = resolve(q);
      assert.equal(result.url, "https://www.google.com/search?q=" + encodeURIComponent(q), q);
      assert.equal(result.matchType, "default-search", q);
    }
    assert.equal(resolve("kavi.sh").url, "https://kavi.sh");
    assert.equal(resolve("localhost:3000").url, "https://localhost:3000");
  });

  test("isNavigable allows only openable URLs with an allowed scheme", () => {
    for (const url of ["https://example.com/a?b=c", "http://localhost:3000", "mailto:a@b.c", "tel:123", "file:///tmp"]) {
      assert.equal(FT.isNavigable(url), true, url);
    }
    for (const url of ["javascript:alert(1)", "data:text/html,x", " https://example.com", "https://[", "https:javascript:x", "", null, 5]) {
      assert.equal(FT.isNavigable(url), false, String(url));
    }
  });

  test("a query the config cannot route anywhere usable resolves to nothing, not a throw", () => {
    const cfg = withCommand({ routes: [{ devices: "*", defaultUrl: "https://[", searchUrl: "https://[{query}" }] });
    assert.equal(resolve("anything at all", cfg).type, "none");
  });

  test("validateConfig rejects what would break searching", () => {
    const cases = [
      [{ ...config, ignoreList: [5] }, /ignoreList must be an array of words/],
      [{ ...config, ignoreList: [null] }, /ignoreList/],
      [{ ...config, groups: [null] }, /groups\[0\]/],
      [{ ...config, defaultLuckyUrl: "https://[{query}" }, /defaultLuckyUrl/],
      [withCommand({ normalize: "lower" }), /normalize must be a list/],
      [withCommand({ iconUrl: 5 }), /iconUrl must be an http\(s\) URL/],
      [withCommand({ iconUrl: "javascript:alert(1)" }), /iconUrl/],
      [withCommand({ iconOverrides: [{ devices: ["iOS"], iconUrl: {} }] }), /icon override/],
      [withCommand({ suggestionsApi: "javascript:{query}" }), /suggestionsApi/],
      [withCommand({ routes: [{ devices: "*", defaultUrl: "https:javascript:x" }] }), /defaultUrl must be a valid/],
      [withCommand({ routes: [{ devices: "*", defaultUrl: "https://a.example", searchUrl: "https://a.example:port/{query}" }] }), /searchUrl/],
      [withCommand({ color: { toString: 0 } }), /color must be a hex color/],
      [{ ...config, groups: [{ ...config.groups[0], color: "red" }, ...config.groups.slice(1)] }, /color must be a hex color/],
    ];
    for (const [cfg, expected] of cases) assert.match(FT.validateConfig(cfg).join("\n"), expected);
  });

  const withPattern = (match, url = "https://a.example/") =>
    withCommand({ routes: [{ devices: "*", defaultUrl: "https://a.example", patterns: [{ match, url }] }] });

  test("patterns that would be slow to match are rejected, and only those", () => {
    for (const match of [
      "{a}{b}",
      "{a:1-9}{b:1-9}",
      "x{a}{b}/y",
      "{a}-{b}-{c}-{d}-{e}-{f}",
      "a{a}a{b}a{c}a{d}a{e}a{f}!",
    ]) {
      assert.match(FT.validateConfig(withPattern(match)).join("\n"), /too slow to match/, match);
    }
    for (const match of [
      "u/{user}",
      "{email} {subject} {body}",
      "{y:4}{m:2}{d:2}",
      "{a:3}{rest}",
      "{a}/{b}/{c}/{d}/{e}/{f}/{g}/{h}",
      "{a} {b} {c} {d} {e}",
    ]) {
      assert.deepEqual(FT.validateConfig(withPattern(match)), [], match);
    }
    // The worst pattern still allowed stays fast on a long, hostile query.
    const cfg = withPattern("a{a}a{b}a{c}a{d}!");
    const started = Date.now();
    FT.parseCommand({ rawQuery: "g " + "a".repeat(200), device: "Linux", config: cfg });
    assert.ok(Date.now() - started < 3000, `took ${Date.now() - started} ms`);
  });

  test("templates with a placeholder where only digits parse are accepted", () => {
    for (const url of ["http://localhost:{port}/", "http://[fe80::{n}]/", "https://{host}.example.com/{path}?q={q}#{frag}"]) {
      const cfg = withCommand({
        routes: [{ devices: "*", defaultUrl: "https://a.example", patterns: [{ match: "{port} {n} {host} {path} {q}/{frag}", url }] }],
      });
      assert.deepEqual(FT.validateConfig(cfg), [], url);
    }
  });

  test("the parser tolerates values the validator would have rejected", () => {
    const cfg = withCommand({ normalize: "lower" });
    cfg.ignoreList = [5, null, "ok"];
    assert.equal(FT.parseCommand({ rawQuery: "g Cats", device: "Linux", config: cfg }).url, "https://www.google.com/search?q=Cats");
    assert.equal(FT.parseCommand({ rawQuery: "hello world", device: "Linux", config: cfg }).matchType, "default-search");
  });

  test("damaged stored history and ignore data are skipped, not thrown on", () => {
    memory.set("fast-travel-history", JSON.stringify([null, 5, { query: 7 }, { query: "ok", commandId: null, timestamp: 1 }]));
    assert.deepEqual(FT.getHistory(), [{ query: "ok", commandId: null, timestamp: 1 }]);
    memory.set("fast-travel-history", "{not json");
    assert.deepEqual(FT.getHistory(), []);

    memory.set("fast-travel-auto-ignore", JSON.stringify({ gg: null, x: 3, ok: { count: 4, doNotIgnore: "yes" } }));
    assert.deepEqual(FT.loadCandidates(), { ok: { count: 4, doNotIgnore: false } });
    memory.set("fast-travel-local-ignore", JSON.stringify([1, null, "word"]));
    assert.deepEqual(FT.currentIgnoreList(), ["word", "ok"]);
    memory.set("fast-travel-suggestions-prefs", JSON.stringify("nonsense"));
    assert.deepEqual(FT.getSuggestionsPrefs(), { engineSuggestions: true, blendFtHistory: true });
  });

  test("a stored config that does not validate is dropped", () => {
    for (const stored of [
      { config: { version: 2, groups: [null] } },
      { source: "local", config: { version: 2, defaultCommand: "g", groups: [{ id: "a", name: "A", commands: [{}] }] } },
      { source: "local", config: withCommand({ routes: [{ devices: "*", defaultUrl: "javascript:alert(1)" }] }) },
      { source: "remote", url: "javascript:alert(1)", config },
      { source: "somewhere", config },
      "nonsense",
      [],
    ]) {
      memory.set("fast-travel-config", JSON.stringify(stored));
      assert.equal(FT.getCustomConfig(), null);
      assert.equal(memory.has("fast-travel-config"), false);
    }
  });
});

test("isFastTravelRedirectUrl only matches links that re-run a search", () => {
  assert.equal(FT.isFastTravelRedirectUrl("https://fast-travel.kavi.sh/?q=gh"), true);
  assert.equal(FT.isFastTravelRedirectUrl("https://someone.github.io/fast-travel/?q=gh"), true);
  assert.equal(FT.isFastTravelRedirectUrl("https://fast-travel.kavi.sh/settings.html"), false);
  assert.equal(FT.isFastTravelRedirectUrl("https://example.com/?q=fast-travel"), false);
  assert.equal(FT.isFastTravelRedirectUrl("not a url"), false);
});
