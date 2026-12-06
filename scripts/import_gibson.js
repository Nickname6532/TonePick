#!/usr/bin/env node
/**
 * gibson.com 공식 상점(Shopify 공개 JSON + 상품 페이지 사양표)에서 Gibson / Epiphone / Kramer 의
 * 현재 판매 중인 기타 라인업과 Gibson 공식 인증 빈티지(중고) 매물을 가져와
 * backend/data/guitars.official.gibson.json 으로 저장한다.
 *
 * 사용:  node scripts/import_gibson.js
 *  - 색상만 다른 상품은 모델 단위로 묶고(대표 1개의 이미지/사양/가격), 색상 목록은 colorOptions 에 둔다.
 *  - 가격은 공식 상점의 USD 가격(priceUsd)이다. 원화로 환산하지 않는다.
 *  - 사양은 상품 페이지에 적힌 값만 사용한다. 적혀 있지 않은 항목은 비운다.
 *  - Mod Collection(일품 개조), 앰프/의류/액세서리/베이스는 제외한다.
 */
const fs = require("fs");
const path = require("path");

const DATA = path.join(__dirname, "..", "backend", "data");
const OUT = path.join(DATA, "guitars.official.gibson.json");
const CATALOG = path.join(DATA, "guitars.catalog.json");
const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/120 Safari/537.36";
const BASE = "https://www.gibson.com";
const BRANDS = new Set(["Gibson", "Epiphone", "Kramer"]);
const GUITAR_TYPES = new Set(["Electric Guitar", "Acoustic Guitar"]);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 429/5xx 에는 Retry-After 또는 지수 백오프로 기다렸다가 다시 시도한다 (사이트에 부담을 주지 않기 위함). */
async function fetchRetry(url, headers) {
  for (let attempt = 0; attempt < 7; attempt++) {
    const res = await fetch(url, { headers });
    if (res.ok) return res;
    if (res.status === 429 || res.status >= 500) {
      const ra = parseInt(res.headers.get("retry-after") || "", 10);
      await sleep((Number.isFinite(ra) ? ra : Math.min(60, 4 * 2 ** attempt)) * 1000);
      continue;
    }
    throw new Error("HTTP " + res.status + " " + url);
  }
  throw new Error("giving up after retries: " + url);
}

async function getJson(url) {
  return (await fetchRetry(url, { "User-Agent": UA, Accept: "application/json" })).json();
}

async function getText(url) {
  return (await fetchRetry(url, { "User-Agent": UA })).text();
}

