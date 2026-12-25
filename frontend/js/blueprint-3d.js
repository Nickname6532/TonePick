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

  function createWoodGrainTextures(THREE, woodType, seed, tracker) {
    const w = 512;
    const h = 256;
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
      rosewood: { base: '#3D2418', dark: '#1D0F0A', light: '#5D3927', rough: 0.56, varR: 0.16, pores: 0.32 },
      ebony: { base: '#1E1B1A', dark: '#100E0E', light: '#2F2A27', rough: 0.44, varR: 0.12, pores: 0.16 },
      maple: { base: '#E3C696', dark: '#C39A63', light: '#F1DAB2', rough: 0.36, varR: 0.12, pores: 0.14 },
      'roasted-maple': { base: '#BA834B', dark: '#8A5628', light: '#D19E67', rough: 0.38, varR: 0.14, pores: 0.18 },
      mahogany: { base: '#6D3422', dark: '#3D1A10', light: '#8B4932', rough: 0.42, varR: 0.15, pores: 0.30 },
      walnut: { base: '#5E3B28', dark: '#361F14', light: '#7A5038', rough: 0.46, varR: 0.15, pores: 0.25 }
    };
    const pal = palettes[woodType] || palettes.maple;
    const rng = createRng(seed);

    ctx.fillStyle = pal.base;
    ctx.fillRect(0, 0, w, h);

    // Organic longitudinal wood fibers
    const bands = 95;
    for (let i = 0; i < bands; i++) {
      const y0 = (i / bands) * h + (rng() - 0.5) * 4;
      const amp = 1.5 + rng() * 5.5;
      const freq = 0.008 + rng() * 0.018;
      const phase = rng() * Math.PI * 2;
      ctx.beginPath();
      for (let x = 0; x <= w; x += 16) {
        const yy = y0 + Math.sin(x * freq + phase) * amp;
        if (x === 0) ctx.moveTo(x, yy);
        else ctx.lineTo(x, yy);
      }
      ctx.strokeStyle = i % 3 === 0 ? pal.light : pal.dark;
      ctx.globalAlpha = 0.10 + rng() * 0.22;
      ctx.lineWidth = 0.8 + rng() * 2.8;
      ctx.stroke();
    }

    // Fine wood pores
    ctx.globalAlpha = pal.pores;
    ctx.fillStyle = pal.dark;
    for (let p = 0; p < 520; p++) {
      const px = rng() * w;
      const py = rng() * h;
      const pw = 4 + rng() * 18;
      ctx.fillRect(px, py, pw, 0.9);
    }
    ctx.globalAlpha = 1;

    // Matching roughness map
    const baseByte = Math.round(pal.rough * 255);
    rCtx.fillStyle = rgbStr(baseByte, baseByte, baseByte);
    rCtx.fillRect(0, 0, 256, 128);
    for (let i = 0; i < 80; i++) {
      const y = rng() * 128;
      const v = clamp(Math.round(baseByte + (rng() - 0.5) * pal.varR * 255), 35, 235);
      rCtx.fillStyle = rgbStr(v, v, v, 0.35);
      rCtx.fillRect(0, y, 256, 1 + rng() * 2.5);
    }

    const map = new THREE.CanvasTexture(colorCanvas);
    map.colorSpace = THREE.SRGBColorSpace;
    map.wrapS = THREE.RepeatWrapping;
    map.wrapT = THREE.RepeatWrapping;

    const roughnessMap = new THREE.CanvasTexture(roughCanvas);
    roughnessMap.wrapS = THREE.RepeatWrapping;
    roughnessMap.wrapT = THREE.RepeatWrapping;

    return {
      map: registerTex(map, tracker),
      roughnessMap: registerTex(roughnessMap, tracker)
    };
  }

  function createElectricBodyTextures(THREE, guitar, dim, bodyColorHex, tracker) {
    const size = 512;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return { map: null, roughnessMap: null };

    const meta = `${(guitar && guitar.colorName) || ''} ${(guitar && guitar.model) || ''} ${(guitar && guitar.bodyShape) || ''}`;
    const bodyWood = String((guitar && guitar.bodyWood) || '').toLowerCase();
    const isBurst = /(sunburst|burst|fade|honey|tea|bourbon)/i.test(meta);
    const isFlame = isBurst && (dim.bodyThickness >= 49 || /les paul|prs|flame/i.test(meta));
    const isTransparentCherry = !isBurst && /(cherry|wine|mahogany|sg)/i.test(meta) && bodyWood.includes('mahogany');
    const rng = createRng(hashString((guitar && guitar.id) || bodyColorHex));

    if (isBurst) {
      // Base bright wood undercoat
      ctx.fillStyle = isFlame ? '#E8B356' : '#E9B14C';
      ctx.fillRect(0, 0, size, size);

      if (isFlame) {
        // Bookmatched vertical tiger/flame maple figuring across body
        for (let half = 0; half < 2; half++) {
          ctx.save();
          ctx.beginPath();
          ctx.rect(0, half === 0 ? 0 : size / 2, size, size / 2);
          ctx.clip();
          const dir = half === 0 ? 1 : -1;
          for (let x = 0; x < size; x += 2) {
            const stripe = Math.sin(x * 0.145 + Math.sin(x * 0.03) * 1.6 + half * 0.7) * 0.5 + 0.5;
            const shade = stripe > 0.5
              ? `rgba(255, 232, 175, ${(stripe - 0.5) * 0.44})`
              : `rgba(115, 58, 16, ${(0.5 - stripe) * 0.42})`;
            ctx.fillStyle = shade;
            ctx.fillRect(x, half === 0 ? 0 : size / 2, 2.5, size / 2);

            // Slight flame angle tilt
            ctx.fillStyle = `rgba(145, 76, 22, ${0.07 * stripe})`;
            ctx.fillRect(x, half === 0 ? 0 : size / 2, 1.5 + dir * 0.2, size / 2);
          }
          ctx.restore();
        }
        // Subtle horizontal maple grain lines + center bookmatch seam
        for (let i = 0; i < 85; i++) {
          const y = rng() * size;
          ctx.strokeStyle = i % 2 === 0 ? 'rgba(120, 62, 18, 0.14)' : 'rgba(255, 226, 162, 0.12)';
          ctx.lineWidth = 0.8 + rng() * 1.4;
          ctx.beginPath();
          ctx.moveTo(0, y);
          ctx.bezierCurveTo(size * 0.33, y + (rng() - 0.5) * 6, size * 0.66, y + (rng() - 0.5) * 6, size, y);
          ctx.stroke();
        }
        ctx.fillStyle = 'rgba(72, 34, 12, 0.22)';
        ctx.fillRect(0, size / 2 - 0.7, size, 1.4);
      } else {
        // Alder/Ash flowing longitudinal wood grain for 3-color sunburst Strat / Superstrat
        for (let i = 0; i < 110; i++) {
          const y0 = (i / 110) * size;
          const amp = 4 + rng() * 12;
          const freq = 0.008 + rng() * 0.012;
          const phase = rng() * Math.PI * 2;
          ctx.beginPath();
          for (let x = 0; x <= size; x += 16) {
            const yy = y0 + Math.sin(x * freq + phase) * amp;
            if (x === 0) ctx.moveTo(x, yy);
            else ctx.lineTo(x, yy);
          }
          ctx.strokeStyle = i % 3 === 0 ? 'rgba(255, 225, 150, 0.20)' : 'rgba(112, 58, 18, 0.20)';
          ctx.lineWidth = 1.2 + rng() * 3.0;
          ctx.stroke();
        }
      }

      // Elliptical Sunburst gradient centered slightly toward lower-bout mass (u ~ 0.44, v ~ 0.50)
      ctx.save();
      ctx.translate(size * 0.46, size * 0.50);
      ctx.scale(1.06, 0.94);
      const grad = ctx.createRadialGradient(0, 0, size * 0.06, 0, 0, size * 0.53);
      if (isFlame) {
        // Iced Tea / Bourbon / Heritage Cherry Sunburst (Les Paul)
        grad.addColorStop(0.00, 'rgba(248, 200, 96, 0.08)');
        grad.addColorStop(0.36, 'rgba(218, 118, 32, 0.34)');
        grad.addColorStop(0.62, 'rgba(154, 42, 16, 0.76)');
        grad.addColorStop(0.82, 'rgba(72, 20, 10, 0.94)');
        grad.addColorStop(1.00, 'rgba(26, 10, 8, 0.99)');
      } else {
        // 3-Color Sunburst / Tri-Fade Burst (Strat / AZ2402)
        grad.addColorStop(0.00, 'rgba(250, 204, 88, 0.06)');
        grad.addColorStop(0.32, 'rgba(232, 134, 34, 0.34)');
        grad.addColorStop(0.55, 'rgba(176, 38, 18, 0.74)');
        grad.addColorStop(0.75, 'rgba(42, 18, 12, 0.95)');
        grad.addColorStop(0.92, 'rgba(18, 12, 12, 0.99)');
        grad.addColorStop(1.00, 'rgba(14, 10, 10, 1.00)');
      }
      ctx.fillStyle = grad;
      ctx.fillRect(-size, -size, size * 2, size * 2);
      ctx.restore();
    } else {
      // Solid or translucent gloss finish with realistic depth and subtle grain
      const rgb = hexToRgb(bodyColorHex);
      ctx.fillStyle = bodyColorHex;
      ctx.fillRect(0, 0, size, size);

      if (isTransparentCherry) {
        // Translucent Heritage Cherry over mahogany grain (SG)
        for (let i = 0; i < 120; i++) {
          const y0 = (i / 120) * size;
          ctx.beginPath();
          const amp = 2 + rng() * 5;
          const phase = rng() * Math.PI * 2;
          for (let x = 0; x <= size; x += 20) {
            const yy = y0 + Math.sin(x * 0.014 + phase) * amp;
            if (x === 0) ctx.moveTo(x, yy);
            else ctx.lineTo(x, yy);
          }
          ctx.strokeStyle = i % 2 === 0
            ? rgbStr(rgb.r * 0.55, rgb.g * 0.45, rgb.b * 0.50, 0.30)
            : rgbStr(rgb.r * 1.25, rgb.g * 1.15, rgb.b * 1.10, 0.16);
          ctx.lineWidth = 1.0 + rng() * 2.4;
          ctx.stroke();
        }
      } else {
        // Fine metallic/lacquer micro-depth variation for solid finishes (Tele Surf Green, Coral Red, etc.)
        const sheen = ctx.createRadialGradient(size * 0.45, size * 0.48, size * 0.05, size * 0.48, size * 0.50, size * 0.62);
        sheen.addColorStop(0, rgbStr(rgb.r + 18, rgb.g + 18, rgb.b + 16, 0.24));
        sheen.addColorStop(0.7, rgbStr(rgb.r, rgb.g, rgb.b, 0.0));
        sheen.addColorStop(1, rgbStr(rgb.r * 0.72, rgb.g * 0.72, rgb.b * 0.74, 0.36));
        ctx.fillStyle = sheen;
        ctx.fillRect(0, 0, size, size);

        // Subtle underlying wood-pore warmth
        for (let i = 0; i < 60; i++) {
          const y = rng() * size;
          ctx.fillStyle = rgbStr(rgb.r * 0.85, rgb.g * 0.85, rgb.b * 0.85, 0.07);
          ctx.fillRect(0, y, size, 1.5 + rng() * 2);
        }
      }
    }

    const map = new THREE.CanvasTexture(canvas);
    map.colorSpace = THREE.SRGBColorSpace;
    map.needsUpdate = true;
    const roughnessMap = createClearcoatRoughnessMap(
      THREE,
      isBurst || isTransparentCherry ? 0.20 : 0.22,
      0.08,
      hashString((guitar && guitar.id) || 'elec') + 77,
      tracker
    );
    return { map: registerTex(map, tracker), roughnessMap };
  }

  function createAcousticTopTextures(THREE, guitar, darkAcoustic, tracker) {
    const size = 512;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return { map: null, roughnessMap: null };

    const meta = `${(guitar && guitar.colorName) || ''} ${(guitar && guitar.model) || ''}`;
    const isVintageBurst = !darkAcoustic && /(burst|tangerine|sunburst|vintage|j-45|j45)/i.test(meta);
    const rng = createRng(hashString((guitar && guitar.id) || 'acoustic') + 19);

    // 1. Base Sitka Spruce soundboard color
    ctx.fillStyle = darkAcoustic ? '#1E222A' : '#E3B474';
    ctx.fillRect(0, 0, size, size);

    // 2. Bookmatched straight spruce grain lines (mirrored symmetrically across center Y = size/2)
    const halfLines = 86;
    for (let i = 1; i <= halfLines; i++) {
      const offset = (i / halfLines) * (size / 2);
      const jitter = (rng() - 0.5) * 1.4;
      const alpha = darkAcoustic ? (0.08 + rng() * 0.14) : (0.12 + rng() * 0.24);
      const lw = 0.6 + rng() * 1.25;
      const stroke = darkAcoustic
        ? (i % 3 === 0 ? `rgba(68, 76, 92, ${alpha})` : `rgba(8, 10, 14, ${alpha})`)
        : (i % 3 === 0 ? `rgba(255, 232, 188, ${alpha * 0.75})` : `rgba(146, 92, 42, ${alpha})`);

      ctx.strokeStyle = stroke;
      ctx.lineWidth = lw;
      // Top half (bass side) & mirrored bottom half (treble side)
      [size / 2 - offset + jitter, size / 2 + offset - jitter].forEach((yy) => {
        ctx.beginPath();
        ctx.moveTo(0, yy);
        ctx.lineTo(size, yy + (rng() - 0.5) * 0.8);
        ctx.stroke();
      });
    }

    // 3. Subtle perpendicular medullary rays ("silking") characteristic of quartersawn spruce
    if (!darkAcoustic) {
      for (let r = 0; r < 140; r++) {
        const x = rng() * size;
        const y = rng() * size;
        const len = 10 + rng() * 34;
        ctx.fillStyle = 'rgba(255, 240, 206, 0.08)';
        ctx.fillRect(x, y, 1.2, len);
      }
    }

    // 4. Subtle bookmatch center seam line along centerline (v = 0.5)
    ctx.fillStyle = darkAcoustic ? 'rgba(255,255,255,0.06)' : 'rgba(116, 68, 28, 0.26)';
    ctx.fillRect(0, size / 2 - 0.8, size, 1.6);

    // 5. Optional Vintage / Tangerine Sunburst (e.g. Gibson J-45 50s Original)
    if (isVintageBurst) {
      ctx.save();
      ctx.translate(size * 0.44, size * 0.50);
      ctx.scale(1.04, 0.94);
      const grad = ctx.createRadialGradient(0, 0, size * 0.08, 0, 0, size * 0.53);
      grad.addColorStop(0.00, 'rgba(246, 188, 92, 0.14)');
      grad.addColorStop(0.38, 'rgba(214, 114, 34, 0.36)');
      grad.addColorStop(0.64, 'rgba(136, 42, 16, 0.76)');
      grad.addColorStop(0.84, 'rgba(48, 18, 10, 0.93)');
      grad.addColorStop(1.00, 'rgba(22, 10, 7, 0.98)');
      ctx.fillStyle = grad;
      ctx.fillRect(-size, -size, size * 2, size * 2);
      ctx.restore();
    }

    const map = new THREE.CanvasTexture(canvas);
    map.colorSpace = THREE.SRGBColorSpace;
    map.needsUpdate = true;
    const roughnessMap = createClearcoatRoughnessMap(
      THREE,
      darkAcoustic ? 0.38 : 0.30,
      0.10,
      hashString((guitar && guitar.id) || 'ac-top') + 31,
      tracker
    );
    return { map: registerTex(map, tracker), roughnessMap };
  }

  function createTortoiseshellTexture(THREE, seed, tracker) {
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    const rng = createRng(seed);

    // Deep dark espresso base
    ctx.fillStyle = '#200B06';
    ctx.fillRect(0, 0, size, size);

    // Layered organic amber / russet / crimson tortoiseshell cells
    const colors = [
      'rgba(138, 34, 14, 0.72)',
      'rgba(186, 68, 18, 0.65)',
      'rgba(224, 118, 34, 0.52)',
      'rgba(92, 18, 10, 0.76)',
      'rgba(245, 164, 62, 0.38)',
      'rgba(28, 9, 6, 0.80)'
    ];
    for (let i = 0; i < 190; i++) {
      const cx = rng() * size;
      const cy = rng() * size;
      const rx = 5 + rng() * 20;
      const ry = 4 + rng() * 14;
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

  function createKnobCapTexture(THREE, style, tracker) {
    const size = 128;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    const c = size / 2;
    if (style === 'reflector') {
      // Gibson top-hat silver/gold reflector cap
      const g = ctx.createRadialGradient(c - 10, c - 10, 4, c, c, c);
      g.addColorStop(0, '#FFFFFF');
      g.addColorStop(0.55, '#D1D5DB');
      g.addColorStop(0.85, '#9CA3AF');
      g.addColorStop(1, '#374151');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, size, size);
      ctx.strokeStyle = 'rgba(30, 41, 59, 0.55)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(c, c, c * 0.74, 0, Math.PI * 2);
      ctx.stroke();
    } else if (style === 'tele') {
      // Knurled chrome dome cap with subtle radial brushed lines + indicator dot
      const g = ctx.createRadialGradient(c - 8, c - 8, 2, c, c, c);
      g.addColorStop(0, '#F8FAFC');
      g.addColorStop(0.7, '#CBD5E1');
      g.addColorStop(1, '#64748B');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, size, size);
      ctx.fillStyle = '#0F172A';
      ctx.beginPath();
      ctx.arc(c + c * 0.48, c, 4.5, 0, Math.PI * 2);
      ctx.fill();
    } else {
      // Strat / Jazzmaster vintage dial knob cap with 1..10 tick marks
      ctx.fillStyle = '#EAE0C8';
      ctx.fillRect(0, 0, size, size);
      ctx.strokeStyle = '#78716C';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(c, c, c * 0.86, 0, Math.PI * 2);
      ctx.stroke();

      ctx.strokeStyle = '#44403C';
      ctx.lineWidth = 2.2;
      for (let i = 0; i < 10; i++) {
        const a = (i / 10) * Math.PI * 2;
        ctx.beginPath();
        ctx.moveTo(c + Math.cos(a) * c * 0.64, c + Math.sin(a) * c * 0.64);
        ctx.lineTo(c + Math.cos(a) * c * 0.84, c + Math.sin(a) * c * 0.84);
        ctx.stroke();
      }
      ctx.strokeStyle = 'rgba(120, 113, 108, 0.45)';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(c, c, c * 0.44, 0, Math.PI * 2);
      ctx.stroke();
    }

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

  /* ---- Mesh Helpers: Watertight Subdivision & UV Normalization ---- */

  /**
   * Welds duplicate vertices and adaptively subdivides triangles whose longest edge
   * exceeds `maxEdgeLen`, using an edge-midpoint cache so adjacent triangles always
   * share vertices (zero T-junctions, 100% watertight for arbitrary non-convex shapes).
   */
  function subdivideGeometryByEdgeLength(THREE, srcGeo, maxEdgeLen, maxPasses) {
    const posAttr = srcGeo.getAttribute('position');
    if (!posAttr) return srcGeo;

    // 1. Weld vertices by quantized coordinates into indexed lists
    const vertMap = new Map();
    const verts = []; // flat [x,y,z, ...]
    const getVertIdx = (x, y, z) => {
      const k = `${Math.round(x * 1e4)},${Math.round(y * 1e4)},${Math.round(z * 1e4)}`;
      let idx = vertMap.get(k);
      if (idx === undefined) {
        idx = verts.length / 3;
        verts.push(x, y, z);
        vertMap.set(k, idx);
      }
      return idx;
    };

    let tris = [];
    const srcIdx = srcGeo.index;
    const count = srcIdx ? srcIdx.count : posAttr.count;
    for (let i = 0; i < count; i += 3) {
      const i0 = srcIdx ? srcIdx.getX(i) : i;
      const i1 = srcIdx ? srcIdx.getX(i + 1) : i + 1;
      const i2 = srcIdx ? srcIdx.getX(i + 2) : i + 2;
      const a = getVertIdx(posAttr.getX(i0), posAttr.getY(i0), posAttr.getZ(i0));
      const b = getVertIdx(posAttr.getX(i1), posAttr.getY(i1), posAttr.getZ(i1));
      const c = getVertIdx(posAttr.getX(i2), posAttr.getY(i2), posAttr.getZ(i2));
      if (a !== b && b !== c && c !== a) tris.push(a, b, c);
    }

    const maxSq = maxEdgeLen * maxEdgeLen;
    const passes = maxPasses || 3;
    const maxVerts = 6500;

    for (let pass = 0; pass < passes; pass++) {
      if (verts.length / 3 >= maxVerts) break;
      const edgeMid = new Map();
      let splitAny = false;

      const edgeKey = (u, v) => (u < v ? `${u}_${v}` : `${v}_${u}`);
      const maybeSplitEdge = (u, v) => {
        const dx = verts[v * 3] - verts[u * 3];
        const dy = verts[v * 3 + 1] - verts[u * 3 + 1];
        const dz = verts[v * 3 + 2] - verts[u * 3 + 2];
        if (dx * dx + dy * dy + dz * dz <= maxSq) return -1;
        const k = edgeKey(u, v);
        let m = edgeMid.get(k);
        if (m === undefined) {
          m = verts.length / 3;
          verts.push(
            (verts[u * 3] + verts[v * 3]) * 0.5,
            (verts[u * 3 + 1] + verts[v * 3 + 1]) * 0.5,
            (verts[u * 3 + 2] + verts[v * 3 + 2]) * 0.5
          );
          edgeMid.set(k, m);
        }
        splitAny = true;
        return m;
      };

      const nextTris = [];
      for (let t = 0; t < tris.length; t += 3) {
        const a = tris[t];
        const b = tris[t + 1];
        const c = tris[t + 2];
        const mab = maybeSplitEdge(a, b);
        const mbc = maybeSplitEdge(b, c);
        const mca = maybeSplitEdge(c, a);

        const bits = (mab >= 0 ? 1 : 0) + (mbc >= 0 ? 2 : 0) + (mca >= 0 ? 4 : 0);
        if (bits === 0) {
          nextTris.push(a, b, c);
        } else if (bits === 7) {
          nextTris.push(a, mab, mca, mab, b, mbc, mbc, c, mca, mab, mbc, mca);
        } else if (bits === 1) {
          nextTris.push(a, mab, c, mab, b, c);
        } else if (bits === 2) {
          nextTris.push(a, b, mbc, a, mbc, c);
        } else if (bits === 4) {
          nextTris.push(a, b, mca, mca, b, c);
        } else if (bits === 3) {
          nextTris.push(a, mab, c, mab, b, mbc, mab, mbc, c);
        } else if (bits === 6) {
          nextTris.push(a, b, mbc, a, mbc, mca, mca, mbc, c);
        } else if (bits === 5) {
          nextTris.push(a, mab, mca, mab, b, c, mab, c, mca);
        }
      }
      tris = nextTris;
      if (!splitAny) break;
    }

    srcGeo.dispose();
    const out = new THREE.BufferGeometry();
    out.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    out.setIndex(tris);
    out.computeVertexNormals();
    return out;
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
      return { kind: 'tortoise', color: '#4E1D13', roughness: 0.22, clearcoat: 0.72, thicknessMm: 0.9, threePly: false };
    }
    // Offset Jazzmaster with sunburst/coral -> tortoiseshell pickguard
    if (/jazzmaster/i.test(meta)) {
      return { kind: 'tortoise', color: '#5A1F14', roughness: 0.24, clearcoat: 0.65, thicknessMm: 2.2, threePly: true, plyColors: ['#F2F3EE', '#15181F', '#5A1F14'] };
    }
    // Thin double-cut solid body (SG) -> glossy 3-ply Black/White/Black pickguard
    if (dim.bodyThickness <= 38) {
      return { kind: 'solid', color: '#171A22', roughness: 0.22, clearcoat: 0.65, thicknessMm: 2.2, threePly: true, plyColors: ['#171A22', '#EDEFE9', '#171A22'] };
    }
    // Thick carved-top single-cut (Les Paul) -> vintage cream pickguard
    if (dim.bodyThickness >= 49) {
      return { kind: 'solid', color: '#EFE3CA', roughness: 0.28, clearcoat: 0.45, thicknessMm: 2.0, threePly: false };
    }
    // Standard Strat / Tele -> authentic 3-Ply White/Black/White pickguard
    return { kind: 'solid', color: '#ECEEE8', roughness: 0.28, clearcoat: 0.45, thicknessMm: 2.2, threePly: true, plyColors: ['#ECEEE8', '#15181F', '#ECEEE8'] };
  }

  /* ---- Custom BufferGeometry Builders (mm_top_down_v2: Body Left -X, Head Right +X) ---- */

  /**
   * Builds a sculpted C-profile curved-back neck shaft with smooth neck heel
   * blending into the body around neckJointFret (mm_top_down_v2: heelEndXMm < nutXMm).
   */
  function buildLoftedNeckGeometry(THREE, dim, neckTopZMm, isAcoustic, heelEndXMm) {
    const nutX = dim.nutXMm;
    const jointX = dim.neckJointXMm;
    const xStart = Math.min(nutX - 180, heelEndXMm); // Left (body side)
    const xEnd = nutX + 1.5;                          // Right (nut side)

    // Build ascending X stations (xStart -> xEnd) so outward winding is guaranteed
    const rampEnd = Math.min(nutX - 60, jointX + 26); // where heel begins thickening toward -X
    const rampStart = Math.max(xStart, jointX - 6);
    const xs = [];

    const heelSteps = 12;
    for (let i = 0; i <= heelSteps; i++) {
      xs.push(xStart + ((rampEnd - xStart) * i) / heelSteps);
    }
    const shaftSteps = 10;
    for (let i = 1; i <= shaftSteps; i++) {
      xs.push(rampEnd + ((nutX - rampEnd) * i) / shaftSteps);
    }
    xs.push(xEnd);

    const SEG = 20;
    const ringStride = SEG + 1;
    const halfScale = dim.scaleLength * 0.5;
    const targetHeelDepth = isAcoustic
      ? Math.min(dim.bodyThickness * 0.80, 86)
      : Math.min(dim.bodyThickness * 0.88 + Math.max(0, neckTopZMm), 43);

    function sectionAt(xMm) {
      const dist = Math.max(0, nutX - xMm);
      const hw = neckWidthAtDist(dim, dist) / 2;
      const shaftDepth = 15.2 + Math.min(1.35, dist / (halfScale || 324)) * 2.4;
      const heelSpan = Math.max(20, rampEnd - rampStart);
      const uHeel = xMm < rampEnd ? smoothstep((rampEnd - xMm) / heelSpan) : 0;
      const depth = shaftDepth + (targetHeelDepth - shaftDepth) * uHeel;
      const cExp = 0.85 - 0.28 * uHeel;
      return { hw, depth, cExp };
    }

    const positions = [];
    const uvs = [];
    const indices = [];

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
        uvs.push(uTex * 2.4, vFrac);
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
      uvs.push(uTex * 2.4, 0);
      positions.push(x3, to3DY(dim.centerY - hw, dim), neckTopZMm * SCALE);
      uvs.push(uTex * 2.4, 1);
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
      uvs.push(0.5, 0.5);

      const ringStart = positions.length / 3;
      for (let j = 0; j <= SEG; j++) {
        const phi = (j / SEG) * Math.PI;
        const yMm = dim.centerY - hw * Math.cos(phi);
        const s = Math.max(0, Math.sin(phi));
        const zMm = neckTopZMm - depth * Math.pow(s, cExp);
        positions.push(x3, to3DY(yMm, dim), zMm * SCALE);
        uvs.push(0.5 + 0.5 * Math.cos(phi), 0.5 - 0.5 * s);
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
    const isTele = /tele/i.test(bodyShapeModel) || (spec.bridge && String(spec.bridge.type || '').toLowerCase() === 'tele-ashtray');
    const isCarvedTop = !isAcoustic && dim.bodyThickness >= 49;
    const isAngularFlatBody = /(rhoads|king\s*v|flying\s*v|explorer|eclipse|ec-?1000|single\s*cut)/i.test(bodyShapeModel);
    const hasComfortContours = !isAcoustic && !isCarvedTop && !isTele && !isAngularFlatBody && dim.bodyThickness > 38;
    const bodyDepthMm = Math.max(22, dim.bodyThickness);
    const bodyDepth = bodyDepthMm * SCALE;
    const cy = dim.centerY;

    // Carved-top elevation function (mm) so every top-mounted part aligns seamlessly
    function archHeightMmAt3D(x3, y3) {
      if (!isCarvedTop || bodyPts3D.length < 6) return 0;
      const d = distanceToPolygon2D(x3, y3, bodyPts3D);
      const t = smoothstep(d / (68 * SCALE));
      return Math.pow(t, 1.25) * 10.5;
    }
    function surfaceZMm(xMm, yMm) {
      if (!isCarvedTop) return 0;
      return archHeightMmAt3D(to3DX(xMm, dim), to3DY(yMm, dim));
    }

    // ---- Procedural PBR Materials ----
    const bodyColorHex = resolveBodyColor(guitar, opts, isAcoustic);
    const darkAcoustic = isAcoustic && isDarkAcoustic(guitar);
    const bodyMeta = `${guitar.colorName || ''} ${guitar.model || ''}`;
    const isBurstElectric = !isAcoustic && !opts.tintColor && /(sunburst|burst|fade|honey|tea|bourbon)/i.test(bodyMeta);

    const bodyTex = opts.tintColor
      ? { map: null, roughnessMap: createClearcoatRoughnessMap(THREE, 0.24, 0.06, 101, createdTextures) }
      : (isAcoustic
        ? createAcousticTopTextures(THREE, guitar, darkAcoustic, createdTextures)
        : createElectricBodyTextures(THREE, guitar, dim, bodyColorHex, createdTextures));

    const bodyTopMat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(bodyTex.map ? '#FFFFFF' : bodyColorHex),
      map: bodyTex.map || null,
      roughnessMap: bodyTex.roughnessMap || null,
      roughness: isAcoustic ? (darkAcoustic ? 0.92 : 0.88) : (bodyTex.roughnessMap ? 0.95 : 0.22),
      metalness: opts.tintColor ? 0.12 : (isAcoustic ? 0.02 : 0.06),
      clearcoat: isAcoustic ? (darkAcoustic ? 0.32 : 0.56) : 0.88,
      clearcoatRoughness: isAcoustic ? 0.22 : 0.11
    });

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
      color: new THREE.Color('#F0E5CF'),
      roughness: 0.36,
      metalness: 0.04
    });

    const neckWoodType = resolveNeckWoodType(guitar);
    const neckTex = createWoodGrainTextures(THREE, neckWoodType, hashString(guitar.id || 'neck') + 11, createdTextures);
    const neckMat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color('#FFFFFF'),
      map: neckTex.map || null,
      roughnessMap: neckTex.roughnessMap || null,
      roughness: 0.92,
      metalness: 0.02,
      clearcoat: neckWoodType === 'mahogany' ? 0.55 : 0.24,
      clearcoatRoughness: 0.30
    });

    const headFaceMat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color('#14171F'),
      roughness: 0.20,
      metalness: 0.05,
      clearcoat: 0.85,
      clearcoatRoughness: 0.12
    });

    const fbWoodType = resolveFretboardWoodType(guitar);
    const fbTex = createWoodGrainTextures(THREE, fbWoodType, hashString(guitar.id || 'fb') + 23, createdTextures);
    const fretboardMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#FFFFFF'),
      map: fbTex.map || null,
      roughnessMap: fbTex.roughnessMap || null,
      roughness: 0.95,
      metalness: 0.04
    });

    const metalMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#E2E8F0'),
      roughness: 0.18,
      metalness: 0.92
    });
    const brassMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#D4A84B'),
      roughness: 0.24,
      metalness: 0.88
    });
    const darkMetalMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#1B202A'),
      roughness: 0.34,
      metalness: 0.42
    });
    const ivoryMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#F3ECDC'),
      roughness: 0.32,
      metalness: 0.04
    });
    const vintagePegMat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color('#EBE1C7'),
      roughness: 0.28,
      metalness: 0.04,
      clearcoat: 0.45,
      clearcoatRoughness: 0.22
    });
    const darkHoleMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#090707'),
      roughness: 0.95,
      metalness: 0.0
    });
    const innerWoodMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#23130C'),
      roughness: 0.88,
      metalness: 0.0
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

      // 1b. Continuous seamless acoustic sides (with soundhole cavity)
      const sideShapes = svgPathToThreeShapes(THREE, spec.bodyContourSvgPath, dim);
      if (sideShapes.length > 0) {
        const holePath = new THREE.Path();
        holePath.absarc(shX, shY, shR * 1.18, 0, Math.PI * 2, true);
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

      // 1d. Dark interior cavity floor + multi-ring rosette
      const cavityBack = new THREE.Mesh(new THREE.CircleGeometry(shR * 1.18, 36), innerWoodMat);
      cavityBack.position.set(shX, shY, -(bodyDepth * 0.45));
      group.add(cavityBack);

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
      // Electric solid body (with Forearm/Belly contour sculpting or Les Paul Carved Archtop)
      const bodyShapes = svgPathToThreeShapes(THREE, spec.bodyContourSvgPath, dim);
      if (bodyShapes.length > 0) {
        const bevelT = isCarvedTop
          ? Math.min(3.8 * SCALE, bodyDepth * 0.09)
          : (isTele ? Math.min(3.4 * SCALE, bodyDepth * 0.09) : Math.min(6.2 * SCALE, bodyDepth * 0.15));
        const bevelS = isCarvedTop ? 2.6 * SCALE : (isTele ? 2.8 * SCALE : 5.2 * SCALE);
        let bodyGeo = new THREE.ExtrudeGeometry(bodyShapes, {
          depth: Math.max(0.08, bodyDepth - bevelT * 2),
          bevelEnabled: true,
          bevelThickness: bevelT,
          bevelSize: bevelS,
          bevelSegments: 5,
          curveSegments: 32
        });
        // Shift Z directly in geometry so top flat plane sits at Z = 0, back at Z = -bodyDepth
        bodyGeo.translate(0, 0, -(bodyDepth - bevelT));

        if (hasComfortContours || isCarvedTop) {
          bodyGeo = subdivideGeometryByEdgeLength(THREE, bodyGeo, 20 * SCALE, 4);
          bodyGeo.computeBoundingBox();
          const bb = bodyGeo.boundingBox;
          const minX = bb.min.x;
          const minY = bb.min.y;
          const spanX = Math.max(1e-5, bb.max.x - minX);
          const spanY = Math.max(1e-5, bb.max.y - minY);
          const pos = bodyGeo.getAttribute('position');

          for (let i = 0; i < pos.count; i++) {
            const x = pos.getX(i);
            const y = pos.getY(i);
            let z = pos.getZ(i);

            if (hasComfortContours) {
              // u: 0 (left tail) .. 1 (right horns); v: 0 (bottom treble -Y) .. 1 (top bass +Y)
              const u = (x - minX) / spanX;
              const v = (y - minY) / spanY;

              // 1. Forearm Contour: top face, upper-bout bass-side tail (small u, high v > 0.71)
              const topWeight = smoothstep((z + bodyDepth * 0.36) / (bodyDepth * 0.36));
              if (topWeight > 0 && v > 0.70 && u < 0.58) {
                const vMask = smoothstep((v - 0.71) / 0.21);
                const uMask = smoothstep((0.56 - u) / 0.24) * smoothstep((u + 0.05) / 0.14);
                const diag = smoothstep((v - 0.71) / 0.26 + (0.40 - u) * 0.38 - 0.08);
                z -= topWeight * vMask * uMask * diag * (12.5 * SCALE);
              }

              // 2. Belly Cut: back face, upper-bout bass-side waist (u ~ 0.16..0.76, v > 0.48)
              const backWeight = smoothstep(((-bodyDepth * 0.54) - z) / (bodyDepth * 0.46));
              if (backWeight > 0 && v > 0.48 && u > 0.14 && u < 0.78) {
                const bU = Math.sin(clamp((u - 0.14) / 0.64, 0, 1) * Math.PI);
                const bV = smoothstep((v - 0.48) / 0.34);
                z += backWeight * bU * bV * (14.5 * SCALE);
              }
            } else if (isCarvedTop) {
              // Les Paul Carved Archtop: smooth rise in center, flush 0 at outer binding edge
              const topWeight = smoothstep((z + bodyDepth * 0.28) / (bodyDepth * 0.28));
              if (topWeight > 0) {
                z += archHeightMmAt3D(x, y) * SCALE * topWeight;
              }
            }

            pos.setZ(i, z);
          }
          pos.needsUpdate = true;
          bodyGeo.computeVertexNormals();
        }

        normalizePlanarUVs(THREE, bodyGeo, { rimMode: isBurstElectric ? 'edge' : 'planar' });

        const bodyMesh = new THREE.Mesh(bodyGeo, bodyTopMat);
        bodyMesh.castShadow = true;
        bodyMesh.receiveShadow = true;
        group.add(bodyMesh);

        // Cream top edge binding for carved-top electric (Les Paul)
        if (isCarvedTop && !opts.tintColor) {
          const bindShapes = svgPathToThreeShapes(THREE, spec.bodyContourSvgPath, dim);
          const bindGeo = new THREE.ExtrudeGeometry(bindShapes, {
            depth: 2.2 * SCALE,
            bevelEnabled: true,
            bevelThickness: 0.8 * SCALE,
            bevelSize: 2.9 * SCALE,
            bevelSegments: 2,
            curveSegments: 32
          });
          const bindMesh = new THREE.Mesh(bindGeo, bindingMat);
          bindMesh.position.z = -4.6 * SCALE;
          group.add(bindMesh);
        }
      }
    }

    // =========================================================================
    // 2. PICKGUARD (`spec.pickguardSvgPath`, Tortoiseshell or 3-Ply + Chrome Screws)
    // =========================================================================
    let pickguardTopZMm = 0;
    const pgPtsMm = (typeof spec.pickguardSvgPath === 'string' && spec.pickguardSvgPath.trim() && BP2D && BP2D.sampleSvgPathPoints)
      ? BP2D.sampleSvgPathPoints(spec.pickguardSvgPath, 8)
      : [];

    if (typeof spec.pickguardSvgPath === 'string' && spec.pickguardSvgPath.trim()) {
      const pgShapes = svgPathToThreeShapes(THREE, spec.pickguardSvgPath, dim);
      if (pgShapes.length > 0) {
        const pgStyle = resolvePickguardStyle(guitar, dim, isAcoustic);
        const tortoiseTex = pgStyle.kind === 'tortoise'
          ? createTortoiseshellTexture(THREE, hashString(guitar.id || 'pg') + 41, createdTextures)
          : null;

        // Elevation offset for carved-top Les Paul floating pickguard
        let pgBaseZMm = 0;
        if (isCarvedTop && pgPtsMm.length) {
          let sumZ = 0;
          for (let k = 0; k < pgPtsMm.length; k++) {
            sumZ += surfaceZMm(pgPtsMm[k][0], pgPtsMm[k][1]);
          }
          pgBaseZMm = Math.max(4.5, sumZ / pgPtsMm.length + 0.8);
        }

        if (pgStyle.threePly && Array.isArray(pgStyle.plyColors)) {
          // Authentic 3-Ply layered pickguard (e.g. White / Black / White)
          const totalT = pgStyle.thicknessMm;
          const plyThicks = [totalT * 0.30, totalT * 0.32, totalT * 0.38];
          let zCursor = pgBaseZMm;

          for (let pIdx = 0; pIdx < 3; pIdx++) {
            const pT = plyThicks[pIdx];
            const isTopPly = pIdx === 2;
            const isMidPly = pIdx === 1;
            const pBevel = isTopPly ? 0.38 * SCALE : 0.12 * SCALE;
            const pGeo = new THREE.ExtrudeGeometry(pgShapes, {
              depth: Math.max(0.15 * SCALE, pT * SCALE - pBevel * 2),
              bevelEnabled: true,
              bevelThickness: pBevel,
              bevelSize: isMidPly ? 0.42 * SCALE : (isTopPly ? 0.25 * SCALE : 0.35 * SCALE),
              bevelSegments: isTopPly ? 2 : 1,
              curveSegments: 24
            });
            normalizePlanarUVs(THREE, pGeo, { rimMode: 'planar' });

            const useTortoise = isTopPly && tortoiseTex;
            const pMat = new THREE.MeshPhysicalMaterial({
              color: new THREE.Color(useTortoise ? '#FFFFFF' : pgStyle.plyColors[pIdx]),
              map: useTortoise ? tortoiseTex : null,
              roughness: isTopPly ? pgStyle.roughness : 0.35,
              metalness: 0.04,
              clearcoat: isTopPly ? pgStyle.clearcoat : 0.25,
              clearcoatRoughness: 0.18
            });
            const pMesh = new THREE.Mesh(pGeo, pMat);
            pMesh.position.z = zCursor * SCALE + pBevel;
            group.add(pMesh);
            zCursor += pT;
          }
          pickguardTopZMm = pgBaseZMm + totalT;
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
          pgMesh.position.z = pgBaseZMm * SCALE + pgBevel;
          group.add(pgMesh);
          pickguardTopZMm = pgBaseZMm + pgStyle.thicknessMm;
        }

        // Perimeter chrome pickguard mounting screws (electrics only)
        if (!isAcoustic && pgPtsMm.length >= 8) {
          let sumX = 0;
          let sumY = 0;
          let perim = 0;
          for (let k = 0; k < pgPtsMm.length; k++) {
            sumX += pgPtsMm[k][0];
            sumY += pgPtsMm[k][1];
            const next = pgPtsMm[(k + 1) % pgPtsMm.length];
            perim += Math.hypot(next[0] - pgPtsMm[k][0], next[1] - pgPtsMm[k][1]);
          }
          const pgCx = sumX / pgPtsMm.length;
          const pgCy = sumY / pgPtsMm.length;
          const targetCount = isCarvedTop ? 2 : clamp(Math.round(perim / 68), 8, 12);
          const stepDist = perim / targetCount;

          const screwGeo = new THREE.SphereGeometry(1.75 * SCALE, 10, 6);
          screwGeo.scale(1, 1, 0.55);
          const slotGeo = new THREE.BoxGeometry(2.1 * SCALE, 0.45 * SCALE, 0.5 * SCALE);

          let accum = stepDist * 0.35;
          for (let k = 0; k < pgPtsMm.length; k++) {
            const p0 = pgPtsMm[k];
            const p1 = pgPtsMm[(k + 1) % pgPtsMm.length];
            const segLen = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
            if (segLen < 1e-4) continue;

            while (accum <= segLen) {
              const frac = accum / segLen;
              const px = p0[0] + (p1[0] - p0[0]) * frac;
              const py = p0[1] + (p1[1] - p0[1]) * frac;
              // Inset 4.5mm toward pickguard interior
              let dx = pgCx - px;
              let dy = pgCy - py;
              const dLen = Math.hypot(dx, dy) || 1;
              const sx = px + (dx / dLen) * 4.5;
              const sy = py + (dy / dLen) * 4.5;

              // Skip screws that collide with pickups, controls, bridge, or fretboard
              let blocked = false;
              if (Array.isArray(spec.pickups)) {
                for (let pi = 0; pi < spec.pickups.length; pi++) {
                  const pk = spec.pickups[pi];
                  if (Math.abs(sx - num(pk.xMm, 0)) < num(pk.widthMm, 20) * 0.65 + 4 &&
                      Math.abs(sy - num(pk.yMm, 0)) < num(pk.heightMm, 80) * 0.55 + 4) {
                    blocked = true; break;
                  }
                }
              }
              if (!blocked && Array.isArray(spec.controls)) {
                for (let ci = 0; ci < spec.controls.length; ci++) {
                  const ctrl = spec.controls[ci];
                  if (Math.hypot(sx - num(ctrl.xMm, 0), sy - num(ctrl.yMm, 0)) < num(ctrl.diameterMm, 20) * 0.65 + 5) {
                    blocked = true; break;
                  }
                }
              }
              if (!blocked && spec.bridge) {
                if (Math.abs(sx - num(spec.bridge.xMm, 0)) < num(spec.bridge.widthMm, 42) * 0.60 + 5 &&
                    Math.abs(sy - num(spec.bridge.yMm, 0)) < num(spec.bridge.heightMm, 74) * 0.55 + 5) {
                  blocked = true;
                }
              }
              if (!blocked && sx > dim.neckJointXMm - 45 && Math.abs(sy - cy) < dim.neckWidth12f * 0.62) {
                blocked = true;
              }

              if (!blocked) {
                const sz = (pickguardTopZMm + 0.15) * SCALE;
                const sc = new THREE.Mesh(screwGeo, metalMat);
                sc.position.set(to3DX(sx, dim), to3DY(sy, dim), sz);
                const sl = new THREE.Mesh(slotGeo, darkMetalMat);
                sl.position.set(to3DX(sx, dim), to3DY(sy, dim), sz + 0.72 * SCALE);
                group.add(sc, sl);
              }
              accum += stepDist;
            }
            accum -= segLen;
          }
        }
      }
    }

    // =========================================================================
    // 3. LOFTED C-PROFILE NECK + SCULPTED HEEL + CROWNED FRETBOARD (mm_top_down_v2)
    // =========================================================================
    const lastFretDist = fretDistanceMm(dim.scaleLength, dim.frets);
    const fbEndXMm = dim.nutXMm - lastFretDist - 6; // Left (body side)
    const carvedJointArchMm = isCarvedTop ? surfaceZMm(dim.neckJointXMm - 30, cy) : 0;
    const neckTopZMm = isAcoustic ? 0.2 : (isCarvedTop ? Math.max(3.6, carvedJointArchMm + 1.2) : 1.8);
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

    const neckGeo = buildLoftedNeckGeometry(THREE, dim, neckTopZMm, isAcoustic, heelEndXMm);
    const neckMesh = new THREE.Mesh(neckGeo, neckMat);
    group.add(neckMesh);

    const fbGeo = buildCrownedFretboardGeometry(THREE, dim, neckTopZMm, fbEndXMm, fbEdgeThickMm, fbCrownMm);
    const fbMesh = new THREE.Mesh(fbGeo, fretboardMat);
    group.add(fbMesh);

    // Fretboard side binding for Gibson-style 3+3 guitars
    if (headStyle === '3+3-angled' && !darkAcoustic) {
      const fbLen = (dim.nutXMm - fbEndXMm) * SCALE;
      const midX = to3DX((dim.nutXMm + fbEndXMm) / 2, dim);
      const hwMid = neckWidthAtDist(dim, (dim.nutXMm - fbEndXMm) / 2) / 2;
      const taperRad = Math.atan2(((neckWidthAtDist(dim, dim.nutXMm - fbEndXMm) - dim.nutWidth) / 2), (dim.nutXMm - fbEndXMm));
      [-1, 1].forEach((sideSign) => {
        const stripGeo = new THREE.BoxGeometry(fbLen, 1.1 * SCALE, fbEdgeThickMm * SCALE);
        const strip = new THREE.Mesh(stripGeo, bindingMat);
        strip.position.set(midX, sideSign * (hwMid + 0.4) * SCALE, (neckTopZMm + fbEdgeThickMm / 2) * SCALE);
        // Wider at left (fbEndXMm), narrower at right (nutXMm)
        strip.rotation.z = -sideSign * taperRad;
        group.add(strip);
      });
    }

    // 4. Nut (seated flush across fretboard crown at right side nutXMm)
    const wNut = dim.nutWidth;
    const nutGeo = new THREE.BoxGeometry(3.8 * SCALE, wNut * SCALE, 3.8 * SCALE);
    const nutMesh = new THREE.Mesh(nutGeo, ivoryMat);
    nutMesh.position.set(to3DX(dim.nutXMm, dim), to3DY(cy, dim), (fbEdgeZMm + 1.9) * SCALE);
    group.add(nutMesh);

    // 5. Arched Fret Wires (12th-root spacing extending -X from nut) & Crown-Fitted Inlays
    const fretXs = [dim.nutXMm];
    for (let n = 1; n <= dim.frets; n++) {
      const dist = fretDistanceMm(dim.scaleLength, n);
      const fx = dim.nutXMm - dist;
      fretXs.push(fx);
      const fw = neckWidthAtDist(dim, dist) * 0.96;
      const fretMesh = buildArchedFretMesh(THREE, fw, fbCrownMm, metalMat);
      fretMesh.position.set(to3DX(fx, dim), to3DY(cy, dim), fbEdgeZMm * SCALE);
      group.add(fretMesh);
    }

    const useTrapezoidInlays = !isAcoustic && headStyle === '3+3-angled';
    const dotInlayGeo = new THREE.CylinderGeometry(2.3 * SCALE, 2.3 * SCALE, 0.45 * SCALE, 14);
    dotInlayGeo.rotateX(Math.PI / 2);

    for (let i = 0; i < INLAY_FRETS.length; i++) {
      const f = INLAY_FRETS[i];
      if (f > dim.frets) continue;
      const prevX = fretXs[f - 1];
      const nextX = fretXs[f];
      const midX = (prevX + nextX) / 2;
      const midW = neckWidthAtDist(dim, dim.nutXMm - midX);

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
      } else if (DOUBLE_INLAY_FRETS.has(f)) {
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
    }

    // =========================================================================
    // 6. HEADSTOCK ON RIGHT (+X) (Stepped + Scoop OR Angled +tiltRad + Volute)
    // =========================================================================
    const headDepthMm = 14.8;
    const headDepth = headDepthMm * SCALE;
    const tunerWrapMap = new Map();
    const tunerMats = { metal: metalMat, vintagePeg: vintagePegMat };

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
      const treeBase = new THREE.Mesh(new THREE.CylinderGeometry(1.8 * SCALE, 1.8 * SCALE, 5.5 * SCALE, 10).rotateX(Math.PI / 2), metalMat);
      treeBase.position.set(to3DX(dim.nutXMm + 72, dim), to3DY(cy + 4.5, dim), (headFaceZMm + 2.75) * SCALE);
      const treeCap = new THREE.Mesh(new THREE.BoxGeometry(5.5 * SCALE, 6.5 * SCALE, 1.6 * SCALE), metalMat);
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
      // Positive Y rotation tilts +X headstock tip backward into -Z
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

        if (headStyle === '3+3-angled') {
          const capGeo = new THREE.ExtrudeGeometry(headShapes, {
            depth: 0.45 * SCALE,
            bevelEnabled: false,
            curveSegments: 24
          });
          const capMesh = new THREE.Mesh(capGeo, headFaceMat);
          capMesh.position.z = 0.02 * SCALE;
          headGroup.add(capMesh);

          // Truss-rod bell cover extending toward +X headstock tip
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

      const localWraps = [];
      tuners.forEach((t) => {
        const built = buildTunerAssembly(THREE, t, headStyle, headDepthMm, tunerMats);
        const lx = to3DX(t.xMm, dim) - pivotX;
        const ly = to3DY(t.yMm, dim) - pivotY;
        const lz = headStyle === '3+3-angled' ? 0.5 * SCALE : 0;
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
    // 7. PICKUPS (Aligned to Carved Top / Pickguard Z, Right-Handed tiltDeg)
    // =========================================================================
    if (Array.isArray(spec.pickups)) {
      const poleGeo = new THREE.CylinderGeometry(1.85 * SCALE, 1.85 * SCALE, 2.2 * SCALE, 10);
      poleGeo.rotateX(Math.PI / 2);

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
          // +10 deg in mm_top_down_v2 tilts bass (+Y) toward neck (+X) and treble (-Y) toward bridge (-X)
          pGroup.rotation.z = -(tilt * Math.PI) / 180;
        }

        if (type === 'humbucker') {
          const ringW = (w + 7.5) * SCALE;
          const ringH = (h + 9.5) * SCALE;
          const ringDepth = (mountOffsetMm + 5.2) * SCALE;
          const ringMat = isCarvedTop ? ivoryMat : darkMetalMat;
          const ringMesh = new THREE.Mesh(new THREE.BoxGeometry(ringW, ringH, ringDepth), ringMat);
          ringMesh.position.z = ringDepth / 2 - (isCarvedTop ? 1.2 * SCALE : 0);
          pGroup.add(ringMesh);

          const puDepth = (mountOffsetMm + 9.0) * SCALE;
          const isCoveredChrome = headStyle === '3+3-angled';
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
          const puMat = isTeleNeck ? metalMat : (isTeleBridge ? darkMetalMat : vintagePegMat);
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
    // 8. CONTROLS (Detailed Knobs, Boat Jack Plate, Acoustic Endpin Jack on -X)
    // =========================================================================
    let hasTailEndpin = false;
    const isStratBoatStyle = !isAcoustic && headStyle === '6-in-line-stepped' && !isTele &&
      (/stratocaster/i.test(bodyShapeModel) || (/strat/i.test(bodyShapeModel) && !/superstrat|ibanez/i.test(`${guitar.brand || ''} ${bodyShapeModel}`)));

    // Pre-build reusable knob cap textures for this guitar
    const isGibsonKnob = headStyle === '3+3-angled';
    const knobCapTex = !isAcoustic
      ? createKnobCapTexture(THREE, isTele ? 'tele' : (isGibsonKnob ? 'reflector' : 'dial'), createdTextures)
      : null;
    const knobCapMat = knobCapTex
      ? new THREE.MeshPhysicalMaterial({
          map: knobCapTex,
          roughness: isGibsonKnob || isTele ? 0.22 : 0.32,
          metalness: isGibsonKnob || isTele ? 0.78 : 0.05,
          clearcoat: 0.5
        })
      : ivoryMat;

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
        const baseOff = isCarvedTop ? 0 : pickguardTopZMm;

        if (type === 'switch') {
          const isToggle = headStyle === '3+3-angled' || y < cy - 30;
          if (isToggle) {
            const washerH = (baseOff + 2.2) * SCALE;
            const ring = new THREE.Mesh(new THREE.CylinderGeometry(r * 1.15, r * 1.2, washerH, 20).rotateX(Math.PI / 2), ivoryMat);
            ring.position.set(cx3, cy3, surfZ + washerH / 2 - (isCarvedTop ? 0.8 * SCALE : 0));
            const nut = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.52, r * 0.52, 4.2 * SCALE, 6).rotateX(Math.PI / 2), metalMat);
            nut.position.set(cx3, cy3, surfZ + washerH + 2.1 * SCALE);
            const lever = new THREE.Mesh(new THREE.CylinderGeometry(2.2 * SCALE, 1.5 * SCALE, 12 * SCALE, 12).rotateX(Math.PI / 2), ivoryMat);
            lever.position.set(cx3, cy3, surfZ + washerH + 8.5 * SCALE);
            lever.rotation.y = -0.22;
            group.add(ring, nut, lever);
          } else {
            const baseH = (baseOff + 1.8) * SCALE;
            const baseGeo = new THREE.BoxGeometry(Math.max(16, dia * 1.2) * SCALE, Math.max(5, dia * 0.35) * SCALE, baseH);
            const baseMesh = new THREE.Mesh(baseGeo, darkMetalMat);
            baseMesh.position.set(cx3, cy3, surfZ + baseH / 2);
            const tipGeo = new THREE.CylinderGeometry(3.0 * SCALE, 2.2 * SCALE, 13 * SCALE, 12).rotateX(Math.PI / 2);
            const tipMesh = new THREE.Mesh(tipGeo, ivoryMat);
            tipMesh.position.set(cx3, cy3, surfZ + baseH + 6.2 * SCALE);
            tipMesh.rotation.y = 0.22;
            group.add(baseMesh, tipMesh);
          }
        } else if (type === 'jack') {
          if (isAcoustic && x < 22) {
            // Acoustic tail endpin strap-button jack on LEFT tail rim (-X)
            hasTailEndpin = true;
            const pinGeo = new THREE.CylinderGeometry(5.5 * SCALE, 4.2 * SCALE, 12 * SCALE, 16);
            pinGeo.rotateZ(Math.PI / 2);
            const pinMesh = new THREE.Mesh(pinGeo, metalMat);
            pinMesh.position.set(to3DX(-4, dim), cy3, -(bodyDepth * 0.48));
            group.add(pinMesh);
          } else if (isStratBoatStyle) {
            // Iconic Stratocaster 45-degree recessed chrome boat jack plate
            const boatJack = buildBoatJackPlate(THREE, metalMat, darkHoleMat);
            boatJack.position.set(cx3, cy3, surfZ);
            group.add(boatJack);
          } else {
            const jackH = (baseOff + 2.6) * SCALE;
            const ringGeo = new THREE.CylinderGeometry(r, r * 1.05, jackH, 18).rotateX(Math.PI / 2);
            const ringMesh = new THREE.Mesh(ringGeo, metalMat);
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
          // Detailed stepped skirt + body + reflector/dial/knurled top cap
          const knobH = (baseOff + 13.5) * SCALE;
          const knobMat = isTele ? metalMat : (isGibsonKnob ? darkMetalMat : vintagePegMat);
          const skirtGeo = new THREE.CylinderGeometry(r * 0.95, r * 1.04, knobH * 0.34, 24).rotateX(Math.PI / 2);
          const skirt = new THREE.Mesh(skirtGeo, knobMat);
          skirt.position.set(cx3, cy3, surfZ + knobH * 0.17 - (isCarvedTop ? 1.0 * SCALE : 0));

          const bodyGeo = new THREE.CylinderGeometry(r * 0.78, r * 0.89, knobH * 0.68, 24).rotateX(Math.PI / 2);
          const bodyKnob = new THREE.Mesh(bodyGeo, knobMat);
          bodyKnob.position.set(cx3, cy3, surfZ + knobH * 0.65 - (isCarvedTop ? 1.0 * SCALE : 0));

          // Decorative skirt lip ring
          const lipGeo = new THREE.TorusGeometry(r * 0.98, 0.45 * SCALE, 8, 24);
          const lip = new THREE.Mesh(lipGeo, isGibsonKnob ? brassMat : metalMat);
          lip.position.set(cx3, cy3, surfZ + knobH * 0.32 - (isCarvedTop ? 1.0 * SCALE : 0));

          // Detailed top cap disc (reflector / dial ticks / pointer)
          const capGeo = new THREE.CircleGeometry(r * 0.74, 24);
          const cap = new THREE.Mesh(capGeo, knobCapMat);
          cap.position.set(cx3, cy3, surfZ + knobH * 0.995 - (isCarvedTop ? 1.0 * SCALE : 0));

          group.add(skirt, bodyKnob, lip, cap);
        }
      });
    }

    // =========================================================================
    // 8b. DUAL CHROME STRAP BUTTONS (Upper Horn Tip + Left Tail End X ≈ 0)
    // =========================================================================
    if (bodyPtsMm.length >= 10) {
      // Tail button at leftmost centerline (X ≈ 0) unless acoustic already has endpin jack
      if (!hasTailEndpin) {
        let minTailX = Infinity;
        for (let k = 0; k < bodyPtsMm.length; k++) {
          if (Math.abs(bodyPtsMm[k][1] - cy) < 28 && bodyPtsMm[k][0] < minTailX) {
            minTailX = bodyPtsMm[k][0];
          }
        }
        if (Number.isFinite(minTailX)) {
          const tailBtn = buildStrapButton(THREE, metalMat, darkMetalMat);
          tailBtn.rotation.z = Math.PI / 2; // Point outward toward -X
          tailBtn.position.set(to3DX(minTailX - 1.0, dim), to3DY(cy, dim), -(bodyDepth * 0.50));
          group.add(tailBtn);
        }
      }

      // Upper-horn strap button (electrics: rightmost point on upper bass horn yMm < cy - 35)
      if (!isAcoustic) {
        let hornPt = null;
        for (let k = 0; k < bodyPtsMm.length; k++) {
          const pt = bodyPtsMm[k];
          if (pt[1] < cy - 35 && (!hornPt || pt[0] > hornPt[0])) {
            hornPt = pt;
          }
        }
        if (hornPt) {
          const hornBtn = buildStrapButton(THREE, metalMat, darkMetalMat);
          hornBtn.rotation.z = -Math.PI / 2; // Point outward toward +X
          hornBtn.position.set(to3DX(hornPt[0] + 1.0, dim), to3DY(hornPt[1], dim), -(bodyDepth * 0.50));
          group.add(hornBtn);
        }
      } else {
        // Acoustic heel strap button on bass side of neck heel
        const heelBtn = buildStrapButton(THREE, metalMat, darkMetalMat);
        heelBtn.position.set(to3DX(dim.neckJointXMm - 8, dim), to3DY(cy - 26, dim), -(bodyDepth * 0.44));
        group.add(heelBtn);
      }
    }

    // =========================================================================
    // 9. BRIDGE (mm_top_down_v2: TOM Tailpiece & Acoustic Pins to LEFT -X)
    // =========================================================================
    let bridgeStringZMm = 11.2;
    let bridgeSpreadMm = 52.5;
    let isTomBridge = false;
    let tomTailXMm = dim.bridgeSaddleX;

    if (spec.bridge && typeof spec.bridge === 'object') {
      const b = spec.bridge;
      const bx = num(b.xMm, dim.bridgeSaddleX);
      const by = num(b.yMm, cy);
      const bw = Math.max(10, num(b.widthMm, 42));
      const bh = Math.max(30, num(b.heightMm, 74));
      const bType = String(b.type || '2-point-tremolo').toLowerCase();
      bridgeSpreadMm = Math.min(bh * 0.72, 54);
      const bridgeBaseZMm = isCarvedTop ? surfaceZMm(dim.bridgeSaddleX, by) : 0;

      if (bType === 'acoustic-saddle') {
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

        // Compensated bone saddle
        const saddleGeo = new THREE.BoxGeometry(3.0 * SCALE, bridgeSpreadMm * 1.12 * SCALE, 4.4 * SCALE);
        const saddleMesh = new THREE.Mesh(saddleGeo, ivoryMat);
        saddleMesh.position.set(to3DX(dim.bridgeSaddleX, dim), to3DY(by, dim), 8.8 * SCALE);
        saddleMesh.rotation.z = +0.05;
        group.add(saddleMesh);

        // 6 acoustic bridge pins toward tail (-X, left of saddle)
        const pinGeo = new THREE.SphereGeometry(2.3 * SCALE, 10, 8);
        const pinX = to3DX(dim.bridgeSaddleX - Math.min(11, bw * 0.30), dim);
        for (let s = 0; s < 6; s++) {
          const syMm = by - bridgeSpreadMm / 2 + (bridgeSpreadMm * s) / 5;
          const pin = new THREE.Mesh(pinGeo, ivoryMat);
          pin.position.set(pinX, to3DY(syMm, dim), 8.0 * SCALE);
          group.add(pin);
        }
      } else if (bType === 'tune-o-matic') {
        isTomBridge = true;
        bridgeStringZMm = bridgeBaseZMm + 12.2;
        // Stopbar tailpiece placed toward body tail (-X, left of saddle)
        tomTailXMm = dim.bridgeSaddleX - Math.max(22, bw * 0.62);
        const tailBaseZMm = isCarvedTop ? surfaceZMm(tomTailXMm, by) : 0;
        const tomW = Math.min(14, bw * 0.36);
        const tailW = Math.min(16, bw * 0.40);

        const tomMesh = new THREE.Mesh(new THREE.BoxGeometry(tomW * SCALE, bh * SCALE, 8.2 * SCALE), metalMat);
        tomMesh.position.set(to3DX(dim.bridgeSaddleX, dim), to3DY(by, dim), (bridgeBaseZMm + 7.6) * SCALE);
        group.add(tomMesh);

        const tailMesh = new THREE.Mesh(new THREE.BoxGeometry(tailW * SCALE, (bh - 6) * SCALE, 7.2 * SCALE), metalMat);
        tailMesh.position.set(to3DX(tomTailXMm, dim), to3DY(by, dim), (tailBaseZMm + 6.2) * SCALE);
        group.add(tailMesh);

        const postGeo = new THREE.CylinderGeometry(3.6 * SCALE, 3.6 * SCALE, 12.6 * SCALE, 14).rotateX(Math.PI / 2);
        const studGeo = new THREE.CylinderGeometry(4.8 * SCALE, 4.8 * SCALE, 11.2 * SCALE, 14).rotateX(Math.PI / 2);
        [-1, 1].forEach((sgn) => {
          const p = new THREE.Mesh(postGeo, metalMat);
          p.position.set(to3DX(dim.bridgeSaddleX, dim), to3DY(by + sgn * (bh * 0.43), dim), (bridgeBaseZMm + 5.8) * SCALE);
          const st = new THREE.Mesh(studGeo, metalMat);
          st.position.set(to3DX(tomTailXMm, dim), to3DY(by + sgn * ((bh - 6) * 0.40), dim), (tailBaseZMm + 5.0) * SCALE);
          group.add(p, st);
        });
      } else if (bType === 'tele-ashtray') {
        bridgeStringZMm = 10.8;
        const plateMesh = new THREE.Mesh(new THREE.BoxGeometry(bw * SCALE, bh * SCALE, 3.2 * SCALE), metalMat);
        plateMesh.position.set(to3DX(bx, dim), to3DY(by, dim), 1.6 * SCALE);
        group.add(plateMesh);

        const railGeo = new THREE.BoxGeometry(bw * SCALE, 3.0 * SCALE, 8.0 * SCALE);
        [-1, 1].forEach((sgn) => {
          const rail = new THREE.Mesh(railGeo, metalMat);
          rail.position.set(to3DX(bx, dim), to3DY(by + sgn * (bh / 2 - 1.5), dim), 4.0 * SCALE);
          group.add(rail);
        });

        const barrelLen = (bridgeSpreadMm / 3) * 0.90 * SCALE;
        const barrelGeo = new THREE.CylinderGeometry(3.8 * SCALE, 3.8 * SCALE, barrelLen, 14);
        for (let pair = 0; pair < 3; pair++) {
          const pyMm = by - bridgeSpreadMm / 2 + bridgeSpreadMm * ((pair * 2 + 0.5) / 5);
          const barrel = new THREE.Mesh(barrelGeo, brassMat);
          barrel.position.set(to3DX(dim.bridgeSaddleX, dim), to3DY(pyMm, dim), 7.2 * SCALE);
          group.add(barrel);
        }
      } else {
        // 2-point tremolo / vintage tremolo / Jazzmaster floating tremolo
        bridgeStringZMm = 11.2;
        const plateMesh = new THREE.Mesh(new THREE.BoxGeometry(bw * SCALE, bh * SCALE, 3.8 * SCALE), metalMat);
        plateMesh.position.set(to3DX(bx, dim), to3DY(by, dim), 1.9 * SCALE);
        group.add(plateMesh);

        const saddleW = Math.min(14, bw * 0.34) * SCALE;
        const saddleH = ((bridgeSpreadMm / 6) * 0.82) * SCALE;
        const saddleGeo = new THREE.BoxGeometry(saddleW, saddleH, 6.8 * SCALE);
        for (let s = 0; s < 6; s++) {
          const syMm = by - bridgeSpreadMm / 2 + (bridgeSpreadMm * s) / 5;
          const sm = new THREE.Mesh(saddleGeo, metalMat);
          sm.position.set(to3DX(dim.bridgeSaddleX, dim), to3DY(syMm, dim), 7.4 * SCALE);
          group.add(sm);
        }

        // Pivot posts on neck side (+X)
        const studGeo = new THREE.CylinderGeometry(3.2 * SCALE, 3.2 * SCALE, 6.5 * SCALE, 12).rotateX(Math.PI / 2);
        [-1, 1].forEach((sgn) => {
          const stud = new THREE.Mesh(studGeo, metalMat);
          stud.position.set(to3DX(bx + bw * 0.36, dim), to3DY(by + sgn * (bh * 0.38), dim), 3.25 * SCALE);
          group.add(stud);
        });

        // 3D Whammy Bar (Tremolo Arm) + Plastic Tip
        if (bType.includes('tremolo') || bType.includes('vibrato')) {
          const isJm = bType.includes('jazzmaster');
          const sockXMm = isJm ? (bx - bw * 1.45) : (bx + bw * 0.22);
          const sockYMm = by + bh * 0.40; // Treble side (bottom, -Y in 3D)
          const sx = to3DX(sockXMm, dim);
          const sy = to3DY(sockYMm, dim);

          if (isJm) {
            // Jazzmaster offset floating tremolo tailplate behind bridge (-X)
            const jmPlate = new THREE.Mesh(new THREE.BoxGeometry(46 * SCALE, 86 * SCALE, 2.4 * SCALE), metalMat);
            jmPlate.position.set(to3DX(bx - bw * 1.65, dim), to3DY(by, dim), 1.2 * SCALE);
            group.add(jmPlate);
          }

          const armCurve = new THREE.CatmullRomCurve3([
            new THREE.Vector3(sx, sy, 3.2 * SCALE),
            new THREE.Vector3(sx, sy, 23.0 * SCALE),
            new THREE.Vector3(sx - 26 * SCALE, sy - 24 * SCALE, 35.0 * SCALE),
            new THREE.Vector3(sx - 78 * SCALE, sy - 48 * SCALE, 37.5 * SCALE),
            new THREE.Vector3(sx - 104 * SCALE, sy - 56 * SCALE, 41.0 * SCALE)
          ]);
          const armGeo = new THREE.TubeGeometry(armCurve, 22, 2.25 * SCALE, 10, false);
          const armMesh = new THREE.Mesh(armGeo, metalMat);
          group.add(armMesh);

          // Ergonomic plastic whammy bar tip aligned with end tangent
          const endPt = armCurve.getPoint(1);
          const endTan = armCurve.getTangent(1).normalize();
          const tipLen = 28 * SCALE;
          const tipGeo = new THREE.CylinderGeometry(3.4 * SCALE, 3.1 * SCALE, tipLen, 12);
          const tipMesh = new THREE.Mesh(tipGeo, vintagePegMat);
          tipMesh.position.copy(endPt).addScaledVector(endTan, tipLen * 0.35);
          tipMesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), endTan);
          group.add(tipMesh);
        }
      }
    }

    // =========================================================================
    // 10. 6 STRINGS (Tailpiece [-X] -> Bridge Saddle -> Nut -> Mapped Tuners [+X])
    // =========================================================================
    const nutSpread = wNut * 0.80;
    const tomTailZMm = isCarvedTop ? surfaceZMm(tomTailXMm, cy) + 8.2 : 8.2;
    for (let s = 0; s < 6; s++) {
      const yNutMm = cy - nutSpread / 2 + (nutSpread * s) / 5;
      const yBridgeMm = cy - bridgeSpreadMm / 2 + (bridgeSpreadMm * s) / 5;
      const uNut = (cy - yNutMm) / (wNut / 2);
      const nutStringZ = (fbEdgeZMm + fbCrownMm * (1 - uNut * uNut) + 2.6) * SCALE;
      const radius = (0.36 + (5 - s) * 0.08) * SCALE;

      const pNut = new THREE.Vector3(to3DX(dim.nutXMm, dim), to3DY(yNutMm, dim), nutStringZ);
      const pBridge = new THREE.Vector3(to3DX(dim.bridgeSaddleX, dim), to3DY(yBridgeMm, dim), bridgeStringZMm * SCALE);

      const scaleStr = buildStringSegment(THREE, pNut, pBridge, radius, stringMat);
      if (scaleStr) group.add(scaleStr);

      if (isTomBridge) {
        const pTail = new THREE.Vector3(to3DX(tomTailXMm, dim), to3DY(yBridgeMm, dim), tomTailZMm * SCALE);
        const tailStr = buildStringSegment(THREE, pBridge, pTail, radius, stringMat);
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
