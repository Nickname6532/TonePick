#!/usr/bin/env node
/**
 * 131개 제조사 전수 커버리지 1차 확장 수집 스크립트.
 * 공개 접근 가능한 공식 스토어(Shopify /products.json, WordPress REST API, 공개 HTML)에서만
 * 실제 기타 모델, 원 통화 공식 가격, 공식 URL, 이미지 URL, 주요 사양을 수집해
 * backend/data/guitars.official.expanded.json 에 저장한다.
 *
 * 원칙:
 *  - Cloudflare / 403 / CAPTCHA 차단은 절대 우회하지 않고 blocked 로 기록 후 건너뛴다.
 *  - 환율 임의 환산 금지: 공식 페이지/API 에서 확인된 원 통화 그대로 기록한다.
 *  - 부품/액세서리/베이스/우쿨렐레는 엄격히 제외한다.
 *
 * 사용:
 *   node scripts/expand_manufacturers.js [--dry-run]
 */
const fs = require("fs");
const path = require("path");

const DATA_DIR = path.join(__dirname, "..", "backend", "data");
const OUT_FILE = path.join(DATA_DIR, "guitars.official.expanded.json");
const CATALOG_FILE = path.join(DATA_DIR, "guitars.catalog.json");
const DRY_RUN = process.argv.includes("--dry-run");
const CATALOG_ONLY = process.argv.includes("--catalog-only");
const TODAY = new Date().toISOString().slice(0, 10);
const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

const norm = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9가-힣]+/g, "");
const slug = (s) =>
  String(s || "")
    .toLowerCase()
    .replace(/[^a-z0-9가-힣]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 80);

