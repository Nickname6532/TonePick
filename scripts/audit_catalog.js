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
let duplicateBrandModelCount = 0;

for (const r of records) {
  if (!r.id || !r.brand || !r.model) {
    add(r, "error", "필수 값(id/brand/model) 누락");
    continue;
  }
  if (seenId.has(r.id)) add(r, "error", "id 중복 (" + seenId.get(r.id) + ")");
  else seenId.set(r.id, r.__file);
  const nk = norm(r.brand) + "|" + norm(r.model);
  if (seenName.has(nk)) {
    duplicateBrandModelCount++;
    add(r, "warn", "같은 브랜드+모델 중복 (" + seenName.get(nk) + ")");
  } else {
    seenName.set(nk, r.id);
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
  const bySeverity = issues.reduce((m, x) => {
    m[x.severity] = (m[x.severity] || 0) + 1;
    return m;
  }, {});
  const report = {
    checkedAt: new Date().toISOString().slice(0, 10),
    files,
    reviewFiles,
    totals,
    coverage,
    reviewAudit,
    urlStat,
    bySeverity,
    issues,
  };
  fs.writeFileSync(path.join(DATA, "audit_report.json"), JSON.stringify(report, null, 1) + "\n");
  console.log(JSON.stringify({ checkedAt: report.checkedAt, totals, coverage, reviewAudit, urlStat, bySeverity }, null, 1));
  const errs = issues.filter((x) => x.severity === "error").slice(0, 15);
  if (errs.length) {
    console.log("errors (first 15):");
    errs.forEach((x) => console.log(" -", x.brand, x.model, "|", x.problem));
  }
  process.exit(bySeverity.error ? 2 : 0);
})();
