#!/usr/bin/env node
/**
 * 브랜드별 "현재 판매 중 전체 라인업" 조사 결과(group*.json)를 검증해
 * backend/data/guitars.official.lineup.json 으로 저장하고, 같은 브랜드의 '검증 전' 색인 항목을 대체한다.
 *
 * 사용:  node scripts/merge_lineup.js <결과 폴더> [--no-network]
 *  - 이미지/공식 페이지/도면/가격 출처 URL 은 https 이고 실제로 응답해야 반영한다(404 등은 값만 버린다).
 *    봇 차단(403)으로 확인할 수 없는 URL 은 'blocked' 로 세어 보고서에 남기고 반영한다.
 *  - 가격은 통화를 그대로 보존한다. KRW 는 priceKrw, USD 는 priceUsd, 그 외 통화는 priceForeign 이다. 환산하지 않는다.
 *  - 사양은 허용된 키 + 물리 범위를 통과한 값만 반영한다. 확인되지 않은 값은 비운다.
 */
const fs = require("fs");
const path = require("path");

const dir = process.argv[2];
const NO_NET = process.argv.includes("--no-network");
const APPEND = process.argv.includes("--append"); // 기존 라인업 결과를 유지하고 새 브랜드만 갱신
if (!dir) { console.error("usage: node scripts/merge_lineup.js <dir> [--no-network]"); process.exit(1); }

const DATA = path.join(__dirname, "..", "backend", "data");
const OUT = path.join(DATA, "guitars.official.lineup.json");
const CATALOG = path.join(DATA, "guitars.catalog.json");
const REPORT = path.join(dir, "lineup_report.json");

const normKey = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9가-힣]+/g, "");
function loadDomesticKeys() {
  const readJson = (name, fallback) => {
    const p = path.join(DATA, name);
    return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, "utf8")) : fallback;
  };
  const base = readJson("manufacturers.json", []);
  const overrides = readJson("manufacturers.overrides.json", {});
  const extra = readJson("manufacturers.extra.json", []);
  const mfrs = base.map((m) => ({ ...m, ...(overrides[m.id] || {}) })).concat(extra);
  const keys = new Set();
  for (const m of mfrs) {
    if (!m || m.origin !== "domestic") continue;
    for (const v of [m.id, m.nameEn, m.nameKo]) {
      const k = normKey(v);
      if (k) keys.add(k);
    }
  }
  return keys;
}

const BIG_FOREIGN = new Set(["Fender", "Gibson", "Ibanez", "Yamaha", "PRS", "ESP", "LTD", "Epiphone", "Squier", "Martin", "Taylor",
  "Jackson", "Charvel", "Gretsch", "Takamine", "Guild", "Music Man", "Washburn", "Ovation", "Kramer"]);
const BIG_DOMESTIC = new Set(["Cort", "Samick", "콜트", "삼익"].map(normKey));
const DOMESTIC = loadDomesticKeys();
const STR_KEYS = ["bodyWood", "neckWood", "frets", "scaleLength", "headstockDesign", "pickupConfig", "pickupSelector",
  "volumeKnobs", "toneKnobs", "bridgeType", "nutType", "positionMark", "pushPull", "activePassive", "killswitch", "pickguardStyle"];
const NUM_RANGE = { scaleMm: [550, 762], lengthMm: [600, 1250], widthMm: [200, 460] };
const BAD_HOSTS = /(wikipedia|wikimedia|reverb\.com|sweetwater|guitarcenter|amazon|ebay|youtube|pinterest|facebook|instagram)/i;
const CURRENCIES = /^[A-Z]{3}$/;

const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const norm = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "");
const isHttps = (u) => { try { const x = new URL(u); return x.protocol === "https:" && x.hostname.includes(".") && !BAD_HOSTS.test(x.hostname); } catch (e) { return false; } };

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

/** 페이지 본문을 받아 텍스트로 만든다. 상태: ok / blocked / fail */
const pageCache = new Map();
async function pageText(url) {
  if (NO_NET) return { status: "fail", text: "" };
  if (pageCache.has(url)) return pageCache.get(url);
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 25000);
  let out = { status: "fail", text: "" };
  try {
    const res = await fetch(url, { redirect: "follow", signal: ctl.signal, headers: { "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/120 Safari/537.36" } });
    if ([401, 403, 429].includes(res.status)) out = { status: "blocked", text: "" };
    else if (res.ok) {
      const html = (await res.text()).slice(0, 3000000);
      out = { status: "ok", text: html.replace(/<script[\s\S]*?<\/script>/gi, (m) => (/ld\+json/i.test(m) ? m : " ")).replace(/<style[\s\S]*?<\/style>/gi, " ") };
    }
  } catch (e) { /* fail */ } finally { clearTimeout(t); }
  pageCache.set(url, out);
  return out;
}