const decodeHtml = (s) =>
  String(s || "")
    .replace(/&#8217;|&rsquo;/g, "'")
    .replace(/&#8216;|&lsquo;/g, "'")
    .replace(/&#8220;|&#8221;|&ldquo;|&rdquo;/g, '"')
    .replace(/&#8211;|&ndash;/g, "-")
    .replace(/&#8212;|&mdash;/g, "-")
    .replace(/&#038;|&amp;/g, "&")
    .replace(/&trade;|&#8482;/g, "")
    .replace(/&reg;|&#174;/g, "")
    .replace(/&oacute;/gi, "ó")
    .replace(/&aacute;/gi, "á")
    .replace(/&eacute;/gi, "é")
    .replace(/&iacute;/gi, "í")
    .replace(/&uacute;/gi, "ú")
    .replace(/&ntilde;/gi, "ñ")
    .replace(/&nbsp;/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const isHttps = (u) => {
  try {
    const x = new URL(u);
    return x.protocol === "https:" && x.hostname.includes(".");
  } catch {
    return false;
  }
};

function isExcludedProduct(title, productType = "", url = "") {
  const text = `${title} ${productType}`.toLowerCase();
  const u = String(url || "").toLowerCase();
  // 베이스/우쿨렐레/밴조/만돌린 제외
  if (/\b(bass|ukulele|banjo|mandolin|cello|violin|viola|kalimba|cajon|drum|amp|amplifier|cabinet|combo|pedal|footswitch|headphone|speaker|microphone|interface)\b/i.test(text)) {
    // 예외: "Basswood" 바디 목재나 "with ... Amplifier" 아닌 순수 타이틀 검사
    if (!/\bbasswood\b/i.test(text) || /\belectric bass|acoustic bass|precision bass|jazz bass|4-string bass|5-string bass|bass guitar\b/i.test(text)) {
      if (/\b(bass\s*guitar|precision\s*bass|jazz\s*bass|p-?bass|j-?bass|4-?string\s*bass|5-?string\s*bass|6-?string\s*bass|acoustic\s*bass|electric\s*bass|\bbass\b)\b/i.test(title)) {
        return true;
      }
      if (/\b(ukulele|banjo|mandolin|amplifier|amp\b|pedal|cabinet|combo|footswitch)\b/i.test(title)) {
        return true;
      }
    }
  }
  // 부품/액세서리/의류 제외
  if (
    /\b(knob|bridge\s*$|strap|hardshell\s*case|gig\s*bag|soft\s*case|guitar\s*case|strings?\s*$|string\s*set|pick\s*pack|guitar\s*picks?|cable|tuner|stand\s*$|capo|slide\s*$|pickup\s*set|humbucker\s*set|pickguard|t-?shirt|hoodie|hat\b|mug|coaster|keychain|gift\s*card|care\s*kit|polish|humidifier|metronome|replacement\s*neck|replacement\s*body|parts?\b|accessories)\b/i.test(
      title
    )
  ) {
    if (!/\bwith\s+.*(case|bag|bridge|hardware)\b/i.test(title) && !/\b(12|7|8|6)-?string\b/i.test(title)) {
      return true;
    }
  }
  if (/\/(bass|basses|ukulele|accessories|parts|amps|pedals|merch|discontinued|feed)\//i.test(u)) return true;
  if (/\/(e-jb|e-amaze|e-ap|e-bb|e-bottombump|e-lw|g-jb|g-bb|g-amaze|g-ap|e2-ap|ccllb\d)\b/i.test(u)) return true;
  if (/model-400[0-9]/i.test(title) || /model-400[0-9]/i.test(u)) return true; // Rickenbacker 4000 series basses
  if (/hard\s*puncher/i.test(title)) return true; // Tokai Hard Puncher is P-Bass
  if (/\b(sample\s+product|product\s+list|discontinued|deposit|custom\s+setup|setup\s+service)\b/i.test(title)) return true;
  return false;
}

/** 텍스트에서 확인 가능한 사양만 보수적으로 추출 */
function extractSpecsFromText(raw) {
  const txt = decodeHtml(raw);
  const specs = {};

  const bodyWoodM = txt.match(
    /(?:body(?:\s*wood|\s*material)?|top(?:\s*wood)?)[:\s-]{1,12}(alder|ash|mahogany|basswood|poplar|nyatoh|okoume|swamp ash|spruce|sitka spruce|cedar|maple|walnut|koa|korina|linden|rosewood|sapele|pine|paulownia|agathis|meranti)/i
  );
  if (bodyWoodM) specs.bodyWood = bodyWoodM[1].replace(/\b\w/g, (c) => c.toUpperCase());

  const neckWoodM = txt.match(
    /(?:neck(?:\s*wood|\s*material)?)[:\s-]{1,12}(roasted maple|hard maple|canadian maple|maple|mahogany|walnut|nyatoh|okoume|cedar|nato|wenge|bubinga)/i
  );
  if (neckWoodM) specs.neckWood = neckWoodM[1].replace(/\b\w/g, (c) => c.toUpperCase());

  const fretsM = txt.match(/\b(18|19|20|21|22|24|27)\s*(?:medium|jumbo|narrow|vintage|stainless|nickel)?\s*frets?\b/i);
  if (fretsM) specs.frets = `${fretsM[1]}F`;

  const scaleInM = txt.match(/\b(24\.0|24\.75|25\.0|25\.5|25\.4|26\.5|27\.0|25\.6|24\.5)\s*(?:"|inch|in\b)/i);
  const scaleMmM = txt.match(/\b(610|625|628|629|635|645|648|650|660|673|686)\s*mm\b/i);
  if (scaleInM) {
    specs.scaleLength = `${scaleInM[1]}"`;
    const mm = Math.round(parseFloat(scaleInM[1]) * 25.4);
    if (mm >= 550 && mm <= 762) specs.scaleMm = mm;
  } else if (scaleMmM) {
    const mm = parseInt(scaleMmM[1], 10);
    if (mm >= 550 && mm <= 762) {
      specs.scaleMm = mm;
      specs.scaleLength = `${(mm / 25.4).toFixed(2)}"`;
    }
  }

  const puM = txt.match(/\b(SSS|HSS|HSH|HH|SS|HS|SH|P-?90)\b/);
  if (puM) specs.pickupConfig = puM[1].toUpperCase();

  const shapeM = txt.match(
    /\b(Stratocaster|Telecaster|Jazzmaster|Jaguar|Mustang|Les Paul|SG|Flying V|Explorer|Dreadnought|Grand Auditorium|Concert|Parlor|Jumbo|Orchestra|Classical|Hollow Body|Semi-Hollow|Archtop|Superstrat|Single Cut|Double Cut|Offset|Headless)\b/i
  );
  if (shapeM) specs.bodyShape = shapeM[1];

  return specs;
}

async function fetchText(url, timeoutMs = 15000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      redirect: "follow",
      signal: ctl.signal,
      headers: { "User-Agent": UA, Accept: "application/json,text/html,*/*" },
    });
    clearTimeout(t);
    if ([401, 403, 429].includes(res.status)) return { status: "blocked", code: res.status, text: "" };
    if (!res.ok) return { status: "fail", code: res.status, text: "" };
    const text = await res.text();
    if (/cf-browser-verification|just a moment|attention required! \| cloudflare/i.test(text.slice(0, 5000))) {
      return { status: "blocked", code: 403, text: "" };
    }
    return { status: "ok", code: res.status, text };
  } catch (e) {
    clearTimeout(t);
    return { status: "fail", code: 0, text: "", error: e.message };
  }
}

async function fetchJson(url) {
  const r = await fetchText(url);
  if (r.status !== "ok") return { ...r, data: null };
  try {
    return { ...r, data: JSON.parse(r.text) };
  } catch {
    return { status: "fail", code: r.code, data: null };
  }
}

async function pool(items, n, fn) {
  let i = 0;
  await Promise.all(
    Array.from({ length: n }, async () => {
      while (i < items.length) {
        const k = i++;
        await fn(items[k]);
      }
    })
  );
}

/** 1. Shopify /products.json 수집기 */
async function collectShopify({ brand, brandTier, endpoint, baseUrl, currency, limit = 30, sourceNote }) {
  const res = await fetchJson(endpoint);
  if (res.status !== "ok" || !res.data || !Array.isArray(res.data.products)) {
    return { brand, status: res.status, code: res.code, records: [] };
  }
  const records = [];
  for (const p of res.data.products) {
    if (records.length >= limit) break;
    const title = decodeHtml(p.title || "").slice(0, 120);
    if (!title) continue;
    const officialUrl = `${baseUrl.replace(/\/$/, "")}/products/${p.handle}`;
    if (isExcludedProduct(title, p.product_type || "", officialUrl)) continue;

    const imageUrl = p.images && p.images[0] && isHttps(p.images[0].src) ? p.images[0].src : undefined;
    const variantPrices = (p.variants || [])
      .map((v) => parseFloat(v.price))
      .filter((x) => Number.isFinite(x) && x > 0);
    const minPrice = variantPrices.length ? Math.min(...variantPrices) : null;
    const maxPrice = variantPrices.length ? Math.max(...variantPrices) : null;

    const specs = extractSpecsFromText(`${title} ${p.body_html || ""}`);
    const rec = {
      brand,
      model: title,
      brandTier,
      dataStatus: "official",
      saleStatus: "판매중",
      verification: imageUrl && minPrice ? "verified" : "partial",
      verifiedAt: TODAY,
      officialUrl,
      sourceNote,
      ...specs,
    };
    if (imageUrl) rec.imageUrl = imageUrl;

    if (minPrice) {
      if (currency === "KRW" && minPrice >= 50000 && minPrice <= 100000000) {
        rec.priceKrw = Math.round(minPrice);
        rec.priceMinKrw = Math.round(minPrice);
        rec.priceMaxKrw = Math.round(maxPrice || minPrice);
        rec.priceSourceUrl = officialUrl;
      } else if (currency === "USD" && minPrice >= 50 && minPrice <= 500000) {
        rec.priceUsd = Math.round(minPrice * 100) / 100;
        rec.priceSourceUrl = officialUrl;
      } else if (currency && currency !== "KRW" && currency !== "USD" && minPrice >= 50) {
        rec.priceForeign = { currency, amount: Math.round(minPrice * 100) / 100 };
        rec.priceSourceUrl = officialUrl;
      }
    }
    records.push(rec);
  }
  return { brand, status: "ok", records };
}

/** 2. WordPress REST API 수집기 */
async function collectWordPress({ brand, brandTier, endpoint, limit = 30, sourceNote, defaultShape }) {
  const res = await fetchJson(endpoint);
  if (res.status !== "ok" || !Array.isArray(res.data)) {
    return { brand, status: res.status, code: res.code, records: [] };
  }
  const records = [];
  for (const item of res.data) {
    if (records.length >= limit) break;
    let title = decodeHtml(item.title?.rendered || item.name || "").slice(0, 120);
    if (!title) continue;
    // 브랜드 접두사 중복 정리
    const prefixRe = new RegExp(`^${brand.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s+`, "i");
    if (title.length > brand.length + 3 && prefixRe.test(title)) {
      title = title.replace(prefixRe, "").trim();
    }
    const officialUrl = item.link;
    if (!isHttps(officialUrl)) continue;
    if (isExcludedProduct(title, "", officialUrl)) continue;
    if (/our-new-lineup|sample-product/i.test(officialUrl)) continue;

    let imageUrl = item._embedded?.["wp:featuredmedia"]?.[0]?.source_url || null;
    if (!imageUrl && item.content?.rendered) {
      const m = item.content.rendered.match(/<img[^>]+src="(https:\/\/[^"]+\.(?:jpg|jpeg|png|webp)[^"]*)"/i);
      if (m) imageUrl = m[1];
    }
    if (imageUrl && !isHttps(imageUrl)) imageUrl = null;

    const rawText = `${title} ${item.excerpt?.rendered || ""} ${item.content?.rendered || ""}`;
    const specs = extractSpecsFromText(rawText);
    if (!specs.bodyShape && defaultShape) specs.bodyShape = defaultShape;

    const rec = {
      brand,
      model: title,
      brandTier,
      dataStatus: "official",
      saleStatus: "판매중",
      verification: imageUrl ? "verified" : "partial",
      verifiedAt: TODAY,
      officialUrl,
      sourceNote,
      ...specs,
    };
    if (imageUrl) rec.imageUrl = imageUrl;

    // 공식 페이지에 명시된 EUR/USD/JPY 가격이 있으면 추출 (보수적)
    const jpyM = decodeHtml(rawText).match(/(?:¥|￥)\s*([0-9,]{5,9})/);
    const eurM = decodeHtml(rawText).match(/€\s*([0-9.,]{3,8})/);
    if (jpyM) {
      const amt = parseInt(jpyM[1].replace(/,/g, ""), 10);
      if (amt >= 15000 && amt <= 5000000) {
        rec.priceForeign = { currency: "JPY", amount: amt };
        rec.priceSourceUrl = officialUrl;
      }
    } else if (eurM) {
      const amt = parseFloat(eurM[1].replace(/,/g, ""));
      if (amt >= 80 && amt <= 50000) {
        rec.priceForeign = { currency: "EUR", amount: amt };
        rec.priceSourceUrl = officialUrl;
      }
    }

    records.push(rec);
  }
  return { brand, status: "ok", records };
}

/** 3. 공개 HTML 카탈로그 + 상세 페이지 수집기 */
async function collectHtmlCatalog({
  brand,
  brandTier,
  listUrl,
  linkRegex,
  resolveUrl,
  limit = 16,
  sourceNote,
  cleanTitle,
  currencyHint,
  preferTitle = false,
}) {
  const listRes = await fetchText(listUrl);
  if (listRes.status !== "ok") return { brand, status: listRes.status, code: listRes.code, records: [] };

  const links = [];
  const seen = new Set();
  for (const m of listRes.text.matchAll(linkRegex)) {
    const raw = m[1];
    const full = resolveUrl(raw);
    if (!full || !isHttps(full) || seen.has(full)) continue;
    if (isExcludedProduct("", "", full)) continue;
    seen.add(full);
    links.push(full);
    if (links.length >= limit) break;
  }

  const records = [];
  await pool(links, 4, async (url) => {
    const page = await fetchText(url);
    if (page.status !== "ok") return;
    const html = page.text;
    const h1Text = decodeHtml(html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1] || "");
    const ogText = decodeHtml(
      html.match(/property="og:title"\s+content="([^"]+)"/i)?.[1] ||
        html.match(/content="([^"]+)"\s+property="og:title"/i)?.[1] ||
        ""
    );
    const titleText = decodeHtml(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || "");
    let model = preferTitle ? ogText || titleText || h1Text : h1Text || ogText || titleText;
    if (cleanTitle) model = cleanTitle(model);
    model = model.slice(0, 120).trim();
    if (!model || model.length < 2 || isExcludedProduct(model, "", url)) return;

    let imageUrl =
      html.match(/property="og:image"\s+content="(https:\/\/[^"]+)"/i)?.[1] ||
      html.match(/content="(https:\/\/[^"]+)"\s+property="og:image"/i)?.[1] ||
      html.match(/<img[^>]+src="(https:\/\/[^"]+\.(?:jpg|jpeg|png|webp)[^"]*)"/i)?.[1];
    if (imageUrl && (!isHttps(imageUrl) || /logo|icon|favicon|spacer/i.test(imageUrl))) {
      const altImg = [...html.matchAll(/<img[^>]+src="([^"]+\.(?:jpg|jpeg|png|webp)[^"]*)"/gi)]
        .map((m) => (m[1].startsWith("http") ? m[1] : new URL(m[1], url).href))
        .find((u) => isHttps(u) && !/logo|icon|favicon|banner|sprite|arrow|sns/i.test(u));
      imageUrl = altImg || null;
    }

    const specs = extractSpecsFromText(html.replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " "));
    const rec = {
      brand,
      model,
      brandTier,
      dataStatus: "official",
      saleStatus: "판매중",
      verification: imageUrl ? "verified" : "partial",
      verifiedAt: TODAY,
      officialUrl: url,
      sourceNote,
      ...specs,
    };
    if (imageUrl) rec.imageUrl = imageUrl;

    // JSON-LD 또는 페이지 내 원 통화 가격 파싱
    const ldPriceM =
      html.match(/"priceCurrency"\s*:\s*"([A-Z]{3})"[^}]{0,120}"price"\s*:\s*"?([0-9.]+)"?/i) ||
      html.match(/"price"\s*:\s*"?([0-9.]+)"?[^}]{0,120}"priceCurrency"\s*:\s*"([A-Z]{3})"/i);
    if (ldPriceM) {
      const isCurFirst = /^[A-Z]{3}$/.test(ldPriceM[1]);
      const cur = isCurFirst ? ldPriceM[1] : ldPriceM[2];
      const amt = parseFloat(isCurFirst ? ldPriceM[2] : ldPriceM[1]);
      if (Number.isFinite(amt) && amt > 0) {
        if (cur === "KRW" && amt >= 50000 && amt <= 100000000) {
          rec.priceKrw = Math.round(amt);
          rec.priceMinKrw = Math.round(amt);
          rec.priceMaxKrw = Math.round(amt);
          rec.priceSourceUrl = url;
        } else if (cur === "USD" && amt >= 50 && amt <= 500000) {
          rec.priceUsd = Math.round(amt * 100) / 100;
          rec.priceSourceUrl = url;
        } else if (amt >= 50) {
          rec.priceForeign = { currency: cur, amount: Math.round(amt * 100) / 100 };
          rec.priceSourceUrl = url;
        }
      }
    } else if (currencyHint === "JPY") {
      const m = html.match(/(?:¥|￥|税込)\s*([0-9,]{5,9})\s*(?:円|\(|<)/) || html.match(/([0-9,]{5,9})\s*円/);
      if (m) {
        const amt = parseInt(m[1].replace(/,/g, ""), 10);
        if (amt >= 15000 && amt <= 5000000) {
          rec.priceForeign = { currency: "JPY", amount: amt };
          rec.priceSourceUrl = url;
        }
      }
    } else if (currencyHint === "KRW") {
      const m = html.match(/([0-9]{1,2},[0-9]{3},000|[0-9]{3},000)\s*원/);
      if (m) {
        const amt = parseInt(m[1].replace(/,/g, ""), 10);
        if (amt >= 80000 && amt <= 30000000) {
          rec.priceKrw = amt;
          rec.priceMinKrw = amt;
          rec.priceMaxKrw = amt;
          rec.priceSourceUrl = url;
        }
      }
    } else if (currencyHint === "USD") {
      const m = html.match(/\$\s*([0-9,]{3,6}(?:\.[0-9]{2})?)/);
      if (m) {
        const amt = parseFloat(m[1].replace(/,/g, ""));
        if (amt >= 100 && amt <= 50000) {
          rec.priceUsd = amt;
          rec.priceSourceUrl = url;
        }
      }
    }

    records.push(rec);
  });

  return { brand, status: "ok", records };
}

async function main() {
  // 기존 레코드 키 로드 (중복 방지)
  const existingKeys = new Set();
  const existingIds = new Set();
  for (const f of fs.readdirSync(DATA_DIR).filter((x) => /^guitars.*\.json$/.test(x) && x !== "guitars.official.expanded.json")) {
    const arr = JSON.parse(fs.readFileSync(path.join(DATA_DIR, f), "utf8"));
    for (const r of arr) {
      if (f !== "guitars.catalog.json") {
        existingKeys.add(norm(r.brand) + "|" + norm(r.model));
      }
      if (r.id) existingIds.add(r.id);
    }
  }

  const jobs = [
    // Shopify 공식 스토어
    () =>
      collectShopify({
        brand: "Fender",
        brandTier: "해외 대기업",
        endpoint: "https://www.fender.com/collections/electric-guitars/products.json?limit=50",
        baseUrl: "https://www.fender.com",
        currency: "USD",
        limit: 35,
        sourceNote: "Fender 공식 스토어 Shopify 카탈로그",
      }),
    () =>
      collectShopify({
        brand: "Fender",
        brandTier: "해외 대기업",
        endpoint: "https://www.fender.com/collections/acoustic-guitars/products.json?limit=30",
        baseUrl: "https://www.fender.com",
        currency: "USD",
        limit: 15,
        sourceNote: "Fender 공식 스토어 어쿠스틱 카탈로그",
      }),
    () =>
      collectShopify({
        brand: "Squier",
        brandTier: "해외 대기업",
        endpoint: "https://www.fender.com/collections/squier-electric-guitars/products.json?limit=50",
        baseUrl: "https://www.fender.com",
        currency: "USD",
        limit: 30,
        sourceNote: "Fender/Squier 공식 스토어 Shopify 카탈로그",
      }),
    () =>
      collectShopify({
        brand: "Ormsby",
        brandTier: "해외 중견/부티크",
        endpoint: "https://www.ormsbyguitars.com/products.json?limit=50",
        baseUrl: "https://www.ormsbyguitars.com",
        currency: "KRW",
        limit: 25,
        sourceNote: "Ormsby Guitars 공식 스토어 (KRW 현지화 가격)",
      }),
    () =>
      collectShopify({
        brand: "Tokai",
        brandTier: "해외 중견/부티크",
        endpoint: "https://www.tokaiguitars.com/products.json?limit=30",
        baseUrl: "https://www.tokaiguitars.com",
        currency: "USD",
        limit: 20,
        sourceNote: "Tokai Guitars 공식 스토어",
      }),

    // WordPress REST API 공식 카탈로그
    () =>
      collectWordPress({
        brand: "Harley Benton",
        brandTier: "해외 중견/부티크",
        endpoint: "https://harleybenton.com/wp-json/wp/v2/product?product_cat=25&per_page=35&_embed",
        limit: 30,
        sourceNote: "Harley Benton 공식 사이트 WP 카탈로그 (일렉트릭)",
      }),
    () =>
      collectWordPress({
        brand: "Harley Benton",
        brandTier: "해외 중견/부티크",
        endpoint: "https://harleybenton.com/wp-json/wp/v2/product?product_cat=26&per_page=20&_embed",
        limit: 12,
        sourceNote: "Harley Benton 공식 사이트 WP 카탈로그 (어쿠스틱)",
        defaultShape: "Acoustic",
      }),
    () =>
      collectWordPress({
        brand: "Aria Pro II",
        brandTier: "해외 중견/부티크",
        endpoint: "https://ariaguitarsglobal.com/wp-json/wp/v2/product?product_cat=20&per_page=35&_embed",
        limit: 25,
        sourceNote: "Aria Guitars Global 공식 카탈로그 (일렉트릭)",
      }),
    () =>
      collectWordPress({
        brand: "Aria Pro II",
        brandTier: "해외 중견/부티크",
        endpoint: "https://ariaguitarsglobal.com/wp-json/wp/v2/product?product_cat=17&per_page=15&_embed",
        limit: 10,
        sourceNote: "Aria Guitars Global 공식 카탈로그 (어쿠스틱)",
        defaultShape: "Acoustic",
      }),
    () =>
      collectWordPress({
        brand: "Bacchus",
        brandTier: "해외 중견/부티크",
        endpoint: "https://www.deviser.co.jp/en/wp-json/wp/v2/products?brand-cat=859&products-cat=819&per_page=30&_embed",
        limit: 25,
        sourceNote: "Deviser / Bacchus Guitars 공식 영문 카탈로그",
      }),
    () =>
      collectWordPress({
        brand: "Sigma",
        brandTier: "해외 중견/부티크",
        endpoint: "https://www.sigma-guitars.com/wp-json/wp/v2/product?per_page=25&_embed",
        limit: 20,
        sourceNote: "Sigma Guitars 공식 카탈로그",
        defaultShape: "Acoustic",
      }),
    () =>
      collectWordPress({
        brand: "Rickenbacker",
        brandTier: "해외 하이엔드",
        endpoint: "https://www.rickenbacker.com/wp-json/wp/v2/guitars?per_page=35&_embed",
        limit: 20,
        sourceNote: "Rickenbacker 공식 카탈로그",
      }),

    // 공개 HTML 공식 카탈로그
    () =>
      collectHtmlCatalog({
        brand: "Hagstrom",
        brandTier: "해외 중견/부티크",
        listUrl: "https://www.hagstromguitars.com/electric-guitars/all-guitars",
        linkRegex: /href="(\/electric-guitars\/[^"#]+\/hagstrom-[^"#]+)"/gi,
        resolveUrl: (u) => `https://www.hagstromguitars.com${u}`,
        limit: 18,
        sourceNote: "Hagstrom Guitars 공식 사이트",
        cleanTitle: (t) => t.replace(/^Hagstrom\s+/i, "").replace(/\s*[-|].*$/, ""),
      }),
    () =>
      collectHtmlCatalog({
        brand: "E-II",
        brandTier: "해외 하이엔드",
        listUrl: "https://espguitars.co.jp/products/e-2/",
        linkRegex: /href="(https:\/\/espguitars\.co\.jp\/products\/e-2\/(?!feed\/)[a-z0-9-]+\/?)"/gi,
        resolveUrl: (u) => u,
        limit: 14,
        sourceNote: "ESP Japan 공식 사이트 (E-II 시리즈)",
        cleanTitle: (t) => t.replace(/\s*\|\s*ESP GUITARS.*$/i, "").replace(/^E-II\s+/i, ""),
        currencyHint: "JPY",
        preferTitle: true,
      }),
    () =>
      collectHtmlCatalog({
        brand: "Edwards",
        brandTier: "해외 중견/부티크",
        listUrl: "https://espguitars.co.jp/products/edwards/",
        linkRegex: /href="(https:\/\/espguitars\.co\.jp\/products\/edwards\/e-[a-z0-9-]+\/?)"/gi,
        resolveUrl: (u) => u,
        limit: 16,
        sourceNote: "ESP Japan 공식 사이트 (EDWARDS)",
        cleanTitle: (t) => t.replace(/\s*\|\s*ESP GUITARS.*$/i, "").replace(/^EDWARDS\s+/i, ""),
        currencyHint: "JPY",
        preferTitle: true,
      }),
    () =>
      collectHtmlCatalog({
        brand: "GrassRoots",
        brandTier: "해외 중견/부티크",
        listUrl: "https://espguitars.co.jp/products/grassroots/",
        linkRegex: /href="(https:\/\/espguitars\.co\.jp\/products\/grassroots\/g-[a-z0-9-]+\/?)"/gi,
        resolveUrl: (u) => u,
        limit: 16,
        sourceNote: "ESP Japan 공식 사이트 (GrassRoots)",
        cleanTitle: (t) => t.replace(/\s*\|\s*ESP GUITARS.*$/i, "").replace(/^GrassRoots\s+/i, ""),
        currencyHint: "JPY",
        preferTitle: true,
      }),
    () =>
      collectHtmlCatalog({
        brand: "Schecter Japan",
        brandTier: "해외 하이엔드",
        listUrl: "https://schecter.co.jp/guitar-sitemap.xml",
        linkRegex: /<loc>(https:\/\/schecter\.co\.jp\/guitar\/[a-z0-9-]+\/?)<\/loc>/gi,
        resolveUrl: (u) => u,
        limit: 14,
        sourceNote: "Schecter Japan 공식 사이트",
        cleanTitle: (t) => t.replace(/\s*\|\s*SCHECTER.*$/i, "").replace(/^SCHECTER\s+/i, ""),
        currencyHint: "JPY",
      }),
    () =>
      collectHtmlCatalog({
        brand: "Cordoba",
        brandTier: "해외 중견/부티크",
        listUrl: "https://www.cordobaguitars.com/sitemap.xml",
        linkRegex: /<loc>(https:\/\/(?:www\.)?cordobaguitars\.com\/(?:fusion|iberia|luthier|protege|stage|espana|master-series)\/[a-z0-9-]+\/?)<\/loc>/gi,
        resolveUrl: (u) => u,
        limit: 20,
        sourceNote: "Cordoba Guitars 공식 사이트",
        cleanTitle: (t) =>
          t
            .replace(/^C[oó]rdoba\s+Guitars\s*\|\s*/i, "")
            .replace(/\s*[-|–]\s*C[oó]rdoba.*$/i, "")
            .replace(/^C[oó]rdoba\s+/i, ""),
        currencyHint: "USD",
      }),
    () =>
      collectHtmlCatalog({
        brand: "Cole Clark",
        brandTier: "해외 하이엔드",
        listUrl: "https://coleclarkguitars.com/portfolio-sitemap.xml",
        linkRegex: /<loc>(https:\/\/coleclarkguitars\.com\/portfolio-item\/cc(?:fl|an|ll|tl|ran|san)[0-9a-z-]+\/?)<\/loc>/gi,
        resolveUrl: (u) => u,
        limit: 16,
        sourceNote: "Cole Clark Guitars 공식 사이트",
        cleanTitle: (t) => t.replace(/\s*[-|–]\s*Cole Clark.*$/i, "").replace(/^Cole Clark\s+/i, ""),
        currencyHint: "AUD",
      }),
    () =>
      collectHtmlCatalog({
        brand: "Furch",
        brandTier: "해외 하이엔드",
        listUrl: "https://furchguitars.com/en/instruments/blue-series/",
        linkRegex: /href="(https:\/\/furchguitars\.com\/en\/instruments\/blue-series\/[a-z0-9-]+\/?)"/gi,
        resolveUrl: (u) => u,
        limit: 10,
        sourceNote: "Furch Guitars 공식 사이트 (Blue Series)",
        cleanTitle: (t) => t.replace(/\s*[-|–]\s*Furch.*$/i, "").replace(/^Furch\s+/i, ""),
      }),
    () =>
      collectHtmlCatalog({
        brand: "Furch",
        brandTier: "해외 하이엔드",
        listUrl: "https://furchguitars.com/en/instruments/green-series/",
        linkRegex: /href="(https:\/\/furchguitars\.com\/en\/instruments\/green-series\/[a-z0-9-]+\/?)"/gi,
        resolveUrl: (u) => u,
        limit: 10,
        sourceNote: "Furch Guitars 공식 사이트 (Green Series)",
        cleanTitle: (t) => t.replace(/\s*[-|–]\s*Furch.*$/i, "").replace(/^Furch\s+/i, ""),
      }),
    () =>
      collectHtmlCatalog({
        brand: "Furch",
        brandTier: "해외 하이엔드",
        listUrl: "https://furchguitars.com/en/instruments/yellow-series/",
        linkRegex: /href="(https:\/\/furchguitars\.com\/en\/instruments\/yellow-series\/[a-z0-9-]+\/?)"/gi,
        resolveUrl: (u) => u,
        limit: 10,
        sourceNote: "Furch Guitars 공식 사이트 (Yellow Series)",
        cleanTitle: (t) => t.replace(/\s*[-|–]\s*Furch.*$/i, "").replace(/^Furch\s+/i, ""),
      }),
    () =>
      collectHtmlCatalog({
        brand: "Killer",
        brandTier: "해외 하이엔드",
        listUrl: "https://www.killer.jp/guitar/",
        linkRegex: /href="((?!\.\.\/archive\/)kg-[^"#]+\.html)"/gi,
        resolveUrl: (u) => `https://www.killer.jp/guitar/${u}`,
        limit: 15,
        sourceNote: "Killer Guitars 공식 사이트",
        cleanTitle: (t) => t.replace(/｜.*$/, "").replace(/\s*\|.*$/, ""),
        currencyHint: "JPY",
      }),
    () =>
      collectHtmlCatalog({
        brand: "Music Man",
        brandTier: "해외 대기업",
        listUrl: "https://www.music-man.com/instruments/guitars",
        linkRegex: /href="(\/instruments\/guitars\/[a-z0-9-]+)"/gi,
        resolveUrl: (u) => `https://www.music-man.com${u}`,
        limit: 16,
        sourceNote: "Ernie Ball Music Man 공식 사이트",
        cleanTitle: (t) => t.replace(/\s*\|\s*Guitars\s*\|\s*Ernie Ball Music Man.*$/i, ""),
        currencyHint: "USD",
      }),
    () =>
      collectHtmlCatalog({
        brand: "피어리스",
        brandTier: "국내 브랜드",
        listUrl: "https://peerlessguitars.com/peerless-new75/products.html",
        linkRegex: /href="(https:\/\/peerlessguitars\.com\/peerless-new75\/(?:pgac|pd|pom)[^"]+\.html)"/gi,
        resolveUrl: (u) => u,
        limit: 12,
        sourceNote: "피어리스 기타 공식 사이트",
        cleanTitle: (t) => t.replace(/\s*\|\s*피어리스.*$/i, "").replace(/\s*-\s*Peerless.*$/i, ""),
        currencyHint: "KRW",
      }),
    () =>
      collectHtmlCatalog({
        brand: "Zamar",
        brandTier: "국내 브랜드",
        listUrl: "https://zamar.co.kr/product/list.html?cate_no=4",
        linkRegex: /href="(\/product\/detail\.html\?product_no=\d+(?:&amp;|&)cate_no=4[^"]*)"/gi,
        resolveUrl: (u) => `https://zamar.co.kr${u.replace(/&amp;/g, "&")}`,
        limit: 14,
        sourceNote: "자마기타 공식 스토어",
        cleanTitle: (t) => t.replace(/\s*-\s*자마기타.*$/i, "").replace(/^자마\s*/i, ""),
        currencyHint: "KRW",
        preferTitle: true,
      }),
    () =>
      collectHtmlCatalog({
        brand: "윌로우스",
        brandTier: "국내 브랜드",
        listUrl: "https://mall.willowsguitar.com/goods/goods_list.php?cateCd=131",
        linkRegex: /href="(\.\.\/goods\/goods_view\.php\?goodsNo=\d+)"/gi,
        resolveUrl: (u) => `https://mall.willowsguitar.com${u.replace(/^\.\./, "")}`,
        limit: 12,
        sourceNote: "윌로우스 기타 공식 스토어 (일렉트릭)",
        cleanTitle: (t) => t.replace(/\s*[-|]\s*윌로우스.*$/i, "").replace(/^윌로우스\s*기타\s*/i, ""),
        currencyHint: "KRW",
        preferTitle: true,
      }),
    () =>
      collectHtmlCatalog({
        brand: "코로나",
        brandTier: "국내 브랜드",
        listUrl: "https://www.coronaguitar.com/elecguitar",
        linkRegex: /href="(https:\/\/www\.coronaguitar\.com\/(?:gravitynt|prestigestandard|standard-st|plus-st|classic-te|modern-[a-z0-9-]+|aphrodite[a-z0-9-]*|cs-[a-z0-9-]+))"/gi,
        resolveUrl: (u) => u,
        limit: 14,
        sourceNote: "코로나 기타 공식 사이트",
        cleanTitle: (t) => t.replace(/\s*\|\s*.*$/, "").replace(/^Corona\s*/i, ""),
        currencyHint: "KRW",
        preferTitle: true,
      }),
  ];

