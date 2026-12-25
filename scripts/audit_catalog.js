#!/usr/bin/env node
/**
 * 카탈로그 검수(감사) 스크립트. 읽기 전용(데이터는 수정하지 않고 보고서만 쓴다).
 *
 * 사용:  node scripts/audit_catalog.js [--no-network]
 *  점검 항목
 *   - 필수 값(id/brand/model), id 중복, 같은 브랜드+모델 중복
 *   - 물리 범위(scaleMm / lengthMm / widthMm), 가격 범위, https URL 형식
 *   - 판매중인데 가격/이미지/사양이 없는 항목 집계
 *   - 중고 전용(중고존재) 항목에 신품 표식이 섞이지 않았는지
 *   - reviews.*.json 배열 스키마, https 출처 URL, 평점 범위(0~5) 검증
 *   - blueprints.*.json 배열 스키마, mm_top_down_v2 좌표계·SVG Path·브릿지 정합성 검증
 *   - 전체 제조사 대비 모델·공식·가격·리뷰 커버리지 통계 집계
 *   - 이미지 / 공식 페이지 / 도면 URL 실제 응답 (403 은 '확인 불가'로 따로 집계)
 *  결과: backend/data/audit_report.json
 */
const fs = require("fs");
const path = require("path");

const DATA = path.join(__dirname, "..", "backend", "data");
const NO_NET = process.argv.includes("--no-network");
const files = fs
  .readdirSync(DATA)
  .filter((f) => /^guitars.*\.json$/.test(f) && f !== "audit_report.json")
  .sort();
const reviewFiles = fs
  .readdirSync(DATA)
  .filter((f) => /^reviews.*\.json$/.test(f))
  .sort();
const blueprintFiles = fs
  .readdirSync(DATA)
  .filter((f) => /^blueprints.*\.json$/.test(f))
  .sort();

const records = [];
for (const f of files) {
  for (const r of JSON.parse(fs.readFileSync(path.join(DATA, f), "utf8"))) records.push({ ...r, __file: f });
}

const issues = [];
const add = (r, severity, problem) =>
  issues.push({ id: r.id || "", brand: r.brand || "", model: r.model || "", file: r.__file || "", severity, problem });
const isHttps = (u) => {
  try {
    return new URL(u).protocol === "https:";
  } catch (e) {
    return false;
  }
};
const isPlainObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const norm = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9가-힣]+/g, "");

const seenId = new Map();
const seenName = new Map();
const recordsById = new Map();
const recordsByName = new Map();
let duplicateBrandModelCount = 0;

for (const r of records) {
  if (!r.id || !r.brand || !r.model) {
    add(r, "error", "필수 값(id/brand/model) 누락");
    continue;
  }
  if (seenId.has(r.id)) add(r, "error", "id 중복 (" + seenId.get(r.id) + ")");
  else {
    seenId.set(r.id, r.__file);
    recordsById.set(r.id, r);
  }
  const nk = norm(r.brand) + "|" + norm(r.model);
  if (seenName.has(nk)) {
    duplicateBrandModelCount++;
    add(r, "warn", "같은 브랜드+모델 중복 (" + seenName.get(nk) + ")");
  } else {
    seenName.set(nk, r.id);
    recordsByName.set(nk, r);
  }
  for (const [k, lo, hi] of [
    ["scaleMm", 550, 762],
    ["lengthMm", 600, 1250],
    ["widthMm", 200, 460],
  ]) {
    if (r[k] && (r[k] < lo || r[k] > hi)) add(r, "error", `${k}=${r[k]} 물리 범위(${lo}~${hi}) 밖`);
  }
  if (r.guitarType !== undefined) {
    if (r.guitarType !== "electric" && r.guitarType !== "acoustic") {
      add(r, "error", `guitarType 허용값('electric'|'acoustic') 위반: ${r.guitarType}`);
    }
  } else {
    add(r, "info", "guitarType 미기재 (확정 불가)");
  }
  if (r.acousticSubtype !== undefined) {
    if (r.guitarType !== "acoustic") {
      add(r, "error", `acousticSubtype 은 guitarType='acoustic' 항목에만 허용됨 (현재: ${r.guitarType || "없음"})`);
    } else if (!["steel", "classical", "electro"].includes(r.acousticSubtype)) {
      add(r, "error", `acousticSubtype 허용값('steel'|'classical'|'electro') 위반: ${r.acousticSubtype}`);
    }
  }
  if (r.priceKrw && (r.priceKrw < 10000 || r.priceKrw > 100000000)) add(r, "error", "priceKrw 범위 이상: " + r.priceKrw);
  if (r.priceUsd && (r.priceUsd < 20 || r.priceUsd > 500000)) add(r, "error", "priceUsd 범위 이상: " + r.priceUsd);
  for (const k of ["imageUrl", "officialUrl", "blueprintUrl", "priceSourceUrl"]) {
    if (r[k] && !isHttps(r[k])) add(r, "error", k + " 가 https 가 아님");
  }
  if (r.saleStatus === "중고존재" && /new|신품/i.test(String(r.sourceNote || ""))) {
    add(r, "error", "중고 전용 항목에 신품 표식");
  }
  if (r.saleStatus === "판매중" && r.dataStatus === "official") {
    if (!r.imageUrl) add(r, "warn", "판매중인데 이미지 없음");
    if (!(r.priceKrw || r.priceUsd || r.priceForeign)) add(r, "info", "판매중인데 공식 가격 없음");
    if (!(r.bodyWood && r.scaleLength) && !r.bodyShape) add(r, "info", "주요 사양 부족");
  }
}

