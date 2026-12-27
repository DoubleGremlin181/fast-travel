/* Fast Travel — core: command parser, config loading, device-local storage and
 * the "?q=" redirect fast path.
 *
 * The parsing half is a line-for-line port of the browser extension's
 * extension/src/core (parser, lucky, frecency, icon, effective-ignore-list) in
 * github.com/DoubleGremlin181/fast-travel-app, and is held to the same shared
 * fixtures (see tests/). Keep the two in step.
 *
 * Loaded as a blocking classic script in <head>, before any stylesheet, so a
 * search arriving from the address bar is redirected before anything paints.
 * No DOM access beyond <html> attributes. Also loadable from Node for tests. */
(function (root, factory) {
  var isNode = typeof module === "object" && module.exports;
  var api = factory(root, isNode ? require("./data.js") : root.FT_DATA);
  if (isNode) module.exports = api;
  else {
    root.FT = api;
    api.start();
  }
})(typeof self !== "undefined" ? self : globalThis, function (root, DATA) {
  "use strict";

  var COMMON_WORDS = new Set(DATA.commonWords);
  var TLDS = new Set(DATA.tlds);

  var DEVICES = ["Windows", "MacOS", "Linux", "Android", "iOS", "Unknown"];
  var COMMAND_TYPES = ["standard", "prefix", "redirect"];
  var NORMALIZE_STEPS = ["trim", "collapseSpaces", "stripSpaces", "lower", "upper", "snake", "camel"];
  /** Schemes a command may navigate to. */
  var ALLOWED_URL_RE = /^(https?|mailto|tel|file):/i;

  // ---------------------------------------------------------------- parser

  function detectDevice() {
    var nav = root.navigator || {};
    var ua = String(nav.userAgent || "").toLowerCase();
    if (ua.includes("android")) return "Android";
    if (ua.includes("iphone") || ua.includes("ipad")) return "iOS";
    // iPadOS Safari reports a Mac user agent; touch points give it away.
    if (ua.includes("mac")) return nav.maxTouchPoints > 1 ? "iOS" : "MacOS";
    if (ua.includes("win")) return "Windows";
    if (ua.includes("linux")) return "Linux";
    return "Unknown";
  }

  /** Apply an ordered list of normalize transforms to the args string. */
  function normalizeArgs(argsStr, steps) {
    if (!Array.isArray(steps) || steps.length === 0) return argsStr;
    var out = argsStr;
    steps.forEach(function (step) {
      if (step === "trim") out = out.trim();
      else if (step === "collapseSpaces") out = out.replace(/\s+/g, " ");
      else if (step === "stripSpaces") out = out.replace(/\s+/g, "");
      else if (step === "lower") out = out.toLowerCase();
      else if (step === "upper") out = out.toUpperCase();
      else if (step === "snake") out = out.replace(/\s+/g, "_").toLowerCase();
      else if (step === "camel") {
        var parts = out.split(/\s+/).filter(Boolean);
        out = parts
          .map(function (p, i) {
            return i === 0 ? p.toLowerCase() : p.charAt(0).toUpperCase() + p.slice(1).toLowerCase();
          })
          .join("");
      }
    });
    return out;
  }

  /** Every command with the color of the group it lives in, in config order. */
  function flattenCommands(config) {
    var out = [];
    config.groups.forEach(function (group) {
      (group.commands || []).forEach(function (cmd) {
        out.push({ cmd: cmd, group: group, groupColor: group.color });
      });
    });
    return out;
  }

  /** Lowercased trigger -> command, across all groups. */
  function buildTriggerMap(config) {
    var map = new Map();
    config.groups.forEach(function (group) {
      (group.commands || []).forEach(function (cmd) {
        cmd.triggers.forEach(function (trigger) {
          map.set(trigger.toLowerCase(), cmd);
        });
      });
    });
    return map;
  }

  /** Route for a device: exact device match, then "*", then "Unknown". */
  function findRoute(routes, device) {
    var listed = function (name) {
      return routes.find(function (r) {
        return Array.isArray(r.devices) && r.devices.includes(name);
      });
    };
    return (
      listed(device) ||
      routes.find(function (r) {
        return r.devices === "*";
      }) ||
      listed("Unknown") ||
      null
    );
  }

  function substitute(template, key, value) {
    return template.split("{" + key + "}").join(encodeURIComponent(value));
  }

  var PLACEHOLDER_SRC = "\\{(\\w+)(?::(\\d+)(?:-(\\d+))?)?\\}";
  var MAX_OPEN_PLACEHOLDERS = 4;

  /** Would matching this pattern against a long query take unreasonably long?
   * A placeholder is "open" when the regex engine has to guess where it ends:
   * it has no fixed length ({name} or {name:2-9}, unlike {name:4}) and is not
   * closed off by a "/" (which it can never contain) or the end of the
   * pattern. Each open one multiplies the work, and two in a row with nothing
   * between them are the worst case. */
  function isSlowPattern(matchStr) {
    var re = new RegExp(PLACEHOLDER_SRC, "g");
    var open = 0;
    var previousOpenEnd = -1;
    var m;
    while ((m = re.exec(matchStr)) !== null) {
      var end = m.index + m[0].length;
      var guesses = m[2] === undefined || m[3] !== undefined;
      if (!guesses) continue;
      if (m.index === previousOpenEnd) return true;
      previousOpenEnd = end;
      if (end < matchStr.length && matchStr.charAt(end) !== "/") open++;
    }
    return open > MAX_OPEN_PLACEHOLDERS;
  }

  function escapeRegex(literal) {
    return literal.replace(/[[\\^$.|?*+(){}]/g, "\\$&");
  }

  /** "r/{sub}" -> anchored regex with positional groups + placeholder names.
   * {name} matches up to the next "/", {name:N} / {name:N-M} bound the length. */
  function compilePattern(matchStr) {
    var re = new RegExp(PLACEHOLDER_SRC, "g");
    var placeholders = [];
    var regexStr = "";
    var last = 0;
    var m;
    while ((m = re.exec(matchStr)) !== null) {
      placeholders.push(m[1]);
      regexStr += escapeRegex(matchStr.slice(last, m.index));
      if (m[2] === undefined) regexStr += "([^/]+)";
      else if (m[3] === undefined) regexStr += "([^\\s/]{" + m[2] + "})";
      else regexStr += "([^\\s/]{" + m[2] + "," + m[3] + "})";
      last = m.index + m[0].length;
    }
    regexStr += escapeRegex(matchStr.slice(last));
    return { regex: new RegExp("^" + regexStr + "$", "i"), placeholders: placeholders };
  }

  function tryPatternMatch(route, argsStr) {
    var patterns = route.patterns || [];
    for (var i = 0; i < patterns.length; i++) {
      var compiled = compilePattern(patterns[i].match);
      var match = argsStr.match(compiled.regex);
      if (!match) continue;
      var url = patterns[i].url;
      compiled.placeholders.forEach(function (key, idx) {
        if (match[idx + 1] !== undefined) url = substitute(url, key, match[idx + 1]);
      });
      return url;
    }
    return null;
  }

  function levenshtein(a, b) {
    var prev = [];
    for (var j = 0; j <= b.length; j++) prev[j] = j;
    for (var i = 1; i <= a.length; i++) {
      var cur = [i];
      for (var k = 1; k <= b.length; k++) {
        cur[k] = Math.min(prev[k] + 1, cur[k - 1] + 1, prev[k - 1] + (a[i - 1] === b[k - 1] ? 0 : 1));
      }
      prev = cur;
    }
    return prev[b.length];
  }

  /** Closest non-prefix trigger within distance 1 (inputs up to 5 chars) or 2. */
  function findTypoSuggestion(input, triggerMap, ignoreList) {
    var lower = input.toLowerCase();
    if (COMMON_WORDS.has(lower)) return null;
    if (
      ignoreList.some(function (ignored) {
        return String(ignored).toLowerCase() === lower;
      })
    ) {
      return null;
    }
    var threshold = lower.length <= 5 ? 1 : 2;
    var best = null;
    triggerMap.forEach(function (command, trigger) {
      if (command.type === "prefix") return;
      var distance = levenshtein(lower, trigger);
      if (distance > 0 && distance <= threshold && (best === null || distance < best.distance)) {
        best = { trigger: trigger, command: command, distance: distance };
      }
    });
    return best;
  }

  var LABEL_RE = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/;
  var PORT_RE = /^\d{1,5}$/;
  var OCTET_RE = /^\d{1,3}$/;

  function isIPv4(host) {
    var octets = host.split(".");
    return (
      octets.length === 4 &&
      octets.every(function (o) {
        return OCTET_RE.test(o) && parseInt(o, 10) <= 255;
      })
    );
  }

  /** A single token that is an http(s) URL, or a bare host[:port][/path] whose
   * host is localhost, an IPv4 address or ends in a known TLD. */
  function tryUrlDetection(query) {
    if (query === "" || /\s/.test(query)) return null;
    var asUrl = function (url) {
      return { type: "redirect", url: url, commandId: null, matchType: "url" };
    };
    if (/^https?:\/\//i.test(query)) return /^https?:\/\/./i.test(query) ? asUrl(query) : null;

    var cut = query.search(/[/?#]/);
    var authority = cut === -1 ? query : query.slice(0, cut);
    var host = authority;
    var colon = authority.indexOf(":");
    if (colon !== -1) {
      host = authority.slice(0, colon);
      if (!PORT_RE.test(authority.slice(colon + 1))) return null;
    }
    if (host === "") return null;

    var hostLower = host.toLowerCase();
    if (hostLower === "localhost" || isIPv4(hostLower)) return asUrl("https://" + query);
    var labels = hostLower.split(".");
    if (labels.length < 2) return null;
    if (
      !labels.every(function (label) {
        return LABEL_RE.test(label);
      })
    ) {
      return null;
    }
    return TLDS.has(labels[labels.length - 1]) ? asUrl("https://" + query) : null;
  }

  function redirect(url, commandId, matchType) {
    return { type: "redirect", url: url, commandId: commandId, matchType: matchType };
  }

  function tryPrefixCommands(query, triggerMap, device) {
    var prefixes = [];
    triggerMap.forEach(function (command, trigger) {
      if (command.type === "prefix") prefixes.push([trigger, command]);
    });
    // Longest first, so "ra/" wins over "r/".
    prefixes.sort(function (a, b) {
      return b[0].length - a[0].length;
    });
    var lowerQuery = query.toLowerCase();
    for (var i = 0; i < prefixes.length; i++) {
      var trigger = prefixes[i][0];
      var command = prefixes[i][1];
      if (!lowerQuery.startsWith(trigger)) continue;
      var route = findRoute(command.routes, device);
      if (!route) continue;
      var rest = query.slice(trigger.length).trim();
      if (rest === "") return redirect(route.defaultUrl, command.id, "prefix");
      var parts = rest.split(/\s+/);
      var extra = parts.slice(1).join(" ");
      if (extra && route.searchUrl) {
        return redirect(substitute(substitute(route.searchUrl, "term", parts[0]), "query", extra), command.id, "prefix");
      }
      return redirect(substitute(route.defaultUrl, "term", parts[0]), command.id, "prefix");
    }
    return null;
  }

  function defaultCommandRoute(config, triggerMap, device) {
    var cmd = triggerMap.get(String(config.defaultCommand).toLowerCase());
    var route = cmd ? findRoute(cmd.routes, device) : null;
    return route ? { cmd: cmd, route: route } : null;
  }

  function makeDefaultSearch(config, triggerMap, device, query) {
    var found = defaultCommandRoute(config, triggerMap, device);
    if (found) {
      return redirect(
        found.route.searchUrl ? substitute(found.route.searchUrl, "query", query) : found.route.defaultUrl,
        found.cmd.id,
        "default-search",
      );
    }
    // Unreachable with a valid config: defaultCommand could not be resolved.
    return redirect("https://www.google.com/search?q=" + encodeURIComponent(query), null, "default-search");
  }

  /**
   * Resolve a raw query to a redirect, or to a typo suggestion.
   * input: { rawQuery, device, config, ignoreList? }
   */
  function parseCommand(input) {
    var config = input.config;
    var device = input.device;
    var ignoreList = input.ignoreList || [];
    var query = input.rawQuery.trim();
    var triggerMap = buildTriggerMap(config);

    if (query === "") {
      var home = defaultCommandRoute(config, triggerMap, device);
      return home
        ? redirect(home.route.defaultUrl, home.cmd.id, "exact")
        : redirect("https://www.google.com", null, "default-search");
    }

    // 1. Prefix commands ("r/askreddit", "$AAPL").
    var prefixResult = tryPrefixCommands(query, triggerMap, device);
    if (prefixResult) return prefixResult;

    // 2. First token is a trigger.
    var parts = query.split(/\s+/);
    var trigger = parts[0].toLowerCase();
    var args = parts.slice(1);
    var argsStr = args.join(" ");
    var command = triggerMap.get(trigger);

    if (command && command.type === "redirect") {
      // Hard match only: with args it is an ordinary search.
      var target = args.length === 0 ? findRoute(command.routes, device) : null;
      return target
        ? redirect(target.defaultUrl, command.id, "exact")
        : makeDefaultSearch(config, triggerMap, device, query);
    }

    if (command && command.type === "standard") {
      var route = findRoute(command.routes, device);
      if (!route) return makeDefaultSearch(config, triggerMap, device, query);
      if (args.length === 0) return redirect(route.defaultUrl, command.id, "exact");
      var normalized = normalizeArgs(argsStr, command.normalize);
      var patternUrl = tryPatternMatch(route, normalized);
      if (patternUrl) return redirect(patternUrl, command.id, "pattern");
      if (route.searchUrl) return redirect(substitute(route.searchUrl, "query", normalized), command.id, "search");
      return redirect(route.defaultUrl, command.id, "exact");
    }

    // 3. A bare URL. After command matching so a configured trigger always
    // wins, before typo detection so a domain is never "corrected".
    var urlResult = tryUrlDetection(query);
    if (urlResult) return urlResult;

    // 4. Typo of a trigger? (A redirect-type command only on a hard match.)
    var typo = findTypoSuggestion(trigger, triggerMap, (config.ignoreList || []).concat(ignoreList));
    if (typo && !(typo.command.type === "redirect" && args.length > 0)) {
      var corrected = parseCommand({
        rawQuery: args.length > 0 ? typo.trigger + " " + argsStr : typo.trigger,
        device: device,
        config: config,
        ignoreList: ignoreList,
      });
      return {
        type: "typo",
        originalQuery: query,
        suggestedTrigger: typo.trigger,
        suggestedCommand: typo.command,
        correctedUrl: corrected.type === "redirect" ? corrected.url : corrected.correctedUrl,
      };
    }

    // 5. Everything else goes to the default command.
    return makeDefaultSearch(config, triggerMap, device, query);
  }

  /** Can a page send the browser to this URL? An allowed scheme, and for
   * http(s) something the browser can actually parse — "localhost:99999" reads
   * like an address to the parser but is not one (the port is out of range). */
  function isNavigable(url) {
    if (typeof url !== "string" || !ALLOWED_URL_RE.test(url)) return false;
    if (!/^https?:/i.test(url)) return true;
    try {
      new URL(url);
      return true;
    } catch (e) {
      return false;
    }
  }

  /**
   * parseCommand, plus the guarantee that a redirect can be followed: one whose
   * URL the browser would refuse becomes a search for the text on the default
   * command, and { type: "none" } if even that is unusable.
   */
  function resolveQuery(config, device, query, ignoreList) {
    var result = parseCommand({ rawQuery: query, device: device, config: config, ignoreList: ignoreList });
    if (result.type !== "redirect" || isNavigable(result.url)) return result;
    var fallback = makeDefaultSearch(config, buildTriggerMap(config), device, query.trim());
    return isNavigable(fallback.url) ? fallback : { type: "none", url: null, commandId: null, matchType: null };
  }

  /** Ctrl/Cmd+Enter target: defaultLuckyUrl with {query} filled in, or null. */
  function buildLuckyUrl(config, query) {
    var trimmed = query.trim();
    var luckyUrl = (config.defaultLuckyUrl || "").trim();
    if (trimmed === "" || !luckyUrl) return null;
    var defaultCmd = buildTriggerMap(config).get(String(config.defaultCommand).toLowerCase());
    if (!defaultCmd) return null;
    return { url: substitute(luckyUrl, "query", trimmed), commandId: defaultCmd.id };
  }

  var DAY_MS = 86400000;

  /** Sum of exponentially-decayed weights (7-day half-life) for visit times. */
  function decayScore(timestamps, now) {
    return timestamps.reduce(function (score, t) {
      return score + Math.pow(0.5, Math.max(0, (now - t) / DAY_MS) / 7);
    }, 0);
  }

  /** Order command ids (given in config order) by how often and how recently
   * they were used; ties, including "never used", keep config order. */
  function rankByFrecency(commandIds, history, now) {
    var score = new Map();
    commandIds.forEach(function (id) {
      score.set(id, 0);
    });
    history.forEach(function (entry) {
      if (entry.commandId == null || !score.has(entry.commandId)) return;
      score.set(entry.commandId, score.get(entry.commandId) + decayScore([entry.timestamp], now));
    });
    return commandIds
      .map(function (id, index) {
        return { id: id, index: index, s: score.get(id) };
      })
      .sort(function (a, b) {
        return b.s - a.s || a.index - b.index;
      })
      .map(function (x) {
        return x.id;
      });
  }

  function resolveIconUrl(cmd, device) {
    var override = (cmd.iconOverrides || []).find(function (o) {
      return o.devices.includes(device);
    });
    return override ? override.iconUrl : cmd.iconUrl;
  }

  /** Config baseline + the user's own ignores + auto-ignore candidates that
   * crossed the dismissal threshold and are not pinned "do not ignore". */
  function effectiveIgnoreList(permanent, local, candidates, threshold) {
    var out = new Set();
    permanent.concat(local).forEach(function (t) {
      if (typeof t === "string") out.add(t.toLowerCase());
    });
    Object.keys(candidates).forEach(function (trigger) {
      var c = candidates[trigger];
      if (c && !c.doNotIgnore && c.count >= threshold) out.add(trigger.toLowerCase());
    });
    return Array.from(out);
  }

  /** True for URLs that merely re-run a Fast Travel search (a "?q=" link to a
   * Fast Travel page). Kept out of history suggestions — a dead round-trip. */
  function isFastTravelRedirectUrl(url) {
    var u;
    try {
      u = new URL(url);
    } catch (e) {
      return false;
    }
    if (u.hostname === "fast-travel-omnibox.invalid") return true;
    if (!u.searchParams.has("q")) return false;
    return /fast-?travel/i.test(u.hostname) || /(^|\/)fast-?travel(\/|$)/i.test(u.pathname);
  }

  // ---------------------------------------------------------------- config

  /** Convert a Fast Travel v1 config ({ commands: { trigger: {...} } }, with
   * "__section_N__" keys as headings) to the v2 schema, so forks that kept
   * their old config.json keep working. */
  function migrateV1Config(v1) {
    var slug = function (s) {
      return String(s)
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "");
    };
    var unique = function (used, wanted, fallback) {
      var base = slug(wanted) || fallback;
      var id = base;
      for (var n = 2; used[id]; n++) id = base + "-" + n;
      used[id] = true;
      return id;
    };
    var toQuery = function (url) {
      return String(url).split("{args}").join("{query}");
    };
    var groups = [];
    var group = null;
    var groupIds = {};
    var commandIds = {};
    Object.keys(v1.commands).forEach(function (key) {
      var value = v1.commands[key];
      if (key.startsWith("__")) {
        group = { id: unique(groupIds, value, "group"), name: String(value), commands: [] };
        groups.push(group);
        return;
      }
      if (!value || !Array.isArray(value.routes)) return;
      if (!group) {
        group = { id: unique(groupIds, "commands", "group"), name: "Commands", commands: [] };
        groups.push(group);
      }
      group.commands.push({
        id: unique(commandIds, key, "command"),
        triggers: [key],
        name: value.name || key,
        type: String(value.type).toLowerCase() === "prefix" ? "prefix" : "standard",
        routes: value.routes.map(function (r) {
          var route = {
            devices: Array.isArray(r.supportedDevices) ? r.supportedDevices : "*",
            defaultUrl: toQuery(r.defaultUrl),
          };
          if (r.fallbackUrl) route.searchUrl = toQuery(r.fallbackUrl);
          if (r.customPatterns && r.customPatterns.length) {
            route.patterns = r.customPatterns.map(function (p) {
              return { match: p.pattern, url: p.targetUrl };
            });
          }
          return route;
        }),
      });
    });
    var standard = flattenCommands({ groups: groups }).filter(function (rc) {
      return rc.cmd.type === "standard";
    });
    var hasG = standard.some(function (rc) {
      return rc.cmd.triggers[0].toLowerCase() === "g";
    });
    return {
      version: 2,
      defaultCommand: hasG || !standard.length ? "g" : standard[0].cmd.triggers[0],
      groups: groups,
      ignoreList: [],
    };
  }

  /** Accept a parsed config document in either schema; always returns v2. */
  function normalizeConfig(raw) {
    if (!raw || typeof raw !== "object") throw new Error("Config is not a JSON object");
    if (raw.version === undefined && raw.commands && typeof raw.commands === "object") {
      try {
        return migrateV1Config(raw);
      } catch (e) {
        throw new Error("This looks like a Fast Travel v1 config, but it could not be converted");
      }
    }
    if (raw.version !== 2) throw new Error('Unsupported config version "' + raw.version + '" (expected 2)');
    if (!Array.isArray(raw.groups)) throw new Error("Config has no groups");
    if (!Array.isArray(raw.ignoreList)) raw.ignoreList = [];
    return raw;
  }

  function placeholdersOf(str) {
    var re = new RegExp(PLACEHOLDER_SRC, "g");
    var out = new Set();
    var m;
    while ((m = re.exec(str)) !== null) out.add(m[1]);
    return out;
  }

  /** Structural + semantic checks mirroring config.schema.json and the
   * extension's config linter. Returns human-readable problems ([] = valid). */
  function validateConfig(config) {
    var errors = [];
    var isStr = function (v) {
      return typeof v === "string" && v.trim() !== "";
    };
    // A URL template the browser can parse once its {placeholders} are filled.
    var parses = function (v) {
      if (!/^https?:/i.test(v)) return true;
      // Filled with a word, or with a digit for a placeholder that stands in
      // for a port ("http://localhost:{port}/") or part of an IP address.
      return ["x", "1"].some(function (filler) {
        return isNavigable(v.replace(new RegExp(PLACEHOLDER_SRC, "g"), filler));
      });
    };
    var isColor = function (v) {
      return typeof v === "string" && /^#([0-9a-f]{6}|[0-9a-f]{8})$/i.test(v);
    };
    var templated = function (v) {
      return typeof v === "string" && /^https?:\/\/.*\{query\}/.test(v) && parses(v);
    };
    var isUrl = function (v) {
      return isStr(v) && ALLOWED_URL_RE.test(v) && parses(v);
    };
    var isIcon = function (v) {
      return typeof v === "string" && /^https?:\/\//i.test(v) && parses(v);
    };
    if (!config || typeof config !== "object") return ["Config is not a JSON object"];
    if (config.version !== 2) errors.push("version must be 2");
    if (!isStr(config.defaultCommand)) errors.push("defaultCommand is missing");
    if (!Array.isArray(config.groups) || config.groups.length === 0) return errors.concat("groups must be a non-empty array");
    if (config.ignoreList !== undefined && !(Array.isArray(config.ignoreList) && config.ignoreList.every(isStr))) {
      errors.push("ignoreList must be an array of words");
    }
    ["defaultSuggestionsApi", "defaultLuckyUrl"].forEach(function (key) {
      if (config[key] !== undefined && !templated(config[key])) {
        errors.push(key + " must be an http(s) URL containing {query}");
      }
    });

    var seenTriggers = new Map();
    var seenIds = new Set();
    config.groups.forEach(function (group, gi) {
      if (!group || typeof group !== "object" || !isStr(group.id) || !isStr(group.name)) {
        errors.push("groups[" + gi + "] needs an id and a name");
        return;
      }
      if (group.color !== undefined && !isColor(group.color)) errors.push('Group "' + group.id + '": color must be a hex color like #4285F4');
      if (group.commands !== undefined && !Array.isArray(group.commands)) {
        errors.push('Group "' + group.id + '": commands must be an array');
        return;
      }
      (group.commands || []).forEach(function (cmd, ci) {
        var where = 'Command "' + (cmd && isStr(cmd.id) ? cmd.id : group.id + "[" + ci + "]") + '"';
        if (!cmd || typeof cmd !== "object") return errors.push(where + " is not an object");
        if (!isStr(cmd.id)) errors.push(where + " is missing an id");
        else if (seenIds.has(cmd.id)) errors.push('Duplicate command id "' + cmd.id + '"');
        else seenIds.add(cmd.id);
        if (!isStr(cmd.name)) errors.push(where + " is missing a name");
        if (!COMMAND_TYPES.includes(cmd.type)) errors.push(where + ': type must be one of ' + COMMAND_TYPES.join(", "));
        if (!Array.isArray(cmd.triggers) || cmd.triggers.length === 0) {
          errors.push(where + " needs at least one trigger");
        } else {
          cmd.triggers.forEach(function (trigger) {
            if (typeof trigger !== "string" || !/^\S+$/.test(trigger)) {
              return errors.push(where + ": triggers must be non-empty and contain no spaces");
            }
            var owner = seenTriggers.get(trigger.toLowerCase());
            if (owner) errors.push('Duplicate trigger "' + trigger + '" (also used by "' + owner + '")');
            else seenTriggers.set(trigger.toLowerCase(), cmd.id);
          });
        }
        if (cmd.suggestionsApi !== undefined && !templated(cmd.suggestionsApi)) {
          errors.push(where + ": suggestionsApi must be an http(s) URL containing {query}");
        }
        if (cmd.normalize !== undefined && !Array.isArray(cmd.normalize)) {
          errors.push(where + ": normalize must be a list of steps");
        } else {
          (cmd.normalize || []).forEach(function (step) {
            if (!NORMALIZE_STEPS.includes(step)) errors.push(where + ': unknown normalize step "' + step + '"');
          });
        }
        if (cmd.iconUrl !== undefined && !isIcon(cmd.iconUrl)) errors.push(where + ": iconUrl must be an http(s) URL");
        if (cmd.color !== undefined && !isColor(cmd.color)) errors.push(where + ": color must be a hex color like #4285F4");
        if (cmd.iconOverrides !== undefined && !Array.isArray(cmd.iconOverrides)) {
          errors.push(where + ": iconOverrides must be an array");
        } else {
          (cmd.iconOverrides || []).forEach(function (o) {
            if (!o || !Array.isArray(o.devices) || !isIcon(o.iconUrl)) {
              errors.push(where + ": each icon override needs devices and an http(s) iconUrl");
            }
          });
        }
        if (!Array.isArray(cmd.routes) || cmd.routes.length === 0) {
          return errors.push(where + " needs at least one route");
        }
        cmd.routes.forEach(function (route, ri) {
          var at = where + ", route " + (ri + 1);
          if (!route || typeof route !== "object") return errors.push(at + " is not an object");
          var devicesOk =
            route.devices === "*" ||
            (Array.isArray(route.devices) &&
              route.devices.length > 0 &&
              route.devices.every(function (d) {
                return DEVICES.includes(d);
              }));
          if (!devicesOk) errors.push(at + ': devices must be "*" or a list of ' + DEVICES.join(", "));
          if (!isUrl(route.defaultUrl)) errors.push(at + ": defaultUrl must be a valid http(s), mailto, tel or file URL");
          if (route.searchUrl !== undefined && !isUrl(route.searchUrl)) {
            errors.push(at + ": searchUrl must be a valid http(s), mailto, tel or file URL");
          }
          if (route.patterns !== undefined && !Array.isArray(route.patterns)) {
            return errors.push(at + ": patterns must be an array");
          }
          (route.patterns || []).forEach(function (p) {
            if (!p || !isStr(p.match) || !isStr(p.url)) return errors.push(at + ": each pattern needs match and url");
            if (!isUrl(p.url)) errors.push(at + ': pattern url "' + p.url + '" is not a valid URL with an allowed scheme');
            if (isSlowPattern(p.match)) {
              errors.push(
                at +
                  ': pattern "' +
                  p.match +
                  '" would be too slow to match: put text between its placeholders, and use at most ' +
                  MAX_OPEN_PLACEHOLDERS +
                  ' that are not followed by "/"',
              );
            }
            var inMatch = placeholdersOf(p.match);
            placeholdersOf(p.url).forEach(function (name) {
              if (!inMatch.has(name)) {
                errors.push(at + ": {" + name + '} in "' + p.url + '" is not captured by "' + p.match + '"');
              }
            });
            var lengths = new RegExp(PLACEHOLDER_SRC, "g");
            var m;
            while ((m = lengths.exec(p.match)) !== null) {
              var lo = m[2] === undefined ? null : Number(m[2]);
              var hi = m[3] === undefined ? lo : Number(m[3]);
              if (lo !== null && (lo < 1 || hi < lo || hi > 64)) {
                errors.push(at + ': length bounds in "' + m[0] + '" must satisfy 1 ≤ N ≤ M ≤ 64');
              }
            }
          });
        });
      });
    });
    if (isStr(config.defaultCommand) && !seenTriggers.has(config.defaultCommand.toLowerCase())) {
      errors.push('defaultCommand "' + config.defaultCommand + '" does not match any trigger');
    }
    return errors;
  }

  // ---------------------------------------------------------------- storage
  // Everything personal lives in localStorage on this device and is never sent
  // anywhere. Key names match the browser extension's.

  var KEYS = {
    history: "fast-travel-history",
    appearance: "fast-travel-appearance",
    localIgnore: "fast-travel-local-ignore",
    autoIgnore: "fast-travel-auto-ignore",
    autoIgnoreThreshold: "fast-travel-auto-ignore-threshold",
    suggestionsPrefs: "fast-travel-suggestions-prefs",
    onboardingDismissed: "fast-travel-onboarding-hint-dismissed",
    searchEngineActive: "fast-travel-search-engine-active",
    config: "fast-travel-config",
    legacyIgnore: "typoIgnoreList", // Fast Travel v1
  };

  function read(key, fallback) {
    try {
      var raw = root.localStorage.getItem(key);
      return raw === null ? fallback : JSON.parse(raw);
    } catch (e) {
      return fallback;
    }
  }

  /** Returns false when the value could not be stored (private mode, quota). */
  function write(key, value) {
    try {
      root.localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch (e) {
      return false;
    }
  }

  function remove(key) {
    try {
      root.localStorage.removeItem(key);
    } catch (e) {
      /* nothing stored, nothing to remove */
    }
  }

  // History: the last 50 searches, newest first.
  var MAX_HISTORY = 50;

  function getHistory() {
    var list = read(KEYS.history, []);
    if (!Array.isArray(list)) return [];
    return list.filter(function (h) {
      return h && typeof h.query === "string" && typeof h.timestamp === "number";
    });
  }

  function addHistory(query, commandId) {
    var trimmed = String(query).trim();
    if (!trimmed) return;
    var list = getHistory();
    list.unshift({ query: trimmed, commandId: commandId == null ? null : commandId, timestamp: Date.now() });
    if (list.length > MAX_HISTORY) list.length = MAX_HISTORY;
    write(KEYS.history, list);
  }

  function clearHistory() {
    write(KEYS.history, []);
  }

  // Permanent, user-chosen typo ignores.
  function loadLocalIgnores() {
    var list = read(KEYS.localIgnore, []);
    list = Array.isArray(list)
      ? list.filter(function (x) {
          return typeof x === "string";
        })
      : [];
    // One-time carry-over of the Fast Travel v1 ignore list.
    var legacy = read(KEYS.legacyIgnore, null);
    if (Array.isArray(legacy)) {
      legacy.forEach(function (word) {
        var t = String(word).trim().toLowerCase();
        if (t && !list.includes(t)) list.push(t);
      });
      if (write(KEYS.localIgnore, list)) remove(KEYS.legacyIgnore);
    }
    return list;
  }

  function addLocalIgnore(trigger) {
    var t = String(trigger).trim().toLowerCase();
    var list = loadLocalIgnores();
    if (t && !list.includes(t)) write(KEYS.localIgnore, list.concat(t));
  }

  function removeLocalIgnore(trigger) {
    var t = String(trigger).trim().toLowerCase();
    write(
      KEYS.localIgnore,
      loadLocalIgnores().filter(function (x) {
        return x !== t;
      }),
    );
  }

  // Auto-ignore: each "search anyway" dismissal of a typo prompt bumps a
  // count; at the threshold the trigger is ignored unless pinned doNotIgnore.
  // An entry exists only while count > 0 or doNotIgnore is set.
  var THRESHOLD_MIN = 1;
  var THRESHOLD_MAX = 20;
  var THRESHOLD_DEFAULT = 3;

  function loadCandidates() {
    var store = read(KEYS.autoIgnore, {});
    var out = {};
    if (!store || typeof store !== "object" || Array.isArray(store)) return out;
    Object.keys(store).forEach(function (trigger) {
      var c = store[trigger];
      if (c && typeof c.count === "number") out[trigger] = { count: c.count, doNotIgnore: c.doNotIgnore === true };
    });
    return out;
  }

  function updateCandidate(trigger, update) {
    var key = String(trigger).toLowerCase();
    var store = loadCandidates();
    var next = update(store[key] || null);
    if (next && (next.count > 0 || next.doNotIgnore)) store[key] = next;
    else delete store[key];
    write(KEYS.autoIgnore, store);
  }

  function incrementCandidate(trigger) {
    updateCandidate(trigger, function (c) {
      return { count: (c ? c.count : 0) + 1, doNotIgnore: c ? c.doNotIgnore : false };
    });
  }

  function decrementCandidate(trigger) {
    updateCandidate(trigger, function (c) {
      return c && { count: Math.max(0, c.count - 1), doNotIgnore: c.doNotIgnore };
    });
  }

  function setDoNotIgnore(trigger, value) {
    updateCandidate(trigger, function (c) {
      return c || value ? { count: c ? c.count : 0, doNotIgnore: value } : null;
    });
  }

  function removeCandidate(trigger) {
    updateCandidate(trigger, function () {
      return null;
    });
  }

  function clearAllCandidates() {
    write(KEYS.autoIgnore, {});
  }

  function getAutoIgnoreThreshold() {
    var n = read(KEYS.autoIgnoreThreshold, null);
    return typeof n === "number" && n >= THRESHOLD_MIN && n <= THRESHOLD_MAX ? n : THRESHOLD_DEFAULT;
  }

  function setAutoIgnoreThreshold(n) {
    write(KEYS.autoIgnoreThreshold, Math.min(THRESHOLD_MAX, Math.max(THRESHOLD_MIN, Math.round(n))));
  }

  /** The device-local part of the ignore list (parseCommand adds the config's). */
  function currentIgnoreList() {
    return effectiveIgnoreList([], loadLocalIgnores(), loadCandidates(), getAutoIgnoreThreshold());
  }

  function getSuggestionsPrefs() {
    var stored = read(KEYS.suggestionsPrefs, null) || {};
    return {
      engineSuggestions: stored.engineSuggestions !== false,
      blendFtHistory: stored.blendFtHistory !== false,
    };
  }

  function setSuggestionsPrefs(partial) {
    write(KEYS.suggestionsPrefs, Object.assign(getSuggestionsPrefs(), partial));
  }

  // ---------------------------------------------------------------- appearance

  var MODES = ["system", "light", "dark"];
  var VARIANTS = [
    "material",
    "material-you",
    "material-you-tint",
    "glass",
    "gradient-blue",
    "gradient-purple",
    "neumorphism",
    "amoled",
    "transparent",
  ];
  var SHAPES = ["pill", "soft", "rounded", "square"];

  function getAppearance() {
    var p = read(KEYS.appearance, null) || {};
    return {
      mode: MODES.includes(p.mode) ? p.mode : "system",
      variant: VARIANTS.includes(p.variant) ? p.variant : "material",
      shape: SHAPES.includes(p.shape) ? p.shape : "pill",
      accent: /^#[0-9a-f]{6}$/i.test(p.accent) ? p.accent : undefined,
    };
  }

  function setAppearance(prefs) {
    write(KEYS.appearance, prefs);
    applyAppearance(getAppearance());
  }

  /** Write the theme onto <html>; css/theme.css keys every color off these. */
  function applyAppearance(prefs) {
    var html = root.document.documentElement;
    var dark =
      prefs.mode === "system" ? root.matchMedia("(prefers-color-scheme: dark)").matches : prefs.mode === "dark";
    // AMOLED is black whatever the mode, so tints must resolve to dark values.
    html.dataset.mode = dark || prefs.variant === "amoled" ? "dark" : "light";
    html.dataset.variant = prefs.variant;
    html.dataset.shape = prefs.shape;
    if (prefs.accent) html.style.setProperty("--custom-accent", prefs.accent);
    else html.style.removeProperty("--custom-accent");
  }

  // ---------------------------------------------------------------- config loading
  // Built-in: config.json next to the page (refetched on every load; the
  // service worker and the HTTP cache make that cheap). A config the user
  // loaded from a URL or imported is kept in localStorage instead, so it is
  // available synchronously and survives going offline.

  var REMOTE_REFRESH_MS = DAY_MS;
  var REMOTE_RETRY_MS = 3600000;
  var REMOTE_WAIT_MS = 1500;

  var FETCH_TIMEOUT_MS = 8000;

  function withTimeout(promise, ms, message) {
    return new Promise(function (resolve, reject) {
      var timer = root.setTimeout(function () {
        reject(new Error(message));
      }, ms);
      promise.then(resolve, reject).then(function () {
        root.clearTimeout(timer);
      });
    });
  }

  /** Rejects with an Error whose .network is true when the request itself
   * failed (offline, blocked by CORS), as opposed to a bad response. */
  function fetchJson(url, options) {
    var request = root.fetch(url, options).then(
      function (res) {
        if (!res.ok) throw new Error("The server answered HTTP " + res.status);
        return res.json().catch(function () {
          throw new Error("The response is not valid JSON");
        });
      },
      function () {
        var error = new Error("The request failed");
        error.network = true;
        throw error;
      },
    );
    return withTimeout(request, FETCH_TIMEOUT_MS, "The server took too long to answer");
  }

  /** Fetch and validate a config document from any CORS-readable URL. */
  function fetchConfig(url, options) {
    return fetchJson(url, options)
      .then(normalizeConfig)
      .then(function (config) {
        var errors = validateConfig(config);
        if (errors.length) throw new Error(errors[0]);
        return config;
      });
  }

  /** { source: "remote" | "local", url?, config, fetchedAt, checkedAt } or null.
   * A stored copy that no longer validates (hand-edited storage, or rules that
   * tightened since it was saved) is dropped: the built-in config takes over. */
  function getCustomConfig() {
    var c = read(KEYS.config, null);
    if (c === null) return null;
    var usable = false;
    try {
      usable = !!c && (c.source === "remote" || c.source === "local") && validateConfig(c.config).length === 0;
      if (usable && !Array.isArray(c.config.ignoreList)) c.config.ignoreList = [];
      if (usable && c.source === "remote" && !/^https?:\/\//i.test(c.url)) usable = false;
    } catch (e) {
      usable = false;
    }
    if (!usable) remove(KEYS.config);
    return usable ? c : null;
  }

  function saveCustomConfig(source, config, url) {
    var now = Date.now();
    return write(KEYS.config, { source: source, url: url, config: config, fetchedAt: now, checkedAt: now });
  }

  function clearCustomConfig() {
    remove(KEYS.config);
  }

  /** Re-download a remote config. Resolves to the fresh config; rejects (and
   * backs off for an hour) when the URL is unreachable or no longer valid. */
  function refreshRemoteConfig() {
    var custom = getCustomConfig();
    if (!custom || custom.source !== "remote") return Promise.reject(new Error("No remote config URL is set"));
    return fetchConfig(custom.url, { cache: "no-cache", credentials: "omit" }).then(
      function (config) {
        saveCustomConfig("remote", config, custom.url);
        return config;
      },
      function (error) {
        custom.checkedAt = Date.now() - REMOTE_REFRESH_MS + REMOTE_RETRY_MS;
        write(KEYS.config, custom);
        throw error;
      },
    );
  }

  function loadConfig() {
    var custom = getCustomConfig();
    if (custom) {
      var due = custom.source === "remote" && Date.now() - (custom.checkedAt || 0) > REMOTE_REFRESH_MS;
      if (!due) return Promise.resolve(custom.config);
      // Daily refresh. Never hold a search up for long: after a short wait
      // carry on with the stored copy and let the download finish behind it.
      return new Promise(function (resolve) {
        var fallback = function () {
          resolve(custom.config);
        };
        root.setTimeout(fallback, REMOTE_WAIT_MS);
        refreshRemoteConfig().then(resolve, fallback);
      });
    }
    // index.html starts this request inline, before this script is downloaded.
    var pending = root.__ftConfig
      ? withTimeout(root.__ftConfig, FETCH_TIMEOUT_MS, "config.json took too long to load")
      : fetchJson("config.json");
    return pending.then(normalizeConfig);
  }

  // ---------------------------------------------------------------- boot

  var DEBUG = false;
  var RESTORE_KEY = "fast-travel-restore-query";
  // How long a redirect may stay uncommitted before the page takes itself back.
  var REDIRECT_RECOVERY_MS = 15000;
  // Returning to the tab takes the page back no sooner than this after a redirect.
  var RETURN_GRACE_MS = 5000;
  // The longest a redirect waits for the rest of the page to load.
  var DOM_WAIT_MS = 150;
  // Set once the document is parsed and its deferred scripts have run.
  var domReady = false;

  /** Send the browser to `url`. Returns false, without navigating, for a URL
   * that is not allowed or that the browser cannot open. */
  function navigate(url, replace) {
    if (!isNavigable(url)) return false;
    var go = function () {
      try {
        if (replace) root.location.replace(url);
        else root.location.href = url;
      } catch (e) {
        console.error("[fast-travel] could not open", url, e);
      }
    };
    if (DEBUG) {
      console.log("[fast-travel] redirecting in 3s to", url);
      root.setTimeout(go, 3000);
    } else go();
    return true;
  }

  function queryFromUrl() {
    if (root.document.documentElement.dataset.page !== "search") return null;
    var q = new URLSearchParams(root.location.search).get("q");
    return q === null ? null : q.trim();
  }

  /**
   * Redirect a "?q=" search, keeping the page recoverable. Most redirects
   * replace this page within moments, but some never do: the link opens a
   * native app, or turns out to be a download. Starting a navigation also stops
   * this document from loading any further, so a page that redirected mid-load
   * would be left blank for good.
   *
   * So the redirect waits for the document to finish — but only briefly. The
   * rest of the page downloads alongside this script (and comes from the
   * service worker's cache after the first visit), so it is normally there
   * within milliseconds; js/app.js then shows the page if it is still here
   * two seconds later. If the page is slow to arrive, speed wins: redirect
   * anyway, and should this page still be hidden when the user returns to the
   * tab (RETURN_GRACE_MS or more after the redirect), or after
   * REDIRECT_RECOVERY_MS, reload it without "?q=" and put the query back in
   * the search bar.
   */
  function redirectSearch(url, query) {
    var doc = root.document;
    var html = doc.documentElement;
    if (DEBUG) return void navigate(url, true);
    var gone = false;
    var go = function () {
      if (!gone) navigate(url, true);
      gone = true;
    };
    if (domReady) go();
    else {
      doc.addEventListener("DOMContentLoaded", go);
      root.setTimeout(go, DOM_WAIT_MS);
    }
    var recover = function () {
      if (!("pending" in html.dataset)) return; // the page has shown itself
      try {
        root.sessionStorage.setItem(RESTORE_KEY, query);
      } catch (e) {
        /* the query is lost; the page still comes back */
      }
      root.location.replace(root.location.pathname);
    };
    root.setTimeout(recover, REDIRECT_RECOVERY_MS);
    // Coming back to the tab: the link opened something else. Not within the
    // first seconds though, when the destination may simply still be loading
    // (and when js/app.js, if it ran, has yet to show the page itself).
    var startedAt = Date.now();
    var wasHidden = false;
    doc.addEventListener("visibilitychange", function () {
      if (doc.visibilityState === "hidden") wasHidden = true;
      else if (wasHidden) root.setTimeout(recover, Math.max(1000, RETURN_GRACE_MS - (Date.now() - startedAt)));
    });
  }

  /** The query a recovered page (see redirectSearch) should show, once. */
  function takeRestoredQuery() {
    try {
      var query = root.sessionStorage.getItem(RESTORE_KEY);
      root.sessionStorage.removeItem(RESTORE_KEY);
      return query;
    } catch (e) {
      return null;
    }
  }

  /** Handle "?q=" (how the address bar reaches us): redirect straight away, or
   * report why not so the page can show the typo prompt / the query. Never
   * throws: whatever goes wrong, the page must end up visible and usable. */
  function resolveInitialQuery(config) {
    var html = root.document.documentElement;
    var state = { config: config, query: null, typo: null, redirecting: false, handoff: null, error: null };
    try {
      api.config = config;
      state.query = queryFromUrl();
      if (DEBUG) {
        var problems = validateConfig(config);
        console.log("[fast-travel] device:", api.device, "· config:", config);
        console.log("[fast-travel] config check:", problems.length ? problems : "no issues");
      }
      if (state.query !== null) {
        // Arriving with ?q= proves Fast Travel is set up as a search engine.
        if (!read(KEYS.searchEngineActive, false)) write(KEYS.searchEngineActive, true);
      }
      if (state.query) {
        var result = resolveQuery(config, api.device, state.query, currentIgnoreList());
        if (DEBUG) console.log("[fast-travel] query:", state.query, "→", result);
        if (result.type === "typo") state.typo = result;
        else if (result.type === "redirect" && /^https?:/i.test(result.url)) {
          addHistory(state.query, result.commandId);
          state.redirecting = true;
          redirectSearch(result.url, state.query);
        } else if (result.type === "redirect") {
          // mailto:, tel:, file: hand off to another app and leave this page
          // in place, so let it finish loading first (js/app.js opens it, or
          // for file: explains that a web page cannot).
          if (!/^file:/i.test(result.url)) addHistory(state.query, result.commandId);
          state.handoff = result.url;
        }
      }
    } catch (error) {
      console.error("[fast-travel] could not resolve the search:", error);
      state.redirecting = false;
      state.error = error;
    }
    if (!state.redirecting || DEBUG) delete html.dataset.pending;
    return state;
  }

  function start() {
    var html = root.document.documentElement;
    var search = root.location.search;
    DEBUG = /[?&]debug=true(&|$)/.test(search);
    api.debug = DEBUG;
    api.device = detectDevice();
    applyAppearance(getAppearance());
    root.document.addEventListener("DOMContentLoaded", function () {
      domReady = true;
    });
    // Keep the page blank while a search is being resolved (css/search.css).
    if (html.dataset.page === "search" && /[?&]q=[^&]/.test(search)) html.dataset.pending = "";

    // Offline support and instant repeat loads. Registered here rather than
    // from the UI script because a redirected search never gets that far.
    try {
      var sw = root.navigator.serviceWorker;
      if (sw && !sw.controller) sw.register("sw.js").catch(function () {});
    } catch (e) {
      /* insecure context or blocked storage: the page works without it */
    }

    api.boot = loadConfig().then(resolveInitialQuery, function (error) {
      delete html.dataset.pending;
      console.error("[fast-travel] could not load the config:", error);
      var query = null;
      try {
        query = queryFromUrl();
      } catch (e) {
        /* leave the search bar empty */
      }
      return { config: null, query: query, typo: null, redirecting: false, handoff: null, error: error };
    });
  }

  var api = {
    // parsing
    detectDevice: detectDevice,
    normalizeArgs: normalizeArgs,
    flattenCommands: flattenCommands,
    buildTriggerMap: buildTriggerMap,
    findRoute: findRoute,
    levenshtein: levenshtein,
    tryUrlDetection: tryUrlDetection,
    parseCommand: parseCommand,
    buildLuckyUrl: buildLuckyUrl,
    decayScore: decayScore,
    rankByFrecency: rankByFrecency,
    resolveIconUrl: resolveIconUrl,
    effectiveIgnoreList: effectiveIgnoreList,
    isFastTravelRedirectUrl: isFastTravelRedirectUrl,
    ALLOWED_URL_RE: ALLOWED_URL_RE,
    isNavigable: isNavigable,
    resolveQuery: resolveQuery,
    // config
    migrateV1Config: migrateV1Config,
    normalizeConfig: normalizeConfig,
    validateConfig: validateConfig,
    fetchConfig: fetchConfig,
    getCustomConfig: getCustomConfig,
    saveCustomConfig: saveCustomConfig,
    clearCustomConfig: clearCustomConfig,
    refreshRemoteConfig: refreshRemoteConfig,
    loadConfig: loadConfig,
    // device-local state
    KEYS: KEYS,
    read: read,
    write: write,
    remove: remove,
    getHistory: getHistory,
    addHistory: addHistory,
    clearHistory: clearHistory,
    loadLocalIgnores: loadLocalIgnores,
    addLocalIgnore: addLocalIgnore,
    removeLocalIgnore: removeLocalIgnore,
    loadCandidates: loadCandidates,
    incrementCandidate: incrementCandidate,
    decrementCandidate: decrementCandidate,
    setDoNotIgnore: setDoNotIgnore,
    removeCandidate: removeCandidate,
    clearAllCandidates: clearAllCandidates,
    getAutoIgnoreThreshold: getAutoIgnoreThreshold,
    setAutoIgnoreThreshold: setAutoIgnoreThreshold,
    AUTO_IGNORE_THRESHOLD_MIN: THRESHOLD_MIN,
    AUTO_IGNORE_THRESHOLD_MAX: THRESHOLD_MAX,
    currentIgnoreList: currentIgnoreList,
    getSuggestionsPrefs: getSuggestionsPrefs,
    setSuggestionsPrefs: setSuggestionsPrefs,
    getAppearance: getAppearance,
    setAppearance: setAppearance,
    applyAppearance: applyAppearance,
    // page lifecycle (browser only)
    navigate: navigate,
    takeRestoredQuery: takeRestoredQuery,
    start: start,
    device: "Unknown",
    debug: false,
    config: null,
    boot: null,
  };
  return api;
});