/**
 * 봇 차단(Cloudflare/403), JS 전용/동적 페이지, 단종 또는 소규모 커스텀 공방 등으로
 * 자동 수집이 불가한 미수집 제조사들의 정직한 대표 모델 색인 정의.
 * 가격·사양·평점은 창작하지 않으며 dataStatus="catalog", saleStatus="확인전", verification="unverified"로 명시한다.
 */
const CATALOG_INDEX_SEEDS = {
  seagull: {
    brand: "Seagull",
    brandTier: "해외 중견/부티크",
    reason: "공식 사이트 Cloudflare(403) 봇 차단으로 자동 수집 불가 — 대표 모델명 색인(사양·가격 확인전)",
    models: ["S6 Original", "Entourage Autumn Burst", "Maritime SWS Dreadnought"],
  },
  navigator: {
    brand: "Navigator",
    brandTier: "해외 하이엔드",
    reason: "ESP Japan 주문 제작 하이엔드 라인(정적 개별 페이지 미제공) — 대표 모델명 색인(사양·가격 확인전)",
    models: ["N-LP-CTM", "N-LP-STD", "N-ST-ASM", "N-TE-ASM"],
  },
  fodera: {
    brand: "Fodera",
    brandTier: "해외 하이엔드",
    reason: "하이엔드 커스텀 베이스 주력 공방(일렉트릭 기타는 소량 주문 제작) — 대표 색인(사양·가격 확인전)",
    models: ["Custom Shop Electric (주문 제작 색인)"],
  },
  dame: {
    brand: "Dame",
    brandTier: "국내 브랜드",
    reason: "공식 사이트 게시판형 구조로 정형 상품 카탈로그 자동 추출 불가 — 대표 모델명 색인(사양·가격 확인전)",
    models: ["Lilies 70", "Lilies 150", "Saints T250", "Fall in Acoustic"],
  },
  moollon: {
    brand: "Moollon",
    brandTier: "국내 브랜드",
    reason: "국내 하이엔드 부티크 공방(공식 사이트 접속 불가/주문 제작 중심) — 대표 모델명 색인(사양·가격 확인전)",
    models: ["S-Classic", "T-Classic", "Narcis"],
  },
  dynatone: {
    brand: "Dynatone",
    brandTier: "국내 브랜드",
    reason: "디지털 피아노 주력 국내 악기 제조사(기타 라인업 단종/비정형) — 대표 색인(사양·가격 확인전)",
    models: ["Acoustic Series (확인전)"],
  },
  segovia: {
    brand: "Segovia",
    brandTier: "국내 브랜드",
    reason: "공식 사이트 접속 불가/유통 중심 국내 브랜드 — 대표 모델명 색인(사양·가격 확인전)",
    models: ["D-10", "C-10", "G-07"],
  },
  "young-chang": {
    brand: "Young Chang",
    brandTier: "국내 브랜드",
    reason: "과거 국내 OEM·Fenix 기타 라인업 단종(공식 기타 카탈로그 미운영) — 대표 모델명 색인(사양·가격 확인전)",
    models: ["Fenix ST", "Fenix TL", "Fenix LP"],
  },
  aram: {
    brand: "Aram",
    brandTier: "국내 브랜드",
    reason: "공식 사이트 접속 불가/소규모 클래식·어쿠스틱 공방 — 대표 모델명 색인(사양·가격 확인전)",
    models: ["Aram Classical Series (확인전)"],
  },
  tune: {
    brand: "TUNE",
    brandTier: "국내 브랜드",
    reason: "베이스 주력/국내 유통 라인업 비정형 — 대표 색인(사양·가격 확인전)",
    models: ["TUNE Electric Series (확인전)"],
  },
  "플러피-relic-custom-shop": {
    brand: "Fluffy",
    brandTier: "국내 브랜드",
    reason: "국내 소규모 레릭 커스텀 공방(주문 제작 중심) — 대표 색인(사양·가격 확인전)",
    models: ["Relic S-Type Custom", "Relic T-Type Custom"],
  },
  "jb-custom-shop": {
    brand: "JB Custom shop",
    brandTier: "국내 브랜드",
    reason: "국내 소규모 커스텀 공방(주문 제작 중심) — 대표 색인(사양·가격 확인전)",
    models: ["JB Custom Electric (주문 제작 색인)"],
  },
  eminence: {
    brand: "Eminence",
    brandTier: "국내 브랜드",
    reason: "공식 카탈로그 미운영 국내 브랜드 — 대표 색인(사양·가격 확인전)",
    models: ["Eminence Acoustic Series (확인전)"],
  },
  "gilmour-guitars": {
    brand: "Gilmour Guitars",
    brandTier: "국내 브랜드",
    reason: "국내 하이엔드 커스텀 공방(개별 주문 제작 중심) — 대표 모델명 색인(사양·가격 확인전)",
    models: ["Gilmour S-Type Custom", "Gilmour T-Type Custom"],
  },
  덱스터: {
    brand: "덱스터",
    brandTier: "국내 브랜드",
    reason: "공식 온라인 카탈로그 미운영/유통 중심 국내 어쿠스틱 브랜드 — 대표 모델명 색인(사양·가격 확인전)",
    models: ["D-10", "OM-10", "D-200"],
  },
  레독스: {
    brand: "레독스",
    brandTier: "국내 브랜드",
    reason: "공식 온라인 카탈로그 미운영/단종 국내 일렉트릭 브랜드 — 대표 모델명 색인(사양·가격 확인전)",
    models: ["Redox ST Series", "Redox LP Series"],
  },
  스피어: {
    brand: "스피어",
    brandTier: "국내 브랜드",
    reason: "공식 온라인 카탈로그 미운영 국내 일렉트릭 브랜드 — 대표 모델명 색인(사양·가격 확인전)",
    models: ["RD-250", "Gladius", "Claymore"],
  },
  우노: {
    brand: "우노",
    brandTier: "국내 브랜드",
    reason: "공식 온라인 카탈로그 미운영 국내 일렉트릭 브랜드 — 대표 모델명 색인(사양·가격 확인전)",
    models: ["Uno Les Paul Standard", "Uno Stratocaster"],
  },
  지우드: {
    brand: "지우드",
    brandTier: "국내 브랜드",
    reason: "공식 사이트 접속 불가 국내 브랜드 — 대표 모델명 색인(사양·가격 확인전)",
    models: ["S-100", "T-100", "D-100"],
  },
  파크우드: {
    brand: "파크우드",
    brandTier: "국내 브랜드",
    reason: "공식 사이트 도메인 만료/단종 브랜드 — 대표 모델명 색인(사양·가격 확인전)",
    models: ["PW310M", "PW320M", "PW370M"],
  },
  크라켄: {
    brand: "크라켄",
    brandTier: "국내 브랜드",
    reason: "공식 온라인 카탈로그 미운영 국내 커스텀·일렉트릭 브랜드 — 대표 모델명 색인(사양·가격 확인전)",
    models: ["Kraken Custom ST", "Kraken Custom Superstrat"],
  },
  브리티시: {
    brand: "브리티시",
    brandTier: "국내 브랜드",
    reason: "공식 온라인 카탈로그 미운영 국내 어쿠스틱 브랜드 — 대표 모델명 색인(사양·가격 확인전)",
    models: ["BD-10", "BO-10", "DUKE 100"],
  },
  벤티볼리오: {
    brand: "벤티볼리오",
    brandTier: "국내 브랜드",
    reason: "공식 온라인 카탈로그 미운영 국내 어쿠스틱 브랜드 — 대표 모델명 색인(사양·가격 확인전)",
    models: ["D-100", "OM-100"],
  },
  오봉기타: {
    brand: "오봉기타",
    brandTier: "국내 브랜드",
    reason: "국내 소규모 수제 공방(주문 제작 중심) — 대표 색인(사양·가격 확인전)",
    models: ["오봉 수제 어쿠스틱 (주문 제작 색인)"],
  },
  심로악기: {
    brand: "심로악기",
    brandTier: "국내 브랜드",
    reason: "현악기 중심 국내 악기 제조사(기타 라인업 공식 페이지 미제공) — 대표 색인(사양·가격 확인전)",
    models: ["심로 클래식·어쿠스틱 시리즈 (확인전)"],
  },
};