// reviews.*.json 스키마·URL·평점 범위(0~5) 검증
const matchedReviewIds = new Set();
const matchedReviewKeys = new Set();
let totalReviewEntries = 0;
let reviewSourcesCount = 0;

for (const rf of reviewFiles) {
  const full = path.join(DATA, rf);
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(full, "utf8"));
  } catch (e) {
    add({ id: rf, brand: "", model: "", __file: rf }, "error", `리뷰 JSON 파싱 실패: ${e.message}`);
    continue;
  }
  if (!Array.isArray(parsed)) {
    add({ id: rf, brand: "", model: "", __file: rf }, "error", "reviews.*.json 루트는 배열이어야 함");
    continue;
  }

  const seenReviewGid = new Set();
  parsed.forEach((entry, idx) => {
    totalReviewEntries++;
    const ref = {
      id: entry?.guitarId || `${rf}#${idx}`,
      brand: entry?.brand || "",
      model: entry?.model || "",
      __file: rf,
    };
    if (!isPlainObject(entry)) {
      add(ref, "error", `리뷰 항목 #${idx} 이 객체가 아님`);
      return;
    }
    const gid = String(entry.guitarId || "").trim();
    const bn = norm(entry.brand);
    const mn = norm(entry.model);
    if (!gid && (!bn || !mn)) {
      add(ref, "error", "리뷰 항목에 guitarId 및 brand/model 모두 누락");
      return;
    }
    if (gid) {
      if (seenReviewGid.has(gid)) add(ref, "warn", `리뷰 파일 내 중복 guitarId (${gid})`);
      else seenReviewGid.add(gid);
    }

    if (entry.reviews !== undefined) {
      if (!isPlainObject(entry.reviews)) {
        add(ref, "error", "reviews 필드가 객체가 아님");
      } else {
        for (const ch of ["mule", "dc", "global"]) {
          if (entry.reviews[ch] !== undefined) {
            if (!Array.isArray(entry.reviews[ch]) || !entry.reviews[ch].every((s) => typeof s === "string")) {
              add(ref, "error", `reviews.${ch} 는 문자열 배열이어야 함`);
            }
          }
        }
      }
    }

    if (entry.reviewSummary !== undefined) {
      const rs = entry.reviewSummary;
      if (!isPlainObject(rs)) {
        add(ref, "error", "reviewSummary 필드가 객체가 아님");
      } else {
        if (rs.avgRating !== undefined && rs.avgRating !== null) {
          if (typeof rs.avgRating !== "number" || !Number.isFinite(rs.avgRating) || rs.avgRating < 0 || rs.avgRating > 5) {
            add(ref, "error", `reviewSummary.avgRating 범위(0~5) 이상: ${rs.avgRating}`);
          }
        }
        if (rs.ratingScale !== undefined && rs.ratingScale !== null) {
          if (typeof rs.ratingScale !== "number" || !Number.isFinite(rs.ratingScale) || rs.ratingScale <= 0 || rs.ratingScale > 5) {
            add(ref, "error", `reviewSummary.ratingScale 범위 이상: ${rs.ratingScale}`);
          }
        }
        if (rs.reviewCount !== undefined && rs.reviewCount !== null) {
          if (typeof rs.reviewCount !== "number" || !Number.isInteger(rs.reviewCount) || rs.reviewCount < 0) {
            add(ref, "error", `reviewSummary.reviewCount 이상: ${rs.reviewCount}`);
          }
        }
        if (rs.verifiedAt && !/^\d{4}-\d{2}-\d{2}$/.test(String(rs.verifiedAt))) {
          add(ref, "warn", `reviewSummary.verifiedAt 날짜 형식(YYYY-MM-DD) 불일치: ${rs.verifiedAt}`);
        }
        if (rs.sources !== undefined) {
          if (!Array.isArray(rs.sources)) {
            add(ref, "error", "reviewSummary.sources 는 배열이어야 함");
          } else {
            for (const src of rs.sources) {
              reviewSourcesCount++;
              if (!isPlainObject(src)) {
                add(ref, "error", "reviewSummary.sources 항목이 객체가 아님");
                continue;
              }
              if (!src.name || typeof src.name !== "string") add(ref, "error", "reviewSummary.sources[].name 누락");
              if (!src.url || !isHttps(src.url)) add(ref, "error", `reviewSummary.sources[].url 이 https 가 아님: ${src.url}`);
              if (src.rating !== undefined && src.rating !== null) {
                if (typeof src.rating !== "number" || !Number.isFinite(src.rating) || src.rating < 0 || src.rating > 5) {
                  add(ref, "error", `reviewSummary.sources[].rating 범위(0~5) 이상: ${src.rating}`);
                }
              }
              if (src.reviewCount !== undefined && src.reviewCount !== null) {
                if (typeof src.reviewCount !== "number" || !Number.isInteger(src.reviewCount) || src.reviewCount < 0) {
                  add(ref, "error", `reviewSummary.sources[].reviewCount 이상: ${src.reviewCount}`);
                }
              }
            }
          }
        }
      }
    }

    const idMatched = gid && seenId.has(gid);
    const keyMatched = bn && mn && seenName.has(`${bn}|${mn}`);
    if (idMatched) matchedReviewIds.add(gid);
    if (keyMatched) matchedReviewKeys.add(`${bn}|${mn}`);
    if (!idMatched && !keyMatched) {
      add(ref, "info", "리뷰 항목이 현재 카탈로그 모델과 매칭되지 않음");
    }
  });
}

