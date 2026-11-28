// Favicon Tint: lightly tints Zen's sidebar with the main colour of the current tab's favicon.
//
// The tint is one extra layer inside #zen-browser-background, under Zen's grain, so it sits on
// top of the workspace theme without touching it. It covers the sidebar and fades out a little
// past its edge, or covers the whole window frame if "Tint area" is set to that.
//
// Colour picking: the favicon is drawn at 32x32, and opaque pixels are grouped into 24 hue
// buckets weighted by chroma, so greys, black and white count for nothing. The heaviest bucket
// wins. Mostly-grey icons (GitHub, X, Wikipedia) give no tint at all, and the sidebar fades back
// to the theme. The picked colour is evened out in lightness and saturation so a dark navy and a
// neon yellow both read as a gentle wash.
//
// Two-tone style (the default): like Zen's own two-colour themes, a second colour is blended in. Zen mixes in
// OKLab; this uses OKLCH, which travels round the hue wheel so the middle stays colourful. The
// second colour is the icon's next strongest hue if that is clearly different (at least 45
// degrees round the colour wheel and a fair share of the icon); otherwise a neighbouring hue
// 40 degrees along, so single-colour icons still get a gentle shift.
(() => {
  const ID = "favicon-tint";
  const SCRIPT_URI = `chrome://sine/content/${ID}/${ID}.uc.js`;
  const PREFIX = `sine.${ID}.`;
  const PREF_ENABLED = PREFIX + "enabled";   // bool, default true
  const PREF_STRENGTH = PREFIX + "strength"; // int percent, default 12
  const PREF_AREA = PREFIX + "area";         // "sidebar" | "frame"
  const PREF_STYLE = PREFIX + "style";       // "two-tone" (default) | "solid"
  const PREFS = [PREF_ENABLED, PREF_STRENGTH, PREF_AREA, PREF_STYLE];
  const TAG = "[FaviconTint]";
  const LAYER_ID = "favicon-tint-layer";
  const COMPACT_ID = "favicon-tint-compact"; // inside the floating compact-mode sidebar
  const SAMPLE = 32;
  const MIN_COLOURFUL = 0.06; // share of chroma-weighted pixels below which an icon counts as grey
  const FADE_PX = 120;        // how far past the sidebar edge the tint fades out

  if (window.__faviconTint) return;
  window.__faviconTint = true;

  const prefBool = (p, d) => { try { return Services.prefs.getBoolPref(p, d); } catch { return d; } };
  const prefNum = (p, d) => {
    try {
      const t = Services.prefs.getPrefType(p);
      if (t === Services.prefs.PREF_INT) return Services.prefs.getIntPref(p);
      if (t === Services.prefs.PREF_STRING) { const n = parseFloat(Services.prefs.getStringPref(p)); return isNaN(n) ? d : n; }
    } catch {}
    return d;
  };
  const prefStr = (p, d) => { try { return Services.prefs.getStringPref(p, d); } catch { return d; } };

  // ---------- colour extraction ----------

  // Per-window cache so each icon is only analysed once per session in this window.
  // iconURL -> { main: [h,s,l], second: [h,s,l], derived: bool } | null
  const cache = (globalThis.__faviconTintCache2 ??= new Map());
  const remember = (key, val) => {
    cache.set(key, val);
    if (cache.size > 300) cache.delete(cache.keys().next().value);
  };

  let canvas;
  function analyse(img) {
    canvas ??= document.createElementNS("http://www.w3.org/1999/xhtml", "canvas");
    canvas.width = canvas.height = SAMPLE;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.clearRect(0, 0, SAMPLE, SAMPLE);
    ctx.drawImage(img, 0, 0, SAMPLE, SAMPLE);
    const data = ctx.getImageData(0, 0, SAMPLE, SAMPLE).data;

    const BINS = 24;
    const weight = new Float64Array(BINS), rs = new Float64Array(BINS), gs = new Float64Array(BINS), bs = new Float64Array(BINS);
    let opaque = 0, colourful = 0;
    for (let i = 0; i < data.length; i += 4) {
      const a = data[i + 3] / 255;
      if (a < 0.5) continue;
      opaque++;
      const r = data[i] / 255, g = data[i + 1] / 255, b = data[i + 2] / 255;
      const max = Math.max(r, g, b), min = Math.min(r, g, b), c = max - min;
      if (c < 0.12) continue; // grey-ish
      let h;
      if (max === r) h = ((g - b) / c) % 6;
      else if (max === g) h = (b - r) / c + 2;
      else h = (r - g) / c + 4;
      h = (h * 60 + 360) % 360;
      const w = c * c * a; // favour strongly coloured pixels
      const bin = Math.floor(h / (360 / BINS)) % BINS;
      weight[bin] += w; rs[bin] += r * w; gs[bin] += g * w; bs[bin] += b * w;
      colourful += c * a;
    }
    if (!opaque || colourful / opaque < MIN_COLOURFUL) return null;

    // Pick the heaviest hue, counting its neighbours so a gradient isn't split across bins.
    let best = -1, bestW = 0;
    for (let k = 0; k < BINS; k++) {
      const w = weight[k] + 0.5 * (weight[(k + 1) % BINS] + weight[(k + BINS - 1) % BINS]);
      if (w > bestW) { bestW = w; best = k; }
    }
    if (best < 0 || !weight[best]) return null;
    const avg = (k) => [rs[k] / weight[k], gs[k] / weight[k], bs[k] / weight[k]];
    const main = normalise(avg(best));

    // Second colour: the heaviest hue at least 3 bins (45 degrees) from the main one, ignoring
    // thin anti-aliasing fringes.
    let second = null, secondW = 0;
    for (let k = 0; k < BINS; k++) {
      const dist = Math.min(Math.abs(k - best), BINS - Math.abs(k - best));
      if (dist < 3 || weight[k] < 0.15 * weight[best]) continue;
      const w = weight[k] + 0.5 * (weight[(k + 1) % BINS] + weight[(k + BINS - 1) % BINS]);
      if (w > secondW) { secondW = w; second = k; }
    }
    let secondCol = second === null ? null : normalise(avg(second));
    const hueGap = (a, b) => { const d = Math.abs(a[0] - b[0]) % 360; return Math.min(d, 360 - d); };
    const derived = !secondCol || hueGap(main, secondCol) < 30;
    if (derived) secondCol = [(main[0] + 40) % 360, main[1], Math.min(main[2] + 4, 64)];
    return { main, second: secondCol, derived };
  }

  // Even out lightness and saturation so every site gets a similar-strength wash.
  function normalise([r, g, b]) {
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    let h = 0;
    const l = (max + min) / 2, d = max - min;
    let s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
    if (d) {
      if (max === r) h = ((g - b) / d) % 6;
      else if (max === g) h = (b - r) / d + 2;
      else h = (r - g) / d + 4;
      h = (h * 60 + 360) % 360;
    }
    s = Math.min(Math.max(s, 0.45), 0.85);
    const L = Math.min(Math.max(l, 0.45), 0.6);
    return [Math.round(h), Math.round(s * 100), Math.round(L * 100)];
  }

  const loading = new Map(); // iconURL -> Promise
  function colourFor(url) {
    if (!url) return Promise.resolve(null);
    if (cache.has(url)) return Promise.resolve(cache.get(url));
    if (loading.has(url)) return loading.get(url);
    const p = new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        let col = null;
        try { col = analyse(img); } catch (e) { console.warn(TAG, "couldn't read icon", e); }
        remember(url, col);
        resolve(col);
      };
      img.onerror = () => { resolve(null); };
      img.src = url;
    }).finally(() => loading.delete(url));
    loading.set(url, p);
    return p;
  }

  // ---------- painting ----------

  const CSS = `
    @property --fvt-colour {
      syntax: "<color>";
      inherits: true;
      initial-value: transparent;
    }
    @property --fvt-colour2 {
      syntax: "<color>";
      inherits: true;
      initial-value: transparent;
    }
    #${LAYER_ID}, #${COMPACT_ID} {
      --fvt-colour: transparent;
      --fvt-colour2: transparent;
      transition: --fvt-colour 450ms ease, --fvt-colour2 450ms ease;
    }
    #${LAYER_ID} {
      position: absolute;
      inset: 0;
      pointer-events: none;
      background: var(--fvt-fill, transparent);
      mask-image: var(--fvt-mask, none);
    }
    /* Compact mode: the floating sidebar paints its own blurred, darkened background
       (.zen-toolbar-background, made see-through by Zia). This layer sits above its dark
       ::after so the colour isn't muted, and follows its rounded corners. */
    #${COMPACT_ID} {
      display: none;
      position: absolute;
      inset: 0;
      z-index: 1;
      border-radius: inherit;
      pointer-events: none;
      /* Top to bottom down the floating sidebar. In solid style both colours are the same. */
      background: linear-gradient(170deg in oklch, var(--fvt-colour) 15%, var(--fvt-colour2) 90%);
      /* Over a see-through sidebar the same alpha reads heavier than on the frame. */
      opacity: 0.75;
    }
    :root[zen-compact-mode="true"] #${COMPACT_ID} { display: block; }
    #${COMPACT_ID}[hidden] { display: none !important; }
    @media (prefers-reduced-motion: reduce) {
      #${LAYER_ID}, #${COMPACT_ID} { transition-duration: 1ms; }
    }
  `;
  const SHEET = "data:text/css;charset=utf-8," + encodeURIComponent(CSS);

  let layer = null;
  function ensureLayer() {
    if (layer?.isConnected) return layer;
    const bg = document.getElementById("zen-browser-background");
    if (!bg) return null;
    layer = document.createElementNS("http://www.w3.org/1999/xhtml", "div");
    layer.id = LAYER_ID;
    const grain = document.getElementById("zen-browser-grain");
    bg.insertBefore(layer, grain?.parentElement === bg ? grain : null);
    return layer;
  }

  let compactLayer = null;
  function ensureCompactLayer() {
    if (compactLayer?.isConnected) return compactLayer;
    const host = document.querySelector("#navigator-toolbox .zen-toolbar-background");
    if (!host) return null;
    compactLayer = document.createElementNS("http://www.w3.org/1999/xhtml", "div");
    compactLayer.id = COMPACT_ID;
    host.appendChild(compactLayer);
    compactLayer.hidden = prefStr(PREF_AREA, "sidebar") === "frame";
    if (lastColours) setVars(compactLayer, lastColours);
    return compactLayer;
  }
  const isCompact = () => document.documentElement.getAttribute("zen-compact-mode") === "true";

  // Geometry: where the sidebar is, so the gradient can follow it (left or right side).
  function updateGeometry() {
    if (!layer) return;
    const area = prefStr(PREF_AREA, "sidebar");
    if (compactLayer) compactLayer.hidden = area === "frame";
    // In compact mode the floating sidebar carries the tint itself, so the frame stays clear.
    if (area !== "frame" && isCompact()) {
      layer.style.setProperty("--fvt-fill", "transparent");
      layer.style.setProperty("--fvt-mask", "none");
      return;
    }
    if (area === "frame") {
      // Like Zen's base gradient: diagonal, fully the second colour three-quarters across.
      layer.style.setProperty("--fvt-fill", "linear-gradient(135deg in oklch, var(--fvt-colour) 0%, var(--fvt-colour2) 75%)");
      layer.style.setProperty("--fvt-mask", "none");
      return;
    }
    const tb = document.getElementById("navigator-toolbox");
    const r = tb?.getBoundingClientRect();
    const W = window.innerWidth || 1;
    // Collapsed / compact sidebar: tint a thin strip so the frame still hints at the site.
    const width = r && r.width > 1 ? r.width : 0;
    const right = r && width && r.left > W / 2;
    const dir = right ? "to left" : "to right";
    const solid = Math.max(width, 0);
    // Colour runs down the sidebar; the mask keeps it to the sidebar and fades it into the frame.
    layer.style.setProperty(
      "--fvt-fill",
      `linear-gradient(${right ? 190 : 170}deg in oklch, var(--fvt-colour) 15%, var(--fvt-colour2) 90%)`
    );
    layer.style.setProperty(
      "--fvt-mask",
      `linear-gradient(${dir}, black 0, black ${solid}px, transparent ${solid + FADE_PX}px)`
    );
  }

  let current = null; // dedupe key: colours, strength, style
  let lastColours = null; // [c1, c2] last applied, for a compact layer created later
  const setVars = (el, [c1, c2]) => {
    el.style.setProperty("--fvt-colour", c1);
    el.style.setProperty("--fvt-colour2", c2);
  };
  const setColours = (pair) => {
    lastColours = pair;
    if (layer) setVars(layer, pair);
    const c = ensureCompactLayer();
    if (c) setVars(c, pair);
  };
  let disposed = false; // set when Sine turns the mod off; late icon results are ignored
  function paint(col) {
    if (disposed || !ensureLayer()) return;
    updateGeometry();
    const strength = Math.min(Math.max(prefNum(PREF_STRENGTH, 12), 0), 60);
    if (!col || !prefBool(PREF_ENABLED, true) || !strength) {
      setColours(["transparent", "transparent"]);
      current = null;
      return;
    }
    const twoTone = prefStr(PREF_STYLE, "two-tone") !== "solid";
    // A touch more in dark mode, where the same alpha reads weaker.
    const dark = darkQuery.matches;
    const key = JSON.stringify([col, strength, twoTone, dark]);
    if (key === current) return;
    current = key;
    const alpha = ((strength * (dark ? 1.15 : 1)) / 100).toFixed(3);
    const css = ([h, s, l]) => `hsl(${h} ${s}% ${l}% / ${alpha})`;
    setColours([css(col.main), css(twoTone ? col.second : col.main)]);
  }

  let token = 0;
  function update() {
    const tab = gBrowser.selectedTab;
    const url = tab?.getAttribute("image") || "";
    const mine = ++token;
    colourFor(url).then((col) => { if (mine === token) paint(col); });
  }

  // ---------- wiring ----------

  const darkQuery = window.matchMedia("(prefers-color-scheme: dark)");
  const onAttr = (e) => {
    if (e.target !== gBrowser.selectedTab) return;
    const changed = e.detail?.changed;
    if (!changed || changed.includes("image")) update();
  };
  const onPref = () => { current = null; update(); };
  let resizeQueued = 0;
  const onResize = () => {
    cancelAnimationFrame(resizeQueued);
    resizeQueued = requestAnimationFrame(updateGeometry);
  };
  const ro = new ResizeObserver(onResize);
  // Compact mode and sidebar-side changes.
  const mo = new MutationObserver(() => { ensureCompactLayer(); onResize(); });

  function init() {
    window.windowUtils.loadSheetUsingURIString(SHEET, window.windowUtils.AUTHOR_SHEET);
    ensureLayer();
    ensureCompactLayer();
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["zen-compact-mode", "zen-right-side"] });
    gBrowser.tabContainer.addEventListener("TabSelect", update);
    gBrowser.tabContainer.addEventListener("TabAttrModified", onAttr);
    for (const p of PREFS) Services.prefs.addObserver(p, onPref);
    darkQuery.addEventListener("change", onPref);
    window.addEventListener("resize", onResize);
    const tb = document.getElementById("navigator-toolbox");
    if (tb) ro.observe(tb);
    update();
  }

  // Runs on Sine disable and on window close, possibly both, and possibly before init ran.
  let tornDown = false;
  let retryTimer = 0;
  function teardown() {
    clearTimeout(retryTimer);
    retryTimer = 0;
    if (tornDown || !started) return;
    tornDown = true;
    gBrowser.tabContainer.removeEventListener("TabSelect", update);
    gBrowser.tabContainer.removeEventListener("TabAttrModified", onAttr);
    for (const p of PREFS) Services.prefs.removeObserver(p, onPref);
    darkQuery.removeEventListener("change", onPref);
    window.removeEventListener("resize", onResize);
    ro.disconnect();
    mo.disconnect();
    cancelAnimationFrame(resizeQueued);
  }

  // Sine can run this before or after the window's load event, so wait for whichever applies.
  let started = false;
  const start = () => {
    if (started || disposed) return;
    if (!window.gBrowser?.tabContainer || !document.getElementById("zen-browser-background")) return;
    started = true;
    try { init(); } catch (e) { console.error(TAG, "init failed", e); }
  };
  start();
  if (!started) {
    window.addEventListener("load", start, { once: true });
    if (window.delayedStartupPromise) window.delayedStartupPromise.then(start);
    else retryTimer = setTimeout(function retry(n = 0) {
      start();
      if (!started && !disposed && n < 40) retryTimer = setTimeout(retry, 250, n + 1);
    }, 250);
  }
  window.__faviconTint = { get started() { return started; }, get colour() { return current; }, get colours() { return lastColours; }, cache };

  window.addEventListener("unload", teardown, { once: true });
  // Sine disable: remove the layer and stylesheet.
  window.addUnloadListener?.(() => {
    disposed = true;
    teardown();
    layer?.remove();
    layer = null;
    compactLayer?.remove();
    compactLayer = null;
    try { window.windowUtils.removeSheetUsingURIString(SHEET, window.windowUtils.AUTHOR_SHEET); } catch {}
    delete window.__faviconTint;
  }, SCRIPT_URI);
})();
