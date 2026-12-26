/* =====================================================================
   TonePick Parametric 3D Guitar Viewer (Three.js ESM Lazy Loader)
   - Implements docs/CONTRACT.md Section 3.5 (blueprintSpec / mm_top_down_v2)
   - Right-handed standard coordinate space:
     * X: 0 (body tail, left, -X) .. totalLength (headstock tip, right, +X)
     * Y: 0 (top / bass Low-E / upper horn, +Y) ..
          bodyWidth (bottom / treble High-E / cutaway / knobs, -Y)
     * Z: +Z front face, -Z back
   - High-fidelity 3D geometry & zero-external-asset procedural PBR:
     * Procedural CanvasTexture (map + roughnessMap) for Sunburst/Flame Maple,
       Alder, Bookmatched Spruce, Mahogany, Rosewood/Ebony/Maple, Tortoiseshell
     * Subdivided watertight body sculpting:
       - Strat/Superstrat/Jazzmaster Forearm Contour (top) & Belly Cut (back)
       - Les Paul Carved Archtop with part-height Z alignment
     * 3-Ply pickguards + perimeter chrome screws, 45° Strat boat jack plate,
       tremolo arm, dual strap buttons, detailed reflector/dial/knurled knobs
     * Lofted C-profile neck, crowned fretboard, arched 12th-root frets
     * Stepped scoop (+X) & angled (+tiltRad into -Z) headstocks with volute
     * Vertical upright view preset (head up, body down) alongside iso/front/side
   - Full WebGL lifecycle cleanup (disposes all textures, geometries, materials,
     PMREM env, renderer, ResizeObserver, and rAF — zero GPU leaks)
   ===================================================================== */