// blueprints.*.json 스키마·좌표계(mm_top_down_v2)·SVG Path·카탈로그 정합성 검증
const BP_ACCURACY_SOURCES = new Set(["official_exact", "image_estimated", "template_fallback"]);
const BP_HEADSTOCK_STYLES = new Set(["6-in-line-stepped", "3+3-angled", "6-in-line-angled"]);
const BP_TUNER_SIDES = new Set(["top", "bottom"]);
const BP_PICKUP_SLOTS = new Set(["neck", "middle", "bridge", "soundhole"]);
const BP_PICKUP_TYPES = new Set(["single", "humbucker", "p90", "soundhole"]);
const BP_CONTROL_TYPES = new Set(["volume", "tone", "switch", "jack"]);
const BP_BRIDGE_TYPES = new Set([
  "2-point-tremolo",
  "vintage-tremolo",
  "tune-o-matic",
  "tele-ashtray",
  "jazzmaster-tremolo",
  "acoustic-saddle",
]);

function isFiniteNum(v) {
  return typeof v === "number" && Number.isFinite(v);
}

function validateClosedSvgPath(pathStr, label, bounds, ref) {
  if (typeof pathStr !== "string" || !pathStr.trim()) {
    add(ref, "error", `${label} 누락 또는 빈 문자열`);
    return;
  }
  const s = pathStr.trim();
  if (!/^[Mm]\s*/.test(s) || !/[Zz]$/.test(s)) {
    add(ref, "error", `${label} 은 닫힌 SVG Path(M ... Z) 형식이어야 함`);
    return;
  }
  if (/[^MmLlHhVvCcSsQqTtAaZz0-9.,+\-\s]/.test(s)) {
    add(ref, "error", `${label} 에 허용되지 않는 SVG Path 문자 포함`);
    return;
  }
  const tokens = s.match(/[MmLlHhVvCcSsQqTtAaZz]|-?(?:\d+\.?\d*|\.\d+)/g);
  if (!tokens || tokens.length < 6) {
    add(ref, "error", `${label} 좌표가 너무 적음`);
    return;
  }
  // M, L, C, Z 기반 절대 좌표 바운딩 박스 검증
  let i = 0;
  let cmd = "";
  let cx = 0;
  let cy = 0;
  let sx = 0;
  let sy = 0;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let pointCount = 0;
  const track = (x, y) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    pointCount++;
  };
  let canCheckBounds = true;
  while (i < tokens.length) {
    if (/^[A-Za-z]$/.test(tokens[i])) {
      cmd = tokens[i++];
      if (cmd === "Z" || cmd === "z") {
        cx = sx;
        cy = sy;
        continue;
      }
    }
    if (cmd === "M") {
      const x = Number(tokens[i++]);
      const y = Number(tokens[i++]);
      if (!Number.isFinite(x) || !Number.isFinite(y)) {
        add(ref, "error", `${label} M 명령 좌표 파싱 실패`);
        return;
      }
      cx = x;
      cy = y;
      sx = x;
      sy = y;
      track(x, y);
      cmd = "L";
    } else if (cmd === "L") {
      const x = Number(tokens[i++]);
      const y = Number(tokens[i++]);
      if (!Number.isFinite(x) || !Number.isFinite(y)) {
        add(ref, "error", `${label} L 명령 좌표 파싱 실패`);
        return;
      }
      cx = x;
      cy = y;
      track(x, y);
    } else if (cmd === "C") {
      const x1 = Number(tokens[i++]);
      const y1 = Number(tokens[i++]);
      const x2 = Number(tokens[i++]);
      const y2 = Number(tokens[i++]);
      const x3 = Number(tokens[i++]);
      const y3 = Number(tokens[i++]);
      if (![x1, y1, x2, y2, x3, y3].every(Number.isFinite)) {
        add(ref, "error", `${label} C 명령 좌표 파싱 실패`);
        return;
      }
      for (let step = 1; step <= 16; step++) {
        const t = step / 16;
        const mt = 1 - t;
        track(
          mt * mt * mt * cx + 3 * mt * mt * t * x1 + 3 * mt * t * t * x2 + t * t * t * x3,
          mt * mt * mt * cy + 3 * mt * mt * t * y1 + 3 * mt * t * t * y2 + t * t * t * y3
        );
      }
      cx = x3;
      cy = y3;
    } else {
      canCheckBounds = false;
      break;
    }
  }
  if (canCheckBounds) {
    if (pointCount < 3) {
      add(ref, "error", `${label} 유효한 닫힌 다각형/곡선이 아님`);
      return;
    }
    const tol = 0.5;
    if (minX < bounds.minX - tol || maxX > bounds.maxX + tol || minY < bounds.minY - tol || maxY > bounds.maxY + tol) {
      add(
        ref,
        "error",
        `${label} 바운딩 박스([${minX.toFixed(1)}..${maxX.toFixed(1)}, ${minY.toFixed(1)}..${maxY.toFixed(1)}])가 허용 좌표 범위([${bounds.minX}..${bounds.maxX}, ${bounds.minY}..${bounds.maxY}])를 벗어남`
      );
    }
  }
}

