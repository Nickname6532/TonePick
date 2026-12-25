/* =====================================================================
   TonePick Parametric 3D Guitar Viewer (Three.js ESM Lazy Loader)
   - Implements docs/CONTRACT.md Section 3.5 (blueprintSpec / mm_top_down_v1)
   - High-fidelity 3D geometry:
     * Lofted C-profile curved-back neck + sculpted neck heel
     * Crowned fretboard, arched 12th-root frets, trapezoid/dot inlays
     * Stepped scoop (6-in-line-stepped) & 12-14 deg tilted angled headstocks
       with watertight back volute
     * Full 3D 6-tuner assemblies + exact world-space strings (bridge->nut->tuner)
     * 3D pickguard extrusion, recessed acoustic soundhole & rosette, PBR finishes
   - Classic script using dynamic import() of local frontend/vendor/three/
     (passes `node --check frontend/js/*.js` with zero build step)
   - Full WebGL lifecycle cleanup (dispose geometries/materials/env/renderer/RO/rAF)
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
    return Math.max(20, dim.nutWidth + slope * distFromNut);
  }

  function getDimensions(spec, guitar) {
    if (window.TPBlueprint2D && typeof window.TPBlueprint2D.getDimensions === 'function') {
      return window.TPBlueprint2D.getDimensions(spec, guitar);
    }
    const d = (spec && spec.dimensionsMm) || {};
    const totalLength = num(d.totalLength, 984);
    const bodyWidth = num(d.bodyWidth, 325);
    const bodyLength = num(d.bodyLength, Math.round(totalLength * 0.46));
    const bodyThickness = num(d.bodyThickness, 44.5);
    const scaleLength = num(d.scaleLength, 648);
    const nutXMm = num(d.nutXMm, Math.max(120, Math.round(totalLength - bodyLength - scaleLength * 0.72)));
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
      neckJointXMm: nutXMm + fretDistanceMm(scaleLength, neckJointFret),
      bridgeSaddleX: nutXMm + scaleLength,
      centerY: bodyWidth / 2
    };
  }

  function to3DX(xMm, dim) {
    return (xMm - dim.totalLength / 2) * SCALE;
  }

  function to3DY(yMm, dim) {
    return -(yMm - dim.bodyWidth / 2) * SCALE;
  }

  /* ---- SVG Path Parser -> THREE.Shape[] (with optional X/Y offset) ---- */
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

  /* ---- Procedural Studio Softbox Environment (Zero External Assets) ---- */
  function createStudioEnvironment(THREE, renderer) {
    try {
      const canvas = document.createElement('canvas');
      canvas.width = 256;
      canvas.height = 128;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;

      // Dark studio gradient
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

  /* ---- Color & Finish Resolvers (Metadata-Driven, Minimal Hardcoding) ---- */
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

  function resolveNeckWoodColor(guitar) {
    const wood = String((guitar && guitar.neckWood) || '').toLowerCase();
    if (wood.includes('roasted')) return '#B88450';
    if (wood.includes('walnut')) return '#6B422D';
    if (wood.includes('mahogany')) return '#7D412C';
    if (wood.includes('ebony')) return '#2A2320';
    return '#E1C294'; // Satin maple
  }

  function resolveFretboardColor(guitar) {
    const bridge = String((guitar && guitar.bridgeType) || '').toLowerCase();
    const model = String((guitar && guitar.model) || '').toLowerCase();
    if (bridge.includes('ebony') || model.includes('black')) return '#1E1A18';
    return '#3B251A'; // Warm dark rosewood
  }

  function resolvePickguardStyle(guitar, dim, isAcoustic) {
    if (isAcoustic) {
      return { color: '#4E1D13', roughness: 0.22, clearcoat: 0.72, thicknessMm: 0.85 };
    }
    // Thin double-cut solid body (e.g. SG) -> glossy 3-ply black pickguard
    if (dim.bodyThickness <= 38) {
      return { color: '#171A22', roughness: 0.22, clearcoat: 0.65, thicknessMm: 2.0 };
    }
    // Thick carved-top single-cut (e.g. Les Paul) -> vintage cream pickguard
    if (dim.bodyThickness >= 49) {
      return { color: '#EFE3CA', roughness: 0.28, clearcoat: 0.45, thicknessMm: 2.0 };
    }
    // Standard bolt-on electrics -> crisp 3-ply mint-parchment white (contrasts with warm cream pickups)
    return { color: '#EAECE7', roughness: 0.28, clearcoat: 0.45, thicknessMm: 2.0 };
  }

  /* ---- Custom BufferGeometry Builders (Verified Outward Winding) ---- */

  /**
   * Builds a sculpted C-profile curved-back neck shaft with smooth neck heel
   * blending into the body thickness around neckJointFret.
   */
  function buildLoftedNeckGeometry(THREE, dim, neckTopZMm, isAcoustic, heelEndXMm) {
    const nutX = dim.nutXMm;
    const jointX = dim.neckJointXMm;
    const xStart = nutX - 1.5;
    const xEnd = Math.max(nutX + 180, heelEndXMm);

    // Build X station array (denser around the sculpted heel transition at neckJointFret)
    const xs = [xStart, nutX];
    const rampStart = Math.max(nutX + 60, jointX - 26);
    const rampEnd = Math.min(xEnd, jointX + 6);
    const shaftSteps = 10;
    for (let i = 1; i <= shaftSteps; i++) {
      xs.push(nutX + ((rampStart - nutX) * i) / shaftSteps);
    }
    const heelSteps = 12;
    for (let i = 1; i <= heelSteps; i++) {
      xs.push(rampStart + ((xEnd - rampStart) * i) / heelSteps);
    }

    const SEG = 20; // angular segments around the rounded C-back
    const ringStride = SEG + 1;
    const halfScale = dim.scaleLength * 0.5;
    const targetHeelDepth = isAcoustic
      ? Math.min(dim.bodyThickness * 0.80, 86)
      : Math.min(dim.bodyThickness * 0.88 + neckTopZMm, 41);

    function sectionAt(xMm) {
      const dist = Math.max(0, xMm - nutX);
      const hw = neckWidthAtDist(dim, dist) / 2;
      const shaftDepth = 15.2 + Math.min(1.35, dist / (halfScale || 324)) * 2.4;
      const heelSpan = Math.max(20, rampEnd - rampStart);
      const uHeel = xMm > rampStart ? smoothstep((xMm - rampStart) / heelSpan) : 0;
      const depth = shaftDepth + (targetHeelDepth - shaftDepth) * uHeel;
      const cExp = 0.85 - 0.28 * uHeel; // rounder C on shaft, fuller heel block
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
      const uTex = (xMm - xStart) / (xEnd - xStart);
      for (let j = 0; j <= SEG; j++) {
        const vFrac = j / SEG;
        const phi = vFrac * Math.PI;
        const yMm = dim.centerY - hw * Math.cos(phi); // phi=0 -> +hw in 3D (+Y), phi=pi -> -hw in 3D (-Y)
        const s = Math.max(0, Math.sin(phi));
        const zMm = neckTopZMm - depth * Math.pow(s, cExp);
        positions.push(x3, to3DY(yMm, dim), zMm * SCALE);
        uvs.push(uTex, vFrac);
      }
    }

    // Verified outward winding: T_x (+X) x T_j (+Y -> -Z -> -Y) = Outward
    for (let i = 0; i < xs.length - 1; i++) {
      for (let j = 0; j < SEG; j++) {
        const a = backBaseIdx + i * ringStride + j;
        const b = backBaseIdx + (i + 1) * ringStride + j;
        const c = backBaseIdx + (i + 1) * ringStride + j + 1;
        const d = backBaseIdx + i * ringStride + j + 1;
        indices.push(a, b, c, a, c, d);
      }
    }

    // 2. Separate flat top glue surface (pure +Z normals)
    const topBaseIdx = positions.length / 3;
    for (let i = 0; i < xs.length; i++) {
      const xMm = xs[i];
      const { hw } = sectionAt(xMm);
      const x3 = to3DX(xMm, dim);
      const uTex = (xMm - xStart) / (xEnd - xStart);
      // vertex 0: -hw (3D -Y), vertex 1: +hw (3D +Y)
      positions.push(x3, to3DY(dim.centerY + hw, dim), neckTopZMm * SCALE);
      uvs.push(uTex, 0);
      positions.push(x3, to3DY(dim.centerY - hw, dim), neckTopZMm * SCALE);
      uvs.push(uTex, 1);
    }
    for (let i = 0; i < xs.length - 1; i++) {
      const a = topBaseIdx + i * 2;
      const b = topBaseIdx + (i + 1) * 2;
      const c = topBaseIdx + (i + 1) * 2 + 1;
      const d = topBaseIdx + i * 2 + 1;
      indices.push(a, b, c, a, c, d);
    }

    // 3. Watertight Start (-X) and End (+X) caps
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
      // Close flat top chord (ringStart + SEG -> ringStart)
      if (flipWinding) indices.push(centerIdx, ringStart, ringStart + SEG);
      else indices.push(centerIdx, ringStart + SEG, ringStart);
    }

    addEndCap(xStart, false); // -X outward
    addEndCap(xEnd, true);    // +X outward

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
  }

  /**
   * Builds a crowned fretboard (realistic ~10" radius arch across Y) with
   * crisp side edges and end caps.
   */
  function buildCrownedFretboardGeometry(THREE, dim, neckTopZMm, fbEndXMm, edgeThickMm, crownMm) {
    const nutX = dim.nutXMm;
    const xSteps = 8;
    const ySegs = 10;
    const positions = [];
    const indices = [];

    function zCrownAt(u) {
      return neckTopZMm + edgeThickMm + crownMm * (1 - u * u);
    }

    // 1. Crowned top face (u from -1 [3D -Y] to +1 [3D +Y] -> T_x x T_u = +Z)
    const topBase = 0;
    for (let i = 0; i <= xSteps; i++) {
      const xMm = nutX + ((fbEndXMm - nutX) * i) / xSteps;
      const hw = neckWidthAtDist(dim, xMm - nutX) / 2;
      const x3 = to3DX(xMm, dim);
      for (let j = 0; j <= ySegs; j++) {
        const u = -1 + (2 * j) / ySegs; // -1 (treble, -Y) -> +1 (bass, +Y)
        const yMm = dim.centerY - u * hw;
        positions.push(x3, to3DY(yMm, dim), zCrownAt(u) * SCALE);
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
      const hwNut = dim.nutWidth / 2;
      const hwEnd = neckWidthAtDist(dim, fbEndXMm - nutX) / 2;
      const yNut = isBassSide ? to3DY(dim.centerY - hwNut, dim) : to3DY(dim.centerY + hwNut, dim);
      const yEnd = isBassSide ? to3DY(dim.centerY - hwEnd, dim) : to3DY(dim.centerY + hwEnd, dim);
      const x0 = to3DX(nutX, dim);
      const x1 = to3DX(fbEndXMm, dim);
      const zBot = neckTopZMm * SCALE;
      const zTop = (neckTopZMm + edgeThickMm) * SCALE;

      positions.push(x0, yNut, zBot); // 0
      positions.push(x1, yEnd, zBot); // 1
      positions.push(x1, yEnd, zTop); // 2
      positions.push(x0, yNut, zTop); // 3

      // Bass side faces +Y: (1-0)x(2-0) = (+X)x(+Z) = -Y, so reverse for +Y
      if (isBassSide) indices.push(base, base + 2, base + 1, base, base + 3, base + 2);
      else indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
    addSideWall(true);
    addSideWall(false);

    // 3. Start cap (-X at nut) & End cap (+X at last fret)
    function addFBCap(xMm, flip) {
      const hw = neckWidthAtDist(dim, xMm - nutX) / 2;
      const x3 = to3DX(xMm, dim);
      const zBot = neckTopZMm * SCALE;
      const base = positions.length / 3;
      for (let j = 0; j <= ySegs; j++) {
        const u = -1 + (2 * j) / ySegs;
        const yMm = dim.centerY - u * hw;
        const y3 = to3DY(yMm, dim);
        positions.push(x3, y3, zBot);
        positions.push(x3, y3, zCrownAt(u) * SCALE);
      }
      for (let j = 0; j < ySegs; j++) {
        const b0 = base + j * 2;
        const t0 = b0 + 1;
        const b1 = b0 + 2;
        const t1 = b0 + 3;
        // (b1-b0)=(+Y), (t0-b0)=(+Z) -> (+Y)x(+Z) = +X
        if (flip) indices.push(b0, b1, t1, b0, t1, t0); // +X
        else indices.push(b0, t1, b1, b0, t0, t1);      // -X
      }
    }
    addFBCap(nutX, false);
    addFBCap(fbEndXMm, true);

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
  }

  /**
   * Builds a smooth stepped headstock scoop/ramp transition for Fender-style
   * `6-in-line-stepped` headstocks between (nutXMm - 24mm) and (nutXMm + 1mm).
   */
  function buildSteppedScoopGeometry(THREE, dim, neckTopZMm, fbEdgeZMm, headFaceZMm, headDepthMm, headPts) {
    const xStart = dim.nutXMm - 23;
    const xEnd = dim.nutXMm + 1.5;
    const steps = 12;
    const SEG = 16;
    const stride = SEG + 1;
    const positions = [];
    const indices = [];

    const headBackZMm = headFaceZMm - headDepthMm;
    const neckBackZMm = neckTopZMm - 15.2;
    const nutHalfW = dim.nutWidth / 2;

    // Sample headstock width at scoop start
    const getBounds = window.TPBlueprint2D && window.TPBlueprint2D.getContourYBoundsAtX;
    const bStart = getBounds && headPts && headPts.length ? getBounds(headPts, xStart) : null;
    const startMinY = bStart ? Math.max(dim.centerY - 34, bStart.minY + 1.5) : dim.centerY - nutHalfW - 4;
    const startMaxY = bStart ? Math.min(dim.centerY + 34, bStart.maxY - 1.5) : dim.centerY + nutHalfW + 1;

    function profileAt(t) {
      const xMm = xStart + (xEnd - xStart) * t;
      // Smooth concave Fender scoop on the top face (gentle curve rising sharply near nut)
      const topCurve = Math.pow(smoothstep(t), 1.45);
      const topZ = headFaceZMm + (fbEdgeZMm - headFaceZMm) * topCurve;
      // Smooth back transition from flat headstock back into C-neck back
      const backBlend = smoothstep(t);
      const backZ = headBackZMm + (neckBackZMm - headBackZMm) * backBlend;
      const cExp = 0.25 + 0.60 * backBlend;

      const minY = startMinY + (dim.centerY - nutHalfW - startMinY) * smoothstep(t);
      const maxY = startMaxY + (dim.centerY + nutHalfW - startMaxY) * smoothstep(t);
      const midY = (minY + maxY) / 2;
      const hw = Math.max(12, (maxY - minY) / 2);
      return { xMm, topZ, backZ, cExp, midY, hw };
    }

    // Back C-transition shell
    for (let i = 0; i <= steps; i++) {
      const p = profileAt(i / steps);
      const x3 = to3DX(p.xMm, dim);
      const depth = Math.max(6, p.topZ - p.backZ);
      for (let j = 0; j <= SEG; j++) {
        const phi = (j / SEG) * Math.PI;
        const yMm = p.midY - p.hw * Math.cos(phi);
        const s = Math.max(0, Math.sin(phi));
        const zMm = p.topZ - depth * Math.pow(s, p.cExp);
        positions.push(x3, to3DY(yMm, dim), zMm * SCALE);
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
      const p = profileAt(i / steps);
      const x3 = to3DX(p.xMm, dim);
      positions.push(x3, to3DY(p.midY + p.hw, dim), p.topZ * SCALE);
      positions.push(x3, to3DY(p.midY - p.hw, dim), p.topZ * SCALE);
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
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
  }

  /**
   * Builds a watertight sculpted back volute/scarf transition behind the nut
   * for angled headstocks (`3+3-angled` / `6-in-line-angled`).
   */
  function buildAngledVoluteGeometry(THREE, dim, neckTopZMm, fbEdgeZMm, headDepthMm, tiltRad) {
    const nutX = dim.nutXMm;
    const xStart = nutX - 16;
    const xEnd = nutX + 14;
    const steps = 10;
    const SEG = 16;
    const stride = SEG + 1;
    const positions = [];
    const indices = [];

    const hwNut = dim.nutWidth / 2;
    const sinT = Math.sin(tiltRad);
    const cosT = Math.cos(tiltRad);

    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const xMm = xStart + (xEnd - xStart) * t;
      const dx = xMm - nutX;
      const hw = dx >= 0 ? neckWidthAtDist(dim, dx) / 2 : hwNut + Math.abs(dx) * 0.08;

      // Top follows angled headstock for dx < 0, and stays flush under fretboard for dx >= 0
      const topZ = dx < 0
        ? fbEdgeZMm + dx * Math.tan(tiltRad) - 0.5
        : neckTopZMm;

      // Bottom smoothly blends from rotated headstock back to C-neck back with subtle volute swell
      const headBackZAtX = fbEdgeZMm + dx * sinT - headDepthMm * cosT;
      const neckBackZAtX = neckTopZMm - 15.2 - Math.max(0, dx) * 0.01;
      const blend = smoothstep(t);
      const voluteBump = Math.sin(t * Math.PI) * 1.4; // subtle luthier volute reinforcement
      const backZ = headBackZAtX + (neckBackZAtX - headBackZAtX) * blend - voluteBump;
      const depth = Math.max(8, topZ - backZ);
      const cExp = 0.42 + 0.43 * blend;
      const x3 = to3DX(xMm, dim);

      for (let j = 0; j <= SEG; j++) {
        const phi = (j / SEG) * Math.PI;
        const yMm = dim.centerY - hw * Math.cos(phi);
        const s = Math.max(0, Math.sin(phi));
        const zMm = topZ - depth * Math.pow(s, cExp);
        positions.push(x3, to3DY(yMm, dim), zMm * SCALE);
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
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
  }

  /**
   * Builds a single arched fret wire hugging the fretboard radius crown.
   */
  function buildArchedFretMesh(THREE, widthMm, crownMm, mat) {
    const segs = 6;
    const hw = (widthMm / 2) * SCALE;
    const fretHalfX = 0.72 * SCALE;
    const fretH = 1.15 * SCALE;
    const positions = [];
    const indices = [];

    // 4 vertices per cross-section along Y (from -hw to +hw):
    // 0: (-hx, y, zBase), 1: (+hx, y, zBase), 2: (+hx, y, zTop), 3: (-hx, y, zTop)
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
      // Top (+Z): (a+3, a+2, b+2, b+3) -> (a+2 - a+3)=(+X), (b+3 - a+3)=(+Y) -> +Z!
      indices.push(a + 3, a + 2, b + 2, a + 3, b + 2, b + 3);
      // Right side (+X): (a+1, b+1, b+2, a+2) -> (+Y)x(+Z) = +X!
      indices.push(a + 1, b + 1, b + 2, a + 1, b + 2, a + 2);
      // Left side (-X): (a+0, a+3, b+3, b+0) -> (+Z)x(+Y) = -X!
      indices.push(a + 0, a + 3, b + 3, a + 0, b + 3, b + 0);
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return new THREE.Mesh(geo, mat);
  }

  /**
   * Builds a rounded-rectangle shape in local XY with configurable corner radius.
   */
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
   * Builds a sculpted acoustic belly-bridge shape in local XY (centered at 0,0).
   */
  function createAcousticBridgeShape(THREE, w3, h3) {
    const hw = w3 / 2;
    const hh = h3 / 2;
    const s = new THREE.Shape();
    s.moveTo(-hw, -hh * 0.34);
    s.quadraticCurveTo(-hw * 0.72, -hh * 0.96, -hw * 0.32, -hh);
    s.lineTo(hw * 0.68, -hh * 0.88);
    s.quadraticCurveTo(hw, -hh * 0.38, hw, 0);
    s.quadraticCurveTo(hw, hh * 0.38, hw * 0.68, hh * 0.88);
    s.lineTo(-hw * 0.32, hh);
    s.quadraticCurveTo(-hw * 0.72, hh * 0.96, -hw, hh * 0.34);
    s.closePath();
    return s;
  }

  /**
   * Builds a 3D string cylinder cleanly between two Vector3 points.
   */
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

  /**
   * Builds a single 3D tuning machine (bushing, post, rear gear housing,
   * outward stem, and vintage keystone or chrome oval button).
   */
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

    // 2. Metal tuning post sticking out +Z with string-wrap waist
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

    // Peg button
    const btnY = dirY * (stemLenMm + 5.2) * SCALE;
    let buttonMesh;
    if (isVintage) {
      // Iconic vintage keystone/tulip button (cream/pearloid)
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
      // Sleek modern chrome oval button
      const ovalGeo = new THREE.SphereGeometry(6.8 * SCALE, 14, 10);
      ovalGeo.scale(1.18, 0.78, 0.42);
      buttonMesh = new THREE.Mesh(ovalGeo, mats.metal);
    }
    buttonMesh.position.set(0, btnY, stemZ);
    // Slight ergonomic twist so buttons catch light beautifully from front & iso views
    buttonMesh.rotation.y = 0.22;
    tGroup.add(buttonMesh);

    return {
      group: tGroup,
      wrapLocalZ: 10.2 * SCALE
    };
  }

  function buildGuitarMeshGroup(THREE, guitar, opts) {
    opts = opts || {};
    const spec = guitar.blueprintSpec;
    const dim = getDimensions(spec, guitar);
    const BP2D = window.TPBlueprint2D;
    const group = new THREE.Group();
    group.name = `guitar-${guitar.id || 'model'}`;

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

    const bodyDepthMm = Math.max(22, dim.bodyThickness);
    const bodyDepth = bodyDepthMm * SCALE;
    const cy = dim.centerY;

    // ---- PBR Materials ----
    const bodyColorHex = resolveBodyColor(guitar, opts, isAcoustic);
    const darkAcoustic = isAcoustic && isDarkAcoustic(guitar);
    const bodyTopMat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(bodyColorHex),
      roughness: isAcoustic ? (darkAcoustic ? 0.36 : 0.34) : 0.22,
      metalness: opts.tintColor ? 0.12 : (isAcoustic ? 0.02 : 0.08),
      clearcoat: isAcoustic ? (darkAcoustic ? 0.35 : 0.55) : 0.88,
      clearcoatRoughness: isAcoustic ? 0.22 : 0.12
    });
    const acousticSideMat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(opts.tintColor ? bodyColorHex : (darkAcoustic ? '#181C24' : '#5D2B1B')),
      roughness: 0.38,
      metalness: 0.02,
      clearcoat: 0.45,
      clearcoatRoughness: 0.24
    });
    const bindingMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#F0E5CF'),
      roughness: 0.36,
      metalness: 0.04
    });
    const neckMat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(resolveNeckWoodColor(guitar)),
      roughness: 0.42,
      metalness: 0.02,
      clearcoat: 0.22,
      clearcoatRoughness: 0.36
    });
    const headFaceMat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color('#14171F'),
      roughness: 0.20,
      metalness: 0.05,
      clearcoat: 0.85,
      clearcoatRoughness: 0.12
    });
    const fretboardMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(resolveFretboardColor(guitar)),
      roughness: 0.54,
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
    // 1. BODY (Top face strictly flush at Z = 0, back at Z = -bodyDepth)
    // =========================================================================
    const soundholeSpec = Array.isArray(spec.pickups)
      ? spec.pickups.find((p) => String(p.type || '').toLowerCase() === 'soundhole')
      : null;

    if (isAcoustic && soundholeSpec) {
      // Seamless acoustic body with real recessed circular soundhole & dark interior cavity
      const shX = to3DX(num(soundholeSpec.xMm, dim.totalLength * 0.66), dim);
      const shY = to3DY(num(soundholeSpec.yMm, cy), dim);
      const shR = (Math.min(num(soundholeSpec.widthMm, 100), num(soundholeSpec.heightMm, 100)) / 2) * SCALE;

      const topPlateThick = 3.6 * SCALE;
      const backPlateThick = 3.6 * SCALE;
      const sideHeight = Math.max(0.12, bodyDepth - topPlateThick - backPlateThick);

      // 1a. Back plate with subtle bottom bevel + cream back binding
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
        const backMesh = new THREE.Mesh(backGeo, [acousticSideMat, bindingMat]);
        backMesh.position.z = -(bodyDepth - backBevel);
        group.add(backMesh);
      }

      // 1b. Continuous seamless mahogany sides (single unbroken wall from back to top, with soundhole cavity)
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
        const sideMesh = new THREE.Mesh(sideGeo, [darkHoleMat, acousticSideMat]);
        sideMesh.position.z = -(bodyDepth - backPlateThick);
        group.add(sideMesh);
      }

      // 1c. Spruce soundboard top plate with REAL circular soundhole + cream edge binding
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
        const topMesh = new THREE.Mesh(topGeo, [bodyTopMat, bindingMat]);
        topMesh.position.z = -(topPlateThick - topBevel);
        group.add(topMesh);
      }

      // 1d. Dark interior cavity floor + multi-ring rosette
      const cavityBackGeo = new THREE.CircleGeometry(shR * 1.18, 36);
      const cavityBack = new THREE.Mesh(cavityBackGeo, innerWoodMat);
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
      // Electric solid body with smooth rounded contour bevels
      const bodyShapes = svgPathToThreeShapes(THREE, spec.bodyContourSvgPath, dim);
      if (bodyShapes.length > 0) {
        const isBoundCarved = dim.bodyThickness >= 49;
        const bevelT = isBoundCarved
          ? Math.min(4.2 * SCALE, bodyDepth * 0.10)
          : Math.min(6.2 * SCALE, bodyDepth * 0.15);
        const bevelS = isBoundCarved ? 3.2 * SCALE : 5.2 * SCALE;
        const bodyGeo = new THREE.ExtrudeGeometry(bodyShapes, {
          depth: Math.max(0.08, bodyDepth - bevelT * 2),
          bevelEnabled: true,
          bevelThickness: bevelT,
          bevelSize: bevelS,
          bevelSegments: 5,
          curveSegments: 32
        });
        const bodyMesh = new THREE.Mesh(bodyGeo, bodyTopMat);
        bodyMesh.position.z = -(bodyDepth - bevelT);
        bodyMesh.castShadow = true;
        bodyMesh.receiveShadow = true;
        group.add(bodyMesh);

        // Subtle cream top edge binding for thick carved-top electric (e.g. Les Paul)
        if (isBoundCarved && !opts.tintColor) {
          const bindShapes = svgPathToThreeShapes(THREE, spec.bodyContourSvgPath, dim);
          const bindGeo = new THREE.ExtrudeGeometry(bindShapes, {
            depth: 2.2 * SCALE,
            bevelEnabled: true,
            bevelThickness: 0.8 * SCALE,
            bevelSize: 3.5 * SCALE,
            bevelSegments: 2,
            curveSegments: 32
          });
          const bindMesh = new THREE.Mesh(bindGeo, bindingMat);
          bindMesh.position.z = -5.2 * SCALE;
          group.add(bindMesh);
        }
      }
    }

    // =========================================================================
    // 2. PICKGUARD (`spec.pickguardSvgPath`, flush on Z = 0)
    // =========================================================================
    let pickguardTopZMm = 0;
    if (typeof spec.pickguardSvgPath === 'string' && spec.pickguardSvgPath.trim()) {
      const pgShapes = svgPathToThreeShapes(THREE, spec.pickguardSvgPath, dim);
      if (pgShapes.length > 0) {
        const pgStyle = resolvePickguardStyle(guitar, dim, isAcoustic);
        const pgMat = new THREE.MeshPhysicalMaterial({
          color: new THREE.Color(pgStyle.color),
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
        const pgMesh = new THREE.Mesh(pgGeo, pgMat);
        // Bottom sits cleanly at Z = 0, top reaches Z = pgStyle.thicknessMm
        pgMesh.position.z = pgBevel;
        group.add(pgMesh);
        pickguardTopZMm = pgStyle.thicknessMm;
      }
    }

    // =========================================================================
    // 3. LOFTED C-PROFILE NECK + SCULPTED HEEL + CROWNED FRETBOARD
    // =========================================================================
    const lastFretDist = fretDistanceMm(dim.scaleLength, dim.frets);
    const fbEndXMm = dim.nutXMm + lastFretDist + 6;
    const neckTopZMm = isAcoustic ? 0.2 : 1.8;
    const fbEdgeThickMm = 4.8;
    const fbCrownMm = 1.3;
    const fbEdgeZMm = neckTopZMm + fbEdgeThickMm;
    const fbCenterTopZMm = fbEdgeZMm + fbCrownMm;

    // Clamp neck heel cleanly before neck pickup so it never clips into pickup cavity
    const neckPickup = Array.isArray(spec.pickups)
      ? spec.pickups.find((p) => String(p.slot || '').toLowerCase() === 'neck' && String(p.type || '').toLowerCase() !== 'soundhole')
      : null;
    const maxHeelX = neckPickup
      ? num(neckPickup.xMm, fbEndXMm + 40) - num(neckPickup.widthMm, 20) / 2 - 2
      : fbEndXMm + 16;
    const desiredHeelX = isAcoustic
      ? Math.min(fbEndXMm - 4, dim.neckJointXMm + 24)
      : Math.max(fbEndXMm, dim.neckJointXMm + 36);
    const heelEndXMm = Math.max(dim.neckJointXMm + 10, Math.min(desiredHeelX, maxHeelX));

    const neckGeo = buildLoftedNeckGeometry(THREE, dim, neckTopZMm, isAcoustic, heelEndXMm);
    const neckMesh = new THREE.Mesh(neckGeo, neckMat);
    group.add(neckMesh);

    const fbGeo = buildCrownedFretboardGeometry(THREE, dim, neckTopZMm, fbEndXMm, fbEdgeThickMm, fbCrownMm);
    const fbMesh = new THREE.Mesh(fbGeo, fretboardMat);
    group.add(fbMesh);

    // Subtle fretboard side binding for Gibson-style 3+3 guitars
    if (headStyle === '3+3-angled' && !darkAcoustic) {
      const fbLen = (fbEndXMm - dim.nutXMm) * SCALE;
      const midX = to3DX((dim.nutXMm + fbEndXMm) / 2, dim);
      const hwMid = neckWidthAtDist(dim, (fbEndXMm - dim.nutXMm) / 2) / 2;
      const taperRad = Math.atan2(((neckWidthAtDist(dim, fbEndXMm - dim.nutXMm) - dim.nutWidth) / 2), (fbEndXMm - dim.nutXMm));
      [-1, 1].forEach((sideSign) => {
        const stripGeo = new THREE.BoxGeometry(fbLen, 1.1 * SCALE, fbEdgeThickMm * SCALE);
        const strip = new THREE.Mesh(stripGeo, bindingMat);
        strip.position.set(midX, sideSign * (hwMid + 0.4) * SCALE, (neckTopZMm + fbEdgeThickMm / 2) * SCALE);
        strip.rotation.z = sideSign * taperRad;
        group.add(strip);
      });
    }

    // 4. Nut (seated flush across fretboard crown)
    const wNut = dim.nutWidth;
    const nutGeo = new THREE.BoxGeometry(3.8 * SCALE, wNut * SCALE, 3.8 * SCALE);
    const nutMesh = new THREE.Mesh(nutGeo, ivoryMat);
    nutMesh.position.set(to3DX(dim.nutXMm, dim), to3DY(cy, dim), (fbEdgeZMm + 1.9) * SCALE);
    group.add(nutMesh);

    // 5. Arched Fret Wires (12th-root spacing) & Crown-Fitted Inlays
    const fretXs = [dim.nutXMm];
    for (let n = 1; n <= dim.frets; n++) {
      const dist = fretDistanceMm(dim.scaleLength, n);
      const fx = dim.nutXMm + dist;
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
      const midW = neckWidthAtDist(dim, midX - dim.nutXMm);

      if (useTrapezoidInlays) {
        const slotW = Math.max(4.5, (nextX - prevX) * 0.44);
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
    // 6. HEADSTOCK (Stepped + Scoop OR Angled + Volute) & 6 3D TUNING MACHINES
    // =========================================================================
    const headDepthMm = 14.8;
    const headDepth = headDepthMm * SCALE;
    const tunerWrapMap = new Map(); // tuner object -> THREE.Vector3 in `group` coords
    const tunerMats = { metal: metalMat, vintagePeg: vintagePegMat };

    if (headStyle === '6-in-line-stepped') {
      // Fender-style parallel stepped headstock (~10.5mm below fretboard edge) + curved scoop ramp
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
        const headMesh = new THREE.Mesh(headGeo, neckMat);
        headMesh.position.z = (headFaceZMm * SCALE) - (headDepth - headBevel);
        group.add(headMesh);
      }

      // Smooth scoop ramp connecting headstock face to nut & C-neck back
      const scoopGeo = buildSteppedScoopGeometry(THREE, dim, neckTopZMm, fbEdgeZMm, headFaceZMm, headDepthMm, headPts);
      group.add(new THREE.Mesh(scoopGeo, neckMat));

      // Subtle chrome string tree positioned cleanly on B/High-E strings
      const treeBase = new THREE.Mesh(new THREE.CylinderGeometry(1.8 * SCALE, 1.8 * SCALE, 5.5 * SCALE, 10).rotateX(Math.PI / 2), metalMat);
      treeBase.position.set(to3DX(dim.nutXMm - 72, dim), to3DY(cy + 4.5, dim), (headFaceZMm + 2.75) * SCALE);
      const treeCap = new THREE.Mesh(new THREE.BoxGeometry(5.5 * SCALE, 6.5 * SCALE, 1.6 * SCALE), metalMat);
      treeCap.position.set(to3DX(dim.nutXMm - 72, dim), to3DY(cy + 4.5, dim), (headFaceZMm + 5.6) * SCALE);
      group.add(treeBase, treeCap);

      // Mount 6 tuners directly onto stepped headstock face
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
      // Angled headstock (`3+3-angled` or `6-in-line-angled`) pivoting cleanly behind nut
      const tiltDeg = headStyle === '3+3-angled' ? 13.5 : 11.5;
      const tiltRad = (tiltDeg * Math.PI) / 180;
      const pivotX = to3DX(dim.nutXMm, dim);
      const pivotY = to3DY(cy, dim);
      const pivotZ = fbEdgeZMm * SCALE;

      const headGroup = new THREE.Group();
      headGroup.position.set(pivotX, pivotY, pivotZ);
      // Negative Y rotation tilts -X headstock tip backward into -Z
      headGroup.rotation.y = -tiltRad;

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
        const headMesh = new THREE.Mesh(headGeo, neckMat);
        headMesh.position.z = -(headDepth - headBevel);
        headGroup.add(headMesh);

        // Iconic glossy black faceplate veneer + truss-rod bell cover for 3+3 angled headstocks
        if (headStyle === '3+3-angled') {
          const capGeo = new THREE.ExtrudeGeometry(headShapes, {
            depth: 0.45 * SCALE,
            bevelEnabled: false,
            curveSegments: 24
          });
          const capMesh = new THREE.Mesh(capGeo, headFaceMat);
          capMesh.position.z = 0.02 * SCALE;
          headGroup.add(capMesh);

          const bell = new THREE.Shape();
          bell.moveTo(-2.5 * SCALE, -7 * SCALE);
          bell.quadraticCurveTo(-18 * SCALE, -8 * SCALE, -24 * SCALE, 0);
          bell.quadraticCurveTo(-18 * SCALE, 8 * SCALE, -2.5 * SCALE, 7 * SCALE);
          bell.closePath();
          const bellGeo = new THREE.ExtrudeGeometry(bell, { depth: 1.0 * SCALE, bevelEnabled: false });
          const bellMesh = new THREE.Mesh(bellGeo, darkMetalMat);
          bellMesh.position.z = 0.5 * SCALE;
          headGroup.add(bellMesh);
        }
      }

      // Mount 6 tuners inside angled headGroup so posts & buttons match headstock tilt!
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

      // Watertight sculpted back volute bridging angled headstock underside to C-neck
      const voluteGeo = buildAngledVoluteGeometry(THREE, dim, neckTopZMm, fbEdgeZMm, headDepthMm, tiltRad);
      group.add(new THREE.Mesh(voluteGeo, neckMat));
    }

    // =========================================================================
    // 7. PICKUPS (Rounded Single-Coils / Bezeled Humbuckers / P90s)
    // =========================================================================
    if (Array.isArray(spec.pickups)) {
      const poleGeo = new THREE.CylinderGeometry(1.85 * SCALE, 1.85 * SCALE, 2.2 * SCALE, 10);
      poleGeo.rotateX(Math.PI / 2);

      spec.pickups.forEach((p) => {
        const type = String(p.type || 'single').toLowerCase();
        if (type === 'soundhole') return; // Handled cleanly as real recessed acoustic hole

        const x = num(p.xMm, cy);
        const y = num(p.yMm, cy);
        const w = Math.max(4, num(p.widthMm, 18));
        const h = Math.max(10, num(p.heightMm, 84));
        const tilt = num(p.tiltDeg, 0);
        const slot = String(p.slot || '').toLowerCase();

        const pGroup = new THREE.Group();
        pGroup.position.set(to3DX(x, dim), to3DY(y, dim), 0);
        if (tilt) {
          pGroup.rotation.z = -(tilt * Math.PI) / 180;
        }

        if (type === 'humbucker') {
          const ringW = (w + 7.5) * SCALE;
          const ringH = (h + 9.5) * SCALE;
          const ringDepth = (pickguardTopZMm + 4.4) * SCALE;
          const ringMat = (dim.bodyThickness >= 49) ? ivoryMat : darkMetalMat;
          const ringMesh = new THREE.Mesh(new THREE.BoxGeometry(ringW, ringH, ringDepth), ringMat);
          ringMesh.position.z = ringDepth / 2;
          pGroup.add(ringMesh);

          const puDepth = (pickguardTopZMm + 8.6) * SCALE;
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
          // Single-coil or P90 with rounded pill silhouette
          const puDepth = (pickguardTopZMm + (type === 'p90' ? 8.2 : 7.6)) * SCALE;
          const isTeleNeck = slot === 'neck' && spec.bridge && String(spec.bridge.type || '').toLowerCase() === 'tele-ashtray';
          const isTeleBridge = slot === 'bridge' && spec.bridge && String(spec.bridge.type || '').toLowerCase() === 'tele-ashtray';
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
    // 8. CONTROLS (Speed/Bell Knobs, Blade vs Toggle Switch, Jack)
    // =========================================================================
    if (Array.isArray(spec.controls)) {
      spec.controls.forEach((c) => {
        const x = num(c.xMm, 0);
        const y = num(c.yMm, 0);
        const dia = Math.max(6, num(c.diameterMm, 18));
        const r = (dia / 2) * SCALE;
        const type = String(c.type || 'volume').toLowerCase();
        const cx3 = to3DX(x, dim);
        const cy3 = to3DY(y, dim);

        if (type === 'switch') {
          const isToggle = headStyle === '3+3-angled' || y < cy - 30;
          if (isToggle) {
            const washerH = (pickguardTopZMm + 2.2) * SCALE;
            const ring = new THREE.Mesh(new THREE.CylinderGeometry(r * 1.15, r * 1.2, washerH, 20).rotateX(Math.PI / 2), ivoryMat);
            ring.position.set(cx3, cy3, washerH / 2);
            const nut = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.52, r * 0.52, 4.2 * SCALE, 6).rotateX(Math.PI / 2), metalMat);
            nut.position.set(cx3, cy3, washerH + 2.1 * SCALE);
            const lever = new THREE.Mesh(new THREE.CylinderGeometry(2.2 * SCALE, 1.5 * SCALE, 12 * SCALE, 12).rotateX(Math.PI / 2), ivoryMat);
            lever.position.set(cx3, cy3, washerH + 8.5 * SCALE);
            lever.rotation.y = 0.22;
            group.add(ring, nut, lever);
          } else {
            const baseH = (pickguardTopZMm + 1.8) * SCALE;
            const baseGeo = new THREE.BoxGeometry(Math.max(16, dia * 1.2) * SCALE, Math.max(5, dia * 0.35) * SCALE, baseH);
            const baseMesh = new THREE.Mesh(baseGeo, darkMetalMat);
            baseMesh.position.set(cx3, cy3, baseH / 2);
            const tipGeo = new THREE.CylinderGeometry(3.0 * SCALE, 2.2 * SCALE, 13 * SCALE, 12).rotateX(Math.PI / 2);
            const tipMesh = new THREE.Mesh(tipGeo, ivoryMat);
            tipMesh.position.set(cx3, cy3, baseH + 6.2 * SCALE);
            tipMesh.rotation.y = -0.22;
            group.add(baseMesh, tipMesh);
          }
        } else if (type === 'jack') {
          if (isAcoustic && x > dim.totalLength - 22) {
            // Acoustic tail endpin strap-button jack mounted horizontally on tail rim
            const pinGeo = new THREE.CylinderGeometry(5.5 * SCALE, 4.2 * SCALE, 12 * SCALE, 16);
            pinGeo.rotateZ(Math.PI / 2);
            const pinMesh = new THREE.Mesh(pinGeo, metalMat);
            pinMesh.position.set(to3DX(dim.totalLength + 4, dim), cy3, -(bodyDepth * 0.48));
            group.add(pinMesh);
          } else {
            const jackH = (pickguardTopZMm + 2.6) * SCALE;
            const ringGeo = new THREE.CylinderGeometry(r, r * 1.05, jackH, 18).rotateX(Math.PI / 2);
            const ringMesh = new THREE.Mesh(ringGeo, metalMat);
            ringMesh.position.set(cx3, cy3, jackH / 2);
            const holeGeo = new THREE.CylinderGeometry(r * 0.45, r * 0.45, jackH + 0.4 * SCALE, 14).rotateX(Math.PI / 2);
            const holeMesh = new THREE.Mesh(holeGeo, darkHoleMat);
            holeMesh.position.set(cx3, cy3, jackH / 2);
            group.add(ringMesh, holeMesh);
          }
        } else if (isAcoustic) {
          // Low-profile soundhole-mounted acoustic preamp thumbwheel
          const wheelGeo = new THREE.CylinderGeometry(r * 0.9, r * 0.9, 2.2 * SCALE, 16).rotateX(Math.PI / 2);
          const wheel = new THREE.Mesh(wheelGeo, darkMetalMat);
          wheel.position.set(cx3, cy3, -1.6 * SCALE);
          group.add(wheel);
        } else {
          // Stepped bell/hat or knurled knob anchored cleanly at Z = 0
          const isGibsonKnob = headStyle === '3+3-angled';
          const isTeleKnob = spec.bridge && String(spec.bridge.type || '').toLowerCase() === 'tele-ashtray';
          const knobH = (pickguardTopZMm + 13.5) * SCALE;
          const knobMat = isTeleKnob ? metalMat : (isGibsonKnob ? darkMetalMat : vintagePegMat);
          const skirtGeo = new THREE.CylinderGeometry(r * 0.94, r * 1.02, knobH * 0.38, 22).rotateX(Math.PI / 2);
          const skirt = new THREE.Mesh(skirtGeo, knobMat);
          skirt.position.set(cx3, cy3, knobH * 0.19);
          const bodyGeo = new THREE.CylinderGeometry(r * 0.78, r * 0.88, knobH * 0.66, 22).rotateX(Math.PI / 2);
          const bodyKnob = new THREE.Mesh(bodyGeo, knobMat);
          bodyKnob.position.set(cx3, cy3, knobH * 0.67);
          group.add(skirt, bodyKnob);
        }
      });
    }

    // =========================================================================
    // 9. BRIDGE (Acoustic Belly+Pins / Tune-O-Matic / Tele Ashtray / Tremolo)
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
        const baseMesh = new THREE.Mesh(bGeo, fretboardMat);
        baseMesh.position.set(to3DX(bx, dim), to3DY(by, dim), 1.0 * SCALE);
        group.add(baseMesh);

        // Angled bone saddle
        const saddleGeo = new THREE.BoxGeometry(3.0 * SCALE, bridgeSpreadMm * 1.12 * SCALE, 4.4 * SCALE);
        const saddleMesh = new THREE.Mesh(saddleGeo, ivoryMat);
        saddleMesh.position.set(to3DX(dim.bridgeSaddleX, dim), to3DY(by, dim), 8.8 * SCALE);
        saddleMesh.rotation.z = -0.05;
        group.add(saddleMesh);

        // 6 acoustic bridge pins behind saddle
        const pinGeo = new THREE.SphereGeometry(2.3 * SCALE, 10, 8);
        const pinX = to3DX(dim.bridgeSaddleX + Math.min(11, bw * 0.30), dim);
        for (let s = 0; s < 6; s++) {
          const syMm = by - bridgeSpreadMm / 2 + (bridgeSpreadMm * s) / 5;
          const pin = new THREE.Mesh(pinGeo, darkAcoustic ? ivoryMat : ivoryMat);
          pin.position.set(pinX, to3DY(syMm, dim), 8.0 * SCALE);
          group.add(pin);
        }
      } else if (bType === 'tune-o-matic') {
        isTomBridge = true;
        bridgeStringZMm = 12.2;
        tomTailXMm = dim.bridgeSaddleX + Math.max(22, bw * 0.62);
        const tomW = Math.min(14, bw * 0.36);
        const tailW = Math.min(16, bw * 0.40);

        const tomMesh = new THREE.Mesh(new THREE.BoxGeometry(tomW * SCALE, bh * SCALE, 8.2 * SCALE), metalMat);
        tomMesh.position.set(to3DX(dim.bridgeSaddleX, dim), to3DY(by, dim), 7.6 * SCALE);
        group.add(tomMesh);

        const tailMesh = new THREE.Mesh(new THREE.BoxGeometry(tailW * SCALE, (bh - 6) * SCALE, 7.2 * SCALE), metalMat);
        tailMesh.position.set(to3DX(tomTailXMm, dim), to3DY(by, dim), 6.2 * SCALE);
        group.add(tailMesh);

        // Bridge posts & tailpiece studs
        const postGeo = new THREE.CylinderGeometry(3.6 * SCALE, 3.6 * SCALE, 12.2 * SCALE, 14).rotateX(Math.PI / 2);
        const studGeo = new THREE.CylinderGeometry(4.8 * SCALE, 4.8 * SCALE, 10.6 * SCALE, 14).rotateX(Math.PI / 2);
        [-1, 1].forEach((sgn) => {
          const p = new THREE.Mesh(postGeo, metalMat);
          p.position.set(to3DX(dim.bridgeSaddleX, dim), to3DY(by + sgn * (bh * 0.43), dim), 6.1 * SCALE);
          const st = new THREE.Mesh(studGeo, metalMat);
          st.position.set(to3DX(tomTailXMm, dim), to3DY(by + sgn * ((bh - 6) * 0.40), dim), 5.3 * SCALE);
          group.add(p, st);
        });
      } else if (bType === 'tele-ashtray') {
        bridgeStringZMm = 10.8;
        const plateMesh = new THREE.Mesh(new THREE.BoxGeometry(bw * SCALE, bh * SCALE, 3.2 * SCALE), metalMat);
        plateMesh.position.set(to3DX(bx, dim), to3DY(by, dim), 1.6 * SCALE);
        group.add(plateMesh);

        // Raised side rails of Telecaster ashtray
        const railGeo = new THREE.BoxGeometry(bw * SCALE, 3.0 * SCALE, 8.0 * SCALE);
        [-1, 1].forEach((sgn) => {
          const rail = new THREE.Mesh(railGeo, metalMat);
          rail.position.set(to3DX(bx, dim), to3DY(by + sgn * (bh / 2 - 1.5), dim), 4.0 * SCALE);
          group.add(rail);
        });

        // 3 compensated brass barrel saddles
        const barrelLen = (bridgeSpreadMm / 3) * 0.90 * SCALE;
        const barrelGeo = new THREE.CylinderGeometry(3.8 * SCALE, 3.8 * SCALE, barrelLen, 14);
        for (let pair = 0; pair < 3; pair++) {
          const pyMm = by - bridgeSpreadMm / 2 + bridgeSpreadMm * ((pair * 2 + 0.5) / 5);
          const barrel = new THREE.Mesh(barrelGeo, brassMat);
          barrel.position.set(to3DX(dim.bridgeSaddleX, dim), to3DY(pyMm, dim), 7.2 * SCALE);
          group.add(barrel);
        }
      } else {
        // 2-point tremolo / vintage tremolo / Jazzmaster bridge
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

        // Pivot posts
        const studGeo = new THREE.CylinderGeometry(3.2 * SCALE, 3.2 * SCALE, 6.5 * SCALE, 12).rotateX(Math.PI / 2);
        [-1, 1].forEach((sgn) => {
          const stud = new THREE.Mesh(studGeo, metalMat);
          stud.position.set(to3DX(bx - bw * 0.36, dim), to3DY(by + sgn * (bh * 0.38), dim), 3.25 * SCALE);
          group.add(stud);
        });
      }
    }

    // =========================================================================
    // 10. 6 STRINGS (Bridge Saddle [+ Tailpiece] -> Nut Slot -> Each Tuner Post)
    // =========================================================================
    const nutSpread = wNut * 0.80;
    for (let s = 0; s < 6; s++) {
      const yNutMm = cy - nutSpread / 2 + (nutSpread * s) / 5;
      const yBridgeMm = cy - bridgeSpreadMm / 2 + (bridgeSpreadMm * s) / 5;
      const uNut = (cy - yNutMm) / (wNut / 2);
      const nutStringZ = (fbEdgeZMm + fbCrownMm * (1 - uNut * uNut) + 2.6) * SCALE;
      const radius = (0.36 + (5 - s) * 0.08) * SCALE;

      const pNut = new THREE.Vector3(to3DX(dim.nutXMm, dim), to3DY(yNutMm, dim), nutStringZ);
      const pBridge = new THREE.Vector3(to3DX(dim.bridgeSaddleX, dim), to3DY(yBridgeMm, dim), bridgeStringZMm * SCALE);

      // Main scale segment (nut -> bridge saddle)
      const scaleStr = buildStringSegment(THREE, pNut, pBridge, radius, stringMat);
      if (scaleStr) group.add(scaleStr);

      // Tune-o-matic tailpiece extension
      if (isTomBridge) {
        const pTail = new THREE.Vector3(to3DX(tomTailXMm, dim), to3DY(yBridgeMm, dim), 8.2 * SCALE);
        const tailStr = buildStringSegment(THREE, pBridge, pTail, radius, stringMat);
        if (tailStr) group.add(tailStr);
      }

      // Headstock extension (nut -> exact 3D wrap position on mapped tuning post)
      const targetTuner = mappedTuners[s];
      const pTuner = targetTuner ? tunerWrapMap.get(targetTuner) : null;
      if (pTuner) {
        const headStr = buildStringSegment(THREE, pNut, pTuner, radius, stringMat);
        if (headStr) group.add(headStr);
      }
    }

    return { group, dim };
  }

  function disposeObjectTree(root) {
    if (!root) return;
    const geometries = new Set();
    const materials = new Set();
    root.traverse((obj) => {
      if (obj.geometry) geometries.add(obj.geometry);
      if (obj.material) {
        if (Array.isArray(obj.material)) obj.material.forEach((m) => materials.add(m));
        else materials.add(obj.material);
      }
    });
    geometries.forEach((g) => {
      if (typeof g.dispose === 'function') g.dispose();
    });
    materials.forEach((m) => {
      if (m && typeof m.dispose === 'function') m.dispose();
    });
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
   * @param {Object} options { guitars: [g] or [gA, gB], mode: 'single'|'compare', compareMode: 'side'|'overlay' }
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
            <button type="button" class="tp-btn tp-btn-gray tp-bp3d-cam-btn" data-cam="iso">등각</button>
            <button type="button" class="tp-btn tp-btn-gray tp-bp3d-cam-btn" data-cam="front">정면</button>
            <button type="button" class="tp-btn tp-btn-gray tp-bp3d-cam-btn" data-cam="side">측면</button>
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

    const controller = {
      setView: function () {},
      resetView: function () {},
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
          disposeObjectTree(scene);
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

      // Procedural studio softbox environment for authentic lacquer & chrome reflections
      envRT = createStudioEnvironment(THREE, renderer);
      if (envRT && envRT.texture) {
        scene.environment = envRT.texture;
        scene.environmentIntensity = 0.72;
      }

      // Subtle drafting reference grid behind guitar
      const gridSize = isCompare ? 18 : 14;
      const grid = new THREE.GridHelper(gridSize, 24, 0x334155, 0x1e293b);
      grid.rotation.x = Math.PI / 2;
      grid.position.z = -1.6;
      scene.add(grid);

      // Balanced 3-point + hemisphere studio lighting
      const hemi = new THREE.HemisphereLight(0xf8fafc, 0x1e293b, 0.85);
      scene.add(hemi);

      const keyLight = new THREE.DirectionalLight(0xfffaf0, 1.45);
      keyLight.position.set(5, 6, 11);
      scene.add(keyLight);

      const fillLight = new THREE.DirectionalLight(0x93c5fd, 0.62);
      fillLight.position.set(-7, -4, 7);
      scene.add(fillLight);

      const rimLight = new THREE.DirectionalLight(0xfde68a, 0.55);
      rimLight.position.set(-2, 7, -8);
      scene.add(rimLight);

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
      scene.add(modelRoot);

      // Frame camera cleanly across guitar lengths
      const box = new THREE.Box3().setFromObject(modelRoot);
      const sphere = box.getBoundingSphere(new THREE.Sphere());
      const radius = Math.max(sphere.radius, 3.5);
      const center = sphere.center.clone();

      camera = new THREE.PerspectiveCamera(35, initW / initH, 0.05, 180);
      const dist = radius * 2.18;

      const presets = {
        iso: {
          pos: new THREE.Vector3(center.x + dist * 0.22, center.y - dist * 0.38, center.z + dist * 0.85),
          target: center.clone()
        },
        front: {
          pos: new THREE.Vector3(center.x, center.y, center.z + dist * 1.00),
          target: center.clone()
        },
        side: {
          pos: new THREE.Vector3(center.x, center.y - dist * 0.90, center.z + dist * 0.34),
          target: center.clone()
        }
      };

      controls = new OrbitControls(camera, renderer.domElement);
      controls.enableDamping = !(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
      controls.dampingFactor = 0.08;
      controls.enablePan = true;
      controls.minDistance = radius * 0.35;
      controls.maxDistance = radius * 4.8;

      function applyPreset(name) {
        const p = presets[name] || presets.iso;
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

  window.TPBlueprint3D = {
    mount,
    disposeContainer,
    disposeAll,
    hasWebGLSupport
  };
})();