(function () {
  'use strict';

  const SCALE = 0.01; // 1 Three.js unit = 100 mm
  const INLAY_FRETS = [3, 5, 7, 9, 12, 15, 17, 19, 21, 24];
  const DOUBLE_INLAY_FRETS = new Set([12, 24]);

  const SCRIPT_URL = (typeof document !== 'undefined' && document.currentScript && document.currentScript.src)
    ? document.currentScript.src
    : (typeof document !== 'undefined' ? new URL('js/blueprint-3d.js', document.baseURI).href : '');

  const THREE_MODULE_URL = SCRIPT_URL ? new URL('../vendor/three/three.module.min.js', SCRIPT_URL).href : '../vendor/three/three.module.min.js';
  const ORBIT_MODULE_URL = SCRIPT_URL ? new URL('../vendor/three/OrbitControls.js', SCRIPT_URL).href : '../vendor/three/OrbitControls.js';

  let threeModulesPromise = null;
  const activeControllers = new Map();

  function loadThreeModules() {
    if (!threeModulesPromise) {
      threeModulesPromise = Promise.all([
        import(THREE_MODULE_URL),
        import(ORBIT_MODULE_URL)
      ]).then(([THREE, orbitMod]) => ({
        THREE,
        OrbitControls: orbitMod.OrbitControls
      }));
    }
    return threeModulesPromise;
  }

  function escapeHtml(val) {
    if (val === null || val === undefined) return '';
    return String(val)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function num(v, fallback) {
    const n = Number(v);
    return Number.isFinite(n) ? n : fallback;
  }

  function clamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v));
  }

  function smoothstep(t) {
    const c = clamp(t, 0, 1);
    return c * c * (3 - 2 * c);
  }

  function fretDistanceMm(scaleLength, fretNumber) {
    return scaleLength - scaleLength / Math.pow(2, fretNumber / 12);
  }

  function neckWidthAtDist(dim, distFromNut) {
    const halfScale = dim.scaleLength / 2;
    const slope = (dim.neckWidth12f - dim.nutWidth) / (halfScale || 324);
    return Math.max(20, dim.nutWidth + slope * Math.max(0, distFromNut));
  }

  function normalizeSpec(spec) {
    if (window.TPBlueprint2D && typeof window.TPBlueprint2D.normalizeSpecToV2 === 'function') {
      return window.TPBlueprint2D.normalizeSpecToV2(spec);
    }
    return spec;
  }

  function getDimensions(rawSpec, guitar) {
    if (window.TPBlueprint2D && typeof window.TPBlueprint2D.getDimensions === 'function') {
      return window.TPBlueprint2D.getDimensions(rawSpec, guitar);
    }
    const spec = normalizeSpec(rawSpec);
    const d = (spec && spec.dimensionsMm) || {};
    const totalLength = num(d.totalLength, 984);
    const bodyWidth = num(d.bodyWidth, 325);
    const bodyLength = num(d.bodyLength, Math.round(totalLength * 0.46));
    const bodyThickness = num(d.bodyThickness, 44.5);
    const scaleLength = num(d.scaleLength, 648);
    const nutXMm = num(d.nutXMm, Math.max(scaleLength + 40, totalLength - 175));
    const nutWidth = num(d.nutWidth, 42.8);
    const neckWidth12f = num(d.neckWidth12f, nutWidth + 9.6);
    const frets = Math.max(12, Math.min(30, Math.round(num(d.frets, 22))));
    const acoustic = (guitar && guitar.guitarType === 'acoustic') || bodyThickness >= 80;
    const neckJointFret = num(d.neckJointFret, acoustic ? 14 : (frets >= 24 ? 19 : 16));
    return {
      totalLength,
      bodyLength,
      bodyWidth,
      bodyThickness,
      scaleLength,
      nutXMm,
      nutWidth,
      neckWidth12f,
      frets,
      neckJointFret,
      neckJointXMm: nutXMm - fretDistanceMm(scaleLength, neckJointFret),
      bridgeSaddleX: nutXMm - scaleLength,
      centerY: bodyWidth / 2
    };
  }

  function to3DX(xMm, dim) {
    return (xMm - dim.totalLength / 2) * SCALE;
  }

  function to3DY(yMm, dim) {
    return -(yMm - dim.bodyWidth / 2) * SCALE;
  }

  /* ---- Deterministic PRNG for Procedural Textures ---- */
  function createRng(seed) {
    let s = (seed >>> 0) || 0x13579bdf;
    return function () {
      s = (s + 0x6d2b79f5) >>> 0;
      let t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function hashString(str) {
    let h = 2166136261;
    const s = String(str || '');
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  function hexToRgb(hex) {
    const clean = String(hex || '#2F4D7D').replace('#', '');
    if (clean.length !== 6) return { r: 47, g: 77, b: 125 };
    return {
      r: parseInt(clean.slice(0, 2), 16) || 0,
      g: parseInt(clean.slice(2, 4), 16) || 0,
      b: parseInt(clean.slice(4, 6), 16) || 0
    };
  }

  function rgbStr(r, g, b, a) {
    const cr = clamp(Math.round(r), 0, 255);
    const cg = clamp(Math.round(g), 0, 255);
    const cb = clamp(Math.round(b), 0, 255);
    return a === undefined ? `rgb(${cr},${cg},${cb})` : `rgba(${cr},${cg},${cb},${a})`;
  }

  /* ---- Procedural PBR CanvasTexture Generators (Zero External Assets) ---- */

  function registerTex(tex, tracker) {
    if (tex && Array.isArray(tracker)) tracker.push(tex);
    return tex;
  }

  function createClearcoatRoughnessMap(THREE, baseVal, variance, seed, tracker) {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 256;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    const rng = createRng(seed);
    const baseByte = clamp(Math.round(baseVal * 255), 10, 245);
    ctx.fillStyle = rgbStr(baseByte, baseByte, baseByte);
    ctx.fillRect(0, 0, 256, 256);

    // Subtle micro-grain & clearcoat buffing streaks
    for (let i = 0; i < 160; i++) {
      const y = rng() * 256;
      const h = 1 + rng() * 3.5;
      const delta = (rng() - 0.5) * variance * 255;
      const v = clamp(Math.round(baseByte + delta), 8, 250);
      ctx.fillStyle = rgbStr(v, v, v, 0.28);
      ctx.fillRect(0, y, 256, h);
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.needsUpdate = true;
    return registerTex(tex, tracker);
  }

  function createWoodGrainTextures(THREE, woodType, seed, tracker, opts) {
    opts = opts || {};
    const w = opts.highRes ? 1024 : 512;
    const h = opts.highRes ? 512 : 256;
    const colorCanvas = document.createElement('canvas');
    colorCanvas.width = w;
    colorCanvas.height = h;
    const ctx = colorCanvas.getContext('2d');

    const roughCanvas = document.createElement('canvas');
    roughCanvas.width = 256;
    roughCanvas.height = 128;
    const rCtx = roughCanvas.getContext('2d');
    if (!ctx || !rCtx) return { map: null, roughnessMap: null };

    const palettes = {
      rosewood: { base: '#3D2216', dark: '#1A0C07', light: '#663D28', rough: 0.54, varR: 0.18, pores: 0.42 },
      ebony: { base: '#1B1817', dark: '#0D0B0B', light: '#322C29', rough: 0.40, varR: 0.14, pores: 0.22 },
      maple: { base: '#E6C894', dark: '#BC9054', light: '#F4DFB7', rough: 0.34, varR: 0.14, pores: 0.18 },
      'roasted-maple': { base: '#B57D44', dark: '#7D4B1F', light: '#D19B61', rough: 0.36, varR: 0.16, pores: 0.22 },
      mahogany: { base: '#652E1E', dark: '#35140C', light: '#8A452E', rough: 0.40, varR: 0.16, pores: 0.36 },
      walnut: { base: '#593624', dark: '#301B11', light: '#7A4F36', rough: 0.44, varR: 0.16, pores: 0.30 }
    };
    const pal = palettes[woodType] || palettes.maple;
    const rng = createRng(seed);

    ctx.fillStyle = pal.base;
    ctx.fillRect(0, 0, w, h);

    // Organic longitudinal wood fibers (high contrast for realistic close-ups)
    const bands = opts.highRes ? 150 : 105;
    for (let i = 0; i < bands; i++) {
      const y0 = (i / bands) * h + (rng() - 0.5) * 4;
      const amp = (opts.highRes ? 2.4 : 1.6) + rng() * (opts.highRes ? 8.5 : 5.5);
      const freq = (0.006 + rng() * 0.015) * (512 / w);
      const phase = rng() * Math.PI * 2;
      ctx.beginPath();
      const stepX = opts.highRes ? 20 : 16;
      for (let x = 0; x <= w; x += stepX) {
        const yy = y0 + Math.sin(x * freq + phase) * amp + Math.sin(x * freq * 2.3 + phase) * (amp * 0.25);
        if (x === 0) ctx.moveTo(x, yy);
        else ctx.lineTo(x, yy);
      }
      ctx.strokeStyle = i % 3 === 0 ? pal.light : pal.dark;
      ctx.globalAlpha = 0.14 + rng() * 0.28;
      ctx.lineWidth = (opts.highRes ? 1.2 : 0.85) + rng() * (opts.highRes ? 3.8 : 2.6);
      ctx.stroke();
    }

    // Fine open wood pores
    ctx.globalAlpha = pal.pores;
    ctx.fillStyle = pal.dark;
    const poreCount = opts.highRes ? 920 : 560;
    for (let p = 0; p < poreCount; p++) {
      const px = rng() * w;
      const py = rng() * h;
      const pw = (opts.highRes ? 8 : 4) + rng() * (opts.highRes ? 28 : 18);
      ctx.fillRect(px, py, pw, opts.highRes ? 1.25 : 0.95);
    }
    ctx.globalAlpha = 1;

    // Optional Fender-style Walnut Skunk Stripe along center of neck back (v = 0.5)
    if (opts.skunkStripe) {
      const stripeY = h * 0.5;
      const stripeHalfH = h * 0.044;
      const startX = w * 0.05;
      const endX = w * 0.985;

      // Subtle beveled dark walnut border shadow
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(startX + stripeHalfH, stripeY - stripeHalfH);
      ctx.lineTo(endX - stripeHalfH * 1.4, stripeY - stripeHalfH * 0.88);
      ctx.quadraticCurveTo(endX + stripeHalfH * 0.4, stripeY, endX - stripeHalfH * 1.4, stripeY + stripeHalfH * 0.88);
      ctx.lineTo(startX + stripeHalfH, stripeY + stripeHalfH);
      ctx.arc(startX + stripeHalfH, stripeY, stripeHalfH, Math.PI / 2, Math.PI * 1.5, false);
      ctx.closePath();

      const wGrad = ctx.createLinearGradient(0, stripeY - stripeHalfH, 0, stripeY + stripeHalfH);
      wGrad.addColorStop(0.0, '#2E180E');
      wGrad.addColorStop(0.25, '#59331F');
      wGrad.addColorStop(0.55, '#4A2817');
      wGrad.addColorStop(0.85, '#3A1E11');
      wGrad.addColorStop(1.0, '#26120A');
      ctx.fillStyle = wGrad;
      ctx.fill();

      // Longitudinal walnut grain lines inside the skunk stripe
      ctx.clip();
      for (let k = 0; k < 24; k++) {
        const yy = stripeY - stripeHalfH + (k / 23) * (stripeHalfH * 2);
        ctx.strokeStyle = k % 2 === 0 ? 'rgba(22, 10, 5, 0.35)' : 'rgba(138, 86, 52, 0.24)';
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.moveTo(startX, yy);
        ctx.lineTo(endX, yy + (rng() - 0.5) * 2.5);
        ctx.stroke();
      }
      ctx.restore();

      // Crisp wood inlay seam outline
      ctx.strokeStyle = 'rgba(30, 14, 7, 0.48)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(startX + stripeHalfH, stripeY - stripeHalfH);
      ctx.lineTo(endX - stripeHalfH * 1.4, stripeY - stripeHalfH * 0.88);
      ctx.quadraticCurveTo(endX + stripeHalfH * 0.4, stripeY, endX - stripeHalfH * 1.4, stripeY + stripeHalfH * 0.88);
      ctx.lineTo(startX + stripeHalfH, stripeY + stripeHalfH);
      ctx.arc(startX + stripeHalfH, stripeY, stripeHalfH, Math.PI / 2, Math.PI * 1.5, false);
      ctx.closePath();
      ctx.stroke();
    }

    // Matching roughness map
    const baseByte = Math.round(pal.rough * 255);
    rCtx.fillStyle = rgbStr(baseByte, baseByte, baseByte);
    rCtx.fillRect(0, 0, 256, 128);
    for (let i = 0; i < 95; i++) {
      const y = rng() * 128;
      const v = clamp(Math.round(baseByte + (rng() - 0.5) * pal.varR * 255), 35, 235);
      rCtx.fillStyle = rgbStr(v, v, v, 0.38);
      rCtx.fillRect(0, y, 256, 1 + rng() * 2.6);
    }

    const map = new THREE.CanvasTexture(colorCanvas);
    map.colorSpace = THREE.SRGBColorSpace;
    map.wrapS = opts.skunkStripe ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
    map.wrapT = opts.skunkStripe ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;

    const roughnessMap = new THREE.CanvasTexture(roughCanvas);
    roughnessMap.wrapS = THREE.RepeatWrapping;
    roughnessMap.wrapT = THREE.RepeatWrapping;

    return {
      map: registerTex(map, tracker),
      roughnessMap: registerTex(roughnessMap, tracker)
    };
  }

  /**
   * Precomputes a smooth signed-distance field (in mm, positive inside polygon, 0 outside)
   * over the body's 3D XY bounding box. Reused for both C2 archtop sculpting and
   * contour-following 1024x1024 sunburst textures.
   */
  function buildBodyDistanceField(bodyPts3D, gridW, gridH) {
    if (!bodyPts3D || bodyPts3D.length < 6) return null;
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (let i = 0; i < bodyPts3D.length; i++) {
      const x = bodyPts3D[i][0];
      const y = bodyPts3D[i][1];
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    const spanX = Math.max(1e-5, maxX - minX);
    const spanY = Math.max(1e-5, maxY - minY);
    const raw = new Float32Array(gridW * gridH);
    const pip = window.TPBlueprint2D && window.TPBlueprint2D.pointInPolygon2D;

    function isInside(px, py) {
      if (pip) return pip(px, py, bodyPts3D);
      let inside = false;
      for (let i = 0, j = bodyPts3D.length - 1; i < bodyPts3D.length; j = i++) {
        const xi = bodyPts3D[i][0], yi = bodyPts3D[i][1];
        const xj = bodyPts3D[j][0], yj = bodyPts3D[j][1];
        if (((yi > py) !== (yj > py)) && (px < ((xj - xi) * (py - yi)) / ((yj - yi) || 1e-12) + xi)) {
          inside = !inside;
        }
      }
      return inside;
    }

    let maxDistMm = 1;
    for (let gy = 0; gy < gridH; gy++) {
      const y = minY + (gy / (gridH - 1)) * spanY;
      for (let gx = 0; gx < gridW; gx++) {
        const x = minX + (gx / (gridW - 1)) * spanX;
        if (isInside(x, y)) {
          const dMm = distanceToPolygon2D(x, y, bodyPts3D) / SCALE;
          raw[gy * gridW + gx] = dMm;
          if (dMm > maxDistMm) maxDistMm = dMm;
        }
      }
    }

    // 3 passes of separable Gaussian smoothing [1, 2, 1] / 4 for C2 smoothness across medial axis
    let smooth = new Float32Array(raw);
    const tmp = new Float32Array(gridW * gridH);
    for (let pass = 0; pass < 3; pass++) {
      for (let gy = 0; gy < gridH; gy++) {
        const row = gy * gridW;
        for (let gx = 0; gx < gridW; gx++) {
          const l = gx > 0 ? smooth[row + gx - 1] : smooth[row + gx];
          const c = smooth[row + gx];
          const r = gx < gridW - 1 ? smooth[row + gx + 1] : smooth[row + gx];
          tmp[row + gx] = (l + 2 * c + r) * 0.25;
        }
      }
      for (let gy = 0; gy < gridH; gy++) {
        for (let gx = 0; gx < gridW; gx++) {
          const t = gy > 0 ? tmp[(gy - 1) * gridW + gx] : tmp[gy * gridW + gx];
          const c = tmp[gy * gridW + gx];
          const b = gy < gridH - 1 ? tmp[(gy + 1) * gridW + gx] : tmp[gy * gridW + gx];
          smooth[gy * gridW + gx] = (t + 2 * c + b) * 0.25;
        }
      }
    }

    function sampleField(arr, x3, y3) {
      const fx = clamp((x3 - minX) / spanX, 0, 1) * (gridW - 1);
      const fy = clamp((y3 - minY) / spanY, 0, 1) * (gridH - 1);
      const x0 = Math.floor(fx);
      const y0 = Math.floor(fy);
      const x1 = Math.min(gridW - 1, x0 + 1);
      const y1 = Math.min(gridH - 1, y0 + 1);
      const tx = fx - x0;
      const ty = fy - y0;
      const v00 = arr[y0 * gridW + x0];
      const v10 = arr[y0 * gridW + x1];
      const v01 = arr[y1 * gridW + x0];
      const v11 = arr[y1 * gridW + x1];
      const v0 = v00 + (v10 - v00) * tx;
      const v1 = v01 + (v11 - v01) * tx;
      return v0 + (v1 - v0) * ty;
    }

    return {
      minX, maxX, minY, maxY, spanX, spanY,
      gridW, gridH, raw, smooth, maxDistMm,
      sampleRawMm: (x3, y3) => sampleField(raw, x3, y3),
      sampleSmoothMm: (x3, y3) => sampleField(smooth, x3, y3)
    };
  }

  /**
   * Renders a contour-following burst overlay onto `ctx` (size x size) using the
   * precomputed polygon distance field so the burst hugs horns, cutaways & waist naturally.
   */
  function paintContourBurstOverlay(ctx, size, distField, stops, fallbackCenterU) {
    if (!distField) {
      ctx.save();
      ctx.translate(size * (fallbackCenterU || 0.46), size * 0.50);
      ctx.scale(1.06, 0.94);
      const grad = ctx.createRadialGradient(0, 0, size * 0.06, 0, 0, size * 0.53);
      for (let i = 0; i < stops.length; i++) {
        const st = stops[i];
        grad.addColorStop(clamp(1 - st.t, 0, 1), rgbStr(st.r, st.g, st.b, st.a));
      }
      ctx.fillStyle = grad;
      ctx.fillRect(-size, -size, size * 2, size * 2);
      ctx.restore();
      return;
    }

    // Paint at distance-field resolution then smoothly upscale onto 1024x1024 canvas
    const fw = distField.gridW;
    const fh = distField.gridH;
    const ov = document.createElement('canvas');
    ov.width = fw;
    ov.height = fh;
    const octx = ov.getContext('2d');
    if (!octx) return;
    const img = octx.createImageData(fw, fh);
    const data = img.data;
    const refMax = Math.max(45, Math.min(distField.maxDistMm * 0.78, 96));

    // stops are ordered by t in [0 (outer rim) .. 1 (deep interior)]
    for (let py = 0; py < fh; py++) {
      // Three.js CanvasTexture flipY=true: py=0 is v=1 (maxY / top bass), py=fh-1 is v=0 (minY / bottom treble)
      const gy = fh - 1 - py;
      for (let px = 0; px < fw; px++) {
        const dMm = distField.smooth[gy * fw + px];
        const t = clamp(dMm / refMax, 0, 1);

        let s0 = stops[0];
        let s1 = stops[stops.length - 1];
        for (let k = 0; k < stops.length - 1; k++) {
          if (t >= stops[k].t && t <= stops[k + 1].t) {
            s0 = stops[k];
            s1 = stops[k + 1];
            break;
          }
        }
        const span = Math.max(1e-5, s1.t - s0.t);
        const f = smoothstep((t - s0.t) / span);
        const r = s0.r + (s1.r - s0.r) * f;
        const g = s0.g + (s1.g - s0.g) * f;
        const b = s0.b + (s1.b - s0.b) * f;
        const a = s0.a + (s1.a - s0.a) * f;

        const idx = (py * fw + px) * 4;
        data[idx] = clamp(Math.round(r), 0, 255);
        data[idx + 1] = clamp(Math.round(g), 0, 255);
        data[idx + 2] = clamp(Math.round(b), 0, 255);
        data[idx + 3] = clamp(Math.round(a * 255), 0, 255);
      }
    }
    octx.putImageData(img, 0, 0);

    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(ov, 0, 0, size, size);
    ctx.restore();
  }

  function createElectricBodyTextures(THREE, guitar, dim, bodyColorHex, distField, tracker) {
    const meta = `${(guitar && guitar.colorName) || ''} ${(guitar && guitar.model) || ''} ${(guitar && guitar.bodyShape) || ''}`;
    const bodyWood = String((guitar && guitar.bodyWood) || '').toLowerCase();
    const isBurst = /(sunburst|burst|fade|honey|tea|bourbon)/i.test(meta);
    const isFlame = (isBurst && (dim.bodyThickness >= 49 || /les paul|prs|flame|quilt/i.test(meta))) || /flame|quilt/i.test(meta);
    const isTransparentCherry = !isBurst && /(cherry|wine|mahogany|sg)/i.test(meta) && bodyWood.includes('mahogany');

    const size = isBurst || isFlame ? 1024 : 512;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return { map: null, roughnessMap: null };

    const rng = createRng(hashString((guitar && guitar.id) || bodyColorHex));

    if (isBurst) {
      // Base bright wood undercoat
      ctx.fillStyle = isFlame ? '#E9B75B' : '#EBB44F';
      ctx.fillRect(0, 0, size, size);

      if (isFlame) {
        // High-resolution 1024px bookmatched tiger/flame maple figuring
        for (let half = 0; half < 2; half++) {
          ctx.save();
          ctx.beginPath();
          ctx.rect(0, half === 0 ? 0 : size / 2, size, size / 2);
          ctx.clip();
          const dir = half === 0 ? 1 : -1;
          for (let x = 0; x < size; x += 2) {
            const wave = Math.sin(x * 0.088 + Math.sin(x * 0.017) * 2.1 + half * 0.65);
            const sub = Math.sin(x * 0.19 + half * 1.1) * 0.25;
            const stripe = clamp((wave + sub) * 0.42 + 0.5, 0, 1);
            const shade = stripe > 0.5
              ? `rgba(255, 236, 184, ${(stripe - 0.5) * 0.52})`
              : `rgba(112, 54, 14, ${(0.5 - stripe) * 0.48})`;
            ctx.fillStyle = shade;
            ctx.fillRect(x, half === 0 ? 0 : size / 2, 2.5, size / 2);

            ctx.fillStyle = `rgba(148, 76, 20, ${0.075 * stripe})`;
            ctx.fillRect(x + dir * 0.5, half === 0 ? 0 : size / 2, 1.8, size / 2);
          }
          ctx.restore();
        }
        // Fine horizontal maple grain lines + center bookmatch seam
        for (let i = 0; i < 150; i++) {
          const y = rng() * size;
          ctx.strokeStyle = i % 2 === 0 ? 'rgba(118, 58, 16, 0.15)' : 'rgba(255, 230, 168, 0.14)';
          ctx.lineWidth = 0.9 + rng() * 1.8;
          ctx.beginPath();
          ctx.moveTo(0, y);
          ctx.bezierCurveTo(size * 0.33, y + (rng() - 0.5) * 9, size * 0.66, y + (rng() - 0.5) * 9, size, y);
          ctx.stroke();
        }
        ctx.fillStyle = 'rgba(72, 34, 12, 0.24)';
        ctx.fillRect(0, size / 2 - 1.0, size, 2.0);
      } else {
        // High-res 1024px Alder / Ash flowing longitudinal wood grain for 3-Color Sunburst
        for (let i = 0; i < 180; i++) {
          const y0 = (i / 180) * size;
          const amp = 6 + rng() * 20;
          const freq = 0.004 + rng() * 0.008;
          const phase = rng() * Math.PI * 2;
          ctx.beginPath();
          for (let x = 0; x <= size; x += 24) {
            const yy = y0 + Math.sin(x * freq + phase) * amp + Math.cos(x * freq * 1.8 + phase) * (amp * 0.28);
            if (x === 0) ctx.moveTo(x, yy);
            else ctx.lineTo(x, yy);
          }
          ctx.strokeStyle = i % 3 === 0 ? 'rgba(255, 228, 156, 0.24)' : 'rgba(108, 54, 16, 0.24)';
          ctx.lineWidth = 1.6 + rng() * 4.2;
          ctx.stroke();
        }
        // Ash/Alder fine wood pores
        ctx.fillStyle = 'rgba(92, 46, 14, 0.14)';
        for (let p = 0; p < 600; p++) {
          ctx.fillRect(rng() * size, rng() * size, 8 + rng() * 24, 1.2);
        }
      }

      // Contour-Distance-Field Sunburst (hugs cutaways, horns, waist organically)
      const burstStops = isFlame
        ? [
            { t: 0.00, r: 34, g: 12, b: 8, a: 0.96 },
            { t: 0.16, r: 86, g: 24, b: 10, a: 0.88 },
            { t: 0.36, r: 158, g: 48, b: 14, a: 0.68 },
            { t: 0.60, r: 218, g: 122, b: 32, a: 0.30 },
            { t: 0.85, r: 248, g: 202, b: 96, a: 0.07 },
            { t: 1.00, r: 252, g: 214, b: 112, a: 0.02 }
          ]
        : [
            { t: 0.00, r: 14, g: 10, b: 10, a: 0.99 },
            { t: 0.14, r: 32, g: 14, b: 10, a: 0.95 },
            { t: 0.30, r: 162, g: 34, b: 16, a: 0.78 },
            { t: 0.50, r: 224, g: 116, b: 26, a: 0.40 },
            { t: 0.72, r: 248, g: 196, b: 78, a: 0.10 },
            { t: 1.00, r: 252, g: 212, b: 96, a: 0.02 }
          ];
      paintContourBurstOverlay(ctx, size, distField, burstStops, 0.46);
    } else {
      // Solid, flame-stained, or translucent gloss finish
      const rgb = hexToRgb(bodyColorHex);
      ctx.fillStyle = bodyColorHex;
      ctx.fillRect(0, 0, size, size);

      if (isFlame) {
        // Stained flame / quilt maple top (e.g. Pacifica Indigo Blue Flame Maple, PRS Quilt)
        for (let half = 0; half < 2; half++) {
          ctx.save();
          ctx.beginPath();
          ctx.rect(0, half === 0 ? 0 : size / 2, size, size / 2);
          ctx.clip();
          for (let x = 0; x < size; x += 2) {
            const stripe = Math.sin(x * 0.095 + Math.sin(x * 0.02) * 1.9 + half * 0.8) * 0.5 + 0.5;
            ctx.fillStyle = stripe > 0.5
              ? rgbStr(rgb.r + 58, rgb.g + 58, rgb.b + 58, (stripe - 0.5) * 0.40)
              : rgbStr(rgb.r * 0.45, rgb.g * 0.45, rgb.b * 0.48, (0.5 - stripe) * 0.44);
            ctx.fillRect(x, half === 0 ? 0 : size / 2, 2.5, size / 2);
          }
          ctx.restore();
        }
        // Subtle perimeter vignette following body contour
        paintContourBurstOverlay(ctx, size, distField, [
          { t: 0.00, r: Math.round(rgb.r * 0.25), g: Math.round(rgb.g * 0.25), b: Math.round(rgb.b * 0.30), a: 0.72 },
          { t: 0.24, r: Math.round(rgb.r * 0.45), g: Math.round(rgb.g * 0.45), b: Math.round(rgb.b * 0.50), a: 0.28 },
          { t: 0.55, r: rgb.r, g: rgb.g, b: rgb.b, a: 0.0 },
          { t: 1.00, r: rgb.r, g: rgb.g, b: rgb.b, a: 0.0 }
        ], 0.48);
      } else if (isTransparentCherry) {
        // Translucent Heritage Cherry over mahogany grain (SG)
        for (let i = 0; i < 130; i++) {
          const y0 = (i / 130) * size;
          ctx.beginPath();
          const amp = 2 + rng() * 5;
          const phase = rng() * Math.PI * 2;
          for (let x = 0; x <= size; x += 20) {
            const yy = y0 + Math.sin(x * 0.014 + phase) * amp;
            if (x === 0) ctx.moveTo(x, yy);
            else ctx.lineTo(x, yy);
          }
          ctx.strokeStyle = i % 2 === 0
            ? rgbStr(rgb.r * 0.52, rgb.g * 0.42, rgb.b * 0.46, 0.34)
            : rgbStr(rgb.r * 1.28, rgb.g * 1.15, rgb.b * 1.10, 0.18);
          ctx.lineWidth = 1.0 + rng() * 2.5;
          ctx.stroke();
        }
      } else {
        // Fine metallic/lacquer micro-depth variation for solid finishes
        const sheen = ctx.createRadialGradient(size * 0.45, size * 0.48, size * 0.05, size * 0.48, size * 0.50, size * 0.62);
        sheen.addColorStop(0, rgbStr(rgb.r + 18, rgb.g + 18, rgb.b + 16, 0.24));
        sheen.addColorStop(0.7, rgbStr(rgb.r, rgb.g, rgb.b, 0.0));
        sheen.addColorStop(1, rgbStr(rgb.r * 0.72, rgb.g * 0.72, rgb.b * 0.74, 0.36));
        ctx.fillStyle = sheen;
        ctx.fillRect(0, 0, size, size);

        for (let i = 0; i < 65; i++) {
          const y = rng() * size;
          ctx.fillStyle = rgbStr(rgb.r * 0.85, rgb.g * 0.85, rgb.b * 0.85, 0.08);
          ctx.fillRect(0, y, size, 1.5 + rng() * 2);
        }
      }
    }

    const map = new THREE.CanvasTexture(canvas);
    map.colorSpace = THREE.SRGBColorSpace;
    map.needsUpdate = true;
    const roughnessMap = createClearcoatRoughnessMap(
      THREE,
      isBurst || isTransparentCherry ? 0.18 : 0.21,
      0.08,
      hashString((guitar && guitar.id) || 'elec') + 77,
      tracker
    );
    return { map: registerTex(map, tracker), roughnessMap };
  }

  /**
   * Dedicated electric guitar back finish texture:
   * - Carved-top / Mahogany-back (Les Paul, PRS, SG): deep transparent mahogany grain
   * - Sunburst Alder/Ash (Strat, Superstrat): contour-following sunburst back
   * - Solid finish: matching solid color with warm lacquer depth
   */
  function createElectricBackTextures(THREE, guitar, dim, bodyColorHex, isCarvedTop, distField, tracker) {
    const meta = `${(guitar && guitar.colorName) || ''} ${(guitar && guitar.model) || ''} ${(guitar && guitar.bodyShape) || ''}`;
    const bodyWood = String((guitar && guitar.bodyWood) || '').toLowerCase();
    const isBurst = /(sunburst|burst|fade|honey|tea|bourbon)/i.test(meta);
    const isMahoganyBack = isCarvedTop || (bodyWood.includes('mahogany') && /(gibson|prs|les paul|sg|eclipse|ec-?1000)/i.test(`${(guitar && guitar.brand) || ''} ${meta}`));

    if (isMahoganyBack) {
      const size = 512;
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext('2d');
      if (!ctx) return { map: null, roughnessMap: null, sideColor: '#3E1610' };
      const rng = createRng(hashString((guitar && guitar.id) || 'back-mah') + 303);

      // Deep cherry/dark brown transparent mahogany back (classic Gibson Les Paul / PRS style)
      const isDarkBlack = /^#1[0-9a-f]/i.test(bodyColorHex) || /black/i.test(meta);
      ctx.fillStyle = isDarkBlack ? '#17181E' : '#4E1A12';
      ctx.fillRect(0, 0, size, size);

      if (!isDarkBlack) {
        for (let i = 0; i < 140; i++) {
          const y0 = (i / 140) * size;
          const amp = 2 + rng() * 6;
          const phase = rng() * Math.PI * 2;
          ctx.beginPath();
          for (let x = 0; x <= size; x += 20) {
            const yy = y0 + Math.sin(x * 0.012 + phase) * amp;
            if (x === 0) ctx.moveTo(x, yy);
            else ctx.lineTo(x, yy);
          }
          ctx.strokeStyle = i % 3 === 0 ? 'rgba(136, 52, 30, 0.28)' : 'rgba(34, 10, 6, 0.34)';
          ctx.lineWidth = 1.0 + rng() * 2.8;
          ctx.stroke();
        }
        // Mahogany open pores
        ctx.fillStyle = 'rgba(26, 8, 5, 0.30)';
        for (let p = 0; p < 550; p++) {
          ctx.fillRect(rng() * size, rng() * size, 5 + rng() * 16, 1.0);
        }
        // Subtle dark edge shading around contour
        paintContourBurstOverlay(ctx, size, distField, [
          { t: 0.00, r: 24, g: 8, b: 5, a: 0.62 },
          { t: 0.22, r: 44, g: 14, b: 9, a: 0.22 },
          { t: 0.55, r: 78, g: 26, b: 18, a: 0.0 },
          { t: 1.00, r: 78, g: 26, b: 18, a: 0.0 }
        ], 0.48);
      }

      const map = new THREE.CanvasTexture(canvas);
      map.colorSpace = THREE.SRGBColorSpace;
      map.needsUpdate = true;
      const roughnessMap = createClearcoatRoughnessMap(THREE, 0.20, 0.08, hashString((guitar && guitar.id) || 'bk') + 91, tracker);
      return { map: registerTex(map, tracker), roughnessMap, sideColor: isDarkBlack ? '#17181E' : '#3C140E' };
    }

    if (isBurst) {
      // Sunburst back (Strat / Superstrat) with contour-following burst + alder grain
      const tex = createElectricBodyTextures(THREE, guitar, { ...dim, bodyThickness: 44 }, bodyColorHex, distField, tracker);
      return { map: tex.map, roughnessMap: tex.roughnessMap, sideColor: '#160D0B' };
    }

    return { map: null, roughnessMap: null, sideColor: bodyColorHex };
  }

  function createAcousticTopTextures(THREE, guitar, darkAcoustic, distField, tracker) {
    const size = 1024;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return { map: null, roughnessMap: null };

    const meta = `${(guitar && guitar.colorName) || ''} ${(guitar && guitar.model) || ''}`;
    const isVintageBurst = !darkAcoustic && /(burst|tangerine|sunburst|vintage|j-45|j45)/i.test(meta);
    const rng = createRng(hashString((guitar && guitar.id) || 'acoustic') + 19);

    // 1. Base Sitka Spruce soundboard color
    ctx.fillStyle = darkAcoustic ? '#1E222A' : '#E4B675';
    ctx.fillRect(0, 0, size, size);

    // 2. Bookmatched straight spruce grain lines (mirrored symmetrically across center Y = size/2)
    const halfLines = 150;
    for (let i = 1; i <= halfLines; i++) {
      const offset = (i / halfLines) * (size / 2);
      const jitter = (rng() - 0.5) * 2.2;
      const alpha = darkAcoustic ? (0.09 + rng() * 0.16) : (0.14 + rng() * 0.28);
      const lw = 0.9 + rng() * 1.9;
      const stroke = darkAcoustic
        ? (i % 3 === 0 ? `rgba(72, 82, 98, ${alpha})` : `rgba(8, 10, 14, ${alpha})`)
        : (i % 3 === 0 ? `rgba(255, 234, 190, ${alpha * 0.78})` : `rgba(142, 88, 38, ${alpha})`);

      ctx.strokeStyle = stroke;
      ctx.lineWidth = lw;
      [size / 2 - offset + jitter, size / 2 + offset - jitter].forEach((yy) => {
        ctx.beginPath();
        ctx.moveTo(0, yy);
        ctx.lineTo(size, yy + (rng() - 0.5) * 1.2);
        ctx.stroke();
      });
    }

    // 3. Quartersawn spruce medullary rays ("silking")
    if (!darkAcoustic) {
      for (let r = 0; r < 280; r++) {
        const x = rng() * size;
        const y = rng() * size;
        const len = 18 + rng() * 64;
        ctx.fillStyle = 'rgba(255, 242, 210, 0.09)';
        ctx.fillRect(x, y, 2.0, len);
      }
    }

    // 4. Bookmatch center seam line along centerline (v = 0.5)
    ctx.fillStyle = darkAcoustic ? 'rgba(255,255,255,0.08)' : 'rgba(116, 68, 28, 0.28)';
    ctx.fillRect(0, size / 2 - 1.2, size, 2.4);

    // 5. Optional Vintage / Tangerine Sunburst following real acoustic body contour (Gibson J-45)
    if (isVintageBurst) {
      paintContourBurstOverlay(ctx, size, distField, [
        { t: 0.00, r: 22, g: 10, b: 7, a: 0.98 },
        { t: 0.16, r: 54, g: 18, b: 9, a: 0.90 },
        { t: 0.36, r: 142, g: 44, b: 14, a: 0.72 },
        { t: 0.60, r: 218, g: 116, b: 32, a: 0.34 },
        { t: 0.85, r: 248, g: 192, b: 92, a: 0.10 },
        { t: 1.00, r: 252, g: 204, b: 106, a: 0.02 }
      ], 0.44);
    }

    const map = new THREE.CanvasTexture(canvas);
    map.colorSpace = THREE.SRGBColorSpace;
    map.needsUpdate = true;
    const roughnessMap = createClearcoatRoughnessMap(
      THREE,
      darkAcoustic ? 0.36 : 0.28,
      0.10,
      hashString((guitar && guitar.id) || 'ac-top') + 31,
      tracker
    );
    return { map: registerTex(map, tracker), roughnessMap };
  }

  function createAcousticLabelTexture(THREE, guitar, tracker) {
    const w = 256;
    const h = 160;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    // Aged vintage cream parchment label
    const bg = ctx.createRadialGradient(w * 0.5, h * 0.5, 10, w * 0.5, h * 0.5, w * 0.65);
    bg.addColorStop(0, '#F5E8C8');
    bg.addColorStop(0.75, '#E4CFA1');
    bg.addColorStop(1, '#CBB07C');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    // Double vintage ornamental border
    ctx.strokeStyle = '#5B3A1E';
    ctx.lineWidth = 3;
    ctx.strokeRect(10, 10, w - 20, h - 20);
    ctx.lineWidth = 1.2;
    ctx.strokeRect(16, 16, w - 32, h - 32);

    const brand = String((guitar && guitar.brand) || 'ACOUSTIC').toUpperCase().slice(0, 18);
    const model = String((guitar && guitar.model) || 'CUSTOM').slice(0, 24);
    ctx.fillStyle = '#3B2312';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 26px Georgia, serif';
    ctx.fillText(brand, w / 2, h * 0.36);

    ctx.strokeStyle = 'rgba(91, 58, 30, 0.55)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(42, h * 0.52);
    ctx.lineTo(w - 42, h * 0.52);
    ctx.stroke();

    ctx.font = '600 13px Georgia, serif';
    ctx.fillStyle = '#4B2E19';
    ctx.fillText(model, w / 2, h * 0.66);

    ctx.font = '10px ui-monospace, monospace';
    ctx.fillStyle = '#6E4B2E';
    ctx.fillText('HANDCRAFTED SOUNDHOLE SPEC', w / 2, h * 0.82);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return registerTex(tex, tracker);
  }

  function createTortoiseshellTexture(THREE, seed, tracker) {
    const size = 512;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    const rng = createRng(seed);

    ctx.fillStyle = '#1E0A05';
    ctx.fillRect(0, 0, size, size);

    const colors = [
      'rgba(142, 34, 14, 0.74)',
      'rgba(192, 70, 18, 0.66)',
      'rgba(228, 122, 34, 0.54)',
      'rgba(92, 18, 10, 0.78)',
      'rgba(248, 168, 66, 0.40)',
      'rgba(26, 8, 5, 0.82)'
    ];
    for (let i = 0; i < 320; i++) {
      const cx = rng() * size;
      const cy = rng() * size;
      const rx = 8 + rng() * 32;
      const ry = 6 + rng() * 22;
      const rot = rng() * Math.PI;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(rot);
      ctx.beginPath();
      ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
      ctx.fillStyle = colors[i % colors.length];
      ctx.fill();
      ctx.restore();
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.needsUpdate = true;
    return registerTex(tex, tracker);
  }

  /**
   * High-resolution (256x256) knob top cap texture with engraved VOLUME/TONE lettering:
   * - 'bell': Strat/Jazzmaster vintage cream cap with engraved VOLUME or TONE
   * - 'top-hat': Gibson/PRS brushed gold or silver reflector insert cap with VOLUME or TONE
   * - 'knurled-dome': Brushed chrome/dark metal dome cap with indicator dot
   */
  function createKnobCapTexture(THREE, style, label, goldTone, tracker) {
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    const c = size / 2;
    const text = String(label || 'VOLUME').toUpperCase();

    if (style === 'top-hat') {
      // Gibson/PRS brushed gold or silver reflector insert cap
      const g = ctx.createRadialGradient(c - 18, c - 18, 6, c, c, c);
      if (goldTone) {
        g.addColorStop(0.0, '#FFF7D6');
        g.addColorStop(0.45, '#E4BE64');
        g.addColorStop(0.82, '#B68932');
        g.addColorStop(1.0, '#5B3E12');
      } else {
        g.addColorStop(0.0, '#FFFFFF');
        g.addColorStop(0.48, '#D8DEE6');
        g.addColorStop(0.84, '#9BA3AF');
        g.addColorStop(1.0, '#334155');
      }
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, size, size);

      // Fine concentric brushed metal lathe rings
      for (let r = 10; r < c * 0.94; r += 3.5) {
        ctx.strokeStyle = r % 7 === 0 ? 'rgba(255,255,255,0.16)' : 'rgba(20,16,12,0.08)';
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.arc(c, c, r, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.strokeStyle = 'rgba(30, 24, 16, 0.55)';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(c, c, c * 0.86, 0, Math.PI * 2);
      ctx.stroke();

      // Engraved VOLUME / TONE lettering across reflector insert
      ctx.fillStyle = '#181412';
      ctx.font = 'bold 34px "Helvetica Neue", Arial, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, c, c + 1);
    } else if (style === 'knurled-dome') {
      // Brushed metal dome cap with concentric sheen + pointer dot
      const g = ctx.createRadialGradient(c - 16, c - 16, 4, c, c, c);
      if (goldTone) {
        g.addColorStop(0, '#FFF5CC');
        g.addColorStop(0.65, '#D4A84B');
        g.addColorStop(1, '#6E4E16');
      } else {
        g.addColorStop(0, '#F8FAFC');
        g.addColorStop(0.65, '#CBD5E1');
        g.addColorStop(1, '#475569');
      }
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, size, size);
      for (let r = 12; r < c * 0.95; r += 4) {
        ctx.strokeStyle = 'rgba(255,255,255,0.15)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(c, c, r, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.fillStyle = '#0F172A';
      ctx.beginPath();
      ctx.arc(c + c * 0.52, c, 9, 0, Math.PI * 2);
      ctx.fill();
    } else {
      // Strat / Jazzmaster vintage bell knob top cap with engraved VOLUME / TONE
      const bg = ctx.createRadialGradient(c - 12, c - 12, 8, c, c, c);
      bg.addColorStop(0, '#F6F0DF');
      bg.addColorStop(0.8, '#E7DCC2');
      bg.addColorStop(1, '#CFC0A0');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, size, size);

      ctx.strokeStyle = 'rgba(87, 76, 60, 0.58)';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(c, c, c * 0.88, 0, Math.PI * 2);
      ctx.stroke();

      ctx.strokeStyle = 'rgba(120, 108, 88, 0.35)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(c, c, c * 0.72, 0, Math.PI * 2);
      ctx.stroke();

      ctx.fillStyle = '#3B3429';
      ctx.font = 'bold 34px "Helvetica Neue", Arial, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, c, c + 1);
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return registerTex(tex, tracker);
  }

  /**
   * Skirt number ring texture (0..10 or 1..10) for Top-Hat / Bell knob skirts.
   */
  function createKnobSkirtDialTexture(THREE, style, isDarkBody, tracker) {
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    const c = size / 2;
    if (style === 'top-hat') {
      ctx.fillStyle = isDarkBody ? '#171920' : '#42220C';
      ctx.fillRect(0, 0, size, size);
      // Translucent amber/smoked skirt gradient
      const rg = ctx.createRadialGradient(c, c, c * 0.52, c, c, c);
      if (isDarkBody) {
        rg.addColorStop(0, '#111318');
        rg.addColorStop(0.75, '#1F2430');
        rg.addColorStop(1, '#0B0D12');
      } else {
        rg.addColorStop(0, '#3B1C08');
        rg.addColorStop(0.68, '#9A4D16');
        rg.addColorStop(0.92, '#C87624');
        rg.addColorStop(1, '#5A2A0B');
      }
      ctx.fillStyle = rg;
      ctx.fillRect(0, 0, size, size);
    } else {
      ctx.fillStyle = '#EAE0C6';
      ctx.fillRect(0, 0, size, size);
    }

    const numColor = style === 'top-hat' ? '#F8E7B9' : '#3C342A';
    ctx.fillStyle = numColor;
    ctx.strokeStyle = numColor;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 17px "Helvetica Neue", Arial, sans-serif';

    const count = 11; // 0..10
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2 - Math.PI / 2;
      const rx = c + Math.cos(a) * (c * 0.80);
      const ry = c + Math.sin(a) * (c * 0.80);
      ctx.save();
      ctx.translate(rx, ry);
      ctx.rotate(a + Math.PI / 2);
      ctx.fillText(String(i), 0, 0);
      ctx.restore();

      // Tick mark between numbers
      const ta = ((i + 0.5) / count) * Math.PI * 2 - Math.PI / 2;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(c + Math.cos(ta) * c * 0.72, c + Math.sin(ta) * c * 0.72);
      ctx.lineTo(c + Math.cos(ta) * c * 0.90, c + Math.sin(ta) * c * 0.90);
      ctx.stroke();
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return registerTex(tex, tracker);
  }

  /**
   * Cross-hatch diamond knurled metal texture (map + bumpMap + roughnessMap)
   * for Telecaster / Jackson / Ibanez / Charvel knurled dome knobs.
   */
  function createKnurledMetalTextures(THREE, isDark, tracker) {
    const w = 256;
    const h = 128;
    const cCanvas = document.createElement('canvas');
    cCanvas.width = w; cCanvas.height = h;
    const cCtx = cCanvas.getContext('2d');

    const bCanvas = document.createElement('canvas');
    bCanvas.width = w; bCanvas.height = h;
    const bCtx = bCanvas.getContext('2d');

    const rCanvas = document.createElement('canvas');
    rCanvas.width = w; rCanvas.height = h;
    const rCtx = rCanvas.getContext('2d');
    if (!cCtx || !bCtx || !rCtx) return { map: null, bumpMap: null, roughnessMap: null };

    // Base metal tone
    cCtx.fillStyle = isDark ? '#272C36' : '#CBD5E1';
    cCtx.fillRect(0, 0, w, h);
    bCtx.fillStyle = '#707070';
    bCtx.fillRect(0, 0, w, h);
    rCtx.fillStyle = '#484848';
    rCtx.fillRect(0, 0, w, h);

    // Draw crisp 45-degree cross-hatched diamond pyramids (leaving smooth top & bottom bevel bands)
    const bandTop = 18;
    const bandBot = h - 18;
    const pitch = 10;

    cCtx.save();
    bCtx.save();
    rCtx.save();
    [cCtx, bCtx, rCtx].forEach((ctx) => {
      ctx.beginPath();
      ctx.rect(0, bandTop, w, bandBot - bandTop);
      ctx.clip();
    });

    for (let x = -h; x < w + h; x += pitch) {
      // Grooves
      cCtx.strokeStyle = isDark ? '#0E1117' : '#64748B';
      cCtx.lineWidth = 2.6;
      cCtx.beginPath(); cCtx.moveTo(x, bandTop); cCtx.lineTo(x + (bandBot - bandTop), bandBot); cCtx.stroke();
      cCtx.beginPath(); cCtx.moveTo(x + (bandBot - bandTop), bandTop); cCtx.lineTo(x, bandBot); cCtx.stroke();

      // Diamond specular peak highlight
      cCtx.strokeStyle = isDark ? '#475569' : '#F8FAFC';
      cCtx.lineWidth = 1.2;
      cCtx.beginPath(); cCtx.moveTo(x + pitch * 0.5, bandTop); cCtx.lineTo(x + pitch * 0.5 + (bandBot - bandTop), bandBot); cCtx.stroke();

      // Bump grooves (dark = recessed)
      bCtx.strokeStyle = '#181818';
      bCtx.lineWidth = 3.0;
      bCtx.beginPath(); bCtx.moveTo(x, bandTop); bCtx.lineTo(x + (bandBot - bandTop), bandBot); bCtx.stroke();
      bCtx.beginPath(); bCtx.moveTo(x + (bandBot - bandTop), bandTop); bCtx.lineTo(x, bandBot); bCtx.stroke();

      bCtx.strokeStyle = '#F0F0F0';
      bCtx.lineWidth = 1.4;
      bCtx.beginPath(); bCtx.moveTo(x + pitch * 0.5, bandTop); bCtx.lineTo(x + pitch * 0.5 + (bandBot - bandTop), bandBot); bCtx.stroke();

      // Rougher inside grooves
      rCtx.strokeStyle = '#B8B8B8';
      rCtx.lineWidth = 2.8;
      rCtx.beginPath(); rCtx.moveTo(x, bandTop); rCtx.lineTo(x + (bandBot - bandTop), bandBot); rCtx.stroke();
      rCtx.beginPath(); rCtx.moveTo(x + (bandBot - bandTop), bandTop); rCtx.lineTo(x, bandBot); rCtx.stroke();
    }
    cCtx.restore();
    bCtx.restore();
    rCtx.restore();

    const map = new THREE.CanvasTexture(cCanvas);
    map.colorSpace = THREE.SRGBColorSpace;
    map.wrapS = THREE.RepeatWrapping;
    map.wrapT = THREE.ClampToEdgeWrapping;
    map.repeat.set(2, 1);

    const bumpMap = new THREE.CanvasTexture(bCanvas);
    bumpMap.wrapS = THREE.RepeatWrapping;
    bumpMap.wrapT = THREE.ClampToEdgeWrapping;
    bumpMap.repeat.set(2, 1);

    const roughnessMap = new THREE.CanvasTexture(rCanvas);
    roughnessMap.wrapS = THREE.RepeatWrapping;
    roughnessMap.wrapT = THREE.ClampToEdgeWrapping;
    roughnessMap.repeat.set(2, 1);

    return {
      map: registerTex(map, tracker),
      bumpMap: registerTex(bumpMap, tracker),
      roughnessMap: registerTex(roughnessMap, tracker)
    };
  }

  /**
   * Gibson 3-Way Toggle Switch "RHYTHM / TREBLE" Poker Chip ring texture.
   */
  function createPokerChipTexture(THREE, isBlack, tracker) {
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    const c = size / 2;
    ctx.fillStyle = isBlack ? '#171920' : '#EFE2C6';
    ctx.fillRect(0, 0, size, size);

    // Subtle molded edge ring
    ctx.strokeStyle = isBlack ? 'rgba(255,255,255,0.22)' : 'rgba(92, 72, 46, 0.35)';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.arc(c, c, c * 0.94, 0, Math.PI * 2);
    ctx.stroke();

    // Inner mounting hole shading
    ctx.fillStyle = '#0D0E12';
    ctx.beginPath();
    ctx.arc(c, c, c * 0.34, 0, Math.PI * 2);
    ctx.fill();

    // Curved / arched RHYTHM (top) and TREBLE (bottom) gold/dark hot-stamped lettering
    ctx.fillStyle = isBlack ? '#E5C370' : '#7A541C';
    ctx.font = 'bold 26px "Helvetica Neue", Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    function drawArcText(str, radius, startAngle, stepAngle, flipBottom) {
      for (let i = 0; i < str.length; i++) {
        const a = startAngle + i * stepAngle;
        ctx.save();
        ctx.translate(c + Math.cos(a) * radius, c + Math.sin(a) * radius);
        ctx.rotate(a + (flipBottom ? -Math.PI / 2 : Math.PI / 2));
        ctx.fillText(str[i], 0, 0);
        ctx.restore();
      }
    }
    const rText = c * 0.67;
    drawArcText('RHYTHM', rText, -Math.PI / 2 - 0.68, 0.27, false);
    drawArcText('TREBLE', rText, Math.PI / 2 + 0.68, -0.27, true);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return registerTex(tex, tracker);
  }

  /* ---- SVG Path Parser -> THREE.Shape[] ---- */
  function parseSvgPathTokens(d) {
    const tokens = [];
    const re = /([MmLlHhVvCcSsQqTtAaZz])|([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)/g;
    let m;
    while ((m = re.exec(d)) !== null) {
      if (m[1]) tokens.push({ type: 'cmd', value: m[1] });
      else tokens.push({ type: 'num', value: parseFloat(m[2]) });
    }
    return tokens;
  }

  function sampleSvgArc(x1, y1, rx, ry, xAxisRotDeg, largeArcFlag, sweepFlag, x2, y2) {
    const pts = [];
    rx = Math.abs(rx);
    ry = Math.abs(ry);
    if (rx < 1e-6 || ry < 1e-6 || (Math.abs(x1 - x2) < 1e-6 && Math.abs(y1 - y2) < 1e-6)) {
      pts.push([x2, y2]);
      return pts;
    }
    const phi = (xAxisRotDeg * Math.PI) / 180;
    const cosPhi = Math.cos(phi);
    const sinPhi = Math.sin(phi);
    const dx2 = (x1 - x2) / 2;
    const dy2 = (y1 - y2) / 2;
    const x1p = cosPhi * dx2 + sinPhi * dy2;
    const y1p = -sinPhi * dx2 + cosPhi * dy2;

    const lambda = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
    if (lambda > 1) {
      const s = Math.sqrt(lambda);
      rx *= s;
      ry *= s;
    }
    const rx2 = rx * rx;
    const ry2 = ry * ry;
    const x1p2 = x1p * x1p;
    const y1p2 = y1p * y1p;

    const sign = largeArcFlag === sweepFlag ? -1 : 1;
    const numTerm = Math.max(0, rx2 * ry2 - rx2 * y1p2 - ry2 * x1p2);
    const denTerm = rx2 * y1p2 + ry2 * x1p2 || 1e-9;
    const coef = sign * Math.sqrt(numTerm / denTerm);
    const cxp = (coef * rx * y1p) / ry;
    const cyp = (-coef * ry * x1p) / rx;

    const cx = cosPhi * cxp - sinPhi * cyp + (x1 + x2) / 2;
    const cy = sinPhi * cxp + cosPhi * cyp + (y1 + y2) / 2;

    function vecAngle(ux, uy, vx, vy) {
      const dot = ux * vx + uy * vy;
      const len = Math.sqrt(ux * ux + uy * uy) * Math.sqrt(vx * vx + vy * vy) || 1;
      let a = Math.acos(clamp(dot / len, -1, 1));
      if (ux * vy - uy * vx < 0) a = -a;
      return a;
    }

    const theta1 = vecAngle(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
    let dTheta = vecAngle((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry);
    if (!sweepFlag && dTheta > 0) dTheta -= Math.PI * 2;
    if (sweepFlag && dTheta < 0) dTheta += Math.PI * 2;

    const steps = Math.max(6, Math.ceil(Math.abs(dTheta) / (Math.PI / 12)));
    for (let i = 1; i <= steps; i++) {
      const t = theta1 + (dTheta * i) / steps;
      const ct = Math.cos(t);
      const st = Math.sin(t);
      const px = cx + cosPhi * rx * ct - sinPhi * ry * st;
      const py = cy + sinPhi * rx * ct + cosPhi * ry * st;
      pts.push([px, py]);
    }
    return pts;
  }

  function svgPathToThreeShapes(THREE, pathStr, dim, offset3DX, offset3DY) {
    if (typeof pathStr !== 'string' || !pathStr.trim()) return [];
    const ox = offset3DX || 0;
    const oy = offset3DY || 0;
    const tokens = parseSvgPathTokens(pathStr);
    const shapes = [];
    let shape = null;
    let i = 0;
    let cmd = '';
    let cx = 0;
    let cy = 0;
    let startX = 0;
    let startY = 0;
    let lastCtrlX = 0;
    let lastCtrlY = 0;
    let prevCmd = '';

    function readNum() {
      return i < tokens.length && tokens[i].type === 'num' ? tokens[i++].value : NaN;
    }
    function hasNum() {
      return i < tokens.length && tokens[i].type === 'num';
    }
    function pt(x, y) {
      return [to3DX(x, dim) - ox, to3DY(y, dim) - oy];
    }

    while (i < tokens.length) {
      if (tokens[i].type === 'cmd') {
        cmd = tokens[i++].value;
      } else if (!cmd) {
        i++;
        continue;
      }

      if (cmd === 'Z' || cmd === 'z') {
        if (shape) {
          shape.closePath();
          cx = startX;
          cy = startY;
        }
        prevCmd = cmd;
        cmd = '';
        continue;
      }

      if (cmd === 'M' || cmd === 'm') {
        const x = readNum();
        const y = readNum();
        if (!Number.isFinite(x) || !Number.isFinite(y)) break;
        const nx = cmd === 'm' ? cx + x : x;
        const ny = cmd === 'm' ? cy + y : y;
        shape = new THREE.Shape();
        const [sx, sy] = pt(nx, ny);
        shape.moveTo(sx, sy);
        shapes.push(shape);
        cx = startX = nx;
        cy = startY = ny;
        prevCmd = cmd;
        cmd = cmd === 'm' ? 'l' : 'L';
        continue;
      }

      if (!shape) {
        shape = new THREE.Shape();
        const [sx, sy] = pt(cx, cy);
        shape.moveTo(sx, sy);
        shapes.push(shape);
      }

      if (cmd === 'L' || cmd === 'l') {
        if (!hasNum()) { cmd = ''; continue; }
        const x = readNum();
        const y = readNum();
        if (!Number.isFinite(x) || !Number.isFinite(y)) break;
        const nx = cmd === 'l' ? cx + x : x;
        const ny = cmd === 'l' ? cy + y : y;
        const [sx, sy] = pt(nx, ny);
        shape.lineTo(sx, sy);
        cx = nx;
        cy = ny;
        prevCmd = cmd;
      } else if (cmd === 'H' || cmd === 'h') {
        if (!hasNum()) { cmd = ''; continue; }
        const x = readNum();
        if (!Number.isFinite(x)) break;
        const nx = cmd === 'h' ? cx + x : x;
        const [sx, sy] = pt(nx, cy);
        shape.lineTo(sx, sy);
        cx = nx;
        prevCmd = cmd;
      } else if (cmd === 'V' || cmd === 'v') {
        if (!hasNum()) { cmd = ''; continue; }
        const y = readNum();
        if (!Number.isFinite(y)) break;
        const ny = cmd === 'v' ? cy + y : y;
        const [sx, sy] = pt(cx, ny);
        shape.lineTo(sx, sy);
        cy = ny;
        prevCmd = cmd;
      } else if (cmd === 'C' || cmd === 'c') {
        if (!hasNum()) { cmd = ''; continue; }
        const x1 = readNum();
        const y1 = readNum();
        const x2 = readNum();
        const y2 = readNum();
        const x = readNum();
        const y = readNum();
        if (!Number.isFinite(y)) break;
        const rel = cmd === 'c';
        const ax1 = rel ? cx + x1 : x1;
        const ay1 = rel ? cy + y1 : y1;
        const ax2 = rel ? cx + x2 : x2;
        const ay2 = rel ? cy + y2 : y2;
        const ax = rel ? cx + x : x;
        const ay = rel ? cy + y : y;
        const [p1x, p1y] = pt(ax1, ay1);
        const [p2x, p2y] = pt(ax2, ay2);
        const [px, py] = pt(ax, ay);
        shape.bezierCurveTo(p1x, p1y, p2x, p2y, px, py);
        lastCtrlX = ax2;
        lastCtrlY = ay2;
        cx = ax;
        cy = ay;
        prevCmd = cmd;
      } else if (cmd === 'S' || cmd === 's') {
        if (!hasNum()) { cmd = ''; continue; }
        const x2 = readNum();
        const y2 = readNum();
        const x = readNum();
        const y = readNum();
        if (!Number.isFinite(y)) break;
        const rel = cmd === 's';
        const isCubicPrev = 'CcSs'.includes(prevCmd);
        const ax1 = isCubicPrev ? 2 * cx - lastCtrlX : cx;
        const ay1 = isCubicPrev ? 2 * cy - lastCtrlY : cy;
        const ax2 = rel ? cx + x2 : x2;
        const ay2 = rel ? cy + y2 : y2;
        const ax = rel ? cx + x : x;
        const ay = rel ? cy + y : y;
        const [p1x, p1y] = pt(ax1, ay1);
        const [p2x, p2y] = pt(ax2, ay2);
        const [px, py] = pt(ax, ay);
        shape.bezierCurveTo(p1x, p1y, p2x, p2y, px, py);
        lastCtrlX = ax2;
        lastCtrlY = ay2;
        cx = ax;
        cy = ay;
        prevCmd = cmd;
      } else if (cmd === 'Q' || cmd === 'q') {
        if (!hasNum()) { cmd = ''; continue; }
        const x1 = readNum();
        const y1 = readNum();
        const x = readNum();
        const y = readNum();
        if (!Number.isFinite(y)) break;
        const rel = cmd === 'q';
        const ax1 = rel ? cx + x1 : x1;
        const ay1 = rel ? cy + y1 : y1;
        const ax = rel ? cx + x : x;
        const ay = rel ? cy + y : y;
        const [p1x, p1y] = pt(ax1, ay1);
        const [px, py] = pt(ax, ay);
        shape.quadraticCurveTo(p1x, p1y, px, py);
        lastCtrlX = ax1;
        lastCtrlY = ay1;
        cx = ax;
        cy = ay;
        prevCmd = cmd;
      } else if (cmd === 'T' || cmd === 't') {
        if (!hasNum()) { cmd = ''; continue; }
        const x = readNum();
        const y = readNum();
        if (!Number.isFinite(y)) break;
        const rel = cmd === 't';
        const isQuadPrev = 'QqTt'.includes(prevCmd);
        const ax1 = isQuadPrev ? 2 * cx - lastCtrlX : cx;
        const ay1 = isQuadPrev ? 2 * cy - lastCtrlY : cy;
        const ax = rel ? cx + x : x;
        const ay = rel ? cy + y : y;
        const [p1x, p1y] = pt(ax1, ay1);
        const [px, py] = pt(ax, ay);
        shape.quadraticCurveTo(p1x, p1y, px, py);
        lastCtrlX = ax1;
        lastCtrlY = ay1;
        cx = ax;
        cy = ay;
        prevCmd = cmd;
      } else if (cmd === 'A' || cmd === 'a') {
        if (!hasNum()) { cmd = ''; continue; }
        const rx = readNum();
        const ry = readNum();
        const rot = readNum();
        const largeArc = readNum();
        const sweep = readNum();
        const x = readNum();
        const y = readNum();
        if (!Number.isFinite(y)) break;
        const rel = cmd === 'a';
        const ax = rel ? cx + x : x;
        const ay = rel ? cy + y : y;
        const arcPts = sampleSvgArc(cx, cy, rx, ry, rot, Boolean(largeArc), Boolean(sweep), ax, ay);
        for (let k = 0; k < arcPts.length; k++) {
          const [px, py] = pt(arcPts[k][0], arcPts[k][1]);
          shape.lineTo(px, py);
        }
        cx = ax;
        cy = ay;
        prevCmd = cmd;
      } else {
        cmd = '';
      }
    }

    return shapes.filter((s) => s.curves && s.curves.length >= 2);
  }

  /* ---- Isotropic Constrained Delaunay + Watertight Sculpted Body / Pickguard Builders ---- */

  function pointInPolygonLocal(px, py, poly) {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const xi = poly[i][0], yi = poly[i][1];
      const xj = poly[j][0], yj = poly[j][1];
      if (((yi > py) !== (yj > py)) && (px < ((xj - xi) * (py - yi)) / ((yj - yi) || 1e-12) + xi)) {
        inside = !inside;
      }
    }
    return inside;
  }

  function signedAreaLocal(poly) {
    let a = 0;
    for (let i = 0; i < poly.length; i++) {
      const p = poly[i];
      const q = poly[(i + 1) % poly.length];
      a += p[0] * q[1] - q[0] * p[1];
    }
    return a * 0.5;
  }

  function resampleClosedContour2D(shape, curveSegs, maxSegLen, minSegLen) {
    const rawVecs = shape.getPoints(curveSegs || 28);
    if (!rawVecs || rawVecs.length < 3) return [];
    const dedup = [];
    const minSq = (minSegLen || 0.008) * (minSegLen || 0.008);
    for (let i = 0; i < rawVecs.length; i++) {
      const vx = rawVecs[i].x;
      const vy = rawVecs[i].y;
      if (dedup.length > 0) {
        const prev = dedup[dedup.length - 1];
        const dx = vx - prev[0], dy = vy - prev[1];
        if (dx * dx + dy * dy < minSq) continue;
      }
      dedup.push([vx, vy]);
    }
    if (dedup.length >= 3) {
      const first = dedup[0];
      const last = dedup[dedup.length - 1];
      const dx = first[0] - last[0], dy = first[1] - last[1];
      if (dx * dx + dy * dy < minSq) dedup.pop();
    }
    if (dedup.length < 3) return [];

    // Ensure CCW orientation (positive signed area)
    if (signedAreaLocal(dedup) < 0) dedup.reverse();

    // Subdivide any long straight segment so boundary spacing is uniform
    const out = [];
    const maxL = maxSegLen || 0.085;
    for (let i = 0; i < dedup.length; i++) {
      const a = dedup[i];
      const b = dedup[(i + 1) % dedup.length];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const n = Math.max(1, Math.ceil(len / maxL));
      for (let k = 0; k < n; k++) {
        const t = k / n;
        out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
      }
    }
    return out;
  }

  function orient2D(ax, ay, bx, by, cx, cy) {
    return (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
  }

  function segmentsProperlyIntersect(ax, ay, bx, by, cx, cy, dx, dy) {
    const o1 = orient2D(ax, ay, bx, by, cx, cy);
    const o2 = orient2D(ax, ay, bx, by, dx, dy);
    const o3 = orient2D(cx, cy, dx, dy, ax, ay);
    const o4 = orient2D(cx, cy, dx, dy, bx, by);
    return ((o1 > 1e-10 && o2 < -1e-10) || (o1 < -1e-10 && o2 > 1e-10)) &&
           ((o3 > 1e-10 && o4 < -1e-10) || (o3 < -1e-10 && o4 > 1e-10));
  }

  /**
   * Builds an isotropic (equilateral hex-grid interior + contour ring) Constrained
   * Delaunay triangulation for an arbitrary simple non-convex 2D polygon `contour` (CCW).
   * Eliminates diagonal fan triangulation seams completely.
   */
  function triangulatePolygonIsotropic(contour, gridStep) {
    const M = contour.length;
    if (M < 3) return null;

    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (let i = 0; i < M; i++) {
      const x = contour[i][0], y = contour[i][1];
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }

    // 1. Collect all vertices: contour[0..M-1] followed by equilateral hex-grid interior points
    const pts = contour.map((p) => [p[0], p[1]]);
    const step = gridStep || 0.115;
    const rowH = step * 0.8660254037844386; // sqrt(3)/2
    const minClear = step * 0.46;
    let rowIdx = 0;
    for (let y = minY + rowH * 0.5; y < maxY - rowH * 0.3; y += rowH, rowIdx++) {
      const xOff = (rowIdx & 1) ? step * 0.5 : 0;
      for (let x = minX + step * 0.5 + xOff; x < maxX - step * 0.3; x += step) {
        if (pointInPolygonLocal(x, y, contour) && distanceToPolygon2D(x, y, contour) >= minClear) {
          pts.push([x, y]);
        }
      }
    }

    const N = pts.length;
    const dxMax = Math.max(1e-3, maxX - minX);
    const dyMax = Math.max(1e-3, maxY - minY);
    const dMax = Math.max(dxMax, dyMax);
    const midX = (minX + maxX) * 0.5;
    const midY = (minY + maxY) * 0.5;

    // Append super-triangle (CCW)
    const st0 = N;
    const st1 = N + 1;
    const st2 = N + 2;
    pts.push(
      [midX - 20 * dMax, midY - 10 * dMax],
      [midX + 20 * dMax, midY - 10 * dMax],
      [midX, midY + 25 * dMax]
    );

    // Precompute circumcircle for each active triangle { a, b, c, cx, cy, r2 }
    function makeTri(a, b, c) {
      let i0 = a, i1 = b, i2 = c;
      if (orient2D(pts[i0][0], pts[i0][1], pts[i1][0], pts[i1][1], pts[i2][0], pts[i2][1]) < 0) {
        const tmp = i1; i1 = i2; i2 = tmp;
      }
      const ax = pts[i0][0], ay = pts[i0][1];
      const bx = pts[i1][0], by = pts[i1][1];
      const cx = pts[i2][0], cy = pts[i2][1];
      const d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
      let ux = 0, uy = 0, r2 = Infinity;
      if (Math.abs(d) > 1e-14) {
        const a2 = ax * ax + ay * ay;
        const b2 = bx * bx + by * by;
        const c2 = cx * cx + cy * cy;
        ux = (a2 * (by - cy) + b2 * (cy - ay) + c2 * (ay - by)) / d;
        uy = (a2 * (cx - bx) + b2 * (ax - cx) + c2 * (bx - ax)) / d;
        const rx = ax - ux, ry = ay - uy;
        r2 = rx * rx + ry * ry;
      }
      return { a: i0, b: i1, c: i2, ux, uy, r2 };
    }

    let tris = [makeTri(st0, st1, st2)];

    // 2. Bowyer-Watson incremental Delaunay insertion
    for (let pIdx = 0; pIdx < N; pIdx++) {
      const px = pts[pIdx][0];
      const py = pts[pIdx][1];
      const bad = [];
      const keep = [];

      for (let t = 0; t < tris.length; t++) {
        const tr = tris[t];
        const ddx = px - tr.ux;
        const ddy = py - tr.uy;
        if (ddx * ddx + ddy * ddy <= tr.r2 + 1e-11) {
          bad.push(tr);
        } else {
          keep.push(tr);
        }
      }

      // Collect boundary edges of polygonal cavity (edges appearing exactly once)
      const edgeCount = new Map();
      const addEdge = (u, v) => {
        const key = u < v ? `${u}_${v}` : `${v}_${u}`;
        const prev = edgeCount.get(key);
        if (prev) prev.count++;
        else edgeCount.set(key, { u, v, count: 1 });
      };
      for (let b = 0; b < bad.length; b++) {
        const tr = bad[b];
        addEdge(tr.a, tr.b);
        addEdge(tr.b, tr.c);
        addEdge(tr.c, tr.a);
      }

      edgeCount.forEach((e) => {
        if (e.count === 1) {
          keep.push(makeTri(e.u, e.v, pIdx));
        }
      });
      tris = keep;
    }

    // Remove super-triangle connected triangles
    tris = tris.filter((tr) => tr.a < N && tr.b < N && tr.c < N);

    // 3. Constrained Boundary Edge Recovery (Sloan edge-flip for any missing contour edge)
    const hasEdge = (u, v) => {
      for (let t = 0; t < tris.length; t++) {
        const tr = tris[t];
        const hasU = tr.a === u || tr.b === u || tr.c === u;
        const hasV = tr.a === v || tr.b === v || tr.c === v;
        if (hasU && hasV) return true;
      }
      return false;
    };

    const findAdjacentTris = (u, v) => {
      const found = [];
      for (let t = 0; t < tris.length; t++) {
        const tr = tris[t];
        if ((tr.a === u || tr.b === u || tr.c === u) && (tr.a === v || tr.b === v || tr.c === v)) {
          const opp = (tr.a !== u && tr.a !== v) ? tr.a : ((tr.b !== u && tr.b !== v) ? tr.b : tr.c);
          found.push({ idx: t, opp });
          if (found.length === 2) break;
        }
      }
      return found;
    };

    for (let i = 0; i < M; i++) {
      const u = i;
      const v = (i + 1) % M;
      if (hasEdge(u, v)) continue;

      const ux = pts[u][0], uy = pts[u][1];
      const vx = pts[v][0], vy = pts[v][1];

      // Gather edges intersecting segment (u, v)
      const crossQueue = [];
      const seen = new Set();
      for (let t = 0; t < tris.length; t++) {
        const tr = tris[t];
        const pairs = [[tr.a, tr.b], [tr.b, tr.c], [tr.c, tr.a]];
        for (let p = 0; p < 3; p++) {
          const e0 = pairs[p][0], e1 = pairs[p][1];
          if (e0 === u || e0 === v || e1 === u || e1 === v) continue;
          const key = e0 < e1 ? `${e0}_${e1}` : `${e1}_${e0}`;
          if (seen.has(key)) continue;
          if (segmentsProperlyIntersect(ux, uy, vx, vy, pts[e0][0], pts[e0][1], pts[e1][0], pts[e1][1])) {
            seen.add(key);
            crossQueue.push([e0, e1]);
          }
        }
      }

      let guard = 80;
      while (crossQueue.length > 0 && guard-- > 0) {
        const [e0, e1] = crossQueue.shift();
        const adj = findAdjacentTris(e0, e1);
        if (adj.length !== 2) continue;
        const c = adj[0].opp;
        const d = adj[1].opp;
        // Check if quad (e0, c, e1, d) is strictly convex so flipping (e0, e1) -> (c, d) is valid
        const oA = orient2D(pts[c][0], pts[c][1], pts[d][0], pts[d][1], pts[e0][0], pts[e0][1]);
        const oB = orient2D(pts[c][0], pts[c][1], pts[d][0], pts[d][1], pts[e1][0], pts[e1][1]);
        if ((oA > 1e-10 && oB < -1e-10) || (oA < -1e-10 && oB > 1e-10)) {
          tris[adj[0].idx] = makeTri(c, d, e0);
          tris[adj[1].idx] = makeTri(c, d, e1);
          if (!(c === u && d === v) && !(c === v && d === u) &&
              c !== u && c !== v && d !== u && d !== v &&
              segmentsProperlyIntersect(ux, uy, vx, vy, pts[c][0], pts[c][1], pts[d][0], pts[d][1])) {
            crossQueue.push([c, d]);
          }
        } else {
          crossQueue.push([e0, e1]);
        }
      }
    }

    // 4. Keep only triangles strictly inside the contour polygon
    const insideTris = [];
    for (let t = 0; t < tris.length; t++) {
      const tr = tris[t];
      const cx = (pts[tr.a][0] + pts[tr.b][0] + pts[tr.c][0]) / 3;
      const cy = (pts[tr.a][1] + pts[tr.b][1] + pts[tr.c][1]) / 3;
      if (pointInPolygonLocal(cx, cy, contour)) {
        insideTris.push(tr.a, tr.b, tr.c);
      }
    }

    if (insideTris.length < 3) return null;
    return {
      pts: pts.slice(0, N),
      boundaryCount: M,
      tris: insideTris
    };
  }

  /**
   * Builds a 100% watertight sculpted electric guitar body with:
   * - Isotropic Delaunay top & bottom caps (zero diagonal fan triangulation seams!)
   * - Analytical finite-difference C2 normals on top/bottom surfaces
   * - Watertight rounded top bevel, side wall, and bottom bevel rings
   * - 4 clean material groups: 0=Top, 1=Side Rim, 2=Back, 3=Top Edge Binding (optional)
   */
  function buildSculptedBodyGeometry(THREE, shape, opts) {
    const contour = resampleClosedContour2D(shape, 28, 8.2 * SCALE, 1.2 * SCALE);
    if (contour.length < 12) return null;

    const mesh2D = triangulatePolygonIsotropic(contour, opts.gridStep || (11.5 * SCALE));
    if (!mesh2D) return null;

    const pts = mesh2D.pts;
    const M = mesh2D.boundaryCount;
    const N = pts.length;
    const capTris = mesh2D.tris;

    // Bounding box for planar XY UV mapping
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (let i = 0; i < M; i++) {
      const x = pts[i][0], y = pts[i][1];
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    const spanX = Math.max(1e-5, maxX - minX);
    const spanY = Math.max(1e-5, maxY - minY);

    const zTopFn = opts.zTopFn;
    const zBackFn = opts.zBackFn;
    const bevelT = opts.bevelT;
    const bevelS = opts.bevelS;
    const bevSegs = opts.bevelSegments || 4;
    const hasTopBinding = Boolean(opts.hasTopBinding);
    const bindingDrop = hasTopBinding ? (2.6 * SCALE) : 0;

    // Outward normals per boundary vertex with sharp-corner miter clamping
    const outNormals = new Array(M);
    const localBevelS = new Float32Array(M);
    for (let i = 0; i < M; i++) {
      const prev = pts[(i - 1 + M) % M];
      const curr = pts[i];
      const next = pts[(i + 1) % M];
      const e1x = curr[0] - prev[0], e1y = curr[1] - prev[1];
      const e2x = next[0] - curr[0], e2y = next[1] - curr[1];
      const l1 = Math.hypot(e1x, e1y) || 1e-6;
      const l2 = Math.hypot(e2x, e2y) || 1e-6;
      // For CCW polygon, outward right-hand normal of (ex, ey) is (ey, -ex)
      const n1x = e1y / l1, n1y = -e1x / l1;
      const n2x = e2y / l2, n2y = -e2x / l2;
      let nx = n1x + n2x;
      let ny = n1y + n2y;
      const nLen = Math.hypot(nx, ny);
      if (nLen < 1e-6) {
        nx = n1x; ny = n1y;
      } else {
        nx /= nLen; ny /= nLen;
      }
      const dot = clamp(nx * n1x + ny * n1y, 0.55, 1.0);
      const miter = Math.min(1.28, 1.0 / dot);
      outNormals[i] = [nx * miter, ny * miter];
      localBevelS[i] = Math.min(bevelS, Math.min(l1, l2) * 0.42);
    }

    const positions = [];
    const uvs = [];
    const perimDist = new Float32Array(M + 1);
    for (let i = 0; i < M; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % M];
      perimDist[i + 1] = perimDist[i] + Math.hypot(b[0] - a[0], b[1] - a[1]);
    }
    const totalPerim = Math.max(1e-5, perimDist[M]);

    // Helper: planar UV aligned with buildBodyDistanceField bounding box
    const uvX = (x) => clamp((x - minX) / spanX, 0, 1);
    const uvY = (y) => clamp((y - minY) / spanY, 0, 1);

    // 1. Top cap vertices (0 .. N-1)
    const topStart = 0;
    for (let i = 0; i < N; i++) {
      const x = pts[i][0], y = pts[i][1];
      positions.push(x, y, zTopFn(x, y));
      uvs.push(uvX(x), uvY(y));
    }

    // 2. Back cap vertices (N .. 2N-1)
    const backStart = positions.length / 3;
    for (let i = 0; i < N; i++) {
      const x = pts[i][0], y = pts[i][1];
      positions.push(x, y, zBackFn(x, y));
      uvs.push(uvX(x), uvY(y));
    }

    // 3. Watertight Bevel + Side Wall Rings along boundary M
    // Ring layout:
    //   0..bevSegs: top rounded bevel (0 matches top cap perimeter exactly)
    //   (optional binding drop ring if hasTopBinding)
    //   side bottom ring
    //   bottom rounded bevel rings (last matches back cap perimeter exactly)
    const ringProfile = [];
    for (let k = 0; k <= bevSegs; k++) {
      const a = (k / bevSegs) * (Math.PI * 0.5);
      ringProfile.push({
        outFrac: Math.sin(a),
        topDrop: bevelT * (1 - Math.cos(a)),
        fromBack: false,
        vRim: k / (bevSegs * 2 + 2)
      });
    }
    const topBevelEndIdx = ringProfile.length - 1;
    let bindingEndIdx = topBevelEndIdx;
    if (hasTopBinding) {
      ringProfile.push({
        outFrac: 1.0,
        topDrop: bevelT + bindingDrop,
        fromBack: false,
        vRim: 0.34
      });
      bindingEndIdx = ringProfile.length - 1;
    }
    for (let k = 0; k <= bevSegs; k++) {
      const a = (k / bevSegs) * (Math.PI * 0.5);
      ringProfile.push({
        outFrac: Math.cos(a),
        backLift: bevelT * (1 - Math.sin(a)),
        fromBack: true,
        vRim: 0.65 + (k / bevSegs) * 0.35
      });
    }

    const numRings = ringProfile.length;
    const ringStride = M + 1;
    const rimStart = positions.length / 3;
    for (let r = 0; r < numRings; r++) {
      const rp = ringProfile[r];
      for (let i = 0; i <= M; i++) {
        const bi = i % M;
        const bx = pts[bi][0];
        const by = pts[bi][1];
        const bs = localBevelS[bi] * rp.outFrac;
        const x = bx + outNormals[bi][0] * bs;
        const y = by + outNormals[bi][1] * bs;
        const zTop = zTopFn(bx, by);
        const zBack = zBackFn(bx, by);
        let z;
        if (!rp.fromBack) {
          z = Math.max(zBack + bevelT * 0.5, zTop - rp.topDrop);
        } else {
          z = Math.min(zTop - bevelT * 0.5, zBack + rp.backLift);
        }
        positions.push(x, y, z);
        if (r <= Math.floor(bevSegs * 0.5) && !hasTopBinding) {
          uvs.push(uvX(x), uvY(y));
        } else {
          uvs.push((perimDist[i] / totalPerim) * 3.0, rp.vRim);
        }
      }
    }

    // Build index buckets per material group: 0=Top, 1=Side, 2=Back, 3=Binding
    const groups = [[], [], [], []];

    // Top cap (CCW -> +Z)
    for (let t = 0; t < capTris.length; t += 3) {
      groups[0].push(topStart + capTris[t], topStart + capTris[t + 1], topStart + capTris[t + 2]);
    }
    // Back cap (CW -> -Z)
    for (let t = 0; t < capTris.length; t += 3) {
      groups[2].push(backStart + capTris[t], backStart + capTris[t + 2], backStart + capTris[t + 1]);
    }
    // Bevel & side strips
    const topSplitRing = hasTopBinding ? 0 : Math.floor(bevSegs * 0.5);
    for (let r = 0; r < numRings - 1; r++) {
      let matIdx = 1; // Side Rim
      if (hasTopBinding && r < bindingEndIdx) {
        matIdx = 3; // Cream Top Binding
      } else if (!hasTopBinding && r < topSplitRing) {
        matIdx = 0; // Seamless Top Continuation
      }
      const bucket = groups[matIdx];
      const rowA = rimStart + r * ringStride;
      const rowB = rimStart + (r + 1) * ringStride;
      for (let i = 0; i < M; i++) {
        const a = rowA + i;
        const b = rowA + i + 1;
        const c = rowB + i + 1;
        const d = rowB + i;
        // Outward winding around CCW boundary going from +Z (rowA) toward -Z (rowB)
        bucket.push(a, d, c, a, c, b);
      }
    }

    const allIndices = [];
    const geo = new THREE.BufferGeometry();
    for (let gIdx = 0; gIdx < groups.length; gIdx++) {
      const start = allIndices.length;
      const bucket = groups[gIdx];
      for (let k = 0; k < bucket.length; k++) allIndices.push(bucket[k]);
      if (bucket.length > 0) {
        geo.addGroup(start, bucket.length, gIdx);
      }
    }

    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(allIndices);
    geo.computeVertexNormals();

    // Override cap normals with analytical finite-difference C2 normals for mirror-smooth archtop & contours
    const normAttr = geo.getAttribute('normal');
    const eps = 2.4 * SCALE;
    for (let i = 0; i < N; i++) {
      const x = pts[i][0], y = pts[i][1];
      const dzdx = (zTopFn(x + eps, y) - zTopFn(x - eps, y)) / (2 * eps);
      const dzdy = (zTopFn(x, y + eps) - zTopFn(x, y - eps)) / (2 * eps);
      const invL = 1 / Math.hypot(-dzdx, -dzdy, 1);
      normAttr.setXYZ(topStart + i, -dzdx * invL, -dzdy * invL, invL);

      const bdx = (zBackFn(x + eps, y) - zBackFn(x - eps, y)) / (2 * eps);
      const bdy = (zBackFn(x, y + eps) - zBackFn(x, y - eps)) / (2 * eps);
      const bInvL = 1 / Math.hypot(bdx, bdy, -1);
      normAttr.setXYZ(backStart + i, bdx * bInvL, bdy * bInvL, -bInvL);
    }
    // Sync top bevel ring 0 normals with top cap perimeter so there is zero crease at the boundary
    for (let i = 0; i <= M; i++) {
      const bi = i % M;
      normAttr.setXYZ(
        rimStart + i,
        normAttr.getX(topStart + bi),
        normAttr.getY(topStart + bi),
        normAttr.getZ(topStart + bi)
      );
      const lastRingIdx = rimStart + (numRings - 1) * ringStride + i;
      normAttr.setXYZ(
        lastRingIdx,
        normAttr.getX(backStart + bi),
        normAttr.getY(backStart + bi),
        normAttr.getZ(backStart + bi)
      );
    }
    normAttr.needsUpdate = true;
    return geo;
  }

  /**
   * Builds a curved Z-conformed pickguard geometry (e.g. Les Paul floating pickguard)
   * that follows `zBottomFn(x, y)` smoothly without ever clipping into the carved archtop.
   */
  function buildConformedPickguardGeometry(THREE, shape, thickness3D, zBottomFn) {
    const contour = resampleClosedContour2D(shape, 24, 6.5 * SCALE, 1.0 * SCALE);
    if (contour.length < 6) return null;
    const mesh2D = triangulatePolygonIsotropic(contour, 9.5 * SCALE);
    if (!mesh2D) return null;

    const pts = mesh2D.pts;
    const M = mesh2D.boundaryCount;
    const N = pts.length;
    const tris = mesh2D.tris;

    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (let i = 0; i < M; i++) {
      if (pts[i][0] < minX) minX = pts[i][0];
      if (pts[i][0] > maxX) maxX = pts[i][0];
      if (pts[i][1] < minY) minY = pts[i][1];
      if (pts[i][1] > maxY) maxY = pts[i][1];
    }
    const spanX = Math.max(1e-5, maxX - minX);
    const spanY = Math.max(1e-5, maxY - minY);

    const positions = [];
    const uvs = [];
    const indices = [];

    // Top face (0..N-1)
    for (let i = 0; i < N; i++) {
      const x = pts[i][0], y = pts[i][1];
      positions.push(x, y, zBottomFn(x, y) + thickness3D);
      uvs.push((x - minX) / spanX, (y - minY) / spanY);
    }
    // Bottom face (N..2N-1)
    for (let i = 0; i < N; i++) {
      const x = pts[i][0], y = pts[i][1];
      positions.push(x, y, zBottomFn(x, y));
      uvs.push((x - minX) / spanX, (y - minY) / spanY);
    }
    for (let t = 0; t < tris.length; t += 3) {
      indices.push(tris[t], tris[t + 1], tris[t + 2]);
      indices.push(N + tris[t], N + tris[t + 2], N + tris[t + 1]);
    }

    // Crisp side edge walls
    const wallStart = positions.length / 3;
    for (let i = 0; i <= M; i++) {
      const bi = i % M;
      const x = pts[bi][0], y = pts[bi][1];
      const zb = zBottomFn(x, y);
      positions.push(x, y, zb + thickness3D);
      uvs.push(i / M, 1);
      positions.push(x, y, zb);
      uvs.push(i / M, 0);
    }
    for (let i = 0; i < M; i++) {
      const a = wallStart + i * 2;
      const b = a + 1;
      const c = a + 3;
      const d = a + 2;
      indices.push(a, b, c, a, c, d);
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
  }

  /**
   * Builds a fluted Stratocaster/Jazzmaster bell knob body (24 vertical grip ribs)
   * oriented along +Z (bottom z=0, top z=height3).
   */
  function buildFlutedBellKnobGeometry(THREE, rTop, rBot, height3, flutes) {
    const numFlutes = flutes || 24;
    const radSegs = numFlutes * 4;
    const hSegs = 4;
    const positions = [];
    const uvs = [];
    const indices = [];

    for (let iy = 0; iy <= hSegs; iy++) {
      const v = iy / hSegs;
      const z = v * height3;
      const baseR = rBot + (rTop - rBot) * v;
      // Fade flutes cleanly into top bevel and bottom skirt lip
      const fluteEnv = Math.sin(v * Math.PI);
      for (let ix = 0; ix <= radSegs; ix++) {
        const u = ix / radSegs;
        const theta = u * Math.PI * 2;
        const rib = Math.cos(theta * numFlutes) * 0.045 * fluteEnv;
        const r = baseR * (1 + rib);
        positions.push(Math.cos(theta) * r, Math.sin(theta) * r, z);
        uvs.push(u, v);
      }
    }
    const stride = radSegs + 1;
    for (let iy = 0; iy < hSegs; iy++) {
      for (let ix = 0; ix < radSegs; ix++) {
        const a = iy * stride + ix;
        const b = a + 1;
        const c = (iy + 1) * stride + ix + 1;
        const d = (iy + 1) * stride + ix;
        indices.push(a, b, c, a, c, d);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
  }

  /**
   * Builds a Tune-O-Matic V-notch wedge saddle geometry centered at local origin.
   */
  function buildTomVNotchSaddleGeometry(THREE, w3, h3, d3) {
    // Profile in X-Z plane (tapered roof with V-notch on top), extruded along Y (h3)
    const hw = w3 * 0.5;
    const hd = d3 * 0.5;
    const s = new THREE.Shape();
    s.moveTo(-hw, -hd);
    s.lineTo(hw, -hd);
    s.lineTo(hw * 0.72, hd * 0.42);
    s.lineTo(hw * 0.14, hd);
    s.lineTo(-hw * 0.14, hd);
    s.lineTo(-hw * 0.72, hd * 0.42);
    s.closePath();
    const geo = new THREE.ExtrudeGeometry(s, { depth: h3, bevelEnabled: false });
    geo.translate(0, 0, -h3 * 0.5);
    geo.rotateX(Math.PI / 2);
    return geo;
  }

  /**
   * Builds a bolt-on 4-screw chrome neck plate assembly mounted on body back (local +Z points into -Z back).
   */
  function buildBoltOnNeckPlate(THREE, metalMat, darkMat) {
    const g = new THREE.Group();
    const pw = 62 * SCALE;
    const ph = 50 * SCALE;

    // Thin black rubber gasket cushion
    const gasketShape = createRoundedRectShape(THREE, pw + 1.6 * SCALE, ph + 1.6 * SCALE, 5.5 * SCALE);
    const gasketGeo = new THREE.ExtrudeGeometry(gasketShape, { depth: 0.7 * SCALE, bevelEnabled: false, curveSegments: 10 });
    const gasket = new THREE.Mesh(gasketGeo, darkMat);
    g.add(gasket);

    // Beveled chrome neck plate
    const plateShape = createRoundedRectShape(THREE, pw, ph, 5.0 * SCALE);
    const plateGeo = new THREE.ExtrudeGeometry(plateShape, {
      depth: 1.6 * SCALE,
      bevelEnabled: true,
      bevelThickness: 0.45 * SCALE,
      bevelSize: 0.45 * SCALE,
      bevelSegments: 2,
      curveSegments: 12
    });
    const plate = new THREE.Mesh(plateGeo, metalMat);
    plate.position.z = 0.7 * SCALE;
    g.add(plate);

    // 4 countersunk chrome neck screws with Phillips cross slots
    const screwGeo = new THREE.CylinderGeometry(3.4 * SCALE, 2.8 * SCALE, 1.3 * SCALE, 14).rotateX(Math.PI / 2);
    const slotA = new THREE.BoxGeometry(3.6 * SCALE, 0.7 * SCALE, 0.5 * SCALE);
    const slotB = new THREE.BoxGeometry(0.7 * SCALE, 3.6 * SCALE, 0.5 * SCALE);
    const ox = pw * 0.34;
    const oy = ph * 0.34;
    [[-ox, -oy], [ox, -oy], [-ox, oy], [ox, oy]].forEach(([sx, sy]) => {
      const sc = new THREE.Mesh(screwGeo, metalMat);
      sc.position.set(sx, sy, 2.75 * SCALE);
      const s1 = new THREE.Mesh(slotA, darkMat);
      s1.position.set(sx, sy, 3.35 * SCALE);
      const s2 = new THREE.Mesh(slotB, darkMat);
      s2.position.set(sx, sy, 3.35 * SCALE);
      g.add(sc, s1, s2);
    });

    return g;
  }

  /**
   * Normalizes planar XY UVs to [0, 1] x [0, 1] based on geometry bounding box.
   * For burst-finished bodies, rim vertices optionally clamp to outer dark edge UV.
   */
  function normalizePlanarUVs(THREE, geo, opts) {
    opts = opts || {};
    geo.computeBoundingBox();
    const bb = geo.boundingBox;
    if (!bb) return;
    const minX = bb.min.x;
    const minY = bb.min.y;
    const minZ = bb.min.z;
    const spanX = Math.max(1e-5, bb.max.x - minX);
    const spanY = Math.max(1e-5, bb.max.y - minY);
    const spanZ = Math.max(1e-5, bb.max.z - minZ);

    const pos = geo.getAttribute('position');
    const norm = geo.getAttribute('normal');
    const uvs = new Float32Array(pos.count * 2);

    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      const nz = norm ? Math.abs(norm.getZ(i)) : 1;

      if (opts.rimMode === 'edge' && nz < 0.35) {
        // Side rim of sunburst guitar samples dark outer burst border
        uvs[i * 2] = 0.99;
        uvs[i * 2 + 1] = 0.5;
      } else if (opts.rimMode === 'wrap' && nz < 0.35) {
        // Acoustic side rim wraps wood grain smoothly around perimeter
        uvs[i * 2] = ((x - minX) + (y - minY)) / (spanX + spanY) * 2.5;
        uvs[i * 2 + 1] = (z - minZ) / spanZ;
      } else {
        uvs[i * 2] = clamp((x - minX) / spanX, 0, 1);
        // Flip V so Canvas y=0 corresponds to +Y (top/bass side)
        uvs[i * 2 + 1] = clamp((y - minY) / spanY, 0, 1);
      }
    }
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  }

  /**
   * Computes shortest distance from 2D point (px, py) to closed polygon segments.
   */
  function distanceToPolygon2D(px, py, polyPts) {
    if (!polyPts || polyPts.length < 3) return 999;
    let minD2 = Infinity;
    for (let i = 0; i < polyPts.length; i++) {
      const a = polyPts[i];
      const b = polyPts[(i + 1) % polyPts.length];
      const abx = b[0] - a[0];
      const aby = b[1] - a[1];
      const len2 = abx * abx + aby * aby;
      let t = len2 > 1e-9 ? ((px - a[0]) * abx + (py - a[1]) * aby) / len2 : 0;
      t = clamp(t, 0, 1);
      const dx = px - (a[0] + t * abx);
      const dy = py - (a[1] + t * aby);
      const d2 = dx * dx + dy * dy;
      if (d2 < minD2) minD2 = d2;
    }
    return Math.sqrt(minD2);
  }

  /* ---- Procedural Studio Softbox Environment (Zero External Assets) ---- */
  function createStudioEnvironment(THREE, renderer) {
    try {
      const canvas = document.createElement('canvas');
      canvas.width = 256;
      canvas.height = 128;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;

      const bg = ctx.createLinearGradient(0, 0, 0, 128);
      bg.addColorStop(0.0, '#1C2942');
      bg.addColorStop(0.45, '#111B2E');
      bg.addColorStop(0.55, '#0D1526');
      bg.addColorStop(1.0, '#070B14');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, 256, 128);

      // Overhead warm-white main softbox
      ctx.fillStyle = '#FFF9F0';
      ctx.fillRect(46, 12, 72, 24);
      // Cool fill softbox strip
      ctx.fillStyle = '#CFE8FF';
      ctx.fillRect(150, 22, 62, 18);
      // Warm amber rim light reflection band
      ctx.fillStyle = '#FDE8C8';
      ctx.fillRect(20, 52, 46, 10);
      ctx.fillRect(192, 48, 42, 10);

      const tex = new THREE.CanvasTexture(canvas);
      tex.mapping = THREE.EquirectangularReflectionMapping;
      tex.colorSpace = THREE.SRGBColorSpace;

      const pmrem = new THREE.PMREMGenerator(renderer);
      pmrem.compileEquirectangularShader();
      const envRT = pmrem.fromEquirectangular(tex);
      pmrem.dispose();
      tex.dispose();
      return envRT;
    } catch (e) {
      return null;
    }
  }

  /* ---- Color & Finish Resolvers (Metadata-Driven) ---- */
  function isDarkAcoustic(guitar) {
    const model = String((guitar && guitar.model) || '');
    const raw = String((guitar && guitar.colorHex) || '').trim().toLowerCase();
    if (/black|ebony|noir|dark/i.test(model)) return true;
    if (/^#[0-9a-f]{6}$/.test(raw)) {
      const r = parseInt(raw.slice(1, 3), 16);
      const g = parseInt(raw.slice(3, 5), 16);
      const b = parseInt(raw.slice(5, 7), 16);
      return (0.299 * r + 0.587 * g + 0.114 * b) < 55;
    }
    return false;
  }

  function resolveBodyColor(guitar, opts, isAcoustic) {
    if (opts && opts.tintColor) return opts.tintColor;
    if (isAcoustic) {
      return isDarkAcoustic(guitar) ? '#20242C' : '#D9A163';
    }
    const raw = guitar && typeof guitar.colorHex === 'string' ? guitar.colorHex.trim() : '';
    if (/^#[0-9a-fA-F]{6}$/.test(raw) && raw.toLowerCase() !== '#526071') {
      return raw;
    }
    return '#2F4D7D';
  }

  function resolveNeckWoodType(guitar) {
    const wood = String((guitar && guitar.neckWood) || '').toLowerCase();
    if (wood.includes('roasted')) return 'roasted-maple';
    if (wood.includes('walnut')) return 'walnut';
    if (wood.includes('mahogany')) return 'mahogany';
    if (wood.includes('ebony')) return 'ebony';
    return 'maple';
  }

  function resolveFretboardWoodType(guitar) {
    const fb = String((guitar && (guitar.fretboard || guitar.fingerboard)) || '').toLowerCase();
    const bridge = String((guitar && guitar.bridgeType) || '').toLowerCase();
    const model = String((guitar && guitar.model) || '').toLowerCase();
    const neck = String((guitar && guitar.neckWood) || '').toLowerCase();
    if (fb.includes('ebony') || bridge.includes('ebony') || model.includes('black')) return 'ebony';
    if (fb.includes('roasted') || (neck.includes('roasted') && /az2402/i.test(model))) return 'roasted-maple';
    if (fb.includes('maple')) return 'maple';
    return 'rosewood';
  }

  function resolvePickguardStyle(guitar, dim, isAcoustic) {
    const meta = `${(guitar && guitar.bodyShape) || ''} ${(guitar && guitar.model) || ''} ${(guitar && guitar.colorName) || ''}`;
    if (isAcoustic) {
      return { kind: 'tortoise', color: '#4E1D13', roughness: 0.22, clearcoat: 0.72, thicknessMm: 0.9, plyColors: null };
    }
    // Offset Jazzmaster with sunburst/coral -> 4-ply Tortoiseshell / White / Black / White
    if (/jazzmaster/i.test(meta)) {
      return { kind: 'tortoise', color: '#5A1F14', roughness: 0.24, clearcoat: 0.68, thicknessMm: 2.3, plyColors: ['#F2F3EE', '#15181F', '#F2F3EE', '#5A1F14'] };
    }
    // Thin double-cut solid body (SG) -> authentic 5-ply Black/White/Black/White/Black pickguard
    if (dim.bodyThickness <= 38) {
      return { kind: 'solid', color: '#171A22', roughness: 0.22, clearcoat: 0.68, thicknessMm: 2.4, plyColors: ['#171A22', '#F1F3EE', '#171A22', '#F1F3EE', '#171A22'] };
    }
    // Thick carved-top single-cut (Les Paul) -> vintage cream floating pickguard
    if (dim.bodyThickness >= 49) {
      return { kind: 'solid', color: '#EFE3CA', roughness: 0.28, clearcoat: 0.45, thicknessMm: 2.1, plyColors: null };
    }
    // Standard Strat / Tele -> crisp 3-Ply White / Black / White pickguard
    return { kind: 'solid', color: '#ECEEE8', roughness: 0.28, clearcoat: 0.48, thicknessMm: 2.3, plyColors: ['#ECEEE8', '#14171E', '#ECEEE8'] };
  }

  /* ---- Custom BufferGeometry Builders (mm_top_down_v2: Body Left -X, Head Right +X) ---- */

  /**
   * Builds a sculpted C-profile curved-back neck shaft with either:
   * - Bolt-On pocket heel (cleanly recessed into body pocket so rear 4-screw neck plate sits flush)
   * - Set-Neck / Acoustic sculpted integral heel (blends smoothly down into body back)
   */
  function buildLoftedNeckGeometry(THREE, dim, neckTopZMm, isAcoustic, heelEndXMm, isBoltOn, hasSkunkStripe) {
    const nutX = dim.nutXMm;
    const jointX = dim.neckJointXMm;
    const xStart = Math.min(nutX - 180, heelEndXMm); // Left (body side)
    const xEnd = nutX + 1.5;                          // Right (nut side)

    const rampEnd = Math.min(nutX - 56, jointX + (isBoltOn ? 18 : 34));
    const rampStart = Math.max(xStart, jointX - (isBoltOn ? 4 : 18));
    const xs = [];

    const heelSteps = 14;
    for (let i = 0; i <= heelSteps; i++) {
      xs.push(xStart + ((rampEnd - xStart) * i) / heelSteps);
    }
    const shaftSteps = 12;
    for (let i = 1; i <= shaftSteps; i++) {
      xs.push(rampEnd + ((nutX - rampEnd) * i) / shaftSteps);
    }
    xs.push(xEnd);

    const SEG = 24;
    const ringStride = SEG + 1;
    const halfScale = dim.scaleLength * 0.5;
    const targetHeelDepth = isAcoustic
      ? Math.min(dim.bodyThickness * 0.82, 88)
      : (isBoltOn
        ? Math.min(dim.bodyThickness * 0.64, 29.5)
        : Math.min(dim.bodyThickness * 0.96 + Math.max(0, neckTopZMm), dim.bodyThickness + neckTopZMm - 1.5));

    function sectionAt(xMm) {
      const dist = Math.max(0, nutX - xMm);
      const baseHw = neckWidthAtDist(dim, dist) / 2;
      const shaftDepth = 15.4 + Math.min(1.35, dist / (halfScale || 324)) * 2.4;
      const heelSpan = Math.max(20, rampEnd - rampStart);
      const uHeel = xMm < rampEnd ? smoothstep((rampEnd - xMm) / heelSpan) : 0;
      const depth = shaftDepth + (targetHeelDepth - shaftDepth) * uHeel;
      const cExp = isBoltOn ? (0.85 - 0.34 * uHeel) : (0.85 - 0.42 * uHeel);
      // Set-neck heel flares gently into the body back for an integral sculpted transition
      const hw = (!isBoltOn && !isAcoustic) ? (baseHw + uHeel * uHeel * 3.8) : baseHw;
      return { hw, depth, cExp };
    }

    const positions = [];
    const uvs = [];
    const indices = [];
    const uScale = hasSkunkStripe ? 1.0 : 2.2;

    // 1. Curved C-profile back surface (smooth normals)
    const backBaseIdx = 0;
    for (let i = 0; i < xs.length; i++) {
      const xMm = xs[i];
      const { hw, depth, cExp } = sectionAt(xMm);
      const x3 = to3DX(xMm, dim);
      const uTex = (xMm - xStart) / Math.max(1, xEnd - xStart);
      for (let j = 0; j <= SEG; j++) {
        const vFrac = j / SEG;
        const phi = vFrac * Math.PI;
        const yMm = dim.centerY - hw * Math.cos(phi);
        const s = Math.max(0, Math.sin(phi));
        const zMm = neckTopZMm - depth * Math.pow(s, cExp);
        positions.push(x3, to3DY(yMm, dim), zMm * SCALE);
        uvs.push(uTex * uScale, vFrac);
      }
    }

    for (let i = 0; i < xs.length - 1; i++) {
      for (let j = 0; j < SEG; j++) {
        const a = backBaseIdx + i * ringStride + j;
        const b = backBaseIdx + (i + 1) * ringStride + j;
        const c = backBaseIdx + (i + 1) * ringStride + j + 1;
        const d = backBaseIdx + i * ringStride + j + 1;
        indices.push(a, b, c, a, c, d);
      }
    }

    // 2. Flat top glue surface (+Z normals)
    const topBaseIdx = positions.length / 3;
    for (let i = 0; i < xs.length; i++) {
      const xMm = xs[i];
      const { hw } = sectionAt(xMm);
      const x3 = to3DX(xMm, dim);
      const uTex = (xMm - xStart) / Math.max(1, xEnd - xStart);
      positions.push(x3, to3DY(dim.centerY + hw, dim), neckTopZMm * SCALE);
      uvs.push(uTex * uScale, 0);
      positions.push(x3, to3DY(dim.centerY - hw, dim), neckTopZMm * SCALE);
      uvs.push(uTex * uScale, 0.15);
    }
    for (let i = 0; i < xs.length - 1; i++) {
      const a = topBaseIdx + i * 2;
      const b = topBaseIdx + (i + 1) * 2;
      const c = topBaseIdx + (i + 1) * 2 + 1;
      const d = topBaseIdx + i * 2 + 1;
      indices.push(a, b, c, a, c, d);
    }

    // 3. Watertight Start (-X heel) & End (+X nut) caps
    function addEndCap(xMm, flipWinding) {
      const { hw, depth, cExp } = sectionAt(xMm);
      const x3 = to3DX(xMm, dim);
      const centerIdx = positions.length / 3;
      positions.push(x3, to3DY(dim.centerY, dim), (neckTopZMm - depth * 0.45) * SCALE);
      uvs.push(0.15, 0.15);

      const ringStart = positions.length / 3;
      for (let j = 0; j <= SEG; j++) {
        const phi = (j / SEG) * Math.PI;
        const yMm = dim.centerY - hw * Math.cos(phi);
        const s = Math.max(0, Math.sin(phi));
        const zMm = neckTopZMm - depth * Math.pow(s, cExp);
        positions.push(x3, to3DY(yMm, dim), zMm * SCALE);
        uvs.push(0.15 + 0.12 * Math.cos(phi), 0.15 + 0.12 * s);
      }

      for (let j = 0; j < SEG; j++) {
        const p0 = ringStart + j;
        const p1 = ringStart + j + 1;
        if (flipWinding) indices.push(centerIdx, p1, p0);
        else indices.push(centerIdx, p0, p1);
      }
      if (flipWinding) indices.push(centerIdx, ringStart, ringStart + SEG);
      else indices.push(centerIdx, ringStart + SEG, ringStart);
    }

    addEndCap(xStart, false);
    addEndCap(xEnd, true);

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
  }

  /**
   * Builds a crowned fretboard with proper wood-grain UVs in mm_top_down_v2
   * (fbEndXMm on left < nutXMm on right).
   */
  function buildCrownedFretboardGeometry(THREE, dim, neckTopZMm, fbEndXMm, edgeThickMm, crownMm) {
    const nutX = dim.nutXMm;
    const xMin = fbEndXMm;
    const xMax = nutX;
    const xSteps = 8;
    const ySegs = 10;
    const positions = [];
    const uvs = [];
    const indices = [];

    function zCrownAt(u) {
      return neckTopZMm + edgeThickMm + crownMm * (1 - u * u);
    }

    // 1. Crowned top face (ascending xMin -> xMax, u from -1 [3D -Y] to +1 [3D +Y])
    const topBase = 0;
    for (let i = 0; i <= xSteps; i++) {
      const t = i / xSteps;
      const xMm = xMin + (xMax - xMin) * t;
      const hw = neckWidthAtDist(dim, nutX - xMm) / 2;
      const x3 = to3DX(xMm, dim);
      for (let j = 0; j <= ySegs; j++) {
        const u = -1 + (2 * j) / ySegs;
        const yMm = dim.centerY - u * hw;
        positions.push(x3, to3DY(yMm, dim), zCrownAt(u) * SCALE);
        uvs.push(t * 2.2, (u + 1) * 0.5);
      }
    }
    const stride = ySegs + 1;
    for (let i = 0; i < xSteps; i++) {
      for (let j = 0; j < ySegs; j++) {
        const a = topBase + i * stride + j;
        const b = topBase + (i + 1) * stride + j;
        const c = topBase + (i + 1) * stride + j + 1;
        const d = topBase + i * stride + j + 1;
        indices.push(a, b, c, a, c, d);
      }
    }

    // 2. Crisp side walls (+Y bass side and -Y treble side)
    function addSideWall(isBassSide) {
      const base = positions.length / 3;
      const hwEnd = neckWidthAtDist(dim, nutX - xMin) / 2;
      const hwNut = dim.nutWidth / 2;
      const yEnd = isBassSide ? to3DY(dim.centerY - hwEnd, dim) : to3DY(dim.centerY + hwEnd, dim);
      const yNut = isBassSide ? to3DY(dim.centerY - hwNut, dim) : to3DY(dim.centerY + hwNut, dim);
      const x0 = to3DX(xMin, dim);
      const x1 = to3DX(xMax, dim);
      const zBot = neckTopZMm * SCALE;
      const zTop = (neckTopZMm + edgeThickMm) * SCALE;

      positions.push(x0, yEnd, zBot); uvs.push(0, 0);
      positions.push(x1, yNut, zBot); uvs.push(2.2, 0);
      positions.push(x1, yNut, zTop); uvs.push(2.2, 0.2);
      positions.push(x0, yEnd, zTop); uvs.push(0, 0.2);

      if (isBassSide) indices.push(base, base + 2, base + 1, base, base + 3, base + 2);
      else indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
    addSideWall(true);
    addSideWall(false);

    // 3. Start cap (-X at last fret) & End cap (+X at nut)
    function addFBCap(xMm, flip) {
      const hw = neckWidthAtDist(dim, nutX - xMm) / 2;
      const x3 = to3DX(xMm, dim);
      const zBot = neckTopZMm * SCALE;
      const base = positions.length / 3;
      for (let j = 0; j <= ySegs; j++) {
        const u = -1 + (2 * j) / ySegs;
        const yMm = dim.centerY - u * hw;
        const y3 = to3DY(yMm, dim);
        positions.push(x3, y3, zBot); uvs.push(0, (u + 1) * 0.5);
        positions.push(x3, y3, zCrownAt(u) * SCALE); uvs.push(0.1, (u + 1) * 0.5);
      }
      for (let j = 0; j < ySegs; j++) {
        const b0 = base + j * 2;
        const t0 = b0 + 1;
        const b1 = b0 + 2;
        const t1 = b0 + 3;
        if (flip) indices.push(b0, b1, t1, b0, t1, t0);
        else indices.push(b0, t1, b1, b0, t0, t1);
      }
    }
    addFBCap(xMin, false);
    addFBCap(xMax, true);

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
  }

  /**
   * Builds a smooth stepped headstock scoop/ramp transition for Fender-style
   * `6-in-line-stepped` headstocks in mm_top_down_v2 extending RIGHT (+X)
   * from (nutXMm - 1.5mm) to (nutXMm + 23mm).
   */
  function buildSteppedScoopGeometry(THREE, dim, neckTopZMm, fbEdgeZMm, headFaceZMm, headDepthMm, headPts) {
    const xStart = dim.nutXMm - 1.5; // Left (nut side, high)
    const xEnd = dim.nutXMm + 23;    // Right (headstock side, stepped down)
    const steps = 12;
    const SEG = 16;
    const stride = SEG + 1;
    const positions = [];
    const uvs = [];
    const indices = [];

    const headBackZMm = headFaceZMm - headDepthMm;
    const neckBackZMm = neckTopZMm - 15.2;
    const nutHalfW = dim.nutWidth / 2;

    const getBounds = window.TPBlueprint2D && window.TPBlueprint2D.getContourYBoundsAtX;
    const bEnd = getBounds && headPts && headPts.length ? getBounds(headPts, xEnd) : null;
    const endMinY = bEnd ? Math.max(dim.centerY - 34, bEnd.minY + 1.5) : dim.centerY - nutHalfW - 4;
    const endMaxY = bEnd ? Math.min(dim.centerY + 34, bEnd.maxY - 1.5) : dim.centerY + nutHalfW + 1;

    function profileAt(t) {
      // t=0 at nut (xStart), t=1 at headstock face (xEnd)
      const xMm = xStart + (xEnd - xStart) * t;
      const s = 1 - t; // s=1 at nut, s=0 at headstock
      const topCurve = Math.pow(smoothstep(s), 1.45);
      const topZ = headFaceZMm + (fbEdgeZMm - headFaceZMm) * topCurve;
      const backBlend = smoothstep(s);
      const backZ = headBackZMm + (neckBackZMm - headBackZMm) * backBlend;
      const cExp = 0.25 + 0.60 * backBlend;

      const minY = (dim.centerY - nutHalfW) + (endMinY - (dim.centerY - nutHalfW)) * smoothstep(t);
      const maxY = (dim.centerY + nutHalfW) + (endMaxY - (dim.centerY + nutHalfW)) * smoothstep(t);
      const midY = (minY + maxY) / 2;
      const hw = Math.max(12, (maxY - minY) / 2);
      return { xMm, topZ, backZ, cExp, midY, hw };
    }

    // Back C-transition shell (ascending xStart -> xEnd)
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const p = profileAt(t);
      const x3 = to3DX(p.xMm, dim);
      const depth = Math.max(6, p.topZ - p.backZ);
      for (let j = 0; j <= SEG; j++) {
        const phi = (j / SEG) * Math.PI;
        const yMm = p.midY - p.hw * Math.cos(phi);
        const sn = Math.max(0, Math.sin(phi));
        const zMm = p.topZ - depth * Math.pow(sn, p.cExp);
        positions.push(x3, to3DY(yMm, dim), zMm * SCALE);
        uvs.push(t * 0.4, j / SEG);
      }
    }
    for (let i = 0; i < steps; i++) {
      for (let j = 0; j < SEG; j++) {
        const a = i * stride + j;
        const b = (i + 1) * stride + j;
        const c = (i + 1) * stride + j + 1;
        const d = i * stride + j + 1;
        indices.push(a, b, c, a, c, d);
      }
    }

    // Smooth curved top scoop face
    const topBase = positions.length / 3;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const p = profileAt(t);
      const x3 = to3DX(p.xMm, dim);
      positions.push(x3, to3DY(p.midY + p.hw, dim), p.topZ * SCALE); uvs.push(t * 0.4, 0);
      positions.push(x3, to3DY(p.midY - p.hw, dim), p.topZ * SCALE); uvs.push(t * 0.4, 1);
    }
    for (let i = 0; i < steps; i++) {
      const a = topBase + i * 2;
      const b = topBase + (i + 1) * 2;
      const c = topBase + (i + 1) * 2 + 1;
      const d = topBase + i * 2 + 1;
      indices.push(a, b, c, a, c, d);
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
  }

  /**
   * Builds a watertight sculpted back volute/scarf transition behind the nut
   * for angled headstocks in mm_top_down_v2 (+X headstock tilts into -Z via +tiltRad).
   */
  function buildAngledVoluteGeometry(THREE, dim, neckTopZMm, fbEdgeZMm, headDepthMm, tiltRad) {
    const nutX = dim.nutXMm;
    const xStart = nutX - 14; // Neck side (-X)
    const xEnd = nutX + 16;   // Headstock side (+X)
    const steps = 10;
    const SEG = 16;
    const stride = SEG + 1;
    const positions = [];
    const uvs = [];
    const indices = [];

    const hwNut = dim.nutWidth / 2;
    const sinT = Math.sin(tiltRad);
    const cosT = Math.cos(tiltRad);

    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const xMm = xStart + (xEnd - xStart) * t;
      const dx = xMm - nutX; // dx <= 0 on neck, dx > 0 on headstock
      const hw = dx <= 0 ? neckWidthAtDist(dim, -dx) / 2 : hwNut + dx * 0.08;

      const topZ = dx > 0
        ? fbEdgeZMm - dx * Math.tan(tiltRad) - 0.5
        : neckTopZMm;

      const headBackZAtX = fbEdgeZMm - dx * sinT - headDepthMm * cosT;
      const neckBackZAtX = neckTopZMm - 15.2 - Math.max(0, -dx) * 0.01;
      const blend = smoothstep(t); // 0 on neck -> 1 on headstock
      const voluteBump = Math.sin(t * Math.PI) * 1.4;
      const backZ = neckBackZAtX + (headBackZAtX - neckBackZAtX) * blend - voluteBump;
      const depth = Math.max(8, topZ - backZ);
      const cExp = 0.85 - 0.43 * blend;
      const x3 = to3DX(xMm, dim);

      for (let j = 0; j <= SEG; j++) {
        const phi = (j / SEG) * Math.PI;
        const yMm = dim.centerY - hw * Math.cos(phi);
        const s = Math.max(0, Math.sin(phi));
        const zMm = topZ - depth * Math.pow(s, cExp);
        positions.push(x3, to3DY(yMm, dim), zMm * SCALE);
        uvs.push(t * 0.5, j / SEG);
      }
    }

    for (let i = 0; i < steps; i++) {
      for (let j = 0; j < SEG; j++) {
        const a = i * stride + j;
        const b = (i + 1) * stride + j;
        const c = (i + 1) * stride + j + 1;
        const d = i * stride + j + 1;
        indices.push(a, b, c, a, c, d);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
  }

  function buildArchedFretMesh(THREE, widthMm, crownMm, mat) {
    const segs = 6;
    const hw = (widthMm / 2) * SCALE;
    const fretHalfX = 0.72 * SCALE;
    const fretH = 1.15 * SCALE;
    const positions = [];
    const indices = [];

    for (let j = 0; j <= segs; j++) {
      const u = -1 + (2 * j) / segs;
      const y = u * hw;
      const zBase = (crownMm * (1 - u * u)) * SCALE;
      const zTop = zBase + fretH;
      positions.push(
        -fretHalfX, y, zBase,
        fretHalfX, y, zBase,
        fretHalfX, y, zTop,
        -fretHalfX, y, zTop
      );
    }

    for (let j = 0; j < segs; j++) {
      const a = j * 4;
      const b = (j + 1) * 4;
      indices.push(a + 3, a + 2, b + 2, a + 3, b + 2, b + 3);
      indices.push(a + 1, b + 1, b + 2, a + 1, b + 2, a + 2);
      indices.push(a + 0, a + 3, b + 3, a + 0, b + 3, b + 0);
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return new THREE.Mesh(geo, mat);
  }

  function createRoundedRectShape(THREE, w3, h3, cornerRadius) {
    const hw = w3 / 2;
    const hh = h3 / 2;
    const r = Math.max(0.002, Math.min(cornerRadius, hw * 0.96, hh * 0.48));
    const s = new THREE.Shape();
    s.moveTo(-hw + r, -hh);
    s.lineTo(hw - r, -hh);
    s.absarc(hw - r, -hh + r, r, -Math.PI / 2, 0, false);
    s.lineTo(hw, hh - r);
    s.absarc(hw - r, hh - r, r, 0, Math.PI / 2, false);
    s.lineTo(-hw + r, hh);
    s.absarc(-hw + r, hh - r, r, Math.PI / 2, Math.PI, false);
    s.lineTo(-hw, -hh + r);
    s.absarc(-hw + r, -hh + r, r, Math.PI, Math.PI * 1.5, false);
    s.closePath();
    return s;
  }

  /**
   * Sculpted acoustic belly-bridge shape in mm_top_down_v2:
   * straight front edge toward neck (+X, right), rounded belly + pins toward tail (-X, left).
   */
  function createAcousticBridgeShape(THREE, w3, h3) {
    const hw = w3 / 2;
    const hh = h3 / 2;
    const s = new THREE.Shape();
    s.moveTo(hw, -hh * 0.34);
    s.quadraticCurveTo(hw * 0.72, -hh * 0.96, hw * 0.32, -hh);
    s.lineTo(-hw * 0.68, -hh * 0.88);
    s.quadraticCurveTo(-hw, -hh * 0.38, -hw, 0);
    s.quadraticCurveTo(-hw, hh * 0.38, -hw * 0.68, hh * 0.88);
    s.lineTo(hw * 0.32, hh);
    s.quadraticCurveTo(hw * 0.72, hh * 0.96, hw, hh * 0.34);
    s.closePath();
    return s;
  }

  function buildStringSegment(THREE, p1, p2, radius, mat) {
    const dir = new THREE.Vector3().subVectors(p2, p1);
    const len = dir.length();
    if (len < 1e-4) return null;
    const geo = new THREE.CylinderGeometry(radius, radius, len, 6);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.copy(p1).addScaledVector(dir, 0.5);
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
    return mesh;
  }

  function buildStrapButton(THREE, metalMat, darkMat) {
    const btnGroup = new THREE.Group();
    // Felt washer + tapered chrome barrel + flared cap along +Y local axis
    const felt = new THREE.Mesh(new THREE.CylinderGeometry(5.6 * SCALE, 5.6 * SCALE, 1.4 * SCALE, 14), darkMat);
    felt.position.y = 0.7 * SCALE;
    const neck = new THREE.Mesh(new THREE.CylinderGeometry(3.6 * SCALE, 4.8 * SCALE, 6.2 * SCALE, 16), metalMat);
    neck.position.y = 4.5 * SCALE;
    const flange = new THREE.Mesh(new THREE.CylinderGeometry(6.2 * SCALE, 4.2 * SCALE, 3.0 * SCALE, 16), metalMat);
    flange.position.y = 8.6 * SCALE;
    btnGroup.add(felt, neck, flange);
    return btnGroup;
  }

  function buildBoatJackPlate(THREE, metalMat, darkHoleMat) {
    const g = new THREE.Group();
    // Iconic Stratocaster elongated boat-shaped chrome plate
    const s = new THREE.Shape();
    const L = 38 * SCALE;
    const W = 14.5 * SCALE;
    s.moveTo(-L, 0);
    s.quadraticCurveTo(-L * 0.55, W, 0, W);
    s.quadraticCurveTo(L * 0.55, W, L, 0);
    s.quadraticCurveTo(L * 0.55, -W, 0, -W);
    s.quadraticCurveTo(-L * 0.55, -W, -L, 0);
    s.closePath();

    const plateGeo = new THREE.ExtrudeGeometry(s, {
      depth: 1.8 * SCALE,
      bevelEnabled: true,
      bevelThickness: 0.6 * SCALE,
      bevelSize: 0.6 * SCALE,
      bevelSegments: 2,
      curveSegments: 16
    });
    const plate = new THREE.Mesh(plateGeo, metalMat);
    plate.position.z = 0.4 * SCALE;
    g.add(plate);

    // Recessed dark scoop pocket
    const recessGeo = new THREE.SphereGeometry(10.5 * SCALE, 16, 10);
    recessGeo.scale(1.65, 0.78, 0.22);
    const recess = new THREE.Mesh(recessGeo, darkHoleMat);
    recess.position.set(-2 * SCALE, 0, 2.2 * SCALE);
    g.add(recess);

    // 45-degree angled output jack bushing + hex nut + 1/4" socket hole
    const jackHolder = new THREE.Group();
    jackHolder.position.set(5 * SCALE, 0, 3.4 * SCALE);
    jackHolder.rotation.y = -Math.PI / 4; // 45° angled opening toward tail/bottom-left
    const nutGeo = new THREE.CylinderGeometry(5.6 * SCALE, 5.6 * SCALE, 3.2 * SCALE, 6).rotateX(Math.PI / 2);
    const nut = new THREE.Mesh(nutGeo, metalMat);
    const barrelGeo = new THREE.CylinderGeometry(4.4 * SCALE, 4.4 * SCALE, 5.2 * SCALE, 14).rotateX(Math.PI / 2);
    const barrel = new THREE.Mesh(barrelGeo, metalMat);
    barrel.position.z = 1.4 * SCALE;
    const holeGeo = new THREE.CylinderGeometry(3.2 * SCALE, 3.2 * SCALE, 6.2 * SCALE, 12).rotateX(Math.PI / 2);
    const hole = new THREE.Mesh(holeGeo, darkHoleMat);
    hole.position.z = 1.5 * SCALE;
    jackHolder.add(nut, barrel, hole);
    g.add(jackHolder);

    // Dual chrome mounting screws at boat tips
    const screwGeo = new THREE.SphereGeometry(2.0 * SCALE, 10, 6);
    screwGeo.scale(1, 1, 0.55);
    [-L * 0.78, L * 0.78].forEach((sx) => {
      const sc = new THREE.Mesh(screwGeo, metalMat);
      sc.position.set(sx, 0, 2.7 * SCALE);
      g.add(sc);
    });

    // Follow Strat lower-bout curve cleanly
    g.rotation.z = 0.42;
    return g;
  }

  function buildTunerAssembly(THREE, tuner, style, headDepthMm, mats) {
    const tGroup = new THREE.Group();
    const isVintage = style === '3+3-angled';
    const dirY = tuner.side === 'top' ? 1 : -1; // top (smaller yMm) -> +Y in 3D
    const rBush = Math.max(4.6, (tuner.diameterMm || 14) * 0.42) * SCALE;

    // 1. Front hex bushing + washer (flush on headstock top face localZ = 0)
    const washerGeo = new THREE.CylinderGeometry(rBush * 1.08, rBush * 1.14, 0.9 * SCALE, 16);
    washerGeo.rotateX(Math.PI / 2);
    const washer = new THREE.Mesh(washerGeo, mats.metal);
    washer.position.z = 0.45 * SCALE;
    tGroup.add(washer);

    const hexGeo = new THREE.CylinderGeometry(rBush * 0.82, rBush * 0.82, 2.2 * SCALE, 6);
    hexGeo.rotateX(Math.PI / 2);
    const hexNut = new THREE.Mesh(hexGeo, mats.metal);
    hexNut.position.z = 1.6 * SCALE;
    tGroup.add(hexNut);

    // 2. Metal tuning post sticking out +Z
    const postH = 14.8 * SCALE;
    const postGeo = new THREE.CylinderGeometry(2.85 * SCALE, 3.05 * SCALE, postH, 14);
    postGeo.rotateX(Math.PI / 2);
    const post = new THREE.Mesh(postGeo, mats.metal);
    post.position.z = postH / 2;
    tGroup.add(post);

    const capGeo = new THREE.CylinderGeometry(3.3 * SCALE, 2.9 * SCALE, 1.8 * SCALE, 14);
    capGeo.rotateX(Math.PI / 2);
    const cap = new THREE.Mesh(capGeo, mats.metal);
    cap.position.z = postH - 0.6 * SCALE;
    tGroup.add(cap);

    // 3. Rear gear housing on headstock underside (localZ = -headDepthMm)
    const housingDepth = 9.0 * SCALE;
    const housingGeo = new THREE.BoxGeometry(13.5 * SCALE, 14.5 * SCALE, housingDepth);
    const housing = new THREE.Mesh(housingGeo, mats.metal);
    housing.position.z = -(headDepthMm * SCALE) - housingDepth / 2 + 0.5 * SCALE;
    tGroup.add(housing);

    // 4. Outward stem + peg button extending past headstock edge
    const distToEdgeMm = Math.max(9, Math.abs((tuner.edgeY !== undefined ? tuner.edgeY : tuner.yMm - dirY * 13) - tuner.yMm));
    const stemLenMm = distToEdgeMm + 11;
    const stemZ = -(headDepthMm * SCALE) - housingDepth * 0.46;

    const stemGeo = new THREE.CylinderGeometry(2.0 * SCALE, 2.2 * SCALE, stemLenMm * SCALE, 10);
    const stem = new THREE.Mesh(stemGeo, mats.metal);
    stem.position.set(0, dirY * (stemLenMm * 0.5) * SCALE, stemZ);
    tGroup.add(stem);

    const btnY = dirY * (stemLenMm + 5.2) * SCALE;
    let buttonMesh;
    if (isVintage) {
      const ks = new THREE.Shape();
      const bw = 7.8 * SCALE;
      const bh = 5.4 * SCALE;
      ks.moveTo(-bw * 0.62, -bh);
      ks.lineTo(bw * 0.62, -bh);
      ks.lineTo(bw, bh);
      ks.lineTo(-bw, bh);
      ks.closePath();
      const ksGeo = new THREE.ExtrudeGeometry(ks, {
        depth: 3.6 * SCALE,
        bevelEnabled: true,
        bevelThickness: 1.0 * SCALE,
        bevelSize: 0.9 * SCALE,
        bevelSegments: 2
      });
      ksGeo.translate(0, 0, -1.8 * SCALE);
      buttonMesh = new THREE.Mesh(ksGeo, mats.vintagePeg);
      if (dirY < 0) buttonMesh.rotation.z = Math.PI;
    } else {
      const ovalGeo = new THREE.SphereGeometry(6.8 * SCALE, 14, 10);
      ovalGeo.scale(1.18, 0.78, 0.42);
      buttonMesh = new THREE.Mesh(ovalGeo, mats.metal);
    }
    buttonMesh.position.set(0, btnY, stemZ);
    buttonMesh.rotation.y = -0.22;
    tGroup.add(buttonMesh);

    return {
      group: tGroup,
      wrapLocalZ: 10.2 * SCALE
    };
  }

  function buildGuitarMeshGroup(THREE, guitar, opts) {
    opts = opts || {};
    const spec = normalizeSpec(guitar.blueprintSpec);
    const dim = getDimensions(spec, guitar);
    const BP2D = window.TPBlueprint2D;
    const group = new THREE.Group();
    group.name = `guitar-${guitar.id || 'model'}`;
    const createdTextures = [];
    group.userData.textures = createdTextures;

    const isAcoustic = guitar.guitarType === 'acoustic' ||
      dim.bodyThickness >= 80 ||
      (Array.isArray(spec.pickups) && spec.pickups.some((p) => String(p.type || '').toLowerCase() === 'soundhole'));

    const headStyle = BP2D && typeof BP2D.inferHeadstockStyle === 'function'
      ? BP2D.inferHeadstockStyle(spec, guitar)
      : (isAcoustic ? '3+3-angled' : '6-in-line-stepped');

    const bridgeKind = BP2D && typeof BP2D.resolveBridgeKind === 'function'
      ? BP2D.resolveBridgeKind(spec, guitar)
      : (isAcoustic ? 'acoustic-saddle' : 'strat-tremolo');
    const isFloyd = bridgeKind === 'floyd-rose';
    const isTele = bridgeKind === 'tele-ashtray';
    const isJmTrem = bridgeKind === 'jazzmaster-tremolo';
    const isBoltOn = BP2D && typeof BP2D.isBoltOnGuitar === 'function'
      ? BP2D.isBoltOnGuitar(guitar, headStyle, isAcoustic)
      : (!isAcoustic && headStyle !== '3+3-angled');
    const knobStyle = BP2D && typeof BP2D.resolveKnobStyle === 'function'
      ? BP2D.resolveKnobStyle(guitar, headStyle, isTele)
      : (isTele ? 'knurled-dome' : (headStyle === '3+3-angled' ? 'top-hat' : 'bell'));

    const tuners = BP2D && typeof BP2D.resolveTuners === 'function'
      ? BP2D.resolveTuners(spec, dim, guitar)
      : [];
    const mappedTuners = BP2D && typeof BP2D.mapStringsToTuners === 'function'
      ? BP2D.mapStringsToTuners(tuners, headStyle)
      : [];
    const headPts = BP2D && typeof BP2D.sampleSvgPathPoints === 'function'
      ? BP2D.sampleSvgPathPoints(spec.headstockContourSvgPath, 12)
      : [];
    const bodyPtsMm = BP2D && typeof BP2D.sampleSvgPathPoints === 'function'
      ? BP2D.sampleSvgPathPoints(spec.bodyContourSvgPath, 10)
      : [];
    const bodyPts3D = bodyPtsMm.map(([x, y]) => [to3DX(x, dim), to3DY(y, dim)]);

    const bodyShapeModel = `${guitar.bodyShape || ''} ${guitar.model || ''}`;
    const isCarvedTop = !isAcoustic && dim.bodyThickness >= 49;
    const isAngularFlatBody = /(rhoads|king\s*v|flying\s*v|explorer|eclipse|ec-?1000|single\s*cut)/i.test(bodyShapeModel);
    const hasComfortContours = !isAcoustic && !isCarvedTop && !isTele && !isAngularFlatBody && dim.bodyThickness > 38;
    const bodyDepthMm = Math.max(22, dim.bodyThickness);
    const bodyDepth = bodyDepthMm * SCALE;
    const cy = dim.centerY;

    // Precompute smooth contour distance field once for both C2 carved archtop & 1024px contour burst
    const bodyDistField = bodyPts3D.length >= 6 ? buildBodyDistanceField(bodyPts3D, 96, 96) : null;

    // C2 smooth carved-top arch elevation function (mm): mirror-smooth recurve -> center dome, 0 at binding rim
    function archHeightMmAt3D(x3, y3) {
      if (!isCarvedTop || !bodyDistField) return 0;
      const dRaw = bodyDistField.sampleRawMm(x3, y3);
      if (dRaw <= 0.1) return 0;
      const dSmooth = bodyDistField.sampleSmoothMm(x3, y3);
      // Pin outer rim smoothly to 0 so binding stays level, blend into C2 smoothed interior
      const rimPin = smoothstep(dRaw / 14.0);
      const dEff = dRaw * (1 - rimPin) + dSmooth * rimPin;
      const t = smoothstep(dEff / 74.0);
      // Classic Les Paul gentle recurve + proud 11mm center arch
      return Math.pow(t, 1.35) * 11.2;
    }
    function surfaceZMm(xMm, yMm) {
      if (!isCarvedTop) return 0;
      return archHeightMmAt3D(to3DX(xMm, dim), to3DY(yMm, dim));
    }

    // ---- Procedural PBR Materials ----
    const bodyColorHex = resolveBodyColor(guitar, opts, isAcoustic);
    const darkAcoustic = isAcoustic && isDarkAcoustic(guitar);
    const bodyMeta = `${guitar.colorName || ''} ${guitar.model || ''}`;
    const isGoldHardware = !opts.tintColor && /gold\s*hardware/i.test(bodyMeta);
    const isBlackHardware = !opts.tintColor && (isFloyd || /rhoads|king\s*v|dinky|horizon|eclipse/i.test(`${guitar.brand || ''} ${bodyShapeModel}`)) && !isGoldHardware;

    const bodyTex = opts.tintColor
      ? { map: null, roughnessMap: createClearcoatRoughnessMap(THREE, 0.24, 0.06, 101, createdTextures) }
      : (isAcoustic
        ? createAcousticTopTextures(THREE, guitar, darkAcoustic, bodyDistField, createdTextures)
        : createElectricBodyTextures(THREE, guitar, dim, bodyColorHex, bodyDistField, createdTextures));

    const bodyTopMat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(bodyTex.map ? '#FFFFFF' : bodyColorHex),
      map: bodyTex.map || null,
      roughnessMap: bodyTex.roughnessMap || null,
      roughness: isAcoustic ? (darkAcoustic ? 0.90 : 0.86) : (bodyTex.roughnessMap ? 0.94 : 0.20),
      metalness: opts.tintColor ? 0.12 : (isAcoustic ? 0.02 : 0.06),
      clearcoat: isAcoustic ? (darkAcoustic ? 0.34 : 0.58) : 0.90,
      clearcoatRoughness: isAcoustic ? 0.20 : 0.09
    });

    const bodyBackTex = (!isAcoustic && !opts.tintColor)
      ? createElectricBackTextures(THREE, guitar, dim, bodyColorHex, isCarvedTop, bodyDistField, createdTextures)
      : { map: null, roughnessMap: null, sideColor: bodyColorHex };

    const bodyBackMat = (!isAcoustic && !opts.tintColor && bodyBackTex.map)
      ? new THREE.MeshPhysicalMaterial({
          color: new THREE.Color('#FFFFFF'),
          map: bodyBackTex.map,
          roughnessMap: bodyBackTex.roughnessMap || bodyTex.roughnessMap || null,
          roughness: 0.92,
          metalness: 0.05,
          clearcoat: 0.86,
          clearcoatRoughness: 0.11
        })
      : bodyTopMat;

    const bodySideMat = (!isAcoustic && !opts.tintColor)
      ? new THREE.MeshPhysicalMaterial({
          color: new THREE.Color(bodyBackTex.sideColor || bodyColorHex),
          roughnessMap: bodyTex.roughnessMap || null,
          roughness: 0.88,
          metalness: 0.05,
          clearcoat: 0.86,
          clearcoatRoughness: 0.12
        })
      : bodyTopMat;

    const sideWoodTex = opts.tintColor
      ? { map: null, roughnessMap: null }
      : createWoodGrainTextures(THREE, darkAcoustic ? 'ebony' : 'mahogany', hashString(guitar.id || 'side') + 5, createdTextures);
    const acousticSideMat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(sideWoodTex.map ? '#FFFFFF' : (opts.tintColor ? bodyColorHex : (darkAcoustic ? '#181C24' : '#5D2B1B'))),
      map: sideWoodTex.map || null,
      roughnessMap: sideWoodTex.roughnessMap || null,
      roughness: sideWoodTex.roughnessMap ? 0.92 : 0.38,
      metalness: 0.02,
      clearcoat: 0.45,
      clearcoatRoughness: 0.24
    });

    const bindingMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#F2E6CE'),
      roughness: 0.34,
      metalness: 0.04
    });

    const neckWoodType = resolveNeckWoodType(guitar);
    const hasSkunkStripe = !isAcoustic && isBoltOn && (neckWoodType === 'maple' || neckWoodType === 'roasted-maple');
    const neckTex = createWoodGrainTextures(THREE, neckWoodType, hashString(guitar.id || 'neck') + 11, createdTextures, { highRes: true });
    const neckMat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color('#FFFFFF'),
      map: neckTex.map || null,
      roughnessMap: neckTex.roughnessMap || null,
      roughness: 0.90,
      metalness: 0.02,
      clearcoat: neckWoodType === 'mahogany' ? 0.56 : 0.26,
      clearcoatRoughness: 0.28
    });

    const neckShaftTex = hasSkunkStripe
      ? createWoodGrainTextures(THREE, neckWoodType, hashString(guitar.id || 'neck') + 11, createdTextures, { highRes: true, skunkStripe: true })
      : null;
    const neckShaftMat = neckShaftTex
      ? new THREE.MeshPhysicalMaterial({
          color: new THREE.Color('#FFFFFF'),
          map: neckShaftTex.map,
          roughnessMap: neckShaftTex.roughnessMap,
          roughness: 0.90,
          metalness: 0.02,
          clearcoat: 0.28,
          clearcoatRoughness: 0.26
        })
      : neckMat;

    const headFaceMat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color('#14171F'),
      roughness: 0.20,
      metalness: 0.05,
      clearcoat: 0.85,
      clearcoatRoughness: 0.12
    });

    const fbWoodType = resolveFretboardWoodType(guitar);
    const fbTex = createWoodGrainTextures(THREE, fbWoodType, hashString(guitar.id || 'fb') + 23, createdTextures, { highRes: true });
    const fretboardMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#FFFFFF'),
      map: fbTex.map || null,
      roughnessMap: fbTex.roughnessMap || null,
      roughness: 0.92,
      metalness: 0.04
    });

    const metalMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(isGoldHardware ? '#E5BC5E' : '#E2E8F0'),
      roughness: isGoldHardware ? 0.20 : 0.17,
      metalness: 0.92
    });
    const chromeMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#E2E8F0'),
      roughness: 0.16,
      metalness: 0.94
    });
    const hwMat = isBlackHardware
      ? new THREE.MeshStandardMaterial({ color: new THREE.Color('#1F242E'), roughness: 0.26, metalness: 0.86 })
      : metalMat;
    const brassMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#D8AD4C'),
      roughness: 0.22,
      metalness: 0.90
    });
    const darkMetalMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#1A1F29'),
      roughness: 0.34,
      metalness: 0.44
    });
    const ivoryMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#F3ECDC'),
      roughness: 0.30,
      metalness: 0.04
    });
    const vintagePegMat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color('#EBE1C7'),
      roughness: 0.26,
      metalness: 0.04,
      clearcoat: 0.48,
      clearcoatRoughness: 0.20
    });
    const darkHoleMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#090707'),
      roughness: 0.95,
      metalness: 0.0
    });
    const innerWoodMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#3C2215'),
      roughness: 0.86,
      metalness: 0.0
    });
    const spruceBraceMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#D5AE74'),
      roughness: 0.72,
      metalness: 0.02
    });
    const stringMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#EEF2F6'),
      roughness: 0.20,
      metalness: 0.92
    });

    // =========================================================================
    // 1. BODY (Top face at Z = 0 [+ arch for carved top], back at Z = -bodyDepth)
    // =========================================================================
    const soundholeSpec = Array.isArray(spec.pickups)
      ? spec.pickups.find((p) => String(p.type || '').toLowerCase() === 'soundhole')
      : null;

    if (isAcoustic && soundholeSpec) {
      const shX = to3DX(num(soundholeSpec.xMm, dim.totalLength * 0.34), dim);
      const shY = to3DY(num(soundholeSpec.yMm, cy), dim);
      const shR = (Math.min(num(soundholeSpec.widthMm, 100), num(soundholeSpec.heightMm, 100)) / 2) * SCALE;

      const topPlateThick = 3.6 * SCALE;
      const backPlateThick = 3.6 * SCALE;
      const sideHeight = Math.max(0.12, bodyDepth - topPlateThick - backPlateThick);

      // 1a. Back plate (mahogany/ebony grain + cream back binding)
      const backShapes = svgPathToThreeShapes(THREE, spec.bodyContourSvgPath, dim);
      if (backShapes.length > 0) {
        const backBevel = 1.0 * SCALE;
        const backGeo = new THREE.ExtrudeGeometry(backShapes, {
          depth: Math.max(0.012, backPlateThick - backBevel * 2),
          bevelEnabled: true,
          bevelThickness: backBevel,
          bevelSize: 0.9 * SCALE,
          bevelSegments: 2,
          curveSegments: 28
        });
        normalizePlanarUVs(THREE, backGeo, { rimMode: 'wrap' });
        const backMesh = new THREE.Mesh(backGeo, [acousticSideMat, bindingMat]);
        backMesh.position.z = -(bodyDepth - backBevel);
        group.add(backMesh);
      }

      // 1b. Continuous seamless acoustic sides (with wide interior cavity under soundhole)
      const sideShapes = svgPathToThreeShapes(THREE, spec.bodyContourSvgPath, dim);
      if (sideShapes.length > 0) {
        const holePath = new THREE.Path();
        holePath.absarc(shX, shY, shR * 1.48, 0, Math.PI * 2, true);
        sideShapes[0].holes.push(holePath);
        const sideGeo = new THREE.ExtrudeGeometry(sideShapes, {
          depth: sideHeight,
          bevelEnabled: false,
          curveSegments: 28
        });
        normalizePlanarUVs(THREE, sideGeo, { rimMode: 'wrap' });
        const sideMesh = new THREE.Mesh(sideGeo, [darkHoleMat, acousticSideMat]);
        sideMesh.position.z = -(bodyDepth - backPlateThick);
        group.add(sideMesh);
      }

      // 1c. Bookmatched spruce soundboard top plate with real circular soundhole + cream binding
      const topShapes = svgPathToThreeShapes(THREE, spec.bodyContourSvgPath, dim);
      if (topShapes.length > 0) {
        const holePath = new THREE.Path();
        holePath.absarc(shX, shY, shR, 0, Math.PI * 2, true);
        topShapes[0].holes.push(holePath);
        const topBevel = 1.0 * SCALE;
        const topGeo = new THREE.ExtrudeGeometry(topShapes, {
          depth: Math.max(0.012, topPlateThick - topBevel * 2),
          bevelEnabled: true,
          bevelThickness: topBevel,
          bevelSize: 0.9 * SCALE,
          bevelSegments: 3,
          curveSegments: 28
        });
        normalizePlanarUVs(THREE, topGeo, { rimMode: 'wrap' });
        const topMesh = new THREE.Mesh(topGeo, [bodyTopMat, bindingMat]);
        topMesh.position.z = -(topPlateThick - topBevel);
        group.add(topMesh);
      }

      // 1d. Soundhole Interior: warm inner back floor + vintage cream soundhole label + X-bracing bars
      const innerBackZ = -(bodyDepth * 0.56);
      const cavityBack = new THREE.Mesh(new THREE.CircleGeometry(shR * 1.46, 36), innerWoodMat);
      cavityBack.position.set(shX, shY, innerBackZ);
      group.add(cavityBack);

      // Center back reinforcement strip inside cavity
      const backStrip = new THREE.Mesh(new THREE.BoxGeometry(shR * 2.4, 9.5 * SCALE, 1.8 * SCALE), spruceBraceMat);
      backStrip.position.set(shX, shY, innerBackZ + 1.0 * SCALE);
      group.add(backStrip);

      // Vintage cream paper soundhole label glued to inner back directly below soundhole
      const labelTex = createAcousticLabelTexture(THREE, guitar, createdTextures);
      if (labelTex) {
        const labelMat = new THREE.MeshStandardMaterial({
          map: labelTex,
          roughness: 0.85,
          metalness: 0.0
        });
        const labelMesh = new THREE.Mesh(new THREE.PlaneGeometry(shR * 1.28, shR * 0.82), labelMat);
        labelMesh.position.set(shX - shR * 0.05, shY, innerBackZ + 2.2 * SCALE);
        group.add(labelMesh);
      }

      // Internal Spruce X-Bracing & Upper Transverse Brace peeking authentically along soundhole rim
      // (Real X-bracing crosses behind the soundhole toward the bridge so the soundhole & label stay unobstructed)
      const braceZ = -(topPlateThick + 5.6 * SCALE);
      const xCrossX = shX - shR * 1.38;
      const xBraceLen = shR * 2.55;
      const braceGeo = new THREE.BoxGeometry(xBraceLen, 6.4 * SCALE, 8.2 * SCALE);
      const braceA = new THREE.Mesh(braceGeo, spruceBraceMat);
      braceA.position.set(xCrossX + shR * 0.56, shY + shR * 0.54, braceZ);
      braceA.rotation.z = 0.72;
      const braceB = new THREE.Mesh(braceGeo, spruceBraceMat);
      braceB.position.set(xCrossX + shR * 0.56, shY - shR * 0.54, braceZ);
      braceB.rotation.z = -0.72;
      const upperBar = new THREE.Mesh(new THREE.BoxGeometry(7.6 * SCALE, shR * 2.25, 8.2 * SCALE), spruceBraceMat);
      upperBar.position.set(shX + shR * 1.04, shY, braceZ);
      group.add(braceA, braceB, upperBar);

      // Multi-ring rosette
      const rosetteOuter = new THREE.Mesh(
        new THREE.RingGeometry(shR + 1.2 * SCALE, shR + 9.5 * SCALE, 48),
        new THREE.MeshStandardMaterial({ color: '#EAD8BA', roughness: 0.42, metalness: 0.04 })
      );
      rosetteOuter.position.set(shX, shY, 0.14 * SCALE);
      group.add(rosetteOuter);

      const rosetteMid = new THREE.Mesh(
        new THREE.RingGeometry(shR + 3.4 * SCALE, shR + 7.2 * SCALE, 48),
        new THREE.MeshStandardMaterial({ color: darkAcoustic ? '#38BDF8' : '#261812', roughness: 0.35, metalness: 0.15 })
      );
      rosetteMid.position.set(shX, shY, 0.22 * SCALE);
      group.add(rosetteMid);

      const rosetteInner = new THREE.Mesh(
        new THREE.RingGeometry(shR + 4.4 * SCALE, shR + 6.1 * SCALE, 48),
        new THREE.MeshStandardMaterial({ color: '#F5E7CE', roughness: 0.35, metalness: 0.08 })
      );
      rosetteInner.position.set(shX, shY, 0.28 * SCALE);
      group.add(rosetteInner);
    } else {
      // Electric solid body: Watertight isotropic Delaunay caps + smooth C2 archtop/contours + multi-material groups
      const bodyShapes = svgPathToThreeShapes(THREE, spec.bodyContourSvgPath, dim);
      if (bodyShapes.length > 0) {
        const bevelT = isCarvedTop
          ? Math.min(3.6 * SCALE, bodyDepth * 0.08)
          : (isTele ? Math.min(3.2 * SCALE, bodyDepth * 0.08) : Math.min(6.0 * SCALE, bodyDepth * 0.14));
        const bevelS = isCarvedTop ? 2.4 * SCALE : (isTele ? 2.5 * SCALE : 4.8 * SCALE);

        const bbMinX = bodyDistField ? bodyDistField.minX : to3DX(0, dim);
        const bbSpanX = bodyDistField ? bodyDistField.spanX : (dim.bodyLength * SCALE);
        const bbMinY = bodyDistField ? bodyDistField.minY : to3DY(dim.bodyWidth, dim);
        const bbSpanY = bodyDistField ? bodyDistField.spanY : (dim.bodyWidth * SCALE);

        function zTopBody(x3, y3) {
          if (isCarvedTop) {
            return archHeightMmAt3D(x3, y3) * SCALE;
          }
          if (hasComfortContours) {
            const u = (x3 - bbMinX) / bbSpanX;
            const v = (y3 - bbMinY) / bbSpanY;
            if (v > 0.69 && u < 0.58) {
              const vMask = smoothstep((v - 0.70) / 0.22);
              const uMask = smoothstep((0.56 - u) / 0.25) * smoothstep((u + 0.06) / 0.16);
              const diag = smoothstep((v - 0.70) / 0.27 + (0.40 - u) * 0.38 - 0.08);
              return -vMask * uMask * diag * (13.0 * SCALE);
            }
          }
          return 0;
        }

        function zBackBody(x3, y3) {
          let z = -bodyDepth;
          if (hasComfortContours) {
            const u = (x3 - bbMinX) / bbSpanX;
            const v = (y3 - bbMinY) / bbSpanY;
            if (v > 0.46 && u > 0.12 && u < 0.80) {
              const bU = Math.sin(clamp((u - 0.12) / 0.68, 0, 1) * Math.PI);
              const bV = smoothstep((v - 0.46) / 0.36);
              z += bU * bV * (15.0 * SCALE);
            }
          }
          return z;
        }

        const hasTopBinding = isCarvedTop && !opts.tintColor;
        let bodyGeo = buildSculptedBodyGeometry(THREE, bodyShapes[0], {
          zTopFn: zTopBody,
          zBackFn: zBackBody,
          bevelT,
          bevelS,
          bevelSegments: 4,
          gridStep: isCarvedTop ? (10.5 * SCALE) : (12.0 * SCALE),
          hasTopBinding
        });

        let bodyMesh;
        if (bodyGeo) {
          const matArray = [bodyTopMat, bodySideMat, bodyBackMat, bindingMat];
          bodyMesh = new THREE.Mesh(bodyGeo, matArray);
        } else {
          // Ultra-safe ExtrudeGeometry fallback if contour is degenerate
          const fbGeo = new THREE.ExtrudeGeometry(bodyShapes, {
            depth: Math.max(0.08, bodyDepth - bevelT * 2),
            bevelEnabled: true,
            bevelThickness: bevelT,
            bevelSize: bevelS,
            bevelSegments: 4,
            curveSegments: 32
          });
          fbGeo.translate(0, 0, -(bodyDepth - bevelT));
          normalizePlanarUVs(THREE, fbGeo, { rimMode: 'planar' });
          bodyMesh = new THREE.Mesh(fbGeo, bodyTopMat);
        }
        bodyMesh.castShadow = true;
        bodyMesh.receiveShadow = true;
        group.add(bodyMesh);

        // Rear Body Hardware Details (visible from Back view)
        if (!opts.tintColor) {
          const backZ = -bodyDepth - 0.35 * SCALE;
          if (bridgeKind === 'strat-tremolo' || bridgeKind === 'floyd-rose') {
            // Tremolo spring cavity backplate + 6 screws + string slot (verify all 4 corners stay inside body contour!)
            const pip = BP2D && BP2D.pointInPolygon2D;
            let cavWMm = 132;
            let cavHMm = 80;
            let cavXMm = clamp(dim.bridgeSaddleX - 10, 80, dim.bodyLength - 85);
            let fitsInside = true;
            if (pip && bodyPtsMm.length >= 6) {
              fitsInside = false;
              const candidates = [
                [cavXMm, 132, 80],
                [cavXMm + 18, 120, 74],
                [cavXMm + 30, 108, 68],
                [cavXMm + 42, 96, 62]
              ];
              for (let ci = 0; ci < candidates.length; ci++) {
                const [tx, tw, th] = candidates[ci];
                const hw = tw * 0.5 + 5;
                const hh = th * 0.5 + 5;
                if (pip(tx - hw, cy - hh, bodyPtsMm) &&
                    pip(tx + hw, cy - hh, bodyPtsMm) &&
                    pip(tx + hw, cy + hh, bodyPtsMm) &&
                    pip(tx - hw, cy + hh, bodyPtsMm)) {
                  cavXMm = tx;
                  cavWMm = tw;
                  cavHMm = th;
                  fitsInside = true;
                  break;
                }
              }
            }
            if (fitsInside) {
              const cavW = cavWMm * SCALE;
              const cavH = cavHMm * SCALE;
              const cavShape = createRoundedRectShape(THREE, cavW, cavH, 7 * SCALE);
              const cavGeo = new THREE.ExtrudeGeometry(cavShape, { depth: 1.4 * SCALE, bevelEnabled: false, curveSegments: 10 });
              const cavMat = (isFloyd || /black|dark/i.test(bodyMeta)) ? darkMetalMat : ivoryMat;
              const cavMesh = new THREE.Mesh(cavGeo, cavMat);
              cavMesh.position.set(to3DX(cavXMm, dim), to3DY(cy, dim), backZ - 1.4 * SCALE);
              group.add(cavMesh);

              const slotMesh = new THREE.Mesh(new THREE.BoxGeometry(10 * SCALE, Math.min(48, cavHMm * 0.6) * SCALE, 0.8 * SCALE), darkHoleMat);
              slotMesh.position.set(to3DX(cavXMm + 14, dim), to3DY(cy, dim), backZ - 1.6 * SCALE);
              group.add(slotMesh);

              const scGeo = new THREE.CylinderGeometry(1.5 * SCALE, 1.5 * SCALE, 0.6 * SCALE, 8).rotateX(Math.PI / 2);
              [-cavW * 0.43, 0, cavW * 0.43].forEach((ox) => {
                [-cavH * 0.41, cavH * 0.41].forEach((oy) => {
                  const sc = new THREE.Mesh(scGeo, chromeMat);
                  sc.position.set(to3DX(cavXMm, dim) + ox, to3DY(cy, dim) + oy, backZ - 1.55 * SCALE);
                  group.add(sc);
                });
              });
            }
          } else if (isTele) {
            // 6 chrome string-through-body ferrules aligned behind bridge saddle
            const ferGeo = new THREE.CylinderGeometry(3.4 * SCALE, 3.4 * SCALE, 1.2 * SCALE, 14).rotateX(Math.PI / 2);
            const ferHoleGeo = new THREE.CylinderGeometry(1.6 * SCALE, 1.6 * SCALE, 1.5 * SCALE, 10).rotateX(Math.PI / 2);
            const ferX = to3DX(dim.bridgeSaddleX - 11, dim);
            const spread = 52.5;
            for (let s = 0; s < 6; s++) {
              const syMm = cy - spread / 2 + (spread * s) / 5;
              const fRing = new THREE.Mesh(ferGeo, chromeMat);
              fRing.position.set(ferX, to3DY(syMm, dim), backZ - 0.5 * SCALE);
              const fHole = new THREE.Mesh(ferHoleGeo, darkHoleMat);
              fHole.position.set(ferX, to3DY(syMm, dim), backZ - 0.6 * SCALE);
              group.add(fRing, fHole);
            }
          } else if (isCarvedTop || dim.bodyThickness <= 38) {
            // Gibson/PRS rear control cavity plate + upper toggle cavity round plate
            const ctrlPlate = new THREE.Mesh(
              new THREE.CylinderGeometry(48 * SCALE, 48 * SCALE, 1.4 * SCALE, 20).rotateX(Math.PI / 2),
              darkMetalMat
            );
            ctrlPlate.scale.set(1.18, 0.92, 1);
            ctrlPlate.position.set(to3DX(Math.max(90, dim.bridgeSaddleX - 46), dim), to3DY(cy + 88, dim), backZ - 0.7 * SCALE);
            group.add(ctrlPlate);

            if (isCarvedTop) {
              const togPlate = new THREE.Mesh(
                new THREE.CylinderGeometry(24 * SCALE, 24 * SCALE, 1.4 * SCALE, 20).rotateX(Math.PI / 2),
                darkMetalMat
              );
              togPlate.position.set(to3DX(dim.bodyLength * 0.80, dim), to3DY(cy - 80, dim), backZ - 0.7 * SCALE);
              group.add(togPlate);
            }
          }
        }
      }
    }

    // =========================================================================
    // 2. PICKGUARD (Les Paul Z-Conformed + Chrome L-Bracket; Multi-Ply + Precision Screws)
    // =========================================================================
    let pickguardTopZMm = 0;
    const pgPtsMm = (typeof spec.pickguardSvgPath === 'string' && spec.pickguardSvgPath.trim() && BP2D && BP2D.sampleSvgPathPoints)
      ? BP2D.sampleSvgPathPoints(spec.pickguardSvgPath, 8)
      : [];

    // Helper for Les Paul floating pickguard Z height (always cleanly above archtop, zero clipping)
    let lpPgRefZMm = 0;
    function getPickguardBottomZMm(xMm, yMm) {
      if (!isCarvedTop) return 0;
      const surf = surfaceZMm(xMm, yMm);
      // Floating Les Paul pickguard hovers smoothly above the archtop, staying level-ish near treble rim
      return Math.max(surf + 1.4, lpPgRefZMm * 0.74 + surf * 0.26);
    }

    if (typeof spec.pickguardSvgPath === 'string' && spec.pickguardSvgPath.trim()) {
      const pgShapes = svgPathToThreeShapes(THREE, spec.pickguardSvgPath, dim);
      if (pgShapes.length > 0) {
        const pgStyle = resolvePickguardStyle(guitar, dim, isAcoustic);
        const tortoiseTex = pgStyle.kind === 'tortoise'
          ? createTortoiseshellTexture(THREE, hashString(guitar.id || 'pg') + 41, createdTextures)
          : null;

        if (isCarvedTop && pgPtsMm.length) {
          let maxSurf = 0;
          for (let k = 0; k < pgPtsMm.length; k++) {
            const s = surfaceZMm(pgPtsMm[k][0], pgPtsMm[k][1]);
            if (s > maxSurf) maxSurf = s;
          }
          lpPgRefZMm = Math.max(6.2, maxSurf + 1.0);
        }

        if (isCarvedTop) {
          // Z-Conformed Les Paul floating pickguard following archtop surface
          const pgMat = new THREE.MeshPhysicalMaterial({
            color: new THREE.Color(pgStyle.color),
            roughness: pgStyle.roughness,
            metalness: 0.04,
            clearcoat: pgStyle.clearcoat,
            clearcoatRoughness: 0.16
          });
          const confGeo = buildConformedPickguardGeometry(
            THREE,
            pgShapes[0],
            pgStyle.thicknessMm * SCALE,
            (x3, y3) => {
              const xMm = x3 / SCALE + dim.totalLength / 2;
              const yMm = dim.bodyWidth / 2 - y3 / SCALE;
              return getPickguardBottomZMm(xMm, yMm) * SCALE;
            }
          );
          if (confGeo) {
            group.add(new THREE.Mesh(confGeo, pgMat));
          }
          pickguardTopZMm = lpPgRefZMm + pgStyle.thicknessMm;

          // Chrome Metal L-Bracket connecting pickguard treble edge to lower body side rim
          if (pgPtsMm.length && bodyPtsMm.length) {
            let edgePt = pgPtsMm[0];
            for (let k = 1; k < pgPtsMm.length; k++) {
              if (pgPtsMm[k][1] > edgePt[1]) edgePt = pgPtsMm[k];
            }
            // Find body treble rim Y at edgePt.xMm
            const bBounds = BP2D && BP2D.getContourYBoundsAtX ? BP2D.getContourYBoundsAtX(bodyPtsMm, edgePt[0]) : null;
            const rimYMm = bBounds ? bBounds.maxY + 2.4 : (edgePt[1] + 42);
            const mountYMm = edgePt[1] - 5.5;
            const pgBotZ = getPickguardBottomZMm(edgePt[0], mountYMm);
            const pgTopZ = pgBotZ + pgStyle.thicknessMm;
            const armSpanMm = Math.max(18, rimYMm - mountYMm);
            const bx3 = to3DX(edgePt[0], dim);

            // 1. Horizontal chrome arm underneath pickguard extending to treble rim
            const horizArm = new THREE.Mesh(new THREE.BoxGeometry(5.6 * SCALE, (armSpanMm + 2) * SCALE, 1.8 * SCALE), metalMat);
            horizArm.position.set(bx3, to3DY((mountYMm + rimYMm) * 0.5, dim), (pgBotZ - 1.1) * SCALE);
            group.add(horizArm);

            // 2. Vertical L-flange dropping 90 deg down along body treble side rim into -Z
            const flangeTopZ = pgBotZ - 0.2;
            const flangeBotZ = -18.5;
            const flangeH = Math.max(14, flangeTopZ - flangeBotZ);
            const vertFlange = new THREE.Mesh(new THREE.BoxGeometry(5.6 * SCALE, 2.0 * SCALE, flangeH * SCALE), metalMat);
            vertFlange.position.set(bx3, to3DY(rimYMm + 0.9, dim), ((flangeTopZ + flangeBotZ) * 0.5) * SCALE);
            group.add(vertFlange);

            // 3. Pickguard-top chrome countersunk bolt + underside hex nut
            const topBolt = new THREE.Mesh(new THREE.CylinderGeometry(2.4 * SCALE, 2.1 * SCALE, 1.4 * SCALE, 12).rotateX(Math.PI / 2), metalMat);
            topBolt.position.set(bx3, to3DY(mountYMm, dim), (pgTopZ + 0.5) * SCALE);
            const botNut = new THREE.Mesh(new THREE.CylinderGeometry(3.1 * SCALE, 3.1 * SCALE, 2.4 * SCALE, 6).rotateX(Math.PI / 2), metalMat);
            botNut.position.set(bx3, to3DY(mountYMm, dim), (pgBotZ - 3.0) * SCALE);
            // 4. Side-body chrome mounting screw anchoring L-bracket to body rim
            const sideScrew = new THREE.Mesh(new THREE.CylinderGeometry(2.3 * SCALE, 1.9 * SCALE, 2.4 * SCALE, 12), metalMat);
            sideScrew.position.set(bx3, to3DY(rimYMm + 2.2, dim), -12.0 * SCALE);
            group.add(topBolt, botNut, sideScrew);
          }
        } else if (Array.isArray(pgStyle.plyColors) && pgStyle.plyColors.length >= 3) {
          // Crisp 3-Ply (Strat/Tele), 4-Ply (Jazzmaster Tortoise), or 5-Ply (SG) stepped bevel layers
          const plyCount = pgStyle.plyColors.length;
          const totalT = pgStyle.thicknessMm;
          const plyT = totalT / plyCount;
          let zCursor = 0;

          for (let pIdx = 0; pIdx < plyCount; pIdx++) {
            const isTopPly = pIdx === plyCount - 1;
            const stepInset = (plyCount - 1 - pIdx) * 0.24 * SCALE;
            const pBevel = isTopPly ? 0.30 * SCALE : 0.08 * SCALE;
            const pGeo = new THREE.ExtrudeGeometry(pgShapes, {
              depth: Math.max(0.10 * SCALE, plyT * SCALE - pBevel * 2),
              bevelEnabled: true,
              bevelThickness: pBevel,
              bevelSize: stepInset + (isTopPly ? 0.16 * SCALE : 0.20 * SCALE),
              bevelSegments: isTopPly ? 2 : 1,
              curveSegments: 24
            });
            normalizePlanarUVs(THREE, pGeo, { rimMode: 'planar' });

            const useTortoise = isTopPly && tortoiseTex;
            const pMat = new THREE.MeshPhysicalMaterial({
              color: new THREE.Color(useTortoise ? '#FFFFFF' : pgStyle.plyColors[pIdx]),
              map: useTortoise ? tortoiseTex : null,
              roughness: isTopPly ? pgStyle.roughness : 0.34,
              metalness: 0.04,
              clearcoat: isTopPly ? pgStyle.clearcoat : 0.24,
              clearcoatRoughness: 0.16
            });
            const pMesh = new THREE.Mesh(pGeo, pMat);
            pMesh.position.z = zCursor * SCALE + pBevel;
            group.add(pMesh);
            zCursor += plyT;
          }
          pickguardTopZMm = totalT;
        } else {
          const pgMat = new THREE.MeshPhysicalMaterial({
            color: new THREE.Color(tortoiseTex ? '#FFFFFF' : pgStyle.color),
            map: tortoiseTex || null,
            roughness: pgStyle.roughness,
            metalness: 0.04,
            clearcoat: pgStyle.clearcoat,
            clearcoatRoughness: 0.18
          });
          const pgBevel = Math.min(0.45 * SCALE, pgStyle.thicknessMm * 0.25 * SCALE);
          const pgDepth = Math.max(0.2 * SCALE, pgStyle.thicknessMm * SCALE - pgBevel * 2);
          const pgGeo = new THREE.ExtrudeGeometry(pgShapes, {
            depth: pgDepth,
            bevelEnabled: true,
            bevelThickness: pgBevel,
            bevelSize: pgBevel,
            bevelSegments: 2,
            curveSegments: 24
          });
          normalizePlanarUVs(THREE, pgGeo, { rimMode: 'planar' });
          const pgMesh = new THREE.Mesh(pgGeo, pgMat);
          pgMesh.position.z = pgBevel;
          group.add(pgMesh);
          pickguardTopZMm = pgStyle.thicknessMm;
        }

        // Precision inward-normal countersunk chrome pickguard screws with Phillips cross slots
        if (!isAcoustic && pgPtsMm.length >= 8 && BP2D && typeof BP2D.computePickguardScrewPositions === 'function') {
          const screwPositions = BP2D.computePickguardScrewPositions(pgPtsMm, spec, dim, isCarvedTop, isAcoustic);
          const screwGeo = new THREE.CylinderGeometry(1.95 * SCALE, 1.45 * SCALE, 1.0 * SCALE, 12).rotateX(Math.PI / 2);
          const slotA = new THREE.BoxGeometry(2.2 * SCALE, 0.44 * SCALE, 0.38 * SCALE);
          const slotB = new THREE.BoxGeometry(0.44 * SCALE, 2.2 * SCALE, 0.38 * SCALE);

          for (let i = 0; i < screwPositions.length; i++) {
            const [sx, sy] = screwPositions[i];
            const topZMm = isCarvedTop ? (getPickguardBottomZMm(sx, sy) + pgStyle.thicknessMm) : pickguardTopZMm;
            const sz = (topZMm + 0.32) * SCALE;
            const sx3 = to3DX(sx, dim);
            const sy3 = to3DY(sy, dim);
            const sc = new THREE.Mesh(screwGeo, chromeMat);
            sc.position.set(sx3, sy3, sz);
            const s1 = new THREE.Mesh(slotA, darkMetalMat);
            s1.position.set(sx3, sy3, sz + 0.42 * SCALE);
            const s2 = new THREE.Mesh(slotB, darkMetalMat);
            s2.position.set(sx3, sy3, sz + 0.42 * SCALE);
            group.add(sc, s1, s2);
          }
        }
      }
    }

    // =========================================================================
    // 3. LOFTED C-PROFILE NECK (Bolt-On Plate vs Set-Neck Sculpted Heel + Skunk Stripe)
    //    + CROWNED FRETBOARD + SIDE DOT MARKERS + SLOTTED / FLOYD LOCKING NUT
    // =========================================================================
    const lastFretDist = fretDistanceMm(dim.scaleLength, dim.frets);
    const fbEndXMm = dim.nutXMm - lastFretDist - 6; // Left (body side)
    const carvedJointArchMm = isCarvedTop ? surfaceZMm(dim.neckJointXMm - 30, cy) : 0;
    const neckTopZMm = isAcoustic ? 0.2 : (isCarvedTop ? Math.max(4.0, carvedJointArchMm + 1.4) : 1.8);
    const fbEdgeThickMm = 4.8;
    const fbCrownMm = 1.3;
    const fbEdgeZMm = neckTopZMm + fbEdgeThickMm;
    const fbCenterTopZMm = fbEdgeZMm + fbCrownMm;

    // Clamp neck heel cleanly before neck pickup (+X side of pickup) so it never clips
    const neckPickup = Array.isArray(spec.pickups)
      ? spec.pickups.find((p) => String(p.slot || '').toLowerCase() === 'neck' && String(p.type || '').toLowerCase() !== 'soundhole')
      : null;
    const minHeelX = neckPickup
      ? num(neckPickup.xMm, fbEndXMm - 40) + num(neckPickup.widthMm, 20) / 2 + 2
      : fbEndXMm - 16;
    const desiredHeelX = isAcoustic
      ? Math.max(fbEndXMm + 4, dim.neckJointXMm - 24)
      : Math.min(fbEndXMm, dim.neckJointXMm - 36);
    const heelEndXMm = Math.min(dim.neckJointXMm - 10, Math.max(desiredHeelX, minHeelX));

    const neckGeo = buildLoftedNeckGeometry(THREE, dim, neckTopZMm, isAcoustic, heelEndXMm, isBoltOn, hasSkunkStripe);
    const neckMesh = new THREE.Mesh(neckGeo, neckShaftMat);
    group.add(neckMesh);

    // Bolt-On 4-Screw Chrome Neck Plate on Body Back (Z = -bodyDepth)
    if (isBoltOn && !isAcoustic && !opts.tintColor) {
      let plateCxMm = dim.neckJointXMm - 30;
      // Ensure plate sits safely inside body contour around neck pocket
      if (bodyPtsMm.length >= 6 && BP2D && BP2D.pointInPolygon2D) {
        for (let shift = 0; shift < 40; shift += 5) {
          const tx = plateCxMm - shift;
          if (BP2D.pointInPolygon2D(tx + 24, cy, bodyPtsMm) && BP2D.pointInPolygon2D(tx - 24, cy, bodyPtsMm)) {
            plateCxMm = tx;
            break;
          }
        }
      }
      const neckPlate = buildBoltOnNeckPlate(THREE, chromeMat, darkMetalMat);
      // Flip plate so its front +Z faces -Z (body back)
      neckPlate.rotation.y = Math.PI;
      neckPlate.position.set(to3DX(plateCxMm, dim), to3DY(cy, dim), -bodyDepth - 0.1 * SCALE);
      group.add(neckPlate);
    }

    const fbGeo = buildCrownedFretboardGeometry(THREE, dim, neckTopZMm, fbEndXMm, fbEdgeThickMm, fbCrownMm);
    const fbMesh = new THREE.Mesh(fbGeo, fretboardMat);
    group.add(fbMesh);

    // Fretboard side binding for Gibson-style 3+3 guitars
    const hasFbBinding = headStyle === '3+3-angled' && !darkAcoustic;
    if (hasFbBinding) {
      const fbLen = (dim.nutXMm - fbEndXMm) * SCALE;
      const midX = to3DX((dim.nutXMm + fbEndXMm) / 2, dim);
      const hwMid = neckWidthAtDist(dim, (dim.nutXMm - fbEndXMm) / 2) / 2;
      const taperRad = Math.atan2(((neckWidthAtDist(dim, dim.nutXMm - fbEndXMm) - dim.nutWidth) / 2), (dim.nutXMm - fbEndXMm));
      [-1, 1].forEach((sideSign) => {
        const stripGeo = new THREE.BoxGeometry(fbLen, 1.1 * SCALE, fbEdgeThickMm * SCALE);
        const strip = new THREE.Mesh(stripGeo, bindingMat);
        strip.position.set(midX, sideSign * (hwMid + 0.4) * SCALE, (neckTopZMm + fbEdgeThickMm / 2) * SCALE);
        strip.rotation.z = -sideSign * taperRad;
        group.add(strip);
      });
    }

    // 4. Nut: Floyd Rose Locking Nut (base + 3 clamp blocks + 3 hex cap screws) OR Slotted Bone Nut (6 string grooves)
    const wNut = dim.nutWidth;
    const nutSpread = wNut * 0.80;
    if (isFloyd) {
      const lnGroup = new THREE.Group();
      const lnW = 15.2 * SCALE;
      const lnH = (wNut + 1.0) * SCALE;
      const lnD = 4.6 * SCALE;
      // Locking nut machined metal base
      const lnBase = new THREE.Mesh(new THREE.BoxGeometry(lnW, lnH, lnD), hwMat);
      lnBase.position.set(to3DX(dim.nutXMm + 5.8, dim), to3DY(cy, dim), (fbEdgeZMm + 2.2) * SCALE);
      lnGroup.add(lnBase);

      // 3 Clamp Pads (6-5, 4-3, 2-1 pairs) + 3 Socket Head Hex Bolts
      const padH = ((wNut - 3.6) / 3) * SCALE;
      const padGeo = new THREE.BoxGeometry(10.2 * SCALE, padH - 0.9 * SCALE, 2.4 * SCALE);
      const boltGeo = new THREE.CylinderGeometry(2.05 * SCALE, 2.05 * SCALE, 2.6 * SCALE, 6).rotateX(Math.PI / 2);
      const hexRecessGeo = new THREE.CylinderGeometry(1.1 * SCALE, 1.1 * SCALE, 0.8 * SCALE, 6).rotateX(Math.PI / 2);
      for (let k = 0; k < 3; k++) {
        const pyMm = cy - wNut * 0.33 + k * (wNut * 0.33);
        const px3 = to3DX(dim.nutXMm + 6.0, dim);
        const py3 = to3DY(pyMm, dim);
        const pad = new THREE.Mesh(padGeo, hwMat);
        pad.position.set(px3, py3, (fbEdgeZMm + 5.3) * SCALE);
        const bolt = new THREE.Mesh(boltGeo, darkMetalMat);
        bolt.position.set(px3, py3, (fbEdgeZMm + 6.9) * SCALE);
        const hex = new THREE.Mesh(hexRecessGeo, darkHoleMat);
        hex.position.set(px3, py3, (fbEdgeZMm + 8.0) * SCALE);
        lnGroup.add(pad, bolt, hex);
      }
      group.add(lnGroup);
    } else {
      const nutGeo = new THREE.BoxGeometry(4.0 * SCALE, wNut * SCALE, 4.0 * SCALE);
      const nutMesh = new THREE.Mesh(nutGeo, ivoryMat);
      nutMesh.position.set(to3DX(dim.nutXMm, dim), to3DY(cy, dim), (fbEdgeZMm + 1.9) * SCALE);
      group.add(nutMesh);

      // 6 precision string guide slots along top edge of nut
      const slotGeo = new THREE.BoxGeometry(4.2 * SCALE, 0.72 * SCALE, 0.85 * SCALE);
      for (let s = 0; s < 6; s++) {
        const yNutMm = cy - nutSpread / 2 + (nutSpread * s) / 5;
        const slot = new THREE.Mesh(slotGeo, darkHoleMat);
        slot.position.set(to3DX(dim.nutXMm, dim), to3DY(yNutMm, dim), (fbEdgeZMm + 3.75) * SCALE);
        group.add(slot);
      }
    }

    // 5. Arched Fret Wires (12th-root spacing) + Face Inlays + Bass-Side (+Y) Side Dot Markers
    const fretXs = [dim.nutXMm];
    for (let n = 1; n <= dim.frets; n++) {
      const dist = fretDistanceMm(dim.scaleLength, n);
      const fx = dim.nutXMm - dist;
      fretXs.push(fx);
      const fw = neckWidthAtDist(dim, dist) * 0.96;
      const fretMesh = buildArchedFretMesh(THREE, fw, fbCrownMm, chromeMat);
      fretMesh.position.set(to3DX(fx, dim), to3DY(cy, dim), fbEdgeZMm * SCALE);
      group.add(fretMesh);
    }

    const useTrapezoidInlays = !isAcoustic && headStyle === '3+3-angled';
    const dotInlayGeo = new THREE.CylinderGeometry(2.3 * SCALE, 2.3 * SCALE, 0.45 * SCALE, 14);
    dotInlayGeo.rotateX(Math.PI / 2);

    const sideDotGeo = new THREE.CylinderGeometry(1.15 * SCALE, 1.15 * SCALE, 0.65 * SCALE, 10);
    const sideDotMat = (hasFbBinding || fbWoodType === 'maple' || fbWoodType === 'roasted-maple')
      ? darkMetalMat
      : ivoryMat;
    const bindingYExtra = hasFbBinding ? 1.05 : 0.12;

    for (let i = 0; i < INLAY_FRETS.length; i++) {
      const f = INLAY_FRETS[i];
      if (f > dim.frets) continue;
      const prevX = fretXs[f - 1];
      const nextX = fretXs[f];
      const midX = (prevX + nextX) / 2;
      const midW = neckWidthAtDist(dim, dim.nutXMm - midX);
      const isDouble = DOUBLE_INLAY_FRETS.has(f);

      if (useTrapezoidInlays) {
        const slotW = Math.max(4.5, Math.abs(prevX - nextX) * 0.44);
        const hHalf = Math.min(midW * 0.34, 15.5);
        const trapShape = new THREE.Shape();
        const hx = (slotW / 2) * SCALE;
        const hy = hHalf * SCALE;
        trapShape.moveTo(-hx * 0.85, -hy);
        trapShape.lineTo(hx * 0.85, -hy * 0.90);
        trapShape.lineTo(hx * 0.85, hy * 0.90);
        trapShape.lineTo(-hx * 0.85, hy);
        trapShape.closePath();
        const trapGeo = new THREE.ShapeGeometry(trapShape);
        const tm = new THREE.Mesh(trapGeo, ivoryMat);
        tm.position.set(to3DX(midX, dim), to3DY(cy, dim), (fbCenterTopZMm + 0.14) * SCALE);
        group.add(tm);
      } else if (isDouble) {
        const off = midW * 0.24;
        const uRatio = off / (midW / 2);
        const zDot = (fbEdgeZMm + fbCrownMm * (1 - uRatio * uRatio) + 0.15) * SCALE;
        const m1 = new THREE.Mesh(dotInlayGeo, ivoryMat);
        m1.position.set(to3DX(midX, dim), to3DY(cy - off, dim), zDot);
        const m2 = new THREE.Mesh(dotInlayGeo, ivoryMat);
        m2.position.set(to3DX(midX, dim), to3DY(cy + off, dim), zDot);
        group.add(m1, m2);
      } else {
        const m = new THREE.Mesh(dotInlayGeo, ivoryMat);
        m.position.set(to3DX(midX, dim), to3DY(cy, dim), (fbCenterTopZMm + 0.15) * SCALE);
        group.add(m);
      }

      // Bass-side edge (+Y in 3D, yMm = cy - midW/2) Side Dot Markers (3,5,7,9,12x2,15,17,19,21,24x2)
      const sideZ = (neckTopZMm + fbEdgeThickMm * 0.54) * SCALE;
      if (isDouble) {
        const dxPair = Math.min(4.8, Math.abs(prevX - nextX) * 0.24);
        [-dxPair, dxPair].forEach((ox) => {
          const sxMm = midX + ox;
          const hwAtS = neckWidthAtDist(dim, dim.nutXMm - sxMm) / 2;
          const sd = new THREE.Mesh(sideDotGeo, sideDotMat);
          sd.position.set(to3DX(sxMm, dim), to3DY(cy - hwAtS - bindingYExtra, dim), sideZ);
          group.add(sd);
        });
      } else {
        const sd = new THREE.Mesh(sideDotGeo, sideDotMat);
        sd.position.set(to3DX(midX, dim), to3DY(cy - midW / 2 - bindingYExtra, dim), sideZ);
        group.add(sd);
      }
    }

    // =========================================================================
    // 6. HEADSTOCK ON RIGHT (+X) (Stepped + Scoop OR Angled +tiltRad + Volute)
    // =========================================================================
    const headDepthMm = 14.8;
    const headDepth = headDepthMm * SCALE;
    const tunerWrapMap = new Map();
    const tunerMats = { metal: hwMat, vintagePeg: vintagePegMat };

    if (headStyle === '6-in-line-stepped') {
      const headFaceZMm = fbEdgeZMm - 10.5;
      const headShapes = svgPathToThreeShapes(THREE, spec.headstockContourSvgPath, dim);
      if (headShapes.length > 0) {
        const headBevel = 1.5 * SCALE;
        const headGeo = new THREE.ExtrudeGeometry(headShapes, {
          depth: Math.max(0.05, headDepth - headBevel * 2),
          bevelEnabled: true,
          bevelThickness: headBevel,
          bevelSize: 1.3 * SCALE,
          bevelSegments: 4,
          curveSegments: 24
        });
        normalizePlanarUVs(THREE, headGeo, { rimMode: 'planar' });
        const headMesh = new THREE.Mesh(headGeo, neckMat);
        headMesh.position.z = (headFaceZMm * SCALE) - (headDepth - headBevel);
        group.add(headMesh);
      }

      const scoopGeo = buildSteppedScoopGeometry(THREE, dim, neckTopZMm, fbEdgeZMm, headFaceZMm, headDepthMm, headPts);
      group.add(new THREE.Mesh(scoopGeo, neckMat));

      // Chrome string tree on B/High-E strings (+X right of nut)
      const treeBase = new THREE.Mesh(new THREE.CylinderGeometry(1.8 * SCALE, 1.8 * SCALE, 5.5 * SCALE, 10).rotateX(Math.PI / 2), chromeMat);
      treeBase.position.set(to3DX(dim.nutXMm + 72, dim), to3DY(cy + 4.5, dim), (headFaceZMm + 2.75) * SCALE);
      const treeCap = new THREE.Mesh(new THREE.BoxGeometry(5.5 * SCALE, 6.5 * SCALE, 1.6 * SCALE), chromeMat);
      treeCap.position.set(to3DX(dim.nutXMm + 72, dim), to3DY(cy + 4.5, dim), (headFaceZMm + 5.6) * SCALE);
      group.add(treeBase, treeCap);

      tuners.forEach((t) => {
        const built = buildTunerAssembly(THREE, t, headStyle, headDepthMm, tunerMats);
        const tx = to3DX(t.xMm, dim);
        const ty = to3DY(t.yMm, dim);
        const tz = headFaceZMm * SCALE;
        built.group.position.set(tx, ty, tz);
        group.add(built.group);
        tunerWrapMap.set(t, new THREE.Vector3(tx, ty, tz + built.wrapLocalZ));
      });
    } else {
      // Angled headstock (`3+3-angled` or `6-in-line-angled`) pivoting cleanly at nutXMm
      const tiltDeg = headStyle === '3+3-angled' ? 13.5 : 11.5;
      const tiltRad = (tiltDeg * Math.PI) / 180;
      const pivotX = to3DX(dim.nutXMm, dim);
      const pivotY = to3DY(cy, dim);
      const pivotZ = fbEdgeZMm * SCALE;

      const headGroup = new THREE.Group();
      headGroup.position.set(pivotX, pivotY, pivotZ);
      headGroup.rotation.y = +tiltRad;

      const headShapes = svgPathToThreeShapes(THREE, spec.headstockContourSvgPath, dim, pivotX, pivotY);
      if (headShapes.length > 0) {
        const headBevel = 1.3 * SCALE;
        const headGeo = new THREE.ExtrudeGeometry(headShapes, {
          depth: Math.max(0.05, headDepth - headBevel * 2),
          bevelEnabled: true,
          bevelThickness: headBevel,
          bevelSize: 1.1 * SCALE,
          bevelSegments: 3,
          curveSegments: 24
        });
        normalizePlanarUVs(THREE, headGeo, { rimMode: 'planar' });
        const headMesh = new THREE.Mesh(headGeo, neckMat);
        headMesh.position.z = -(headDepth - headBevel);
        headGroup.add(headMesh);

        if (headStyle === '3+3-angled' || isFloyd) {
          const capGeo = new THREE.ExtrudeGeometry(headShapes, {
            depth: 0.45 * SCALE,
            bevelEnabled: false,
            curveSegments: 24
          });
          const capMesh = new THREE.Mesh(capGeo, headFaceMat);
          capMesh.position.z = 0.02 * SCALE;
          headGroup.add(capMesh);

          if (headStyle === '3+3-angled') {
            const bell = new THREE.Shape();
            bell.moveTo(2.5 * SCALE, -7 * SCALE);
            bell.quadraticCurveTo(18 * SCALE, -8 * SCALE, 24 * SCALE, 0);
            bell.quadraticCurveTo(18 * SCALE, 8 * SCALE, 2.5 * SCALE, 7 * SCALE);
            bell.closePath();
            const bellGeo = new THREE.ExtrudeGeometry(bell, { depth: 1.0 * SCALE, bevelEnabled: false });
            const bellMesh = new THREE.Mesh(bellGeo, darkMetalMat);
            bellMesh.position.z = 0.5 * SCALE;
            headGroup.add(bellMesh);
          }
        }

        // Floyd Rose string retainer tension bar on headstock just past locking nut
        if (isFloyd) {
          const retBar = new THREE.Mesh(new THREE.CylinderGeometry(1.6 * SCALE, 1.6 * SCALE, (wNut * 0.94) * SCALE, 10), hwMat);
          retBar.position.set(22 * SCALE, 0, 2.2 * SCALE);
          headGroup.add(retBar);
        }
      }

      const localWraps = [];
      tuners.forEach((t) => {
        const built = buildTunerAssembly(THREE, t, headStyle, headDepthMm, tunerMats);
        const lx = to3DX(t.xMm, dim) - pivotX;
        const ly = to3DY(t.yMm, dim) - pivotY;
        const lz = (headStyle === '3+3-angled' || isFloyd) ? 0.5 * SCALE : 0;
        built.group.position.set(lx, ly, lz);
        headGroup.add(built.group);
        localWraps.push({ tuner: t, localPos: new THREE.Vector3(lx, ly, lz + built.wrapLocalZ) });
      });

      group.add(headGroup);
      headGroup.updateMatrix();
      localWraps.forEach(({ tuner, localPos }) => {
        tunerWrapMap.set(tuner, localPos.clone().applyMatrix4(headGroup.matrix));
      });

      const voluteGeo = buildAngledVoluteGeometry(THREE, dim, neckTopZMm, fbEdgeZMm, headDepthMm, tiltRad);
      group.add(new THREE.Mesh(voluteGeo, neckMat));
    }

    // =========================================================================
    // 7. PICKUPS (Aligned to Carved Top / Pickguard Z, Mounting Screws Included)
    // =========================================================================
    if (Array.isArray(spec.pickups)) {
      const poleGeo = new THREE.CylinderGeometry(1.85 * SCALE, 1.85 * SCALE, 2.2 * SCALE, 10);
      poleGeo.rotateX(Math.PI / 2);
      const puScrewGeo = new THREE.CylinderGeometry(1.4 * SCALE, 1.4 * SCALE, 1.0 * SCALE, 10).rotateX(Math.PI / 2);

      spec.pickups.forEach((p) => {
        const type = String(p.type || 'single').toLowerCase();
        if (type === 'soundhole') return;

        const x = num(p.xMm, cy);
        const y = num(p.yMm, cy);
        const w = Math.max(4, num(p.widthMm, 18));
        const h = Math.max(10, num(p.heightMm, 84));
        const tilt = num(p.tiltDeg, 0);
        const slot = String(p.slot || '').toLowerCase();
        const baseZMm = isCarvedTop ? surfaceZMm(x, y) : 0;
        const mountOffsetMm = isCarvedTop ? 0 : pickguardTopZMm;

        const pGroup = new THREE.Group();
        pGroup.position.set(to3DX(x, dim), to3DY(y, dim), baseZMm * SCALE);
        if (tilt) {
          pGroup.rotation.z = -(tilt * Math.PI) / 180;
        }

        if (type === 'humbucker') {
          const ringW = (w + 7.5) * SCALE;
          const ringH = (h + 10.5) * SCALE;
          const ringDepth = (mountOffsetMm + 5.2) * SCALE;
          const ringMat = isCarvedTop && !isBlackHardware ? ivoryMat : darkMetalMat;
          const ringMesh = new THREE.Mesh(new THREE.BoxGeometry(ringW, ringH, ringDepth), ringMat);
          ringMesh.position.z = ringDepth / 2 - (isCarvedTop ? 1.2 * SCALE : 0);
          pGroup.add(ringMesh);

          // 4 corner bezel screws + 2 center height adjustment screws
          const ringTopZ = ringDepth - (isCarvedTop ? 1.2 * SCALE : 0) + 0.35 * SCALE;
          [[-ringW * 0.41, -ringH * 0.42], [ringW * 0.41, -ringH * 0.42], [-ringW * 0.41, ringH * 0.42], [ringW * 0.41, ringH * 0.42],
           [0, -ringH * 0.44], [0, ringH * 0.44]].forEach(([sx, sy]) => {
            const sc = new THREE.Mesh(puScrewGeo, metalMat);
            sc.position.set(sx, sy, ringTopZ);
            pGroup.add(sc);
          });

          const puDepth = (mountOffsetMm + 9.2) * SCALE;
          const isCoveredChrome = headStyle === '3+3-angled' && !isBlackHardware;
          const coverShape = createRoundedRectShape(THREE, w * SCALE, h * SCALE, 4.2 * SCALE);
          const coverGeo = new THREE.ExtrudeGeometry(coverShape, {
            depth: puDepth - 0.8 * SCALE,
            bevelEnabled: true,
            bevelThickness: 0.8 * SCALE,
            bevelSize: 0.8 * SCALE,
            bevelSegments: 2,
            curveSegments: 10
          });
          const coverMesh = new THREE.Mesh(coverGeo, isCoveredChrome ? metalMat : darkMetalMat);
          coverMesh.position.z = 0.8 * SCALE;
          pGroup.add(coverMesh);

          const poleSpan = Math.min(h * 0.66, 52);
          const poleCols = [-w * 0.22, w * 0.22];
          for (let c = 0; c < poleCols.length; c++) {
            for (let k = 0; k < 6; k++) {
              const pyMm = -poleSpan / 2 + (poleSpan * k) / 5;
              const pole = new THREE.Mesh(poleGeo, metalMat);
              pole.position.set(poleCols[c] * SCALE, -pyMm * SCALE, puDepth + 0.3 * SCALE);
              pGroup.add(pole);
            }
          }
        } else {
          const puDepth = (mountOffsetMm + (type === 'p90' ? 8.2 : 7.6)) * SCALE;
          const isTeleNeck = slot === 'neck' && isTele;
          const isTeleBridge = slot === 'bridge' && isTele;
          const puMat = isTeleNeck ? chromeMat : (isTeleBridge ? darkMetalMat : vintagePegMat);
          const cornerR = type === 'p90' ? 5.5 * SCALE : Math.min((w / 2) * SCALE, 8.2 * SCALE);
          const pillShape = createRoundedRectShape(THREE, w * SCALE, h * SCALE, cornerR);
          const pillGeo = new THREE.ExtrudeGeometry(pillShape, {
            depth: Math.max(0.02, puDepth - 0.8 * SCALE),
            bevelEnabled: true,
            bevelThickness: 0.75 * SCALE,
            bevelSize: 0.7 * SCALE,
            bevelSegments: 2,
            curveSegments: 14
          });
          const pillMesh = new THREE.Mesh(pillGeo, puMat);
          pillMesh.position.z = 0.75 * SCALE;
          pGroup.add(pillMesh);

          // Mounting height screws at top/bottom ends of single-coil
          [-h * 0.44, h * 0.44].forEach((syMm) => {
            const sc = new THREE.Mesh(puScrewGeo, chromeMat);
            sc.position.set(0, syMm * SCALE, puDepth + 0.2 * SCALE);
            pGroup.add(sc);
          });

          if (!isTeleNeck) {
            const poleSpan = Math.min(h * 0.66, 52);
            for (let k = 0; k < 6; k++) {
              const pyMm = -poleSpan / 2 + (poleSpan * k) / 5;
              const pole = new THREE.Mesh(poleGeo, metalMat);
              pole.position.set(0, -pyMm * SCALE, puDepth + 0.3 * SCALE);
              pGroup.add(pole);
            }
          }
        }
        group.add(pGroup);
      });
    }

    // =========================================================================
    // 8. CONTROLS (Fluted Bell / Top-Hat 0-10 + Poker Chip / Knurled Dome / Blade Switch)
    // =========================================================================
    let hasTailEndpin = false;
    const isStratBoatStyle = !isAcoustic && headStyle === '6-in-line-stepped' && !isTele &&
      (/stratocaster/i.test(bodyShapeModel) || (/strat/i.test(bodyShapeModel) && !/superstrat|ibanez/i.test(`${guitar.brand || ''} ${bodyShapeModel}`)));

    // Pre-build reusable per-guitar knob & poker-chip materials (all textures registered for dispose!)
    const isDarkKnobs = isBlackHardware || /black|sg|eclipse|ec-?1000/i.test(`${guitar.model || ''} ${bodyMeta}`);
    const knobVolCapTex = !isAcoustic
      ? createKnobCapTexture(THREE, knobStyle, 'VOLUME', isGoldHardware || (knobStyle === 'top-hat' && !isDarkKnobs), createdTextures)
      : null;
    const knobToneCapTex = !isAcoustic
      ? createKnobCapTexture(THREE, knobStyle, 'TONE', isGoldHardware || (knobStyle === 'top-hat' && !isDarkKnobs), createdTextures)
      : null;
    const knobVolCapMat = knobVolCapTex
      ? new THREE.MeshPhysicalMaterial({
          map: knobVolCapTex,
          roughness: knobStyle === 'bell' ? 0.30 : 0.20,
          metalness: knobStyle === 'bell' ? 0.04 : 0.80,
          clearcoat: 0.55
        })
      : ivoryMat;
    const knobToneCapMat = knobToneCapTex
      ? new THREE.MeshPhysicalMaterial({
          map: knobToneCapTex,
          roughness: knobStyle === 'bell' ? 0.30 : 0.20,
          metalness: knobStyle === 'bell' ? 0.04 : 0.80,
          clearcoat: 0.55
        })
      : ivoryMat;

    const knobSkirtTex = (!isAcoustic && (knobStyle === 'top-hat' || knobStyle === 'bell'))
      ? createKnobSkirtDialTexture(THREE, knobStyle, isDarkKnobs, createdTextures)
      : null;
    const knobSkirtMat = knobSkirtTex
      ? new THREE.MeshPhysicalMaterial({
          map: knobSkirtTex,
          roughness: knobStyle === 'top-hat' ? 0.18 : 0.30,
          metalness: 0.04,
          clearcoat: knobStyle === 'top-hat' ? 0.90 : 0.45,
          clearcoatRoughness: 0.12
        })
      : vintagePegMat;

    const knurledTex = (!isAcoustic && knobStyle === 'knurled-dome')
      ? createKnurledMetalTextures(THREE, isBlackHardware && !isTele, createdTextures)
      : null;
    const knurledMat = knurledTex && knurledTex.map
      ? new THREE.MeshStandardMaterial({
          map: knurledTex.map,
          bumpMap: knurledTex.bumpMap,
          bumpScale: 0.012,
          roughnessMap: knurledTex.roughnessMap,
          roughness: 0.55,
          metalness: 0.88
        })
      : hwMat;

    const topHatBodyMat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(isDarkKnobs ? '#161922' : '#7D3B10'),
      roughness: 0.16,
      metalness: 0.05,
      clearcoat: 0.94,
      clearcoatRoughness: 0.08
    });

    const pokerChipTex = (!isAcoustic && (headStyle === '3+3-angled' || isCarvedTop))
      ? createPokerChipTexture(THREE, isDarkKnobs && !isCarvedTop, createdTextures)
      : null;
    const pokerChipMat = pokerChipTex
      ? new THREE.MeshStandardMaterial({ map: pokerChipTex, roughness: 0.34, metalness: 0.04 })
      : ivoryMat;

    // Telecaster inline chrome control plate beneath switch / volume / tone
    let telePlateTopMm = 0;
    if (isTele && Array.isArray(spec.controls)) {
      const plateCtrls = spec.controls.filter((c) => c && c.type !== 'jack');
      if (plateCtrls.length >= 2) {
        let minCx = Infinity, maxCx = -Infinity, sumCy = 0;
        plateCtrls.forEach((c) => {
          const cx = num(c.xMm, 0);
          if (cx < minCx) minCx = cx;
          if (cx > maxCx) maxCx = cx;
          sumCy += num(c.yMm, 260);
        });
        const avgCy = sumCy / plateCtrls.length;
        const pW = (maxCx - minCx) + 46;
        const pH = 34;
        const pCx = (minCx + maxCx) * 0.5;
        const pShape = createRoundedRectShape(THREE, pW * SCALE, pH * SCALE, 15 * SCALE);
        const pGeo = new THREE.ExtrudeGeometry(pShape, {
          depth: 1.6 * SCALE,
          bevelEnabled: true,
          bevelThickness: 0.35 * SCALE,
          bevelSize: 0.35 * SCALE,
          bevelSegments: 2,
          curveSegments: 14
        });
        const pMesh = new THREE.Mesh(pGeo, chromeMat);
        pMesh.position.set(to3DX(pCx, dim), to3DY(avgCy, dim), 0.35 * SCALE);
        group.add(pMesh);
        telePlateTopMm = 2.3;

        const pScrewGeo = new THREE.CylinderGeometry(1.9 * SCALE, 1.5 * SCALE, 0.9 * SCALE, 10).rotateX(Math.PI / 2);
        [minCx - 16, maxCx + 16].forEach((sxMm) => {
          const sc = new THREE.Mesh(pScrewGeo, chromeMat);
          sc.position.set(to3DX(sxMm, dim), to3DY(avgCy, dim), 2.5 * SCALE);
          group.add(sc);
        });
      }
    }

    if (Array.isArray(spec.controls)) {
      spec.controls.forEach((c) => {
        const x = num(c.xMm, 0);
        const y = num(c.yMm, 0);
        const dia = Math.max(6, num(c.diameterMm, 18));
        const r = (dia / 2) * SCALE;
        const type = String(c.type || 'volume').toLowerCase();
        const cx3 = to3DX(x, dim);
        const cy3 = to3DY(y, dim);
        const surfZ = isCarvedTop ? surfaceZMm(x, y) * SCALE : 0;
        // Check if control actually sits on pickguard (or Tele control plate)
        const onPg = !isCarvedTop && pgPtsMm.length >= 6 && BP2D && BP2D.pointInPolygon2D && BP2D.pointInPolygon2D(x, y, pgPtsMm);
        const baseOff = isCarvedTop ? 0 : Math.max(onPg ? pickguardTopZMm : 0, isTele && type !== 'jack' ? telePlateTopMm : 0);

        if (type === 'switch') {
          const isToggle = headStyle === '3+3-angled' || y < cy - 30;
          if (isToggle) {
            // Gibson 3-Way Toggle Switch with RHYTHM / TREBLE Poker Chip Ring aligned to local archtop slope
            const chipR = Math.max(13.2 * SCALE, r * 1.55);
            const chipH = 2.0 * SCALE;
            const tgGroup = new THREE.Group();
            let zBase = surfZ + baseOff * SCALE;

            if (isCarvedTop) {
              // Tilt toggle & poker chip to match local carved archtop normal so neither RHYTHM nor TREBLE clips
              const eps = 3.0 * SCALE;
              const dzdx = (archHeightMmAt3D(cx3 + eps, cy3) - archHeightMmAt3D(cx3 - eps, cy3)) * SCALE / (2 * eps);
              const dzdy = (archHeightMmAt3D(cx3, cy3 + eps) - archHeightMmAt3D(cx3, cy3 - eps)) * SCALE / (2 * eps);
              const localN = new THREE.Vector3(-dzdx, -dzdy, 1).normalize();
              tgGroup.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), localN);
              zBase = surfZ + 0.35 * SCALE;
            }
            tgGroup.position.set(cx3, cy3, zBase);

            const chipSide = new THREE.Mesh(
              new THREE.CylinderGeometry(chipR, chipR * 1.04, chipH, 28).rotateX(Math.PI / 2),
              isDarkKnobs && !isCarvedTop ? darkMetalMat : ivoryMat
            );
            chipSide.position.z = chipH * 0.35;

            const chipFace = new THREE.Mesh(new THREE.CircleGeometry(chipR * 0.99, 28), pokerChipMat);
            chipFace.position.z = chipH * 0.85 + 0.08 * SCALE;

            const nut = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.54, r * 0.56, 3.8 * SCALE, 12).rotateX(Math.PI / 2), metalMat);
            nut.position.z = chipH * 0.85 + 1.9 * SCALE;

            const shaft = new THREE.Mesh(new THREE.CylinderGeometry(1.3 * SCALE, 1.5 * SCALE, 8.5 * SCALE, 10).rotateX(Math.PI / 2), metalMat);
            shaft.position.set(0.8 * SCALE, 0, chipH * 0.85 + 6.8 * SCALE);
            shaft.rotation.y = 0.22;

            const tip = new THREE.Mesh(new THREE.CapsuleGeometry ? new THREE.CapsuleGeometry(2.5 * SCALE, 5.5 * SCALE, 6, 12).rotateX(Math.PI / 2) : new THREE.CylinderGeometry(2.5 * SCALE, 2.0 * SCALE, 9.5 * SCALE, 12).rotateX(Math.PI / 2), isDarkKnobs && !isCarvedTop ? darkMetalMat : vintagePegMat);
            tip.position.set(2.2 * SCALE, 0, chipH * 0.85 + 12.2 * SCALE);
            tip.rotation.y = 0.24;
            tgGroup.add(chipSide, chipFace, nut, shaft, tip);
            group.add(tgGroup);
          } else {
            // Blade Selector Switch: recessed dark slot + 2 mounting screws + tilted flat metal blade + tip
            const slotLen = Math.max(24, dia * 1.85) * SCALE;
            const slotW = 3.8 * SCALE;
            const zSurf = surfZ + baseOff * SCALE;
            const swGroup = new THREE.Group();
            swGroup.position.set(cx3, cy3, zSurf);
            if (isStratBoatStyle) swGroup.rotation.z = -0.32;

            // Dark recessed switch slot housing
            const slotBox = new THREE.Mesh(new THREE.BoxGeometry(slotLen, slotW, 1.2 * SCALE), darkHoleMat);
            slotBox.position.z = 0.35 * SCALE;
            const slotBezel = new THREE.Mesh(new THREE.BoxGeometry(slotLen + 2.2 * SCALE, slotW + 2.2 * SCALE, 0.55 * SCALE), darkMetalMat);
            slotBezel.position.z = 0.22 * SCALE;
            swGroup.add(slotBezel, slotBox);

            // 2 Chrome mounting screws flanking the blade slot
            const mScrewGeo = new THREE.CylinderGeometry(1.7 * SCALE, 1.4 * SCALE, 0.9 * SCALE, 10).rotateX(Math.PI / 2);
            [-(slotLen * 0.5 + 4.5 * SCALE), (slotLen * 0.5 + 4.5 * SCALE)].forEach((sx) => {
              const sc = new THREE.Mesh(mScrewGeo, chromeMat);
              sc.position.set(sx, 0, 0.55 * SCALE);
              swGroup.add(sc);
            });

            // Tilted flat chrome blade lever + Strat/Tele/Superstrat switch tip
            const bladeGroup = new THREE.Group();
            bladeGroup.position.set(2.5 * SCALE, 0, 0.5 * SCALE);
            bladeGroup.rotation.y = 0.34; // ~20° tilted lever angle
            const blade = new THREE.Mesh(new THREE.BoxGeometry(4.2 * SCALE, 1.2 * SCALE, 11.5 * SCALE), chromeMat);
            blade.position.z = 5.5 * SCALE;
            const tipMat = (isTele || isBlackHardware || !onPg) ? darkMetalMat : vintagePegMat;
            const tipGeo = isTele
              ? new THREE.CylinderGeometry(4.2 * SCALE, 2.8 * SCALE, 9.5 * SCALE, 14).rotateX(Math.PI / 2)
              : new THREE.BoxGeometry(7.2 * SCALE, 4.4 * SCALE, 10.5 * SCALE);
            const tip = new THREE.Mesh(tipGeo, tipMat);
            tip.position.z = 13.8 * SCALE;
            bladeGroup.add(blade, tip);
            swGroup.add(bladeGroup);
            group.add(swGroup);
          }
        } else if (type === 'jack') {
          if (isAcoustic && x < 22) {
            hasTailEndpin = true;
            const pinGeo = new THREE.CylinderGeometry(5.5 * SCALE, 4.2 * SCALE, 12 * SCALE, 16);
            pinGeo.rotateZ(Math.PI / 2);
            const pinMesh = new THREE.Mesh(pinGeo, metalMat);
            pinMesh.position.set(to3DX(-4, dim), cy3, -(bodyDepth * 0.48));
            group.add(pinMesh);
          } else if (isStratBoatStyle) {
            const boatJack = buildBoatJackPlate(THREE, chromeMat, darkHoleMat);
            boatJack.position.set(cx3, cy3, surfZ);
            group.add(boatJack);
          } else {
            const jackH = (baseOff + 2.6) * SCALE;
            const ringGeo = new THREE.CylinderGeometry(r, r * 1.05, jackH, 18).rotateX(Math.PI / 2);
            const ringMesh = new THREE.Mesh(ringGeo, hwMat);
            ringMesh.position.set(cx3, cy3, surfZ + jackH / 2);
            const holeGeo = new THREE.CylinderGeometry(r * 0.45, r * 0.45, jackH + 0.4 * SCALE, 14).rotateX(Math.PI / 2);
            const holeMesh = new THREE.Mesh(holeGeo, darkHoleMat);
            holeMesh.position.set(cx3, cy3, surfZ + jackH / 2);
            group.add(ringMesh, holeMesh);
          }
        } else if (isAcoustic) {
          const wheelGeo = new THREE.CylinderGeometry(r * 0.9, r * 0.9, 2.2 * SCALE, 16).rotateX(Math.PI / 2);
          const wheel = new THREE.Mesh(wheelGeo, darkMetalMat);
          wheel.position.set(cx3, cy3, -1.6 * SCALE);
          group.add(wheel);
        } else {
          // Authentic per-model 3D Knobs: Bell (fluted) / Top-Hat (0-10 skirt + reflector) / Knurled Dome
          const zStart = surfZ + baseOff * SCALE - (isCarvedTop ? 0.9 * SCALE : 0);
          const capMat = type === 'tone' ? knobToneCapMat : knobVolCapMat;

          if (knobStyle === 'top-hat') {
            const knobH = 14.5 * SCALE;
            // Lower flared skirt with 0..10 numbered dial ring on top shoulder
            const skirtH = knobH * 0.30;
            const skirt = new THREE.Mesh(
              new THREE.CylinderGeometry(r * 1.00, r * 1.06, skirtH, 28).rotateX(Math.PI / 2),
              topHatBodyMat
            );
            skirt.position.set(cx3, cy3, zStart + skirtH * 0.5);

            const dialRing = new THREE.Mesh(new THREE.RingGeometry(r * 0.72, r * 1.01, 28), knobSkirtMat);
            dialRing.position.set(cx3, cy3, zStart + skirtH + 0.12 * SCALE);

            // Narrower fluted upper top-hat barrel
            const barrelH = knobH * 0.70;
            const barrelGeo = buildFlutedBellKnobGeometry(THREE, r * 0.72, r * 0.78, barrelH, 20);
            const barrel = new THREE.Mesh(barrelGeo, topHatBodyMat);
            barrel.position.set(cx3, cy3, zStart + skirtH);

            // Gold/Silver reflector insert cap with VOLUME / TONE engraving
            const cap = new THREE.Mesh(new THREE.CircleGeometry(r * 0.70, 28), capMat);
            cap.position.set(cx3, cy3, zStart + knobH + 0.08 * SCALE);
            const capRim = new THREE.Mesh(new THREE.TorusGeometry(r * 0.71, 0.35 * SCALE, 8, 28), isGoldHardware || !isDarkKnobs ? brassMat : chromeMat);
            capRim.position.set(cx3, cy3, zStart + knobH);
            group.add(skirt, dialRing, barrel, cap, capRim);
          } else if (knobStyle === 'knurled-dome') {
            const knobH = 15.0 * SCALE;
            // Cross-hatched diamond knurled metal cylinder
            const cylGeo = new THREE.CylinderGeometry(r * 0.90, r * 0.92, knobH * 0.88, 32, 1, true);
            cylGeo.rotateX(Math.PI / 2);
            const cyl = new THREE.Mesh(cylGeo, knurledMat);
            cyl.position.set(cx3, cy3, zStart + knobH * 0.44);

            // Subtle domed metal cap with pointer dot
            const domeGeo = new THREE.SphereGeometry(r * 0.90, 24, 10, 0, Math.PI * 2, 0, Math.PI * 0.42);
            domeGeo.rotateX(Math.PI / 2);
            domeGeo.scale(1, 1, 0.28);
            const dome = new THREE.Mesh(domeGeo, isBlackHardware && !isTele ? darkMetalMat : chromeMat);
            dome.position.set(cx3, cy3, zStart + knobH * 0.86);

            const cap = new THREE.Mesh(new THREE.CircleGeometry(r * 0.82, 24), capMat);
            cap.position.set(cx3, cy3, zStart + knobH * 0.99);
            group.add(cyl, dome, cap);
          } else {
            // Strat / Jazzmaster Bell Knob: 24-rib fluted body + 1..10 skirt + VOLUME/TONE top cap
            const knobH = 13.5 * SCALE;
            const skirtH = knobH * 0.26;
            const skirt = new THREE.Mesh(
              new THREE.CylinderGeometry(r * 1.00, r * 1.06, skirtH, 28).rotateX(Math.PI / 2),
              vintagePegMat
            );
            skirt.position.set(cx3, cy3, zStart + skirtH * 0.5);

            const dialRing = new THREE.Mesh(new THREE.RingGeometry(r * 0.74, r * 1.00, 28), knobSkirtMat);
            dialRing.position.set(cx3, cy3, zStart + skirtH + 0.10 * SCALE);

            const bellGeo = buildFlutedBellKnobGeometry(THREE, r * 0.76, r * 0.88, knobH * 0.74, 24);
            const bell = new THREE.Mesh(bellGeo, vintagePegMat);
            bell.position.set(cx3, cy3, zStart + skirtH);

            const cap = new THREE.Mesh(new THREE.CircleGeometry(r * 0.75, 28), capMat);
            cap.position.set(cx3, cy3, zStart + knobH + 0.08 * SCALE);
            group.add(skirt, dialRing, bell, cap);
          }
        }
      });
    }

    // =========================================================================
    // 8b. DUAL CHROME STRAP BUTTONS (Upper Horn Tip + Left Tail End X ≈ 0)
    // =========================================================================
    if (bodyPtsMm.length >= 10) {
      if (!hasTailEndpin) {
        let minTailX = Infinity;
        for (let k = 0; k < bodyPtsMm.length; k++) {
          if (Math.abs(bodyPtsMm[k][1] - cy) < 28 && bodyPtsMm[k][0] < minTailX) {
            minTailX = bodyPtsMm[k][0];
          }
        }
        if (Number.isFinite(minTailX)) {
          const tailBtn = buildStrapButton(THREE, hwMat, darkMetalMat);
          tailBtn.rotation.z = Math.PI / 2;
          tailBtn.position.set(to3DX(minTailX - 1.0, dim), to3DY(cy, dim), -(bodyDepth * 0.50));
          group.add(tailBtn);
        }
      }

      if (!isAcoustic) {
        let hornPt = null;
        for (let k = 0; k < bodyPtsMm.length; k++) {
          const pt = bodyPtsMm[k];
          if (pt[1] < cy - 35 && (!hornPt || pt[0] > hornPt[0])) {
            hornPt = pt;
          }
        }
        if (hornPt) {
          const hornBtn = buildStrapButton(THREE, hwMat, darkMetalMat);
          hornBtn.rotation.z = -Math.PI / 2;
          hornBtn.position.set(to3DX(hornPt[0] + 1.0, dim), to3DY(hornPt[1], dim), -(bodyDepth * 0.50));
          group.add(hornBtn);
        }
      } else {
        const heelBtn = buildStrapButton(THREE, metalMat, darkMetalMat);
        heelBtn.position.set(to3DX(dim.neckJointXMm - 8, dim), to3DY(cy - 26, dim), -(bodyDepth * 0.44));
        group.add(heelBtn);
      }
    }

    // =========================================================================
    // 9. BRIDGE (Dedicated Per-Model Assemblies: Floyd Rose / Jazzmaster / TOM / Tele / Strat / Acoustic)
    // =========================================================================
    let bridgeStringZMm = 11.2;
    let bridgeSpreadMm = 52.5;
    let isTomBridge = false;
    let tomTailXMm = dim.bridgeSaddleX;
    let jmAnchorXMm = dim.bridgeSaddleX;
    let jmAnchorZMm = 5.2;

    if (spec.bridge && typeof spec.bridge === 'object') {
      const b = spec.bridge;
      const bx = num(b.xMm, dim.bridgeSaddleX);
      const by = num(b.yMm, cy);
      const bw = Math.max(10, num(b.widthMm, 42));
      const bh = Math.max(30, num(b.heightMm, 74));
      bridgeSpreadMm = Math.min(bh * 0.72, 54);
      const bridgeBaseZMm = isCarvedTop ? surfaceZMm(dim.bridgeSaddleX, by) : 0;

      if (bridgeKind === 'acoustic-saddle') {
        bridgeStringZMm = 10.8;
        const bShape = createAcousticBridgeShape(THREE, bw * SCALE, bh * SCALE);
        const bGeo = new THREE.ExtrudeGeometry(bShape, {
          depth: 6.4 * SCALE,
          bevelEnabled: true,
          bevelThickness: 1.0 * SCALE,
          bevelSize: 0.9 * SCALE,
          bevelSegments: 2,
          curveSegments: 16
        });
        normalizePlanarUVs(THREE, bGeo, { rimMode: 'planar' });
        const baseMesh = new THREE.Mesh(bGeo, fretboardMat);
        baseMesh.position.set(to3DX(bx, dim), to3DY(by, dim), 1.0 * SCALE);
        group.add(baseMesh);

        const saddleGeo = new THREE.BoxGeometry(3.0 * SCALE, bridgeSpreadMm * 1.12 * SCALE, 4.4 * SCALE);
        const saddleMesh = new THREE.Mesh(saddleGeo, ivoryMat);
        saddleMesh.position.set(to3DX(dim.bridgeSaddleX, dim), to3DY(by, dim), 8.8 * SCALE);
        saddleMesh.rotation.z = +0.05;
        group.add(saddleMesh);

        const pinGeo = new THREE.SphereGeometry(2.3 * SCALE, 10, 8);
        const pinX = to3DX(dim.bridgeSaddleX - Math.min(11, bw * 0.30), dim);
        for (let s = 0; s < 6; s++) {
          const syMm = by - bridgeSpreadMm / 2 + (bridgeSpreadMm * s) / 5;
          const pin = new THREE.Mesh(pinGeo, ivoryMat);
          pin.position.set(pinX, to3DY(syMm, dim), 8.0 * SCALE);
          group.add(pin);
        }
      } else if (bridgeKind === 'tune-o-matic') {
        isTomBridge = true;
        bridgeStringZMm = bridgeBaseZMm + 12.6;
        tomTailXMm = dim.bridgeSaddleX - Math.max(24, bw * 0.65);
        const tailBaseZMm = isCarvedTop ? surfaceZMm(tomTailXMm, by) : 0;
        const tomW = Math.min(14.5, bw * 0.36);
        const tailW = Math.min(16.5, bw * 0.40);
        const tomMat = metalMat;

        // TOM bridge chassis bar
        const tomShape = createRoundedRectShape(THREE, tomW * SCALE, bh * SCALE, 3.0 * SCALE);
        const tomGeo = new THREE.ExtrudeGeometry(tomShape, { depth: 6.4 * SCALE, bevelEnabled: true, bevelThickness: 0.6 * SCALE, bevelSize: 0.5 * SCALE, bevelSegments: 2 });
        const tomMesh = new THREE.Mesh(tomGeo, tomMat);
        tomMesh.position.set(to3DX(dim.bridgeSaddleX, dim), to3DY(by, dim), (bridgeBaseZMm + 4.4) * SCALE);
        group.add(tomMesh);

        // 6 Individual V-Notch Saddles (staggered intonation) + 6 Intonation Screw Heads
        const vSaddleGeo = buildTomVNotchSaddleGeometry(THREE, 5.2 * SCALE, 5.8 * SCALE, 4.2 * SCALE);
        const intScrewGeo = new THREE.CylinderGeometry(1.35 * SCALE, 1.35 * SCALE, 2.2 * SCALE, 8).rotateZ(Math.PI / 2);
        for (let s = 0; s < 6; s++) {
          const syMm = by - bridgeSpreadMm / 2 + (bridgeSpreadMm * s) / 5;
          const stagMm = (s - 2.5) * 0.45;
          const vs = new THREE.Mesh(vSaddleGeo, tomMat);
          vs.position.set(to3DX(dim.bridgeSaddleX + stagMm, dim), to3DY(syMm, dim), (bridgeBaseZMm + 11.4) * SCALE);
          const sc = new THREE.Mesh(intScrewGeo, tomMat);
          sc.position.set(to3DX(dim.bridgeSaddleX - tomW * 0.52, dim), to3DY(syMm, dim), (bridgeBaseZMm + 8.6) * SCALE);
          group.add(vs, sc);
        }

        // Height-adjustment Thumbwheels + Threaded Posts (both ends of TOM)
        const postGeo = new THREE.CylinderGeometry(2.6 * SCALE, 2.6 * SCALE, 13.0 * SCALE, 14).rotateX(Math.PI / 2);
        const thumbGeo = new THREE.CylinderGeometry(6.4 * SCALE, 6.4 * SCALE, 2.4 * SCALE, 20).rotateX(Math.PI / 2);
        const studGeo = new THREE.CylinderGeometry(5.2 * SCALE, 5.2 * SCALE, 10.6 * SCALE, 16).rotateX(Math.PI / 2);
        const studSlotGeo = new THREE.BoxGeometry(8.2 * SCALE, 1.2 * SCALE, 0.8 * SCALE);

        // Rounded Stopbar Tailpiece (-X behind TOM)
        const tailShape = createRoundedRectShape(THREE, tailW * SCALE, (bh - 5) * SCALE, (tailW * 0.45) * SCALE);
        const tailGeo = new THREE.ExtrudeGeometry(tailShape, { depth: 6.2 * SCALE, bevelEnabled: true, bevelThickness: 0.8 * SCALE, bevelSize: 0.6 * SCALE, bevelSegments: 2 });
        const tailMesh = new THREE.Mesh(tailGeo, tomMat);
        tailMesh.position.set(to3DX(tomTailXMm, dim), to3DY(by, dim), (tailBaseZMm + 3.4) * SCALE);
        group.add(tailMesh);

        [-1, 1].forEach((sgn) => {
          const py3 = to3DY(by + sgn * (bh * 0.43), dim);
          const p = new THREE.Mesh(postGeo, tomMat);
          p.position.set(to3DX(dim.bridgeSaddleX, dim), py3, (bridgeBaseZMm + 5.6) * SCALE);
          const wheel = new THREE.Mesh(thumbGeo, tomMat);
          wheel.position.set(to3DX(dim.bridgeSaddleX, dim), py3, (bridgeBaseZMm + 3.0) * SCALE);

          const stY3 = to3DY(by + sgn * ((bh - 5) * 0.39), dim);
          const st = new THREE.Mesh(studGeo, tomMat);
          st.position.set(to3DX(tomTailXMm, dim), stY3, (tailBaseZMm + 5.2) * SCALE);
          const slot = new THREE.Mesh(studSlotGeo, darkHoleMat);
          slot.position.set(to3DX(tomTailXMm, dim), stY3, (tailBaseZMm + 10.4) * SCALE);
          group.add(p, wheel, st, slot);
        });
      } else if (bridgeKind === 'floyd-rose') {
        // Floyd Rose Double-Locking Tremolo: recessed cavity + baseplate + 6 block saddles + 6 locking screws + 6 fine tuners + slip-in arm
        bridgeStringZMm = 11.4;
        const frontXMm = dim.bridgeSaddleX + 16;
        const backXMm = Math.max(12, dim.bridgeSaddleX - 42);
        const plateWMm = frontXMm - backXMm;
        const plateHMm = Math.max(bh, 86);
        const plateCxMm = (frontXMm + backXMm) * 0.5;

        // Recessed dark routing cavity border
        const routeMesh = new THREE.Mesh(new THREE.BoxGeometry((plateWMm + 6) * SCALE, (plateHMm + 6) * SCALE, 0.8 * SCALE), darkHoleMat);
        routeMesh.position.set(to3DX(plateCxMm, dim), to3DY(by, dim), 0.3 * SCALE);
        group.add(routeMesh);

        // Beveled heavy steel baseplate
        const baseShape = createRoundedRectShape(THREE, plateWMm * SCALE, plateHMm * SCALE, 4.2 * SCALE);
        const baseGeo = new THREE.ExtrudeGeometry(baseShape, { depth: 3.4 * SCALE, bevelEnabled: true, bevelThickness: 0.55 * SCALE, bevelSize: 0.55 * SCALE, bevelSegments: 2 });
        const baseMesh = new THREE.Mesh(baseGeo, hwMat);
        baseMesh.position.set(to3DX(plateCxMm, dim), to3DY(by, dim), 0.9 * SCALE);
        group.add(baseMesh);

        // Rear angled fine-tuner bridge lip (-X)
        const lipMesh = new THREE.Mesh(new THREE.BoxGeometry(13.5 * SCALE, (bridgeSpreadMm + 14) * SCALE, 6.2 * SCALE), hwMat);
        lipMesh.position.set(to3DX(backXMm + 7.5, dim), to3DY(by, dim), 5.6 * SCALE);
        group.add(lipMesh);

        // Heavy front knife-edge pivot studs (+X)
        const studGeo = new THREE.CylinderGeometry(4.2 * SCALE, 4.2 * SCALE, 8.0 * SCALE, 14).rotateX(Math.PI / 2);
        const studHexGeo = new THREE.CylinderGeometry(2.1 * SCALE, 2.1 * SCALE, 1.0 * SCALE, 6).rotateX(Math.PI / 2);
        [-1, 1].forEach((sgn) => {
          const sx3 = to3DX(frontXMm - 3.5, dim);
          const sy3 = to3DY(by + sgn * (plateHMm * 0.39), dim);
          const st = new THREE.Mesh(studGeo, hwMat);
          st.position.set(sx3, sy3, 4.0 * SCALE);
          const hx = new THREE.Mesh(studHexGeo, darkHoleMat);
          hx.position.set(sx3, sy3, 8.1 * SCALE);
          group.add(st, hx);
        });

        // 6 Block Saddles + 6 Rear String-Locking Screws + 6 Knurled Fine-Tuner Thumbscrews
        const saddleH3 = ((bridgeSpreadMm / 6) * 0.78) * SCALE;
        const saddleGeo = new THREE.BoxGeometry(13.5 * SCALE, saddleH3, 6.6 * SCALE);
        const lockScrewGeo = new THREE.CylinderGeometry(1.7 * SCALE, 1.7 * SCALE, 20.5 * SCALE, 10).rotateZ(Math.PI / 2);
        const lockHeadGeo = new THREE.CylinderGeometry(2.6 * SCALE, 2.6 * SCALE, 3.8 * SCALE, 6).rotateZ(Math.PI / 2);
        const tunerStemGeo = new THREE.CylinderGeometry(1.6 * SCALE, 1.6 * SCALE, 6.0 * SCALE, 10).rotateX(Math.PI / 2);
        const tunerThumbGeo = new THREE.CylinderGeometry(3.4 * SCALE, 3.4 * SCALE, 3.2 * SCALE, 16).rotateX(Math.PI / 2);

        for (let s = 0; s < 6; s++) {
          const syMm = by - bridgeSpreadMm / 2 + (bridgeSpreadMm * s) / 5;
          const sy3 = to3DY(syMm, dim);
          const stagMm = (s % 3 - 1) * 1.1;

          // Block saddle
          const sm = new THREE.Mesh(saddleGeo, hwMat);
          sm.position.set(to3DX(dim.bridgeSaddleX + stagMm, dim), sy3, 7.6 * SCALE);
          group.add(sm);

          // Long horizontal string-locking bolt extending behind saddle toward tail (-X)
          const lBolt = new THREE.Mesh(lockScrewGeo, darkMetalMat);
          lBolt.position.set(to3DX(dim.bridgeSaddleX - 15.0 + stagMm, dim), sy3, 7.2 * SCALE);
          const lHead = new THREE.Mesh(lockHeadGeo, darkMetalMat);
          lHead.position.set(to3DX(dim.bridgeSaddleX - 25.5 + stagMm, dim), sy3, 7.2 * SCALE);
          group.add(lBolt, lHead);

          // Upright Fine-Tuner Thumbscrew on rear lip
          const ftX3 = to3DX(backXMm + 7.5, dim);
          const ftStem = new THREE.Mesh(tunerStemGeo, darkMetalMat);
          ftStem.position.set(ftX3, sy3, 10.6 * SCALE);
          const ftThumb = new THREE.Mesh(tunerThumbGeo, hwMat);
          ftThumb.position.set(ftX3, sy3, 14.0 * SCALE);
          group.add(ftStem, ftThumb);
        }

        // Slip-in Floyd Rose Tremolo Arm (no plastic tip, threaded collar at treble side)
        const sx = to3DX(dim.bridgeSaddleX + 4, dim);
        const sy = to3DY(by + plateHMm * 0.41, dim);
        const collar = new THREE.Mesh(new THREE.CylinderGeometry(4.2 * SCALE, 4.2 * SCALE, 5.5 * SCALE, 14).rotateX(Math.PI / 2), hwMat);
        collar.position.set(sx, sy, 6.2 * SCALE);
        const armCurve = new THREE.CatmullRomCurve3([
          new THREE.Vector3(sx, sy, 6.5 * SCALE),
          new THREE.Vector3(sx, sy, 26.0 * SCALE),
          new THREE.Vector3(sx - 24 * SCALE, sy - 20 * SCALE, 36.0 * SCALE),
          new THREE.Vector3(sx - 82 * SCALE, sy - 42 * SCALE, 39.0 * SCALE),
          new THREE.Vector3(sx - 118 * SCALE, sy - 50 * SCALE, 42.5 * SCALE)
        ]);
        const armMesh = new THREE.Mesh(new THREE.TubeGeometry(armCurve, 22, 2.35 * SCALE, 10, false), hwMat);
        group.add(collar, armMesh);
      } else if (bridgeKind === 'jazzmaster-tremolo') {
        // Separated Jazzmaster Independent Threaded-Saddle Bridge + Rear Long Floating Tremolo Tailpiece
        bridgeStringZMm = 11.2;
        const brW = 20;
        const brPlate = new THREE.Mesh(new THREE.BoxGeometry(brW * SCALE, bh * SCALE, 3.6 * SCALE), chromeMat);
        brPlate.position.set(to3DX(dim.bridgeSaddleX, dim), to3DY(by, dim), 2.8 * SCALE);
        group.add(brPlate);

        // 2 Thimble Bridge Posts
        const postGeo = new THREE.CylinderGeometry(3.4 * SCALE, 3.4 * SCALE, 8.2 * SCALE, 12).rotateX(Math.PI / 2);
        [-1, 1].forEach((sgn) => {
          const p = new THREE.Mesh(postGeo, chromeMat);
          p.position.set(to3DX(dim.bridgeSaddleX, dim), to3DY(by + sgn * (bh * 0.43), dim), 4.1 * SCALE);
          group.add(p);
        });

        // 6 Independent Threaded Barrel Saddles + Intonation Screws
        const barrelGeo = new THREE.CylinderGeometry(3.0 * SCALE, 3.0 * SCALE, ((bridgeSpreadMm / 6) * 0.78) * SCALE, 12);
        const threadRingGeo = new THREE.TorusGeometry(3.15 * SCALE, 0.28 * SCALE, 6, 12);
        threadRingGeo.rotateX(Math.PI / 2);
        const intGeo = new THREE.CylinderGeometry(1.1 * SCALE, 1.1 * SCALE, 8.0 * SCALE, 8).rotateZ(Math.PI / 2);
        for (let s = 0; s < 6; s++) {
          const syMm = by - bridgeSpreadMm / 2 + (bridgeSpreadMm * s) / 5;
          const sy3 = to3DY(syMm, dim);
          const brl = new THREE.Mesh(barrelGeo, chromeMat);
          brl.position.set(to3DX(dim.bridgeSaddleX, dim), sy3, 7.8 * SCALE);
          const r1 = new THREE.Mesh(threadRingGeo, darkMetalMat);
          r1.position.set(to3DX(dim.bridgeSaddleX, dim), sy3, 7.8 * SCALE);
          const isc = new THREE.Mesh(intGeo, chromeMat);
          isc.position.set(to3DX(dim.bridgeSaddleX - 6.5, dim), sy3, 6.2 * SCALE);
          group.add(brl, r1, isc);
        }

        // Separated Long Floating Tremolo Tailpiece Plate (-X toward tail)
        const tailWMm = 62;
        const tailHMm = 92;
        const tailCenterXMm = Math.max(tailWMm * 0.5 + 22, dim.bridgeSaddleX - 92);
        jmAnchorXMm = tailCenterXMm + 8;
        jmAnchorZMm = 5.4;

        const tailShape = createRoundedRectShape(THREE, tailWMm * SCALE, tailHMm * SCALE, 10 * SCALE);
        const tailGeo = new THREE.ExtrudeGeometry(tailShape, { depth: 2.0 * SCALE, bevelEnabled: true, bevelThickness: 0.45 * SCALE, bevelSize: 0.45 * SCALE, bevelSegments: 2 });
        const tailMesh = new THREE.Mesh(tailGeo, chromeMat);
        tailMesh.position.set(to3DX(tailCenterXMm, dim), to3DY(by, dim), 0.45 * SCALE);
        group.add(tailMesh);

        // Pivot rocker bar + 6 string anchor holes
        const rocker = new THREE.Mesh(new THREE.BoxGeometry(10 * SCALE, (bridgeSpreadMm + 12) * SCALE, 2.8 * SCALE), chromeMat);
        rocker.position.set(to3DX(jmAnchorXMm, dim), to3DY(by, dim), 3.6 * SCALE);
        group.add(rocker);

        const anchorHoleGeo = new THREE.CylinderGeometry(1.7 * SCALE, 1.7 * SCALE, 1.6 * SCALE, 10).rotateX(Math.PI / 2);
        for (let s = 0; s < 6; s++) {
          const syMm = by - bridgeSpreadMm / 2 + (bridgeSpreadMm * s) / 5;
          const ah = new THREE.Mesh(anchorHoleGeo, darkHoleMat);
          ah.position.set(to3DX(jmAnchorXMm, dim), to3DY(syMm, dim), 4.6 * SCALE);
          group.add(ah);
        }

        // Rectangular Tremolo Slide Lock Button + slot
        const lockSlot = new THREE.Mesh(new THREE.BoxGeometry(15 * SCALE, 6.0 * SCALE, 1.2 * SCALE), darkHoleMat);
        lockSlot.position.set(to3DX(tailCenterXMm - 10, dim), to3DY(by, dim), 2.5 * SCALE);
        const lockBtn = new THREE.Mesh(new THREE.BoxGeometry(9.5 * SCALE, 9.5 * SCALE, 4.2 * SCALE), chromeMat);
        lockBtn.position.set(to3DX(tailCenterXMm - 8, dim), to3DY(by, dim), 4.4 * SCALE);
        group.add(lockSlot, lockBtn);

        // 6 Perimeter Tailpiece Mounting Screws
        const tScGeo = new THREE.CylinderGeometry(1.8 * SCALE, 1.5 * SCALE, 0.9 * SCALE, 10).rotateX(Math.PI / 2);
        [-tailWMm * 0.38, tailWMm * 0.38].forEach((ox) => {
          [-tailHMm * 0.40, 0, tailHMm * 0.40].forEach((oy) => {
            const sc = new THREE.Mesh(tScGeo, chromeMat);
            sc.position.set(to3DX(tailCenterXMm + ox, dim), to3DY(by + oy, dim), 2.9 * SCALE);
            group.add(sc);
          });
        });

        // Collet Socket + Long Jazzmaster Curved Tremolo Arm + Vintage Tip
        const sockXMm = tailCenterXMm + 10;
        const sockYMm = by + tailHMm * 0.34;
        const sx = to3DX(sockXMm, dim);
        const sy = to3DY(sockYMm, dim);
        const collet = new THREE.Mesh(new THREE.CylinderGeometry(4.2 * SCALE, 4.6 * SCALE, 4.8 * SCALE, 14).rotateX(Math.PI / 2), chromeMat);
        collet.position.set(sx, sy, 4.4 * SCALE);
        const armCurve = new THREE.CatmullRomCurve3([
          new THREE.Vector3(sx, sy, 4.8 * SCALE),
          new THREE.Vector3(sx, sy, 26.0 * SCALE),
          new THREE.Vector3(sx + 26 * SCALE, sy - 10 * SCALE, 37.0 * SCALE),
          new THREE.Vector3(sx + 88 * SCALE, sy - 26 * SCALE, 40.0 * SCALE),
          new THREE.Vector3(sx + 132 * SCALE, sy - 34 * SCALE, 42.5 * SCALE)
        ]);
        const armMesh = new THREE.Mesh(new THREE.TubeGeometry(armCurve, 24, 2.2 * SCALE, 10, false), chromeMat);
        const endPt = armCurve.getPoint(1);
        const endTan = armCurve.getTangent(1).normalize();
        const tipLen = 28 * SCALE;
        const tipMesh = new THREE.Mesh(new THREE.CylinderGeometry(3.4 * SCALE, 3.1 * SCALE, tipLen, 12), vintagePegMat);
        tipMesh.position.copy(endPt).addScaledVector(endTan, tipLen * 0.35);
        tipMesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), endTan);
        group.add(collet, armMesh, tipMesh);
      } else if (bridgeKind === 'tele-ashtray') {
        // Telecaster Ashtray Bridge: extended chrome pickup-mount plate + 3-sided raised rim + 3 compensated brass barrel saddles + intonation screws & springs
        bridgeStringZMm = 10.8;
        const bridgePk = Array.isArray(spec.pickups)
          ? spec.pickups.find((p) => String(p.slot || '').toLowerCase() === 'bridge')
          : null;
        const plateLeftMm = bx - bw * 0.5;
        const plateRightMm = bridgePk
          ? Math.max(bx + bw * 0.5, num(bridgePk.xMm, bx + 46) + num(bridgePk.widthMm, 18) * 0.5 + 7)
          : (bx + bw * 0.5);
        const fullW = plateRightMm - plateLeftMm;
        const fullCx = (plateLeftMm + plateRightMm) * 0.5;

        // Full Tele bridge + pickup mounting plate
        const plateShape = createRoundedRectShape(THREE, fullW * SCALE, bh * SCALE, 4.2 * SCALE);
        const plateGeo = new THREE.ExtrudeGeometry(plateShape, { depth: 2.4 * SCALE, bevelEnabled: true, bevelThickness: 0.4 * SCALE, bevelSize: 0.4 * SCALE, bevelSegments: 2 });
        const plateMesh = new THREE.Mesh(plateGeo, chromeMat);
        plateMesh.position.set(to3DX(fullCx, dim), to3DY(by, dim), 0.4 * SCALE);
        group.add(plateMesh);

        // Raised 3-sided Ashtray Rim walls (upper, lower, rear tail)
        const railLen = bw * SCALE;
        const railGeo = new THREE.BoxGeometry(railLen, 2.8 * SCALE, 7.6 * SCALE);
        [-1, 1].forEach((sgn) => {
          const rail = new THREE.Mesh(railGeo, chromeMat);
          rail.position.set(to3DX(bx, dim), to3DY(by + sgn * (bh / 2 - 1.5), dim), 4.2 * SCALE);
          group.add(rail);
        });
        const rearWall = new THREE.Mesh(new THREE.BoxGeometry(2.8 * SCALE, bh * SCALE, 7.8 * SCALE), chromeMat);
        rearWall.position.set(to3DX(plateLeftMm + 1.4, dim), to3DY(by, dim), 4.3 * SCALE);
        group.add(rearWall);

        // 4 Corner mounting screws
        const mScGeo = new THREE.CylinderGeometry(1.8 * SCALE, 1.5 * SCALE, 0.9 * SCALE, 10).rotateX(Math.PI / 2);
        [plateLeftMm + 9, plateRightMm - 7].forEach((sxMm) => {
          [-bh * 0.39, bh * 0.39].forEach((oy) => {
            const sc = new THREE.Mesh(mScGeo, chromeMat);
            sc.position.set(to3DX(sxMm, dim), to3DY(by + oy, dim), 3.1 * SCALE);
            group.add(sc);
          });
        });

        // 3 Compensated Brass Barrel Saddles + Intonation Screws & Coils
        const barrelLen = (bridgeSpreadMm / 3) * 0.88 * SCALE;
        const barrelGeo = new THREE.CylinderGeometry(3.85 * SCALE, 3.85 * SCALE, barrelLen, 16);
        const screwLen = Math.max(12, dim.bridgeSaddleX - plateLeftMm - 4) * SCALE;
        const screwGeo = new THREE.CylinderGeometry(1.15 * SCALE, 1.15 * SCALE, screwLen, 8).rotateZ(Math.PI / 2);
        const springGeo = new THREE.CylinderGeometry(2.05 * SCALE, 2.05 * SCALE, screwLen * 0.55, 10).rotateZ(Math.PI / 2);
        const grooveGeo = new THREE.TorusGeometry(3.92 * SCALE, 0.32 * SCALE, 6, 16);
        grooveGeo.rotateX(Math.PI / 2);

        for (let pair = 0; pair < 3; pair++) {
          const pyMm = by - bridgeSpreadMm / 2 + bridgeSpreadMm * ((pair * 2 + 0.5) / 5);
          const py3 = to3DY(pyMm, dim);
          const barrel = new THREE.Mesh(barrelGeo, brassMat);
          barrel.position.set(to3DX(dim.bridgeSaddleX, dim), py3, 7.4 * SCALE);
          const sc = new THREE.Mesh(screwGeo, chromeMat);
          sc.position.set(to3DX((plateLeftMm + dim.bridgeSaddleX) * 0.5, dim), py3, 6.2 * SCALE);
          const sp = new THREE.Mesh(springGeo, darkMetalMat);
          sp.position.set(to3DX(dim.bridgeSaddleX - 9, dim), py3, 6.2 * SCALE);
          group.add(barrel, sc, sp);
          // 2 string grooves per barrel
          [-barrelLen * 0.25, barrelLen * 0.25].forEach((gy) => {
            const gr = new THREE.Mesh(grooveGeo, darkMetalMat);
            gr.position.set(to3DX(dim.bridgeSaddleX, dim), py3 + gy, 7.4 * SCALE);
            group.add(gr);
          });
        }
      } else {
        // Stratocaster 2-Point / Vintage Tremolo: beveled plate + 6 individually separated saddles + intonation screws & springs + pivot studs + arm
        bridgeStringZMm = 11.2;
        const plateShape = createRoundedRectShape(THREE, bw * SCALE, bh * SCALE, 4.0 * SCALE);
        const plateGeo = new THREE.ExtrudeGeometry(plateShape, {
          depth: 3.0 * SCALE,
          bevelEnabled: true,
          bevelThickness: 0.65 * SCALE,
          bevelSize: 0.65 * SCALE,
          bevelSegments: 2
        });
        const plateMesh = new THREE.Mesh(plateGeo, hwMat);
        plateMesh.position.set(to3DX(bx, dim), to3DY(by, dim), 0.65 * SCALE);
        group.add(plateMesh);

        // Rear bent lip wall for intonation screws
        const rearLip = new THREE.Mesh(new THREE.BoxGeometry(2.6 * SCALE, (bridgeSpreadMm + 8) * SCALE, 7.8 * SCALE), hwMat);
        rearLip.position.set(to3DX(bx - bw * 0.46, dim), to3DY(by, dim), 4.5 * SCALE);
        group.add(rearLip);

        // 6 Individually Separated Saddles + Center String Groove + Height Grub Screws + Intonation Screws & Springs
        const saddleW3 = Math.min(14.5, bw * 0.34) * SCALE;
        const saddleH3 = ((bridgeSpreadMm / 6) * 0.74) * SCALE; // Clear separation gap between saddles
        const saddleGeo = new THREE.BoxGeometry(saddleW3, saddleH3, 6.2 * SCALE);
        const grooveGeo = new THREE.BoxGeometry(saddleW3 + 0.2 * SCALE, 0.85 * SCALE, 0.9 * SCALE);
        const intScrewGeo = new THREE.CylinderGeometry(1.1 * SCALE, 1.1 * SCALE, (bw * 0.44) * SCALE, 8).rotateZ(Math.PI / 2);
        const intSpringGeo = new THREE.CylinderGeometry(1.85 * SCALE, 1.85 * SCALE, (bw * 0.26) * SCALE, 10).rotateZ(Math.PI / 2);
        const grubGeo = new THREE.CylinderGeometry(0.85 * SCALE, 0.85 * SCALE, 1.0 * SCALE, 8).rotateX(Math.PI / 2);

        for (let s = 0; s < 6; s++) {
          const syMm = by - bridgeSpreadMm / 2 + (bridgeSpreadMm * s) / 5;
          const sy3 = to3DY(syMm, dim);
          const stagMm = (s - 2.5) * 0.55;
          const sx3 = to3DX(dim.bridgeSaddleX + stagMm, dim);
          const sm = new THREE.Mesh(saddleGeo, hwMat);
          sm.position.set(sx3, sy3, 7.2 * SCALE);
          const gr = new THREE.Mesh(grooveGeo, darkMetalMat);
          gr.position.set(sx3, sy3, 10.1 * SCALE);
          const isc = new THREE.Mesh(intScrewGeo, chromeMat);
          isc.position.set(to3DX(bx - bw * 0.24, dim), sy3, 6.2 * SCALE);
          const isp = new THREE.Mesh(intSpringGeo, darkMetalMat);
          isp.position.set(to3DX(bx - bw * 0.28, dim), sy3, 6.2 * SCALE);
          const g1 = new THREE.Mesh(grubGeo, darkMetalMat);
          g1.position.set(sx3 + saddleW3 * 0.24, sy3 - saddleH3 * 0.30, 10.4 * SCALE);
          const g2 = new THREE.Mesh(grubGeo, darkMetalMat);
          g2.position.set(sx3 + saddleW3 * 0.24, sy3 + saddleH3 * 0.30, 10.4 * SCALE);
          group.add(sm, gr, isc, isp, g1, g2);
        }

        // 2 Pivot Studs on front edge (+X)
        const studGeo = new THREE.CylinderGeometry(3.4 * SCALE, 3.4 * SCALE, 7.0 * SCALE, 14).rotateX(Math.PI / 2);
        [-1, 1].forEach((sgn) => {
          const stud = new THREE.Mesh(studGeo, hwMat);
          stud.position.set(to3DX(bx + bw * 0.38, dim), to3DY(by + sgn * (bh * 0.39), dim), 3.6 * SCALE);
          group.add(stud);
        });

        // 3D Whammy Bar (Tremolo Arm) + Ergonomic Tip
        const bRaw = String(b.type || '').toLowerCase();
        if (bRaw.includes('tremolo') || bRaw.includes('vibrato')) {
          const sx = to3DX(bx + bw * 0.22, dim);
          const sy = to3DY(by + bh * 0.40, dim);
          const armCurve = new THREE.CatmullRomCurve3([
            new THREE.Vector3(sx, sy, 3.4 * SCALE),
            new THREE.Vector3(sx, sy, 23.0 * SCALE),
            new THREE.Vector3(sx - 26 * SCALE, sy - 24 * SCALE, 35.0 * SCALE),
            new THREE.Vector3(sx - 78 * SCALE, sy - 48 * SCALE, 37.5 * SCALE),
            new THREE.Vector3(sx - 104 * SCALE, sy - 56 * SCALE, 41.0 * SCALE)
          ]);
          const armMesh = new THREE.Mesh(new THREE.TubeGeometry(armCurve, 22, 2.25 * SCALE, 10, false), hwMat);
          const endPt = armCurve.getPoint(1);
          const endTan = armCurve.getTangent(1).normalize();
          const tipLen = 28 * SCALE;
          const tipMesh = new THREE.Mesh(new THREE.CylinderGeometry(3.4 * SCALE, 3.1 * SCALE, tipLen, 12), isBlackHardware ? darkMetalMat : vintagePegMat);
          tipMesh.position.copy(endPt).addScaledVector(endTan, tipLen * 0.35);
          tipMesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), endTan);
          group.add(armMesh, tipMesh);
        }
      }
    }

    // =========================================================================
    // 10. 6 STRINGS (Tailpiece [-X] -> Bridge Saddle -> Nut -> Mapped Tuners [+X])
    // =========================================================================
    const tomTailZMm = isCarvedTop ? surfaceZMm(tomTailXMm, cy) + 8.4 : 8.4;
    for (let s = 0; s < 6; s++) {
      const yNutMm = cy - nutSpread / 2 + (nutSpread * s) / 5;
      const yBridgeMm = cy - bridgeSpreadMm / 2 + (bridgeSpreadMm * s) / 5;
      const uNut = (cy - yNutMm) / (wNut / 2);
      const nutStringZ = (fbEdgeZMm + fbCrownMm * (1 - uNut * uNut) + (isFloyd ? 3.4 : 2.6)) * SCALE;
      const radius = (0.36 + (5 - s) * 0.08) * SCALE;

      const pNut = new THREE.Vector3(to3DX(dim.nutXMm, dim), to3DY(yNutMm, dim), nutStringZ);
      const pBridge = new THREE.Vector3(to3DX(dim.bridgeSaddleX, dim), to3DY(yBridgeMm, dim), bridgeStringZMm * SCALE);

      const scaleStr = buildStringSegment(THREE, pNut, pBridge, radius, stringMat);
      if (scaleStr) group.add(scaleStr);

      if (isTomBridge) {
        const pTail = new THREE.Vector3(to3DX(tomTailXMm, dim), to3DY(yBridgeMm, dim), tomTailZMm * SCALE);
        const tailStr = buildStringSegment(THREE, pBridge, pTail, radius, stringMat);
        if (tailStr) group.add(tailStr);
      } else if (isJmTrem) {
        const pJmTail = new THREE.Vector3(to3DX(jmAnchorXMm, dim), to3DY(yBridgeMm, dim), jmAnchorZMm * SCALE);
        const tailStr = buildStringSegment(THREE, pBridge, pJmTail, radius, stringMat);
        if (tailStr) group.add(tailStr);
      }

      const targetTuner = mappedTuners[s];
      const pTuner = targetTuner ? tunerWrapMap.get(targetTuner) : null;
      if (pTuner) {
        const headStr = buildStringSegment(THREE, pNut, pTuner, radius, stringMat);
        if (headStr) group.add(headStr);
      }
    }

    return { group, dim, textureCount: createdTextures.length };
  }

  const TEXTURE_MATERIAL_KEYS = [
    'map',
    'roughnessMap',
    'metalnessMap',
    'bumpMap',
    'normalMap',
    'aoMap',
    'emissiveMap',
    'alphaMap',
    'clearcoatMap',
    'clearcoatRoughnessMap',
    'clearcoatNormalMap'
  ];

  function disposeObjectTree(root) {
    if (!root) return { geometries: 0, materials: 0, textures: 0 };
    const geometries = new Set();
    const materials = new Set();
    const textures = new Set();

    root.traverse((obj) => {
      if (obj.geometry) geometries.add(obj.geometry);
      if (obj.userData && Array.isArray(obj.userData.textures)) {
        obj.userData.textures.forEach((t) => { if (t) textures.add(t); });
        obj.userData.textures.length = 0;
      }
      if (obj.material) {
        const list = Array.isArray(obj.material) ? obj.material : [obj.material];
        list.forEach((m) => {
          if (!m) return;
          materials.add(m);
          for (let i = 0; i < TEXTURE_MATERIAL_KEYS.length; i++) {
            const tex = m[TEXTURE_MATERIAL_KEYS[i]];
            if (tex && typeof tex.dispose === 'function') textures.add(tex);
          }
        });
      }
    });

    textures.forEach((t) => {
      if (typeof t.dispose === 'function') t.dispose();
    });
    geometries.forEach((g) => {
      if (typeof g.dispose === 'function') g.dispose();
    });
    materials.forEach((m) => {
      if (typeof m.dispose === 'function') m.dispose();
    });
    return { geometries: geometries.size, materials: materials.size, textures: textures.size };
  }

  function hasWebGLSupport() {
    try {
      const c = document.createElement('canvas');
      return Boolean(c.getContext('webgl2') || c.getContext('webgl') || c.getContext('experimental-webgl'));
    } catch (e) {
      return false;
    }
  }

  function renderFallback(stageEl, message) {
    stageEl.innerHTML = `
      <div class="tp-bp3d-fallback" role="status">
        <div class="tp-bp3d-fallback-title">3D 뷰어를 표시할 수 없습니다</div>
        <div class="tp-bp3d-fallback-desc">${escapeHtml(message)}</div>
      </div>`;
  }

  function disposeContainer(container) {
    if (!container) return;
    const existing = activeControllers.get(container);
    if (existing) {
      existing.dispose();
      activeControllers.delete(container);
    }
  }

  function disposeAll() {
    activeControllers.forEach((ctrl) => {
      try { ctrl.dispose(); } catch (e) { /* ignore */ }
    });
    activeControllers.clear();
  }

  /**
   * Mounts a parametric Three.js 3D viewer inside `container`.
   * @param {HTMLElement} container
   * @param {Object} options { guitars: [g] or [gA, gB], mode: 'single'|'compare' }
   */
  async function mount(container, options) {
    if (!container) return null;
    disposeContainer(container);

    options = options || {};
    const guitars = (options.guitars || []).filter((g) => window.TPBlueprint2D && window.TPBlueprint2D.hasValidSpec(g));
    if (!guitars.length) {
      renderFallback(container, '정밀 3D 도면 데이터(blueprintSpec)가 아직 등록되지 않은 모델입니다.');
      return null;
    }

    const isCompare = options.mode === 'compare' && guitars.length >= 2;
    const primary = guitars[0];
    const acc = window.TPBlueprint2D.getAccuracyInfo(primary.blueprintSpec);
    const confText = acc.confidencePct !== null ? ` (${acc.confidencePct}%)` : '';

    container.innerHTML = `
      <div class="tp-bp3d-shell" data-mode="${isCompare ? 'compare' : 'single'}">
        <div class="tp-bp3d-toolbar">
          <div class="tp-bp3d-meta">
            <span class="tp-pill tp-bp-acc-badge ${acc.badgeClass}">${escapeHtml(acc.label)}${escapeHtml(confText)}</span>
            <span class="tp-bp3d-hint">드래그 회전 · 휠 확대/축소 · 우클릭 이동</span>
          </div>
          <div class="tp-bp3d-actions" role="group" aria-label="3D 카메라 시점 제어">
            <button type="button" class="tp-btn tp-btn-gray tp-bp3d-cam-btn" data-cam="iso" aria-pressed="true">등각</button>
            <button type="button" class="tp-btn tp-btn-gray tp-bp3d-cam-btn" data-cam="front" aria-pressed="false">정면</button>
            <button type="button" class="tp-btn tp-btn-gray tp-bp3d-cam-btn" data-cam="back" aria-pressed="false">뒷면</button>
            <button type="button" class="tp-btn tp-btn-gray tp-bp3d-cam-btn" data-cam="vertical" aria-pressed="false">세로</button>
            <button type="button" class="tp-btn tp-btn-gray tp-bp3d-cam-btn" data-cam="side" aria-pressed="false">측면</button>
            <button type="button" class="tp-btn tp-btn-soft tp-bp3d-reset-btn">뷰 리셋</button>
          </div>
        </div>
        <div class="tp-bp3d-canvas-host" aria-label="파라메트릭 3D 기타 모델 뷰어" role="img">
          <div class="tp-bp3d-loading" role="status">3D 모델 불러오는 중...</div>
        </div>
      </div>`;

    const hostEl = container.querySelector('.tp-bp3d-canvas-host');
    if (!hasWebGLSupport()) {
      renderFallback(hostEl, '이 브라우저 또는 환경에서는 WebGL이 지원되지 않습니다. 2D 도면 탭에서 정밀 치수를 확인해 주세요.');
      return null;
    }

    let disposed = false;
    let rafId = 0;
    let resizeObserver = null;
    let renderer = null;
    let controls = null;
    let scene = null;
    let camera = null;
    let envRT = null;
    let contextLostHandler = null;
    let lastDisposeStats = null;

    const controller = {
      setView: function () {},
      resetView: function () {},
      getStats: function () {
        return {
          disposed,
          rendererInfo: renderer ? {
            geometries: renderer.info.memory.geometries,
            textures: renderer.info.memory.textures
          } : null,
          lastDisposeStats
        };
      },
      dispose: function () {
        if (disposed) return;
        disposed = true;
        if (rafId) {
          cancelAnimationFrame(rafId);
          rafId = 0;
        }
        if (resizeObserver) {
          try { resizeObserver.disconnect(); } catch (e) { /* ignore */ }
          resizeObserver = null;
        }
        if (controls && typeof controls.dispose === 'function') {
          try { controls.dispose(); } catch (e) { /* ignore */ }
          controls = null;
        }
        if (envRT) {
          try { envRT.dispose(); } catch (e) { /* ignore */ }
          envRT = null;
        }
        if (scene) {
          scene.environment = null;
          lastDisposeStats = disposeObjectTree(scene);
          scene.clear();
          scene = null;
        }
        if (renderer) {
          try {
            if (contextLostHandler && renderer.domElement) {
              renderer.domElement.removeEventListener('webglcontextlost', contextLostHandler);
            }
            renderer.dispose();
            if (typeof renderer.forceContextLoss === 'function') {
              renderer.forceContextLoss();
            }
            if (renderer.domElement && renderer.domElement.parentNode) {
              renderer.domElement.parentNode.removeChild(renderer.domElement);
            }
          } catch (e) { /* ignore */ }
          renderer = null;
        }
      }
    };

    activeControllers.set(container, controller);

    try {
      const { THREE, OrbitControls } = await loadThreeModules();
      if (disposed || !container.isConnected || !hostEl.isConnected) {
        controller.dispose();
        return null;
      }

      const initW = Math.max(240, hostEl.clientWidth || 640);
      const initH = Math.max(260, hostEl.clientHeight || 420);

      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'default' });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(initW, initH);
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.12;

      contextLostHandler = (ev) => {
        ev.preventDefault();
        if (!disposed) {
          renderFallback(hostEl, 'WebGL 그래픽 컨텍스트가 해제되었습니다. 탭을 다시 선택하거나 페이지를 새로고침해 주세요.');
        }
      };
      renderer.domElement.addEventListener('webglcontextlost', contextLostHandler, false);

      scene = new THREE.Scene();
      scene.background = new THREE.Color('#0B1326');

      envRT = createStudioEnvironment(THREE, renderer);
      if (envRT && envRT.texture) {
        scene.environment = envRT.texture;
        scene.environmentIntensity = 0.72;
      }

      const gridSize = isCompare ? 18 : 14;
      const grid = new THREE.GridHelper(gridSize, 24, 0x334155, 0x1e293b);
      grid.rotation.x = Math.PI / 2;
      grid.position.z = -1.6;
      scene.add(grid);

      // Balanced studio lighting (front key/fill + strong back rim so back belly-cut & C-neck read cleanly)
      const hemi = new THREE.HemisphereLight(0xf8fafc, 0x1e293b, 0.88);
      scene.add(hemi);

      const keyLight = new THREE.DirectionalLight(0xfffaf0, 1.45);
      keyLight.position.set(-4, 6, 11);
      scene.add(keyLight);

      const fillLight = new THREE.DirectionalLight(0x93c5fd, 0.65);
      fillLight.position.set(7, -4, 7);
      scene.add(fillLight);

      const rimLight = new THREE.DirectionalLight(0xfde68a, 0.85);
      rimLight.position.set(-3, 6, -10);
      scene.add(rimLight);

      const backFillLight = new THREE.DirectionalLight(0xe2e8f0, 0.55);
      backFillLight.position.set(4, -5, -9);
      scene.add(backFillLight);

      const modelPivot = new THREE.Group();
      const modelRoot = new THREE.Group();
      if (isCompare) {
        const builtA = buildGuitarMeshGroup(THREE, guitars[0], { tintColor: '#3B82F6' });
        const builtB = buildGuitarMeshGroup(THREE, guitars[1], { tintColor: '#F43F5E' });
        const sepY = (Math.max(builtA.dim.bodyWidth, builtB.dim.bodyWidth) * 0.62) * SCALE;
        builtA.group.position.y = sepY;
        builtB.group.position.y = -sepY;
        modelRoot.add(builtA.group, builtB.group);
      } else {
        const built = buildGuitarMeshGroup(THREE, primary, {});
        modelRoot.add(built.group);
      }

      // Center modelRoot at origin inside modelPivot so vertical 90° rotation stays dead-center
      const rawBox = new THREE.Box3().setFromObject(modelRoot);
      const rawCenter = rawBox.getCenter(new THREE.Vector3());
      const rawSize = rawBox.getSize(new THREE.Vector3());
      modelRoot.position.sub(rawCenter);
      modelPivot.add(modelRoot);
      scene.add(modelPivot);

      const box = new THREE.Box3().setFromObject(modelPivot);
      const sphere = box.getBoundingSphere(new THREE.Sphere());
      const radius = Math.max(sphere.radius, 3.5);
      const center = new THREE.Vector3(0, 0, 0);

      camera = new THREE.PerspectiveCamera(35, initW / initH, 0.05, 180);
      const dist = radius * 2.18;
      const halfVFovRad = THREE.MathUtils.degToRad(camera.fov * 0.5);
      const vertDist = Math.max(dist * 1.12, (rawSize.x * 0.57) / Math.tan(halfVFovRad));

      const presets = {
        iso: {
          rotZ: 0,
          pos: new THREE.Vector3(-dist * 0.18, -dist * 0.36, dist * 0.86),
          target: center.clone()
        },
        front: {
          rotZ: 0,
          pos: new THREE.Vector3(0, 0, dist * 1.00),
          target: center.clone()
        },
        vertical: {
          // Rotate +90° CCW around Z: +X headstock -> UP (+Y), -X body -> DOWN (-Y),
          // +Y bass/upper horn -> LEFT (-X), -Y treble/knobs -> RIGHT (+X)
          rotZ: Math.PI / 2,
          pos: new THREE.Vector3(0, 0, vertDist),
          target: center.clone()
        },
        side: {
          rotZ: 0,
          pos: new THREE.Vector3(0, -dist * 0.90, dist * 0.32),
          target: center.clone()
        },
        back: {
          rotZ: 0,
          gridZ: 1.6,
          pos: new THREE.Vector3(-dist * 0.26, dist * 0.40, -dist * 0.80),
          target: center.clone()
        }
      };

      controls = new OrbitControls(camera, renderer.domElement);
      controls.enableDamping = !(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
      controls.dampingFactor = 0.08;
      controls.enablePan = true;
      controls.minDistance = radius * 0.35;
      controls.maxDistance = Math.max(radius * 5.2, vertDist * 2.2);

      function applyPreset(name) {
        const p = presets[name] || presets.iso;
        modelPivot.rotation.z = p.rotZ || 0;
        grid.position.z = p.gridZ !== undefined ? p.gridZ : -1.6;
        camera.position.copy(p.pos);
        controls.target.copy(p.target);
        controls.update();
        if (renderer && scene && camera) {
          renderer.render(scene, camera);
        }
        container.querySelectorAll('.tp-bp3d-cam-btn').forEach((btn) => {
          btn.setAttribute('aria-pressed', btn.dataset.cam === name ? 'true' : 'false');
        });
      }

      controller.setView = applyPreset;
      controller.resetView = function () { applyPreset('iso'); };
      controller.setCamera = function (posArr, targetArr, gridZ) {
        if (disposed || !camera || !controls) return;
        modelPivot.rotation.z = 0;
        if (typeof gridZ === 'number') grid.position.z = gridZ;
        if (Array.isArray(posArr) && posArr.length === 3) {
          camera.position.set(posArr[0], posArr[1], posArr[2]);
        }
        if (Array.isArray(targetArr) && targetArr.length === 3) {
          controls.target.set(targetArr[0], targetArr[1], targetArr[2]);
        }
        controls.update();
        if (renderer && scene && camera) {
          renderer.render(scene, camera);
        }
      };

      hostEl.innerHTML = '';
      renderer.domElement.className = 'tp-bp3d-canvas';
      renderer.domElement.setAttribute('data-bp3d-ready', 'true');
      hostEl.appendChild(renderer.domElement);
      applyPreset('iso');

      container.querySelectorAll('.tp-bp3d-cam-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          if (!disposed) applyPreset(btn.dataset.cam);
        });
      });
      const resetBtn = container.querySelector('.tp-bp3d-reset-btn');
      if (resetBtn) {
        resetBtn.addEventListener('click', () => {
          if (!disposed) controller.resetView();
        });
      }

      if (typeof ResizeObserver !== 'undefined') {
        resizeObserver = new ResizeObserver(() => {
          if (disposed || !renderer || !camera || !hostEl.isConnected) return;
          const nw = hostEl.clientWidth;
          const nh = hostEl.clientHeight;
          if (nw > 10 && nh > 10) {
            camera.aspect = nw / nh;
            camera.updateProjectionMatrix();
            renderer.setSize(nw, nh);
            renderer.render(scene, camera);
          }
        });
        resizeObserver.observe(hostEl);
      }

      function animate() {
        if (disposed || !renderer || !scene || !camera) return;
        rafId = requestAnimationFrame(animate);
        if (controls) controls.update();
        renderer.render(scene, camera);
      }
      animate();

      return controller;
    } catch (err) {
      if (!disposed) {
        renderFallback(hostEl, '3D 뷰어 초기화 중 문제가 발생했습니다. 2D 도면 탭을 이용해 주세요.');
      }
      controller.dispose();
      return null;
    }
  }

  function getActiveController(container) {
    return activeControllers.get(container) || null;
  }

  window.TPBlueprint3D = {
    mount,
    disposeContainer,
    disposeAll,
    getActiveController,
    hasWebGLSupport
  };
})();