const seenBlueprintGid = new Map();
const matchedBlueprintIds = new Set();
const matchedBlueprintKeys = new Set();
const blueprintByAccuracySource = {};
let totalBlueprintEntries = 0;

for (const bf of blueprintFiles) {
  const full = path.join(DATA, bf);
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(full, "utf8"));
  } catch (e) {
    add({ id: bf, brand: "", model: "", __file: bf }, "error", `도면 JSON 파싱 실패: ${e.message}`);
    continue;
  }
  if (!Array.isArray(parsed)) {
    add({ id: bf, brand: "", model: "", __file: bf }, "error", "blueprints.*.json 루트는 배열이어야 함");
    continue;
  }

  parsed.forEach((entry, idx) => {
    totalBlueprintEntries++;
    const ref = {
      id: entry?.guitarId || `${bf}#${idx}`,
      brand: entry?.brand || "",
      model: entry?.model || "",
      __file: bf,
    };
    if (!isPlainObject(entry)) {
      add(ref, "error", `도면 항목 #${idx} 이 객체가 아님`);
      return;
    }
    const gid = String(entry.guitarId || "").trim();
    const bn = norm(entry.brand);
    const mn = norm(entry.model);
    if (!gid && (!bn || !mn)) {
      add(ref, "error", "도면 항목에 guitarId 및 brand/model 모두 누락");
      return;
    }
    if (gid) {
      if (seenBlueprintGid.has(gid)) {
        add(ref, "error", `도면 파일 내 중복 guitarId (${gid}, 이전: ${seenBlueprintGid.get(gid)})`);
      } else {
        seenBlueprintGid.set(gid, bf);
      }
    }

    const idMatched = Boolean(gid && seenId.has(gid));
    const keyMatched = Boolean(bn && mn && seenName.has(`${bn}|${mn}`));
    const matchedRec = idMatched ? recordsById.get(gid) : keyMatched ? recordsByName.get(`${bn}|${mn}`) : null;
    if (idMatched) matchedBlueprintIds.add(gid);
    if (keyMatched) matchedBlueprintKeys.add(`${bn}|${mn}`);
    if (!matchedRec) {
      add(ref, "error", "도면 항목이 현재 카탈로그 모델과 매칭되지 않음");
    }

    const spec = entry.blueprintSpec;
    if (!isPlainObject(spec)) {
      add(ref, "error", "blueprintSpec 필드가 객체가 아님");
      return;
    }

    if (spec.coordinateSpace !== "mm_top_down_v2") {
      add(ref, "error", `blueprintSpec.coordinateSpace 는 'mm_top_down_v2' 이어야 함 (현재: ${spec.coordinateSpace})`);
    }
    if (!BP_ACCURACY_SOURCES.has(spec.accuracySource)) {
      add(ref, "error", `blueprintSpec.accuracySource 허용값 위반: ${spec.accuracySource}`);
    } else {
      blueprintByAccuracySource[spec.accuracySource] = (blueprintByAccuracySource[spec.accuracySource] || 0) + 1;
    }
    if (!isFiniteNum(spec.confidence) || spec.confidence < 0 || spec.confidence > 1) {
      add(ref, "error", `blueprintSpec.confidence 범위(0~1) 이상: ${spec.confidence}`);
    }
    if (!Array.isArray(spec.sourceUrls) || spec.sourceUrls.length === 0) {
      add(ref, "error", "blueprintSpec.sourceUrls 는 최소 1개 이상의 https URL 배열이어야 함");
    } else {
      for (const u of spec.sourceUrls) {
        if (typeof u !== "string" || !isHttps(u)) {
          add(ref, "error", `blueprintSpec.sourceUrls 에 유효하지 않은 https URL: ${u}`);
        }
      }
    }

    const d = spec.dimensionsMm;
    if (!isPlainObject(d)) {
      add(ref, "error", "blueprintSpec.dimensionsMm 객체 누락");
      return;
    }
    const dimRanges = [
      ["totalLength", 600, 1300],
      ["bodyLength", 250, 650],
      ["bodyWidth", 200, 480],
      ["bodyThickness", 20, 160],
      ["scaleLength", 550, 762],
      ["nutXMm", 300, 1250],
      ["nutWidth", 35, 65],
      ["neckWidth12f", 42, 80],
      ["frets", 12, 30],
    ];
    let dimsOk = true;
    for (const [k, lo, hi] of dimRanges) {
      const val = d[k];
      if (!isFiniteNum(val) || val < lo || val > hi || (k === "frets" && !Number.isInteger(val))) {
        add(ref, "error", `dimensionsMm.${k}=${val} 필수값 누락 또는 범위(${lo}~${hi}) 위반`);
        dimsOk = false;
      }
    }
    if (dimsOk) {
      if (d.bodyLength >= d.totalLength) {
        add(ref, "error", `dimensionsMm.bodyLength(${d.bodyLength}) >= totalLength(${d.totalLength})`);
      }
      if (d.neckWidth12f < d.nutWidth) {
        add(ref, "error", `dimensionsMm.neckWidth12f(${d.neckWidth12f}) < nutWidth(${d.nutWidth})`);
      }
      if (d.nutXMm < d.totalLength - 320 || d.nutXMm > d.totalLength - 50) {
        add(
          ref,
          "error",
          `dimensionsMm.nutXMm(${d.nutXMm}) 가 허용 범위([${d.totalLength - 320}..${d.totalLength - 50}])를 벗어남`
        );
      }
      if (d.nutXMm - d.scaleLength <= 0) {
        add(ref, "error", `nutXMm(${d.nutXMm}) - scaleLength(${d.scaleLength}) <= 0`);
      }
      if (d.neckJointFret !== undefined) {
        if (!Number.isInteger(d.neckJointFret) || d.neckJointFret < 1 || d.neckJointFret > d.frets) {
          add(
            ref,
            "error",
            `dimensionsMm.neckJointFret(${d.neckJointFret}) 는 1..frets(${d.frets}) 범위의 양의 정수여야 함`
          );
        }
      }
      if (matchedRec) {
        if (isFiniteNum(matchedRec.lengthMm) && Math.abs(d.totalLength - matchedRec.lengthMm) > 1) {
          add(ref, "error", `dimensionsMm.totalLength(${d.totalLength}) != 카탈로그 lengthMm(${matchedRec.lengthMm})`);
        }
        if (isFiniteNum(matchedRec.widthMm) && Math.abs(d.bodyWidth - matchedRec.widthMm) > 1) {
          add(ref, "error", `dimensionsMm.bodyWidth(${d.bodyWidth}) != 카탈로그 widthMm(${matchedRec.widthMm})`);
        }
        if (isFiniteNum(matchedRec.scaleMm) && Math.abs(d.scaleLength - matchedRec.scaleMm) > 1) {
          add(ref, "error", `dimensionsMm.scaleLength(${d.scaleLength}) != 카탈로그 scaleMm(${matchedRec.scaleMm})`);
        }
        const recFretsMatch = String(matchedRec.frets || "").match(/^(\d+)/);
        if (recFretsMatch && Number(recFretsMatch[1]) !== d.frets) {
          add(ref, "warn", `dimensionsMm.frets(${d.frets}) != 카탈로그 frets(${matchedRec.frets})`);
        }
      }

      validateClosedSvgPath(
        spec.bodyContourSvgPath,
        "bodyContourSvgPath",
        { minX: 0, maxX: d.totalLength, minY: 0, maxY: d.bodyWidth },
        ref
      );
      validateClosedSvgPath(
        spec.headstockContourSvgPath,
        "headstockContourSvgPath",
        { minX: d.nutXMm, maxX: d.totalLength, minY: 0, maxY: d.bodyWidth },
        ref
      );
      if (spec.pickguardSvgPath !== undefined) {
        validateClosedSvgPath(
          spec.pickguardSvgPath,
          "pickguardSvgPath",
          { minX: 0, maxX: d.totalLength, minY: 0, maxY: d.bodyWidth },
          ref
        );
      }
    }

    if (spec.headstockStyle !== undefined && !BP_HEADSTOCK_STYLES.has(spec.headstockStyle)) {
      add(ref, "error", `blueprintSpec.headstockStyle 허용값 위반: ${spec.headstockStyle}`);
    }

    if (spec.tuners !== undefined) {
      if (!Array.isArray(spec.tuners) || spec.tuners.length === 0) {
        add(ref, "error", "blueprintSpec.tuners 는 1개 이상의 배열이어야 함");
      } else {
        spec.tuners.forEach((t, tIdx) => {
          if (!isPlainObject(t)) {
            add(ref, "error", `tuners[${tIdx}] 가 객체가 아님`);
            return;
          }
          if (!isFiniteNum(t.xMm) || (dimsOk && (t.xMm < d.nutXMm || t.xMm > d.totalLength))) {
            add(ref, "error", `tuners[${tIdx}].xMm 범위 이상: ${t.xMm}`);
          }
          if (!isFiniteNum(t.yMm) || (dimsOk && (t.yMm < 0 || t.yMm > d.bodyWidth))) {
            add(ref, "error", `tuners[${tIdx}].yMm 범위 이상: ${t.yMm}`);
          }
          if (!BP_TUNER_SIDES.has(t.side)) {
            add(ref, "error", `tuners[${tIdx}].side 허용값('top'|'bottom') 위반: ${t.side}`);
          }
          if (!isFiniteNum(t.diameterMm) || t.diameterMm <= 0 || t.diameterMm > 40) {
            add(ref, "error", `tuners[${tIdx}].diameterMm 범위 이상: ${t.diameterMm}`);
          }
        });
      }
    }

    if (!Array.isArray(spec.pickups) || spec.pickups.length === 0) {
      add(ref, "error", "blueprintSpec.pickups 는 1개 이상의 배열이어야 함");
    } else {
      spec.pickups.forEach((p, pIdx) => {
        if (!isPlainObject(p)) {
          add(ref, "error", `pickups[${pIdx}] 가 객체가 아님`);
          return;
        }
        if (!BP_PICKUP_SLOTS.has(p.slot)) add(ref, "error", `pickups[${pIdx}].slot 허용값 위반: ${p.slot}`);
        if (!BP_PICKUP_TYPES.has(p.type)) add(ref, "error", `pickups[${pIdx}].type 허용값 위반: ${p.type}`);
        if (!isFiniteNum(p.xMm) || (dimsOk && (p.xMm < 0 || p.xMm > d.totalLength))) {
          add(ref, "error", `pickups[${pIdx}].xMm 범위 이상: ${p.xMm}`);
        }
        if (!isFiniteNum(p.yMm) || (dimsOk && (p.yMm < 0 || p.yMm > d.bodyWidth))) {
          add(ref, "error", `pickups[${pIdx}].yMm 범위 이상: ${p.yMm}`);
        }
        if (!isFiniteNum(p.widthMm) || p.widthMm <= 0 || p.widthMm > 200) {
          add(ref, "error", `pickups[${pIdx}].widthMm 범위 이상: ${p.widthMm}`);
        }
        if (!isFiniteNum(p.heightMm) || p.heightMm <= 0 || p.heightMm > 200) {
          add(ref, "error", `pickups[${pIdx}].heightMm 범위 이상: ${p.heightMm}`);
        }
        if (!isFiniteNum(p.tiltDeg) || p.tiltDeg < -90 || p.tiltDeg > 90) {
          add(ref, "error", `pickups[${pIdx}].tiltDeg 범위(-90~90) 이상: ${p.tiltDeg}`);
        }
        if (dimsOk && (p.slot === "soundhole" || p.type === "soundhole") && isFiniteNum(p.xMm)) {
          const shRadius = isFiniteNum(p.radiusMm) ? p.radiusMm : isFiniteNum(p.widthMm) ? p.widthMm / 2 : NaN;
          if (isFiniteNum(shRadius) && shRadius > 0) {
            const fretboardEndX = d.nutXMm - d.scaleLength * (1 - Math.pow(2, -d.frets / 12));
            const soundholeRightX = p.xMm + shRadius;
            if (fretboardEndX <= soundholeRightX) {
              add(
                ref,
                "error",
                `지판 끝(${fretboardEndX.toFixed(2)}mm)이 사운드홀 우단(${soundholeRightX.toFixed(2)}mm)을 침범함`
              );
            }
          }
        }
      });
    }

    if (dimsOk && isPlainObject(spec.soundhole)) {
      const sh = spec.soundhole;
      const shRadius = isFiniteNum(sh.radiusMm) ? sh.radiusMm : isFiniteNum(sh.widthMm) ? sh.widthMm / 2 : NaN;
      if (isFiniteNum(sh.xMm) && isFiniteNum(shRadius) && shRadius > 0) {
        const fretboardEndX = d.nutXMm - d.scaleLength * (1 - Math.pow(2, -d.frets / 12));
        const soundholeRightX = sh.xMm + shRadius;
        if (fretboardEndX <= soundholeRightX) {
          add(
            ref,
            "error",
            `지판 끝(${fretboardEndX.toFixed(2)}mm)이 soundhole 우단(${soundholeRightX.toFixed(2)}mm)을 침범함`
          );
        }
      }
    }

    if (!Array.isArray(spec.controls)) {
      add(ref, "error", "blueprintSpec.controls 는 배열이어야 함");
    } else {
      spec.controls.forEach((c, cIdx) => {
        if (!isPlainObject(c)) {
          add(ref, "error", `controls[${cIdx}] 가 객체가 아님`);
          return;
        }
        if (!BP_CONTROL_TYPES.has(c.type)) add(ref, "error", `controls[${cIdx}].type 허용값 위반: ${c.type}`);
        if (!isFiniteNum(c.xMm) || (dimsOk && (c.xMm < 0 || c.xMm > d.totalLength))) {
          add(ref, "error", `controls[${cIdx}].xMm 범위 이상: ${c.xMm}`);
        }
        if (!isFiniteNum(c.yMm) || (dimsOk && (c.yMm < 0 || c.yMm > d.bodyWidth))) {
          add(ref, "error", `controls[${cIdx}].yMm 범위 이상: ${c.yMm}`);
        }
        if (!isFiniteNum(c.diameterMm) || c.diameterMm <= 0 || c.diameterMm > 60) {
          add(ref, "error", `controls[${cIdx}].diameterMm 범위 이상: ${c.diameterMm}`);
        }
      });
    }

    const br = spec.bridge;
    if (!isPlainObject(br)) {
      add(ref, "error", "blueprintSpec.bridge 객체 누락");
    } else {
      if (!BP_BRIDGE_TYPES.has(br.type)) add(ref, "error", `bridge.type 허용값 위반: ${br.type}`);
      if (!isFiniteNum(br.xMm)) {
        add(ref, "error", `bridge.xMm 숫자 누락: ${br.xMm}`);
      } else if (dimsOk && Math.abs(br.xMm - (d.nutXMm - d.scaleLength)) > 1e-6) {
        add(ref, "error", `bridge.xMm(${br.xMm}) != nutXMm - scaleLength(${d.nutXMm - d.scaleLength})`);
      }
      if (!isFiniteNum(br.yMm)) {
        add(ref, "error", `bridge.yMm 숫자 누락: ${br.yMm}`);
      } else if (dimsOk && Math.abs(br.yMm - d.bodyWidth / 2) > 1) {
        add(ref, "error", `bridge.yMm(${br.yMm}) != 센터라인 bodyWidth/2(${d.bodyWidth / 2})`);
      }
      if (!isFiniteNum(br.widthMm) || br.widthMm <= 0 || br.widthMm > 150) {
        add(ref, "error", `bridge.widthMm 범위 이상: ${br.widthMm}`);
      }
      if (!isFiniteNum(br.heightMm) || br.heightMm <= 0 || br.heightMm > 220) {
        add(ref, "error", `bridge.heightMm 범위 이상: ${br.heightMm}`);
      }
    }
  });
}

