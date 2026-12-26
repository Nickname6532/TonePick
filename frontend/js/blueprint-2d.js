/* =====================================================================
   TonePick Parametric 2D SVG Blueprint Renderer (mm_top_down_v2)
   - Implements docs/CONTRACT.md Section 3.5 (blueprintSpec)
   - Coordinate system (right-handed standard orientation):
     X = 0 (body tail, left) .. totalLength (headstock tip, right)
     Y = 0 (top / bass Low-E / upper horn / 6-in-line tuners) ..
         bodyWidth (bottom / treble High-E / cutaway / knobs)
     Centerline Y = bodyWidth / 2
   - Backward-compatible: transparently normalizes legacy mm_top_down_v1
     specs via X' = totalLength - X so both v1 and v2 render cleanly.
   - Axis convention (confirmed CONTRACT 3.5):
     pickups[] & bridge: widthMm = X-axis (string direction),
                         heightMm = Y-axis (perpendicular to strings)
   - Classic script (zero build, zero dependencies)
   ===================================================================== */
(function () {
  'use strict';

  const INLAY_FRETS = [3, 5, 7, 9, 12, 15, 17, 19, 21, 24];
  const DOUBLE_INLAY_FRETS = new Set([12, 24]);
  const VALID_HEADSTOCK_STYLES = new Set([
    '6-in-line-stepped',
    '3+3-angled',
    '6-in-line-angled'
  ]);

  const ACCURACY_META = {
    official_exact: {
      label: '공식 실측 도면',
      badgeClass: 'tp-bp-acc-official'
    },
    image_estimated: {
      label: '공식 이미지 실측 추정',
      badgeClass: 'tp-bp-acc-estimated'
    },
    template_fallback: {
      label: '표준 쉐입 템플릿 참고',
      badgeClass: 'tp-bp-acc-template'
    }
  };

  function escapeHtml(val) {
    if (val === null || val === undefined) return '';
    return String(val)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function safeUrl(raw) {
    if (typeof raw !== 'string') return '';
    const trimmed = raw.trim();
    if (!trimmed) return '';
    try {
      const u = new URL(trimmed, location.href);
      if (u.protocol === 'https:' || u.protocol === 'http:') return u.href;
    } catch (e) {
      // ignore invalid URL
    }
    return '';
  }

  function safeSvgPath(d) {
    if (typeof d !== 'string') return '';
    return d.replace(/[^0-9eE.+\-,\sMmLlHhVvCcSsQqTtAaZz]/g, '').trim();
  }

  function num(v, fallback) {
    const n = Number(v);
    return Number.isFinite(n) ? n : fallback;
  }

  function fmtMm(v) {
    const n = Number(v);
    if (!Number.isFinite(n)) return '0';
    return Math.abs(n - Math.round(n)) < 0.05 ? String(Math.round(n)) : n.toFixed(1);
  }

  function isAcousticSpec(spec, guitar) {
    if (guitar && guitar.guitarType === 'acoustic') return true;
    if (spec && Array.isArray(spec.pickups) && spec.pickups.some((p) => String(p.type || '').toLowerCase() === 'soundhole')) {
      return true;
    }
    const thick = spec && spec.dimensionsMm ? num(spec.dimensionsMm.bodyThickness, 44.5) : 44.5;
    return thick >= 80;
  }

  const VALID_COORD_SPACES = new Set(['mm_top_down_v2', 'mm_top_down_v1']);
  const v2SpecCache = typeof WeakMap !== 'undefined' ? new WeakMap() : null;

  function fmtCoord(v) {
    if (!Number.isFinite(v)) return '0';
    const r = Math.round(v * 100) / 100;
    return Object.is(r, -0) ? '0' : String(r);
  }

  /**
   * Mirrors an SVG path horizontally across X' = totalLength - X.
   * Used exclusively to normalize legacy mm_top_down_v1 specs into mm_top_down_v2.
   */
  function mirrorSvgPathX(pathStr, totalLength) {
    if (typeof pathStr !== 'string' || !pathStr.trim()) return '';
    const tokens = parseSvgPathTokens(pathStr);
    const out = [];
    let i = 0;
    let cmd = '';
    let firstMove = true;

    function readNum() {
      return i < tokens.length && tokens[i].type === 'num' ? tokens[i++].value : NaN;
    }
    function hasNum() {
      return i < tokens.length && tokens[i].type === 'num';
    }

    while (i < tokens.length) {
      if (tokens[i].type === 'cmd') {
        cmd = tokens[i++].value;
        if (cmd === 'Z' || cmd === 'z') {
          out.push(cmd);
          cmd = '';
          continue;
        }
        out.push(cmd);
      } else if (!cmd) {
        i++;
        continue;
      }

      if (cmd === 'M' || cmd === 'm') {
        if (!hasNum()) { cmd = ''; continue; }
        const x = readNum();
        const y = readNum();
        if (!Number.isFinite(y)) break;
        const nx = (cmd === 'M' || firstMove) ? (totalLength - x) : -x;
        firstMove = false;
        out.push(fmtCoord(nx), fmtCoord(y));
        cmd = cmd === 'm' ? 'l' : 'L';
      } else if (cmd === 'L' || cmd === 'l' || cmd === 'T' || cmd === 't') {
        if (!hasNum()) { cmd = ''; continue; }
        const x = readNum();
        const y = readNum();
        if (!Number.isFinite(y)) break;
        const rel = cmd === 'l' || cmd === 't';
        out.push(fmtCoord(rel ? -x : totalLength - x), fmtCoord(y));
      } else if (cmd === 'H' || cmd === 'h') {
        if (!hasNum()) { cmd = ''; continue; }
        const x = readNum();
        if (!Number.isFinite(x)) break;
        out.push(fmtCoord(cmd === 'h' ? -x : totalLength - x));
      } else if (cmd === 'V' || cmd === 'v') {
        if (!hasNum()) { cmd = ''; continue; }
        const y = readNum();
        if (!Number.isFinite(y)) break;
        out.push(fmtCoord(y));
      } else if (cmd === 'C' || cmd === 'c') {
        if (!hasNum()) { cmd = ''; continue; }
        const x1 = readNum(), y1 = readNum(), x2 = readNum(), y2 = readNum(), x = readNum(), y = readNum();
        if (!Number.isFinite(y)) break;
        const rel = cmd === 'c';
        out.push(
          fmtCoord(rel ? -x1 : totalLength - x1), fmtCoord(y1),
          fmtCoord(rel ? -x2 : totalLength - x2), fmtCoord(y2),
          fmtCoord(rel ? -x : totalLength - x), fmtCoord(y)
        );
      } else if (cmd === 'S' || cmd === 's' || cmd === 'Q' || cmd === 'q') {
        if (!hasNum()) { cmd = ''; continue; }
        const x1 = readNum(), y1 = readNum(), x = readNum(), y = readNum();
        if (!Number.isFinite(y)) break;
        const rel = cmd === 's' || cmd === 'q';
        out.push(
          fmtCoord(rel ? -x1 : totalLength - x1), fmtCoord(y1),
          fmtCoord(rel ? -x : totalLength - x), fmtCoord(y)
        );
      } else if (cmd === 'A' || cmd === 'a') {
        if (!hasNum()) { cmd = ''; continue; }
        const rx = readNum(), ry = readNum(), rot = readNum(), largeArc = readNum(), sweep = readNum(), x = readNum(), y = readNum();
        if (!Number.isFinite(y)) break;
        const rel = cmd === 'a';
        out.push(
          fmtCoord(rx), fmtCoord(ry), fmtCoord(-rot),
          largeArc ? '1' : '0', sweep ? '0' : '1',
          fmtCoord(rel ? -x : totalLength - x), fmtCoord(y)
        );
      } else {
        cmd = '';
      }
    }
    return out.join(' ');
  }

  /**
   * Ensures any supported blueprintSpec (mm_top_down_v2 or legacy mm_top_down_v1)
   * is normalized into the right-handed mm_top_down_v2 coordinate space
   * (body left X=0, headstock right X=totalLength).
   */
  function normalizeSpecToV2(spec) {
    if (!spec || typeof spec !== 'object') return spec;
    const space = spec.coordinateSpace || spec.coordinateSystem || 'mm_top_down_v2';
    if (space === 'mm_top_down_v2') return spec;
    if (space !== 'mm_top_down_v1') return spec;
    if (v2SpecCache && v2SpecCache.has(spec)) return v2SpecCache.get(spec);

    const d = spec.dimensionsMm || {};
    const L = num(d.totalLength, 984);
    const bodyLength = num(d.bodyLength, Math.round(L * 0.46));
    const scaleLength = num(d.scaleLength, 648);
    const oldNutX = num(d.nutXMm, Math.max(120, Math.round(L - bodyLength - scaleLength * 0.72)));

    const normalized = {
      ...spec,
      coordinateSpace: 'mm_top_down_v2',
      _sourceCoordinateSpace: 'mm_top_down_v1',
      dimensionsMm: {
        ...d,
        nutXMm: Math.round((L - oldNutX) * 100) / 100
      },
      bodyContourSvgPath: mirrorSvgPathX(spec.bodyContourSvgPath, L),
      headstockContourSvgPath: mirrorSvgPathX(spec.headstockContourSvgPath, L),
      pickguardSvgPath: spec.pickguardSvgPath ? mirrorSvgPathX(spec.pickguardSvgPath, L) : spec.pickguardSvgPath,
      tuners: Array.isArray(spec.tuners)
        ? spec.tuners.map((t) => (t && Number.isFinite(Number(t.xMm))
          ? { ...t, xMm: Math.round((L - Number(t.xMm)) * 100) / 100 }
          : t))
        : spec.tuners,
      pickups: Array.isArray(spec.pickups)
        ? spec.pickups.map((p) => (p && typeof p === 'object'
          ? {
              ...p,
              xMm: Number.isFinite(Number(p.xMm)) ? Math.round((L - Number(p.xMm)) * 100) / 100 : p.xMm,
              tiltDeg: Number.isFinite(Number(p.tiltDeg)) ? -Number(p.tiltDeg) : p.tiltDeg
            }
          : p))
        : spec.pickups,
      controls: Array.isArray(spec.controls)
        ? spec.controls.map((c) => (c && Number.isFinite(Number(c.xMm))
          ? { ...c, xMm: Math.round((L - Number(c.xMm)) * 100) / 100 }
          : c))
        : spec.controls,
      bridge: spec.bridge && typeof spec.bridge === 'object'
        ? {
            ...spec.bridge,
            xMm: Number.isFinite(Number(spec.bridge.xMm))
              ? Math.round((L - Number(spec.bridge.xMm)) * 100) / 100
              : spec.bridge.xMm
          }
        : spec.bridge
    };

    if (v2SpecCache) v2SpecCache.set(spec, normalized);
    return normalized;
  }

  function hasValidSpec(guitar) {
    if (!guitar || typeof guitar !== 'object') return false;
    const spec = guitar.blueprintSpec;
    if (!spec || typeof spec !== 'object') return false;
    const space = spec.coordinateSpace || spec.coordinateSystem || 'mm_top_down_v2';
    if (!VALID_COORD_SPACES.has(space)) return false;
    const dim = spec.dimensionsMm;
    if (!dim || typeof dim !== 'object') return false;
    return num(dim.totalLength, 0) > 100 &&
      num(dim.bodyWidth, 0) > 80 &&
      num(dim.scaleLength, 0) > 200;
  }

  /**
   * 12th-root equal temperament fret distance from nut:
   * d_n = L - L / 2^(n / 12)
   */
  function fretDistanceMm(scaleLength, fretNumber) {
    return scaleLength - scaleLength / Math.pow(2, fretNumber / 12);
  }

  function getDimensions(rawSpec, guitar) {
    const spec = normalizeSpecToV2(rawSpec);
    const d = (spec && spec.dimensionsMm) || {};
    const totalLength = num(d.totalLength, 984);
    const bodyWidth = num(d.bodyWidth, 325);
    const bodyLength = num(d.bodyLength, Math.round(totalLength * 0.46));
    const bodyThickness = num(d.bodyThickness, 44.5);
    const scaleLength = num(d.scaleLength, 648);
    // mm_top_down_v2: body on left (X=0), headstock on right (X=totalLength)
    const nutXMm = num(d.nutXMm, Math.max(scaleLength + 40, totalLength - 175));
    const nutWidth = num(d.nutWidth, 42.8);
    const neckWidth12f = num(d.neckWidth12f, nutWidth + 9.6);
    const frets = Math.max(12, Math.min(30, Math.round(num(d.frets, 22))));
    const bridgeSaddleX = nutXMm - scaleLength;
    const acoustic = isAcousticSpec(spec, guitar);
    const rawJoint = num(d.neckJointFret, 0);
    const defaultJoint = acoustic ? 14 : (frets >= 24 || bodyThickness <= 38 ? 19 : 16);
    const neckJointFret = rawJoint >= 10 && rawJoint <= frets
      ? Math.round(rawJoint)
      : Math.min(frets, defaultJoint);
    const neckJointXMm = nutXMm - fretDistanceMm(scaleLength, neckJointFret);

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
      neckJointXMm,
      bridgeSaddleX,
      centerY: bodyWidth / 2
    };
  }

  function neckWidthAtDist(dim, distFromNut) {
    const halfScale = dim.scaleLength / 2;
    const slope = (dim.neckWidth12f - dim.nutWidth) / (halfScale || 324);
    return Math.max(20, dim.nutWidth + slope * distFromNut);
  }

  /* ---- Lightweight SVG Path Sampler (mm_top_down_v1) ---- */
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

  function sampleSvgPathPoints(pathStr, samplesPerCurve) {
    if (typeof pathStr !== 'string' || !pathStr.trim()) return [];
    const steps = Math.max(4, samplesPerCurve || 12);
    const tokens = parseSvgPathTokens(pathStr);
    const pts = [];
    let i = 0;
    let cmd = '';
    let prevCmd = '';
    let cx = 0;
    let cy = 0;
    let startX = 0;
    let startY = 0;
    let lastCtrlX = 0;
    let lastCtrlY = 0;

    function readNum() {
      return i < tokens.length && tokens[i].type === 'num' ? tokens[i++].value : NaN;
    }
    function hasNum() {
      return i < tokens.length && tokens[i].type === 'num';
    }

    while (i < tokens.length) {
      if (tokens[i].type === 'cmd') {
        cmd = tokens[i++].value;
      } else if (!cmd) {
        i++;
        continue;
      }

      if (cmd === 'Z' || cmd === 'z') {
        if (pts.length && (Math.abs(cx - startX) > 1e-4 || Math.abs(cy - startY) > 1e-4)) {
          pts.push([startX, startY]);
        }
        cx = startX;
        cy = startY;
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
        pts.push([nx, ny]);
        cx = startX = nx;
        cy = startY = ny;
        prevCmd = cmd;
        cmd = cmd === 'm' ? 'l' : 'L';
        continue;
      }

      if (cmd === 'L' || cmd === 'l') {
        if (!hasNum()) { cmd = ''; continue; }
        const x = readNum();
        const y = readNum();
        if (!Number.isFinite(y)) break;
        const nx = cmd === 'l' ? cx + x : x;
        const ny = cmd === 'l' ? cy + y : y;
        pts.push([nx, ny]);
        cx = nx;
        cy = ny;
        prevCmd = cmd;
      } else if (cmd === 'H' || cmd === 'h') {
        if (!hasNum()) { cmd = ''; continue; }
        const x = readNum();
        if (!Number.isFinite(x)) break;
        const nx = cmd === 'h' ? cx + x : x;
        pts.push([nx, cy]);
        cx = nx;
        prevCmd = cmd;
      } else if (cmd === 'V' || cmd === 'v') {
        if (!hasNum()) { cmd = ''; continue; }
        const y = readNum();
        if (!Number.isFinite(y)) break;
        const ny = cmd === 'v' ? cy + y : y;
        pts.push([cx, ny]);
        cy = ny;
        prevCmd = cmd;
      } else if (cmd === 'C' || cmd === 'c' || cmd === 'S' || cmd === 's') {
        if (!hasNum()) { cmd = ''; continue; }
        const rel = cmd === 'c' || cmd === 's';
        let ax1, ay1;
        if (cmd === 'C' || cmd === 'c') {
          const x1 = readNum();
          const y1 = readNum();
          ax1 = rel ? cx + x1 : x1;
          ay1 = rel ? cy + y1 : y1;
        } else {
          const isCubicPrev = 'CcSs'.includes(prevCmd);
          ax1 = isCubicPrev ? 2 * cx - lastCtrlX : cx;
          ay1 = isCubicPrev ? 2 * cy - lastCtrlY : cy;
        }
        const x2 = readNum();
        const y2 = readNum();
        const x = readNum();
        const y = readNum();
        if (!Number.isFinite(y)) break;
        const ax2 = rel ? cx + x2 : x2;
        const ay2 = rel ? cy + y2 : y2;
        const ax = rel ? cx + x : x;
        const ay = rel ? cy + y : y;
        for (let k = 1; k <= steps; k++) {
          const t = k / steps;
          const u = 1 - t;
          const px = u * u * u * cx + 3 * u * u * t * ax1 + 3 * u * t * t * ax2 + t * t * t * ax;
          const py = u * u * u * cy + 3 * u * u * t * ay1 + 3 * u * t * t * ay2 + t * t * t * ay;
          pts.push([px, py]);
        }
        lastCtrlX = ax2;
        lastCtrlY = ay2;
        cx = ax;
        cy = ay;
        prevCmd = cmd;
      } else if (cmd === 'Q' || cmd === 'q' || cmd === 'T' || cmd === 't') {
        if (!hasNum()) { cmd = ''; continue; }
        const rel = cmd === 'q' || cmd === 't';
        let ax1, ay1;
        if (cmd === 'Q' || cmd === 'q') {
          const x1 = readNum();
          const y1 = readNum();
          ax1 = rel ? cx + x1 : x1;
          ay1 = rel ? cy + y1 : y1;
        } else {
          const isQuadPrev = 'QqTt'.includes(prevCmd);
          ax1 = isQuadPrev ? 2 * cx - lastCtrlX : cx;
          ay1 = isQuadPrev ? 2 * cy - lastCtrlY : cy;
        }
        const x = readNum();
        const y = readNum();
        if (!Number.isFinite(y)) break;
        const ax = rel ? cx + x : x;
        const ay = rel ? cy + y : y;
        for (let k = 1; k <= steps; k++) {
          const t = k / steps;
          const u = 1 - t;
          const px = u * u * cx + 2 * u * t * ax1 + t * t * ax;
          const py = u * u * cy + 2 * u * t * ay1 + t * t * ay;
          pts.push([px, py]);
        }
        lastCtrlX = ax1;
        lastCtrlY = ay1;
        cx = ax;
        cy = ay;
        prevCmd = cmd;
      } else if (cmd === 'A' || cmd === 'a') {
        if (!hasNum()) { cmd = ''; continue; }
        readNum(); readNum(); readNum(); readNum(); readNum();
        const x = readNum();
        const y = readNum();
        if (!Number.isFinite(y)) break;
        const ax = cmd === 'a' ? cx + x : x;
        const ay = cmd === 'a' ? cy + y : y;
        pts.push([ax, ay]);
        cx = ax;
        cy = ay;
        prevCmd = cmd;
      } else {
        cmd = '';
      }
    }
    return pts;
  }

  function getContourYBoundsAtX(pts, targetX) {
    if (!pts || pts.length < 2) return null;
    let minY = Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < pts.length; i++) {
      const p1 = pts[i];
      const p2 = pts[(i + 1) % pts.length];
      const x1 = p1[0];
      const x2 = p2[0];
      if ((x1 <= targetX && x2 >= targetX) || (x2 <= targetX && x1 >= targetX)) {
        const dx = x2 - x1;
        if (Math.abs(dx) < 1e-6) {
          minY = Math.min(minY, p1[1], p2[1]);
          maxY = Math.max(maxY, p1[1], p2[1]);
        } else {
          const t = (targetX - x1) / dx;
          if (t >= -1e-4 && t <= 1 + 1e-4) {
            const iy = p1[1] + t * (p2[1] - p1[1]);
            if (iy < minY) minY = iy;
            if (iy > maxY) maxY = iy;
          }
        }
      }
    }
    if (!Number.isFinite(minY) || !Number.isFinite(maxY)) return null;
    return { minY, maxY };
  }

  function getPointsBBox(pts) {
    if (!pts || !pts.length) return null;
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < pts.length; i++) {
      const x = pts[i][0];
      const y = pts[i][1];
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    return { minX, maxX, minY, maxY };
  }

  function pointInPolygon2D(px, py, polyPts) {
    if (!polyPts || polyPts.length < 3) return false;
    let inside = false;
    for (let i = 0, j = polyPts.length - 1; i < polyPts.length; j = i++) {
      const xi = polyPts[i][0], yi = polyPts[i][1];
      const xj = polyPts[j][0], yj = polyPts[j][1];
      const intersect = ((yi > py) !== (yj > py)) &&
        (px < ((xj - xi) * (py - yi)) / ((yj - yi) || 1e-12) + xi);
      if (intersect) inside = !inside;
    }
    return inside;
  }

  function polygonSignedArea2D(polyPts) {
    if (!polyPts || polyPts.length < 3) return 0;
    let area = 0;
    for (let i = 0; i < polyPts.length; i++) {
      const a = polyPts[i];
      const b = polyPts[(i + 1) % polyPts.length];
      area += a[0] * b[1] - b[0] * a[1];
    }
    return area * 0.5;
  }

  function isFloydRoseGuitar(spec, guitar) {
    const raw = `${(spec && spec.bridge && spec.bridge.type) || ''} ${(guitar && guitar.bridgeType) || ''} ${(guitar && guitar.bridge) || ''}`;
    return /(floyd|double[- ]?locking|edge[- ]?pro|fr-?ii|kahler)/i.test(raw);
  }

  function resolveBridgeKind(spec, guitar) {
    if (isAcousticSpec(spec, guitar)) return 'acoustic-saddle';
    const bType = String((spec && spec.bridge && spec.bridge.type) || '').toLowerCase();
    const bridgeMeta = `${bType} ${(guitar && guitar.bridgeType) || ''} ${(guitar && guitar.bridge) || ''}`;
    const modelMeta = `${(guitar && guitar.bodyShape) || ''} ${(guitar && guitar.model) || ''}`;
    if (bType === 'acoustic-saddle') return 'acoustic-saddle';
    if (isFloydRoseGuitar(spec, guitar)) return 'floyd-rose';
    if (bType.includes('jazzmaster') || /jazzmaster|floating\s*tremolo/i.test(`${bridgeMeta} ${modelMeta}`)) {
      return 'jazzmaster-tremolo';
    }
    if (bType === 'tune-o-matic' || /tune-?o-?matic|stopbar|gotoh\s*locking/i.test(bridgeMeta)) {
      return 'tune-o-matic';
    }
    if (bType === 'tele-ashtray' || /tele/i.test(`${bridgeMeta} ${modelMeta}`)) {
      return 'tele-ashtray';
    }
    return 'strat-tremolo';
  }

  function isBoltOnGuitar(guitar, headStyle, isAcoustic) {
    if (isAcoustic) return false;
    const joint = String((guitar && (guitar.neckJoint || guitar.construction)) || '').toLowerCase();
    if (joint) {
      if (/bolt/i.test(joint)) return true;
      if (/(set|thru|through|neck-through)/i.test(joint)) return false;
    }
    const brand = String((guitar && guitar.brand) || '');
    const model = String((guitar && guitar.model) || '');
    const shape = String((guitar && guitar.bodyShape) || '');
    const full = `${brand} ${model} ${shape}`;

    // Explicit set-neck / neck-through families
    if (/(gibson|epiphone|gretsch|rickenbacker|guild|martin|taylor|lowden|orangewood|cort)/i.test(brand)) {
      return false;
    }
    if (/(semi-hollow|hollow|les paul|sg\b|eclipse|ec-?1000|horizon\s*fr|american\s*series\s*rhoads)/i.test(full)) {
      return false;
    }
    if (/prs/i.test(brand)) {
      return /silver\s*sky/i.test(model);
    }
    // Classic bolt-on families
    if (/(fender|squier|ibanez|yamaha|pacifica|charvel|sire|hex|bacchus|g&l|suhr|music\s*man|dinky|king\s*v|strat|tele|jazzmaster)/i.test(full)) {
      return true;
    }
    return headStyle !== '3+3-angled';
  }

  function resolveKnobStyle(guitar, headStyle, isTele) {
    const full = `${(guitar && guitar.brand) || ''} ${(guitar && guitar.model) || ''} ${(guitar && guitar.bodyShape) || ''}`;
    if (isTele) return 'knurled-dome';
    if (/silver\s*sky/i.test(full)) return 'bell';
    if (/(gibson|epiphone|les paul|sg\b|eclipse|ec-?1000|prs|custom\s*24|semi-hollow)/i.test(full) || headStyle === '3+3-angled') {
      return 'top-hat';
    }
    if (/(jackson|esp|ltd|ibanez|charvel|yamaha|pacifica|rhoads|king\s*v|dinky|horizon)/i.test(full)) {
      return 'knurled-dome';
    }
    return 'bell';
  }

  function computePickguardScrewPositions(pgPtsMm, spec, dim, isCarvedTop, isAcoustic) {
    if (isAcoustic || !Array.isArray(pgPtsMm) || pgPtsMm.length < 8) return [];
    const cy = dim.centerY;
    const signedArea = polygonSignedArea2D(pgPtsMm);
    // In SVG (+X right, +Y down), positive signed area is CW; inward normal of (dx, dy) is (-dy, dx) for area > 0
    const inwardSign = signedArea >= 0 ? 1 : -1;

    let perim = 0;
    for (let k = 0; k < pgPtsMm.length; k++) {
      const p0 = pgPtsMm[k];
      const p1 = pgPtsMm[(k + 1) % pgPtsMm.length];
      perim += Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
    }
    if (perim < 30) return [];

    const positions = [];
    const minSpacing = isCarvedTop ? 50 : 42;

    function isClear(sx, sy) {
      if (!pointInPolygon2D(sx, sy, pgPtsMm)) return false;
      if (Array.isArray(spec.pickups)) {
        for (let pi = 0; pi < spec.pickups.length; pi++) {
          const pk = spec.pickups[pi];
          if (Math.abs(sx - num(pk.xMm, 0)) < num(pk.widthMm, 20) * 0.68 + 4.5 &&
              Math.abs(sy - num(pk.yMm, 0)) < num(pk.heightMm, 80) * 0.56 + 4.5) {
            return false;
          }
        }
      }
      if (Array.isArray(spec.controls)) {
        for (let ci = 0; ci < spec.controls.length; ci++) {
          const ctrl = spec.controls[ci];
          const minR = ctrl.type === 'switch' ? 18 : num(ctrl.diameterMm, 20) * 0.68 + 6;
          if (Math.hypot(sx - num(ctrl.xMm, 0), sy - num(ctrl.yMm, 0)) < minR) {
            return false;
          }
        }
      }
      if (spec.bridge) {
        if (Math.abs(sx - num(spec.bridge.xMm, 0)) < num(spec.bridge.widthMm, 42) * 0.62 + 5 &&
            Math.abs(sy - num(spec.bridge.yMm, 0)) < num(spec.bridge.heightMm, 74) * 0.56 + 5) {
          return false;
        }
      }
      if (sx > dim.neckJointXMm - 48 && Math.abs(sy - cy) < dim.neckWidth12f * 0.64) {
        return false;
      }
      for (let m = 0; m < positions.length; m++) {
        if (Math.hypot(sx - positions[m][0], sy - positions[m][1]) < minSpacing) return false;
      }
      return true;
    }

    if (isCarvedTop) {
      // Les Paul floating pickguard: 1 upper-neck mounting screw near max-X + 1 bracket screw near max-Y treble edge
      let neckTip = null;
      let trebleEdge = null;
      for (let k = 0; k < pgPtsMm.length; k++) {
        const pt = pgPtsMm[k];
        if (!neckTip || pt[0] > neckTip[0]) neckTip = pt;
        if (!trebleEdge || pt[1] > trebleEdge[1]) trebleEdge = pt;
      }
      if (neckTip) {
        const sx = neckTip[0] - 8.5;
        const sy = neckTip[1] + 2.5;
        if (pointInPolygon2D(sx, sy, pgPtsMm)) positions.push([sx, sy]);
      }
      if (trebleEdge) {
        const sx = trebleEdge[0] + 2.0;
        const sy = trebleEdge[1] - 6.5;
        if (pointInPolygon2D(sx, sy, pgPtsMm)) positions.push([sx, sy]);
      }
      return positions;
    }

    const targetCount = Math.max(8, Math.min(13, Math.round(perim / 62)));
    const stepDist = perim / targetCount;
    let accum = stepDist * 0.35;

    for (let k = 0; k < pgPtsMm.length; k++) {
      const p0 = pgPtsMm[k];
      const p1 = pgPtsMm[(k + 1) % pgPtsMm.length];
      const dx = p1[0] - p0[0];
      const dy = p1[1] - p0[1];
      const segLen = Math.hypot(dx, dy);
      if (segLen < 1e-4) continue;

      const nx = (-dy / segLen) * inwardSign;
      const ny = (dx / segLen) * inwardSign;

      while (accum <= segLen) {
        const frac = accum / segLen;
        const px = p0[0] + dx * frac;
        const py = p0[1] + dy * frac;
        const sx = px + nx * 4.4;
        const sy = py + ny * 4.4;
        if (isClear(sx, sy)) {
          positions.push([sx, sy]);
        }
        accum += stepDist;
      }
      accum -= segLen;
    }
    return positions;
  }

  function inferHeadstockStyle(rawSpec, guitar) {
    const spec = normalizeSpecToV2(rawSpec);
    const raw = spec && typeof spec.headstockStyle === 'string' ? spec.headstockStyle.trim() : '';
    if (VALID_HEADSTOCK_STYLES.has(raw)) return raw;

    const dim = getDimensions(spec, guitar);
    if (isAcousticSpec(spec, guitar)) return '3+3-angled';

    const brandModel = `${(guitar && guitar.brand) || ''} ${(guitar && guitar.model) || ''}`;
    if (/(gibson|epiphone|prs|paul reed|martin|taylor|cort|gretsch|rickenbacker|guild|takamine)/i.test(brandModel)) {
      return '3+3-angled';
    }
    if (/(ibanez|jackson|esp|ltd|schecter|charvel|suhr|kiesel|solar)/i.test(brandModel)) {
      return '6-in-line-angled';
    }
    if (/(fender|squier|g&l)/i.test(brandModel)) {
      return '6-in-line-stepped';
    }

    const headPts = sampleSvgPathPoints(spec && spec.headstockContourSvgPath, 8);
    if (headPts.length >= 6) {
      const midX = dim.nutXMm + (dim.totalLength - dim.nutXMm) * 0.45;
      const bounds = getContourYBoundsAtX(headPts, midX);
      if (bounds) {
        const topExt = dim.centerY - bounds.minY;
        const botExt = bounds.maxY - dim.centerY;
        if (Math.abs(topExt - botExt) < 9 && topExt > 18 && botExt > 18) {
          return '3+3-angled';
        }
      }
    }
    return '6-in-line-stepped';
  }

  /**
   * Resolves 6 tuners in mm_top_down_v2 coordinates (headstock on right, +X).
   * Uses explicit spec.tuners[] first; otherwise derives anatomically accurate
   * positions inside headstockContourSvgPath based on headstockStyle.
   */
  function resolveTuners(rawSpec, dim, guitar) {
    const spec = normalizeSpecToV2(rawSpec);
    const style = inferHeadstockStyle(spec, guitar);
    const headPts = sampleSvgPathPoints(spec && spec.headstockContourSvgPath, 12);
    const bbox = getPointsBBox(headPts);
    const cy = dim.centerY;

    function attachEdge(t) {
      const bounds = getContourYBoundsAtX(headPts, t.xMm);
      const fallbackEdge = t.side === 'bottom' ? t.yMm + 13 : t.yMm - 13;
      const edgeY = bounds
        ? (t.side === 'bottom' ? bounds.maxY : bounds.minY)
        : fallbackEdge;
      return {
        xMm: t.xMm,
        yMm: t.yMm,
        side: t.side,
        diameterMm: t.diameterMm,
        edgeY
      };
    }

    if (spec && Array.isArray(spec.tuners) && spec.tuners.length > 0) {
      return spec.tuners
        .filter((t) => t && Number.isFinite(Number(t.xMm)) && Number.isFinite(Number(t.yMm)))
        .map((t) => {
          const xMm = Number(t.xMm);
          const yMm = Number(t.yMm);
          const rawSide = String(t.side || '').toLowerCase();
          const side = rawSide === 'top' || rawSide === 'bottom'
            ? rawSide
            : (yMm <= cy ? 'top' : 'bottom');
          const diameterMm = Math.max(8, Math.min(20, num(t.diameterMm, 14)));
          return attachEdge({ xMm, yMm, side, diameterMm });
        });
    }

    const maxX = bbox ? bbox.maxX : dim.totalLength;
    const tuners = [];

    if (style === '3+3-angled') {
      const xStart = dim.nutXMm + 44;
      const xEnd = Math.min(maxX - 26, dim.nutXMm + 126);
      const xs = [xStart, (xStart + xEnd) / 2, xEnd];
      for (let i = 0; i < xs.length; i++) {
        const x = xs[i];
        const b = getContourYBoundsAtX(headPts, x);
        const topEdge = b ? b.minY : cy - 38;
        const botEdge = b ? b.maxY : cy + 38;
        const topY = Math.min(cy - 13, topEdge + 13.5);
        const botY = Math.max(cy + 13, botEdge - 13.5);
        tuners.push(attachEdge({ xMm: x, yMm: topY, side: 'top', diameterMm: 14 }));
        tuners.push(attachEdge({ xMm: x, yMm: botY, side: 'bottom', diameterMm: 14 }));
      }
      return tuners;
    }

    // 6-in-line (stepped or angled): 6 posts along a clean straight line near upper edge (+X)
    const xStart = dim.nutXMm + 34;
    const xEnd = Math.min(maxX - 24, dim.nutXMm + 144);
    const bStart = getContourYBoundsAtX(headPts, xStart);
    const bEnd = getContourYBoundsAtX(headPts, xEnd);
    const yStart = (bStart ? bStart.minY : cy - 35) + 12.5;
    const yEnd = (bEnd ? bEnd.minY : cy - 41) + 12.5;

    for (let k = 0; k < 6; k++) {
      const t = k / 5;
      const x = xStart + (xEnd - xStart) * t;
      let y = yStart + (yEnd - yStart) * t;
      const bk = getContourYBoundsAtX(headPts, x);
      if (bk) {
        y = Math.max(bk.minY + 10.5, Math.min(bk.maxY - 12, y));
      }
      tuners.push(attachEdge({ xMm: x, yMm: y, side: 'top', diameterMm: 14 }));
    }
    return tuners;
  }

  /**
   * Maps string indices 0 (Low E, top) .. 5 (High E, bottom) to their
   * corresponding tuning post without string crossing in mm_top_down_v2
   * (smallest xMm is closest to nut, largest xMm is furthest toward headstock tip).
   */
  function mapStringsToTuners(tuners, style) {
    if (!Array.isArray(tuners) || !tuners.length) return [];
    const tops = tuners.filter((t) => t.side === 'top').slice();
    const bots = tuners.filter((t) => t.side === 'bottom').slice();

    if (tops.length === 3 && bots.length === 3) {
      // 3+3 (v2): Low E (0) -> nearest top (smallest xMm), D (2) -> furthest top (largest xMm);
      //           G (3) -> furthest bottom (largest xMm), High E (5) -> nearest bottom (smallest xMm).
      tops.sort((a, b) => a.xMm - b.xMm);
      bots.sort((a, b) => b.xMm - a.xMm);
      return tops.concat(bots);
    }

    if (tuners.length === 6) {
      const sorted = tuners.slice();
      if (bots.length > tops.length) {
        // Reverse 6-in-line (bottom edge): Low E -> furthest, High E -> nearest
        sorted.sort((a, b) => b.xMm - a.xMm);
      } else {
        // Standard 6-in-line (top edge): Low E (0) -> closest to nut (smallest xMm)
        sorted.sort((a, b) => a.xMm - b.xMm);
      }
      return sorted;
    }

    // Generic fallback for non-6-tuner arrays
    const ordered = tuners.slice().sort((a, b) => {
      if (style === '3+3-angled' && a.side !== b.side) {
        return a.side === 'top' ? -1 : 1;
      }
      return a.xMm - b.xMm;
    });
    const out = [];
    for (let s = 0; s < 6; s++) {
      out.push(ordered[Math.min(ordered.length - 1, Math.floor((s * ordered.length) / 6))]);
    }
    return out;
  }

  function getAccuracyInfo(spec) {
    const raw = spec && typeof spec.accuracySource === 'string' ? spec.accuracySource.trim() : '';
    const meta = ACCURACY_META[raw] || ACCURACY_META.template_fallback;
    const conf = spec && Number.isFinite(Number(spec.confidence))
      ? Math.max(0, Math.min(1, Number(spec.confidence)))
      : null;
    return {
      code: raw || 'template_fallback',
      label: meta.label,
      badgeClass: meta.badgeClass,
      confidencePct: conf !== null ? Math.round(conf * 100) : null
    };
  }

  function getAnchorXMm(guitar, alignMode) {
    if (hasValidSpec(guitar)) {
      const dim = getDimensions(guitar.blueprintSpec, guitar);
      if (alignMode === 'nut') return dim.nutXMm;
      if (alignMode === 'bridge') return dim.bridgeSaddleX;
      return dim.totalLength / 2;
    }
    // Non-spec fallback aligned to mm_top_down_v2 (body left, headstock right)
    const len = num(guitar && guitar.lengthMm, 984);
    if (alignMode === 'nut') return len - 175;
    if (alignMode === 'bridge') return 145;
    return len / 2;
  }

  function getCanvasDimsMm(guitar) {
    if (hasValidSpec(guitar)) {
      const dim = getDimensions(guitar.blueprintSpec, guitar);
      return {
        lengthMm: dim.totalLength,
        widthMm: dim.bodyWidth,
        scaleMm: dim.scaleLength,
        nutXMm: dim.nutXMm,
        bridgeXMm: dim.bridgeSaddleX
      };
    }
    const len = num(guitar && guitar.lengthMm, 984);
    const wid = num(guitar && guitar.widthMm, 325);
    const scale = num(guitar && guitar.scaleMm, 648);
    return {
      lengthMm: len,
      widthMm: wid,
      scaleMm: scale,
      nutXMm: len - 175,
      bridgeXMm: 145
    };
  }

  function buildPickupSvg(p, palette) {
    const x = num(p.xMm, 0);
    const y = num(p.yMm, 0);
    // CONTRACT 3.5 confirmed axis convention:
    // widthMm = X-axis (string direction), heightMm = Y-axis (perpendicular to strings)
    const w = Math.max(4, num(p.widthMm, 18));
    const h = Math.max(10, num(p.heightMm, 84));
    const tilt = num(p.tiltDeg, 0);
    const type = String(p.type || 'single').toLowerCase();
    const transform = tilt ? ` transform="rotate(${tilt.toFixed(2)} ${x.toFixed(2)} ${y.toFixed(2)})"` : '';

    if (type === 'soundhole') {
      const rx = w / 2;
      const ry = h / 2;
      const rOuter = Math.max(rx, ry);
      return `
        <g class="tp-svg-pickup tp-svg-soundhole" data-slot="${escapeHtml(p.slot || 'soundhole')}"${transform}>
          <ellipse cx="${x.toFixed(2)}" cy="${y.toFixed(2)}" rx="${rx.toFixed(2)}" ry="${ry.toFixed(2)}"
            fill="${palette.holeFill}" stroke="${palette.stroke}" stroke-width="1.65" />
          <ellipse cx="${x.toFixed(2)}" cy="${y.toFixed(2)}" rx="${(rx + 4.2).toFixed(2)}" ry="${(ry + 4.2).toFixed(2)}"
            fill="none" stroke="${palette.mutedStroke}" stroke-width="0.95" />
          <ellipse cx="${x.toFixed(2)}" cy="${y.toFixed(2)}" rx="${(rx + 7.2).toFixed(2)}" ry="${(ry + 7.2).toFixed(2)}"
            fill="none" stroke="${palette.accentStroke}" stroke-width="1.05" stroke-dasharray="3 2" />
          <ellipse cx="${x.toFixed(2)}" cy="${y.toFixed(2)}" rx="${(rx + 10.5).toFixed(2)}" ry="${(ry + 10.5).toFixed(2)}"
            fill="none" stroke="${palette.subtleStroke}" stroke-width="0.85" />
          <line x1="${(x - rOuter - 13).toFixed(2)}" y1="${y.toFixed(2)}" x2="${(x + rOuter + 13).toFixed(2)}" y2="${y.toFixed(2)}"
            stroke="${palette.subtleStroke}" stroke-width="0.55" stroke-dasharray="4 3" />
          <line x1="${x.toFixed(2)}" y1="${(y - rOuter - 13).toFixed(2)}" x2="${x.toFixed(2)}" y2="${(y + rOuter + 13).toFixed(2)}"
            stroke="${palette.subtleStroke}" stroke-width="0.55" stroke-dasharray="4 3" />
        </g>`;
    }

    const left = x - w / 2;
    const top = y - h / 2;
    const rxCorner = type === 'single' ? Math.min(w / 2, 7.5) : (type === 'p90' ? 5 : 3.5);
    const poleSpan = Math.min(h * 0.66, 52);
    const poleCols = type === 'humbucker' ? [x - w * 0.22, x + w * 0.22] : [x];
    const poleRadius = type === 'humbucker' ? 1.85 : 2.0;

    let poles = '';
    for (let c = 0; c < poleCols.length; c++) {
      for (let i = 0; i < 6; i++) {
        const py = y - poleSpan / 2 + (poleSpan * i) / 5;
        poles += `<circle cx="${poleCols[c].toFixed(2)}" cy="${py.toFixed(2)}" r="${poleRadius}" fill="none" stroke="${palette.accentStroke}" stroke-width="0.9" />`;
      }
    }

    const bezel = type === 'humbucker'
      ? `<rect x="${(left - 3.8).toFixed(2)}" y="${(top - 5.2).toFixed(2)}" width="${(w + 7.6).toFixed(2)}" height="${(h + 10.4).toFixed(2)}" rx="2.5" fill="none" stroke="${palette.mutedStroke}" stroke-width="0.95" />
         <circle cx="${(left - 1.6).toFixed(2)}" cy="${(top - 3.0).toFixed(2)}" r="1.25" fill="none" stroke="${palette.mutedStroke}" stroke-width="0.7" />
         <circle cx="${(left + w + 1.6).toFixed(2)}" cy="${(top - 3.0).toFixed(2)}" r="1.25" fill="none" stroke="${palette.mutedStroke}" stroke-width="0.7" />
         <circle cx="${(left - 1.6).toFixed(2)}" cy="${(top + h + 3.0).toFixed(2)}" r="1.25" fill="none" stroke="${palette.mutedStroke}" stroke-width="0.7" />
         <circle cx="${(left + w + 1.6).toFixed(2)}" cy="${(top + h + 3.0).toFixed(2)}" r="1.25" fill="none" stroke="${palette.mutedStroke}" stroke-width="0.7" />
         <circle cx="${x.toFixed(2)}" cy="${(top - 2.6).toFixed(2)}" r="1.45" fill="${palette.inlayFill}" stroke="${palette.accentStroke}" stroke-width="0.7" />
         <circle cx="${x.toFixed(2)}" cy="${(top + h + 2.6).toFixed(2)}" r="1.45" fill="${palette.inlayFill}" stroke="${palette.accentStroke}" stroke-width="0.7" />`
      : `<circle cx="${x.toFixed(2)}" cy="${(top + 3.8).toFixed(2)}" r="1.35" fill="none" stroke="${palette.mutedStroke}" stroke-width="0.75" />
         <circle cx="${x.toFixed(2)}" cy="${(top + h - 3.8).toFixed(2)}" r="1.35" fill="none" stroke="${palette.mutedStroke}" stroke-width="0.75" />`;
    const midDivider = type === 'humbucker'
      ? `<line x1="${x.toFixed(2)}" y1="${(top + 2).toFixed(2)}" x2="${x.toFixed(2)}" y2="${(top + h - 2).toFixed(2)}" stroke="${palette.mutedStroke}" stroke-width="0.9" />`
      : '';

    return `
      <g class="tp-svg-pickup" data-slot="${escapeHtml(p.slot || '')}" data-type="${escapeHtml(type)}"${transform}>
        ${bezel}
        <rect x="${left.toFixed(2)}" y="${top.toFixed(2)}" width="${w.toFixed(2)}" height="${h.toFixed(2)}" rx="${rxCorner.toFixed(2)}"
          fill="${palette.partFill}" stroke="${palette.stroke}" stroke-width="1.35" />
        ${midDivider}
        ${poles}
      </g>`;
  }

  function buildControlSvg(c, palette, showLabels, ctx) {
    ctx = ctx || {};
    const x = num(c.xMm, 0);
    const y = num(c.yMm, 0);
    const dia = Math.max(6, num(c.diameterMm, 18));
    const r = dia / 2;
    const type = String(c.type || 'volume').toLowerCase();
    const knobStyle = ctx.knobStyle || 'bell';
    const headStyle = ctx.headStyle || '6-in-line-stepped';
    const cy = num(ctx.centerY, 162.5);

    if (type === 'switch') {
      const isToggle = headStyle === '3+3-angled' || y < cy - 30;
      if (isToggle) {
        // Gibson-style 3-Way Toggle with Poker Chip ring (R / T)
        const chipR = Math.max(12.5, r * 1.48);
        return `
          <g class="tp-svg-control" data-type="switch" data-switch-kind="toggle">
            <circle cx="${x.toFixed(2)}" cy="${y.toFixed(2)}" r="${chipR.toFixed(2)}" fill="${palette.partFill}" stroke="${palette.stroke}" stroke-width="1.25" />
            <circle cx="${x.toFixed(2)}" cy="${y.toFixed(2)}" r="${(chipR * 0.72).toFixed(2)}" fill="none" stroke="${palette.subtleStroke}" stroke-width="0.65" stroke-dasharray="2 1.5" />
            <circle cx="${x.toFixed(2)}" cy="${y.toFixed(2)}" r="${(r * 0.56).toFixed(2)}" fill="${palette.partFill}" stroke="${palette.accentStroke}" stroke-width="1.05" />
            <circle cx="${x.toFixed(2)}" cy="${y.toFixed(2)}" r="${(r * 0.28).toFixed(2)}" fill="${palette.accentStroke}" />
            <text x="${x.toFixed(2)}" y="${(y - chipR * 0.60).toFixed(2)}" text-anchor="middle" fill="${palette.dimText}" font-size="4.4" font-weight="700">R</text>
            <text x="${x.toFixed(2)}" y="${(y + chipR * 0.84).toFixed(2)}" text-anchor="middle" fill="${palette.dimText}" font-size="4.4" font-weight="700">T</text>
          </g>`;
      }
      // Blade selector slot + 2 mounting screws + tilted blade tip
      const slotLen = Math.max(24, dia * 1.85);
      const slotW = Math.max(4.6, dia * 0.30);
      const screwOff = slotLen * 0.5 + 4.8;
      return `
        <g class="tp-svg-control" data-type="switch" data-switch-kind="blade">
          <rect x="${(x - slotLen / 2).toFixed(2)}" y="${(y - slotW / 2).toFixed(2)}" width="${slotLen.toFixed(2)}" height="${slotW.toFixed(2)}" rx="${(slotW / 2).toFixed(2)}"
            fill="${palette.holeFill}" stroke="${palette.stroke}" stroke-width="1.15" />
          <line x1="${(x - slotLen * 0.40).toFixed(2)}" y1="${y.toFixed(2)}" x2="${(x + slotLen * 0.40).toFixed(2)}" y2="${y.toFixed(2)}"
            stroke="${palette.mutedStroke}" stroke-width="1.1" />
          <circle cx="${(x - screwOff).toFixed(2)}" cy="${y.toFixed(2)}" r="1.65" fill="none" stroke="${palette.mutedStroke}" stroke-width="0.85" />
          <circle cx="${(x + screwOff).toFixed(2)}" cy="${y.toFixed(2)}" r="1.65" fill="none" stroke="${palette.mutedStroke}" stroke-width="0.85" />
          <rect x="${(x - 2.6).toFixed(2)}" y="${(y - slotW * 0.82).toFixed(2)}" width="7.2" height="${(slotW * 1.64).toFixed(2)}" rx="2.0"
            fill="${palette.inlayFill}" stroke="${palette.accentStroke}" stroke-width="1.05" />
        </g>`;
    }

    if (type === 'jack') {
      return `
        <g class="tp-svg-control" data-type="jack">
          <circle cx="${x.toFixed(2)}" cy="${y.toFixed(2)}" r="${r.toFixed(2)}" fill="${palette.partFill}" stroke="${palette.stroke}" stroke-width="1.2" />
          <circle cx="${x.toFixed(2)}" cy="${y.toFixed(2)}" r="${(r * 0.45).toFixed(2)}" fill="${palette.holeFill}" stroke="${palette.accentStroke}" stroke-width="1.0" />
        </g>`;
    }

    const shortLabel = type === 'volume' ? 'V' : (type === 'tone' ? 'T' : '');
    let knobTicks = '';
    if (knobStyle === 'top-hat' || knobStyle === 'bell') {
      const tickCount = 10;
      for (let i = 0; i < tickCount; i++) {
        const a = (i / tickCount) * Math.PI * 2;
        const rIn = r * (knobStyle === 'top-hat' ? 0.70 : 0.72);
        const rOut = r * 0.96;
        knobTicks += `<line x1="${(x + Math.cos(a) * rIn).toFixed(2)}" y1="${(y + Math.sin(a) * rIn).toFixed(2)}" x2="${(x + Math.cos(a) * rOut).toFixed(2)}" y2="${(y + Math.sin(a) * rOut).toFixed(2)}" stroke="${palette.mutedStroke}" stroke-width="0.7" />`;
      }
    }

    let innerDetail = '';
    if (knobStyle === 'knurled-dome') {
      innerDetail = `
        <circle cx="${x.toFixed(2)}" cy="${y.toFixed(2)}" r="${(r * 0.88).toFixed(2)}" fill="none" stroke="${palette.mutedStroke}" stroke-width="1.15" stroke-dasharray="1.8 1.4" />
        <circle cx="${(x + r * 0.45).toFixed(2)}" cy="${(y - r * 0.25).toFixed(2)}" r="1.45" fill="${palette.accentStroke}" />`;
    } else if (knobStyle === 'top-hat') {
      innerDetail = `
        <circle cx="${x.toFixed(2)}" cy="${y.toFixed(2)}" r="${(r * 0.66).toFixed(2)}" fill="${palette.inlayFill}" stroke="${palette.accentStroke}" stroke-width="0.9" />
        <circle cx="${x.toFixed(2)}" cy="${y.toFixed(2)}" r="${(r * 0.42).toFixed(2)}" fill="none" stroke="${palette.subtleStroke}" stroke-width="0.65" />`;
    } else {
      innerDetail = `
        <circle cx="${x.toFixed(2)}" cy="${y.toFixed(2)}" r="${(r * 0.68).toFixed(2)}" fill="none" stroke="${palette.stroke}" stroke-width="0.9" />
        <line x1="${x.toFixed(2)}" y1="${y.toFixed(2)}" x2="${(x + r * 0.56).toFixed(2)}" y2="${(y - r * 0.30).toFixed(2)}" stroke="${palette.accentStroke}" stroke-width="0.95" />`;
    }

    return `
      <g class="tp-svg-control" data-type="${escapeHtml(type)}" data-knob-style="${escapeHtml(knobStyle)}">
        <circle cx="${x.toFixed(2)}" cy="${y.toFixed(2)}" r="${r.toFixed(2)}" fill="${palette.partFill}" stroke="${palette.stroke}" stroke-width="1.3" />
        ${knobTicks}
        ${innerDetail}
        ${showLabels && shortLabel ? `<text x="${x.toFixed(2)}" y="${(y + r + 10).toFixed(2)}" text-anchor="middle" fill="${palette.dimText}" font-size="8.5" font-weight="600">${shortLabel}</text>` : ''}
      </g>`;
  }

  function buildBridgeSvg(b, dim, palette, spec, guitar) {
    if (!b || typeof b !== 'object') return '';
    const x = num(b.xMm, dim.bridgeSaddleX);
    const y = num(b.yMm, dim.centerY);
    // CONTRACT 3.5 confirmed axis convention:
    // widthMm = X-axis (string direction), heightMm = Y-axis (perpendicular to strings)
    const w = Math.max(10, num(b.widthMm, 42));
    const h = Math.max(30, num(b.heightMm, 74));
    const kind = resolveBridgeKind(spec, guitar);
    const left = x - w / 2;
    const top = y - h / 2;
    const saddleX = dim.bridgeSaddleX;
    const stringSpread = Math.min(h * 0.72, 54);

    let details = '';
    if (kind === 'tune-o-matic') {
      // mm_top_down_v2: stopbar tailpiece is toward body tail (-X, left of saddle)
      const tomW = Math.min(14.5, w * 0.36);
      const tailW = Math.min(16.5, w * 0.40);
      const tomX = saddleX - tomW / 2;
      const tailCenterX = saddleX - Math.max(24, w * 0.65);
      const tailX = tailCenterX - tailW / 2;
      let vSaddles = '';
      for (let i = 0; i < 6; i++) {
        const py = y - stringSpread / 2 + (stringSpread * i) / 5;
        const off = (i - 2.5) * 0.45;
        vSaddles += `<rect x="${(saddleX - 2.8 + off).toFixed(2)}" y="${(py - 2.5).toFixed(2)}" width="5.6" height="5.0" rx="0.8" fill="none" stroke="${palette.accentStroke}" stroke-width="0.85" />`;
        vSaddles += `<line x1="${(saddleX + off).toFixed(2)}" y1="${(py - 2.2).toFixed(2)}" x2="${(saddleX + off).toFixed(2)}" y2="${(py + 2.2).toFixed(2)}" stroke="${palette.stroke}" stroke-width="0.7" />`;
      }
      details = `
        <rect x="${tomX.toFixed(2)}" y="${top.toFixed(2)}" width="${tomW.toFixed(2)}" height="${h.toFixed(2)}" rx="2.8"
          fill="${palette.partFill}" stroke="${palette.stroke}" stroke-width="1.35" />
        ${vSaddles}
        <!-- Thumbwheel height posts -->
        <circle cx="${saddleX.toFixed(2)}" cy="${(top + 5.5).toFixed(2)}" r="4.6" fill="none" stroke="${palette.mutedStroke}" stroke-width="0.85" stroke-dasharray="1.6 1.2" />
        <circle cx="${saddleX.toFixed(2)}" cy="${(top + 5.5).toFixed(2)}" r="2.4" fill="none" stroke="${palette.accentStroke}" stroke-width="1" />
        <circle cx="${saddleX.toFixed(2)}" cy="${(top + h - 5.5).toFixed(2)}" r="4.6" fill="none" stroke="${palette.mutedStroke}" stroke-width="0.85" stroke-dasharray="1.6 1.2" />
        <circle cx="${saddleX.toFixed(2)}" cy="${(top + h - 5.5).toFixed(2)}" r="2.4" fill="none" stroke="${palette.accentStroke}" stroke-width="1" />
        <!-- Stopbar tailpiece with slotted studs -->
        <rect x="${tailX.toFixed(2)}" y="${(top + 3).toFixed(2)}" width="${tailW.toFixed(2)}" height="${(h - 6).toFixed(2)}" rx="5.5"
          fill="${palette.partFill}" stroke="${palette.stroke}" stroke-width="1.3" />
        <circle cx="${tailCenterX.toFixed(2)}" cy="${(top + 8).toFixed(2)}" r="4.2" fill="${palette.partFill}" stroke="${palette.accentStroke}" stroke-width="1.05" />
        <line x1="${(tailCenterX - 3.2).toFixed(2)}" y1="${(top + 8).toFixed(2)}" x2="${(tailCenterX + 3.2).toFixed(2)}" y2="${(top + 8).toFixed(2)}" stroke="${palette.stroke}" stroke-width="0.9" />
        <circle cx="${tailCenterX.toFixed(2)}" cy="${(top + h - 8).toFixed(2)}" r="4.2" fill="${palette.partFill}" stroke="${palette.accentStroke}" stroke-width="1.05" />
        <line x1="${(tailCenterX - 3.2).toFixed(2)}" y1="${(top + h - 8).toFixed(2)}" x2="${(tailCenterX + 3.2).toFixed(2)}" y2="${(top + h - 8).toFixed(2)}" stroke="${palette.stroke}" stroke-width="0.9" />
      `;
    } else if (kind === 'floyd-rose') {
      // Floyd Rose Double-Locking: front knife-edge studs + 6 block saddles + 6 locking screws + 6 fine tuners + arm collar
      const frontX = saddleX + 16;
      const backX = Math.max(12, saddleX - 42);
      const plateW = frontX - backX;
      const plateH = Math.max(h, 86);
      const pTop = y - plateH / 2;
      let rows = '';
      for (let i = 0; i < 6; i++) {
        const py = y - stringSpread / 2 + (stringSpread * i) / 5;
        const stag = (i % 3) * 1.0 - 1.0;
        // Block saddle
        rows += `<rect x="${(saddleX - 6 + stag).toFixed(2)}" y="${(py - 3.9).toFixed(2)}" width="13.5" height="7.8" rx="1.0" fill="none" stroke="${palette.accentStroke}" stroke-width="0.95" />`;
        // String locking screw extending behind saddle (-X)
        rows += `<line x1="${(saddleX - 6 + stag).toFixed(2)}" y1="${py.toFixed(2)}" x2="${(saddleX - 24).toFixed(2)}" y2="${py.toFixed(2)}" stroke="${palette.mutedStroke}" stroke-width="1.4" />`;
        // Fine tuner thumbscrew circle at rear lip
        rows += `<circle cx="${(backX + 7.5).toFixed(2)}" cy="${py.toFixed(2)}" r="3.1" fill="${palette.partFill}" stroke="${palette.accentStroke}" stroke-width="1.0" />`;
        rows += `<circle cx="${(backX + 7.5).toFixed(2)}" cy="${py.toFixed(2)}" r="1.2" fill="${palette.accentStroke}" />`;
      }
      details = `
        <rect x="${backX.toFixed(2)}" y="${pTop.toFixed(2)}" width="${plateW.toFixed(2)}" height="${plateH.toFixed(2)}" rx="4"
          fill="${palette.partFill}" stroke="${palette.stroke}" stroke-width="1.4" />
        <line x1="${(backX + 14.5).toFixed(2)}" y1="${(pTop + 4).toFixed(2)}" x2="${(backX + 14.5).toFixed(2)}" y2="${(pTop + plateH - 4).toFixed(2)}"
          stroke="${palette.mutedStroke}" stroke-width="0.9" />
        <!-- Heavy pivot posts on front knife edge (+X) -->
        <circle cx="${(frontX - 3.5).toFixed(2)}" cy="${(pTop + 10).toFixed(2)}" r="4.0" fill="${palette.partFill}" stroke="${palette.accentStroke}" stroke-width="1.1" />
        <circle cx="${(frontX - 3.5).toFixed(2)}" cy="${(pTop + plateH - 10).toFixed(2)}" r="4.0" fill="${palette.partFill}" stroke="${palette.accentStroke}" stroke-width="1.1" />
        ${rows}
        <!-- Slip-in tremolo arm socket -->
        <circle cx="${(saddleX + 4).toFixed(2)}" cy="${(pTop + plateH - 8).toFixed(2)}" r="3.6" fill="none" stroke="${palette.accentStroke}" stroke-width="1.15" />
      `;
    } else if (kind === 'jazzmaster-tremolo') {
      // Separated Jazzmaster bridge (at saddleX) + long floating tremolo tailpiece behind (-X)
      const bridgeW = 20;
      const bridgeLeft = saddleX - bridgeW / 2;
      let saddles = '';
      for (let i = 0; i < 6; i++) {
        const py = y - stringSpread / 2 + (stringSpread * i) / 5;
        saddles += `<rect x="${(saddleX - 4.2).toFixed(2)}" y="${(py - 3.4).toFixed(2)}" width="8.4" height="6.8" rx="1.8" fill="none" stroke="${palette.accentStroke}" stroke-width="0.9" />`;
      }
      const tailW = 62;
      const tailH = 92;
      const tailCenterX = Math.max(tailW * 0.5 + 22, saddleX - 92);
      const tailLeft = tailCenterX - tailW / 2;
      const tailTop = y - tailH / 2;
      let anchors = '';
      const anchorX = tailCenterX + 8;
      for (let i = 0; i < 6; i++) {
        const py = y - stringSpread / 2 + (stringSpread * i) / 5;
        anchors += `<circle cx="${anchorX.toFixed(2)}" cy="${py.toFixed(2)}" r="1.75" fill="${palette.holeFill}" stroke="${palette.accentStroke}" stroke-width="0.85" />`;
      }
      const screws = [
        [tailLeft + 8, tailTop + 8], [tailLeft + tailW - 8, tailTop + 8],
        [tailLeft + 8, y], [tailLeft + tailW - 8, y],
        [tailLeft + 8, tailTop + tailH - 8], [tailLeft + tailW - 8, tailTop + tailH - 8]
      ].map(([sx, sy]) => `<circle cx="${sx.toFixed(2)}" cy="${sy.toFixed(2)}" r="1.6" fill="none" stroke="${palette.mutedStroke}" stroke-width="0.8" />`).join('');
      details = `
        <!-- Independent Threaded-Saddle Bridge -->
        <rect x="${bridgeLeft.toFixed(2)}" y="${top.toFixed(2)}" width="${bridgeW.toFixed(2)}" height="${h.toFixed(2)}" rx="3"
          fill="${palette.partFill}" stroke="${palette.stroke}" stroke-width="1.35" />
        <circle cx="${saddleX.toFixed(2)}" cy="${(top + 6).toFixed(2)}" r="3.0" fill="none" stroke="${palette.accentStroke}" stroke-width="1" />
        <circle cx="${saddleX.toFixed(2)}" cy="${(top + h - 6).toFixed(2)}" r="3.0" fill="none" stroke="${palette.accentStroke}" stroke-width="1" />
        ${saddles}
        <!-- Floating Tremolo Tailpiece Plate (-X) -->
        <rect x="${tailLeft.toFixed(2)}" y="${tailTop.toFixed(2)}" width="${tailW.toFixed(2)}" height="${tailH.toFixed(2)}" rx="10"
          fill="${palette.partFill}" stroke="${palette.stroke}" stroke-width="1.4" />
        <line x1="${(anchorX + 6).toFixed(2)}" y1="${(tailTop + 12).toFixed(2)}" x2="${(anchorX + 6).toFixed(2)}" y2="${(tailTop + tailH - 12).toFixed(2)}"
          stroke="${palette.mutedStroke}" stroke-width="1.0" />
        ${anchors}
        <!-- Slide Lock Button -->
        <rect x="${(tailCenterX - 14).toFixed(2)}" y="${(y - 5.5).toFixed(2)}" width="12" height="11" rx="1.8"
          fill="${palette.inlayFill}" stroke="${palette.accentStroke}" stroke-width="1.0" />
        <!-- Tremolo Arm Collet Socket -->
        <circle cx="${(tailCenterX + 10).toFixed(2)}" cy="${(tailTop + tailH - 15).toFixed(2)}" r="3.6" fill="${palette.holeFill}" stroke="${palette.accentStroke}" stroke-width="1.15" />
        ${screws}
      `;
    } else if (kind === 'tele-ashtray') {
      // Telecaster Ashtray: 3-sided raised rim + 3 compensated brass barrel saddles + pickup mount plate extension
      const bridgePk = Array.isArray(spec && spec.pickups)
        ? spec.pickups.find((p) => String(p.slot || '').toLowerCase() === 'bridge')
        : null;
      const plateRight = bridgePk ? Math.max(left + w, num(bridgePk.xMm, x + 46) + num(bridgePk.widthMm, 18) * 0.5 + 7) : (left + w);
      const fullW = plateRight - left;
      let barrels = '';
      for (let pair = 0; pair < 3; pair++) {
        const py = y - stringSpread / 2 + stringSpread * ((pair * 2 + 0.5) / 5);
        const bLen = (stringSpread / 3) * 0.88;
        barrels += `<rect x="${(saddleX - 3.8).toFixed(2)}" y="${(py - bLen / 2).toFixed(2)}" width="7.6" height="${bLen.toFixed(2)}" rx="2.4" fill="none" stroke="${palette.accentStroke}" stroke-width="1.05" />`;
        barrels += `<line x1="${(left + 4).toFixed(2)}" y1="${py.toFixed(2)}" x2="${(saddleX - 3.8).toFixed(2)}" y2="${py.toFixed(2)}" stroke="${palette.mutedStroke}" stroke-width="0.9" />`;
      }
      details = `
        <rect x="${left.toFixed(2)}" y="${top.toFixed(2)}" width="${fullW.toFixed(2)}" height="${h.toFixed(2)}" rx="4"
          fill="${palette.partFill}" stroke="${palette.stroke}" stroke-width="1.45" />
        <!-- Ashtray inner rim line -->
        <path d="M ${(left + w).toFixed(2)} ${(top + 3.2).toFixed(2)} L ${(left + 3.2).toFixed(2)} ${(top + 3.2).toFixed(2)} L ${(left + 3.2).toFixed(2)} ${(top + h - 3.2).toFixed(2)} L ${(left + w).toFixed(2)} ${(top + h - 3.2).toFixed(2)}"
          fill="none" stroke="${palette.mutedStroke}" stroke-width="1.0" />
        ${barrels}
        <circle cx="${(left + 10).toFixed(2)}" cy="${(top + 7).toFixed(2)}" r="1.6" fill="none" stroke="${palette.mutedStroke}" stroke-width="0.8" />
        <circle cx="${(left + 10).toFixed(2)}" cy="${(top + h - 7).toFixed(2)}" r="1.6" fill="none" stroke="${palette.mutedStroke}" stroke-width="0.8" />
        <circle cx="${(plateRight - 7).toFixed(2)}" cy="${(top + 7).toFixed(2)}" r="1.6" fill="none" stroke="${palette.mutedStroke}" stroke-width="0.8" />
        <circle cx="${(plateRight - 7).toFixed(2)}" cy="${(top + h - 7).toFixed(2)}" r="1.6" fill="none" stroke="${palette.mutedStroke}" stroke-width="0.8" />
      `;
    } else if (kind === 'acoustic-saddle') {
      // mm_top_down_v2: flat front edge toward neck (+X, right), belly + 6 bridge pins toward tail (-X, left)
      const wingH = h;
      const right = left + w;
      const saddleBarX = saddleX;
      let pins = '';
      for (let i = 0; i < 6; i++) {
        const py = y - stringSpread / 2 + (stringSpread * i) / 5;
        pins += `<circle cx="${(saddleBarX - Math.min(11, w * 0.3)).toFixed(2)}" cy="${py.toFixed(2)}" r="2.4" fill="${palette.inlayFill}" stroke="${palette.accentStroke}" stroke-width="0.95" />`;
      }
      details = `
        <path d="M ${right.toFixed(2)} ${(y - wingH * 0.34).toFixed(2)}
                 C ${(right - w * 0.14).toFixed(2)} ${(top + wingH * 0.04).toFixed(2)} ${(right - w * 0.24).toFixed(2)} ${top.toFixed(2)} ${(right - w * 0.34).toFixed(2)} ${top.toFixed(2)}
                 L ${(right - w * 0.84).toFixed(2)} ${(top + wingH * 0.07).toFixed(2)}
                 Q ${left.toFixed(2)} ${(y - wingH * 0.38).toFixed(2)} ${left.toFixed(2)} ${y.toFixed(2)}
                 Q ${left.toFixed(2)} ${(y + wingH * 0.38).toFixed(2)} ${(right - w * 0.84).toFixed(2)} ${(top + wingH * 0.93).toFixed(2)}
                 L ${(right - w * 0.34).toFixed(2)} ${(top + wingH).toFixed(2)}
                 C ${(right - w * 0.24).toFixed(2)} ${(top + wingH).toFixed(2)} ${(right - w * 0.14).toFixed(2)} ${(top + wingH * 0.96).toFixed(2)} ${right.toFixed(2)} ${(y + wingH * 0.34).toFixed(2)} Z"
          fill="${palette.partFill}" stroke="${palette.stroke}" stroke-width="1.4" />
        <line x1="${(saddleBarX - 1.8).toFixed(2)}" y1="${(y - stringSpread * 0.56).toFixed(2)}"
              x2="${(saddleBarX + 1.2).toFixed(2)}" y2="${(y + stringSpread * 0.56).toFixed(2)}"
          stroke="${palette.accentStroke}" stroke-width="2.4" stroke-linecap="round" />
        ${pins}
      `;
    } else {
      // Strat 2-Point / Vintage Tremolo: 6 individually separated saddles + intonation screws + 2 pivot posts + arm socket
      let saddles = '';
      const saddleBoxW = Math.min(15, w * 0.36);
      const saddleBoxH = (stringSpread / 6) * 0.80;
      for (let i = 0; i < 6; i++) {
        const py = y - stringSpread / 2 + (stringSpread * i) / 5;
        const stag = (i - 2.5) * 0.55;
        const sx = saddleX - saddleBoxW * 0.55 + stag;
        saddles += `<rect x="${sx.toFixed(2)}" y="${(py - saddleBoxH / 2).toFixed(2)}" width="${saddleBoxW.toFixed(2)}" height="${saddleBoxH.toFixed(2)}" rx="1.2" fill="none" stroke="${palette.accentStroke}" stroke-width="0.95" />`;
        saddles += `<line x1="${(left + 2.5).toFixed(2)}" y1="${py.toFixed(2)}" x2="${sx.toFixed(2)}" y2="${py.toFixed(2)}" stroke="${palette.mutedStroke}" stroke-width="0.8" />`;
      }
      const posts = `
        <circle cx="${(left + w - 5).toFixed(2)}" cy="${(top + 9).toFixed(2)}" r="3.1" fill="none" stroke="${palette.accentStroke}" stroke-width="1.05" />
        <circle cx="${(left + w - 5).toFixed(2)}" cy="${(top + h - 9).toFixed(2)}" r="3.1" fill="none" stroke="${palette.accentStroke}" stroke-width="1.05" />`;
      const tremSocket = `<circle cx="${(left + w * 0.72).toFixed(2)}" cy="${(top + h - 8).toFixed(2)}" r="3.1" fill="${palette.holeFill}" stroke="${palette.accentStroke}" stroke-width="1.1" />`;
      details = `
        <rect x="${left.toFixed(2)}" y="${top.toFixed(2)}" width="${w.toFixed(2)}" height="${h.toFixed(2)}" rx="3.5"
          fill="${palette.partFill}" stroke="${palette.stroke}" stroke-width="1.4" />
        ${posts}
        ${saddles}
        ${tremSocket}
      `;
    }

    return `
      <g class="tp-svg-bridge" data-type="${escapeHtml(kind)}">
        ${details}
        <line x1="${saddleX.toFixed(2)}" y1="${(top - 7).toFixed(2)}" x2="${saddleX.toFixed(2)}" y2="${(top + h + 7).toFixed(2)}"
          stroke="${palette.accentStroke}" stroke-width="1.0" stroke-dasharray="3 2" />
      </g>`;
  }

  function buildTunersSvg(tuners, style, palette) {
    if (!Array.isArray(tuners) || !tuners.length) return '';
    const isVintage = style === '3+3-angled';

    return `<g class="tp-svg-tuners" data-style="${escapeHtml(style)}">` + tuners.map((t) => {
      const dir = t.side === 'bottom' ? 1 : -1;
      const rOuter = Math.max(4.5, (t.diameterMm || 14) * 0.42);
      const rPost = Math.max(2.3, rOuter * 0.48);
      // Place peg button cleanly outside headstock silhouette edge
      const distToEdge = Math.max(8, Math.abs(t.edgeY - t.yMm));
      const stemEndY = t.yMm + dir * (distToEdge + 8.5);
      const btnCenterY = t.yMm + dir * (distToEdge + 13.5);
      const btnW = isVintage ? 15.5 : 14.5;
      const btnH = isVintage ? 10.5 : 9.2;

      const pegBtn = isVintage
        ? `<path d="M ${(t.xMm - btnW * 0.42).toFixed(2)} ${(btnCenterY - dir * btnH * 0.48).toFixed(2)}
                    L ${(t.xMm + btnW * 0.42).toFixed(2)} ${(btnCenterY - dir * btnH * 0.48).toFixed(2)}
                    L ${(t.xMm + btnW * 0.54).toFixed(2)} ${(btnCenterY + dir * btnH * 0.5).toFixed(2)}
                    L ${(t.xMm - btnW * 0.54).toFixed(2)} ${(btnCenterY + dir * btnH * 0.5).toFixed(2)} Z"
             fill="${palette.tunerFill}" stroke="${palette.tunerStroke}" stroke-width="1.1" stroke-linejoin="round" />`
        : `<rect x="${(t.xMm - btnW / 2).toFixed(2)}" y="${(btnCenterY - btnH / 2).toFixed(2)}" width="${btnW.toFixed(2)}" height="${btnH.toFixed(2)}" rx="${(btnH * 0.46).toFixed(2)}"
             fill="${palette.tunerFill}" stroke="${palette.tunerStroke}" stroke-width="1.1" />`;

      return `
        <g class="tp-svg-tuner" data-side="${escapeHtml(t.side)}">
          <line x1="${t.xMm.toFixed(2)}" y1="${(t.yMm + dir * rOuter).toFixed(2)}" x2="${t.xMm.toFixed(2)}" y2="${stemEndY.toFixed(2)}"
            stroke="${palette.tunerStroke}" stroke-width="2.1" stroke-linecap="round" />
          ${pegBtn}
          <circle cx="${t.xMm.toFixed(2)}" cy="${t.yMm.toFixed(2)}" r="${rOuter.toFixed(2)}"
            fill="${palette.partFill}" stroke="${palette.tunerStroke}" stroke-width="1.15" />
          <circle cx="${t.xMm.toFixed(2)}" cy="${t.yMm.toFixed(2)}" r="${rPost.toFixed(2)}"
            fill="${palette.inlayFill}" stroke="${palette.accentStroke}" stroke-width="0.95" />
        </g>`;
    }).join('') + '</g>';
  }

  function buildGuitarGeometrySvg(rawSpec, palette, opts) {
    opts = opts || {};
    const guitar = opts.guitar || null;
    const spec = normalizeSpecToV2(rawSpec);
    const dim = getDimensions(spec, guitar);
    const bodyPath = safeSvgPath(spec.bodyContourSvgPath);
    const headPath = safeSvgPath(spec.headstockContourSvgPath);
    const pickguardPath = safeSvgPath(spec.pickguardSvgPath);
    const headStyle = inferHeadstockStyle(spec, guitar);
    const acoustic = isAcousticSpec(spec, guitar);
    const tuners = resolveTuners(spec, dim, guitar);
    const mappedTuners = mapStringsToTuners(tuners, headStyle);
    const cy = dim.centerY;

    // Fret positions using 12th-root formula extending from nutXMm toward body (-X)
    const fretXs = [dim.nutXMm];
    for (let n = 1; n <= dim.frets; n++) {
      fretXs.push(dim.nutXMm - fretDistanceMm(dim.scaleLength, n));
    }
    const lastFretDist = fretDistanceMm(dim.scaleLength, dim.frets);
    const fretboardEndX = dim.nutXMm - lastFretDist - 6;
    const wNut = dim.nutWidth;
    const wEnd = neckWidthAtDist(dim, lastFretDist + 6);

    const neckPoints = [
      `${fretboardEndX.toFixed(2)},${(cy - wEnd / 2).toFixed(2)}`,
      `${dim.nutXMm.toFixed(2)},${(cy - wNut / 2).toFixed(2)}`,
      `${dim.nutXMm.toFixed(2)},${(cy + wNut / 2).toFixed(2)}`,
      `${fretboardEndX.toFixed(2)},${(cy + wEnd / 2).toFixed(2)}`
    ].join(' ');

    // Fret lines
    let fretsSvg = '';
    for (let n = 1; n <= dim.frets; n++) {
      const dist = fretDistanceMm(dim.scaleLength, n);
      const fx = dim.nutXMm - dist;
      const halfW = neckWidthAtDist(dim, dist) / 2;
      const sw = n === 12 ? 1.25 : 0.8;
      fretsSvg += `<line x1="${fx.toFixed(2)}" y1="${(cy - halfW).toFixed(2)}" x2="${fx.toFixed(2)}" y2="${(cy + halfW).toFixed(2)}" stroke="${palette.fretStroke}" stroke-width="${sw}" />`;
    }

    // Neck-body joint subtle drafting tick (visual reference for neck pocket)
    const jointHalfW = neckWidthAtDist(dim, Math.abs(dim.nutXMm - dim.neckJointXMm)) / 2;
    const jointMarkerSvg = `<line x1="${dim.neckJointXMm.toFixed(2)}" y1="${(cy - jointHalfW - 3).toFixed(2)}" x2="${dim.neckJointXMm.toFixed(2)}" y2="${(cy + jointHalfW + 3).toFixed(2)}" stroke="${palette.subtleStroke}" stroke-width="0.7" stroke-dasharray="2 2" />`;

    // Drafting inlays (trapezoids for electric 3+3, dots otherwise)
    const useTrapezoidInlays = !acoustic && headStyle === '3+3-angled';
    let inlaysSvg = '';
    for (let i = 0; i < INLAY_FRETS.length; i++) {
      const f = INLAY_FRETS[i];
      if (f > dim.frets) continue;
      const prevX = fretXs[f - 1];
      const nextX = fretXs[f];
      const midX = (prevX + nextX) / 2;
      const slotW = Math.max(4, Math.abs(prevX - nextX) * 0.42);
      const midW = neckWidthAtDist(dim, Math.abs(dim.nutXMm - midX));

      if (useTrapezoidInlays) {
        const hHalf = Math.min(midW * 0.34, 16);
        const taper = slotW * 0.14;
        const ptsTrap = [
          `${(midX - slotW / 2 + taper).toFixed(2)},${(cy - hHalf).toFixed(2)}`,
          `${(midX + slotW / 2 - taper).toFixed(2)},${(cy - hHalf * 0.9).toFixed(2)}`,
          `${(midX + slotW / 2 - taper).toFixed(2)},${(cy + hHalf * 0.9).toFixed(2)}`,
          `${(midX - slotW / 2 + taper).toFixed(2)},${(cy + hHalf).toFixed(2)}`
        ].join(' ');
        inlaysSvg += `<polygon points="${ptsTrap}" fill="${palette.inlayFill}" stroke="${palette.fretStroke}" stroke-width="0.6" />`;
      } else if (DOUBLE_INLAY_FRETS.has(f)) {
        const off = midW * 0.24;
        inlaysSvg += `<circle cx="${midX.toFixed(2)}" cy="${(cy - off).toFixed(2)}" r="2.2" fill="${palette.inlayFill}" stroke="${palette.fretStroke}" stroke-width="0.65" />`;
        inlaysSvg += `<circle cx="${midX.toFixed(2)}" cy="${(cy + off).toFixed(2)}" r="2.2" fill="${palette.inlayFill}" stroke="${palette.fretStroke}" stroke-width="0.65" />`;
      } else {
        inlaysSvg += `<circle cx="${midX.toFixed(2)}" cy="${cy.toFixed(2)}" r="2.4" fill="${palette.inlayFill}" stroke="${palette.fretStroke}" stroke-width="0.65" />`;
      }
    }

    // Subtle headstock hardware detail (truss-rod cover for 3+3, string tree for 6-in-line-stepped) on +X headstock
    let headDetailSvg = '';
    if (headStyle === '3+3-angled') {
      const trX = dim.nutXMm + 14;
      headDetailSvg = `<path d="M ${(dim.nutXMm + 3).toFixed(2)} ${(cy - 7).toFixed(2)}
                              Q ${(trX + 5).toFixed(2)} ${(cy - 8).toFixed(2)} ${(trX + 11).toFixed(2)} ${cy.toFixed(2)}
                              Q ${(trX + 5).toFixed(2)} ${(cy + 8).toFixed(2)} ${(dim.nutXMm + 3).toFixed(2)} ${(cy + 7).toFixed(2)} Z"
                         fill="${palette.partFill}" stroke="${palette.mutedStroke}" stroke-width="0.8" />`;
    } else if (headStyle === '6-in-line-stepped') {
      headDetailSvg = `<circle cx="${(dim.nutXMm + 72).toFixed(2)}" cy="${(cy + 4.5).toFixed(2)}" r="2.3" fill="${palette.tunerFill}" stroke="${palette.tunerStroke}" stroke-width="0.8" />`;
    }

    // 6 Strings: Bridge Saddle (+ Tailpiece for TOM / Jazzmaster toward -X) -> Nut -> Mapped Tuner Posts (+X)
    const nutSpread = wNut * 0.80;
    const bridgeH = spec.bridge && num(spec.bridge.heightMm, 74) ? num(spec.bridge.heightMm, 74) : 74;
    const bridgeSpread = Math.min(bridgeH * 0.72, 54);
    const bridgeKind = resolveBridgeKind(spec, guitar);
    const isTom = bridgeKind === 'tune-o-matic';
    const isJmTrem = bridgeKind === 'jazzmaster-tremolo';
    const isFloyd = bridgeKind === 'floyd-rose';
    const isTele = bridgeKind === 'tele-ashtray';
    const isCarvedTop = !acoustic && dim.bodyThickness >= 49;
    const knobStyle = resolveKnobStyle(guitar, headStyle, isTele);
    const tomTailX = isTom ? dim.bridgeSaddleX - Math.max(24, num(spec.bridge && spec.bridge.widthMm, 46) * 0.65) : dim.bridgeSaddleX;
    const jmAnchorX = isJmTrem ? Math.max(53, dim.bridgeSaddleX - 92) + 8 : dim.bridgeSaddleX;

    let stringsSvg = '';
    for (let s = 0; s < 6; s++) {
      // s=0 is Low E (thickest, TOP, smallest Y); s=5 is High E (thinnest, BOTTOM, largest Y)
      const yNut = cy - nutSpread / 2 + (nutSpread * s) / 5;
      const yBridge = cy - bridgeSpread / 2 + (bridgeSpread * s) / 5;
      const sw = (0.45 + (5 - s) * 0.08).toFixed(2);
      const targetTuner = mappedTuners[s];

      // Headstock extension (nut -> tuning post on +X)
      if (targetTuner) {
        stringsSvg += `<line x1="${dim.nutXMm.toFixed(2)}" y1="${yNut.toFixed(2)}" x2="${targetTuner.xMm.toFixed(2)}" y2="${targetTuner.yMm.toFixed(2)}" stroke="${palette.stringStroke}" stroke-width="${sw}" />`;
      }
      // Main speaking scale (bridge saddle -> nut)
      stringsSvg += `<line x1="${dim.bridgeSaddleX.toFixed(2)}" y1="${yBridge.toFixed(2)}" x2="${dim.nutXMm.toFixed(2)}" y2="${yNut.toFixed(2)}" stroke="${palette.stringStroke}" stroke-width="${sw}" />`;
      // Tailpiece extension (-X toward body tail) for TOM or Jazzmaster
      if (isTom) {
        stringsSvg += `<line x1="${tomTailX.toFixed(2)}" y1="${yBridge.toFixed(2)}" x2="${dim.bridgeSaddleX.toFixed(2)}" y2="${yBridge.toFixed(2)}" stroke="${palette.stringStroke}" stroke-width="${sw}" stroke-opacity="0.7" />`;
      } else if (isJmTrem) {
        stringsSvg += `<line x1="${jmAnchorX.toFixed(2)}" y1="${yBridge.toFixed(2)}" x2="${dim.bridgeSaddleX.toFixed(2)}" y2="${yBridge.toFixed(2)}" stroke="${palette.stringStroke}" stroke-width="${sw}" stroke-opacity="0.68" />`;
      }
    }

    // Nut detail: Floyd Rose Locking Nut (3 clamp blocks + 3 hex bolts) OR slotted bone nut
    let nutSvg = '';
    if (isFloyd) {
      const lnW = 14.5;
      const lnLeft = dim.nutXMm - 1.5;
      const lnTop = cy - wNut / 2;
      const padH = (wNut - 4) / 3;
      let pads = '';
      for (let k = 0; k < 3; k++) {
        const py = lnTop + 1.5 + k * (padH + 0.5);
        pads += `<rect x="${(lnLeft + 2.2).toFixed(2)}" y="${py.toFixed(2)}" width="9.8" height="${(padH - 1.2).toFixed(2)}" rx="1.0" fill="${palette.inlayFill}" stroke="${palette.accentStroke}" stroke-width="0.85" />`;
        pads += `<circle cx="${(lnLeft + 7.1).toFixed(2)}" cy="${(py + (padH - 1.2) / 2).toFixed(2)}" r="1.9" fill="${palette.partFill}" stroke="${palette.stroke}" stroke-width="0.8" />`;
      }
      nutSvg = `
        <g class="tp-svg-nut tp-svg-locking-nut" data-nut="floyd-locking">
          <rect x="${lnLeft.toFixed(2)}" y="${(lnTop - 1).toFixed(2)}" width="${lnW.toFixed(2)}" height="${(wNut + 2).toFixed(2)}" rx="1.6"
            fill="${palette.partFill}" stroke="${palette.stroke}" stroke-width="1.25" />
          ${pads}
        </g>`;
    } else {
      let slots = '';
      for (let s = 0; s < 6; s++) {
        const yNut = cy - nutSpread / 2 + (nutSpread * s) / 5;
        slots += `<line x1="${(dim.nutXMm - 1.5).toFixed(2)}" y1="${yNut.toFixed(2)}" x2="${(dim.nutXMm + 1.5).toFixed(2)}" y2="${yNut.toFixed(2)}" stroke="${palette.holeFill}" stroke-width="0.7" />`;
      }
      nutSvg = `
        <g class="tp-svg-nut">
          <line x1="${dim.nutXMm.toFixed(2)}" y1="${(cy - wNut / 2 - 1.5).toFixed(2)}" x2="${dim.nutXMm.toFixed(2)}" y2="${(cy + wNut / 2 + 1.5).toFixed(2)}"
            stroke="${palette.accentStroke}" stroke-width="3.2" stroke-linecap="round" />
          ${slots}
        </g>`;
    }

    const allPickups = Array.isArray(spec.pickups) ? spec.pickups : [];
    const soundholesSvg = allPickups
      .filter((p) => String(p.type || '').toLowerCase() === 'soundhole')
      .map((p) => buildPickupSvg(p, palette))
      .join('');
    const pickupsSvg = allPickups
      .filter((p) => String(p.type || '').toLowerCase() !== 'soundhole')
      .map((p) => buildPickupSvg(p, palette))
      .join('');

    // Optional Telecaster metal control plate underneath inline switch/vol/tone
    let teleCtrlPlateSvg = '';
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
        const pLeft = minCx - 22;
        const pW = (maxCx - minCx) + 46;
        const pH = 34;
        teleCtrlPlateSvg = `
          <g class="tp-svg-tele-control-plate">
            <rect x="${pLeft.toFixed(2)}" y="${(avgCy - pH / 2).toFixed(2)}" width="${pW.toFixed(2)}" height="${pH.toFixed(2)}" rx="15"
              fill="${palette.pickguardFill}" stroke="${palette.stroke}" stroke-width="1.25" />
            <circle cx="${(pLeft + 8).toFixed(2)}" cy="${avgCy.toFixed(2)}" r="1.7" fill="none" stroke="${palette.mutedStroke}" stroke-width="0.8" />
            <circle cx="${(pLeft + pW - 8).toFixed(2)}" cy="${avgCy.toFixed(2)}" r="1.7" fill="none" stroke="${palette.mutedStroke}" stroke-width="0.8" />
          </g>`;
      }
    }

    const ctrlCtx = { knobStyle, headStyle, centerY: cy };
    const controlsSvg = teleCtrlPlateSvg + (Array.isArray(spec.controls)
      ? spec.controls.map((c) => buildControlSvg(c, palette, !!opts.showControlLabels, ctrlCtx)).join('')
      : '');
    const bridgeSvg = buildBridgeSvg(spec.bridge, dim, palette, spec, guitar);
    const tunersSvg = buildTunersSvg(tuners, headStyle, palette);

    // Body inner binding detail for acoustic / carved-top bodies
    const bodyBindingSvg = (bodyPath && (acoustic || dim.bodyThickness >= 49))
      ? `<path class="tp-svg-body-binding" d="${bodyPath}" fill="none" stroke="${palette.subtleStroke}" stroke-width="4.2" stroke-linejoin="round" stroke-opacity="0.45" />`
      : '';

    let pickguardScrewsSvg = '';
    if (pickguardPath && !acoustic) {
      const pgPts = sampleSvgPathPoints(spec.pickguardSvgPath, 8);
      const screwPos = computePickguardScrewPositions(pgPts, spec, dim, isCarvedTop, acoustic);
      if (screwPos.length) {
        pickguardScrewsSvg = '<g class="tp-svg-pg-screws">' + screwPos.map(([sx, sy]) =>
          `<circle cx="${sx.toFixed(2)}" cy="${sy.toFixed(2)}" r="1.8" fill="${palette.partFill}" stroke="${palette.mutedStroke}" stroke-width="0.75" />` +
          `<line x1="${(sx - 1.1).toFixed(2)}" y1="${sy.toFixed(2)}" x2="${(sx + 1.1).toFixed(2)}" y2="${sy.toFixed(2)}" stroke="${palette.mutedStroke}" stroke-width="0.55" />` +
          `<line x1="${sx.toFixed(2)}" y1="${(sy - 1.1).toFixed(2)}" x2="${sx.toFixed(2)}" y2="${(sy + 1.1).toFixed(2)}" stroke="${palette.mutedStroke}" stroke-width="0.55" />`
        ).join('') + '</g>';
      }
    }

    const pickguardSvg = pickguardPath
      ? `<path class="tp-svg-pickguard" d="${pickguardPath}" fill="${palette.pickguardFill}" stroke="${palette.pickguardStroke}" stroke-width="1.25" stroke-linejoin="round" />${pickguardScrewsSvg}`
      : '';

    // Clean rendering layer order:
    // 1. Centerline -> 2. Body/Binding -> 3. Soundhole -> 4. Pickguard & Screws
    // -> 5. Headstock & Neck -> 6. Fretboard/Inlays/Frets/Nut
    // -> 7. Bridge/Pickups/Controls -> 8. Tuners -> 9. Strings
    return `
      <g class="tp-svg-guitar-root">
        <line x1="0" y1="${cy.toFixed(2)}" x2="${dim.totalLength.toFixed(2)}" y2="${cy.toFixed(2)}"
          stroke="${palette.centerline}" stroke-width="0.7" stroke-dasharray="10 5 2 5" />
        ${bodyBindingSvg}
        ${bodyPath ? `<path class="tp-svg-body" d="${bodyPath}" fill="${palette.bodyFill}" stroke="${palette.stroke}" stroke-width="2.1" stroke-linejoin="round" />` : ''}
        ${soundholesSvg}
        ${pickguardSvg}
        ${headPath ? `<path class="tp-svg-headstock" d="${headPath}" fill="${palette.headFill}" stroke="${palette.stroke}" stroke-width="1.8" stroke-linejoin="round" />` : ''}
        ${headDetailSvg}
        <polygon class="tp-svg-neck" points="${neckPoints}" fill="${palette.neckFill}" stroke="${palette.stroke}" stroke-width="1.45" stroke-linejoin="round" />
        ${jointMarkerSvg}
        ${inlaysSvg}
        ${fretsSvg}
        ${nutSvg}
        ${bridgeSvg}
        ${pickupsSvg}
        ${controlsSvg}
        ${tunersSvg}
        <g class="tp-svg-strings">${stringsSvg}</g>
      </g>`;
  }

  function buildDimensionAnnotationsSvg(dim, palette) {
    const topTotalY = -44;
    const topScaleY = -20;
    const leftWidthX = -26;
    const bottomBodyY = dim.bodyWidth + 24;
    // mm_top_down_v2: body sits on the left from X=0 to X=bodyLength
    const bodyEndX = Math.min(dim.totalLength, dim.bodyLength);
    const nutLabelX = Math.min(dim.totalLength - 46, Math.max(bodyEndX + 80, dim.nutXMm));

    return `
      <g class="tp-svg-dims" font-family="ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace">
        <!-- Total Length -->
        <line x1="0" y1="0" x2="0" y2="${topTotalY - 4}" stroke="${palette.dimLine}" stroke-width="0.75" stroke-dasharray="2 2" />
        <line x1="${dim.totalLength.toFixed(2)}" y1="0" x2="${dim.totalLength.toFixed(2)}" y2="${topTotalY - 4}" stroke="${palette.dimLine}" stroke-width="0.75" stroke-dasharray="2 2" />
        <line x1="0" y1="${topTotalY}" x2="${dim.totalLength.toFixed(2)}" y2="${topTotalY}" stroke="${palette.dimLine}" stroke-width="1.1" />
        <line x1="0" y1="${topTotalY - 4}" x2="0" y2="${topTotalY + 4}" stroke="${palette.dimLine}" stroke-width="1.2" />
        <line x1="${dim.totalLength.toFixed(2)}" y1="${topTotalY - 4}" x2="${dim.totalLength.toFixed(2)}" y2="${topTotalY + 4}" stroke="${palette.dimLine}" stroke-width="1.2" />
        <rect x="${(dim.totalLength / 2 - 58).toFixed(2)}" y="${topTotalY - 11}" width="116" height="16" rx="4" fill="#0B1326" />
        <text x="${(dim.totalLength / 2).toFixed(2)}" y="${topTotalY + 1}" text-anchor="middle" fill="${palette.dimText}" font-size="11.5" font-weight="700">L ${fmtMm(dim.totalLength)} mm</text>

        <!-- Scale Length (Bridge Saddle -> Nut) -->
        <line x1="${dim.bridgeSaddleX.toFixed(2)}" y1="${(dim.centerY - 40).toFixed(2)}" x2="${dim.bridgeSaddleX.toFixed(2)}" y2="${topScaleY - 4}" stroke="${palette.accentStroke}" stroke-width="0.75" stroke-dasharray="3 2" />
        <line x1="${dim.nutXMm.toFixed(2)}" y1="${(dim.centerY - dim.nutWidth / 2).toFixed(2)}" x2="${dim.nutXMm.toFixed(2)}" y2="${topScaleY - 4}" stroke="${palette.accentStroke}" stroke-width="0.75" stroke-dasharray="3 2" />
        <line x1="${dim.bridgeSaddleX.toFixed(2)}" y1="${topScaleY}" x2="${dim.nutXMm.toFixed(2)}" y2="${topScaleY}" stroke="${palette.accentStroke}" stroke-width="1.15" />
        <circle cx="${dim.bridgeSaddleX.toFixed(2)}" cy="${topScaleY}" r="2.5" fill="${palette.accentStroke}" />
        <circle cx="${dim.nutXMm.toFixed(2)}" cy="${topScaleY}" r="2.5" fill="${palette.accentStroke}" />
        <rect x="${((dim.bridgeSaddleX + dim.nutXMm) / 2 - 64).toFixed(2)}" y="${topScaleY - 10}" width="128" height="15" rx="4" fill="#0B1326" />
        <text x="${((dim.bridgeSaddleX + dim.nutXMm) / 2).toFixed(2)}" y="${topScaleY + 1}" text-anchor="middle" fill="${palette.accentStroke}" font-size="11" font-weight="700">SCALE ${fmtMm(dim.scaleLength)} mm</text>

        <!-- Body Width (left side beside body tail) -->
        <line x1="0" y1="0" x2="${leftWidthX - 6}" y2="0" stroke="${palette.dimLine}" stroke-width="0.75" stroke-dasharray="2 2" />
        <line x1="0" y1="${dim.bodyWidth.toFixed(2)}" x2="${leftWidthX - 6}" y2="${dim.bodyWidth.toFixed(2)}" stroke="${palette.dimLine}" stroke-width="0.75" stroke-dasharray="2 2" />
        <line x1="${leftWidthX}" y1="0" x2="${leftWidthX}" y2="${dim.bodyWidth.toFixed(2)}" stroke="${palette.dimLine}" stroke-width="1.1" />
        <line x1="${leftWidthX - 4}" y1="0" x2="${leftWidthX + 4}" y2="0" stroke="${palette.dimLine}" stroke-width="1.2" />
        <line x1="${leftWidthX - 4}" y1="${dim.bodyWidth.toFixed(2)}" x2="${leftWidthX + 4}" y2="${dim.bodyWidth.toFixed(2)}" stroke="${palette.dimLine}" stroke-width="1.2" />
        <text x="${(leftWidthX - 14).toFixed(2)}" y="${(dim.bodyWidth / 2).toFixed(2)}" text-anchor="middle" fill="${palette.dimText}" font-size="11.5" font-weight="700" transform="rotate(-90 ${(leftWidthX - 14).toFixed(2)} ${(dim.bodyWidth / 2).toFixed(2)})">W ${fmtMm(dim.bodyWidth)} mm</text>

        <!-- Body Length (left 0..bodyLength) + Nut Width (right) -->
        <line x1="0" y1="${dim.bodyWidth.toFixed(2)}" x2="0" y2="${bottomBodyY + 4}" stroke="${palette.dimLine}" stroke-width="0.75" stroke-dasharray="2 2" />
        <line x1="${bodyEndX.toFixed(2)}" y1="${dim.bodyWidth.toFixed(2)}" x2="${bodyEndX.toFixed(2)}" y2="${bottomBodyY + 4}" stroke="${palette.dimLine}" stroke-width="0.75" stroke-dasharray="2 2" />
        <line x1="0" y1="${bottomBodyY}" x2="${bodyEndX.toFixed(2)}" y2="${bottomBodyY}" stroke="${palette.dimLine}" stroke-width="1.0" />
        <rect x="${(bodyEndX / 2 - 58).toFixed(2)}" y="${bottomBodyY - 9}" width="116" height="15" rx="4" fill="#0B1326" />
        <text x="${(bodyEndX / 2).toFixed(2)}" y="${bottomBodyY + 2}" text-anchor="middle" fill="${palette.dimText}" font-size="10.5" font-weight="600">BODY ${fmtMm(dim.bodyLength)} mm</text>

        <text x="${nutLabelX.toFixed(2)}" y="${(bottomBodyY + 2).toFixed(2)}" text-anchor="middle" fill="${palette.dimText}" font-size="10.5" font-weight="600">NUT ${fmtMm(dim.nutWidth)}mm · ${dim.frets}F</text>
      </g>`;
  }

  const PALETTES = {
    detail: {
      stroke: '#93C5FD',
      accentStroke: '#38BDF8',
      mutedStroke: 'rgba(147, 197, 253, 0.54)',
      subtleStroke: 'rgba(148, 163, 184, 0.36)',
      bodyFill: 'rgba(59, 130, 246, 0.12)',
      headFill: 'rgba(59, 130, 246, 0.15)',
      neckFill: 'rgba(148, 163, 184, 0.18)',
      pickguardFill: 'rgba(226, 232, 240, 0.10)',
      pickguardStroke: 'rgba(186, 230, 253, 0.72)',
      tunerFill: 'rgba(30, 41, 59, 0.78)',
      tunerStroke: '#93C5FD',
      partFill: 'rgba(15, 23, 42, 0.76)',
      holeFill: 'rgba(2, 6, 23, 0.90)',
      fretStroke: 'rgba(226, 232, 240, 0.75)',
      inlayFill: 'rgba(226, 232, 240, 0.26)',
      stringStroke: 'rgba(226, 232, 240, 0.42)',
      centerline: 'rgba(148, 163, 184, 0.36)',
      dimLine: 'rgba(148, 163, 184, 0.72)',
      dimText: '#E2E8F0'
    },
    compareA: {
      stroke: '#60A5FA',
      accentStroke: '#93C5FD',
      mutedStroke: 'rgba(96, 165, 250, 0.58)',
      subtleStroke: 'rgba(96, 165, 250, 0.32)',
      bodyFill: 'rgba(59, 130, 246, 0.14)',
      headFill: 'rgba(59, 130, 246, 0.16)',
      neckFill: 'rgba(59, 130, 246, 0.19)',
      pickguardFill: 'rgba(147, 197, 253, 0.10)',
      pickguardStroke: 'rgba(147, 197, 253, 0.72)',
      tunerFill: 'rgba(30, 58, 138, 0.45)',
      tunerStroke: '#93C5FD',
      partFill: 'rgba(30, 58, 138, 0.38)',
      holeFill: 'rgba(15, 23, 42, 0.65)',
      fretStroke: 'rgba(147, 197, 253, 0.75)',
      inlayFill: 'rgba(147, 197, 253, 0.25)',
      stringStroke: 'rgba(191, 219, 254, 0.36)',
      centerline: 'rgba(96, 165, 250, 0.4)',
      dimLine: 'rgba(147, 197, 253, 0.75)',
      dimText: '#BFDBFE'
    },
    compareB: {
      stroke: '#FB7185',
      accentStroke: '#FDA4AF',
      mutedStroke: 'rgba(251, 113, 133, 0.58)',
      subtleStroke: 'rgba(251, 113, 133, 0.32)',
      bodyFill: 'rgba(244, 63, 94, 0.13)',
      headFill: 'rgba(244, 63, 94, 0.15)',
      neckFill: 'rgba(244, 63, 94, 0.18)',
      pickguardFill: 'rgba(253, 164, 175, 0.10)',
      pickguardStroke: 'rgba(253, 164, 175, 0.72)',
      tunerFill: 'rgba(136, 19, 55, 0.45)',
      tunerStroke: '#FDA4AF',
      partFill: 'rgba(136, 19, 55, 0.36)',
      holeFill: 'rgba(15, 23, 42, 0.65)',
      fretStroke: 'rgba(253, 164, 175, 0.75)',
      inlayFill: 'rgba(253, 164, 175, 0.25)',
      stringStroke: 'rgba(254, 205, 211, 0.36)',
      centerline: 'rgba(251, 113, 133, 0.4)',
      dimLine: 'rgba(253, 164, 175, 0.75)',
      dimText: '#FECDD3'
    },
    compareRawA: {
      stroke: '#E2E8F0',
      accentStroke: '#F8FAFC',
      mutedStroke: 'rgba(226, 232, 240, 0.55)',
      subtleStroke: 'rgba(226, 232, 240, 0.3)',
      bodyFill: 'rgba(226, 232, 240, 0.10)',
      headFill: 'rgba(226, 232, 240, 0.12)',
      neckFill: 'rgba(226, 232, 240, 0.16)',
      pickguardFill: 'rgba(248, 250, 252, 0.08)',
      pickguardStroke: 'rgba(226, 232, 240, 0.68)',
      tunerFill: 'rgba(30, 41, 59, 0.55)',
      tunerStroke: '#E2E8F0',
      partFill: 'rgba(30, 41, 59, 0.48)',
      holeFill: 'rgba(2, 6, 23, 0.7)',
      fretStroke: 'rgba(241, 245, 249, 0.72)',
      inlayFill: 'rgba(241, 245, 249, 0.22)',
      stringStroke: 'rgba(241, 245, 249, 0.34)',
      centerline: 'rgba(226, 232, 240, 0.36)',
      dimLine: 'rgba(226, 232, 240, 0.72)',
      dimText: '#F1F5F9'
    },
    compareRawB: {
      stroke: '#FDE68A',
      accentStroke: '#FEF3C7',
      mutedStroke: 'rgba(253, 230, 138, 0.55)',
      subtleStroke: 'rgba(253, 230, 138, 0.3)',
      bodyFill: 'rgba(251, 191, 36, 0.10)',
      headFill: 'rgba(251, 191, 36, 0.12)',
      neckFill: 'rgba(251, 191, 36, 0.15)',
      pickguardFill: 'rgba(254, 243, 199, 0.08)',
      pickguardStroke: 'rgba(253, 230, 138, 0.68)',
      tunerFill: 'rgba(69, 26, 3, 0.45)',
      tunerStroke: '#FDE68A',
      partFill: 'rgba(69, 26, 3, 0.40)',
      holeFill: 'rgba(2, 6, 23, 0.7)',
      fretStroke: 'rgba(254, 243, 199, 0.72)',
      inlayFill: 'rgba(254, 243, 199, 0.22)',
      stringStroke: 'rgba(254, 243, 199, 0.34)',
      centerline: 'rgba(253, 230, 138, 0.36)',
      dimLine: 'rgba(253, 230, 138, 0.72)',
      dimText: '#FEF3C7'
    }
  };

  function renderDetailBlueprintHtml(guitar) {
    if (!hasValidSpec(guitar)) return '';
    const spec = guitar.blueprintSpec;
    const dim = getDimensions(spec, guitar);
    const acc = getAccuracyInfo(spec);
    const palette = PALETTES.detail;

    const padLeft = 60;
    const padRight = 32;
    const padTop = 66;
    const padBottom = 46;
    const vbX = -padLeft;
    const vbY = -padTop;
    const vbW = dim.totalLength + padLeft + padRight;
    const vbH = dim.bodyWidth + padTop + padBottom;

    const guitarTitle = `${guitar.brand || ''} ${guitar.model || ''}`.trim();
    const ariaLabel = `${guitarTitle} 2D 정밀 실측 도면 (전장 ${fmtMm(dim.totalLength)}mm, 바디폭 ${fmtMm(dim.bodyWidth)}mm, 스케일 ${fmtMm(dim.scaleLength)}mm)`;
    const confText = acc.confidencePct !== null ? ` (${acc.confidencePct}%)` : '';
    const validSources = Array.isArray(spec.sourceUrls)
      ? spec.sourceUrls.map(safeUrl).filter(Boolean).slice(0, 3)
      : [];

    const sourceHtml = validSources.length
      ? `<div class="tp-bp-meta-sources">
           <span>치수 출처</span>
           ${validSources.map((u, idx) => `<a href="${escapeHtml(u)}" target="_blank" rel="noopener noreferrer" class="tp-bp-source-link">${escapeHtml(new URL(u).hostname.replace(/^www\./, ''))}${validSources.length > 1 ? ` #${idx + 1}` : ''}</a>`).join('')}
         </div>`
      : '';

    return `
      <div class="tp-bp2d-card" data-accuracy-source="${escapeHtml(acc.code)}">
        <div class="tp-bp2d-header">
          <div class="tp-bp2d-badges">
            <span class="tp-pill tp-bp-acc-badge ${acc.badgeClass}">${escapeHtml(acc.label)}${escapeHtml(confText)}</span>
            <span class="tp-bp2d-coord-tag tp-tabular">mm_top_down_v2</span>
          </div>
          <div class="tp-bp2d-specs tp-tabular">
            <span>전장 ${fmtMm(dim.totalLength)}mm</span>
            <span aria-hidden="true">·</span>
            <span>바디폭 ${fmtMm(dim.bodyWidth)}mm</span>
            <span aria-hidden="true">·</span>
            <span>두께 ${fmtMm(dim.bodyThickness)}mm</span>
            <span aria-hidden="true">·</span>
            <span>스케일 ${fmtMm(dim.scaleLength)}mm</span>
            <span aria-hidden="true">·</span>
            <span>${dim.frets}F</span>
          </div>
        </div>
        <div class="tp-bp2d-stage">
          <svg class="tp-bp2d-svg" viewBox="${vbX.toFixed(1)} ${vbY.toFixed(1)} ${vbW.toFixed(1)} ${vbH.toFixed(1)}" role="img" aria-label="${escapeHtml(ariaLabel)}" focusable="false" preserveAspectRatio="xMidYMid meet">
            <title>${escapeHtml(ariaLabel)}</title>
            ${buildGuitarGeometrySvg(spec, palette, { showControlLabels: true, guitar })}
            ${buildDimensionAnnotationsSvg(dim, palette)}
          </svg>
        </div>
        ${sourceHtml}
      </div>`;
  }

  /**
   * Renders a pure 0..totalLength x 0..bodyWidth SVG layer for the Compare stage.
   * Because the viewBox has zero extra padding, placing this SVG in a container
   * sized (totalLength * pxPerMm) x (bodyWidth * pxPerMm) guarantees exact 1:1
   * pxPerMm alignment across nut / bridge / center modes.
   */
  function renderCompareLayerSvg(guitar, slot, useTint) {
    if (!hasValidSpec(guitar)) return '';
    const spec = guitar.blueprintSpec;
    const dim = getDimensions(spec, guitar);
    const isA = slot === 'A';
    const palette = useTint
      ? (isA ? PALETTES.compareA : PALETTES.compareB)
      : (isA ? PALETTES.compareRawA : PALETTES.compareRawB);
    const title = `[${isA ? 'A' : 'B'}] ${guitar.brand || ''} ${guitar.model || ''}`.trim();

    return `
      <svg class="tp-bp-svg-layer" data-slot="${isA ? 'A' : 'B'}" viewBox="0 0 ${dim.totalLength.toFixed(2)} ${dim.bodyWidth.toFixed(2)}" width="100%" height="100%" preserveAspectRatio="xMidYMid meet" overflow="visible" aria-label="${escapeHtml(title)} 2D 도면 레이어" focusable="false">
        ${buildGuitarGeometrySvg(spec, palette, { showControlLabels: false, guitar })}
      </svg>`;
  }

  window.TPBlueprint2D = {
    hasValidSpec,
    normalizeSpecToV2,
    mirrorSvgPathX,
    getDimensions,
    getAccuracyInfo,
    getAnchorXMm,
    getCanvasDimsMm,
    fretDistanceMm,
    neckWidthAtDist,
    sampleSvgPathPoints,
    getContourYBoundsAtX,
    pointInPolygon2D,
    polygonSignedArea2D,
    isFloydRoseGuitar,
    resolveBridgeKind,
    isBoltOnGuitar,
    resolveKnobStyle,
    computePickguardScrewPositions,
    inferHeadstockStyle,
    resolveTuners,
    mapStringsToTuners,
    renderDetailBlueprintHtml,
    renderCompareLayerSvg
  };
})();
