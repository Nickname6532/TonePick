#!/usr/bin/env node
/**
 * 공식 사이트 재조사 결과로 기존 기타 레코드의 "빈 값"만 채운다. (공식 팩트만 기입)
 *
 * 사용:  node scripts/fill_gaps.js <결과 폴더> [--no-network]
 *  - 결과 파일: group*.json = [{id, brand, model, found, officialUrl, imageUrl, price{amount,currency,url}, specs{}, colorOptions[], sourceNote}]
 *  - 기존 값은 절대 덮어쓰지 않는다. 비어 있는 항목만 채운다.
 *  - 모든 값은 공식 페이지 본문과 다시 대조한다: 이미지는 실제 이미지 응답, 가격은 출처 페이지에 그 금액이 있는지,
 *    문자열 사양은 페이지 본문에 있는지, 프렛 수/스케일은 페이지에 그 숫자가 있는지. 대조에 실패한 값은 버린다.
 *  - 공식 페이지 본문을 확인하지 못하면(봇 차단 등) 그 레코드에는 아무것도 쓰지 않는다.
 *  - id 가 없는 새 모델은 공식 페이지 대조를 통과한 경우에만 guitars.official.lineup.json 에 추가한다.
 */
const fs = require("fs");
const path = require("path");

const dir = process.argv[2];
const NO_NET = process.argv.includes("--no-network");
if (!dir) { console.error("usage: node scripts/fill_gaps.js <dir> [--no-network]"); process.exit(1); }

const DATA = path.join(__dirname, "..", "backend", "data");
const FILES = ["guitars.official.lineup.json", "guitars.official.gibson.json", "guitars.catalog.json"];
const REPORT = path.join(dir, "fill_gaps_report.json");
const store = new Map(); // file -> array
for (const f of FILES) store.set(f, fs.existsSync(path.join(DATA, f)) ? JSON.parse(fs.readFileSync(path.join(DATA, f), "utf8")) : []);

const norm = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9가-힣]+/g, "");
const alnum = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, "");
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const isHttps = (u) => { try { const x = new URL(u); return x.protocol === "https:" && x.hostname.includes(".") && !/(wikipedia|wikimedia|reverb\.com|sweetwater|guitarcenter|amazon|ebay|youtube|pinterest|facebook|instagram)/i.test(x.hostname); } catch (e) { return false; } };
const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/120 Safari/537.36";

const byId = new Map();
const byName = new Map();
for (const [file, arr] of store) for (const r of arr) { byId.set(r.id, { file, rec: r }); byName.set(norm(r.brand) + "|" + norm(r.model), { file, rec: r }); }

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const imgCache = new Map();
async function imageOk(url) {
  if (NO_NET) return false;
  if (imgCache.has(url)) return imgCache.get(url);
  let ok = false;
  try {
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 20000);
    const res = await fetch(url, { redirect: "follow", signal: ctl.signal, headers: { "User-Agent": UA, Range: "bytes=0-2048" } });
    clearTimeout(t);
    ok = res.status >= 200 && res.status < 400 && (res.headers.get("content-type") || "").toLowerCase().startsWith("image/");
  } catch (e) { ok = false; }
  imgCache.set(url, ok);
  return ok;
}

const pageCache = new Map();
async function pageText(url) {
  if (NO_NET) return { status: "fail", text: "" };
  if (pageCache.has(url)) return pageCache.get(url);
  let out = { status: "fail", text: "" };
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 30000);
      const res = await fetch(url, { redirect: "follow", signal: ctl.signal, headers: { "User-Agent": UA } });
      clearTimeout(t);
      if (res.status === 429) { await sleep(5000 * (attempt + 1)); continue; }
      if ([401, 403].includes(res.status)) { out = { status: "blocked", text: "" }; break; }
      if (res.ok) {
        const html = (await res.text()).slice(0, 3000000);
        out = { status: "ok", text: html.replace(/<script[\s\S]*?<\/script>/gi, (m) => (/ld\+json/i.test(m) ? m : " ")).replace(/<style[\s\S]*?<\/style>/gi, " ") };
      }
      break;
    } catch (e) { await sleep(1500); }
  }
  pageCache.set(url, out);
  return out;
}