function hasInlineReview(r) {
  if (isPlainObject(r.reviewSummary) && Object.keys(r.reviewSummary).length > 0) return true;
  if (isPlainObject(r.reviews)) {
    return (
      (Array.isArray(r.reviews.mule) && r.reviews.mule.length > 0) ||
      (Array.isArray(r.reviews.dc) && r.reviews.dc.length > 0) ||
      (Array.isArray(r.reviews.global) && r.reviews.global.length > 0)
    );
  }
  return false;
}

function hasAnyBlueprintSpec(r) {
  if (isPlainObject(r.blueprintSpec)) return true;
  if (r.id && matchedBlueprintIds.has(r.id)) return true;
  if (r.brand && r.model && matchedBlueprintKeys.has(`${norm(r.brand)}|${norm(r.model)}`)) return true;
  return false;
}

function hasAnyReview(r) {
  if (hasInlineReview(r)) return true;
  if (r.id && matchedReviewIds.has(r.id)) return true;
  if (r.brand && r.model && matchedReviewKeys.has(`${norm(r.brand)}|${norm(r.model)}`)) return true;
  return false;
}

function hasPrice(r) {
  if (typeof r.priceKrw === "number" && r.priceKrw > 0) return true;
  if (typeof r.priceUsd === "number" && r.priceUsd > 0) return true;
  if (isPlainObject(r.priceForeign) && typeof r.priceForeign.amount === "number" && r.priceForeign.amount > 0) return true;
  return false;
}

