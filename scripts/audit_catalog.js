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
 *   - 이미지 / 공식 페이지 / 도면 URL 실제 응답 (403 은 '확인 불가'로 따로 집계)
 *  결과: backend/data/audit_report.json
 */
const fs = require("fs");
const path = require("path");

const DATA = path.join(__dirname, "..", "backend", "data");
const NO_NET = process.argv.includes("--no-network");
const files = fs.readdirSync(DATA).filter((f) => /^guitars.*\.json$/.test(f) && f !== "audit_report.json").sort();

const records = [];
for (const f of files) {
  for (const r of JSON.parse(fs.readFileSync(path.join(DATA, f), "utf8"))) records.push({ ...r, __file: f });
}

const issues = [];
const add = (r, severity, problem) => issues.push({ id: r.id, brand: r.brand, model: r.model, file: r.__file, severity, problem });
const isHttps = (u) => { try { return new URL(u).protocol === "https:"; } catch (e) { return false; } };
const norm = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9가-힣]+/g, "");

const seenId = new Map();
const seenName = new Map();
for (const r of records) {
  if (!r.id || !r.brand || !r.model) { add(r, "error", "필수 값(id/brand/model) 누락"); continue; }
  if (seenId.has(r.id)) add(r, "error", "id 중복 (" + seenId.get(r.id) + ")"); else seenId.set(r.id, r.__file);
  const nk = norm(r.brand) + "|" + norm(r.model);
  if (seenName.has(nk)) add(r, "warn", "같은 브랜드+모델 중복 (" + seenName.get(nk) + ")"); else seenName.set(nk, r.id);
  for (const [k, lo, hi] of [["scaleMm", 550, 762], ["lengthMm", 600, 1250], ["widthMm", 200, 460]]) {
    if (r[k] && (r[k] < lo || r[k] > hi)) add(r, "error", `${k}=${r[k]} 물리 범위(${lo}~${hi}) 밖`);
  }
  if (r.priceKrw && (r.priceKrw < 10000 || r.priceKrw > 100000000)) add(r, "error", "priceKrw 범위 이상: " + r.priceKrw);
  if (r.priceUsd && (r.priceUsd < 20 || r.priceUsd > 500000)) add(r, "error", "priceUsd 범위 이상: " + r.priceUsd);
  for (const k of ["imageUrl", "officialUrl", "blueprintUrl", "priceSourceUrl"]) if (r[k] && !isHttps(r[k])) add(r, "error", k + " 가 https 가 아님");
  if (r.saleStatus === "중고존재" && /new|신품/i.test(String(r.sourceNote || ""))) add(r, "error", "중고 전용 항목에 신품 표식");
  if (r.saleStatus === "판매중" && r.dataStatus === "official") {
    if (!r.imageUrl) add(r, "warn", "판매중인데 이미지 없음");
    if (!(r.priceKrw || r.priceUsd || r.priceForeign)) add(r, "info", "판매중인데 공식 가격 없음");
    if (!(r.bodyWood && r.scaleLength) && !r.bodyShape) add(r, "info", "주요 사양 부족");
  }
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
    const res = await fetch(url, { redirect: "follow", signal: ctl.signal, headers: { "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/120 Safari/537.36", Range: "bytes=0-2048" } });
    const type = (res.headers.get("content-type") || "").toLowerCase();
    if ([401, 403, 429].includes(res.status)) result = "blocked";
    else if (res.status >= 200 && res.status < 400) result = wantImage ? (type.startsWith("image/") ? "ok" : "fail") : "ok";
  } catch (e) { result = "fail"; } finally { clearTimeout(t); }
  cache.set(key, result);
  return result;
}

(async () => {
  const urlStat = { image: { ok: 0, blocked: 0, fail: 0 }, official: { ok: 0, blocked: 0, fail: 0 }, blueprint: { ok: 0, blocked: 0, fail: 0 } };
  const jobs = [];
  for (const r of records) {
    if (r.imageUrl && isHttps(r.imageUrl)) jobs.push([r, "image", r.imageUrl, true]);
    if (r.officialUrl && isHttps(r.officialUrl)) jobs.push([r, "official", r.officialUrl, false]);
    if (r.blueprintUrl && isHttps(r.blueprintUrl)) jobs.push([r, "blueprint", r.blueprintUrl, true]);
  }
  // 같은 호스트에 부담을 주지 않도록 동시 6개로 제한
  let i = 0;
  await Promise.all(Array.from({ length: 6 }, async () => {
    while (i < jobs.length) {
      const [r, kind, url, img] = jobs[i++];
      const st = await probe(url, img);
      if (st === "unchecked") continue;
      urlStat[kind][st]++;
      if (st === "fail") add(r, kind === "official" ? "warn" : "error", kind + " URL 응답 없음/형식 불일치: " + url.slice(0, 90));
    }
  }));

  const sale = records.filter((r) => r.saleStatus === "판매중");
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
    onSaleWithoutPrice: sale.filter((r) => !(r.priceKrw > 0 || r.priceUsd > 0 || r.priceForeign)).length,
    onSaleWithoutImage: sale.filter((r) => !r.imageUrl).length,
  };
  const bySeverity = issues.reduce((m, x) => { m[x.severity] = (m[x.severity] || 0) + 1; return m; }, {});
  const report = { checkedAt: new Date().toISOString().slice(0, 10), files, totals, urlStat, bySeverity, issues };
  fs.writeFileSync(path.join(DATA, "audit_report.json"), JSON.stringify(report, null, 1));
  console.log(JSON.stringify({ checkedAt: report.checkedAt, totals, urlStat, bySeverity }, null, 1));
  const errs = issues.filter((x) => x.severity === "error").slice(0, 15);
  if (errs.length) { console.log("errors (first 15):"); errs.forEach((x) => console.log(" -", x.brand, x.model, "|", x.problem)); }
  process.exit(bySeverity.error ? 2 : 0);
})();
