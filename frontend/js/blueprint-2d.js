/* =====================================================================
   TonePick Parametric 2D SVG Blueprint Renderer (mm_top_down_v1)
   - Implements docs/CONTRACT.md Section 3.5 (blueprintSpec)
   - Coordinate system: X = 0 (headstock tip) .. totalLength (body tail),
     Y = 0 .. bodyWidth, centerline Y = bodyWidth / 2
   - Axis convention (confirmed CONTRACT 3.5):
     pickups[] & bridge: widthMm = X-axis (string direction),
                         heightMm = Y-axis (perpendicular to strings)
   - Classic script (zero build, zero dependencies)
   ===================================================================== */
(function () {
  'use strict';

  const INLAY_FRETS = [3, 5, 7, 9, 12, 15, 17, 19, 21, 24];
  const DOUBLE_INLAY_FRETS = new Set([12, 24]);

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
    const cleaned = d.replace(/[^0-9eE.+\-,\sMmLlHhVvCcSsQqTtAaZz]/g, '').trim();
    return cleaned;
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

  function hasValidSpec(guitar) {
    if (!guitar || typeof guitar !== 'object') return false;
    const spec = guitar.blueprintSpec;
    if (!spec || typeof spec !== 'object') return false;
    const space = spec.coordinateSpace || spec.coordinateSystem || 'mm_top_down_v1';
    if (space !== 'mm_top_down_v1') return false;
    const dim = spec.dimensionsMm;
    if (!dim || typeof dim !== 'object') return false;
    return num(dim.totalLength, 0) > 100 &&
      num(dim.bodyWidth, 0) > 80 &&
      num(dim.scaleLength, 0) > 200;
  }

  function getDimensions(spec) {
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
    const bridgeSaddleX = nutXMm + scaleLength;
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
      bridgeSaddleX,
      centerY: bodyWidth / 2
    };
  }

  /**
   * 12th-root equal temperament fret distance from nut:
   * d_n = L - L / 2^(n / 12)
   */
  function fretDistanceMm(scaleLength, fretNumber) {
    return scaleLength - scaleLength / Math.pow(2, fretNumber / 12);
  }

  function neckWidthAtDist(dim, distFromNut) {
    const halfScale = dim.scaleLength / 2;
    const slope = (dim.neckWidth12f - dim.nutWidth) / (halfScale || 324);
    return Math.max(20, dim.nutWidth + slope * distFromNut);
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
      const dim = getDimensions(guitar.blueprintSpec);
      if (alignMode === 'nut') return dim.nutXMm;
      if (alignMode === 'bridge') return dim.bridgeSaddleX;
      return dim.totalLength / 2;
    }
    const len = num(guitar && guitar.lengthMm, 984);
    if (alignMode === 'nut') return 175;
    if (alignMode === 'bridge') return len - 145;
    return len / 2;
  }

  function getCanvasDimsMm(guitar) {
    if (hasValidSpec(guitar)) {
      const dim = getDimensions(guitar.blueprintSpec);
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
      nutXMm: 175,
      bridgeXMm: len - 145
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
            fill="${palette.holeFill}" stroke="${palette.stroke}" stroke-width="1.6" />
          <ellipse cx="${x.toFixed(2)}" cy="${y.toFixed(2)}" rx="${(rx + 6).toFixed(2)}" ry="${(ry + 6).toFixed(2)}"
            fill="none" stroke="${palette.mutedStroke}" stroke-width="1.0" stroke-dasharray="3 2" />
          <ellipse cx="${x.toFixed(2)}" cy="${y.toFixed(2)}" rx="${(rx + 10.5).toFixed(2)}" ry="${(ry + 10.5).toFixed(2)}"
            fill="none" stroke="${palette.subtleStroke}" stroke-width="0.8" />
          <line x1="${(x - rOuter - 12).toFixed(2)}" y1="${y.toFixed(2)}" x2="${(x + rOuter + 12).toFixed(2)}" y2="${y.toFixed(2)}"
            stroke="${palette.subtleStroke}" stroke-width="0.6" stroke-dasharray="4 3" />
          <line x1="${x.toFixed(2)}" y1="${(y - rOuter - 12).toFixed(2)}" x2="${x.toFixed(2)}" y2="${(y + rOuter + 12).toFixed(2)}"
            stroke="${palette.subtleStroke}" stroke-width="0.6" stroke-dasharray="4 3" />
        </g>`;
    }

    const left = x - w / 2;
    const top = y - h / 2;
    const rxCorner = type === 'single' ? Math.min(w / 2, 7) : (type === 'p90' ? 5 : 3.5);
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

    const midDivider = type === 'humbucker'
      ? `<line x1="${x.toFixed(2)}" y1="${(top + 2).toFixed(2)}" x2="${x.toFixed(2)}" y2="${(top + h - 2).toFixed(2)}" stroke="${palette.mutedStroke}" stroke-width="0.9" />`
      : '';

    return `
      <g class="tp-svg-pickup" data-slot="${escapeHtml(p.slot || '')}" data-type="${escapeHtml(type)}"${transform}>
        <rect x="${left.toFixed(2)}" y="${top.toFixed(2)}" width="${w.toFixed(2)}" height="${h.toFixed(2)}" rx="${rxCorner.toFixed(2)}"
          fill="${palette.partFill}" stroke="${palette.stroke}" stroke-width="1.35" />
        ${midDivider}
        ${poles}
      </g>`;
  }

  function buildControlSvg(c, palette, showLabels) {
    const x = num(c.xMm, 0);
    const y = num(c.yMm, 0);
    const dia = Math.max(6, num(c.diameterMm, 18));
    const r = dia / 2;
    const type = String(c.type || 'volume').toLowerCase();

    if (type === 'switch') {
      const slotLen = Math.max(18, dia * 1.35);
      const slotW = Math.max(5, dia * 0.34);
      return `
        <g class="tp-svg-control" data-type="switch">
          <rect x="${(x - slotLen / 2).toFixed(2)}" y="${(y - slotW / 2).toFixed(2)}" width="${slotLen.toFixed(2)}" height="${slotW.toFixed(2)}" rx="${(slotW / 2).toFixed(2)}"
            fill="${palette.partFill}" stroke="${palette.stroke}" stroke-width="1.2" />
          <circle cx="${x.toFixed(2)}" cy="${y.toFixed(2)}" r="${Math.max(2.6, slotW * 0.6).toFixed(2)}"
            fill="${palette.accentStroke}" fill-opacity="0.35" stroke="${palette.stroke}" stroke-width="1.1" />
        </g>`;
    }

    if (type === 'jack') {
      return `
        <g class="tp-svg-control" data-type="jack">
          <circle cx="${x.toFixed(2)}" cy="${y.toFixed(2)}" r="${r.toFixed(2)}" fill="${palette.partFill}" stroke="${palette.stroke}" stroke-width="1.2" />
          <circle cx="${x.toFixed(2)}" cy="${y.toFixed(2)}" r="${(r * 0.45).toFixed(2)}" fill="none" stroke="${palette.accentStroke}" stroke-width="1.0" />
        </g>`;
    }

    const shortLabel = type === 'volume' ? 'V' : (type === 'tone' ? 'T' : '');
    return `
      <g class="tp-svg-control" data-type="${escapeHtml(type)}">
        <circle cx="${x.toFixed(2)}" cy="${y.toFixed(2)}" r="${r.toFixed(2)}" fill="${palette.partFill}" stroke="${palette.stroke}" stroke-width="1.3" />
        <circle cx="${x.toFixed(2)}" cy="${y.toFixed(2)}" r="${(r * 0.62).toFixed(2)}" fill="none" stroke="${palette.mutedStroke}" stroke-width="0.85" />
        <line x1="${x.toFixed(2)}" y1="${y.toFixed(2)}" x2="${(x + r * 0.65).toFixed(2)}" y2="${(y - r * 0.35).toFixed(2)}" stroke="${palette.accentStroke}" stroke-width="1.0" />
        ${showLabels && shortLabel ? `<text x="${x.toFixed(2)}" y="${(y + r + 10).toFixed(2)}" text-anchor="middle" fill="${palette.dimText}" font-size="8.5" font-weight="600">${shortLabel}</text>` : ''}
      </g>`;
  }

  function buildBridgeSvg(b, dim, palette) {
    if (!b || typeof b !== 'object') return '';
    const x = num(b.xMm, dim.bridgeSaddleX);
    const y = num(b.yMm, dim.centerY);
    // CONTRACT 3.5 confirmed axis convention:
    // widthMm = X-axis (string direction), heightMm = Y-axis (perpendicular to strings)
    const w = Math.max(10, num(b.widthMm, 42));
    const h = Math.max(30, num(b.heightMm, 74));
    const type = String(b.type || '2-point-tremolo').toLowerCase();
    const left = x - w / 2;
    const top = y - h / 2;
    const saddleX = dim.bridgeSaddleX;
    const stringSpread = Math.min(h * 0.72, 54);

    let details = '';
    if (type === 'tune-o-matic') {
      const tomW = Math.min(14, w * 0.34);
      const tailW = Math.min(16, w * 0.38);
      const tomX = saddleX - tomW / 2;
      const tailX = saddleX + Math.max(20, w * 0.58) - tailW / 2;
      details = `
        <rect x="${tomX.toFixed(2)}" y="${top.toFixed(2)}" width="${tomW.toFixed(2)}" height="${h.toFixed(2)}" rx="2.5"
          fill="${palette.partFill}" stroke="${palette.stroke}" stroke-width="1.35" />
        <rect x="${tailX.toFixed(2)}" y="${(top + 3).toFixed(2)}" width="${tailW.toFixed(2)}" height="${(h - 6).toFixed(2)}" rx="4"
          fill="${palette.partFill}" stroke="${palette.stroke}" stroke-width="1.25" />
        <circle cx="${saddleX.toFixed(2)}" cy="${(top + 5).toFixed(2)}" r="2.8" fill="none" stroke="${palette.accentStroke}" stroke-width="1" />
        <circle cx="${saddleX.toFixed(2)}" cy="${(top + h - 5).toFixed(2)}" r="2.8" fill="none" stroke="${palette.accentStroke}" stroke-width="1" />
        <circle cx="${(tailX + tailW / 2).toFixed(2)}" cy="${(top + 7).toFixed(2)}" r="3.4" fill="none" stroke="${palette.accentStroke}" stroke-width="1" />
        <circle cx="${(tailX + tailW / 2).toFixed(2)}" cy="${(top + h - 7).toFixed(2)}" r="3.4" fill="none" stroke="${palette.accentStroke}" stroke-width="1" />
      `;
    } else if (type === 'acoustic-saddle') {
      const wingH = h;
      const saddleBarX = saddleX;
      let pins = '';
      for (let i = 0; i < 6; i++) {
        const py = y - stringSpread / 2 + (stringSpread * i) / 5;
        pins += `<circle cx="${(saddleBarX + Math.min(11, w * 0.3)).toFixed(2)}" cy="${py.toFixed(2)}" r="2.2" fill="none" stroke="${palette.accentStroke}" stroke-width="0.95" />`;
      }
      details = `
        <path d="M ${left.toFixed(2)} ${(y - wingH * 0.32).toFixed(2)}
                 L ${(left + w * 0.25).toFixed(2)} ${(top).toFixed(2)}
                 L ${(left + w * 0.85).toFixed(2)} ${(top + wingH * 0.08).toFixed(2)}
                 L ${(left + w).toFixed(2)} ${(y - wingH * 0.36).toFixed(2)}
                 L ${(left + w).toFixed(2)} ${(y + wingH * 0.36).toFixed(2)}
                 L ${(left + w * 0.85).toFixed(2)} ${(top + wingH * 0.92).toFixed(2)}
                 L ${(left + w * 0.25).toFixed(2)} ${(top + wingH).toFixed(2)}
                 L ${left.toFixed(2)} ${(y + wingH * 0.32).toFixed(2)} Z"
          fill="${palette.partFill}" stroke="${palette.stroke}" stroke-width="1.4" />
        <line x1="${(saddleBarX - 1.2).toFixed(2)}" y1="${(y - stringSpread * 0.56).toFixed(2)}"
              x2="${(saddleBarX + 1.8).toFixed(2)}" y2="${(y + stringSpread * 0.56).toFixed(2)}"
          stroke="${palette.accentStroke}" stroke-width="2.4" stroke-linecap="round" />
        ${pins}
      `;
    } else {
      let saddles = '';
      const saddleBoxW = Math.min(14, w * 0.35);
      const saddleBoxH = (stringSpread / 6) * 0.82;
      for (let i = 0; i < 6; i++) {
        const py = y - stringSpread / 2 + (stringSpread * i) / 5;
        saddles += `<rect x="${(saddleX - saddleBoxW * 0.4).toFixed(2)}" y="${(py - saddleBoxH / 2).toFixed(2)}" width="${saddleBoxW.toFixed(2)}" height="${saddleBoxH.toFixed(2)}" rx="1.2" fill="none" stroke="${palette.accentStroke}" stroke-width="0.95" />`;
      }
      const tremSocket = (type.includes('tremolo') || type.includes('vibrato'))
        ? `<circle cx="${(left + w * 0.24).toFixed(2)}" cy="${(top + h - 8).toFixed(2)}" r="3.1" fill="none" stroke="${palette.accentStroke}" stroke-width="1.1" />`
        : '';
      details = `
        <rect x="${left.toFixed(2)}" y="${top.toFixed(2)}" width="${w.toFixed(2)}" height="${h.toFixed(2)}" rx="3.5"
          fill="${palette.partFill}" stroke="${palette.stroke}" stroke-width="1.4" />
        ${saddles}
        ${tremSocket}
      `;
    }

    return `
      <g class="tp-svg-bridge" data-type="${escapeHtml(type)}">
        ${details}
        <line x1="${saddleX.toFixed(2)}" y1="${(top - 7).toFixed(2)}" x2="${saddleX.toFixed(2)}" y2="${(top + h + 7).toFixed(2)}"
          stroke="${palette.accentStroke}" stroke-width="1.0" stroke-dasharray="3 2" />
      </g>`;
  }

  function buildGuitarGeometrySvg(spec, palette, opts) {
    opts = opts || {};
    const dim = getDimensions(spec);
    const bodyPath = safeSvgPath(spec.bodyContourSvgPath);
    const headPath = safeSvgPath(spec.headstockContourSvgPath);
    const cy = dim.centerY;

    // Fret positions using 12th-root formula
    const fretXs = [dim.nutXMm];
    for (let n = 1; n <= dim.frets; n++) {
      fretXs.push(dim.nutXMm + fretDistanceMm(dim.scaleLength, n));
    }
    const lastFretDist = fretDistanceMm(dim.scaleLength, dim.frets);
    const fretboardEndX = dim.nutXMm + lastFretDist + 6;
    const wNut = dim.nutWidth;
    const wEnd = neckWidthAtDist(dim, lastFretDist + 6);

    const neckPoints = [
      `${dim.nutXMm.toFixed(2)},${(cy - wNut / 2).toFixed(2)}`,
      `${fretboardEndX.toFixed(2)},${(cy - wEnd / 2).toFixed(2)}`,
      `${fretboardEndX.toFixed(2)},${(cy + wEnd / 2).toFixed(2)}`,
      `${dim.nutXMm.toFixed(2)},${(cy + wNut / 2).toFixed(2)}`
    ].join(' ');

    // Fret lines
    let fretsSvg = '';
    for (let n = 1; n <= dim.frets; n++) {
      const dist = fretDistanceMm(dim.scaleLength, n);
      const fx = dim.nutXMm + dist;
      const halfW = neckWidthAtDist(dim, dist) / 2;
      const sw = n === 12 ? 1.25 : 0.8;
      fretsSvg += `<line x1="${fx.toFixed(2)}" y1="${(cy - halfW).toFixed(2)}" x2="${fx.toFixed(2)}" y2="${(cy + halfW).toFixed(2)}" stroke="${palette.fretStroke}" stroke-width="${sw}" />`;
    }

    // Subtle drafting inlays
    let inlaysSvg = '';
    for (let i = 0; i < INLAY_FRETS.length; i++) {
      const f = INLAY_FRETS[i];
      if (f > dim.frets) continue;
      const midX = (fretXs[f - 1] + fretXs[f]) / 2;
      const midW = neckWidthAtDist(dim, midX - dim.nutXMm);
      if (DOUBLE_INLAY_FRETS.has(f)) {
        const off = midW * 0.24;
        inlaysSvg += `<circle cx="${midX.toFixed(2)}" cy="${(cy - off).toFixed(2)}" r="2.2" fill="${palette.inlayFill}" stroke="${palette.fretStroke}" stroke-width="0.65" />`;
        inlaysSvg += `<circle cx="${midX.toFixed(2)}" cy="${(cy + off).toFixed(2)}" r="2.2" fill="${palette.inlayFill}" stroke="${palette.fretStroke}" stroke-width="0.65" />`;
      } else {
        inlaysSvg += `<circle cx="${midX.toFixed(2)}" cy="${cy.toFixed(2)}" r="2.4" fill="${palette.inlayFill}" stroke="${palette.fretStroke}" stroke-width="0.65" />`;
      }
    }

    // 6 string guide lines from nut to bridge saddle
    const nutSpread = wNut * 0.80;
    const bridgeH = spec.bridge && num(spec.bridge.heightMm, 74) ? num(spec.bridge.heightMm, 74) : 74;
    const bridgeSpread = Math.min(bridgeH * 0.72, 54);
    let stringsSvg = '';
    for (let s = 0; s < 6; s++) {
      const y1 = cy - nutSpread / 2 + (nutSpread * s) / 5;
      const y2 = cy - bridgeSpread / 2 + (bridgeSpread * s) / 5;
      stringsSvg += `<line x1="${dim.nutXMm.toFixed(2)}" y1="${y1.toFixed(2)}" x2="${dim.bridgeSaddleX.toFixed(2)}" y2="${y2.toFixed(2)}" stroke="${palette.stringStroke}" stroke-width="${(0.45 + (5 - s) * 0.08).toFixed(2)}" />`;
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
    const controlsSvg = Array.isArray(spec.controls)
      ? spec.controls.map((c) => buildControlSvg(c, palette, !!opts.showControlLabels)).join('')
      : '';
    const bridgeSvg = buildBridgeSvg(spec.bridge, dim, palette);

    return `
      <g class="tp-svg-guitar-root">
        <line x1="0" y1="${cy.toFixed(2)}" x2="${dim.totalLength.toFixed(2)}" y2="${cy.toFixed(2)}"
          stroke="${palette.centerline}" stroke-width="0.7" stroke-dasharray="10 5 2 5" />
        ${bodyPath ? `<path class="tp-svg-body" d="${bodyPath}" fill="${palette.bodyFill}" stroke="${palette.stroke}" stroke-width="2.2" stroke-linejoin="round" />` : ''}
        ${soundholesSvg}
        ${headPath ? `<path class="tp-svg-headstock" d="${headPath}" fill="${palette.headFill}" stroke="${palette.stroke}" stroke-width="1.9" stroke-linejoin="round" />` : ''}
        <polygon class="tp-svg-neck" points="${neckPoints}" fill="${palette.neckFill}" stroke="${palette.stroke}" stroke-width="1.5" />
        <line class="tp-svg-nut" x1="${dim.nutXMm.toFixed(2)}" y1="${(cy - wNut / 2 - 2).toFixed(2)}" x2="${dim.nutXMm.toFixed(2)}" y2="${(cy + wNut / 2 + 2).toFixed(2)}"
          stroke="${palette.accentStroke}" stroke-width="2.6" stroke-linecap="round" />
        ${inlaysSvg}
        ${fretsSvg}
        ${pickupsSvg}
        ${controlsSvg}
        ${bridgeSvg}
        ${stringsSvg}
      </g>`;
  }

  function buildDimensionAnnotationsSvg(dim, palette) {
    const topTotalY = -44;
    const topScaleY = -20;
    const rightWidthX = dim.totalLength + 28;
    const bottomBodyY = dim.bodyWidth + 24;
    const bodyStartX = Math.max(0, dim.totalLength - dim.bodyLength);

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

        <!-- Scale Length (Nut -> Bridge Saddle) -->
        <line x1="${dim.nutXMm.toFixed(2)}" y1="${(dim.centerY - dim.nutWidth / 2).toFixed(2)}" x2="${dim.nutXMm.toFixed(2)}" y2="${topScaleY - 4}" stroke="${palette.accentStroke}" stroke-width="0.75" stroke-dasharray="3 2" />
        <line x1="${dim.bridgeSaddleX.toFixed(2)}" y1="${(dim.centerY - 40).toFixed(2)}" x2="${dim.bridgeSaddleX.toFixed(2)}" y2="${topScaleY - 4}" stroke="${palette.accentStroke}" stroke-width="0.75" stroke-dasharray="3 2" />
        <line x1="${dim.nutXMm.toFixed(2)}" y1="${topScaleY}" x2="${dim.bridgeSaddleX.toFixed(2)}" y2="${topScaleY}" stroke="${palette.accentStroke}" stroke-width="1.15" />
        <circle cx="${dim.nutXMm.toFixed(2)}" cy="${topScaleY}" r="2.5" fill="${palette.accentStroke}" />
        <circle cx="${dim.bridgeSaddleX.toFixed(2)}" cy="${topScaleY}" r="2.5" fill="${palette.accentStroke}" />
        <rect x="${((dim.nutXMm + dim.bridgeSaddleX) / 2 - 64).toFixed(2)}" y="${topScaleY - 10}" width="128" height="15" rx="4" fill="#0B1326" />
        <text x="${((dim.nutXMm + dim.bridgeSaddleX) / 2).toFixed(2)}" y="${topScaleY + 1}" text-anchor="middle" fill="${palette.accentStroke}" font-size="11" font-weight="700">SCALE ${fmtMm(dim.scaleLength)} mm</text>

        <!-- Body Width -->
        <line x1="${dim.totalLength.toFixed(2)}" y1="0" x2="${rightWidthX + 6}" y2="0" stroke="${palette.dimLine}" stroke-width="0.75" stroke-dasharray="2 2" />
        <line x1="${dim.totalLength.toFixed(2)}" y1="${dim.bodyWidth.toFixed(2)}" x2="${rightWidthX + 6}" y2="${dim.bodyWidth.toFixed(2)}" stroke="${palette.dimLine}" stroke-width="0.75" stroke-dasharray="2 2" />
        <line x1="${rightWidthX}" y1="0" x2="${rightWidthX}" y2="${dim.bodyWidth.toFixed(2)}" stroke="${palette.dimLine}" stroke-width="1.1" />
        <line x1="${rightWidthX - 4}" y1="0" x2="${rightWidthX + 4}" y2="0" stroke="${palette.dimLine}" stroke-width="1.2" />
        <line x1="${rightWidthX - 4}" y1="${dim.bodyWidth.toFixed(2)}" x2="${rightWidthX + 4}" y2="${dim.bodyWidth.toFixed(2)}" stroke="${palette.dimLine}" stroke-width="1.2" />
        <text x="${(rightWidthX + 14).toFixed(2)}" y="${(dim.bodyWidth / 2).toFixed(2)}" text-anchor="middle" fill="${palette.dimText}" font-size="11.5" font-weight="700" transform="rotate(90 ${(rightWidthX + 14).toFixed(2)} ${(dim.bodyWidth / 2).toFixed(2)})">W ${fmtMm(dim.bodyWidth)} mm</text>

        <!-- Body Length + Nut Width -->
        <line x1="${bodyStartX.toFixed(2)}" y1="${dim.bodyWidth.toFixed(2)}" x2="${bodyStartX.toFixed(2)}" y2="${bottomBodyY + 4}" stroke="${palette.dimLine}" stroke-width="0.75" stroke-dasharray="2 2" />
        <line x1="${dim.totalLength.toFixed(2)}" y1="${dim.bodyWidth.toFixed(2)}" x2="${dim.totalLength.toFixed(2)}" y2="${bottomBodyY + 4}" stroke="${palette.dimLine}" stroke-width="0.75" stroke-dasharray="2 2" />
        <line x1="${bodyStartX.toFixed(2)}" y1="${bottomBodyY}" x2="${dim.totalLength.toFixed(2)}" y2="${bottomBodyY}" stroke="${palette.dimLine}" stroke-width="1.0" />
        <rect x="${((bodyStartX + dim.totalLength) / 2 - 58).toFixed(2)}" y="${bottomBodyY - 9}" width="116" height="15" rx="4" fill="#0B1326" />
        <text x="${((bodyStartX + dim.totalLength) / 2).toFixed(2)}" y="${bottomBodyY + 2}" text-anchor="middle" fill="${palette.dimText}" font-size="10.5" font-weight="600">BODY ${fmtMm(dim.bodyLength)} mm</text>

        <text x="${dim.nutXMm.toFixed(2)}" y="${(bottomBodyY + 2).toFixed(2)}" text-anchor="middle" fill="${palette.dimText}" font-size="10.5" font-weight="600">NUT ${fmtMm(dim.nutWidth)}mm · ${dim.frets}F</text>
      </g>`;
  }

  const PALETTES = {
    detail: {
      stroke: '#93C5FD',
      accentStroke: '#38BDF8',
      mutedStroke: 'rgba(147, 197, 253, 0.52)',
      subtleStroke: 'rgba(148, 163, 184, 0.34)',
      bodyFill: 'rgba(59, 130, 246, 0.12)',
      headFill: 'rgba(59, 130, 246, 0.14)',
      neckFill: 'rgba(148, 163, 184, 0.15)',
      partFill: 'rgba(15, 23, 42, 0.72)',
      holeFill: 'rgba(2, 6, 23, 0.88)',
      fretStroke: 'rgba(226, 232, 240, 0.72)',
      inlayFill: 'rgba(226, 232, 240, 0.22)',
      stringStroke: 'rgba(226, 232, 240, 0.34)',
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
      neckFill: 'rgba(59, 130, 246, 0.18)',
      partFill: 'rgba(30, 58, 138, 0.36)',
      holeFill: 'rgba(15, 23, 42, 0.65)',
      fretStroke: 'rgba(147, 197, 253, 0.75)',
      inlayFill: 'rgba(147, 197, 253, 0.25)',
      stringStroke: 'rgba(191, 219, 254, 0.32)',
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
      neckFill: 'rgba(244, 63, 94, 0.17)',
      partFill: 'rgba(136, 19, 55, 0.34)',
      holeFill: 'rgba(15, 23, 42, 0.65)',
      fretStroke: 'rgba(253, 164, 175, 0.75)',
      inlayFill: 'rgba(253, 164, 175, 0.25)',
      stringStroke: 'rgba(254, 205, 211, 0.32)',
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
      neckFill: 'rgba(226, 232, 240, 0.15)',
      partFill: 'rgba(30, 41, 59, 0.45)',
      holeFill: 'rgba(2, 6, 23, 0.7)',
      fretStroke: 'rgba(241, 245, 249, 0.72)',
      inlayFill: 'rgba(241, 245, 249, 0.22)',
      stringStroke: 'rgba(241, 245, 249, 0.28)',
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
      neckFill: 'rgba(251, 191, 36, 0.14)',
      partFill: 'rgba(69, 26, 3, 0.38)',
      holeFill: 'rgba(2, 6, 23, 0.7)',
      fretStroke: 'rgba(254, 243, 199, 0.72)',
      inlayFill: 'rgba(254, 243, 199, 0.22)',
      stringStroke: 'rgba(254, 243, 199, 0.28)',
      centerline: 'rgba(253, 230, 138, 0.36)',
      dimLine: 'rgba(253, 230, 138, 0.72)',
      dimText: '#FEF3C7'
    }
  };

  function renderDetailBlueprintHtml(guitar) {
    if (!hasValidSpec(guitar)) return '';
    const spec = guitar.blueprintSpec;
    const dim = getDimensions(spec);
    const acc = getAccuracyInfo(spec);
    const palette = PALETTES.detail;

    const padLeft = 24;
    const padRight = 64;
    const padTop = 64;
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
            <span class="tp-bp2d-coord-tag tp-tabular">mm_top_down_v1</span>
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
            ${buildGuitarGeometrySvg(spec, palette, { showControlLabels: true })}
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
    const dim = getDimensions(spec);
    const isA = slot === 'A';
    const palette = useTint
      ? (isA ? PALETTES.compareA : PALETTES.compareB)
      : (isA ? PALETTES.compareRawA : PALETTES.compareRawB);
    const title = `[${isA ? 'A' : 'B'}] ${guitar.brand || ''} ${guitar.model || ''}`.trim();

    return `
      <svg class="tp-bp-svg-layer" data-slot="${isA ? 'A' : 'B'}" viewBox="0 0 ${dim.totalLength.toFixed(2)} ${dim.bodyWidth.toFixed(2)}" width="100%" height="100%" preserveAspectRatio="xMidYMid meet" overflow="visible" aria-label="${escapeHtml(title)} 2D 도면 레이어" focusable="false">
        ${buildGuitarGeometrySvg(spec, palette, { showControlLabels: false })}
      </svg>`;
  }

  window.TPBlueprint2D = {
    hasValidSpec,
    getDimensions,
    getAccuracyInfo,
    getAnchorXMm,
    getCanvasDimsMm,
    fretDistanceMm,
    neckWidthAtDist,
    renderDetailBlueprintHtml,
    renderCompareLayerSvg
  };
})();
