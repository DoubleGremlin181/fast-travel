/* Fast Travel — settings page. One file, hash-routed screens, mirroring the
 * extension's options page (fast-travel-app: extension/src/options) where a
 * static site can: appearance, a command reference, config source
 * (built-in / URL / file / hand-edited JSON), the typo ignore list, history,
 * suggestion sources and search-engine setup. Everything is kept in
 * localStorage on this device. */
(function () {
  "use strict";
  var FT = window.FT;
  var ui = FT.ui;
  var el = ui.el;
  var snackbar = ui.showSnackbar;
  var main = document.getElementById("main");
  var config = null;

  // ---------------------------------------------------------------- building blocks

  function screenHeader(title, subtitle) {
    return el(
      "header",
      { class: "screen-header" },
      el("h1", { class: "screen-title" }, title),
      subtitle && el("div", { class: "screen-subtitle" }, subtitle),
    );
  }

  /** card("Title", bodyNode, …) — children after the header go into the card as is. */
  function card(title) {
    var section = el("section", { class: "card" }, title && el("div", { class: "card-header" }, title));
    for (var i = 1; i < arguments.length; i++) if (arguments[i]) section.append(arguments[i]);
    return section;
  }

  function cardBody() {
    var body = el("div", { class: "card-body" });
    for (var i = 0; i < arguments.length; i++) if (arguments[i]) body.append(arguments[i]);
    return body;
  }

  function emptyState(title, subtitle) {
    return el(
      "div",
      { class: "empty-state" },
      el("div", { class: "empty-state-title" }, title),
      subtitle && el("div", null, subtitle),
    );
  }

  function button(label, className, onclick) {
    return el("button", { type: "button", class: className, onclick: onclick }, label);
  }

  /** Radio-card group; `choose(value)` is called on every pick. */
  function optionCards(options, selected, choose, cardClass, decorate) {
    var group = el("div", { class: cardClass === "variant-card" ? "variant-group" : "radio-group", role: "radiogroup" });
    options.forEach(function (opt) {
      var input = el("input", { type: "radio", name: cardClass + "-" + options[0].value, value: opt.value });
      input.checked = opt.value === selected;
      var node = el(
        "label",
        { class: cardClass + (opt.value === selected ? " selected" : ""), "data-value": opt.value },
        input,
        decorate && decorate(opt),
        el("div", { class: cardClass + "-title" }, opt.title),
        el("div", { class: cardClass + "-desc" }, opt.desc),
      );
      input.addEventListener("change", function () {
        group.querySelectorAll("label").forEach(function (other) {
          other.classList.toggle("selected", other === node);
        });
        choose(opt.value);
      });
      group.appendChild(node);
    });
    return group;
  }

  function toggleRow(title, description, checked, onChange) {
    var checkbox = el("input", { type: "checkbox", class: "toggle-input", checked: checked });
    checkbox.addEventListener("change", function () {
      onChange(checkbox.checked);
    });
    return el(
      "div",
      { class: "setting-toggle-row" },
      el(
        "div",
        { class: "setting-toggle-text" },
        el("div", { class: "setting-toggle-title" }, title),
        el("div", { class: "setting-toggle-desc" }, description),
      ),
      el("label", { class: "toggle-switch" }, checkbox, el("span", { class: "toggle-track" })),
    );
  }

  /** A value in a box with a Copy button. */
  function copyField(label, value, hint) {
    var copy = button("Copy", "copy-btn", function () {
      navigator.clipboard.writeText(value).then(
        function () {
          copy.textContent = "Copied";
          setTimeout(function () {
            copy.textContent = "Copy";
          }, 1200);
        },
        function () {
          snackbar("Copy failed — select the text manually");
        },
      );
    });
    return el(
      "div",
      { class: "copy-field" },
      label && el("div", { class: "copy-field-label" }, label),
      el("div", { class: "copy-field-value" }, el("code", null, value), copy),
      hint && el("div", { class: "copy-field-hint" }, hint),
    );
  }

  function link(text, href) {
    return el("a", { href: href, target: "_blank", rel: "noopener" }, text);
  }

  function plural(n, word) {
    return n + " " + word + (n === 1 ? "" : "s");
  }

  // ---------------------------------------------------------------- appearance

  var THEME_OPTIONS = [
    { value: "light", title: "Light", desc: "Always use the light theme." },
    { value: "dark", title: "Dark", desc: "Always use the dark theme." },
    { value: "system", title: "System", desc: "Follow your OS / browser setting." },
  ];
  var VARIANT_OPTIONS = [
    { value: "material", title: "Material", desc: "Classic Material 3 surfaces." },
    { value: "material-you", title: "Material You", desc: "Page and bar tinted from your accent." },
    { value: "material-you-tint", title: "Material You Tint", desc: "Soft accent-tinted search bar." },
    { value: "glass", title: "Glass", desc: "Blurred translucent chrome." },
    { value: "gradient-blue", title: "Gradient Blue", desc: "Denim blue diagonal gradient." },
    { value: "gradient-purple", title: "Gradient Purple", desc: "Magenta → purple gradient." },
    { value: "neumorphism", title: "Neumorphism", desc: "Soft raised shadows." },
    { value: "amoled", title: "AMOLED", desc: "Pure-black background for OLED screens." },
    { value: "transparent", title: "Transparent", desc: "Outlined bar." },
  ];
  var SHAPE_OPTIONS = [
    { value: "pill", title: "Pill", desc: "Fully rounded (default)." },
    { value: "soft", title: "Soft", desc: "Medium rounded corners." },
    { value: "rounded", title: "Rounded", desc: "Moderately rounded corners." },
    { value: "square", title: "Square", desc: "Barely-rounded corners." },
  ];
  var ACCENT_VARIANTS = ["material-you", "material-you-tint"];
  var DEFAULT_ACCENT = "#3e6098";

  function renderAppearance() {
    var prefs = FT.getAppearance();
    var accentCard;
    var themeCard;
    var update = function (patch) {
      prefs = Object.assign(prefs, patch);
      if (ACCENT_VARIANTS.includes(prefs.variant) && !prefs.accent) prefs.accent = DEFAULT_ACCENT;
      FT.setAppearance(prefs);
      reflect();
    };
    var reflect = function () {
      accentCard.hidden = !ACCENT_VARIANTS.includes(prefs.variant);
      // AMOLED is always dark, whatever the mode says.
      themeCard.classList.toggle("is-locked", prefs.variant === "amoled");
      var mode = document.documentElement.dataset.mode;
      main.querySelectorAll(".variant-thumb").forEach(function (thumb) {
        thumb.dataset.mode = thumb.dataset.variant === "amoled" ? "dark" : mode;
      });
    };

    themeCard = card(
      "Theme mode",
      optionCards(THEME_OPTIONS, prefs.mode, function (mode) {
        update({ mode: mode });
      }, "radio-card"),
      el("div", { class: "card-hint locked-hint" }, "This style is always dark."),
    );

    var variantCard = card(
      "Variant",
      optionCards(
        VARIANT_OPTIONS,
        prefs.variant,
        function (variant) {
          update({ variant: variant });
        },
        "variant-card",
        function (opt) {
          return el(
            "div",
            { class: "variant-thumb", "data-variant": opt.value },
            el("div", { class: "variant-thumb-bar" }),
          );
        },
      ),
    );

    var accentValue = el("code", { class: "accent-value" }, (prefs.accent || DEFAULT_ACCENT).toUpperCase());
    var accentInput = el("input", {
      type: "color",
      class: "accent-picker",
      value: prefs.accent || DEFAULT_ACCENT,
      "aria-label": "Accent color",
      oninput: function () {
        accentValue.textContent = accentInput.value.toUpperCase();
        update({ accent: accentInput.value });
      },
    });
    accentCard = card(
      "Accent color",
      el(
        "div",
        { class: "accent-row" },
        accentInput,
        accentValue,
        el("div", { class: "accent-hint" }, "Tints the search bar (and, for Material You, the page)."),
      ),
    );

    var shapeCard = card(
      "Search-bar shape",
      el(
        "div",
        { class: "appearance-preview" },
        el(
          "div",
          { class: "appearance-preview-bar" },
          el("div", { class: "appearance-preview-icon" }, ui.svgIcon('<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>', 18)),
          el("div", { class: "appearance-preview-text" }, "Search or type a command…"),
        ),
      ),
      optionCards(SHAPE_OPTIONS, prefs.shape, function (shape) {
        update({ shape: shape });
      }, "radio-card"),
    );

    main.append(
      screenHeader("Appearance", "Theme, variant, and search-bar styling. Saved on this device."),
      themeCard,
      variantCard,
      accentCard,
      shapeCard,
    );
    reflect();
  }

  // ---------------------------------------------------------------- commands

  function describeDevices(route) {
    return route.devices === "*" ? "All devices" : route.devices.join(", ");
  }

  function commandDetails(cmd) {
    var rows = [];
    var row = function (label, value, mono) {
      rows.push(el("div", { class: "cmd-detail-label" }, label), el("div", { class: mono ? "cmd-detail-value mono" : "cmd-detail-value" }, value));
    };
    row("Type", cmd.type === "prefix" ? "Prefix — typed directly before the term, e.g. " + cmd.triggers[0] + "term" : cmd.type === "redirect" ? "Redirect — opens the page; no search" : "Standard — trigger, then an optional query");
    if (cmd.triggers.length > 1) row("Triggers", cmd.triggers.join(", "), true);
    if (cmd.normalize && cmd.normalize.length) row("Query cleanup", cmd.normalize.join(" → "));
    cmd.routes.forEach(function (route) {
      if (cmd.routes.length > 1) rows.push(el("div", { class: "cmd-detail-route" }, describeDevices(route)));
      row("Opens", route.defaultUrl, true);
      if (route.searchUrl) row("Searches", route.searchUrl, true);
      (route.patterns || []).forEach(function (p) {
        row(cmd.triggers[0] + " " + p.match, p.url, true);
      });
    });
    return el("div", { class: "cmd-details" }, rows);
  }

  function commandRow(rc) {
    var cmd = rc.cmd;
    var tint = ui.resolveGroupTint(rc.groupColor);
    var favicon = el("div", { class: "cmd-row-favicon" });
    ui.renderFavicon(favicon, {
      iconUrl: FT.resolveIconUrl(cmd, FT.device),
      trigger: cmd.triggers[0],
      groupColor: rc.groupColor,
      size: 24,
    });
    var trigger = el("span", { class: "cmd-row-trigger" }, cmd.triggers[0]);
    trigger.style.background = tint.fill;
    trigger.style.color = tint.fg;
    var route = FT.findRoute(cmd.routes, FT.device) || cmd.routes[0];
    return el(
      "details",
      { class: "cmd-row" },
      el(
        "summary",
        { class: "cmd-row-summary" },
        favicon,
        trigger,
        el(
          "div",
          { class: "cmd-row-main" },
          el("div", { class: "cmd-row-name" }, cmd.name),
          el("div", { class: "cmd-row-url" }, route.searchUrl || route.defaultUrl),
        ),
      ),
      commandDetails(cmd),
    );
  }

  function renderCommands() {
    var all = FT.flattenCommands(config);
    var list = el("div", { id: "cmd-list" });
    var search = el("input", {
      type: "text",
      id: "cmd-search",
      placeholder: "Search commands…",
      autocomplete: "off",
      spellcheck: "false",
      "aria-label": "Search commands",
      oninput: function () {
        draw(search.value);
      },
    });
    var draw = function (filter) {
      var f = filter.trim().toLowerCase();
      list.replaceChildren();
      config.groups.forEach(function (group) {
        var matches = all.filter(function (rc) {
          if (rc.group !== group) return false;
          return (
            !f ||
            rc.cmd.name.toLowerCase().includes(f) ||
            rc.cmd.triggers.some(function (t) {
              return t.toLowerCase().includes(f);
            })
          );
        });
        if (!matches.length) return;
        list.append(el("div", { class: "commands-group-title" }, group.name), el("div", { class: "commands-group" }, matches.map(commandRow)));
      });
      if (!list.children.length) list.append(emptyState('No commands match "' + filter + '"'));
    };
    main.append(
      screenHeader(
        "Commands",
        plural(all.length, "command") + " in " + plural(config.groups.length, "group") + ". Click one to see where it goes. To change them, see Configuration.",
      ),
      el(
        "div",
        { class: "commands-toolbar" },
        el("div", { class: "list-search" }, ui.svgIcon('<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>', 16, "list-search-icon"), search),
      ),
      list,
    );
    draw("");
  }

  // ---------------------------------------------------------------- configuration

  function describeSource() {
    var custom = FT.getCustomConfig();
    var counts = plural(FT.flattenCommands(config).length, "command") + " in " + plural(config.groups.length, "group");
    if (!custom) return "Built-in config.json · " + counts;
    if (custom.source === "remote") {
      return "Synced from " + custom.url + " · " + counts + " · last updated " + ui.formatTimestamp(custom.fetchedAt);
    }
    return "Local copy, imported or edited on this device · " + counts;
  }

  /** Make `next` the active config. source: "remote" | "local". */
  function adoptConfig(next, source, url) {
    if (!FT.saveCustomConfig(source, next, url)) return false;
    config = FT.config = next;
    return true;
  }

  function parseConfigText(text) {
    var parsed = FT.normalizeConfig(JSON.parse(text));
    var errors = FT.validateConfig(parsed);
    if (errors.length) {
      var error = new Error(errors[0]);
      error.all = errors;
      throw error;
    }
    return parsed;
  }

  function renderConfiguration() {
    var custom = FT.getCustomConfig();
    var status = el("div", { class: "status success" }, describeSource());
    var rerender = function (message) {
      main.replaceChildren();
      renderConfiguration();
      if (message) snackbar(message);
    };
    var report = function (node, error) {
      node.className = "status error";
      node.replaceChildren(
        "Not saved: " + error.message,
        error.all && error.all.length > 1 ? " (and " + (error.all.length - 1) + " more)" : "",
      );
    };

    // ---- Source
    var check = button("Check for updates", "primary", function () {
      check.disabled = true;
      var request =
        custom && custom.source === "remote"
          ? FT.refreshRemoteConfig()
          : // "reload" bypasses both the HTTP cache and the service worker's copy.
            FT.fetchConfig("config.json", { cache: "reload" });
      request.then(
        function (fresh) {
          var changed = JSON.stringify(fresh) !== JSON.stringify(config);
          config = FT.config = fresh;
          rerender(changed ? "Config updated" : "Already up to date");
        },
        function (error) {
          check.disabled = false;
          report(status, error);
        },
      );
    });
    var sourceCard = card(
      "Active config",
      cardBody(
        status,
        el(
          "div",
          { class: "btn-row" },
          (!custom || custom.source === "remote") && check,
          custom &&
            button("Reset to built-in", "danger", function () {
              if (!confirm("Go back to this site's built-in config.json? Your " + (custom.source === "remote" ? "config URL" : "local copy") + " will be removed.")) return;
              FT.clearCustomConfig();
              FT.loadConfig().then(function (builtin) {
                config = FT.config = builtin;
                rerender("Using the built-in config");
              });
            }),
        ),
      ),
    );

    // ---- URL
    var urlStatus = el("div", { class: "status" });
    var urlInput = el("input", {
      type: "url",
      id: "config-url",
      placeholder: "https://example.com/fast-travel-config.json",
      value: custom && custom.source === "remote" ? custom.url : "",
      spellcheck: "false",
    });
    var loadUrl = function () {
      var url = urlInput.value.trim();
      if (!/^https?:\/\//i.test(url)) return report(urlStatus, new Error("Enter an http(s) URL"));
      urlStatus.className = "status";
      urlStatus.textContent = "Loading…";
      FT.fetchConfig(url, { cache: "no-cache", credentials: "omit" }).then(
        function (fresh) {
          if (adoptConfig(fresh, "remote", url)) rerender("Config loaded from URL");
          else report(urlStatus, new Error("this browser's storage is full or blocked"));
        },
        function (error) {
          report(urlStatus, error.network ? new Error("Couldn't fetch that URL. The host must allow cross-origin requests.") : error);
        },
      );
    };
    urlInput.addEventListener("keydown", function (e) {
      if (e.key === "Enter") loadUrl();
    });
    var urlCard = card(
      "Config URL",
      cardBody(
        el(
          "div",
          { class: "form-row" },
          el("label", { for: "config-url" }, "Hosted config JSON"),
          el("div", { class: "inline-form" }, urlInput, button("Load", "primary", loadUrl)),
          el(
            "div",
            { class: "form-hint" },
            "Keep your commands in one JSON file and use it everywhere: the Fast Travel extension and Android app read the same format. The file is re-downloaded once a day. The host must allow cross-origin requests — a raw GitHub or gist URL does.",
          ),
        ),
        urlStatus,
      ),
    );

    // ---- File
    var fileStatus = el("div", { class: "status" });
    var fileInput = el("input", { type: "file", accept: ".json,application/json", hidden: true });
    fileInput.addEventListener("change", function () {
      var file = fileInput.files[0];
      if (!file) return;
      file
        .text()
        .then(parseConfigText)
        .then(
          function (parsed) {
            if (adoptConfig(parsed, "local")) rerender("Config imported");
            else report(fileStatus, new Error("this browser's storage is full or blocked"));
          },
          function (error) {
            report(fileStatus, error);
          },
        );
      fileInput.value = "";
    });
    var fileCard = card(
      "Import / Export",
      cardBody(
        el(
          "div",
          { class: "btn-row first" },
          fileInput,
          button("Choose file…", "primary", function () {
            fileInput.click();
          }),
          button("Export current config", "", function () {
            var blob = new Blob([JSON.stringify(config, null, 2) + "\n"], { type: "application/json" });
            var a = el("a", { href: URL.createObjectURL(blob), download: "fast-travel-config.json" });
            a.click();
            setTimeout(function () {
              URL.revokeObjectURL(a.href);
            }, 1000);
          }),
        ),
        el("div", { class: "form-hint" }, "An imported file replaces the active config on this device only. Fast Travel v1 configs are converted automatically."),
        fileStatus,
      ),
    );

    // ---- JSON editor
    var editStatus = el("div", { class: "status" });
    var editor = el("textarea", { id: "config-json", spellcheck: "false", "aria-label": "Config JSON" });
    editor.value = JSON.stringify(config, null, 2);
    var editCard = card(
      "Edit as JSON",
      cardBody(
        el(
          "div",
          { class: "form-hint first" },
          "Add, change or remove commands here; the format is described by ",
          link("config.schema.json", "config.schema.json"),
          ". Saving keeps a local copy on this device",
          custom && custom.source === "remote" ? " and stops syncing from the config URL." : ".",
        ),
        editor,
        el(
          "div",
          { class: "btn-row" },
          button("Validate & save", "primary", function () {
            try {
              var parsed = parseConfigText(editor.value);
              if (adoptConfig(parsed, "local")) rerender("Config saved");
              else report(editStatus, new Error("this browser's storage is full or blocked"));
            } catch (error) {
              report(editStatus, error);
            }
          }),
        ),
        editStatus,
      ),
    );

    main.append(
      screenHeader("Configuration", "Where your commands come from, and how to change them."),
      sourceCard,
      urlCard,
      fileCard,
      editCard,
    );
  }

  // ---------------------------------------------------------------- ignore list

  function renderIgnoreList() {
    var permanentList = el("div", { class: "ignore-list" });
    var candidateList = el("div", { class: "ignore-list" });
    var thresholdValue = el("span", { class: "threshold-number" });
    var decrease = button("−", "stepper-btn", function () {
      setThreshold(-1);
    });
    var increase = button("+", "stepper-btn", function () {
      setThreshold(1);
    });
    decrease.title = "Decrease threshold";
    increase.title = "Increase threshold";
    var resetAll = button("Reset all counts", "btn danger full-width", function () {
      if (!confirm("Reset all dismissal counts? Permanent entries are unaffected.")) return;
      FT.clearAllCandidates();
      refresh();
    });
    var input = el("input", { type: "text", id: "ignore-add-input", placeholder: "Add a term…", autocomplete: "off", spellcheck: "false", "aria-label": "Term to ignore" });
    var add = function () {
      var term = input.value.trim();
      if (!term) return;
      FT.addLocalIgnore(term);
      // A manual add settles it; stop tracking the word.
      FT.removeCandidate(term);
      input.value = "";
      refresh();
    };
    input.addEventListener("keydown", function (e) {
      if (e.key === "Enter") add();
    });

    function setThreshold(delta) {
      FT.setAutoIgnoreThreshold(FT.getAutoIgnoreThreshold() + delta);
      refresh();
    }

    function iconButton(symbol, className, title, onclick) {
      var b = button(symbol, "icon-btn " + className, onclick);
      b.title = title;
      b.setAttribute("aria-label", title);
      return b;
    }

    function refresh() {
      var threshold = FT.getAutoIgnoreThreshold();
      thresholdValue.textContent = threshold;
      decrease.disabled = threshold <= FT.AUTO_IGNORE_THRESHOLD_MIN;
      increase.disabled = threshold >= FT.AUTO_IGNORE_THRESHOLD_MAX;

      var permanent = FT.loadLocalIgnores().slice().sort();
      permanentList.replaceChildren();
      if (!permanent.length) {
        permanentList.append(emptyState("No permanent entries", "Add one above, or confirm an auto-tracked word below."));
      }
      permanent.forEach(function (term) {
        permanentList.append(
          el(
            "div",
            { class: "ignore-row" },
            el("span", { class: "ignore-trigger" }, term),
            el(
              "span",
              { class: "ignore-actions" },
              iconButton("×", "danger", "Remove " + term, function () {
                FT.removeLocalIgnore(term);
                refresh();
              }),
            ),
          ),
        );
      });

      var candidates = FT.loadCandidates();
      var entries = Object.keys(candidates)
        .map(function (term) {
          var c = candidates[term];
          return { term: term, count: c.count, pinned: c.doNotIgnore, state: c.doNotIgnore ? "red" : c.count >= threshold ? "active" : "below" };
        })
        .sort(function (a, b) {
          return b.count - a.count || a.term.localeCompare(b.term);
        });
      resetAll.disabled = !entries.length;
      candidateList.replaceChildren();
      if (!entries.length) {
        candidateList.append(emptyState("No tracked words yet", "Choose “Default search” on a typo prompt to start tracking."));
      }
      entries.forEach(function (entry) {
        candidateList.append(
          el(
            "div",
            { class: "ignore-row candidate-row " + entry.state },
            entry.pinned && el("span", { class: "state-icon", "aria-hidden": "true" }, "⊘"),
            el("span", { class: "ignore-trigger" }, entry.term),
            el("span", { class: "ignore-count", title: plural(entry.count, "dismissal") }, "×" + entry.count),
            el("span", { class: "state-label" }, entry.state === "active" ? "ignored" : entry.pinned ? "never ignored" : "below threshold"),
            el(
              "span",
              { class: "ignore-actions" },
              iconButton("✓", "primary", "Ignore " + entry.term + " permanently", function () {
                FT.addLocalIgnore(entry.term);
                FT.removeCandidate(entry.term);
                refresh();
              }),
              iconButton("⊘", entry.pinned ? "active" : "", entry.pinned ? "Allow " + entry.term + " to be auto-ignored" : "Never ignore " + entry.term, function () {
                FT.setDoNotIgnore(entry.term, !entry.pinned);
                refresh();
              }),
              iconButton("×", "danger", "Stop tracking " + entry.term, function () {
                FT.removeCandidate(entry.term);
                refresh();
              }),
            ),
          ),
        );
      });
    }

    main.append(
      screenHeader(
        "Ignore list",
        "Words listed here are never treated as a mistyped command. Declining a typo prompt (“Default search”) counts as a dismissal; a word is ignored automatically once it reaches the threshold.",
      ),
      card("Permanent", cardBody(el("div", { class: "inline-form ignore-add" }, input, button("+", "primary", add)), permanentList)),
      card(
        "Auto-ignore tracking",
        cardBody(
          el(
            "div",
            { class: "threshold-row" },
            el(
              "div",
              { class: "threshold-text" },
              el("div", { class: "threshold-title" }, "Threshold"),
              el("div", { class: "threshold-hint" }, "Dismissals before a word is ignored automatically"),
            ),
            el("div", { class: "stepper" }, decrease, thresholdValue, increase),
          ),
          resetAll,
          candidateList,
        ),
      ),
    );
    refresh();
  }

  // ---------------------------------------------------------------- history

  function renderHistory() {
    var body = el("div", { class: "card-body" });
    var names = new Map(
      FT.flattenCommands(config).map(function (rc) {
        return [rc.cmd.id, rc.cmd.name];
      }),
    );
    var clear = button("Clear all", "danger", function () {
      if (!confirm("Clear all history?")) return;
      FT.clearHistory();
      refresh();
      snackbar("History cleared");
    });
    function refresh() {
      var history = FT.getHistory();
      clear.disabled = !history.length;
      body.replaceChildren();
      if (!history.length) return body.append(emptyState("No searches yet", "Your history will appear here."));
      history.forEach(function (entry) {
        body.append(
          el(
            "div",
            { class: "history-item" },
            el("span", { class: "history-query" }, entry.query),
            names.has(entry.commandId) && el("span", { class: "history-cmd" }, names.get(entry.commandId)),
            el("span", { class: "history-time" }, ui.formatTimestamp(entry.timestamp)),
          ),
        );
      });
    }
    main.append(
      screenHeader("History", "The last 50 searches you made. Stored on this device only; used for the recent-searches list and to rank quick commands."),
      el("section", { class: "card" }, el("div", { class: "card-header split" }, "Recent searches", clear), body),
    );
    refresh();
  }

  // ---------------------------------------------------------------- suggestions

  function renderSuggestions() {
    var prefs = FT.getSuggestionsPrefs();
    main.append(
      screenHeader("Suggestions", "Choose what appears in the dropdown while you type."),
      card(
        "Suggestion sources",
        cardBody(
          toggleRow(
            "Search engine suggestions",
            "Autocomplete from the engine you are searching (Google by default). What you type is sent to that engine as you type it.",
            prefs.engineSuggestions,
            function (on) {
              FT.setSuggestionsPrefs({ engineSuggestions: on });
            },
          ),
          toggleRow(
            "Fast Travel history",
            "Show your matching past searches alongside engine suggestions.",
            prefs.blendFtHistory,
            function (on) {
              FT.setSuggestionsPrefs({ blendFtHistory: on });
            },
          ),
          el(
            "p",
            { class: "suggestions-privacy-note" },
            "History matching happens on this device; your history is never sent to a suggestion API or anywhere else. A web page can only read suggestion APIs that permit it — engines that don't (DuckDuckGo, Bing) show the default engine's suggestions instead.",
          ),
        ),
      ),
    );
  }

  // ---------------------------------------------------------------- search engine

  function steps() {
    return el(
      "ol",
      { class: "setup-steps" },
      Array.prototype.map.call(arguments, function (step) {
        return el("li", null, step);
      }),
    );
  }

  function strong(text) {
    return el("strong", null, text);
  }

  function renderSearchEngine() {
    var home = new URL("./", location.href).href;
    var template = home + "?q=%s";
    var ua = navigator.userAgent;
    var firefox = /Firefox|FxiOS/.test(ua);
    var mobile = FT.device === "Android" || FT.device === "iOS";
    var browser = function (title, isCurrent, content) {
      return el("details", { class: "setup-browser", open: isCurrent }, el("summary", null, title, isCurrent && el("span", { class: "setup-current" }, "this browser")), content);
    };

    main.append(screenHeader("Default search engine", "Route the address bar through Fast Travel, so every command works from anywhere."));

    if (FT.read(FT.KEYS.searchEngineActive, false)) {
      main.append(
        card(
          null,
          cardBody(
            el("p", { class: "form-hint first" }, "✓ Searches from this browser's address bar are reaching Fast Travel."),
            el(
              "div",
              { class: "btn-row" },
              button("Not using Fast Travel as default? Reset status", "", function () {
                FT.remove(FT.KEYS.searchEngineActive);
                route();
              }),
            ),
          ),
        ),
      );
    }

    main.append(
      card(
        "Your search URL",
        cardBody(
          copyField("URL with %s in place of the query", template),
          el("p", { class: "form-hint" }, "This is all a browser needs: it replaces %s with what you typed and opens the result, and Fast Travel sends you on from there."),
        ),
      ),
      card(
        "Set it up",
        cardBody(
          browser(
            "Chrome, Edge, Brave and other Chromium browsers (desktop)",
            !firefox && !mobile,
            steps(
              el("span", null, "Open ", strong("Settings → Search engine → Manage search engines and site search"), " (", el("code", null, "chrome://settings/searchEngines"), ")."),
              el("span", null, "Next to ", strong("Site search"), ", click ", strong("Add"), "."),
              el("span", null, "Name it ", strong("Fast Travel"), ", pick any shortcut (e.g. ", el("code", null, "ft"), ") and paste the search URL above."),
              el("span", null, "Find the new entry, open its ", strong("⋮"), " menu and choose ", strong("Make default"), "."),
            ),
          ),
          browser(
            "Chrome on Android / iOS",
            !firefox && mobile,
            steps(
              el("span", null, "Run any search from ", el("a", { href: home }, "the Fast Travel page"), " (don't skip this: it is how Chrome learns about the site)."),
              el("span", null, "Open ", strong("⋮ → Settings → Search engine"), "."),
              el("span", null, "Pick ", strong("Fast Travel"), " under “Recently visited”."),
            ),
          ),
          browser(
            "Firefox (desktop)",
            firefox && !mobile,
            steps(
              el("span", null, "Open ", el("a", { href: home }, "the Fast Travel page"), ", right-click the address bar and choose ", strong("Add “Fast Travel”"), "."),
              el("span", null, "Open ", strong("Settings → Search"), " (", el("code", null, "about:preferences#search"), ")."),
              el("span", null, "Under ", strong("Default Search Engine"), ", select ", strong("Fast Travel"), "."),
            ),
          ),
          browser(
            "Firefox on Android / iOS",
            firefox && mobile,
            steps(
              el("span", null, "Open ", strong("⋮ → Settings → Search → Default search engine"), "."),
              el("span", null, "Tap ", strong("Add search engine"), ", name it ", strong("Fast Travel"), " and paste the search URL above."),
              el("span", null, "Select ", strong("Fast Travel"), "."),
            ),
          ),
          el("p", { class: "form-hint" }, "Prefer not to change your default? Add it as a site search / keyword instead and type the shortcut first."),
        ),
      ),
    );
  }

  // ---------------------------------------------------------------- about

  function renderAbout() {
    var app = "https://github.com/DoubleGremlin181/fast-travel-app";
    main.append(
      screenHeader("About"),
      card(
        "Fast Travel",
        el(
          "div",
          { class: "card-body about-info" },
          el("p", null, "Supercharge your search bar. Type commands to navigate the web faster."),
          el("p", null, "This is the self-hosted web version: a static page with no server, no accounts and no tracking. Your settings and history stay in this browser."),
          el("p", null, link("View source on GitHub", "https://github.com/DoubleGremlin181/fast-travel")),
        ),
      ),
      card(
        "Extension and Android app",
        el(
          "div",
          { class: "card-body about-info" },
          el("p", null, "The same commands and config format, with a new tab page, address-bar suggestions, a home-screen widget and installed-app launching."),
          el(
            "p",
            null,
            link("Firefox Add-ons", "https://addons.mozilla.org/firefox/addon/fast-travel/"),
            " · ",
            link("Google Play", "https://play.google.com/store/apps/details?id=sh.kavi.fasttravel"),
            " · ",
            link("Chrome (GitHub Releases)", app + "/releases/latest"),
            " · ",
            link("Project", app),
          ),
        ),
      ),
      card(
        "Credits",
        el(
          "div",
          { class: "card-body about-info" },
          el("p", null, "Built by DoubleGremlin181. The command catalog is community-sourced; contributions are welcome via pull request."),
          el("p", null, "Thanks to ", link("Ten Blue Links", "https://tenbluelinks.org/"), " for the reference on replacing a browser's default search engine."),
        ),
      ),
    );
  }

  // ---------------------------------------------------------------- router

  var ROUTES = {
    "#/appearance": renderAppearance,
    "#/commands": renderCommands,
    "#/configuration": renderConfiguration,
    "#/ignore-list": renderIgnoreList,
    "#/history": renderHistory,
    "#/suggestions": renderSuggestions,
    "#/search-engine": renderSearchEngine,
    "#/about": renderAbout,
  };
  // Screens that can render without a config (so a broken one can be replaced).
  var CONFIG_FREE = ["#/appearance", "#/ignore-list", "#/suggestions", "#/search-engine", "#/about"];

  function route() {
    var hash = ROUTES[location.hash] ? location.hash : "#/appearance";
    document.querySelectorAll(".sidebar-link[data-route]").forEach(function (a) {
      var current = a.dataset.route === hash;
      a.classList.toggle("active", current);
      if (current) a.setAttribute("aria-current", "page");
      else a.removeAttribute("aria-current");
    });
    main.replaceChildren();
    if (!config && !CONFIG_FREE.includes(hash)) {
      main.append(
        screenHeader("Configuration"),
        card(
          null,
          cardBody(
            el("div", { class: "status error" }, "The command config could not be loaded. Check your connection and reload."),
            FT.getCustomConfig() &&
              el(
                "div",
                { class: "btn-row" },
                button("Reset to built-in", "danger", function () {
                  FT.clearCustomConfig();
                  location.reload();
                }),
              ),
          ),
        ),
      );
      return;
    }
    try {
      ROUTES[hash]();
    } catch (error) {
      // A screen that cannot render must not take the way out with it.
      console.error("[fast-travel]", error);
      main.replaceChildren(
        screenHeader("Something went wrong"),
        card(
          null,
          cardBody(
            el("div", { class: "status error" }, "This screen could not be shown, most likely because of damaged saved data."),
            el(
              "div",
              { class: "btn-row" },
              button("Reset all Fast Travel data in this browser", "danger", function () {
                if (!confirm("Remove your Fast Travel settings, history, ignore lists and saved config from this browser?")) return;
                Object.keys(FT.KEYS).forEach(function (name) {
                  FT.remove(FT.KEYS[name]);
                });
                location.reload();
              }),
            ),
          ),
        ),
      );
    }
    window.scrollTo(0, 0);
  }

  FT.boot.then(function (state) {
    config = state.config;
    window.addEventListener("hashchange", route);
    route();
    // Everything here is saved in localStorage; say so when that is impossible.
    if (!FT.write("fast-travel-storage-check", 1)) {
      snackbar({ message: "This browser is blocking storage for this site, so changes here cannot be saved.", durationMs: 10000 });
    }
    FT.remove("fast-travel-storage-check");
    document.documentElement.dataset.ftReady = "1";
  });
})();