function computeManufacturerCoverage() {
  const mBasePath = path.join(DATA, "manufacturers.json");
  const mOverPath = path.join(DATA, "manufacturers.overrides.json");
  const mExtraPath = path.join(DATA, "manufacturers.extra.json");
  const base = fs.existsSync(mBasePath) ? JSON.parse(fs.readFileSync(mBasePath, "utf8")) : [];
  const overrides = fs.existsSync(mOverPath) ? JSON.parse(fs.readFileSync(mOverPath, "utf8")) : {};
  const extra = fs.existsSync(mExtraPath) ? JSON.parse(fs.readFileSync(mExtraPath, "utf8")) : [];
  const mfrs = base.map((m) => ({ ...m, ...(overrides[m.id] || {}) })).concat(extra);

  const brandStats = new Map();
  for (const r of records) {
    const bn = norm(r.brand);
    if (!bn) continue;
    let c = brandStats.get(bn);
    if (!c) {
      c = { total: 0, official: 0, priced: 0, reviewed: 0 };
      brandStats.set(bn, c);
    }
    c.total++;
    const st = String(r.dataStatus || "").trim();
    if (st === "" || st === "official") c.official++;
    if (hasPrice(r)) c.priced++;
    if (hasAnyReview(r)) c.reviewed++;
  }

  let withModels = 0;
  let withOfficial = 0;
  let withPrice = 0;
  let withReviews = 0;
  const uncovered = [];

  for (const m of mfrs) {
    const keys = new Set([norm(m.id), norm(m.nameEn), norm(m.nameKo)].filter(Boolean));
    let total = 0;
    let official = 0;
    let priced = 0;
    let reviewed = 0;
    for (const k of keys) {
      const c = brandStats.get(k);
      if (c) {
        total += c.total;
        official += c.official;
        priced += c.priced;
        reviewed += c.reviewed;
      }
    }
    if (total > 0) withModels++;
    else uncovered.push(m.id);
    if (official > 0) withOfficial++;
    if (priced > 0) withPrice++;
    if (reviewed > 0) withReviews++;
  }

  return {
    manufacturersTotal: mfrs.length,
    manufacturersWithModels: withModels,
    manufacturersWithOfficial: withOfficial,
    manufacturersWithPrice: withPrice,
    manufacturersWithReviews: withReviews,
    coveragePercent: mfrs.length ? Math.round((withModels / mfrs.length) * 1000) / 10 : 0,
    uncoveredManufacturers: uncovered,
  };
}

