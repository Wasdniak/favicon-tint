// Favicon Tint: lightly tints Zen's sidebar with the main colour of the current tab's favicon.
//
// The tint is one extra layer inside #zen-browser-background, under Zen's grain, so it sits on
// top of the workspace theme without touching it. It covers the sidebar and fades out a little
// past its edge, or covers the whole window frame if "Tint area" is set to that.
//
// Colour picking & normalization: the favicon is drawn at 32x32, and opaque pixels are converted
// into XorDev's EvenLab / EvenLch perceptual colour space and grouped into 24 perceptual hue
// buckets weighted by chroma², so greys, black and white count for nothing. The heaviest bucket
// wins. Mostly-grey icons (GitHub, X, Wikipedia) give no tint at all, and the sidebar fades back
// to the theme. The picked colour is normalized in EvenLch (using exact maxChroma gamut bounds)
// so a dark navy and a neon yellow both read with uniform perceived brightness and contrast.
//
// Two-tone style (the default): like Zen's own two-colour themes, a second colour is blended in.
// Five deltaE-spaced stops along EvenLab's vivid EvenLch hue arc keep midpoints colourful,
// in-gamut, and smooth near black without LCH's blue-to-purple shift. The second colour is the
// icon's next strongest hue if clearly distinct; otherwise a neighbouring hue 38° along.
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
  const MIN_COLOURFUL = 0.028; // share of EvenLab chroma-weighted pixels below which an icon counts as grey
  const FADE_PX = 120;         // how far past the sidebar edge the tint fades out
  const STOPS = 5;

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

  // ---------- EvenLab 0.1 minimal core (MIT, https://meetevenlab.vercel.app/) ----------
  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  const RAD = Math.PI / 180;
  const TOE = 6 / 29, TOE3 = 216 / 24389;
  const GAIN = 1.3, SQUEEZE = 1.5;
  const A00 = 3.935, A01 = -0.6056, A10 = 0.2014, A11 = 1.881;
  const detA = A00 * A11 - A01 * A10;
  const B00 = A11 / detA, B01 = -A01 / detA, B10 = -A10 / detA, B11 = A00 / detA;
  const HF = [-0.0292, -0.1398, -0.0754], HG = [0.0557, -0.0988, -0.2376], HB = [-0.5594, 0.1603];
  const DE = { Lk: 0.535, a: 1.07, C: 1.57, Ck: 36.1, Cs: 0.0673, H: 1.51, Hk: 13.9, Hs: 0.12, Hd: 0.134, near: 0.0094, far: 0.115, fk: 0.501, power: 0.7 };

  const WHITE = [0.3127 / 0.3290, 1, (1 - 0.3127 - 0.3290) / 0.3290];
  const ROW_L = [1, 0.3651, -0.1559], ROW_S = [0.01537, 0.3778, 1];
  const dot = (r, v) => r[0] * v[0] + r[1] * v[1] + r[2] * v[2];
  const times = (m, v) => [dot(m[0], v), dot(m[1], v), dot(m[2], v)];
  const transpose = (m) => [0, 1, 2].map((i) => m.map((r) => r[i]));
  const product = (p, q) => p.map((r) => times(transpose(q), r));
  function inv3([[a, b, c], [d, e, f], [g, h, i]]) {
    const p = e * i - f * h, q = f * g - d * i, r = d * h - e * g;
    const det = a * p + b * q + c * r;
    return [
      [p / det, (c * h - b * i) / det, (b * f - c * e) / det],
      [q / det, (a * i - c * g) / det, (c * d - a * f) / det],
      [r / det, (b * g - a * h) / det, (a * e - b * d) / det],
    ];
  }
  const M_LYS = [ROW_L.map((v) => v / dot(ROW_L, WHITE)), [0, 1, 0], ROW_S.map((v) => v / dot(ROW_S, WHITE))];
  const srgbPrim = [[0.64, 0.33], [0.30, 0.60], [0.15, 0.06]];
  const srgbCols = transpose(srgbPrim.map(([x, y]) => [x / y, 1, (1 - x - y) / y]));
  const srgbAmt = times(inv3(srgbCols), WHITE);
  const SRGB_TO = product(M_LYS, srgbCols.map((row) => row.map((v, i) => v * srgbAmt[i])));
  const SRGB_FROM = inv3(SRGB_TO);
  const [[LR, LG, LB], [YR, YG, YB], [SR, SG, SB]] = SRGB_TO;
  const [[RL, RY, RS], [GL, GY, GS], [BL, BY, BS]] = SRGB_FROM;
  const largest = (row) => row.reduce((s, v) => s + Math.max(v, 0), 0);
  const largestPerY = (row) => Math.max(...row.map((v, i) => Math.max(v, 0) / SRGB_TO[1][i]));
  const SRGB_GAMUT = {
    maxL: largest(SRGB_TO[0]),
    maxS: largest(SRGB_TO[2]),
    perY: [largestPerY(SRGB_TO[0]), largestPerY(SRGB_TO[2])],
  };

  const fCurve = (t) => (t > TOE3 ? Math.cbrt(t) : t * (841 / 108) + 4 / 29);
  const fInv = (u) => (u > TOE ? u * u * u : (u - 4 / 29) * (108 / 841));
  const srgbDecode = (v) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
  const srgbEncode = (v) => {
    const s = Math.abs(v);
    const c = s <= 0.0031308 ? 12.92 * s : 1.055 * Math.pow(s, 1 / 2.4) - 0.055;
    return v < 0 ? -c : c;
  };
  const LIGHT_OF_8 = Float64Array.from({ length: 256 }, (_, i) => srgbDecode(i / 255));

  const squeezed = (c) => (GAIN * c) / (1 + SQUEEZE * c);
  const opening = (C) => 1 / Math.max(GAIN - SQUEEZE * C, 0.1);
  const opened = (C) => C * opening(C);

  function linearSrgbToLab(r, g, b) {
    const y = fCurve(YR * r + YG * g + YB * b);
    const ly = fCurve(LR * r + LG * g + LB * b) - y;
    const ys = y - fCurve(SR * r + SG * g + SB * b);
    const a = A00 * ly + A01 * ys, bb = A10 * ly + A11 * ys;
    const k = GAIN / (1 + SQUEEZE * Math.hypot(a, bb));
    return [1.16 * y - 0.16, a * k, bb * k];
  }
  function labToLinearSrgb([L, a, b]) {
    const k = opening(Math.hypot(a, b));
    const oa = a * k, ob = b * k;
    const fy = (L + 0.16) / 1.16;
    const y = fInv(fy), l = fInv(fy + B00 * oa + B01 * ob), s = fInv(fy - B10 * oa - B11 * ob);
    return [RL * l + RY * y + RS * s, GL * l + GY * y + GS * s, BL * l + BY * y + BS * s];
  }

  function hueTerms(hue) {
    const cos = Math.cos(hue), sin = Math.sin(hue), bump = Math.exp(-4 * (1 + sin));
    return { q: HF[0] + HF[1] * cos + HF[2] * sin + HB[0] * bump, w: HG[0] + HG[1] * cos + HG[2] * sin + HB[1] * bump };
  }
  function planeAngle(L, c, hue) {
    const { q, w } = hueTerms(hue);
    return hue - (c / (1 + c)) * q - (L - 0.5) * w;
  }
  function hueOfAngle(L, c, angle) {
    const q = c / (1 + c), w = L - 0.5;
    const k0 = q * HF[0] + w * HG[0], k1 = q * HF[1] + w * HG[1], k2 = q * HF[2] + w * HG[2], k3 = q * HB[0] + w * HB[1];
    let hue = angle;
    for (let i = 0; i < 7; i++) {
      const cos = Math.cos(hue), sin = Math.sin(hue), bump = k3 * Math.exp(-4 * (1 + sin));
      const err = hue - k0 - k1 * cos - k2 * sin - bump - angle;
      const step = err / (1 + k1 * sin - k2 * cos + 4 * cos * bump);
      hue -= step;
      if (Math.abs(step) < 1e-6) break;
    }
    return hue;
  }
  function lchToLab([L, C, h]) {
    const ang = planeAngle(L, opened(C), h * RAD);
    return [L, C * Math.cos(ang), C * Math.sin(ang)];
  }
  function labToLch([L, a, b]) {
    const C = Math.hypot(a, b);
    const deg = C > 1e-9 ? hueOfAngle(L, opened(C), Math.atan2(b, a)) / RAD : 0;
    return [L, C, ((deg % 360) + 360) % 360];
  }

  function gamutSlice(L) {
    const fy = (L + 0.16) / 1.16, y = fInv(fy);
    const bend = (lim) => (lim > TOE3 ? 3 * Math.cbrt(lim) : 0);
    return {
      shows: L > 0 && L < 1, fy, y,
      bendL: bend(Math.min(SRGB_GAMUT.maxL, SRGB_GAMUT.perY[0] * y)),
      bendS: bend(Math.min(SRGB_GAMUT.maxS, SRGB_GAMUT.perY[1] * y)),
    };
  }
  const firstZero = (room, slope, bend) => {
    const root = Math.sqrt(slope * slope + 4 * bend * room);
    return slope > 0 ? (slope + root) / (2 * bend) : (2 * room) / (root - slope);
  };
  const stepToLimit = (step, val, slope, dn, up) => {
    if (val + step * (slope - step * dn) < 0) step = firstZero(val, slope, dn);
    if (1 - val - step * (slope + step * up) < 0) step = firstZero(1 - val, -slope, up);
    return step;
  };
  const above0 = (v) => (v > 0 ? v : 0);
  function firstExit({ shows, fy, y, bendL, bendS }, cos, sin) {
    if (!shows) return 0;
    const dirL = B00 * cos + B01 * sin, dirS = -B10 * cos - B11 * sin;
    const cL = dirL * dirL * bendL, cS = dirS * dirS * bendS;
    const dR = above0(-RL) * cL + above0(-RS) * cS, uR = dR + RL * cL + RS * cS;
    const dG = above0(-GL) * cL + above0(-GS) * cS, uG = dG + GL * cL + GS * cS;
    const dB = above0(-BL) * cL + above0(-BS) * cS, uB = dB + BL * cL + BS * cS;
    const gR = RY * y, gG = GY * y, gB = BY * y;
    let c = 0;
    for (let i = 0; i < 256; i++) {
      const fl = fy + c * dirL, fs = fy + c * dirS;
      const l = fInv(fl), sL = dirL * (fl > TOE ? 3 * fl * fl : 108 / 841);
      const s = fInv(fs), sS = dirS * (fs > TOE ? 3 * fs * fs : 108 / 841);
      const r = RL * l + gR + RS * s, g = GL * l + gG + GS * s, b = BL * l + gB + BS * s;
      if (r <= 0 || r >= 1 || g <= 0 || g >= 1 || b <= 0 || b >= 1) return c;
      let step = stepToLimit(4, r, RL * sL + RS * sS, dR, uR);
      step = stepToLimit(step, g, GL * sL + GS * sS, dG, uG);
      step = stepToLimit(step, b, BL * sL + BS * sS, dB, uB);
      c += step;
      if (!(step > 1e-5)) break;
    }
    return c;
  }
  function maxChroma(L, h) {
    const slice = gamutSlice(L), hue = h * RAD;
    const { q: hueQ, w: hueW } = hueTerms(hue), still = hue - (L - 0.5) * hueW;
    const miss = (c) => {
      const ang = still - (c / (1 + c)) * hueQ;
      return firstExit(slice, Math.cos(ang), Math.sin(ang)) - c;
    };
    let last = 0.2 + miss(0.2), lastMiss = miss(last), c = last + lastMiss;
    for (let i = 0; i < 20 && Math.abs(lastMiss) > 1e-7; i++) {
      const nowMiss = miss(c), chg = lastMiss - nowMiss;
      if (!(Math.abs(chg) > 1e-15)) break;
      const next = Math.max(0, c + (nowMiss * (c - last)) / chg);
      last = c; lastMiss = nowMiss; c = next;
    }
    return squeezed(c);
  }
  function gamutClamp(lab) {
    const L = clamp(lab[0], 0, 1), a = lab[1], b = lab[2];
    const [r, g, bl] = labToLinearSrgb([L, a, b]);
    if (r >= -1e-6 && r <= 1 + 1e-6 && g >= -1e-6 && g <= 1 + 1e-6 && bl >= -1e-6 && bl <= 1 + 1e-6) return [L, a, b];
    const C = Math.hypot(a, b);
    if (C < 1e-9) return [L, 0, 0];
    const cos = a / C, sin = b / C;
    const most = squeezed(Math.min(opened(C), firstExit(gamutSlice(L), cos, sin)));
    return [L, most * cos, most * sin];
  }

  function deltaE(p, q) {
    const kp = opening(Math.hypot(p[1], p[2])), kq = opening(Math.hypot(q[1], q[2]));
    const p1 = p[1] * kp, p2 = p[2] * kp, q1 = q[1] * kq, q2 = q[2] * kq;
    const dL = p[0] - q[0], da = p1 - q1, db = p2 - q2, ab2 = da * da + db * db;
    const pa = p1 * DE.a, pb = p2 / DE.a, qa = q1 * DE.a, qb = q2 / DE.a;
    const Cp = Math.hypot(pa, pb), Cq = Math.hypot(qa, qb), C = 0.5 * (Cp + Cq);
    const dC = Cp - Cq, dH2 = Math.max(0, (pa - qa) * (pa - qa) + (pb - qb) * (pb - qb) - dC * dC);
    const x = pa + qa, y = pb + qb, len = Math.hypot(x, y) + 1e-9;
    const sin = y / len, sin2 = (2 * x * y) / (len * len), colorful = C / (C + 0.05);
    const fromMid = p[0] + q[0] - 1, fade = Math.cbrt(1 + DE.Ck * C);
    const wL = 1 / (1 + DE.Lk * fromMid * fromMid);
    const wC = (DE.C * (1 + colorful * DE.Cs * sin2)) / (fade * Math.sqrt(Math.sqrt(fade)));
    const wH = (DE.H * (1 + colorful * (DE.Hs * sin + DE.Hd * sin2))) / Math.cbrt(1 + DE.Hk * C);
    const near = Math.sqrt(wL * wL * dL * dL + wC * wC * dC * dC + wH * wH * dH2);
    const growth = 1 + DE.fk * C, far = DE.far * Math.sqrt(dL * dL + growth * growth * ab2);
    const closeness = 1 / (1 + Math.sqrt(dL * dL + ab2) / DE.near);
    const size = closeness * near + (1 - closeness) * far;
    const u = size - DE.near, root = Math.sqrt(u * u + 4 * DE.far * DE.near * size);
    const step = u > 0 ? (u + root) / (2 * DE.far) : (2 * DE.near * size) / (root - u);
    return Math.pow(100 * step, DE.power);
  }

  function evenGradient(p, q, n) {
    const [L0, C0, h0] = labToLch(p), [L1, C1, h1] = labToLch(q);
    const gP = C0 < 1e-6, gQ = C1 < 1e-6;
    const startH = gP ? h1 : h0;
    const turn = gP || gQ ? 0 : ((h1 - h0 + 540) % 360) - 180;
    const rawAt = (t) => gamutClamp(lchToLab([L0 + (L1 - L0) * t, C0 + (C1 - C0) * t, startH + turn * t]));
    const STEPS = 32;
    const way = [0];
    let total = 0, prev = rawAt(0);
    for (let i = 1; i <= STEPS; i++) {
      const next = rawAt(i / STEPS);
      total += deltaE(prev, next);
      way.push(total);
      prev = next;
    }
    const at = (t) => {
      if (!(total > 1e-6)) return rawAt(t);
      const wanted = clamp(t, 0, 1) * total;
      let lo = 0, hi = STEPS;
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if (way[mid] <= wanted) lo = mid; else hi = mid;
      }
      const span = way[hi] - way[lo];
      const pos = (lo + (span > 0 ? (wanted - way[lo]) / span : 1)) / STEPS;
      return rawAt(pos);
    };
    return Array.from({ length: n }, (_, i) => at(n > 1 ? i / (n - 1) : 0));
  }
  function toRgbaCss(lab, alpha) {
    const [r, g, b] = labToLinearSrgb(gamutClamp(lab)).map((v) => Math.round(clamp(srgbEncode(clamp(v, 0, 1)), 0, 1) * 255));
    return `rgb(${r} ${g} ${b} / ${alpha})`;
  }

  // ---------- colour extraction (EvenLch) ----------

  // Per-window cache so each icon is only analysed once per session in this window.
  // iconURL -> { main: [L,C,h], second: [L,C,h], derived: bool } | null
  const cache = (globalThis.__faviconTintCacheEvenLch ??= new Map());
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
    const weight = new Float64Array(BINS), Ls = new Float64Array(BINS), as = new Float64Array(BINS), bs = new Float64Array(BINS);
    let opaque = 0, colourful = 0;
    for (let i = 0; i < data.length; i += 4) {
      const a = data[i + 3] / 255;
      if (a < 0.5) continue;
      opaque++;
      const lab = linearSrgbToLab(LIGHT_OF_8[data[i]], LIGHT_OF_8[data[i + 1]], LIGHT_OF_8[data[i + 2]]);
      const C = Math.hypot(lab[1], lab[2]);
      if (C < 0.07) continue; // near-grey in EvenLab
      const h = labToLch(lab)[2];
      const w = C * C * a; // favour strongly coloured pixels
      const bin = Math.floor(h / (360 / BINS)) % BINS;
      weight[bin] += w; Ls[bin] += lab[0] * w; as[bin] += lab[1] * w; bs[bin] += lab[2] * w;
      colourful += C * a;
    }
    if (!opaque || colourful / opaque < MIN_COLOURFUL) return null;

    // Pick the heaviest hue, counting its neighbours so a gradient isn't split across bins.
    let best = -1, bestW = 0;
    for (let k = 0; k < BINS; k++) {
      const w = weight[k] + 0.5 * (weight[(k + 1) % BINS] + weight[(k + BINS - 1) % BINS]);
      if (w > bestW) { bestW = w; best = k; }
    }
    if (best < 0 || !weight[best]) return null;
    const avg = (k) => [Ls[k] / weight[k], as[k] / weight[k], bs[k] / weight[k]];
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
    const hueGap = (x, y) => { const d = Math.abs(x[2] - y[2]) % 360; return Math.min(d, 360 - d); };
    const derived = !secondCol || hueGap(main, secondCol) < 30;
    if (derived) {
      const h2 = (main[2] + 38) % 360;
      const L2 = Math.min(main[0] + 0.04, 0.74);
      const C2 = Math.min(main[1], 0.98 * maxChroma(L2, h2));
      secondCol = [L2, C2, h2];
    }
    return { main, second: secondCol, derived };
  }

  // Even out perceptual lightness and chroma in EvenLch using maxChroma so every hue
  // (from bright yellow to deep blue) produces an equally balanced, vivid sidebar wash.
  function normalise(lab) {
    const [L0, C0, h] = labToLch(lab);
    const L = clamp(L0, 0.54, 0.72);
    const maxC = maxChroma(L, h);
    const C = clamp(C0, 0.72 * maxC, 0.98 * maxC);
    return [L, C, h];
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

  // ---------- painting (5-stop EvenLab / EvenLch gradient) ----------

  const stopProps = Array.from({ length: STOPS }, (_, i) => `--fvt-c${i}`);
  const CSS = `
    ${stopProps.map((p) => `@property ${p} { syntax: "<color>"; inherits: true; initial-value: transparent; }`).join("\n")}
    #${LAYER_ID}, #${COMPACT_ID} {
      ${stopProps.map((p) => `${p}: transparent;`).join(" ")}
      transition: ${stopProps.map((p) => `${p} 450ms ease`).join(", ")};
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
      /* Top to bottom down the floating sidebar. In solid style all stops are the same. */
      background: linear-gradient(170deg, var(--fvt-c0) 15%, var(--fvt-c1) 33.75%, var(--fvt-c2) 52.5%, var(--fvt-c3) 71.25%, var(--fvt-c4) 90%);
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
      layer.style.setProperty(
        "--fvt-fill",
        "linear-gradient(135deg, var(--fvt-c0) 0%, var(--fvt-c1) 18.75%, var(--fvt-c2) 37.5%, var(--fvt-c3) 56.25%, var(--fvt-c4) 75%)"
      );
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
      `linear-gradient(${right ? 190 : 170}deg, var(--fvt-c0) 15%, var(--fvt-c1) 33.75%, var(--fvt-c2) 52.5%, var(--fvt-c3) 71.25%, var(--fvt-c4) 90%)`
    );
    layer.style.setProperty(
      "--fvt-mask",
      `linear-gradient(${dir}, black 0, black ${solid}px, transparent ${solid + FADE_PX}px)`
    );
  }

  let current = null;     // dedupe key: colours, strength, style, dark
  let lastColours = null; // 5 CSS stops last applied, for a compact layer created later
  const setVars = (el, stops) => {
    for (let i = 0; i < STOPS; i++) el.style.setProperty(stopProps[i], stops[i]);
  };
  const setColours = (stops) => {
    lastColours = stops;
    if (layer) setVars(layer, stops);
    const c = ensureCompactLayer();
    if (c) setVars(c, stops);
  };
  const TRANSPARENT = Array(STOPS).fill("transparent");

  let disposed = false; // set when Sine turns the mod off; late icon results are ignored
  function paint(col) {
    if (disposed || !ensureLayer()) return;
    updateGeometry();
    const strength = Math.min(Math.max(prefNum(PREF_STRENGTH, 12), 0), 60);
    if (!col || !prefBool(PREF_ENABLED, true) || !strength) {
      setColours(TRANSPARENT);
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
    const mainLab = lchToLab(col.main);
    const labs = twoTone
      ? evenGradient(mainLab, lchToLab(col.second), STOPS)
      : Array(STOPS).fill(mainLab);
    setColours(labs.map((lab) => toRgbaCss(lab, alpha)));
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
