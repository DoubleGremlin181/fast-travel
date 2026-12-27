/* Fast Travel — search page UI: search bar, suggestions dropdown, quick chips
 * and the typo prompt. A port of the extension's new tab page
 * (fast-travel-app: extension/src/newtab/newtab.ts, core/suggestions.ts,
 * core/blend.ts) onto localStorage, minus what only an extension can do
 * (browser-history suggestions, omnibox integration).
 *
 * Deferred: js/core.js has already redirected any "?q=" search by the time
 * this runs, so nothing here is on the address-bar path. */
(function () {
  "use strict";
  var FT = window.FT;
  var ui = FT.ui;
  var el = ui.el;
  var $ = function (id) {
    return document.getElementById(id);
  };

  var searchInput = $("search-input");
  var searchWrapper = $("search-wrapper");
  var dropdown = $("suggestions-dropdown");
  var leadingIcon = $("leading-icon");
  var typoContainer = $("typo-container");
  var chipsSection = $("chips-section");
  var chipsContent = $("chips-content");
  var defaultLeadingIcon = leadingIcon.innerHTML;

  var config = null;
  var currentTypo = null;
  var device = FT.device;
  // Section-jump modifier: Cmd on Apple devices (Ctrl+Arrow is Mission Control
  // there), Ctrl elsewhere.
  var IS_MAC = device === "MacOS" || device === "iOS";

  // ---------------------------------------------------------------- lookups

  function resolvedByTrigger(trigger) {
    var t = trigger.toLowerCase();
    return (
      FT.flattenCommands(config).find(function (rc) {
        return rc.cmd.triggers.some(function (x) {
          return x.toLowerCase() === t;
        });
      }) || null
    );
  }

  function resolvedById(id) {
    if (!id) return null;
    return (
      FT.flattenCommands(config).find(function (rc) {
        return rc.cmd.id === id;
      }) || null
    );
  }

  function parse(query, extraIgnores) {
    return FT.resolveQuery(config, device, query, FT.currentIgnoreList().concat(extraIgnores || []));
  }

  /** Go to a resolved URL; says so instead when a web page cannot open it. */
  function go(url) {
    if (/^file:/i.test(url || "")) {
      ui.showSnackbar("Browsers don't let a web page open local files. This command works in the Fast Travel extension.");
      return false;
    }
    if (FT.navigate(url)) return true;
    ui.showSnackbar("That doesn't lead anywhere a browser can open.");
    return false;
  }

  function firstToken(query) {
    return query.split(/\s+/)[0].toLowerCase();
  }

  // ---------------------------------------------------------------- startup

  function init(state) {
    if (state.redirecting && !FT.debug) {
      // On its way to the destination (js/core.js, redirectSearch). This script
      // only gets to run for a redirected search when the page finished loading
      // first; if the page is then still here in a moment (the link opened an
      // app, or was a download), show it after all.
      setTimeout(function () {
        ready(state);
      }, 2000);
      return;
    }
    ready(state);
  }

  function ready(state) {
    config = state.config;
    // Each step on its own: one failing must not leave the page hidden or dead.
    var steps = [
      function () {
        var query = state.query !== null ? state.query : FT.takeRestoredQuery();
        if (state.query !== null) {
          // Drop "?q=" so a reload doesn't re-run the search.
          history.replaceState(null, "", location.pathname + (FT.debug ? "?debug=true" : ""));
        }
        if (query) searchInput.value = query;
      },
      function () {
        if (config) return;
        ui.showSnackbar({
          message: "Couldn't load the command config. Check your connection and reload.",
          durationMs: 10000,
        });
      },
      function () {
        if (config) updateLeadingIcon(searchInput.value);
      },
      function () {
        if (config) renderQuickChips();
        updateChipsVisibility();
      },
      function () {
        if (!config) return;
        if (state.typo) showTypoSuggestion(state.typo);
        if (state.handoff) openWhenLoaded(state.handoff);
      },
      function () {
        if (config) setupOnboardingHint();
      },
    ];
    steps.forEach(function (step) {
      try {
        step();
      } catch (error) {
        console.error("[fast-travel]", error);
      }
    });
    delete document.documentElement.dataset.pending;
    // The page is interactive from here on (tests wait for this).
    document.documentElement.dataset.ftReady = "1";
  }

  /** Hand a mailto:/tel:/file: URL to its app once the page has finished
   * loading: starting it earlier can cut the page's own loading short. */
  function openWhenLoaded(url) {
    var open = function () {
      setTimeout(function () {
        go(url);
      }, 0);
    };
    if (document.readyState === "complete") open();
    else window.addEventListener("load", open, { once: true });
  }

  function setupOnboardingHint() {
    var hint = $("onboarding-hint");
    if (FT.read(FT.KEYS.onboardingDismissed, false) || FT.read(FT.KEYS.searchEngineActive, false)) return;
    hint.classList.remove("hidden");
    $("onboarding-hint-dismiss").addEventListener("click", function () {
      hint.classList.add("hidden");
      FT.write(FT.KEYS.onboardingDismissed, true);
    });
  }

  // Focus is taken from script rather than with the autofocus attribute: the
  // browser applies that one late, and it would steal focus back from the typo
  // prompt of a search that arrived as "?q=".
  function focusSearchInput() {
    var grab = function () {
      // Not while the typo prompt is up: its shortcut letters must not type.
      if (currentTypo || !document.hasFocus() || document.activeElement === searchInput) return;
      searchInput.focus({ preventScroll: true });
    };
    grab();
    requestAnimationFrame(grab);
    window.addEventListener("focus", grab);
    document.addEventListener("visibilitychange", function () {
      if (document.visibilityState === "visible") grab();
    });

    // Type-anywhere: printable keys go to the search bar even when it has lost
    // focus. Defers to the typo prompt, whose shortcut letters must not type.
    document.addEventListener("keydown", function (e) {
      if (currentTypo || e.target === searchInput || !document.hasFocus()) return;
      if (e.ctrlKey || e.metaKey || e.altKey || e.key.length !== 1) return;
      if (e.target instanceof HTMLElement && e.target.closest("a, button") && e.key === " ") return;
      e.preventDefault();
      searchInput.focus({ preventScroll: true });
      var start = searchInput.selectionStart == null ? searchInput.value.length : searchInput.selectionStart;
      var end = searchInput.selectionEnd == null ? searchInput.value.length : searchInput.selectionEnd;
      searchInput.value = searchInput.value.slice(0, start) + e.key + searchInput.value.slice(end);
      searchInput.selectionStart = searchInput.selectionEnd = start + 1;
      searchInput.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  // ---------------------------------------------------------------- chips

  /** Up to eight standard commands under the search bar, ranked by how often
   * and how recently they were used (config order until there is history). */
  function renderQuickChips() {
    var standard = FT.flattenCommands(config).filter(function (rc) {
      return rc.cmd.type === "standard";
    });
    var byId = new Map(
      standard.map(function (rc) {
        return [rc.cmd.id, rc];
      }),
    );
    var ranked = FT.rankByFrecency(Array.from(byId.keys()), FT.getHistory(), Date.now());
    chipsContent.replaceChildren();
    ranked.slice(0, 8).forEach(function (id) {
      var rc = byId.get(id);
      var trigger = rc.cmd.triggers[0];
      var tint = ui.resolveGroupTint(rc.groupColor);
      var favicon = el("span", { class: "quick-chip-favicon" });
      ui.renderFavicon(favicon, {
        iconUrl: FT.resolveIconUrl(rc.cmd, device),
        trigger: trigger,
        groupColor: rc.groupColor,
        size: 16,
      });
      var chip = el(
        "button",
        {
          type: "button",
          class: "quick-chip",
          title: rc.cmd.name,
          onclick: function () {
            searchInput.value = trigger + " ";
            searchInput.focus();
            showSuggestions(searchInput.value);
          },
        },
        favicon,
        el("span", null, trigger),
      );
      chip.style.background = tint.fill;
      chip.style.color = tint.fg;
      chipsContent.appendChild(chip);
    });
    chipsContent.appendChild(el("a", { class: "quick-chip", href: "settings.html#/commands" }, "All commands →"));
  }

  function updateChipsVisibility() {
    var open = !dropdown.classList.contains("hidden");
    chipsSection.classList.toggle("hidden", open || searchInput.value.trim().length > 0);
  }

  // ---------------------------------------------------------------- searching

  function handleSearch() {
    var query = searchInput.value.trim();
    if (!config || !query) return;
    var result = parse(query);
    if (result.type === "typo") return showTypoSuggestion(result);
    if (go(result.url)) FT.addHistory(query, result.commandId);
  }

  /** Ctrl/Cmd+Enter: first result via the config's defaultLuckyUrl, when it
   * has one; an ordinary search otherwise. */
  function handleLuckySearch() {
    var query = searchInput.value.trim();
    if (!config || !query) return;
    var lucky = FT.buildLuckyUrl(config, query);
    if (!lucky || !/^https?:/i.test(lucky.url) || !FT.isNavigable(lucky.url)) return handleSearch();
    FT.addHistory(query, lucky.commandId);
    FT.navigate(lucky.url);
  }

  // ---------------------------------------------------------------- typo prompt

  function showTypoSuggestion(typo) {
    currentTypo = typo;
    $("typo-message").replaceChildren(
      "Did you mean ",
      el("strong", null, typo.suggestedTrigger),
      " (" + typo.suggestedCommand.name + ")?",
    );
    typoContainer.classList.remove("hidden");
    hideSuggestions();
    searchInput.blur();
  }

  function hideTypo() {
    currentTypo = null;
    typoContainer.classList.add("hidden");
    searchInput.focus();
  }

  function acceptTypo() {
    if (!currentTypo) return;
    var typo = currentTypo;
    // The suggestion was right: one less reason to auto-ignore this word.
    FT.decrementCandidate(firstToken(typo.originalQuery));
    hideTypo();
    if (go(typo.correctedUrl)) FT.addHistory(typo.originalQuery, typo.suggestedCommand.id);
  }

  /** Decline the suggestion: search the query as typed on the default command. */
  function defaultSearch() {
    if (!currentTypo) return;
    var query = currentTypo.originalQuery;
    var trigger = firstToken(query);
    // Counts towards auto-ignoring this word (Settings → Ignore list).
    FT.incrementCandidate(trigger);
    var fallback = parse(query, [trigger]);
    hideTypo();
    if (fallback.type === "redirect" && go(fallback.url)) FT.addHistory(query, null);
  }

  function ignoreTypo() {
    if (!currentTypo) return;
    var query = currentTypo.originalQuery;
    var trigger = firstToken(query);
    FT.addLocalIgnore(trigger);
    FT.removeCandidate(trigger);
    hideTypo();
    // Ignored from now on — and for this search even if that could not be saved.
    var result = parse(query, [trigger]);
    if (result.type === "redirect" && go(result.url)) FT.addHistory(query, result.commandId);
  }

  // ---------------------------------------------------------------- leading icon

  /** Magnifier by default; the command's favicon once the first word is a trigger. */
  function updateLeadingIcon(query) {
    if (!config) return;
    var first = firstToken(query);
    var rc = first ? resolvedByTrigger(first) : null;
    if (!rc) {
      if (!leadingIcon.classList.contains("is-command")) return;
      leadingIcon.classList.remove("is-command", "monogram");
      leadingIcon.removeAttribute("style");
      leadingIcon.innerHTML = defaultLeadingIcon;
      return;
    }
    leadingIcon.classList.add("is-command");
    ui.renderFavicon(leadingIcon, {
      iconUrl: FT.resolveIconUrl(rc.cmd, device),
      trigger: rc.cmd.triggers[0],
      groupColor: rc.groupColor,
      size: 22,
    });
  }

  // ---------------------------------------------------------------- engine suggestions
  // The extension may fetch any suggestion API; a web page may only read the
  // ones that allow it (CORS). Google's does not, but it speaks JSONP — and
  // since JSONP means running the response as a script, that is allowed for
  // Google's suggest host alone, never for an arbitrary URL from a config.
  // Engines that offer neither (DuckDuckGo, Bing) fall back to the config's
  // default suggestions API.

  var SUGGESTION_TIMEOUT_MS = 1500;
  var JSONP_HOST = "suggestqueries.google.com";
  var BLOCKED_KEY = "fast-travel-suggest-blocked";
  var BLOCKED_RETRY_MS = 86400000;
  // origin -> when a CORS request to it was last refused.
  var blockedOrigins = FT.read(BLOCKED_KEY, null);
  if (!blockedOrigins || typeof blockedOrigins !== "object" || Array.isArray(blockedOrigins)) blockedOrigins = {};
  var jsonpSeq = 0;

  /** Rejects with { blocked: true } when the browser refused the response. */
  function viaCors(url) {
    var controller = new AbortController();
    var timer = setTimeout(function () {
      controller.abort();
    }, SUGGESTION_TIMEOUT_MS);
    return fetch(url, { signal: controller.signal, credentials: "omit", referrerPolicy: "no-referrer" })
      .then(
        function (res) {
          if (!res.ok) throw new Error("HTTP " + res.status);
          return res.json();
        },
        function (error) {
          // A TypeError is CORS or the network; only blame CORS when online.
          throw { blocked: error.name !== "AbortError" && navigator.onLine };
        },
      )
      .finally(function () {
        clearTimeout(timer);
      });
  }

  function viaJsonp(url) {
    return new Promise(function (resolve, reject) {
      var name = "__ftSuggest" + ++jsonpSeq;
      var script = el("script", { referrerpolicy: "no-referrer" });
      var cleanup = function () {
        clearTimeout(timer);
        delete window[name];
        script.remove();
      };
      var timer = setTimeout(function () {
        cleanup();
        // A late response must still find a function to call.
        window[name] = function () {};
        reject(new Error("timeout"));
      }, SUGGESTION_TIMEOUT_MS);
      window[name] = resolve;
      script.onload = script.onerror = function () {
        cleanup();
        reject(new Error("no JSONP response"));
      };
      // Our callback only: drop any the config's URL tried to name.
      url.searchParams.delete("jsonp");
      url.searchParams.set("callback", name);
      script.src = url.href;
      document.head.appendChild(script);
    });
  }

  function suggestionTexts(data) {
    if (!Array.isArray(data)) return [];
    // OpenSearch: [query, [suggestion, …]]
    if (data.length >= 2 && Array.isArray(data[1])) return data[1].slice(0, 8).map(String);
    // DuckDuckGo: [{ phrase }, …]
    if (data.length > 0 && data[0] && typeof data[0] === "object") {
      return data
        .slice(0, 8)
        .map(function (item) {
          return item.phrase;
        })
        .filter(function (s) {
          return typeof s === "string";
        });
    }
    return data
      .filter(function (s) {
        return typeof s === "string";
      })
      .slice(0, 8);
  }

  /** Suggestions from one API. Resolves to null when a web page cannot read
   * this API at all, [] on a transient failure. */
  function requestSuggestions(template, query) {
    var url;
    try {
      url = new URL(template.split("{query}").join(encodeURIComponent(query)));
    } catch (e) {
      return Promise.resolve(null);
    }
    if (!/^https?:$/.test(url.protocol)) return Promise.resolve(null);
    if (Date.now() - (blockedOrigins[url.origin] || 0) < BLOCKED_RETRY_MS) return Promise.resolve(null);
    // MediaWiki (Wikipedia) only sends CORS headers when asked to.
    if (/\/api\.php$/.test(url.pathname) && !url.searchParams.has("origin")) url.searchParams.set("origin", "*");
    // JSONP only for exactly Google's endpoint, over https on the default port.
    var jsonp = url.protocol === "https:" && url.host === JSONP_HOST && url.pathname === "/complete/search";
    if (url.hostname === JSONP_HOST && !jsonp) return Promise.resolve(null);
    var request = jsonp ? viaJsonp(url) : viaCors(url.href);
    return request.then(suggestionTexts, function (error) {
      if (!error || !error.blocked) return [];
      blockedOrigins[url.origin] = Date.now();
      FT.write(BLOCKED_KEY, blockedOrigins);
      return null;
    });
  }

  function suggestFrom(api, fallbackApi, query) {
    if (!api) return Promise.resolve([]);
    return requestSuggestions(api, query).then(function (list) {
      if (list !== null) return list;
      if (!fallbackApi || fallbackApi === api) return [];
      return requestSuggestions(fallbackApi, query).then(function (fallback) {
        return fallback || [];
      });
    });
  }

  /**
   * Autocomplete for the typed input:
   *  - "r/ask…": a prefix command — ask its API (or the default) with the full
   *    input, so the engine sees the prefix in context.
   *  - "yt lofi…": a standard command with args — ask its API with just the
   *    args, and put the trigger back so picking a row still routes there.
   *  - anything else: the default command's API.
   * Resolves to [{ text, display, trigger }].
   */
  function fetchSuggestions(input) {
    var trimmed = input.trim();
    var lower = trimmed.toLowerCase();
    var triggerMap = FT.buildTriggerMap(config);
    var defaultApi = config.defaultSuggestionsApi;

    var prefixes = Array.from(triggerMap.entries())
      .filter(function (entry) {
        return entry[1].type === "prefix";
      })
      .sort(function (a, b) {
        return b[0].length - a[0].length;
      });
    var prefix = prefixes.find(function (entry) {
      return lower.startsWith(entry[0]);
    });
    if (prefix) {
      var prefixTrigger = prefix[0];
      // Nothing to complete until something follows the prefix.
      if (trimmed.length <= prefixTrigger.length) return Promise.resolve([]);
      return suggestFrom(prefix[1].suggestionsApi || defaultApi, defaultApi, trimmed).then(function (list) {
        return list.map(function (s) {
          var text = s.toLowerCase().startsWith(prefixTrigger) ? s : prefixTrigger + s.replace(/^ /, "");
          return { text: text, display: text, trigger: prefixTrigger };
        });
      });
    }

    var parts = trimmed.split(/\s+/);
    var first = parts[0].toLowerCase();
    var command = triggerMap.get(first);
    if (command && command.type === "standard" && parts.length > 1) {
      return suggestFrom(command.suggestionsApi || defaultApi, defaultApi, parts.slice(1).join(" ")).then(
        function (list) {
          return list.map(function (s) {
            return { text: first + " " + s, display: s, trigger: first };
          });
        },
      );
    }

    var defaultCmd = triggerMap.get(String(config.defaultCommand).toLowerCase());
    return suggestFrom((defaultCmd && defaultCmd.suggestionsApi) || defaultApi, defaultApi, trimmed).then(
      function (list) {
        return list.map(function (s) {
          return { text: s, display: s, trigger: defaultCmd ? defaultCmd.triggers[0] : undefined };
        });
      },
    );
  }

  // ---------------------------------------------------------------- blending
  // Typed-query rows, below any command matches:
  //   [top hit]       one past search that starts with the query and was used
  //                   recently enough (frecency floor) — else the slot collapses
  //   [history ≤2]    past searches containing the query, newest first
  //   [engine ≤4]     suggestions from the engine (5 when no history rows)

  var TOP_HIT_SCORE_FLOOR = 0.3;

  function normalizeText(s) {
    return s.trim().toLowerCase().replace(/\s+/g, " ");
  }

  function blendSuggestions(query, apiItems, ftHistory, now) {
    var q = normalizeText(query);
    var seen = new Set();
    var matches = ftHistory
      .filter(function (e) {
        return !FT.isFastTravelRedirectUrl(e.query) && normalizeText(e.query).includes(q);
      })
      .sort(function (a, b) {
        return b.timestamp - a.timestamp;
      })
      .filter(function (e) {
        // History keeps repeats; show one row per query (the newest).
        var key = normalizeText(e.query);
        return seen.has(key) ? false : (seen.add(key), true);
      });

    var topHit = null;
    var topScore = TOP_HIT_SCORE_FLOOR;
    matches.forEach(function (entry) {
      var score = FT.decayScore([entry.timestamp], now);
      if (score > topScore && normalizeText(entry.query).startsWith(q)) {
        topScore = score;
        topHit = entry;
      }
    });

    var historyRows = matches
      .filter(function (e) {
        return e !== topHit;
      })
      .slice(0, 2);
    if (topHit) historyRows.unshift(topHit);
    var shown = new Set(
      historyRows.map(function (e) {
        return normalizeText(e.query);
      }),
    );
    var apiRows = apiItems
      .filter(function (s) {
        return !shown.has(normalizeText(s.text));
      })
      .slice(0, historyRows.length ? 4 : 5);

    return historyRows
      .map(function (entry) {
        return historyItem(entry, entry === topHit);
      })
      .concat(
        apiRows.map(function (s) {
          var rc = s.trigger ? resolvedByTrigger(s.trigger) : null;
          return {
            kind: "api",
            text: s.text,
            display: s.display,
            command: rc && rc.cmd,
            matchedTrigger: s.trigger,
            iconUrl: rc ? FT.resolveIconUrl(rc.cmd, device) : undefined,
            groupColor: rc ? rc.groupColor : undefined,
          };
        }),
      )
      .slice(0, 8);
  }

  function historyItem(entry, topHit) {
    var rc = resolvedById(entry.commandId);
    return {
      kind: "history",
      text: entry.query,
      display: entry.query,
      timestamp: entry.timestamp,
      command: rc && rc.cmd,
      iconUrl: rc ? FT.resolveIconUrl(rc.cmd, device) : undefined,
      groupColor: rc ? rc.groupColor : undefined,
      topHit: topHit,
      // A bare URL the user went to: show a globe rather than a monogram.
      isUrl: entry.commandId === null && FT.tryUrlDetection(entry.query) !== null,
    };
  }

  // ---------------------------------------------------------------- dropdown

  var suggestionTimer = null;
  // Bumped whenever the pending engine request stops being wanted.
  var suggestionSeq = 0;
  var activeIndex = -1;
  // Items behind the rendered rows, and the text the user had typed when arrow
  // navigation began (restored by Esc or by arrowing back past the first row).
  var currentItems = [];
  var typedText = "";

  function closeDropdown() {
    dropdown.classList.add("hidden");
    searchWrapper.classList.remove("dropdown-open");
    activeIndex = -1;
    updateChipsVisibility();
  }

  /** Close the dropdown and drop any answer still on its way, so it cannot
   * reopen over whatever the user did next (a typo prompt, for one). */
  function hideSuggestions() {
    clearTimeout(suggestionTimer);
    suggestionSeq++;
    closeDropdown();
  }

  /** Empty input: the eight most recent distinct searches. */
  function showHistory() {
    if (!config) return;
    var seen = new Set();
    var items = FT.getHistory()
      .filter(function (h) {
        if (FT.isFastTravelRedirectUrl(h.query) || seen.has(h.query)) return false;
        seen.add(h.query);
        return true;
      })
      .slice(0, 8)
      .map(function (h) {
        return historyItem(h, false);
      });
    if (items.length) renderSuggestions(items, true);
  }

  function showSuggestions(query) {
    updateLeadingIcon(query);
    clearTimeout(suggestionTimer);
    var seq = ++suggestionSeq;
    if (!config || !query.trim()) {
      closeDropdown();
      if (config && document.activeElement === searchInput) showHistory();
      return;
    }

    // Commands whose trigger the single typed word is the start of.
    var commandItems = [];
    var parts = query.trim().split(/\s+/);
    if (parts.length === 1) {
      var partial = parts[0].toLowerCase();
      FT.flattenCommands(config).forEach(function (rc) {
        if (rc.cmd.type === "prefix") return;
        rc.cmd.triggers.forEach(function (t) {
          var trigger = t.toLowerCase();
          if (commandItems.length >= 3 || trigger === partial || !trigger.startsWith(partial)) return;
          commandItems.push({
            kind: "command",
            text: trigger + " ",
            display: trigger + " — " + rc.cmd.name,
            command: rc.cmd,
            matchedTrigger: trigger,
            iconUrl: FT.resolveIconUrl(rc.cmd, device),
            groupColor: rc.groupColor,
          });
        });
      });
    }

    // Render now only when there is something new to show; otherwise keep the
    // current rows until the engine answers, so the list doesn't flicker.
    if (commandItems.length > 0 || dropdown.classList.contains("hidden")) renderSuggestions(commandItems);

    suggestionTimer = setTimeout(function () {
      var prefs = FT.getSuggestionsPrefs();
      // Never send a URL (e.g. one picked from history) to a suggestion API.
      var askEngine = prefs.engineSuggestions && !/^https?:\/\//i.test(query.trim());
      (askEngine ? fetchSuggestions(query) : Promise.resolve([]))
        .catch(function () {
          return [];
        })
        .then(function (apiItems) {
          // A slow answer must not overwrite the rows for newer input.
          if (seq !== suggestionSeq || searchInput.value !== query) return;
          var ftHistory = prefs.blendFtHistory ? FT.getHistory() : [];
          renderSuggestions(commandItems.concat(blendSuggestions(query, apiItems, ftHistory, Date.now())));
        });
    }, 240);
  }

  // Up-left arrow: "put this in the search bar".
  var ARROW_ICON = '<path d="M17 17L7 7"/><path d="M17 7H7V17"/>';

  /** Trailing button that fills the search bar with a row's text without
   * searching, so the query can be refined first. */
  function populateButton(text) {
    return el(
      "button",
      {
        type: "button",
        class: "suggestion-populate-btn",
        "aria-label": "Populate search bar",
        onclick: function (e) {
          e.stopPropagation();
          searchInput.value = text;
          searchInput.focus();
          showSuggestions(text);
          updateChipsVisibility();
        },
      },
      ui.svgIcon(ARROW_ICON, 14, "suggestion-trailing-arrow"),
    );
  }

  function activateItem(item) {
    searchInput.value = item.text;
    hideSuggestions();
    if (item.kind === "command") {
      // A command row only completes the trigger; keep typing the query.
      searchInput.focus();
      updateLeadingIcon(item.text);
    } else handleSearch();
  }

  function renderSuggestions(items, showClearHistory) {
    if (items.length === 0) return closeDropdown();
    dropdown.replaceChildren();
    activeIndex = -1;
    currentItems = items;

    var lastKind = "";
    items.forEach(function (item, i) {
      if (lastKind && lastKind !== item.kind) dropdown.appendChild(el("div", { class: "suggestion-separator" }));
      lastKind = item.kind;

      var favicon = el("div", { class: "suggestion-favicon" });
      if (item.isUrl && !item.iconUrl) {
        favicon.classList.add("globe");
        favicon.textContent = "🌐";
      } else {
        ui.renderFavicon(favicon, {
          iconUrl: item.iconUrl,
          trigger: item.matchedTrigger || (item.command && item.command.triggers[0]) || item.display.charAt(0),
          groupColor: item.groupColor,
          size: 20,
        });
      }
      var row = el(
        "div",
        {
          class: "suggestion-item suggestion-" + item.kind + (item.topHit ? " suggestion-top-hit" : ""),
          role: "option",
          "data-index": i,
          onclick: function () {
            activateItem(item);
          },
        },
        favicon,
      );

      if (item.kind === "history") {
        row.append(
          el("span", { class: "suggestion-history-text" }, item.display),
          // Labelled, not highlighted: Enter still searches the typed text.
          item.topHit ? el("span", { class: "suggestion-top-hit-badge" }, "Top hit") : "",
          el("span", { class: "suggestion-history-time" }, ui.formatTimestamp(item.timestamp)),
          populateButton(item.text),
        );
      } else if (item.kind === "command") {
        var trigger = el("span", { class: "suggestion-trigger" }, item.matchedTrigger);
        trigger.style.color = ui.resolveGroupTint(item.groupColor).fg;
        row.append(trigger, el("span", { class: "suggestion-cmd-name" }, item.command.name));
      } else {
        row.append(el("span", { class: "suggestion-text" }, item.display), populateButton(item.text));
      }
      dropdown.appendChild(row);
    });

    if (showClearHistory) {
      dropdown.append(
        el("div", { class: "suggestion-separator" }),
        el(
          "button",
          {
            type: "button",
            class: "suggestion-clear-history",
            onclick: function (e) {
              e.stopPropagation();
              FT.clearHistory();
              hideSuggestions();
              renderQuickChips();
              searchInput.focus();
            },
          },
          "Clear history",
        ),
      );
    }

    searchWrapper.classList.add("dropdown-open");
    dropdown.classList.remove("hidden");
    updateChipsVisibility();
    requestAnimationFrame(refreshTailVisible);
  }

  // Overflowing text shows its tail (leading ellipsis) instead of its head:
  // the end of a long query is the part being typed.
  function applyTailVisible(node) {
    node.classList.toggle("tail-visible", node.scrollWidth > node.clientWidth);
  }

  function refreshTailVisible() {
    if (document.activeElement !== searchInput) applyTailVisible(searchInput);
    dropdown.querySelectorAll(".suggestion-api .suggestion-text").forEach(applyTailVisible);
  }

  // ---------------------------------------------------------------- keyboard
  // Omnibox model:
  //   ↑/↓    move the highlight and autofill the input with that row; the typed
  //          text is part of the cycle, so ↑ from it jumps to the last row and
  //          ↓ off the bottom returns to it. With Cmd (Apple) / Ctrl: jump
  //          between sections (commands / history / engine).
  //   Enter  same as clicking the row; with no row highlighted, search what
  //          was typed. Ctrl/Cmd+Enter: lucky.
  //   Tab    accept the highlighted (or first) row and keep editing.
  //   Esc    restore the typed text and close the dropdown.

  function rowNodes() {
    return dropdown.querySelectorAll(".suggestion-item");
  }

  function setInputValue(value) {
    searchInput.value = value;
    searchInput.setSelectionRange(value.length, value.length);
    updateLeadingIcon(value);
  }

  function moveHighlight(index) {
    var rows = rowNodes();
    if (activeIndex === -1) typedText = searchInput.value;
    activeIndex = index;
    rows.forEach(function (row, i) {
      row.classList.toggle("active", i === activeIndex);
    });
    if (activeIndex === -1) return setInputValue(typedText);
    setInputValue(currentItems[activeIndex].text);
    rows[activeIndex].scrollIntoView({ block: "nearest" });
  }

  /** Next section start below (dir 1) or above (dir -1) `current`, wrapping
   * through -1 ("typed text") at both ends, like plain arrow navigation. */
  function nextSectionStart(current, dir) {
    var starts = [];
    currentItems.forEach(function (item, i) {
      if (i === 0 || item.kind !== currentItems[i - 1].kind) starts.push(i);
    });
    if (dir === 1) {
      var below = starts.find(function (s) {
        return s > current;
      });
      return below === undefined ? -1 : below;
    }
    var above = starts.filter(function (s) {
      return s < current;
    });
    if (above.length) return above[above.length - 1];
    return current === -1 ? starts[starts.length - 1] : -1;
  }

  searchInput.addEventListener("keydown", function (e) {
    var count = rowNodes().length;
    var open = count > 0 && !dropdown.classList.contains("hidden");
    if (e.key === "ArrowDown" && !open && !searchInput.value.trim()) {
      e.preventDefault();
      showHistory();
    } else if ((e.key === "ArrowDown" || e.key === "ArrowUp") && open) {
      e.preventDefault();
      var dir = e.key === "ArrowDown" ? 1 : -1;
      var sectionJump = IS_MAC ? e.metaKey || e.ctrlKey : e.ctrlKey;
      // Row states are -1 (typed text) plus each row: count + 1 in the cycle.
      moveHighlight(
        sectionJump
          ? nextSectionStart(activeIndex, dir)
          : ((activeIndex + 1 + dir + count + 1) % (count + 1)) - 1,
      );
    } else if (e.key === "Tab" && open && !e.shiftKey) {
      e.preventDefault();
      var item = currentItems[activeIndex >= 0 ? activeIndex : 0];
      var value = item.text.endsWith(" ") ? item.text : item.text + " ";
      setInputValue(value);
      showSuggestions(value);
      updateChipsVisibility();
    } else if (e.key === "Enter") {
      if (e.ctrlKey || e.metaKey) {
        hideSuggestions();
        handleLuckySearch();
      } else if (open && activeIndex >= 0) {
        activateItem(currentItems[activeIndex]);
      } else {
        hideSuggestions();
        handleSearch();
      }
    } else if (e.key === "Escape") {
      if (activeIndex >= 0) setInputValue(typedText);
      hideSuggestions();
      if (currentTypo) hideTypo();
    }
  });

  searchInput.addEventListener("input", function () {
    if (currentTypo) hideTypo();
    showSuggestions(searchInput.value);
    updateChipsVisibility();
    searchInput.classList.remove("tail-visible");
  });

  searchInput.addEventListener("focus", function () {
    searchInput.classList.remove("tail-visible");
    if (!searchInput.value.trim()) showHistory();
  });

  // The bar is focused from the moment the page loads, so there is no focus
  // event to open recent searches on: a click on the empty bar does it too.
  searchInput.addEventListener("click", function () {
    if (!searchInput.value.trim() && dropdown.classList.contains("hidden")) showHistory();
  });

  searchInput.addEventListener("blur", function () {
    applyTailVisible(searchInput);
  });

  new ResizeObserver(refreshTailVisible).observe(searchInput);

  // Typo-prompt shortcuts. The search box is blurred while the prompt shows,
  // so these letters arrive here rather than being typed. Enter repeats the
  // key that submitted the query ("yes, really search this"); G and N are
  // unadvertised aliases for it.
  document.addEventListener("keydown", function (e) {
    if (!currentTypo || e.ctrlKey || e.metaKey || e.altKey) return;
    var key = e.key.toLowerCase();
    if (key === "escape") return hideTypo();
    // Typing in the search box edits the query; Enter on a focused button
    // presses that button.
    if (e.target === searchInput || (key === "enter" && e.target.closest && e.target.closest("button, a"))) return;
    var action =
      key === "y" ? acceptTypo : key === "i" ? ignoreTypo : key === "enter" || key === "g" || key === "n" ? defaultSearch : null;
    if (!action) return;
    e.preventDefault();
    action();
  });

  $("typo-accept").addEventListener("click", acceptTypo);
  $("typo-search").addEventListener("click", defaultSearch);
  $("typo-ignore").addEventListener("click", ignoreTypo);

  document.addEventListener("click", function (e) {
    if (!searchInput.contains(e.target) && !dropdown.contains(e.target)) hideSuggestions();
  });

  // Coming back with the back button restores this page as it was left; the
  // chips should reflect the search that was just made.
  window.addEventListener("pageshow", function (e) {
    if (!e.persisted) return;
    delete document.documentElement.dataset.pending;
    if (currentTypo) hideTypo();
    if (config) renderQuickChips();
  });

  // Grab focus before the config arrives, not after.
  focusSearchInput();
  FT.boot.then(init);
})();