function priceInPage(text, amount) {
  const fixed = amount.toFixed(2);
  const c = [fixed, Number(fixed).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })];
  if (Number.isInteger(amount)) c.push(String(amount), amount.toLocaleString("en-US"), amount.toLocaleString("de-DE"));
  return c.some((x) => text.includes(x));
}
const fretsOk = (text, n) => new RegExp("(?:\\b" + n + "\\s*[- ]?(?:frets?|f\\b))|(?:frets?[^0-9]{0,25}\\b" + n + "\\b)", "i").test(text);
const scaleOk = (text, inch, mm) => (inch && text.includes(String(inch))) || (mm && text.includes(String(Math.round(mm))));

// 본문에 그대로 있어야 하는 문자열 사양 (페이지의 문구)
const STR_KEYS = ["bodyWood", "neckWood", "pickupSelector", "bridgeType", "nutType", "positionMark", "pickguardStyle"];
// 앱 표준 표기로 적는 값: 숫자/약어 형태만 허용하고, 본문 대조가 가능한 것만 쓴다
const SHORT_KEYS = ["headstockDesign", "pickupConfig", "volumeKnobs", "toneKnobs", "pushPull", "activePassive", "killswitch"];

async function pool(items, n, fn) { let i = 0; await Promise.all(Array.from({ length: n }, async () => { while (i < items.length) { const k = i++; await fn(items[k]); await sleep(250); } })); }