async function allProducts() {
  // GIBSON_LIST_DIR 에 미리 받아 둔 products.json 페이지(gib_*.json)가 있으면 재사용한다 (사이트 요청 최소화)
  const dir = process.env.GIBSON_LIST_DIR;
  if (dir) {
    const out = [];
    for (const f of fs.readdirSync(dir).filter((x) => /^gib_\d+\.json$/.test(x)).sort((a, b) => parseInt(a.slice(4), 10) - parseInt(b.slice(4), 10))) {
      try { out.push(...JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")).products); } catch (e) { /* 건너뜀 */ }
    }
    if (out.length) return out;
  }
  const out = [];
  for (let p = 1; p < 40; p++) {
    const j = await getJson(`${BASE}/products.json?limit=250&page=${p}`);
    if (!j.products || j.products.length === 0) break;
    out.push(...j.products);
    await sleep(1500);
  }
  return out;
}

const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/** 상품 페이지의 사양표(<p><strong>라벨</strong><span>값</span></p>)를 {라벨: 값} 으로 파싱 */
function parseSpecs(html) {
  const i = html.indexOf("guitar-specifications__container");
  if (i < 0) return {};
  const seg = html.slice(i, i + 200000);
  const specs = {};
  const re = /<p>\s*<strong>([\s\S]*?)<\/strong>([\s\S]*?)<\/p>/g;
  const clean = (t) => t.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;|&rsquo;/g, "'").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
  let m;
  while ((m = re.exec(seg))) {
    const label = clean(m[1]);
    const value = clean(m[2]);
    if (!label || !value || label.length > 40) continue;
    if (/^(Case|Warranty)$/i.test(label)) break;
    if (!(label in specs)) specs[label] = value;
  }
  return specs;
}

function mapSpecs(sp) {
  const o = {};
  if (sp["Body Material"]) o.bodyWood = sp["Body Material"].slice(0, 60);
  else if (sp["Top"] && sp["Back"]) o.bodyWood = ("Top " + sp["Top"] + " / Back & sides " + sp["Back"]).slice(0, 80); // 어쿠스틱
  if (sp["Body Shape"]) o.bodyShapeRaw = sp["Body Shape"];
  if (sp["Neck Material"]) o.neckWood = sp["Neck Material"].slice(0, 60);
  const fc = parseInt(sp["Fret Count"], 10);
  if (fc >= 18 && fc <= 27) o.frets = fc + "F";
  const sl = (sp["Scale Length"] || "").match(/([\d.]+)\s*mm\s*\/\s*([\d.]+)\s*in/i);
  if (sl) {
    const mm = Math.round(parseFloat(sl[1]));
    if (mm >= 550 && mm <= 762) { o.scaleMm = mm; o.scaleLength = parseFloat(sl[2]) + '"'; }
  }
  if (sp["Bridge"]) o.bridgeType = sp["Bridge"].slice(0, 70);
  if (sp["Nut Material"]) o.nutType = sp["Nut Material"].slice(0, 50);
  if (sp["Inlays"]) o.positionMark = sp["Inlays"].slice(0, 50);
  if (sp["Pickguard"]) o.pickguardStyle = sp["Pickguard"].slice(0, 50);
  // 픽업 구성은 모든 픽업 이름이 명확히 분류될 때만 채운다
  const pk = ["Neck Pickup", "Middle Pickup", "Bridge Pickup"].map((k) => sp[k]).filter(Boolean);
  if (pk.length > 0) {
    const cls = pk.map((n) => (/p-?90/i.test(n) ? "P90" : /bucker|humbucker|\bHB\b|mini[- ]?hum/i.test(n) ? "H" : /single[- ]?coil|\bS-?type\b|lipstick/i.test(n) ? "S" : null));
    if (cls.every(Boolean)) {
      const uniq = Array.from(new Set(cls));
      o.pickupConfig = uniq.length === 1 && uniq[0] === "P90" ? (cls.length === 1 ? "P-90" : "P90 x" + cls.length) : cls.join("");
    }
  }
  return o;
}

function modelOf(title, vendor) {
  let t = title.replace(/^(Gibson Custom|Gibson Certified Vintage|Gibson|Epiphone|Kramer)\s+/i, "");
  if (vendor === "Gibson Custom") t = "Custom Shop " + t.replace(/^Custom Shop\s+/i, "");
  return t;
}

async function pool(items, n, fn) {
  let i = 0;
  await Promise.all(Array.from({ length: n }, async () => { while (i < items.length) { const k = i++; await fn(items[k], k); } }));
}

(async () => {
  console.log("fetching product list...");
  const all = await allProducts();
  const guitars = all.filter((p) => GUITAR_TYPES.has(p.product_type) && p.variants.some((v) => v.available));
  const today = new Date().toISOString().slice(0, 10);

  // 1) 현행 라인업: Gibson / Gibson Custom / Epiphone / Kramer
  const fam = new Map();
  for (const p of guitars) {
    const v = p.vendor;
    if (!(BRANDS.has(v) || v === "Gibson Custom")) continue;
    const brand = v === "Gibson Custom" ? "Gibson" : v;
    const full = modelOf(p.title, v);
    const model = full.split(",")[0].trim();
    const color = full.includes(",") ? full.split(",").slice(1).join(",").trim() : "";
    const key = brand + "|" + model;
    if (!fam.has(key)) fam.set(key, { brand, model, items: [], vendor: v });
    fam.get(key).items.push({ p, color });
  }
  const families = Array.from(fam.values());
  console.log("model families:", families.length);

  const records = [];
  await pool(families, 2, async (f, idx) => {
    await sleep(400);
    const rep = f.items[0].p;
    const price = Math.min(...rep.variants.filter((v) => v.available).map((v) => parseFloat(v.price)));
    const img = rep.images.find((im) => /body/i.test(im.src)) || rep.images[0];
    let specs = {};
    try { specs = mapSpecs(parseSpecs(await getText(`${BASE}/products/${rep.handle}`))); } catch (e) { /* 사양 없이 진행 */ }
    const typeAcoustic = rep.product_type === "Acoustic Guitar";
    const rec = {
      id: "gibson-" + slug(f.brand + " " + f.model),
      brand: f.brand,
      brandTier: "해외 대기업",
      model: f.model,
      dataStatus: "official",
      saleStatus: "판매중",
      priceUsd: Number.isFinite(price) ? Math.round(price) : undefined,
      imageUrl: img ? img.src : undefined,
      officialUrl: `${BASE}/products/${rep.handle}`,
      colorName: f.items[0].color || undefined,
      colorOptions: Array.from(new Set(f.items.map((x) => x.color).filter(Boolean))).slice(0, 8),
      bodyShape: specs.bodyShapeRaw || (typeAcoustic ? "Acoustic" : undefined),
      verifiedAt: today,
      verification: "verified", // 사이트에서 프로그램이 직접 읽은 값
      sourceNote: "gibson.com 공식 상점 · " + f.vendor,
    };
    delete specs.bodyShapeRaw;
    Object.assign(rec, specs);
    if (typeAcoustic && !rec.pickupConfig) rec.pickupConfig = "Acoustic";
    records[idx] = rec;
    if (idx % 25 === 0) console.log("  specs", idx + "/" + families.length);
  });

  // 2) 공식 인증 빈티지(중고) 매물: 한 상품 = 한 매물
  const used = guitars.filter((p) => p.vendor === "Gibson Certified Vintage").map((p) => {
    const price = Math.min(...p.variants.filter((v) => v.available).map((v) => parseFloat(v.price)));
    const img = p.images.find((im) => /body|front/i.test(im.src)) || p.images[0];
    return {
      id: "gibson-cv-" + slug(p.handle),
      brand: "Gibson",
      brandTier: "해외 대기업",
      model: p.title.replace(/^Gibson Certified Vintage\s+/i, "Certified Vintage "),
      dataStatus: "official",
      saleStatus: "중고존재",
      priceUsd: Number.isFinite(price) ? Math.round(price) : undefined,
      imageUrl: img ? img.src : undefined,
      officialUrl: `${BASE}/products/${p.handle}`,
      verifiedAt: today,
      verification: "verified", // 사이트에서 프로그램이 직접 읽은 값
      sourceNote: "gibson.com 공식 인증 빈티지(중고)",
    };
  });

  const out = records.filter(Boolean).concat(used);
  const seen = new Set();
  const uniq = out.filter((r) => (seen.has(r.id) ? false : (seen.add(r.id), true)));
  fs.writeFileSync(OUT, JSON.stringify(uniq, null, 1));

  // 카탈로그의 같은 브랜드 항목(모델명 색인)은 공식 라인업이 대체하므로 제거
  const cat = JSON.parse(fs.readFileSync(CATALOG, "utf8"));
  const kept = cat.filter((g) => !BRANDS.has(g.brand));
  fs.writeFileSync(CATALOG, JSON.stringify(kept, null, 1));

  const withSpec = uniq.filter((r) => r.bodyWood && r.scaleMm).length;
  console.log(JSON.stringify({ models: records.length, usedListings: used.length, total: uniq.length, withImage: uniq.filter((r) => r.imageUrl).length, withPrice: uniq.filter((r) => r.priceUsd).length, withSpecs: withSpec, removedFromCatalog: cat.length - kept.length }, null, 1));
})();
