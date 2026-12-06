#!/usr/bin/env node
/**
 * 조사 결과(JSON 배열 파일들)를 검증한 뒤 backend/data/guitars.catalog.json 에 병합한다.
 *
 * 사용:  node scripts/merge_enrichment.js <결과 폴더> [--no-network]
 *  - 결과 파일 형식: group*.json = [{id, found, officialUrl, imageUrl, blueprintUrl, specs:{...}, sourceNote}]
 *  - 이미지/도면/공식 URL 은 https 이고 실제로 응답해야 반영한다 (404 등은 버린다).
 *    봇 차단(403)으로 확인할 수 없는 URL 은 'blocked' 로 보고서에 따로 세고 반영한다.
 *  - 값은 허용된 키만, 물리 범위를 통과한 것만 반영한다. 확인되지 않은 값은 비워 둔다(임의 보정 없음).
 */
const fs = require("fs");
const path = require("path");

const dir = process.argv[2];
const NO_NET = process.argv.includes("--no-network");
if (!dir) { console.error("usage: node scripts/merge_enrichment.js <dir> [--no-network]"); process.exit(1); }

const CATALOG = path.join(__dirname, "..", "backend", "data", "guitars.catalog.json");
const REPORT = path.join(dir, "merge_report.json");
const catalog = JSON.parse(fs.readFileSync(CATALOG, "utf8"));
const byId = new Map(catalog.map((g) => [g.id, g]));

const STR_KEYS = ["bodyWood", "neckWood", "frets", "scaleLength", "headstockDesign", "pickupConfig", "pickupSelector",
  "volumeKnobs", "toneKnobs", "bridgeType", "nutType", "positionMark", "pushPull", "activePassive", "killswitch",
  "pickguardStyle", "colorName", "saleStatus"];
const NUM_RANGE = { scaleMm: [550, 762], lengthMm: [600, 1250], widthMm: [200, 460] };
const SALE = new Set(["판매중", "품절"]);
const BAD_HOSTS = /(wikipedia|wikimedia|reverb\.com|sweetwater|guitarcenter|amazon|ebay|youtube|pinterest|facebook|instagram)/i;
// 다른 모델/변형 페이지에서 가져왔다고 보고된 항목은 정확한 모델 값이 아니므로 제외
const EXCLUDE_NOTE = /substitut|different model|variant page|closest|nearest|maps? to|stand-in|equivalent|\bLH\b|left[- ]hand/i;

// 검토에서 정확한 모델이 아니라고 확인되어 제외하는 항목 (이유)
const EXCLUDE_IDS = new Map([
  ["catalog-gibson-les-paul-custom", "70s 변형 페이지"],
  ["catalog-yamaha-c40-classical", "후속 모델(C40II) 페이지"],
  ["catalog-yamaha-revstar-professional", "RSP20 사양 열 사용"],
  ["catalog-takamine-gd30ce", "이미지가 다른 색상"],
  ["catalog-strandberg-boden-original", "후속 모델(N2.6) 페이지"],
  ["catalog-lowden-s-25", "다른 모델(F25) 사진"],
  ["catalog-lowden-wl-22", "다른 모델(O22) 사진"],
]);

function isHttps(u) {
  try { const x = new URL(u); return x.protocol === "https:" && x.hostname.includes(".") && !BAD_HOSTS.test(x.hostname); } catch (e) { return false; }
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
      method: "GET", redirect: "follow", signal: ctl.signal,
      headers: { "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/120 Safari/537.36", Range: "bytes=0-2048" },
    });
    const type = (res.headers.get("content-type") || "").toLowerCase();
    if (res.status === 403 || res.status === 401 || res.status === 429) result = "blocked";
    else if (res.status >= 200 && res.status < 400) result = wantImage ? (type.startsWith("image/") ? "ok" : "fail") : "ok";
  } catch (e) { result = "fail"; } finally { clearTimeout(t); }
  cache.set(key, result);
  return result;
}

async function pool(items, n, fn) {
  let i = 0;
  await Promise.all(Array.from({ length: n }, async () => { while (i < items.length) { const k = i++; await fn(items[k]); } }));
}

(async () => {
  const rows = [];
  for (const f of fs.readdirSync(dir).filter((x) => /^group\d+\.json$/.test(x)).sort()) {
    try { rows.push(...JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"))); } catch (e) { console.error("skip", f, e.message); }
  }
  const today = new Date().toISOString().slice(0, 10);
  const stat = { rows: rows.length, found: 0, applied: 0, image: 0, blueprint: 0, official: 0, specs5: 0, blocked: 0, dropped: [] };

  await pool(rows, 8, async (r) => {
    const g = byId.get(r.id);
    if (!g || !r.found) return;
    stat.found++;
    if (EXCLUDE_IDS.has(r.id)) { stat.dropped.push(r.id + " (" + EXCLUDE_IDS.get(r.id) + ")"); return; }
    if (EXCLUDE_NOTE.test(r.sourceNote || "")) { stat.dropped.push(r.id + " (substituted/variant page)"); return; }

    const upd = {};
    if (r.officialUrl && isHttps(r.officialUrl)) {
      const st = await probe(r.officialUrl, false);
      if (st === "fail") stat.dropped.push(r.id + " (official page fail)");
      else { upd.officialUrl = r.officialUrl; if (st === "blocked") stat.blocked++; }
    }
    if (r.imageUrl && isHttps(r.imageUrl)) {
      const st = await probe(r.imageUrl, true);
      if (st === "fail") stat.dropped.push(r.id + " (image fail)");
      else { upd.imageUrl = r.imageUrl; if (st === "blocked") stat.blocked++; }
    }
    if (r.blueprintUrl && isHttps(r.blueprintUrl)) {
      const st = await probe(r.blueprintUrl, true);
      if (st === "fail") stat.dropped.push(r.id + " (blueprint fail)");
      else upd.blueprintUrl = r.blueprintUrl;
    }
    const sp = r.specs || {};
    let specCount = 0;
    for (const k of STR_KEYS) {
      if (typeof sp[k] === "string" && sp[k].trim() && sp[k].length <= 80) {
        if (k === "saleStatus" && !SALE.has(sp[k])) continue;
        upd[k] = sp[k].trim(); specCount++;
      }
    }
    for (const [k, [lo, hi]] of Object.entries(NUM_RANGE)) {
      const v = Number(sp[k]);
      if (Number.isFinite(v) && v >= lo && v <= hi) { upd[k] = Math.round(v); specCount++; }
    }
    if (Object.keys(upd).length === 0) return;

    Object.assign(g, upd);
    g.dataStatus = "official";
    g.verifiedAt = today;
    if (r.sourceNote) g.sourceNote = String(r.sourceNote).slice(0, 120);
    stat.applied++;
    if (upd.imageUrl) stat.image++;
    if (upd.blueprintUrl) stat.blueprint++;
    if (upd.officialUrl) stat.official++;
    if (specCount >= 5) stat.specs5++;
  });

  fs.writeFileSync(CATALOG, JSON.stringify(catalog, null, 1));
  fs.writeFileSync(REPORT, JSON.stringify(stat, null, 1));
  console.log(JSON.stringify({ ...stat, dropped: stat.dropped.length }, null, 1));
  console.log("dropped sample:", stat.dropped.slice(0, 12));
})();