const alnum = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, "");

/** 금액이 페이지에 실제로 나오는지: 3499.99 / 3,499.99 / 3499 / 3,499 형태 모두 허용 */
function priceInPage(text, amount) {
  const cands = new Set();
  const fixed = amount.toFixed(2);
  cands.add(fixed);
  cands.add(Number(fixed).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
  if (Number.isInteger(amount)) { cands.add(String(amount)); cands.add(amount.toLocaleString("en-US")); cands.add(amount.toLocaleString("de-DE")); }
  return Array.from(cands).some((c) => text.includes(c));
}

async function pool(items, n, fn) {
  let i = 0;
  await Promise.all(Array.from({ length: n }, async () => { while (i < items.length) { const k = i++; await fn(items[k]); } }));
}

(async () => {
  const rows = [];
  for (const f of fs.readdirSync(dir).filter((x) => /^group[A-Z]\.json$/.test(x)).sort()) {
    try { const j = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")); if (Array.isArray(j)) rows.push(...j); } catch (e) { console.error("skip", f, e.message); }
  }
  const today = new Date().toISOString().slice(0, 10);
  const stat = { verified: 0, partial: 0, unverified: 0, priceDropped: 0, priceUnchecked: 0, specDropped: 0, rows: rows.length, accepted: 0, image: 0, price: 0, priceKrw: 0, blueprint: 0, specs5: 0, blocked: 0, rejected: [], droppedUrls: [] };
  const out = [];
  const ids = new Set();

  await pool(rows, 5, async (r) => {
    if (!r || typeof r.brand !== "string" || typeof r.model !== "string" || !r.model.trim()) { stat.rejected.push("malformed row"); return; }
    if (r.saleStatus && r.saleStatus !== "판매중") { stat.rejected.push(r.brand + " " + r.model + " (not on sale)"); return; }
    const brand = r.brand.trim();
    const brandKey = normKey(brand);
    const rec = {
      brand,
      model: r.model.trim().slice(0, 120),
      brandTier: DOMESTIC.has(brandKey) ? (BIG_DOMESTIC.has(brandKey) ? "국내 대기업" : "국내 브랜드") : (BIG_FOREIGN.has(brand) ? "해외 대기업" : "해외 중소·부티크"),
      dataStatus: "official",
      saleStatus: "판매중",
      verifiedAt: today,
      origin: "lineup",
    };
    if (typeof r.bodyShape === "string" && r.bodyShape.trim()) rec.bodyShape = r.bodyShape.trim().slice(0, 60);
    if (r.sourceNote) rec.sourceNote = String(r.sourceNote).slice(0, 120);
    if (Array.isArray(r.colorOptions)) rec.colorOptions = r.colorOptions.filter((c) => typeof c === "string").slice(0, 8);

    if (r.officialUrl && isHttps(r.officialUrl)) {
      const st = await probe(r.officialUrl, false);
      if (st === "fail") stat.droppedUrls.push(rec.brand + " " + rec.model + " (official page)"); else { rec.officialUrl = r.officialUrl; if (st === "blocked") stat.blocked++; }
    }
    if (r.imageUrl && isHttps(r.imageUrl)) {
      const st = await probe(r.imageUrl, true);
      if (st === "fail") stat.droppedUrls.push(rec.brand + " " + rec.model + " (image)"); else { rec.imageUrl = r.imageUrl; if (st === "blocked") stat.blocked++; }
    }
    if (r.blueprintUrl && isHttps(r.blueprintUrl)) {
      const st = await probe(r.blueprintUrl, true);
      if (st === "fail") stat.droppedUrls.push(rec.brand + " " + rec.model + " (blueprint)"); else rec.blueprintUrl = r.blueprintUrl;
    }
    const p = r.price;
    if (p && Number(p.amount) > 0 && typeof p.currency === "string" && CURRENCIES.test(p.currency) && p.url && isHttps(p.url)) {
      const amount = p.currency === "KRW" ? Math.round(Number(p.amount)) : Math.round(Number(p.amount) * 100) / 100; // 소수점 보존(검수 대조용)
      if (p.currency === "KRW" && amount >= 10000 && amount <= 100000000) { rec.priceKrw = amount; rec.priceMinKrw = amount; rec.priceMaxKrw = amount; }
      else if (p.currency === "USD" && amount >= 20 && amount <= 500000) rec.priceUsd = amount;
      else if (p.currency !== "KRW" && p.currency !== "USD" && amount >= 1 && amount <= 100000000) rec.priceForeign = { amount, currency: p.currency };
      if (rec.priceKrw || rec.priceUsd || rec.priceForeign) { rec.priceSourceUrl = p.url; }
    }
    const sp = r.specs || {};
    let specCount = 0;
    for (const k of STR_KEYS) if (typeof sp[k] === "string" && sp[k].trim() && sp[k].length <= 80) { rec[k] = sp[k].trim(); specCount++; }
    for (const [k, [lo, hi]] of Object.entries(NUM_RANGE)) { const v = Number(sp[k]); if (Number.isFinite(v) && v >= lo && v <= hi) { rec[k] = Math.round(v); specCount++; } }

    // ---- 검수: 공식 페이지 본문에 값이 실제로 있는지 확인한다
    const page = rec.officialUrl ? await pageText(rec.officialUrl) : { status: "fail", text: "" };
    const hasPrice = !!(rec.priceKrw || rec.priceUsd || rec.priceForeign);
    let priceOk = !hasPrice;
    if (hasPrice) {
      const amount = rec.priceKrw || rec.priceUsd || rec.priceForeign.amount;
      const pp = rec.priceSourceUrl === rec.officialUrl ? page : await pageText(rec.priceSourceUrl);
      if (pp.status === "ok") {
        if (priceInPage(pp.text, amount)) priceOk = true;
        else { delete rec.priceKrw; delete rec.priceMinKrw; delete rec.priceMaxKrw; delete rec.priceUsd; delete rec.priceForeign; delete rec.priceSourceUrl; stat.priceDropped++; }
      } else { stat.priceUnchecked++; }
    }
    let specOk = 0, specDropped = 0;
    if (page.status === "ok") {
      const hay = alnum(page.text);
      for (const k of ["bodyWood", "neckWood", "bridgeType", "nutType", "positionMark", "pickguardStyle", "pickupSelector", "bodyShape"]) {
        if (typeof rec[k] === "string") {
          if (hay.includes(alnum(rec[k]))) specOk++; else { delete rec[k]; specDropped++; }
        }
      }
    }
    stat.specDropped += specDropped;
    rec.verification = page.status === "ok" ? (priceOk && specDropped === 0 ? "verified" : "partial") : "unverified";
    stat[rec.verification]++;

    if (!rec.imageUrl && !rec.priceKrw && !rec.priceUsd && !rec.priceForeign && specCount < 3) { stat.rejected.push(rec.brand + " " + rec.model + " (no usable data)"); return; }
    let id = "lineup-" + slug(rec.brand + " " + rec.model);
    for (let n = 2; ids.has(id); n++) id = "lineup-" + slug(rec.brand + " " + rec.model) + "-" + n;
    ids.add(id);
    rec.id = id;
    out.push(rec);
    stat.accepted++;
    if (rec.priceKrw || rec.priceUsd || rec.priceForeign) stat.price++;
    if (rec.priceKrw) stat.priceKrw++;
    if (rec.imageUrl) stat.image++;
    if (rec.blueprintUrl) stat.blueprint++;
    if (specCount >= 5) stat.specs5++;
  });

  if (APPEND && fs.existsSync(OUT)) {
    const newBrands = new Set(out.map((g) => g.brand));
    const keep = JSON.parse(fs.readFileSync(OUT, "utf8")).filter((g) => !newBrands.has(g.brand));
    out.push(...keep);
  }
  out.sort((a, b) => (a.brand + a.model).localeCompare(b.brand + b.model));
  fs.writeFileSync(OUT, JSON.stringify(out, null, 1));

  // 같은 브랜드의 '검증 전' 색인 항목은 라인업이 대체한다. 1차 조사로 확인된 항목은 같은 모델이 없을 때만 남긴다.
  const brands = new Set(out.map((g) => g.brand));
  const lineupKeys = new Set(out.map((g) => g.brand + "|" + norm(g.model)));
  const cat = JSON.parse(fs.readFileSync(CATALOG, "utf8"));
  const kept = cat.filter((g) => {
    if (!brands.has(g.brand)) return true;
    if (g.dataStatus !== "official") return false;
    return !lineupKeys.has(g.brand + "|" + norm(g.model));
  });
  fs.writeFileSync(CATALOG, JSON.stringify(kept, null, 1));
  stat.catalogRemoved = cat.length - kept.length;
  stat.byBrand = out.reduce((m, g) => { m[g.brand] = (m[g.brand] || 0) + 1; return m; }, {});
  fs.writeFileSync(REPORT, JSON.stringify(stat, null, 1));
  console.log(JSON.stringify({ ...stat, rejected: stat.rejected.length, droppedUrls: stat.droppedUrls.length }, null, 1));
})();