function loadAllManufacturers() {
  const base = JSON.parse(fs.readFileSync(path.join(DATA_DIR, "manufacturers.json"), "utf8"));
  const overrides = JSON.parse(fs.readFileSync(path.join(DATA_DIR, "manufacturers.overrides.json"), "utf8"));
  const extra = JSON.parse(fs.readFileSync(path.join(DATA_DIR, "manufacturers.extra.json"), "utf8"));
  return base.map((m) => ({ ...m, ...(overrides[m.id] || {}) })).concat(extra);
}

function syncCatalogIndex() {
  const mfrs = loadAllManufacturers();
  const catalog = fs.existsSync(CATALOG_FILE) ? JSON.parse(fs.readFileSync(CATALOG_FILE, "utf8")) : [];
  const allGuitars = [];
  const existingKeys = new Set();
  const existingIds = new Set();
  const coveredBrands = new Set();

  for (const f of fs.readdirSync(DATA_DIR).filter((x) => /^guitars.*\.json$/.test(x)).sort()) {
    const arr = JSON.parse(fs.readFileSync(path.join(DATA_DIR, f), "utf8"));
    for (const r of arr) {
      allGuitars.push(r);
      const bn = norm(r.brand);
      if (bn) coveredBrands.add(bn);
      existingKeys.add(bn + "|" + norm(r.model));
      if (r.id) existingIds.add(r.id);
    }
  }

  let addedCatalog = 0;
  let newlyCoveredMfrs = 0;

  for (const m of mfrs) {
    const keys = [norm(m.id), norm(m.nameEn), norm(m.nameKo)].filter(Boolean);
    if (keys.some((k) => coveredBrands.has(k))) continue;

    const seed = CATALOG_INDEX_SEEDS[m.id];
    const brandName = seed?.brand || m.nameEn || m.nameKo || m.id;
    const brandTier = seed?.brandTier || (m.origin === "domestic" ? "국내 브랜드" : "해외 중견/부티크");
    const reason =
      seed?.reason ||
      (m.origin === "domestic"
        ? "소규모 국내 공방·단종 또는 공식 온라인 카탈로그 미운영 — 대표 모델 색인(사양·가격 확인전)"
        : "공식 카탈로그 자동 수집 불가 — 대표 모델 색인(사양·가격 확인전)");
    const models = seed?.models || [`${brandName} 대표 라인업 (확인전)`];

    let mfrAdded = 0;
    for (const model of models) {
      const k = norm(brandName) + "|" + norm(model);
      if (existingKeys.has(k)) continue;
      let id = `catalog-${slug(brandName)}-${slug(model)}`;
      for (let n = 2; existingIds.has(id); n++) id = `catalog-${slug(brandName)}-${slug(model)}-${n}`;

      const q = encodeURIComponent(`${brandName} ${model}`);
      const rec = {
        id,
        brand: brandName,
        brandTier,
        model,
        dataStatus: "catalog",
        saleStatus: "확인전",
        verification: "unverified",
        officialUrl: m.namuUrl && isHttps(m.namuUrl) ? m.namuUrl : `https://www.google.com/search?q=${q}+official`,
        dealerSearchUrl: `https://www.mule.co.kr/bbs/market/sell?qf=title&qs=${q}`,
        sourceNote: reason,
      };
      catalog.push(rec);
      existingKeys.add(k);
      existingIds.add(id);
      addedCatalog++;
      mfrAdded++;
    }
    if (mfrAdded > 0) {
      coveredBrands.add(norm(brandName));
      newlyCoveredMfrs++;
    }
  }

  if (!DRY_RUN && addedCatalog > 0) {
    fs.writeFileSync(CATALOG_FILE, JSON.stringify(catalog, null, 1) + "\n", "utf8");
  }
  return { addedCatalog, newlyCoveredMfrs, totalCatalog: catalog.length };
}