const cache = new Map();
async function probe(url, wantImage) {
  if (NO_NET) return "unchecked";
  const key = url + "|" + wantImage;
  if (cache.has(key)) return cache.get(key);
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 15000);
  let result = "fail";
  try {
    const res = await fetch(url, {
      redirect: "follow",
      signal: ctl.signal,
      headers: {
        "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/120 Safari/537.36",
        Range: "bytes=0-2048",
      },
    });
    const type = (res.headers.get("content-type") || "").toLowerCase();
    if ([401, 403, 429].includes(res.status)) result = "blocked";
    else if (res.status >= 200 && res.status < 400) result = wantImage ? (type.startsWith("image/") ? "ok" : "fail") : "ok";
  } catch (e) {
    result = "fail";
  } finally {
    clearTimeout(t);
  }
  cache.set(key, result);
  return result;
}

(async () => {
  const urlStat = {
    image: { ok: 0, blocked: 0, fail: 0 },
    official: { ok: 0, blocked: 0, fail: 0 },
    blueprint: { ok: 0, blocked: 0, fail: 0 },
  };
  const jobs = [];
  for (const r of records) {
    if (r.imageUrl && isHttps(r.imageUrl)) jobs.push([r, "image", r.imageUrl, true]);
    if (r.officialUrl && isHttps(r.officialUrl)) jobs.push([r, "official", r.officialUrl, false]);
    if (r.blueprintUrl && isHttps(r.blueprintUrl)) jobs.push([r, "blueprint", r.blueprintUrl, true]);
  }
  let i = 0;
  await Promise.all(
    Array.from({ length: 6 }, async () => {
      while (i < jobs.length) {
        const [r, kind, url, img] = jobs[i++];
        const st = await probe(url, img);
        if (st === "unchecked") continue;
        urlStat[kind][st]++;
        if (st === "fail") add(r, kind === "official" ? "warn" : "error", kind + " URL 응답 없음/형식 불일치: " + url.slice(0, 90));
      }
    })
  );

  const sale = records.filter((r) => r.saleStatus === "판매중");
  const reviewedModels = records.filter(hasAnyReview).length;
  const coverage = computeManufacturerCoverage();
  const totals = {
    records: records.length,
    onSale: sale.length,
    used: records.filter((r) => r.saleStatus === "중고존재").length,
    official: records.filter((r) => r.dataStatus === "official").length,
    catalogOnly: records.filter((r) => r.dataStatus === "catalog").length,
    withImage: records.filter((r) => r.imageUrl).length,
    withBlueprint: records.filter((r) => r.blueprintUrl).length,
    withBlueprintSpec: records.filter(hasAnyBlueprintSpec).length,
    withKrwPrice: records.filter((r) => r.priceKrw > 0).length,
    withOverseasPrice: records.filter((r) => !(r.priceKrw > 0) && (r.priceUsd > 0 || r.priceForeign)).length,
    withPrice: records.filter(hasPrice).length,
    withReview: reviewedModels,
    duplicateBrandModel: duplicateBrandModelCount,
    onSaleWithoutPrice: sale.filter((r) => !hasPrice(r)).length,
    onSaleWithoutImage: sale.filter((r) => !r.imageUrl).length,
    guitarTypeElectric: records.filter((r) => r.guitarType === "electric").length,
    guitarTypeAcoustic: records.filter((r) => r.guitarType === "acoustic").length,
    guitarTypeUnset: records.filter((r) => r.guitarType === undefined).length,
    acousticSteel: records.filter((r) => r.acousticSubtype === "steel").length,
    acousticClassical: records.filter((r) => r.acousticSubtype === "classical").length,
    acousticElectro: records.filter((r) => r.acousticSubtype === "electro").length,
  };
  const reviewAudit = {
    reviewFiles,
    reviewEntries: totalReviewEntries,
    reviewSources: reviewSourcesCount,
    reviewedModels,
  };
  const blueprintAudit = {
    blueprintFiles,
    blueprintEntries: totalBlueprintEntries,
    matchedModels: records.filter(hasAnyBlueprintSpec).length,
    byAccuracySource: blueprintByAccuracySource,
  };
  const bySeverity = issues.reduce((m, x) => {
    m[x.severity] = (m[x.severity] || 0) + 1;
    return m;
  }, {});
  const report = {
    checkedAt: new Date().toISOString().slice(0, 10),
    files,
    reviewFiles,
    blueprintFiles,
    totals,
    coverage,
    reviewAudit,
    blueprintAudit,
    urlStat,
    bySeverity,
    issues,
  };
  fs.writeFileSync(path.join(DATA, "audit_report.json"), JSON.stringify(report, null, 1) + "\n");
  console.log(JSON.stringify({ checkedAt: report.checkedAt, totals, coverage, reviewAudit, blueprintAudit, urlStat, bySeverity }, null, 1));
  const errs = issues.filter((x) => x.severity === "error").slice(0, 15);
  if (errs.length) {
    console.log("errors (first 15):");
    errs.forEach((x) => console.log(" -", x.brand, x.model, "|", x.problem));
  }
  process.exit(bySeverity.error ? 2 : 0);
})();
