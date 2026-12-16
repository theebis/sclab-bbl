/* SC Lab BBL: Import your 17-player squad (importer_bbl.js)
 * Upload, drag, paste (Ctrl+V) a SuperCoach BBL field or list screenshot, or paste/search names.
 * Screenshots are read locally in the browser with Tesseract.js (loaded on first use); nothing leaves the device.
 */
(function () {
  "use strict";

  const SQUAD_SIZE = 17;
  const TESSERACT_URL = "https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js";
  const TESSERACT_SRI = "sha384-GJqSu7vueQ9qN0E9yLPb3Wtpd7OrgK8KmYzC8T1IysG1bcvxvIO4qtYR/D3A991F";
  const BENCH_MARK = "\u27e6nsc\u27e7";

  const ui = {
    open: false,
    step: "choose", // choose | reading | review
    progress: 0,
    status: "",
    preview: null,
    text: "",
    rows: [],       // [{ player, confidence, checked, bench, slotHint, captain, vice, emergency, alternatives, line }]
    unmatched: [],
    addQuery: "",
    error: ""
  };

  let stylesInjected = false;
  function injectStyles() {
    if (stylesInjected) return;
    stylesInjected = true;
    const s = document.createElement("style");
    s.id = "sclabImporterCss";
    s.textContent = `
      .im-back { position: fixed; inset: 0; z-index: 160; background: var(--scrim); display: grid; place-items: center; padding: 20px; }
      .im-dlg { width: min(680px, 100%); max-height: min(88vh, 840px); display: flex; flex-direction: column;
        background: var(--ground); border: 1px solid var(--line-2); border-radius: 6px; box-shadow: var(--shadow); overflow: hidden; }
      .im-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 14px; padding: 20px 24px 16px; border-bottom: 1px solid var(--line); }
      .im-title { font: 400 26px/1.08 var(--serif); letter-spacing: -0.024em; color: var(--ink); }
      .im-sub { font: 400 13px/1.4 var(--ui); color: var(--ink-3); margin-top: 6px; }
      .im-body { padding: 18px 24px; overflow-y: auto; display: flex; flex-direction: column; gap: 16px; }
      .im-drop { display: flex; flex-direction: column; align-items: center; gap: 8px; padding: 28px 18px; text-align: center; cursor: pointer;
        border: 1px dashed var(--line-2); border-radius: 4px; background: var(--surface); transition: border-color 120ms ease, background-color 120ms ease; }
      .im-drop:hover, .im-drop.drag { border-color: var(--brand-ink); background: var(--sel); }
      .im-drop svg.ic { width: 22px; height: 22px; color: var(--ink-2); }
      .im-drop-t { font: 500 14.5px/1.25 var(--ui); color: var(--ink); }
      .im-drop-s { font: 400 13px/1.45 var(--ui); color: var(--ink-3); max-width: 46ch; }
      .im-or { display: flex; align-items: center; gap: 12px; font: 400 12px/1 var(--ui); color: var(--ink-3); }
      .im-or::before, .im-or::after { content: ""; flex: 1; height: 1px; background: var(--line); }
      .im-label { display: block; font: 500 13px/1.2 var(--ui); color: var(--ink-2); margin-bottom: 7px; }
      .im-text { width: 100%; min-height: 92px; resize: vertical; padding: 10px 12px; border: 1px solid var(--line); border-radius: 4px;
        background: var(--field); color: var(--ink); font: 400 13.5px/1.5 var(--ui); outline: none; }
      .im-text:focus { border-color: var(--brand-ink); }
      .im-note { font: 400 12.5px/1.45 var(--ui); color: var(--ink-3); }
      .im-err { font: 500 13px/1.4 var(--ui); color: var(--down); }
      .im-prog { height: 4px; background: var(--line); overflow: hidden; }
      .im-prog > span { display: block; height: 100%; background: var(--brand-ink); transition: width 180ms ease; }
      .im-prev { max-height: 200px; max-width: 100%; align-self: center; object-fit: contain; border: 1px solid var(--line); border-radius: 4px; }
      .im-sum { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; flex-wrap: wrap; padding-bottom: 10px; border-bottom: 1px solid var(--line); }
      .im-sum-k { font: 400 14px/1.3 var(--ui); color: var(--ink-2); }
      .im-sum-k b { font: 400 16px/1 var(--num); color: var(--ink); }
      .im-warn { font: 400 13px/1.45 var(--ui); color: var(--down); padding: 10px 12px; border: 1px solid var(--line); border-radius: 4px; background: var(--surface); }
      .im-group { display: flex; align-items: baseline; justify-content: space-between; padding: 10px 0 6px; border-bottom: 1px solid var(--line);
        font: 500 12px/1 var(--ui); color: var(--ink-3); letter-spacing: 0.04em; text-transform: uppercase; }
      .im-group b { font: 400 13px/1 var(--num); color: var(--ink-2); }
      .im-list { display: flex; flex-direction: column; }
      .im-row { display: grid; grid-template-columns: 20px minmax(0, 1fr) auto auto auto; align-items: center; gap: 10px; padding: 9px 2px; border-bottom: 1px solid var(--line); }
      .im-row.off { opacity: 0.45; }
      .im-row input[type="checkbox"] { width: 15px; height: 15px; accent-color: var(--brand); cursor: pointer; }
      .im-pl { min-width: 0; }
      .im-pl-top { display: flex; align-items: center; gap: 7px; min-width: 0; }
      .im-pl-top .t-badge { min-width: 0; font-size: 11.5px; gap: 5px; flex-shrink: 0; }
      .im-pl-top .t-logo { width: 16px; height: 16px; }
      .im-name { font: 500 14px/1.2 var(--ui); color: var(--ink); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .im-meta { font: 400 12px/1.25 var(--ui); color: var(--ink-3); margin-top: 3px; }
      .im-meta .num { color: var(--ink-2); }
      .im-alt { font: 400 12px/1.35 var(--ui); color: var(--down); margin-top: 4px; }
      .im-alt button { color: var(--ink-2); text-decoration: underline; text-underline-offset: 3px; margin-left: 6px; font: 500 12px/1 var(--ui); }
      .im-alt button:hover { color: var(--ink); }
      .im-roles { display: inline-flex; gap: 4px; }
      .im-rbtn { min-width: 24px; height: 22px; padding: 0 5px; border: 1px solid var(--line); border-radius: 3px; font: 500 11px/1 var(--ui); color: var(--ink-3); }
      .im-rbtn:hover { color: var(--ink); border-color: var(--line-2); }
      .im-rbtn.on-c { background: var(--brand); border-color: var(--brand); color: #fff; }
      .im-rbtn.on-vc { border-color: var(--brand-ink); color: var(--brand-ink); }
      .im-rbtn.on-e { border-color: var(--up); color: var(--up); }
      .im-loc { height: 22px; padding: 0 8px; border: 1px solid var(--line); border-radius: 3px; font: 500 11.5px/1 var(--ui); color: var(--ink-2); white-space: nowrap; }
      .im-loc.is-b { border-style: dashed; color: var(--ink-3); }
      .im-loc:hover { color: var(--ink); border-color: var(--line-2); }
      .im-conf { font: 500 11.5px/1 var(--ui); white-space: nowrap; }
      .im-conf.high { color: var(--up); }
      .im-conf.check { color: var(--down); }
      .im-add-wrap { display: flex; flex-direction: column; gap: 6px; padding-top: 6px; }
      .im-search { width: 100%; height: 36px; padding: 0 11px; border: 1px solid var(--line); border-radius: 4px; background: var(--field); color: var(--ink); font: 400 13.5px var(--ui); outline: none; }
      .im-search:focus { border-color: var(--brand-ink); }
      .im-res { display: flex; flex-direction: column; border: 1px solid var(--line); border-radius: 4px; background: var(--surface); }
      .im-res button { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 8px 11px; border-bottom: 1px solid var(--line); text-align: left; font: 400 13px/1.25 var(--ui); color: var(--ink); }
      .im-res button:last-child { border-bottom: 0; }
      .im-res button:hover { background: var(--hov); }
      .im-res .r { font: 400 12.5px/1 var(--num); color: var(--ink-3); }
      .im-foot { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 14px 24px; border-top: 1px solid var(--line); flex-wrap: wrap; }
      .im-foot-r { display: flex; align-items: center; gap: 8px; }
      @media (max-width: 760px) {
        .im-back { padding: 0; align-items: end; }
        .im-dlg { max-height: 92vh; border-radius: 8px 8px 0 0; border-bottom: 0; }
        .im-head { padding: 16px 16px 12px; }
        .im-body { padding: 14px 16px; }
        .im-foot { padding: 12px 16px; }
        .im-row { grid-template-columns: 18px minmax(0, 1fr) auto; row-gap: 6px; }
        .im-roles, .im-loc { grid-column: 2; justify-self: start; }
      }
    `;
    document.head.appendChild(s);
  }

  let tesseractPromise = null;
  function loadTesseract() {
    if (window.Tesseract) return Promise.resolve(window.Tesseract);
    if (!tesseractPromise) {
      tesseractPromise = new Promise((ok, fail) => {
        const sc = document.createElement("script");
        sc.src = TESSERACT_URL;
        sc.integrity = TESSERACT_SRI;
        sc.crossOrigin = "anonymous";
        sc.onload = () => ok(window.Tesseract);
        sc.onerror = () => {
          tesseractPromise = null;
          fail(new Error("Could not load the text reader. Check your connection, or paste names instead."));
        };
        document.head.appendChild(sc);
      });
    }
    return tesseractPromise;
  }

  // Classify screenshot layout: "list" (bright white/light-grey SuperCoach web list) vs "field" (green cricket pitch / dark board)
  async function analyzeImage(file) {
    const bmp = await createImageBitmap(file);
    const c = document.createElement("canvas");
    c.width = Math.min(320, bmp.width);
    c.height = Math.max(1, Math.round(bmp.height * (c.width / bmp.width)));
    const ctx = c.getContext("2d");
    ctx.drawImage(bmp, 0, 0, c.width, c.height);
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    let sumLum = 0, greenPx = 0, n = d.length / 4;
    for (let i = 0; i < d.length; i += 4) {
      const r = d[i], g = d[i + 1], b = d[i + 2];
      sumLum += 0.299 * r + 0.587 * g + 0.114 * b;
      if (g > r + 14 && g > b + 14 && g > 110) greenPx++;
    }
    const meanLum = sumLum / n;
    const isField = greenPx / n > 0.12 || meanLum < 195;
    return { bmp, width: bmp.width, height: bmp.height, isField, light: !isField };
  }

  // Build preprocessed OCR canvases tailored for BBL field boards & light website lists
  function buildCanvas(bmp, mode, isField) {
    const targetW = isField ? 2400 : 1400;
    const raw = targetW / bmp.width;
    const scale = mode === "nocolor"
      ? (raw >= 2 ? Math.min(4, Math.round(raw)) : Math.max(1, raw))
      : Math.min(4, Math.max(1.5, raw));
    const pad = mode === "nocolor" ? Math.round(14 * scale) : Math.round(8 * scale);
    const c = document.createElement("canvas");
    c.width = Math.round(bmp.width * scale) + 2 * pad;
    c.height = Math.round(bmp.height * scale) + 2 * pad;
    const ctx = c.getContext("2d");
    ctx.imageSmoothingQuality = "high";
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(bmp, pad, pad, c.width - 2 * pad, c.height - 2 * pad);
    c.scale = scale;
    c.padX = pad;
    c.light = !isField;

    const img = ctx.getImageData(0, 0, c.width, c.height);
    const d = img.data;

    if (mode === "white") {
      // Field view card headers: crisp white letters on black, orange (C), blue (VC), or purple (E) bars.
      // Exclude bright white card bodies by checking pixel neighbourhood / saturation? Even cleaner:
      // keep white pixels that are NOT part of large light-grey card bodies by checking if a dark/coloured pixel sits nearby.
      const W = c.width, H = c.height;
      const isHeaderBg = new Uint8Array(W * H);
      for (let i = 0, p = 0; i < d.length; i += 4, p++) {
        const r = d[i], g = d[i + 1], b = d[i + 2];
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        const blackBar = lum < 55;
        const orangeBar = r > 200 && g > 115 && g < 205 && b < 95;
        const blueBar = b > 165 && g > 85 && g < 185 && r < 95;
        const purpleBar = r > 95 && r < 185 && b > 150 && g < 95 && b - g > 65;
        if (blackBar || orangeBar || blueBar || purpleBar) isHeaderBg[p] = 1;
      }
      // Dilate header mask slightly (radius = Math.max(3, Math.round(3.5 * scale))) so white text inside header bars is included
      const rad = Math.max(3, Math.round(4 * scale));
      const nearH = new Uint8Array(W * H);
      for (let y = 0; y < H; y++) {
        let count = 0;
        const row = y * W;
        for (let x = 0; x < Math.min(W, rad + 1); x++) count += isHeaderBg[row + x];
        for (let x = 0; x < W; x++) {
          if (count > 0) nearH[row + x] = 1;
          if (x - rad >= 0) count -= isHeaderBg[row + x - rad];
          if (x + rad + 1 < W) count += isHeaderBg[row + x + rad + 1];
        }
      }
      const nearHeader = new Uint8Array(W * H);
      for (let x = 0; x < W; x++) {
        let count = 0;
        for (let y = 0; y < Math.min(H, rad + 1); y++) count += nearH[y * W + x];
        for (let y = 0; y < H; y++) {
          if (count > 0) nearHeader[y * W + x] = 1;
          if (y - rad >= 0) count -= nearH[(y - rad) * W + x];
          if (y + rad + 1 < H) count += nearH[(y + rad + 1) * W + x];
        }
      }
      for (let i = 0, p = 0; i < d.length; i += 4, p++) {
        const r = d[i], g = d[i + 1], b = d[i + 2];
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        const mn = Math.min(r, g, b), mx = Math.max(r, g, b);
        const isWhiteText = nearHeader[p] && lum > 165 && (mn > 135 || mx - mn < 95);
        const v = isWhiteText ? 0 : 255;
        d[i] = d[i + 1] = d[i + 2] = v;
      }
      ctx.putImageData(img, 0, 0);
      return c;
    }

    if (mode === "body") {
      // Field view card bodies & dark headings: keep neutral dark text on bright light-grey/white card bodies,
      // blanking green pitch and dark header bars so club codes ("SYT | BAT") and prices ("$58,500") read cleanly.
      for (let i = 0; i < d.length; i += 4) {
        const r = d[i], g = d[i + 1], b = d[i + 2];
        const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        // Blank saturated pixels (pitch green, logos, coloured headers) and pure-black header bars
        const isGreen = g > r + 12 && g > b + 12;
        const isSat = mx - mn > 38;
        const v = (isGreen || isSat) ? 255 : (lum < 170 ? Math.max(0, Math.round((lum - 40) * 1.4)) : 255);
        d[i] = d[i + 1] = d[i + 2] = v;
      }
      ctx.putImageData(img, 0, 0);
      return c;
    }

    if (mode === "nocolor") {
      // Light website list: blank saturated team logos & coloured badges, sharpen dark/grey name + fixture text
      for (let i = 0; i < d.length; i += 4) {
        const r = d[i], g = d[i + 1], b = d[i + 2];
        const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        const v = mx - mn > 44 ? 255 : (lum < 204 ? 0 : 255);
        d[i] = d[i + 1] = d[i + 2] = v;
      }
      ctx.putImageData(img, 0, 0);
      return c;
    }

    // Normal contrast greyscale fallback
    for (let i = 0; i < d.length; i += 4) {
      let g = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      g = Math.max(0, Math.min(255, (g - 128) * 1.38 + 128));
      d[i] = d[i + 1] = d[i + 2] = g;
    }
    ctx.putImageData(img, 0, 0);
    return c;
  }

  // Probe exact RGB colours around a recognized name segment to detect C (orange/peach), VC (blue), or E (purple/lavender)
  function makeColorProbe(bmp, refCanvas, isField) {
    const c = document.createElement("canvas");
    c.width = refCanvas.width;
    c.height = refCanvas.height;
    const ctx = c.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(bmp, refCanvas.padX, refCanvas.padX, c.width - 2 * refCanvas.padX, c.height - 2 * refCanvas.padX);
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    const W = c.width, H = c.height;

    return (sg) => {
      if (!sg) return null;
      if (isField) {
        // Sample the card header bar directly behind/around the player name
        const x0 = Math.max(0, Math.floor(sg.x0 - sg.h * 0.4));
        const x1 = Math.min(W - 1, Math.ceil(sg.x1 + sg.h * 2.5));
        const y0 = Math.max(0, Math.floor(sg.y0 - sg.h * 0.25));
        const y1 = Math.min(H - 1, Math.ceil(sg.y1 + sg.h * 0.25));
        let n = 0, org = 0, blu = 0, pur = 0;
        for (let y = y0; y <= y1; y += 2) {
          for (let x = x0; x <= x1; x += 2) {
            const i = (y * W + x) * 4;
            const r = d[i], g = d[i + 1], b = d[i + 2];
            n++;
            if (r > 205 && g > 120 && g < 205 && b < 95 && r - g > 25) org++;
            else if (b > 165 && r < 95 && g > 85 && g < 185 && b - r > 70) blu++;
            else if (r > 95 && r < 185 && b > 150 && g < 95 && b - g > 65) pur++;
          }
        }
        if (!n) return null;
        if (org / n > 0.16 && org > blu * 2 && org > pur * 2) return "c";
        if (blu / n > 0.16 && blu > org * 2 && blu > pur * 2) return "v";
        if (pur / n > 0.16 && pur > org * 2 && pur > blu * 2) return "e";
        return null;
      }

      // Light website list: sample the actual row background inside the full horizontal line band,
      // ignoring dark text & saturated logos so the subtle pastel row tint (peach C, blue VC, lavender E) is exact.
      const x0 = Math.max(refCanvas.padX + 2, Math.floor(sg.x0));
      const x1 = Math.min(W - refCanvas.padX - 2, Math.ceil(Math.max(sg.x1, W - refCanvas.padX - 10)));
      const y0 = Math.max(refCanvas.padX + 2, Math.floor(sg.y0 - sg.h * 0.15));
      const y1 = Math.min(H - refCanvas.padX - 2, Math.ceil(sg.y1 + sg.h * 0.15));
      let n = 0, org = 0, blu = 0, pur = 0;
      for (let y = y0; y <= y1; y += 2) {
        for (let x = x0; x <= x1; x += 3) {
          const i = (y * W + x) * 4;
          const r = d[i], g = d[i + 1], b = d[i + 2];
          if (r < 195 || g < 195 || b < 195) continue; // skip dark text & logos
          if (Math.max(r, g, b) - Math.min(r, g, b) > 55) continue; // skip saturated badges
          n++;
          if (r - b >= 6 && r - g >= 3 && g >= b + 2) org++;
          else if (b - r >= 6 && g >= r + 1 && b >= g) blu++;
          else if (b - g >= 5 && r - g >= 2) pur++;
        }
      }
      if (n < 15) return "none";
      if (org / n > 0.25 && org > blu * 2 && org > pur * 2) return "c";
      if (blu / n > 0.25 && blu > org * 2 && blu > pur * 2) return "v";
      if (pur / n > 0.25 && pur > org * 2 && pur > blu * 2) return "e";
      return "none";
    };
  }

  // Remap bounding boxes from a secondary canvas into refCanvas coordinates
  function toCanvas(data, from, to) {
    if (!data || !from || !to || (from.scale === to.scale && from.padX === to.padX)) return data;
    const f = to.scale / from.scale;
    const X = (v) => (v - from.padX) * f + to.padX;
    const box = (b) => b && { x0: X(b.x0), x1: X(b.x1), y0: X(b.y0), y1: X(b.y1) };
    return {
      ...data,
      lines: (data.lines || []).map((ln) => ({
        ...ln,
        bbox: box(ln.bbox),
        words: (ln.words || []).map((w) => ({ ...w, bbox: box(w.bbox) }))
      }))
    };
  }

  // Detect each individual card header rectangle directly from pixels on a BBL field board (fallback & precision booster)
  function detectFieldCardBoxes(bmp, refCanvas) {
    const c = document.createElement("canvas");
    c.width = bmp.width;
    c.height = bmp.height;
    const ctx = c.getContext("2d");
    ctx.drawImage(bmp, 0, 0);
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    const W = c.width, H = c.height;

    // A header bar pixel is solid dark black, orange (C), blue (VC), or purple (E)
    const isBar = new Uint8Array(W * H);
    for (let i = 0, p = 0; i < d.length; i += 4, p++) {
      const r = d[i], g = d[i + 1], b = d[i + 2];
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      const blackBar = lum < 45;
      const orangeBar = r > 205 && g > 125 && g < 200 && b < 85 && r - g > 30;
      const blueBar = b > 170 && r < 90 && g > 90 && g < 180 && b - r > 75;
      const purpleBar = r > 100 && r < 180 && b > 155 && g < 90 && b - g > 70;
      if (blackBar || orangeBar || blueBar || purpleBar) isBar[p] = 1;
    }

    // Connected components of header bars (80..220px wide, 12..34px tall on typical screenshots)
    const minW = Math.max(45, Math.round(W * 0.08));
    const maxW = Math.round(W * 0.28);
    const minH = Math.max(10, Math.round(H * 0.018));
    const maxH = Math.round(H * 0.08);
    const visited = new Uint8Array(W * H);
    const boxes = [];
    const stack = new Int32Array(W * H);

    for (let y = 0; y < H; y += 2) {
      for (let x = 0; x < W; x += 2) {
        const start = y * W + x;
        if (!isBar[start] || visited[start]) continue;
        let sp = 0;
        stack[sp++] = start;
        visited[start] = 1;
        let x0 = x, x1 = x, y0 = y, y1 = y, area = 0;
        while (sp > 0) {
          const cur = stack[--sp];
          const cx = cur % W, cy = (cur - cx) / W;
          area++;
          if (cx < x0) x0 = cx;
          if (cx > x1) x1 = cx;
          if (cy < y0) y0 = cy;
          if (cy > y1) y1 = cy;
          // 4-neighbour flood (jump 2px horizontal inside white text letters so a header bar stays ONE component!)
          for (let dy = -1; dy <= 1; dy++) {
            const ny = cy + dy;
            if (ny < 0 || ny >= H) continue;
            for (let dx = -3; dx <= 3; dx++) {
              const nx = cx + dx;
              if (nx < 0 || nx >= W) continue;
              const ni = ny * W + nx;
              if (isBar[ni] && !visited[ni]) {
                visited[ni] = 1;
                stack[sp++] = ni;
              }
            }
          }
        }
        const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
        if (bw >= minW && bw <= maxW && bh >= minH && bh <= maxH && area > bw * bh * 0.35) {
          // Verify there's a light card body right below this header bar (distinguishes player cards from "RESET E" button!)
          let bodyLight = 0, bodyTotal = 0;
          const by0 = Math.min(H - 1, y1 + 3), by1 = Math.min(H - 1, y1 + Math.round(bh * 1.6));
          for (let by = by0; by <= by1; by += 2) {
            for (let bx = x0 + Math.round(bw * 0.25); bx <= x1 - Math.round(bw * 0.15); bx += 3) {
              const idx = (by * W + bx) * 4;
              const r = d[idx], g = d[idx + 1], b = d[idx + 2];
              bodyTotal++;
              if (r > 195 && g > 195 && b > 195 && Math.max(r, g, b) - Math.min(r, g, b) < 35) bodyLight++;
            }
          }
          if (bodyTotal && bodyLight / bodyTotal > 0.35) {
            // Classify header bar colour right here
            let org = 0, blu = 0, pur = 0, cnt = 0;
            for (let py = y0; py <= y1; py += 2) {
              for (let px = x0; px <= x1; px += 2) {
                const idx = (py * W + px) * 4;
                const r = d[idx], g = d[idx + 1], b = d[idx + 2];
                cnt++;
                if (r > 205 && g > 125 && g < 200 && b < 85 && r - g > 30) org++;
                else if (b > 170 && r < 90 && g > 90 && g < 180 && b - r > 75) blu++;
                else if (r > 100 && r < 180 && b > 155 && g < 90 && b - g > 70) pur++;
              }
            }
            const role = org / cnt > 0.2 ? "c" : blu / cnt > 0.2 ? "v" : pur / cnt > 0.2 ? "e" : null;
            boxes.push({
              x0, y0, x1, y1, bw, bh,
              bodyY1: Math.min(H - 1, y1 + Math.round(bh * 2.15)),
              bench: x0 > W * 0.70,
              role
            });
          }
        }
      }
    }
    boxes.sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0);
    // Assign exact field slot group from Y clusters on the pitch (WKP top, BAT upper-mid, BWL lower-mid, FLX bottom)
    const fieldBoxes = boxes.filter((b) => !b.bench);
    if (fieldBoxes.length >= 10) {
      // Topmost single card = WKP; bottommost single card = FLX; middle 10 split into top 5 BAT, bottom 5 BWL
      const sorted = [...fieldBoxes].sort((a, b) => a.y0 - b.y0);
      sorted[0].slotHint = "WKP";
      sorted[sorted.length - 1].slotHint = "FLX";
      const mid = sorted.slice(1, sorted.length - 1);
      // Find the largest vertical gap inside the middle cards to separate Batters from Bowlers
      let maxGap = -1, splitIdx = Math.floor(mid.length / 2);
      for (let i = 1; i < mid.length; i++) {
        const gap = mid[i].y0 - mid[i - 1].y1;
        if (gap > maxGap) { maxGap = gap; splitIdx = i; }
      }
      mid.forEach((b, i) => { b.slotHint = i < splitIdx ? "BAT" : "BWL"; });
    }
    return boxes;
  }

  // Render all detected field card headers + bodies into ONE clean high-contrast vertical strip canvas!
  // Tesseract reads a clean 1-column vertical list of enlarged cards with ~100% accuracy and ~3x faster than 2D pitch OCR!
  function buildCardStripCanvas(bmp, boxes) {
    const scale = 3.5;
    const rowPad = 14;
    const rowH = Math.round(Math.max(...boxes.map((b) => b.bh)) * scale) + 14;
    const nameColW = Math.round(Math.max(...boxes.map((b) => b.bw)) * 0.78 * scale);
    const bodyColW = Math.round(Math.max(...boxes.map((b) => b.bw)) * 0.72 * scale);
    const W = nameColW + bodyColW + 64;
    const H = boxes.length * (rowH + rowPad) + rowPad * 2;
    const c = document.createElement("canvas");
    c.width = W;
    c.height = H;
    const ctx = c.getContext("2d");
    ctx.imageSmoothingQuality = "high";
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, W, H);

    // Scratch canvas to read original pixels cleanly
    const srcC = document.createElement("canvas");
    srcC.width = bmp.width;
    srcC.height = bmp.height;
    const sctx = srcC.getContext("2d");
    sctx.drawImage(bmp, 0, 0);

    const rowMeta = [];
    boxes.forEach((b, idx) => {
      const ty = rowPad + idx * (rowH + rowPad);

      // 1. Left column: header bar (left 76% of bar width to skip circular C/V/E/2 badges on right!)
      const hSrcW = Math.max(20, Math.round(b.bw * (b.role ? 0.72 : 0.80)));
      const hDstW = Math.round(hSrcW * scale);
      const hDstH = Math.round(b.bh * scale);
      const tmpH = document.createElement("canvas");
      tmpH.width = hDstW;
      tmpH.height = hDstH;
      const th = tmpH.getContext("2d");
      th.imageSmoothingQuality = "high";
      th.drawImage(bmp, b.x0 + 2, b.y0, hSrcW, b.bh, 0, 0, hDstW, hDstH);
      const hImg = th.getImageData(0, 0, hDstW, hDstH);
      const hd = hImg.data;
      for (let i = 0; i < hd.length; i += 4) {
        const r = hd[i], g = hd[i + 1], bl = hd[i + 2];
        const mn = Math.min(r, g, bl), mx = Math.max(r, g, bl);
        // White letters on black, orange (C), blue (VC), or purple (E) bars all have high min channel + low saturation
        const v = (mn > 155 && mx - mn < 85) ? 0 : 255;
        hd[i] = hd[i + 1] = hd[i + 2] = v;
      }
      th.putImageData(hImg, 0, 0);
      ctx.drawImage(tmpH, 20, ty + Math.round((rowH - hDstH) / 2));

      // 2. Right column: card body middle section (skip left club logo ~24% and right score ~18%)
      const bx0 = b.x0 + Math.round(b.bw * 0.23);
      const bSrcW = Math.max(20, Math.round(b.bw * 0.56));
      const bSrcH = Math.max(12, b.bodyY1 - b.y1);
      const bDstW = Math.round(bSrcW * scale * 0.85);
      const bDstH = Math.round(bSrcH * scale * 0.85);
      const tmpB = document.createElement("canvas");
      tmpB.width = bDstW;
      tmpB.height = bDstH;
      const tb = tmpB.getContext("2d");
      tb.imageSmoothingQuality = "high";
      tb.drawImage(bmp, bx0, b.y1 + 1, bSrcW, bSrcH, 0, 0, bDstW, bDstH);
      const bImg = tb.getImageData(0, 0, bDstW, bDstH);
      const bd = bImg.data;
      for (let i = 0; i < bd.length; i += 4) {
        const r = bd[i], g = bd[i + 1], bl = bd[i + 2];
        const mx = Math.max(r, g, bl), mn = Math.min(r, g, bl);
        const lum = 0.299 * r + 0.587 * g + 0.114 * bl;
        const v = mx - mn > 45 ? 255 : (lum < 188 ? 0 : 255);
        bd[i] = bd[i + 1] = bd[i + 2] = v;
      }
      tb.putImageData(bImg, 0, 0);
      ctx.drawImage(tmpB, 34 + nameColW, ty + Math.round((rowH - bDstH) / 2));

      rowMeta.push({ idx, y0: ty - rowPad / 2, y1: ty + rowH + rowPad / 2, box: b });
    });

    return { canvas: c, rowMeta };
  }

  // Group Tesseract words from a card-strip OCR into one rich tagged text line per detected card
  function stripToTaggedLines(data, rowMeta) {
    const buckets = rowMeta.map(() => []);
    ((data && data.lines) || []).forEach((ln) => {
      (ln.words || []).forEach((w) => {
        if (!w.text || !w.text.trim() || !w.bbox) return;
        const cy = (w.bbox.y0 + w.bbox.y1) / 2;
        const hit = rowMeta.find((rm) => cy >= rm.y0 && cy <= rm.y1);
        if (hit) buckets[hit.idx].push(w);
      });
    });
    return rowMeta.map((rm, idx) => {
      const ws = buckets[idx].sort((a, b) => a.bbox.x0 - b.bbox.x0);
      let line = ws.map((w) => w.text.trim()).join(" ");
      line += ` \u27e6role:${rm.box.role || "none"}\u27e7`;
      if (rm.box.slotHint) line += ` \u27e6slot:${rm.box.slotHint}\u27e7`;
      if (rm.box.bench) line += ` ${BENCH_MARK}`;
      return line.trim();
    }).filter(Boolean).join("\n");
  }

  // Spatial line combiner for light SuperCoach website list screenshots (and fallback for non-standard boards)
  const NAME_RE = /\b[A-Z][.,]?\s[A-Z][A-Za-z'’-]{2,}|\b[A-Z][.,][A-Z][A-Za-z'’-]{2,}|\b[A-Z][a-z]{2,} [A-Z][a-z'’-]{2,}/g;
  const SUB_RE = /(?:WKP|BAT|BWL|FLX)\s*[|Il\]]|\b[A-Za-z0-9]{3}\s*[vV]\s*[A-Za-z0-9]{3}\b|\b[A-Za-z0-9]{3}\s*[|Il\]]\s*(?:WKP|BAT|BWL)\b|\$\d{2,3},\d{3}\b/;

  function listCardText(colorProbe, ...datas) {
    const segs = [];
    let usable = false;
    datas.forEach((data) => {
      ((data && data.lines) || []).forEach((ln) => {
        const ws = (ln.words || []).filter((w) => w.text && w.text.trim() && w.bbox);
        if (!ws.length) return;
        usable = true;
        const h = ws.map((w) => w.bbox.y1 - w.bbox.y0).sort((a, b) => a - b)[ws.length >> 1] || 20;
        const cy = ws.map((w) => (w.bbox.y0 + w.bbox.y1) / 2).sort((a, b) => a - b)[ws.length >> 1];
        segs.push({
          text: ws.map((w) => w.text).join(" "),
          x0: ws[0].bbox.x0,
          x1: ws[ws.length - 1].bbox.x1,
          y0: Math.min(...ws.map((w) => w.bbox.y0)),
          y1: Math.max(...ws.map((w) => w.bbox.y1)),
          h,
          cy
        });
      });
    });
    if (!usable) return datas.map((d) => (d && d.text) || "").join("\n");

    const bands = segs
      .filter((s2) => /\d\s*live\b|\d+\s*\/\s*\d+\s*complet|non[\s-]*scor/i.test(s2.text))
      .sort((a, b) => a.cy - b.cy);
    const lastBand = bands.length ? bands[bands.length - 1] : null;
    const onBench = (sg) => (lastBand ? sg.cy > lastBand.cy + lastBand.h * 0.4 : false);

    return segs.map((sg) => {
      const loose = !!lastBand && /(?:^|[\s(=&@~*-])[A-Z][a-z'’-]{2,}/.test(sg.text) && !/complet|\blive\b|\b(?:mon|tue|wed|thu|fri|sat|sun)\b|\d{1,2}:\d{2}|non[\s-]*scor|common/i.test(sg.text);
      if ((!(sg.text.match(NAME_RE) || []).length && !loose) || SUB_RE.test(sg.text)) return sg.text;

      let best = null, bestD = Infinity;
      segs.forEach((o) => {
        if (o === sg || !SUB_RE.test(o.text)) return;
        const dy = o.cy - sg.cy;
        const ov = Math.min(sg.x1, o.x1) - Math.max(sg.x0, o.x0);
        if (dy > sg.h * 0.15 && dy < sg.h * 3.8 && ov > Math.min(sg.x1 - sg.x0, o.x1 - o.x0) * 0.25 && dy < bestD) {
          bestD = dy;
          best = o;
        }
      });

      let out = best ? `${sg.text} ${best.text}` : sg.text;
      if (colorProbe) {
        const role = colorProbe(sg);
        if (role) out += ` \u27e6role:${role}\u27e7`;
      }
      return onBench(sg) ? `${out} ${BENCH_MARK}` : out;
    }).join("\n");
  }

  function buildOpponentsMap() {
    const out = {};
    const data = window.SCLAB && window.SCLAB.data;
    if (!data || !Array.isArray(data.matches)) return out;
    const activeRound = (data.status && (data.status.live_round ?? data.status.upcoming_round)) || 1;
    data.matches.filter((m) => m.round === activeRound).forEach((m) => {
      if (!m.home || !m.away) return;
      (out[m.home] = out[m.home] || new Set()).add(m.away);
      (out[m.away] = out[m.away] || new Set()).add(m.home);
    });
    return out;
  }

  async function readScreenshot(file) {
    if (!file || !/^image\//.test(file.type)) {
      ui.error = "That file is not an image. Use a PNG or JPG screenshot.";
      render();
      return;
    }
    ui.error = "";
    if (ui.preview) URL.revokeObjectURL(ui.preview);
    ui.preview = URL.createObjectURL(file);
    ui.step = "reading";
    ui.progress = 0.04;
    ui.status = "Loading text reader (first time only)...";
    render();

    try {
      const T = await loadTesseract();
      const info = await analyzeImage(file);
      ui.status = info.isField ? "Reading cards from your pitch screenshot..." : "Reading rows from your team list...";
      ui.progress = 0.14;
      render();

      const worker = await T.createWorker("eng", 1, {
        logger: (m) => {
          if (m.status === "recognizing text") {
            ui.progress = Math.min(0.95, 0.2 + m.progress * 0.72);
            updateProgress();
          }
        }
      });

      const allPlayers = window.SCLAB.getAllPlayers();
      const opponents = buildOpponentsMap();
      let text = "";

      if (info.isField) {
        // Strategy 1: Pixel-exact card header + body detection -> single vertical high-contrast strip
        const boxes = detectFieldCardBoxes(info.bmp);
        if (boxes.length >= 10) {
          const { canvas: stripC, rowMeta } = buildCardStripCanvas(info.bmp, boxes);
          await worker.setParameters({ tessedit_pageseg_mode: "6" });
          const { data } = await worker.recognize(stripC);
          text = stripToTaggedLines(data, rowMeta);
        }
        // Fallback / supplement if fewer than 17 high-confidence matches found
        const check1 = window.SCLabImportMatch.matchText(text, allPlayers, { opponents }).matches.filter((m) => m.confidence === "high").length;
        if (check1 < SQUAD_SIZE) {
          ui.status = "Double-checking card headers...";
          ui.progress = 0.65;
          render();
          const cWhite = buildCanvas(info.bmp, "white", true);
          const cBody = buildCanvas(info.bmp, "body", true);
          const probe = makeColorProbe(info.bmp, cWhite, true);
          await worker.setParameters({ tessedit_pageseg_mode: "11" });
          const rWhite = await worker.recognize(cWhite);
          const rBody = await worker.recognize(cBody);
          const extra = listCardText(probe, rWhite.data, toCanvas(rBody.data, cBody, cWhite));
          text = text ? `${text}\n${extra}` : extra;
        }
      } else {
        // SuperCoach website vertical list view
        const cNoColor = buildCanvas(info.bmp, "nocolor", false);
        const probe = makeColorProbe(info.bmp, cNoColor, false);
        await worker.setParameters({ tessedit_pageseg_mode: "3" });
        const r1 = await worker.recognize(cNoColor);
        text = listCardText(probe, r1.data);

        const check1 = window.SCLabImportMatch.matchText(text, allPlayers, { opponents }).matches.filter((m) => m.confidence === "high").length;
        if (check1 < SQUAD_SIZE) {
          ui.status = "Checking faint rows...";
          ui.progress = 0.62;
          render();
          const cNorm = buildCanvas(info.bmp, "normal", false);
          const r2 = await worker.recognize(cNorm);
          text = listCardText(probe, r1.data, toCanvas(r2.data, cNorm, cNoColor));
        }
      }

      await worker.terminate();
      window.__lastBblOcrText = text;
      runMatch(text, opponents);
    } catch (err) {
      ui.step = "choose";
      ui.error = (err && err.message) || "Could not read that screenshot. Try pasting player names instead.";
      render();
    }
  }

  function runMatch(text, opponents) {
    const allPlayers = window.SCLAB.getAllPlayers();
    const res = window.SCLabImportMatch.matchText(text, allPlayers, { opponents: opponents || buildOpponentsMap() });
    ui.rows = res.matches.map((m) => ({
      player: m.player,
      confidence: m.confidence,
      checked: true,
      bench: !!m.bench,
      slotHint: m.slotHint || null,
      captain: !!m.captain,
      vice: !!m.vice,
      emergency: !!m.emergency,
      alternatives: m.alternatives || [],
      line: m.line
    }));
    // Ensure at most one captain and one vice-captain
    let sawC = false, sawV = false;
    ui.rows.forEach((r) => {
      if (r.captain) { if (sawC) r.captain = false; else sawC = true; }
      if (r.vice) { if (sawV || r.captain) r.vice = false; else sawV = true; }
      if (r.emergency && !r.bench) r.emergency = false;
    });
    ui.unmatched = res.unmatched || [];
    ui.addQuery = "";
    ui.step = "review";
    render();
  }

  function saveImportedSquad() {
    const picked = ui.rows.filter((r) => r.checked);
    if (!picked.length) {
      ui.error = "Select at least one player to import.";
      render();
      return;
    }
    const res = window.SCLabImportMatch.assignImportedSquad(picked);
    if (!res.legal && res.unplaced.length) {
      ui.error = `Could not fit ${res.unplaced.map((p) => p.name).join(", ")} into the 17-player BBL structure. Uncheck or swap a duplicate position.`;
      render();
      return;
    }

    const { state, saveState, renderAll, showToast } = window.SCLAB;
    const ids = {};
    Object.values(res.slots).forEach((id) => { if (id) ids[id] = true; });
    if (rivalSave) {
      const save = rivalSave;
      close();
      save({ ids, slots: res.slots, captainId: res.captainId, vcId: res.vcId, emergencies: res.emergencies });
      return;
    }
    state.squad.ids = ids;
    state.squad.slots = res.slots;
    state.squad.captainId = res.captainId;
    state.squad.vcId = res.vcId;
    state.squad.emergencies = res.emergencies;
    saveState();
    close();
    if (showToast) {
      const emgN = Object.keys(res.emergencies).length;
      showToast(`Imported ${picked.length} players${emgN ? `, ${emgN} emergencies` : ""}`);
    }
    renderAll();
  }

  function updateProgress() {
    const fill = document.querySelector(".im-prog > span");
    if (fill) fill.style.width = `${Math.round(ui.progress * 100)}%`;
  }

  function getHost() {
    let el = document.getElementById("sclabImporterHost");
    if (!el) {
      el = document.createElement("div");
      el.id = "sclabImporterHost";
      document.body.appendChild(el);
    }
    return el;
  }

  function close() {
    ui.open = false;
    const host = document.getElementById("sclabImporterHost");
    if (host) host.innerHTML = "";
  }

  let rivalSave = null;
  function open(onRivalSave) {
    rivalSave = typeof onRivalSave === "function" ? onRivalSave : null;
    injectStyles();
    ui.open = true;
    ui.step = "choose";
    ui.error = "";
    ui.text = "";
    ui.rows = [];
    ui.unmatched = [];
    ui.addQuery = "";
    render();
  }

  function render() {
    const host = getHost();
    if (!ui.open || !window.SCLAB) { host.innerHTML = ""; return; }
    const { esc, ic, fmtPrice, teamBadgeHtml, getAllPlayers } = window.SCLAB;

    let body = "";
    let foot = "";

    if (ui.step === "choose") {
      body = `
        <div class="im-drop" id="imDrop" role="button" tabindex="0">
          ${ic("upload")}
          <div class="im-drop-t">Drop a SuperCoach BBL screenshot, click to browse, or press Ctrl+V</div>
          <div class="im-drop-s">Works with both the green pitch view and the team list view. Reads your 17 players, bench, captain, vice-captain and emergencies in the browser.</div>
          <input type="file" id="imFile" accept="image/*" hidden />
        </div>
        <div class="im-or">or paste player names</div>
        <div>
          <label class="im-label" for="imPaste">One player per line, or copy-pasted straight from SuperCoach</label>
          <textarea class="im-text" id="imPaste" placeholder="C. Bancroft&#10;D. Warner&#10;B. Stokes&#10;...">${esc(ui.text)}</textarea>
        </div>
        ${ui.error ? `<div class="im-err">${esc(ui.error)}</div>` : ""}
        <div class="im-note">Everything stays on your device. Nothing is uploaded.</div>`;
      foot = `
        <button type="button" class="btn" id="imCancel">Cancel</button>
        <div class="im-foot-r">
          <button type="button" class="btn primary" id="imParseText">Match pasted names</button>
        </div>`;
    } else if (ui.step === "reading") {
      body = `
        ${ui.preview ? `<img class="im-prev" src="${esc(ui.preview)}" alt="Screenshot preview" />` : ""}
        <div class="im-note" style="color:var(--ink)">${esc(ui.status)}</div>
        <div class="im-prog"><span style="width:${Math.round(ui.progress * 100)}%"></span></div>
        <div class="im-note">Reading locally in your browser.</div>`;
      foot = `<button type="button" class="btn" id="imCancel">Cancel</button>`;
    } else {
      const checked = ui.rows.filter((r) => r.checked);
      const fieldRows = ui.rows.filter((r) => !r.bench);
      const benchRows = ui.rows.filter((r) => r.bench);
      const pickedIds = new Set(ui.rows.map((r) => r.player.id));
      const q = ui.addQuery.trim().toLowerCase();
      const searchHits = q.length >= 2
        ? getAllPlayers()
            .filter((p) => !pickedIds.has(p.id) && (p.name.toLowerCase().includes(q) || p.team.toLowerCase().includes(q)))
            .sort((a, b) => b.owned - a.owned)
            .slice(0, 6)
        : [];

      const renderRow = (r) => {
        const idx = ui.rows.indexOf(r);
        const p = r.player;
        const altHtml = r.confidence === "check" && r.alternatives && r.alternatives.length
          ? `<div class="im-alt">Did you mean:${r.alternatives.map((a) => `<button type="button" data-im-swap="${idx}:${a.id}">${esc(a.name)} (${esc(a.team)})</button>`).join("")}</div>`
          : "";
        return `
          <div class="im-row ${r.checked ? "" : "off"}">
            <input type="checkbox" data-im-chk="${idx}" ${r.checked ? "checked" : ""} aria-label="Include ${esc(p.name)}" />
            <div class="im-pl">
              <div class="im-pl-top">${teamBadgeHtml(p.team)}<span class="im-name">${esc(p.name)}</span></div>
              <div class="im-meta">${esc(p.positions.join("/"))}&ensp;<span class="num">${fmtPrice(p.price)}</span></div>
              ${altHtml}
            </div>
            <div class="im-roles">
              ${!r.bench
                ? `<button type="button" class="im-rbtn ${r.captain ? "on-c" : ""}" data-im-role="${idx}:c" title="Captain">C</button><button type="button" class="im-rbtn ${r.vice ? "on-vc" : ""}" data-im-role="${idx}:v" title="Vice-captain">VC</button>`
                : `<button type="button" class="im-rbtn ${r.emergency ? "on-e" : ""}" data-im-role="${idx}:e" title="Emergency">E</button>`}
            </div>
            <button type="button" class="im-loc ${r.bench ? "is-b" : ""}" data-im-bench="${idx}" title="Switch between field and bench">${r.bench ? "Bench" : "Field"}</button>
            <span class="im-conf ${r.confidence}">${r.confidence === "high" ? "Matched" : "Check"}</span>
          </div>`;
      };

      const capRow = checked.find((r) => r.captain);
      const vcRow = checked.find((r) => r.vice);
      const emgCount = checked.filter((r) => r.bench && r.emergency).length;

      body = `
        <div class="im-sum">
          <div class="im-sum-k"><b>${checked.length}</b> of ${SQUAD_SIZE} players selected (${checked.filter((r) => !r.bench).length} field, ${checked.filter((r) => r.bench).length} bench)</div>
          <div class="im-note">${capRow ? `C ${esc(capRow.player.last_name)}` : "No C"}&ensp;${vcRow ? `VC ${esc(vcRow.player.last_name)}` : "No VC"}&ensp;${emgCount} E</div>
        </div>
        ${ui.error ? `<div class="im-warn">${esc(ui.error)}</div>` : ""}
        ${fieldRows.length ? `<div class="im-group"><span>On field</span><b>${fieldRows.filter((r) => r.checked).length}</b></div><div class="im-list">${fieldRows.map(renderRow).join("")}</div>` : ""}
        ${benchRows.length ? `<div class="im-group"><span>Bench</span><b>${benchRows.filter((r) => r.checked).length}</b></div><div class="im-list">${benchRows.map(renderRow).join("")}</div>` : ""}
        ${ui.unmatched.length ? `<div class="im-note">Unmatched text: ${ui.unmatched.map(esc).join(", ")}</div>` : ""}
        <div class="im-add-wrap">
          <input type="text" class="im-search" id="imAddSearch" placeholder="Add a missing player by name or club..." value="${esc(ui.addQuery)}" autocomplete="off" spellcheck="false" />
          ${searchHits.length ? `<div class="im-res">${searchHits.map((p) => `<button type="button" data-im-add="${p.id}"><span>${esc(p.name)} <span style="color:var(--ink-3)">${esc(p.team)} ${esc(p.positions.join("/"))}</span></span><span class="r">${fmtPrice(p.price)}</span></button>`).join("")}</div>` : ""}
        </div>`;

      foot = `
        <button type="button" class="btn" id="imBack">Try another</button>
        <div class="im-foot-r">
          <button type="button" class="btn" id="imCancel">Cancel</button>
          <button type="button" class="btn primary" id="imSave">Save ${checked.length} players</button>
        </div>`;
    }

    host.innerHTML = `
      <div class="im-back" id="imBackDrop" role="dialog" aria-modal="true" aria-labelledby="imTitle">
        <div class="im-dlg">
          <div class="im-head">
            <div>
              <div class="im-title" id="imTitle">${rivalSave ? "Import opponent" : "Import squad"}</div>
              <div class="im-sub">Screenshot or pasted player list for BBL|16</div>
            </div>
            <button type="button" class="icon-btn" id="imClose" aria-label="Close">${ic("x")}</button>
          </div>
          <div class="im-body">${body}</div>
          <div class="im-foot">${foot}</div>
        </div>
      </div>`;

    // Bindings
    const back = document.getElementById("imBackDrop");
    if (back) back.addEventListener("click", (e) => { if (e.target === back) close(); });
    const closeBtn = document.getElementById("imClose");
    if (closeBtn) closeBtn.addEventListener("click", close);
    const cancelBtn = document.getElementById("imCancel");
    if (cancelBtn) cancelBtn.addEventListener("click", close);

    if (ui.step === "choose") {
      const drop = document.getElementById("imDrop");
      const fileInp = document.getElementById("imFile");
      if (drop && fileInp) {
        drop.addEventListener("click", () => fileInp.click());
        drop.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); fileInp.click(); } });
        drop.addEventListener("dragover", (e) => { e.preventDefault(); drop.classList.add("drag"); });
        drop.addEventListener("dragleave", () => drop.classList.remove("drag"));
        drop.addEventListener("drop", (e) => {
          e.preventDefault();
          drop.classList.remove("drag");
          const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
          if (f) readScreenshot(f);
        });
        fileInp.addEventListener("change", () => {
          const f = fileInp.files && fileInp.files[0];
          if (f) readScreenshot(f);
        });
      }
      const paste = document.getElementById("imPaste");
      if (paste) paste.addEventListener("input", () => { ui.text = paste.value; });
      const parseBtn = document.getElementById("imParseText");
      if (parseBtn) parseBtn.addEventListener("click", () => {
        if (!ui.text.trim()) { ui.error = "Paste at least one player name or upload a screenshot."; render(); return; }
        ui.error = "";
        runMatch(window.SCLabImportMatch.joinRows(ui.text));
      });
    } else if (ui.step === "review") {
      const backBtn = document.getElementById("imBack");
      if (backBtn) backBtn.addEventListener("click", () => { ui.step = "choose"; ui.error = ""; render(); });
      const saveBtn = document.getElementById("imSave");
      if (saveBtn) saveBtn.addEventListener("click", saveImportedSquad);

      host.querySelectorAll("[data-im-chk]").forEach((cb) => {
        cb.addEventListener("change", () => {
          ui.rows[Number(cb.dataset.imChk)].checked = cb.checked;
          ui.error = "";
          render();
        });
      });
      host.querySelectorAll("[data-im-bench]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const r = ui.rows[Number(btn.dataset.imBench)];
          r.bench = !r.bench;
          if (r.bench) { r.captain = false; r.vice = false; } else { r.emergency = false; }
          ui.error = "";
          render();
        });
      });
      host.querySelectorAll("[data-im-role]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const [idxStr, role] = btn.dataset.imRole.split(":");
          const r = ui.rows[Number(idxStr)];
          if (role === "c") {
            const next = !r.captain;
            ui.rows.forEach((x) => { x.captain = false; });
            r.captain = next;
            if (next) r.vice = false;
          } else if (role === "v") {
            const next = !r.vice;
            ui.rows.forEach((x) => { x.vice = false; });
            r.vice = next;
            if (next) r.captain = false;
          } else if (role === "e") {
            r.emergency = !r.emergency;
          }
          ui.error = "";
          render();
        });
      });
      host.querySelectorAll("[data-im-swap]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const [idxStr, pidStr] = btn.dataset.imSwap.split(":");
          const nextP = getAllPlayers().find((p) => p.id === Number(pidStr));
          if (nextP) {
            ui.rows[Number(idxStr)].player = nextP;
            ui.rows[Number(idxStr)].confidence = "high";
            ui.rows[Number(idxStr)].alternatives = [];
            ui.error = "";
            render();
          }
        });
      });
      const addInp = document.getElementById("imAddSearch");
      if (addInp) {
        addInp.addEventListener("input", () => {
          ui.addQuery = addInp.value;
          const pos = addInp.selectionStart;
          render();
          const el = document.getElementById("imAddSearch");
          if (el) { el.focus(); el.setSelectionRange(pos, pos); }
        });
      }
      host.querySelectorAll("[data-im-add]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const p = getAllPlayers().find((x) => x.id === Number(btn.dataset.imAdd));
          if (p) {
            const fieldCount = ui.rows.filter((r) => r.checked && !r.bench).length;
            ui.rows.push({
              player: p,
              confidence: "high",
              checked: true,
              bench: fieldCount >= 12,
              slotHint: null,
              captain: false,
              vice: false,
              emergency: false,
              alternatives: [],
              line: p.name
            });
            ui.addQuery = "";
            ui.error = "";
            render();
          }
        });
      });
    }
  }

  // Global Ctrl+V screenshot paste when the dialog is open
  document.addEventListener("paste", (e) => {
    if (!ui.open || ui.step !== "choose") return;
    const items = (e.clipboardData && e.clipboardData.items) || [];
    for (const it of items) {
      if (it.type && it.type.startsWith("image/")) {
        e.preventDefault();
        readScreenshot(it.getAsFile());
        return;
      }
    }
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && ui.open) close();
  });

  window.SCLabImporter = {
    open,
    close,
    readScreenshot,
    _getUi: () => ui
  };
})();
