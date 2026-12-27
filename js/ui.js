/* Fast Travel — small DOM helpers shared by the search and settings pages.
 * Ported from the extension's extension/src/ui (favicon, group-colors, snackbar)
 * and options/dom.ts. */
(function () {
  "use strict";
  var FT = window.FT;

  /** el("div", { class: "x", onclick: fn }, child, "text", [more, children], …) */
  function el(tag, attrs) {
    var node = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (key) {
      var value = attrs[key];
      if (value === null || value === undefined || value === false) return;
      if (key === "class") node.className = value;
      else if (typeof value === "function") node.addEventListener(key.replace(/^on/, ""), value);
      else if (key === "value" || key === "checked") node[key] = value;
      else node.setAttribute(key, value === true ? "" : String(value));
    });
    // Children: nodes, strings or (nested) arrays of them; falsy ones are skipped.
    Array.prototype.slice
      .call(arguments, 2)
      .flat(Infinity)
      .forEach(function (child) {
        if (child !== null && child !== undefined && child !== false && child !== "") node.append(child);
      });
    return node;
  }

  /** Inline stroke icon from path markup (static strings only). */
  function svgIcon(inner, size, className) {
    var svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("width", size || 16);
    svg.setAttribute("height", size || 16);
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "1.75");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    svg.setAttribute("aria-hidden", "true");
    if (className) svg.setAttribute("class", className);
    svg.innerHTML = inner;
    return svg;
  }

  // A group's hex color picks one of the curated (fill, foreground) tint pairs
  // defined in css/theme.css; anything grey or unparseable is neutral.
  var HUE_BUCKETS = [
    [15, "red"],
    [45, "orange"],
    [65, "amber"],
    [165, "green"],
    [200, "cyan"],
    [255, "blue"],
    [300, "purple"],
    [344, "pink"],
    [360, "red"],
  ];

  function tint(name) {
    return { fill: "var(--tint-" + name + "-fill)", fg: "var(--tint-" + name + "-fg)" };
  }

  function resolveGroupTint(color) {
    var hex = /^#?([0-9a-f]{6})/i.exec(typeof color === "string" ? color.trim() : "");
    if (!hex) return tint("neutral");
    // Brand yellows sit on the orange/amber hue boundary; they are amber.
    if (/^(fbbc04|f9ab00|eab308)$/i.test(hex[1])) return tint("amber");
    var n = parseInt(hex[1], 16);
    var r = ((n >> 16) & 255) / 255;
    var g = ((n >> 8) & 255) / 255;
    var b = (n & 255) / 255;
    var max = Math.max(r, g, b);
    var min = Math.min(r, g, b);
    var l = (max + min) / 2;
    var d = max - min;
    if (d === 0) return tint("neutral");
    var s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (s < 0.12 || l < 0.1 || l > 0.92) return tint("neutral");
    var h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h = Math.round(h * 60);
    return tint(
      HUE_BUCKETS.find(function (bucket) {
        return h <= bucket[0];
      })[1],
    );
  }

  /** Favicon image, or (no URL / failed load) a tinted monogram of the trigger. */
  function renderFavicon(container, opts) {
    var paintMonogram = function () {
      var t = resolveGroupTint(opts.groupColor);
      container.replaceChildren(el("span", null, (opts.trigger || "?").charAt(0).toUpperCase()));
      container.classList.add("monogram");
      container.style.background = t.fill;
      container.style.color = t.fg;
    };
    container.replaceChildren();
    container.classList.remove("monogram");
    container.style.background = "";
    container.style.color = "";
    if (!opts.iconUrl) return paintMonogram();
    var size = opts.size || 20;
    var img = el("img", { alt: "", width: size, height: size, loading: "lazy", referrerpolicy: "no-referrer" });
    img.addEventListener("error", paintMonogram);
    container.appendChild(img);
    img.src = opts.iconUrl;
  }

  /** Toast. Needs <div id="snackbar-root"> in the page. */
  var queue = [];
  var active = false;

  function showSnackbar(opts) {
    queue.push(typeof opts === "string" ? { message: opts } : opts);
    if (!active) nextSnackbar();
  }

  function nextSnackbar() {
    var opts = queue.shift();
    var rootEl = document.getElementById("snackbar-root");
    active = !!(opts && rootEl);
    if (!active) return;
    var node = el("div", { class: "snackbar", role: "status" }, el("span", null, opts.message));
    var dismiss = function () {
      clearTimeout(timer);
      if (node.classList.contains("leaving")) return;
      node.classList.add("leaving");
      setTimeout(function () {
        node.remove();
        nextSnackbar();
      }, 220);
    };
    if (opts.actionLabel && opts.onAction) {
      node.appendChild(
        el(
          "button",
          {
            class: "snackbar-action",
            type: "button",
            onclick: function () {
              opts.onAction();
              dismiss();
            },
          },
          opts.actionLabel,
        ),
      );
    }
    rootEl.appendChild(node);
    var timer = setTimeout(dismiss, opts.durationMs || 3500);
  }

  function formatTimestamp(ts) {
    if (!ts) return "";
    var minutes = Math.floor((Date.now() - ts) / 60000);
    if (minutes < 1) return "just now";
    if (minutes < 60) return minutes + "m ago";
    var hours = Math.floor(minutes / 60);
    if (hours < 24) return hours + "h ago";
    var days = Math.floor(hours / 24);
    return days < 7 ? days + "d ago" : new Date(ts).toLocaleDateString();
  }

  // Follow the OS theme while in "system" mode, and pick up appearance changes
  // made in another tab (e.g. the settings page).
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", function () {
    FT.applyAppearance(FT.getAppearance());
  });
  window.addEventListener("storage", function (e) {
    if (e.key === FT.KEYS.appearance) FT.applyAppearance(FT.getAppearance());
  });

  FT.ui = {
    el: el,
    svgIcon: svgIcon,
    resolveGroupTint: resolveGroupTint,
    renderFavicon: renderFavicon,
    showSnackbar: showSnackbar,
    formatTimestamp: formatTimestamp,
  };
})();
