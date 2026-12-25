/* =====================================================================
   TonePick Parametric 3D Guitar Viewer (Three.js ESM Lazy Loader)
   - Implements docs/CONTRACT.md Section 3.5 (blueprintSpec / mm_top_down_v1)
   - Axis convention (confirmed CONTRACT 3.5):
     pickups[] & bridge: widthMm = X-axis (string direction),
                         heightMm = Y-axis (perpendicular to strings)
   - Classic script using dynamic import() of local frontend/vendor/three/
     (passes `node --check frontend/js/*.js` with zero build step)
   - Full WebGL lifecycle cleanup (dispose geometries/materials/renderer/RO/rAF)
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

  function fretDistanceMm(scaleLength, fretNumber) {
    return scaleLength - scaleLength / Math.pow(2, fretNumber / 12);
  }

  function neckWidthAtDist(dim, distFromNut) {
    const halfScale = dim.scaleLength / 2;
    const slope = (dim.neckWidth12f - dim.nutWidth) / (halfScale || 324);
    return Math.max(20, dim.nutWidth + slope * distFromNut);
  }

  function getDimensions(spec) {
    if (window.TPBlueprint2D && typeof window.TPBlueprint2D.getDimensions === 'function') {
      return window.TPBlueprint2D.getDimensions(spec);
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

  /**
   * Self-contained SVG Path data parser -> THREE.Shape[]
   * Supports M/m, L/l, H/h, V/v, C/c, S/s, Q/q, T/t, A/a, Z/z.
   */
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
      let a = Math.acos(Math.max(-1, Math.min(1, dot / len)));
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

  function svgPathToThreeShapes(THREE, pathStr, dim) {
    if (typeof pathStr !== 'string' || !pathStr.trim()) return [];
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
      if (i < tokens.length && tokens[i].type === 'num') {
        return tokens[i++].value;
      }
      return NaN;
    }

    function hasNum() {
      return i < tokens.length && tokens[i].type === 'num';
    }

    function pt(x, y) {
      return [to3DX(x, dim), to3DY(y, dim)];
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

  function resolveBodyColor(guitar, opts) {
    if (opts && opts.tintColor) return opts.tintColor;
    const isAcoustic = guitar && guitar.guitarType === 'acoustic';
    if (isAcoustic) return '#C58F56';
    const raw = guitar && typeof guitar.colorHex === 'string' ? guitar.colorHex.trim() : '';
    if (/^#[0-9a-fA-F]{6}$/.test(raw) && raw.toLowerCase() !== '#526071') {
      return raw;
    }
    return '#2F4D7D';
  }

  function buildGuitarMeshGroup(THREE, guitar, opts) {
    opts = opts || {};
    const spec = guitar.blueprintSpec;
    const dim = getDimensions(spec);
    const group = new THREE.Group();
    group.name = `guitar-${guitar.id || 'model'}`;

    const isAcoustic = guitar.guitarType === 'acoustic' ||
      (Array.isArray(spec.pickups) && spec.pickups.some((p) => String(p.type).toLowerCase() === 'soundhole'));

    const bodyDepth = Math.max(20, dim.bodyThickness) * SCALE;
    const neckDepth = 17.5 * SCALE;
    const fretboardDepth = 5.5 * SCALE;
    const headDepth = 15 * SCALE;

    const bodyMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(resolveBodyColor(guitar, opts)),
      roughness: isAcoustic ? 0.42 : 0.28,
      metalness: isAcoustic ? 0.04 : 0.18
    });
    const neckMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#D5B487'),
      roughness: 0.46,
      metalness: 0.04
    });
    const fretboardMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#34241C'),
      roughness: 0.52,
      metalness: 0.05
    });
    const metalMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#CBD5E1'),
      roughness: 0.22,
      metalness: 0.85
    });
    const darkMetalMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#1E293B'),
      roughness: 0.35,
      metalness: 0.45
    });
    const ivoryMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#F5EFE2'),
      roughness: 0.38,
      metalness: 0.05
    });
    const darkHoleMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#090D16'),
      roughness: 0.92,
      metalness: 0.0
    });

    // 1. Body Extrusion (top face flush at Z = 0)
    const bodyShapes = svgPathToThreeShapes(THREE, spec.bodyContourSvgPath, dim);
    const bevelT = Math.min(0.035, bodyDepth * 0.12);
    if (bodyShapes.length > 0) {
      const bodyGeo = new THREE.ExtrudeGeometry(bodyShapes, {
        depth: Math.max(0.08, bodyDepth - bevelT * 2),
        bevelEnabled: true,
        bevelThickness: bevelT,
        bevelSize: Math.min(0.028, bevelT),
        bevelSegments: 3,
        curveSegments: 24
      });
      const bodyMesh = new THREE.Mesh(bodyGeo, bodyMat);
      bodyMesh.position.z = -(bodyDepth - bevelT);
      bodyMesh.castShadow = true;
      bodyMesh.receiveShadow = true;
      group.add(bodyMesh);
    }

    // 2. Headstock Extrusion
    const headShapes = svgPathToThreeShapes(THREE, spec.headstockContourSvgPath, dim);
    if (headShapes.length > 0) {
      const headBevel = 0.012;
      const headGeo = new THREE.ExtrudeGeometry(headShapes, {
        depth: Math.max(0.05, headDepth - headBevel * 2),
        bevelEnabled: true,
        bevelThickness: headBevel,
        bevelSize: 0.01,
        bevelSegments: 2,
        curveSegments: 16
      });
      const headMesh = new THREE.Mesh(headGeo, neckMat);
      headMesh.position.z = -(headDepth - headBevel) - 0.025;
      group.add(headMesh);
    }

    // 3. Tapered Neck + Fretboard
    const lastFretDist = fretDistanceMm(dim.scaleLength, dim.frets);
    const fretboardEndX = dim.nutXMm + lastFretDist + 6;
    const wNut = dim.nutWidth;
    const wEnd = neckWidthAtDist(dim, lastFretDist + 6);
    const cy = dim.centerY;

    const neckShape = new THREE.Shape();
    neckShape.moveTo(to3DX(dim.nutXMm, dim), to3DY(cy - wNut / 2, dim));
    neckShape.lineTo(to3DX(fretboardEndX, dim), to3DY(cy - wEnd / 2, dim));
    neckShape.lineTo(to3DX(fretboardEndX, dim), to3DY(cy + wEnd / 2, dim));
    neckShape.lineTo(to3DX(dim.nutXMm, dim), to3DY(cy + wNut / 2, dim));
    neckShape.closePath();

    const neckGeo = new THREE.ExtrudeGeometry(neckShape, {
      depth: neckDepth,
      bevelEnabled: true,
      bevelThickness: 0.015,
      bevelSize: 0.012,
      bevelSegments: 2
    });
    const neckMesh = new THREE.Mesh(neckGeo, neckMat);
    neckMesh.position.z = -neckDepth;
    group.add(neckMesh);

    const fbGeo = new THREE.ExtrudeGeometry(neckShape, {
      depth: fretboardDepth,
      bevelEnabled: true,
      bevelThickness: 0.008,
      bevelSize: 0.006,
      bevelSegments: 2
    });
    const fbMesh = new THREE.Mesh(fbGeo, fretboardMat);
    fbMesh.position.z = 0.002;
    group.add(fbMesh);

    const fbTopZ = fretboardDepth + 0.01;

    // 4. Nut
    const nutGeo = new THREE.BoxGeometry(3.8 * SCALE, wNut * SCALE, 3.2 * SCALE);
    const nutMesh = new THREE.Mesh(nutGeo, ivoryMat);
    nutMesh.position.set(to3DX(dim.nutXMm, dim), to3DY(cy, dim), fbTopZ + 1.6 * SCALE);
    group.add(nutMesh);

    // 5. Fret Wires (exact 12th-root formula) & Inlays
    const fretXs = [dim.nutXMm];
    for (let n = 1; n <= dim.frets; n++) {
      const dist = fretDistanceMm(dim.scaleLength, n);
      const fx = dim.nutXMm + dist;
      fretXs.push(fx);
      const fw = neckWidthAtDist(dim, dist) * 0.96;
      const fretGeo = new THREE.BoxGeometry(1.35 * SCALE, fw * SCALE, 1.5 * SCALE);
      const fretMesh = new THREE.Mesh(fretGeo, metalMat);
      fretMesh.position.set(to3DX(fx, dim), to3DY(cy, dim), fbTopZ + 0.75 * SCALE);
      group.add(fretMesh);
    }

    const inlayGeo = new THREE.CylinderGeometry(2.3 * SCALE, 2.3 * SCALE, 0.4 * SCALE, 14);
    inlayGeo.rotateX(Math.PI / 2);
    for (let i = 0; i < INLAY_FRETS.length; i++) {
      const f = INLAY_FRETS[i];
      if (f > dim.frets) continue;
      const midX = (fretXs[f - 1] + fretXs[f]) / 2;
      const midW = neckWidthAtDist(dim, midX - dim.nutXMm);
      if (DOUBLE_INLAY_FRETS.has(f)) {
        const off = midW * 0.24;
        const m1 = new THREE.Mesh(inlayGeo, ivoryMat);
        m1.position.set(to3DX(midX, dim), to3DY(cy - off, dim), fbTopZ + 0.15 * SCALE);
        const m2 = new THREE.Mesh(inlayGeo, ivoryMat);
        m2.position.set(to3DX(midX, dim), to3DY(cy + off, dim), fbTopZ + 0.15 * SCALE);
        group.add(m1, m2);
      } else {
        const m = new THREE.Mesh(inlayGeo, ivoryMat);
        m.position.set(to3DX(midX, dim), to3DY(cy, dim), fbTopZ + 0.15 * SCALE);
        group.add(m);
      }
    }

    // 6. Pickups (CONTRACT 3.5: widthMm = X-axis, heightMm = Y-axis)
    if (Array.isArray(spec.pickups)) {
      const poleGeo = new THREE.CylinderGeometry(1.9 * SCALE, 1.9 * SCALE, 2.2 * SCALE, 10);
      poleGeo.rotateX(Math.PI / 2);

      spec.pickups.forEach((p) => {
        const x = num(p.xMm, dim.centerY);
        const y = num(p.yMm, dim.centerY);
        const w = Math.max(4, num(p.widthMm, 18));
        const h = Math.max(10, num(p.heightMm, 84));
        const tilt = num(p.tiltDeg, 0);
        const type = String(p.type || 'single').toLowerCase();

        const pGroup = new THREE.Group();
        pGroup.position.set(to3DX(x, dim), to3DY(y, dim), 0);
        if (tilt) {
          // SVG +tiltDeg is clockwise (Y-down), Three.js +rotation.z is counter-clockwise (Y-up)
          pGroup.rotation.z = -(tilt * Math.PI) / 180;
        }

        if (type === 'soundhole') {
          const r = (Math.min(w, h) / 2) * SCALE;
          const holeGeo = new THREE.CylinderGeometry(r, r, 1.6 * SCALE, 32);
          holeGeo.rotateX(Math.PI / 2);
          const holeMesh = new THREE.Mesh(holeGeo, darkHoleMat);
          holeMesh.position.z = 0.2 * SCALE;
          pGroup.add(holeMesh);

          const rosetteGeo = new THREE.RingGeometry(r + 2 * SCALE, r + 9 * SCALE, 36);
          const rosetteMat = new THREE.MeshStandardMaterial({
            color: new THREE.Color('#EAD5B4'),
            roughness: 0.45,
            side: THREE.DoubleSide
          });
          const rosetteMesh = new THREE.Mesh(rosetteGeo, rosetteMat);
          rosetteMesh.position.z = 1.1 * SCALE;
          pGroup.add(rosetteMesh);
        } else {
          const puDepth = (type === 'humbucker' ? 9.5 : 8.0) * SCALE;
          const puGeo = new THREE.BoxGeometry(w * SCALE, h * SCALE, puDepth);
          const puMat = type === 'p90' ? ivoryMat : darkMetalMat;
          const puMesh = new THREE.Mesh(puGeo, puMat);
          puMesh.position.z = puDepth / 2;
          pGroup.add(puMesh);

          const poleSpan = Math.min(h * 0.66, 52);
          const poleCols = type === 'humbucker' ? [-w * 0.22, w * 0.22] : [0];
          for (let c = 0; c < poleCols.length; c++) {
            for (let k = 0; k < 6; k++) {
              const pyMm = -poleSpan / 2 + (poleSpan * k) / 5;
              const pole = new THREE.Mesh(poleGeo, metalMat);
              pole.position.set(poleCols[c] * SCALE, -pyMm * SCALE, puDepth + 0.4 * SCALE);
              pGroup.add(pole);
            }
          }
        }
        group.add(pGroup);
      });
    }

    // 7. Controls (volume / tone / switch / jack)
    if (Array.isArray(spec.controls)) {
      spec.controls.forEach((c) => {
        const x = num(c.xMm, 0);
        const y = num(c.yMm, 0);
        const dia = Math.max(6, num(c.diameterMm, 18));
        const r = (dia / 2) * SCALE;
        const type = String(c.type || 'volume').toLowerCase();

        if (type === 'switch') {
          const baseGeo = new THREE.BoxGeometry(Math.max(16, dia * 1.2) * SCALE, Math.max(5, dia * 0.35) * SCALE, 3 * SCALE);
          const baseMesh = new THREE.Mesh(baseGeo, darkMetalMat);
          baseMesh.position.set(to3DX(x, dim), to3DY(y, dim), 1.5 * SCALE);
          const tipGeo = new THREE.CylinderGeometry(2.8 * SCALE, 2.2 * SCALE, 13 * SCALE, 12);
          tipGeo.rotateX(Math.PI / 2);
          const tipMesh = new THREE.Mesh(tipGeo, ivoryMat);
          tipMesh.position.set(to3DX(x, dim), to3DY(y, dim), 8 * SCALE);
          group.add(baseMesh, tipMesh);
        } else if (type === 'jack') {
          const ringGeo = new THREE.CylinderGeometry(r, r, 3 * SCALE, 16);
          ringGeo.rotateX(Math.PI / 2);
          const ringMesh = new THREE.Mesh(ringGeo, metalMat);
          ringMesh.position.set(to3DX(x, dim), to3DY(y, dim), 1.5 * SCALE);
          group.add(ringMesh);
        } else {
          const knobH = 14 * SCALE;
          const knobGeo = new THREE.CylinderGeometry(r * 0.88, r, knobH, 20);
          knobGeo.rotateX(Math.PI / 2);
          const knobMesh = new THREE.Mesh(knobGeo, type === 'volume' ? metalMat : darkMetalMat);
          knobMesh.position.set(to3DX(x, dim), to3DY(y, dim), knobH / 2);
          group.add(knobMesh);
        }
      });
    }

    // 8. Bridge (CONTRACT 3.5: widthMm = X-axis, heightMm = Y-axis)
    const bridgeZ = 10.5 * SCALE;
    let bridgeSpreadMm = 52.5;
    if (spec.bridge && typeof spec.bridge === 'object') {
      const b = spec.bridge;
      const bx = num(b.xMm, dim.bridgeSaddleX);
      const by = num(b.yMm, cy);
      const bw = Math.max(10, num(b.widthMm, 42));
      const bh = Math.max(30, num(b.heightMm, 74));
      const bType = String(b.type || '2-point-tremolo').toLowerCase();
      bridgeSpreadMm = Math.min(bh * 0.72, 54);

      if (bType === 'acoustic-saddle') {
        const baseGeo = new THREE.BoxGeometry(bw * SCALE, bh * SCALE, 8 * SCALE);
        const baseMesh = new THREE.Mesh(baseGeo, fretboardMat);
        baseMesh.position.set(to3DX(bx, dim), to3DY(by, dim), 4 * SCALE);
        const saddleGeo = new THREE.BoxGeometry(3.2 * SCALE, bridgeSpreadMm * 1.12 * SCALE, 4.5 * SCALE);
        const saddleMesh = new THREE.Mesh(saddleGeo, ivoryMat);
        saddleMesh.position.set(to3DX(dim.bridgeSaddleX, dim), to3DY(by, dim), 9.2 * SCALE);
        group.add(baseMesh, saddleMesh);
      } else if (bType === 'tune-o-matic') {
        const tomGeo = new THREE.BoxGeometry(Math.min(14, bw * 0.36) * SCALE, bh * SCALE, 10 * SCALE);
        const tomMesh = new THREE.Mesh(tomGeo, metalMat);
        tomMesh.position.set(to3DX(dim.bridgeSaddleX, dim), to3DY(by, dim), 5 * SCALE);
        const tailGeo = new THREE.BoxGeometry(Math.min(16, bw * 0.4) * SCALE, (bh - 6) * SCALE, 8.5 * SCALE);
        const tailMesh = new THREE.Mesh(tailGeo, metalMat);
        tailMesh.position.set(to3DX(dim.bridgeSaddleX + Math.max(20, bw * 0.58), dim), to3DY(by, dim), 4.25 * SCALE);
        group.add(tomMesh, tailMesh);
      } else {
        const plateGeo = new THREE.BoxGeometry(bw * SCALE, bh * SCALE, 4.2 * SCALE);
        const plateMesh = new THREE.Mesh(plateGeo, metalMat);
        plateMesh.position.set(to3DX(bx, dim), to3DY(by, dim), 2.1 * SCALE);
        group.add(plateMesh);

        const saddleW = Math.min(13, bw * 0.34) * SCALE;
        const saddleH = ((bridgeSpreadMm / 6) * 0.8) * SCALE;
        const saddleGeo = new THREE.BoxGeometry(saddleW, saddleH, 6.2 * SCALE);
        for (let s = 0; s < 6; s++) {
          const syMm = by - bridgeSpreadMm / 2 + (bridgeSpreadMm * s) / 5;
          const sm = new THREE.Mesh(saddleGeo, metalMat);
          sm.position.set(to3DX(dim.bridgeSaddleX, dim), to3DY(syMm, dim), 7.2 * SCALE);
          group.add(sm);
        }
      }
    }

    // 9. 6 Strings (Nut -> Bridge Saddle)
    const nutSpread = wNut * 0.80;
    const stringStartZ = fbTopZ + 3.0 * SCALE;
    const stringEndZ = bridgeZ;
    for (let s = 0; s < 6; s++) {
      const y1Mm = cy - nutSpread / 2 + (nutSpread * s) / 5;
      const y2Mm = cy - bridgeSpreadMm / 2 + (bridgeSpreadMm * s) / 5;
      const p1 = new THREE.Vector3(to3DX(dim.nutXMm, dim), to3DY(y1Mm, dim), stringStartZ);
      const p2 = new THREE.Vector3(to3DX(dim.bridgeSaddleX, dim), to3DY(y2Mm, dim), stringEndZ);
      const dir = new THREE.Vector3().subVectors(p2, p1);
      const len = dir.length();
      const radius = (0.35 + (5 - s) * 0.07) * SCALE;
      const strGeo = new THREE.CylinderGeometry(radius, radius, len, 6);
      const strMesh = new THREE.Mesh(strGeo, metalMat);
      strMesh.position.copy(p1).addScaledVector(dir, 0.5);
      strMesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
      group.add(strMesh);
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
        if (scene) {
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
      renderer.toneMappingExposure = 1.08;

      contextLostHandler = (ev) => {
        ev.preventDefault();
        if (!disposed) {
          renderFallback(hostEl, 'WebGL 그래픽 컨텍스트가 해제되었습니다. 탭을 다시 선택하거나 페이지를 새로고침해 주세요.');
        }
      };
      renderer.domElement.addEventListener('webglcontextlost', contextLostHandler, false);

      scene = new THREE.Scene();
      scene.background = new THREE.Color('#0B1326');

      // Subtle drafting reference grid on back plane
      const gridSize = isCompare ? 18 : 14;
      const grid = new THREE.GridHelper(gridSize, 24, 0x334155, 0x1e293b);
      grid.rotation.x = Math.PI / 2;
      grid.position.z = -1.2;
      scene.add(grid);

      // Balanced 3-point studio lighting
      const hemi = new THREE.HemisphereLight(0xf1f5f9, 0x1e293b, 0.95);
      scene.add(hemi);

      const keyLight = new THREE.DirectionalLight(0xffffff, 1.35);
      keyLight.position.set(5, 6, 10);
      scene.add(keyLight);

      const fillLight = new THREE.DirectionalLight(0x93c5fd, 0.55);
      fillLight.position.set(-7, -4, 6);
      scene.add(fillLight);

      const rimLight = new THREE.DirectionalLight(0xfde68a, 0.35);
      rimLight.position.set(0, 7, -6);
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

      // Compute bounding sphere to frame camera identically across guitar lengths
      const box = new THREE.Box3().setFromObject(modelRoot);
      const sphere = box.getBoundingSphere(new THREE.Sphere());
      const radius = Math.max(sphere.radius, 3.5);
      const center = sphere.center.clone();

      camera = new THREE.PerspectiveCamera(36, initW / initH, 0.05, 180);
      const dist = radius * 2.35;

      const presets = {
        iso: {
          pos: new THREE.Vector3(center.x + dist * 0.24, center.y - dist * 0.34, center.z + dist * 0.88),
          target: center.clone()
        },
        front: {
          pos: new THREE.Vector3(center.x, center.y, center.z + dist * 1.02),
          target: center.clone()
        },
        side: {
          pos: new THREE.Vector3(center.x, center.y - dist * 0.96, center.z + dist * 0.14),
          target: center.clone()
        }
      };

      controls = new OrbitControls(camera, renderer.domElement);
      controls.enableDamping = !(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
      controls.dampingFactor = 0.08;
      controls.enablePan = true;
      controls.minDistance = radius * 0.45;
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