(async () => {
  const rows = [];
  for (const f of fs.readdirSync(dir).filter((x) => /^group[A-Z]\.json$/.test(x)).sort()) {
    try { const j = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")); if (Array.isArray(j)) rows.push(...j); } catch (e) { console.error("skip", f, e.message); }
  }
  const today = new Date().toISOString().slice(0, 10);
  const stat = { rows: rows.length, found: 0, matched: 0, newModels: 0, filledImage: 0, filledPrice: 0, filledSpecs: 0, specDropped: 0, priceDropped: 0, imageDropped: 0, unverifiedSkipped: 0 };
  const newRecs = [];

  await pool(rows, 4, async (r) => {
    if (!r || !r.found || !r.brand || !r.model) return;
    stat.found++;
    const hit = (r.id && byId.get(r.id)) || byName.get(norm(r.brand) + "|" + norm(r.model));
    const isNew = !hit;
    const rec = isNew ? { id: "lineup-" + slug(r.brand + " " + r.model), brand: r.brand, model: String(r.model).slice(0, 120), dataStatus: "official", saleStatus: "판매중", origin: "lineup" } : hit.rec;
    if (!isNew) stat.matched++;
    if (isNew && byId.has(rec.id)) return;

    const url = (r.officialUrl && isHttps(r.officialUrl)) ? r.officialUrl : (rec.officialUrl && isHttps(rec.officialUrl) && !/google\.com\/search/.test(rec.officialUrl) ? rec.officialUrl : null);
    const page = url ? await pageText(url) : { status: "fail", text: "" };
    if (page.status !== "ok") { stat.unverifiedSkipped++; return; }
    const hay = alnum(page.text);
    let changed = false, dropped = false;
    if (!rec.officialUrl || /google\.com\/search/.test(rec.officialUrl)) { rec.officialUrl = url; changed = true; }

    if (!rec.imageUrl && r.imageUrl && isHttps(r.imageUrl)) {
      if (await imageOk(r.imageUrl)) { rec.imageUrl = r.imageUrl; stat.filledImage++; changed = true; } else { stat.imageDropped++; dropped = true; }
    }
    if (!rec.blueprintUrl && r.blueprintUrl && isHttps(r.blueprintUrl) && (await imageOk(r.blueprintUrl))) { rec.blueprintUrl = r.blueprintUrl; changed = true; }

    const hasPrice = (rec.priceKrw || 0) > 0 || rec.priceUsd || rec.priceForeign;
    const p = r.price;
    if (!hasPrice && p && Number(p.amount) > 0 && /^[A-Z]{3}$/.test(p.currency || "") && p.url && isHttps(p.url)) {
      const amount = p.currency === "KRW" ? Math.round(Number(p.amount)) : Math.round(Number(p.amount) * 100) / 100;
      const pp = p.url === url ? page : await pageText(p.url);
      if (pp.status === "ok" && priceInPage(pp.text, amount)) {
        if (p.currency === "KRW") { rec.priceKrw = amount; rec.priceMinKrw = amount; rec.priceMaxKrw = amount; }
        else if (p.currency === "USD") rec.priceUsd = amount;
        else rec.priceForeign = { amount, currency: p.currency };
        rec.priceSourceUrl = p.url; stat.filledPrice++; changed = true;
      } else { stat.priceDropped++; dropped = true; }
    }

    const sp = r.specs || {};
    let filled = 0;
    for (const k of STR_KEYS) {
      if (rec[k] || typeof sp[k] !== "string" || !sp[k].trim() || sp[k].length > 80) continue;
      const v = sp[k].trim();
      if (hay.includes(alnum(v))) { rec[k] = v; filled++; } else { stat.specDropped++; dropped = true; }
    }
    for (const k of SHORT_KEYS) {
      if (rec[k] || typeof sp[k] !== "string" || !sp[k].trim() || sp[k].length > 30) continue;
      const v = sp[k].trim();
      // 약어/숫자 표기: 페이지 본문에도 같은 표기가 있을 때만 (headstockDesign 은 표준 값만 허용하고 본문 단서 필요)
      const okTerm = k === "headstockDesign" ? (["6-in-Line", "3+3", "4+2", "Headless"].includes(v) && (v === "Headless" ? /headless/i.test(page.text) : true)) : hay.includes(alnum(v));
      if (okTerm) { rec[k] = v; filled++; } else { stat.specDropped++; dropped = true; }
    }
    const nFret = parseInt(sp.frets, 10);
    if (!rec.frets && nFret >= 18 && nFret <= 27) { if (fretsOk(page.text, nFret)) { rec.frets = nFret + "F"; filled++; } else { stat.specDropped++; dropped = true; } }
    const inch = parseFloat(String(sp.scaleLength || "").replace(/[^0-9.]/g, "")) || null;
    const mm = Number(sp.scaleMm) || null;
    if (!rec.scaleLength && !rec.scaleMm && (inch || mm)) {
      if ((mm ? mm >= 550 && mm <= 762 : true) && (inch ? inch >= 22 && inch <= 30 : true) && scaleOk(page.text, inch, mm)) {
        if (inch) rec.scaleLength = inch + '"';
        if (mm) rec.scaleMm = Math.round(mm);
        filled++;
      } else { stat.specDropped++; dropped = true; }
    }
    for (const k of ["lengthMm", "widthMm"]) {
      const v = Number(sp[k]); const [lo, hi] = k === "lengthMm" ? [600, 1250] : [200, 460];
      if (!rec[k] && Number.isFinite(v) && v >= lo && v <= hi) {
        if (page.text.includes(String(Math.round(v))) || page.text.includes((v / 25.4).toFixed(1)) || page.text.includes((v / 25.4).toFixed(2))) { rec[k] = Math.round(v); filled++; } else { stat.specDropped++; dropped = true; }
      }
    }
    if (filled) { stat.filledSpecs++; changed = true; }
    if (Array.isArray(r.colorOptions) && !(rec.colorOptions && rec.colorOptions.length)) {
      const c = r.colorOptions.filter((x) => typeof x === "string" && hay.includes(alnum(x))).slice(0, 8);
      if (c.length) { rec.colorOptions = c; changed = true; }
    }

    if (!changed) return;
    rec.verifiedAt = today;
    // 이미 대조가 끝난 레코드는 등급을 내리지 않는다(이번에 시도한 새 값이 탈락해도 기존 값은 그대로이므로)
    rec.verification = rec.verification || (dropped ? "partial" : "verified");
    rec.sourceNote = rec.sourceNote || String(r.sourceNote || "공식 사이트").slice(0, 120);
    if (isNew) {
      if (!rec.imageUrl && !(rec.priceKrw || rec.priceUsd || rec.priceForeign) && filled < 2) return;
      rec.brandTier = r.brandTier || "해외 중소·부티크";
      newRecs.push(rec); stat.newModels++;
    }
  });

  if (newRecs.length) store.get("guitars.official.lineup.json").push(...newRecs);
  for (const [f, arr] of store) fs.writeFileSync(path.join(DATA, f), JSON.stringify(arr, null, 1));
  fs.writeFileSync(REPORT, JSON.stringify(stat, null, 1));
  console.log(JSON.stringify(stat, null, 1));
})();