async function runOfficialJobs(existingKeys, existingIds, jobs) {
  const allRecords = [];
  const brandStats = {};
  const blocked = [];

  for (const job of jobs) {
    const res = await job();
    if (res.status === "blocked") {
      blocked.push({ brand: res.brand, code: res.code });
      continue;
    }
    let added = 0;
    for (const rec of res.records) {
      const key = norm(rec.brand) + "|" + norm(rec.model);
      if (existingKeys.has(key)) continue;
      let id = `exp-${slug(rec.brand)}-${slug(rec.model)}`;
      for (let n = 2; existingIds.has(id); n++) id = `exp-${slug(rec.brand)}-${slug(rec.model)}-${n}`;
      rec.id = id;
      existingKeys.add(key);
      existingIds.add(id);
      allRecords.push(rec);
      added++;
    }
    brandStats[res.brand] = (brandStats[res.brand] || 0) + added;
    console.error(`[expand] ${res.brand}: status=${res.status}, fetched=${res.records.length}, added=${added}`);
  }

  allRecords.sort((a, b) => `${a.brand}|${a.model}`.localeCompare(`${b.brand}|${b.model}`));

  if (!DRY_RUN) {
    fs.writeFileSync(OUT_FILE, JSON.stringify(allRecords, null, 1) + "\n", "utf8");
  }

  const withPrice = allRecords.filter((r) => r.priceKrw > 0 || r.priceUsd > 0 || r.priceForeign).length;
  const withImage = allRecords.filter((r) => r.imageUrl).length;
  return { totalAdded: allRecords.length, brandsCount: Object.keys(brandStats).length, withPrice, withImage, blocked, brandStats };
}

  const officialSummary = CATALOG_ONLY
    ? { skipped: true }
    : await runOfficialJobs(existingKeys, existingIds, jobs);
  const catalogSummary = syncCatalogIndex();

  console.log(
    JSON.stringify(
      {
        dryRun: DRY_RUN,
        catalogOnly: CATALOG_ONLY,
        official: officialSummary,
        catalogIndex: catalogSummary,
      },
      null,
      2
    )
  );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
