/* SC Lab BBL: brand surfaces (grain_bbl.js) -> window.SCLabGrain
 *
 *   Arc: the brand deck's OKLab gradient field + measured monochrome Gaussian grain, painted into a
 *   canvas once per size and cached (paintEl). Used for the Market "Who to captain" plate, the Live
 *   horizon and the page grain tile (grainTile).
 *   Last 10: each player's last 10 BBL matches in SuperCoach points (model/bbl_player_history.json,
 *   re-scored ball by ball with the same rules as scoring_bbl.js), loaded once in the background
 *   (loadHistory) and drawn as a shared-scale SVG sparkline with the player's average as a guide (spark).
 */
(function (root) {
  "use strict";

  // ---------------------------------------------------------------- OKLab (verbatim maths from the deck)
  const srgbToLin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const linToSrgb = (c) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
  function hexToLab(hex) {
    const n = parseInt(hex.slice(1), 16);
    const r = srgbToLin(((n >> 16) & 255) / 255), g = srgbToLin(((n >> 8) & 255) / 255), b = srgbToLin((n & 255) / 255);
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
  }
  function labToRgb(lab) {
    const L = lab[0], a = lab[1], b = lab[2];
    const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
    const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
    const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
    return [255 * linToSrgb(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s), 255 * linToSrgb(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s), 255 * linToSrgb(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s)];
  }
  const mix = (p, q, t) => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t];
  const smooth = (e0, e1, x) => { const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };
  const cl = (x) => Math.min(1, Math.max(0, x));
  function ramp(stops) {
    const labs = stops.map(hexToLab);
    return (t) => { t = cl(t) * (labs.length - 1); const i = Math.min(labs.length - 2, Math.floor(t)); return mix(labs[i], labs[i + 1], t - i); };
  }
  function rng(seed) {
    let a = seed >>> 0;
    return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }
  function gauss(r) { let u = 0; while (!u) u = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * r()); }
  // grain strength measured on the deck: stronger in the darks, weaker in saturated colour
  function grainSd(lab, k) { const chroma = Math.hypot(lab[1], lab[2]); return k * (7.3 - 5.1 * lab[0]) * (1 - 0.6 * cl((chroma - 0.04) / 0.12)); }

  function paintURL(w, h, scene) {
    if (typeof document === "undefined") return "";
    const cv = document.createElement("canvas");
    cv.width = w; cv.height = h;
    const ctx = cv.getContext("2d");
    const img = ctx.createImageData(w, h), d = img.data;
    const r = rng(scene.seed ?? 7), rEdge = rng((scene.seed ?? 7) + 101);
    const dissolve = scene.dissolve ?? 0.05, gk = scene.grain ?? 1;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let c = scene.ground;
        const ne = gauss(rEdge);
        for (const L of scene.layers) {
          const dx = (x - L.x * w) / (L.rx * w), dy = (y - L.y * h) / ((L.ry ?? L.rx) * w);
          const dist = Math.hypot(dx, dy), soft = (L.soft ?? 0.11) / L.rx;
          let a = 1 - smooth(1 - soft / 2, 1 + soft / 2, dist);
          if (a <= 0) continue;
          if (a < 1) a = cl(a + ne * dissolve * 4 * a * (1 - a));
          a *= L.alpha ?? 1;
          if (a <= 0) continue;
          c = mix(c, L.fill(dx, dy), a);
        }
        const n = gauss(r) * grainSd(c, gk);
        const rgb = labToRgb(c);
        const i = (y * w + x) * 4;
        d[i] = rgb[0] + n; d[i + 1] = rgb[1] + n; d[i + 2] = rgb[2] + n; d[i + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    return cv.toDataURL("image/png");
  }

  const HEX = { night: "#0b0e1c", paper: "#efeeea", ice: "#95e4ec", sky: "#74ace9", azure: "#5b86f0", cobalt: "#2f5bea", deep: "#1f3f9e", navy: "#142a62" };
  const LB = {};
  for (const k in HEX) LB[k] = hexToLab(HEX[k]);
  const cool = ramp([HEX.ice, HEX.sky, HEX.azure, HEX.cobalt, HEX.deep, HEX.navy]);
  const coolDeep = ramp([HEX.azure, HEX.cobalt, HEX.deep, HEX.navy, HEX.night]);
  const paperWash = ramp([HEX.azure, HEX.sky, HEX.ice, HEX.paper]);

  // Night field: a deep cobalt body with an ice-to-azure core, on Night.
  const field = (seed, x, y, big, small) => ({ seed, ground: LB.night, layers: [
    { x, y, rx: big, soft: 0.11, fill: (u, v) => coolDeep(cl(Math.hypot(u, v) * 0.9)) },
    { x: x + 0.3, y: y - 0.08, rx: small, soft: 0.11, alpha: 0.7, fill: (u, v) => cool(0.08 + Math.hypot(u, v) * 0.5) },
  ] });
  const SCENES = {
    plate: () => field(32, 0.06, 1.35, 0.58, 0.28),
    plateNarrow: () => field(32, 0.08, 1.05, 0.85, 0.38),
    horizonNight: () => field(51, 0.78, -1.05, 0.40, 0.2),
    horizonPaper: () => ({ seed: 51, ground: LB.paper, grain: 0.9, layers: [
      { x: 0.78, y: -1.05, rx: 0.40, soft: 0.16, alpha: 0.55, fill: (u, v) => paperWash(cl(Math.hypot(u, v) * 1.05)) },
    ] }),
    grainNight: () => ({ seed: 6, ground: LB.night, layers: [] }),
    grainPaper: () => ({ seed: 6, ground: LB.paper, grain: 0.8, layers: [] }),
  };

  const cache = {};
  function arc(scene, w, h) {
    const k = `${scene}:${w}x${h}`;
    if (!cache[k]) {
      // keep memory bounded: one size per scene
      for (const old of Object.keys(cache)) if (old.startsWith(`${scene}:`)) delete cache[old];
      cache[k] = paintURL(w, h, SCENES[scene]());
    }
    return cache[k];
  }

  /** Paint an element's background with a scene at its own size (rounded to 8 px so resizing repaints rarely). */
  function paintEl(el, scene) {
    if (!el || !SCENES[scene]) return;
    const r = el.getBoundingClientRect();
    const w = Math.round(r.width / 8) * 8, h = Math.round(r.height / 8) * 8;
    if (w < 24 || h < 24) return;
    const sig = `${scene}:${w}x${h}`;
    if (el.dataset.arc === sig) return;
    el.dataset.arc = sig;
    el.style.backgroundImage = `url(${arc(scene, w, h)})`;
  }

  let panelGrainCache = {};
  function makePanelGrain(light) {
    const key = light ? "light" : "dark";
    if (panelGrainCache[key]) return panelGrainCache[key];
    const c = document.createElement("canvas");
    c.width = 180; c.height = 180;
    const ctx = c.getContext("2d");
    const img = ctx.createImageData(180, 180), d = img.data;
    let seed = light ? 3031 : 2026;
    const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
    const base = light ? [246, 245, 241] : [17, 18, 22];
    const amp = light ? 4.2 : 7.0;
    for (let i = 0; i < d.length; i += 4) {
      const n = (rnd() + rnd() + rnd() - 1.5) * amp;
      d[i] = Math.max(0, Math.min(255, base[0] + n));
      d[i + 1] = Math.max(0, Math.min(255, base[1] + n));
      d[i + 2] = Math.max(0, Math.min(255, base[2] + n));
      d[i + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    panelGrainCache[key] = c.toDataURL("image/png");
    return panelGrainCache[key];
  }

  /** Solid matte outer ground (--grain: none) + fine micro-grain strictly on elevated islands (--panel-grain). */
  function applyGrain(light) {
    if (typeof document === "undefined") return;
    try {
      document.documentElement.style.setProperty("--grain", "none");
      document.documentElement.style.setProperty("--panel-grain", `url(${makePanelGrain(!!light)})`);
    } catch (e) { /* ignore */ }
  }

  /** Paint the elevated Captain plate with a cohesive charcoal-to-cobalt wash + gentle fine grain. */
  function paintPlate(el) {
    if (!el || typeof document === "undefined") return;
    const r = el.getBoundingClientRect();
    const w = Math.max(160, Math.round(r.width / 16) * 8);
    const h = Math.max(64, Math.round(r.height / 16) * 8);
    const sig = `plate:${w}x${h}`;
    if (el.dataset.arc === sig) return;
    el.dataset.arc = sig;
    try {
      const pc = document.createElement("canvas");
      pc.width = w; pc.height = h;
      const pctx = pc.getContext("2d");
      const grad = pctx.createLinearGradient(0, 0, w, h * 0.55);
      grad.addColorStop(0, "#1C2E57");
      grad.addColorStop(0.45, "#151924");
      grad.addColorStop(1, "#111216");
      pctx.fillStyle = grad;
      pctx.fillRect(0, 0, w, h);
      const pimg = pctx.getImageData(0, 0, w, h), pd = pimg.data;
      let s2 = 8888;
      const r2 = () => { s2 = (s2 * 1664525 + 1013904223) >>> 0; return s2 / 4294967296; };
      for (let i = 0; i < pd.length; i += 4) {
        const n = (r2() + r2() - 1) * 5.6;
        pd[i] = Math.max(0, Math.min(255, pd[i] + n));
        pd[i + 1] = Math.max(0, Math.min(255, pd[i + 1] + n));
        pd[i + 2] = Math.max(0, Math.min(255, pd[i + 2] + n));
      }
      pctx.putImageData(pimg, 0, 0);
      el.style.backgroundImage = `url(${pc.toDataURL("image/png")})`;
    } catch (e) { /* CSS gradient fallback */ }
  }

  // ---------------------------------------------------------------- Last 10 (sparklines)
  let hist = null;
  let histPromise = null;
  function loadHistory(url) {
    if (hist) return Promise.resolve(hist);
    if (histPromise) return histPromise;
    histPromise = fetch(url || "model/bbl_player_history.json")
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((j) => {
        const out = {};
        for (const [id, p] of Object.entries((j && j.players) || {})) {
          const all = [];
          for (const s of p.seasons || []) for (const v of s[1] || []) all.push(Number(v) || 0);
          if (all.length) out[id] = all.slice(-10);
        }
        hist = out;
        return hist;
      })
      .catch(() => { hist = {}; return hist; });
    return histPromise;
  }
  const last10 = (id) => (hist && hist[id]) || null;
  const histReady = () => !!hist;

  const SPARK_MAX = 200; // shared scale for every row: 0 to 200 SuperCoach points
  function spark(vals, opts) {
    const o = opts || {};
    if (!vals || vals.length < 2) return `<span class="spark-none">&ndash;</span>`;
    const W = o.w || 100, H = o.h || 26, top = 3, bot = H - 3, padL = 2, padR = 5;
    const max = SPARK_MAX;
    const y = (v) => bot - (Math.max(0, Math.min(max, v)) / max) * (bot - top);
    const span = Math.max(1, W - padL - padR);
    const xs = vals.map((_, i) => padL + (i * span) / (vals.length - 1));
    const pts = xs.map((x, i) => `${x.toFixed(1)},${y(vals[i]).toFixed(1)}`).join(" ");
    const avg = vals.reduce((a, b) => a + b, 0) / vals.length;
    const last = vals[vals.length - 1];
    const label = `Last ${vals.length} BBL matches: ${vals.join(", ")} SuperCoach points (average ${Math.round(avg)})`;
    const tip = `<div class="tip-h">Last ${vals.length} BBL matches</div><div class="tip-row"><span>Average</span><b>${Math.round(avg)}</b></div><div class="tip-dim">${vals.join(", ")}</div>`.replace(/"/g, "&quot;");
    return `<svg class="spark${o.cls ? ` ${o.cls}` : ""}" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="${label}" data-tip="${tip}"><line x1="${padL}" x2="${(W - padR).toFixed(1)}" y1="${y(avg).toFixed(1)}" y2="${y(avg).toFixed(1)}"/><polyline points="${pts}"/><circle cx="${xs[xs.length - 1].toFixed(1)}" cy="${y(last).toFixed(1)}" r="2.2"/></svg>`;
  }

  root.SCLabGrain = { paintEl, paintPlate, applyGrain, loadHistory, last10, histReady, spark, hexToLab, labToRgb, SPARK_MAX };
})(typeof window !== "undefined" ? window : globalThis);
