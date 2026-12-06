#!/usr/bin/env node
/**
 * 공개 접근 가능한 공식 스토어/페이지 기반 리뷰·평점 수집 파이프라인.
 *
 * 대상 출처 (봇 차단 우회 없이 공개 HTTP 200 응답만 사용):
 *  1. Martin Guitars 공식 스토어 공개 Yotpo 위젯 API (www.martinguitar.com)
 *  2. Gibson / Epiphone / Kramer / Steinberger 공식 스토어 공개 Yotpo 위젯 API (www.gibson.com)
 *  3. Orangewood Guitars 공식 상품 페이지 공개 Judge.me 평점 속성 (orangewoodguitars.com)
 *  4. Harley Benton 공식 상품 페이지 JSON-LD AggregateRating (harleybenton.com, 10점 척도 -> 5점 정규화)
 *  5. Gopherwood 공식 상품 페이지 JSON-LD AggregateRating (gopherwood.co.kr)
 *  6. HEX 공식 상품 페이지 JSON-LD AggregateRating (hexguitars.com)
 *
 * 출력: backend/data/reviews.official.json (docs/CONTRACT.md 3.2 배열 스키마 준수)
 *
 * 사용:
 *   node scripts/collect_reviews.js [--dry-run]
 */
const fs = require("fs");
const path = require("path");

const DATA_DIR = path.join(__dirname, "..", "backend", "data");
const OUT_FILE = path.join(DATA_DIR, "reviews.official.json");
const DRY_RUN = process.argv.includes("--dry-run");
const TODAY = new Date().toISOString().slice(0, 10);
const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

const MARTIN_YOTPO_KEY = "fSP4ipv6cwd7fj0jJgvn6p6TMknSQZNU4gQ0xm2j";
const GIBSON_YOTPO_KEY = "UYMiBSxaEQJMqGJDdYAZc4V13U2Pr3Yton21AyD8";

const norm = (s) =>
  String(s || "")
    .toLowerCase()
    .replace(/[^a-z0-9가-힣]+/g, "");

const isHttps = (u) => {
  try {
    const x = new URL(u);
    return x.protocol === "https:" && x.hostname.includes(".");
  } catch {
    return false;
  }
};

function decodeHtml(s) {
  return String(s || "")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(parseInt(d, 10)))
    .replace(/&rsquo;|&lsquo;/gi, "'")
    .replace(/&ldquo;|&rdquo;|&quot;/gi, '"')
    .replace(/&ndash;|&mdash;/gi, "-")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&nbsp;/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function round2(n) {
  return Math.round(n * 100) / 100;
}

async function fetchText(url, timeoutMs = 12000) {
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
    if (/cf-browser-verification|just a moment|attention required! \| cloudflare/i.test(text.slice(0, 4000))) {
      return { status: "blocked", code: 403, text: "" };
    }
    return { status: "ok", code: res.status, text };
  } catch (e) {
    clearTimeout(t);
    return { status: "fail", code: 0, text: "", error: e.message };
  }
}

async function fetchJson(url, timeoutMs = 12000) {
  const r = await fetchText(url, timeoutMs);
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

/**
 * HTML 내 JSON-LD script 블록에서 AggregateRating / Review 추출
 */
function extractJsonLdRating(html) {
  const scripts = [...html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)];
  const queue = [];

  for (const m of scripts) {
    try {
      const parsed = JSON.parse(m[1].trim());
      queue.push(parsed);
    } catch {
      // 일부 사이트는 JSON-LD 문자열 내 제어문자가 섞일 수 있어 정규식 폴백으로 처리
    }
  }

  let bestAgg = null;
  const reviewSnippets = [];

  while (queue.length) {
    const cur = queue.shift();
    if (!cur || typeof cur !== "object") continue;
    if (Array.isArray(cur)) {
      queue.push(...cur);
      continue;
    }
    if (cur["@graph"]) queue.push(cur["@graph"]);

    const agg = cur.aggregateRating || (cur["@type"] === "AggregateRating" ? cur : null);
    if (agg && typeof agg === "object") {
      const rawRating = parseFloat(agg.ratingValue);
      const count = parseInt(agg.reviewCount ?? agg.ratingCount, 10);
      const rawScale = parseFloat(agg.bestRating || "5");
      const scale = Number.isFinite(rawScale) && rawScale > 0 ? rawScale : 5;
      if (Number.isFinite(rawRating) && rawRating > 0 && Number.isFinite(count) && count > 0) {
        const normalized = round2((rawRating / scale) * 5);
        if (normalized > 0 && normalized <= 5) {
          if (!bestAgg || count > bestAgg.reviewCount) {
            bestAgg = { avgRating: normalized, reviewCount: count, origRating: rawRating, origScale: scale };
          }
        }
      }
    }

    if (Array.isArray(cur.review)) {
      for (const rv of cur.review) {
        if (!rv || typeof rv !== "object") continue;
        const body = decodeHtml(rv.reviewBody || rv.description || rv.name || "");
        if (body.length >= 10) reviewSnippets.push(body.slice(0, 220));
      }
    }
  }

  // JSON 파싱 실패 시 보수적 정규식 폴백
  if (!bestAgg) {
    const m = html.match(/"aggregateRating"\s*:\s*\{([\s\S]{0,400}?)\}/i);
    if (m) {
      const block = m[1];
      const rv = parseFloat(block.match(/"ratingValue"\s*:\s*"?([0-9.]+)"?/i)?.[1]);
      const rc = parseInt(block.match(/"(?:reviewCount|ratingCount)"\s*:\s*"?(\d+)"?/i)?.[1], 10);
      const br = parseFloat(block.match(/"bestRating"\s*:\s*"?([0-9.]+)"?/i)?.[1] || "5");
      const scale = Number.isFinite(br) && br > 0 ? br : 5;
      if (Number.isFinite(rv) && rv > 0 && Number.isFinite(rc) && rc > 0) {
        const normalized = round2((rv / scale) * 5);
        if (normalized > 0 && normalized <= 5) {
          bestAgg = { avgRating: normalized, reviewCount: rc, origRating: rv, origScale: scale };
        }
      }
    }
  }

  return { agg: bestAgg, snippets: [...new Set(reviewSnippets)].slice(0, 5) };
}

function buildEntry({ guitar, sourceName, sourceUrl, avgRating, reviewCount, origScale, origRating, snippets }) {
  const safeRating = round2(avgRating);
  if (!(safeRating > 0 && safeRating <= 5) || !(reviewCount > 0) || !isHttps(sourceUrl)) {
    return null;
  }

  const cleanSnippets = [...new Set((snippets || []).map((s) => decodeHtml(s).slice(0, 220)).filter((s) => s.length >= 8))].slice(
    0,
    5
  );

  const scaleNote =
    origScale && origScale !== 5 ? ` (원본 ${round2(origRating)}/${round2(origScale)} 척도 환산)` : "";
  const excerpt = cleanSnippets.length
    ? cleanSnippets[0]
    : `${sourceName} 공개 집계 평점 ${safeRating}/5 (리뷰 ${reviewCount}건)${scaleNote}`;

  const verdict = `${sourceName} 사용자 평점 ${safeRating}/5 (리뷰 ${reviewCount}건)${scaleNote}`;

  return {
    guitarId: guitar.id,
    brand: guitar.brand,
    model: guitar.model,
    reviews: {
      mule: [],
      dc: [],
      global: cleanSnippets,
    },
    reviewSummary: {
      avgRating: safeRating,
      ratingScale: 5,
      reviewCount,
      verdict,
      pros: [],
      cons: [],
      bestFor: "",
      sources: [
        {
          name: sourceName,
          url: sourceUrl,
          rating: safeRating,
          reviewCount,
          excerpt,
        },
      ],
      verifiedAt: TODAY,
    },
  };
}

function parseYotpoResponse(data) {
  const bl = data?.response?.bottomline;
  const total = parseInt(bl?.total_review, 10);
  const avg = parseFloat(bl?.average_score);
  if (!Number.isFinite(total) || total <= 0 || !Number.isFinite(avg) || avg <= 0 || avg > 5) {
    return null;
  }
  const reviews = Array.isArray(data?.response?.reviews) ? data.response.reviews : [];
  const snippets = [];
  for (const rv of reviews) {
    const title = decodeHtml(rv.title || "");
    const content = decodeHtml(rv.content || "");
    const text = title && content ? `${title}: ${content}` : content || title;
    if (text.length >= 8) snippets.push(text.slice(0, 220));
  }
  return { avgRating: round2(avg), reviewCount: total, snippets };
}

async function collectMartinYotpo(guitar) {
  const m = String(guitar.officialUrl || "").match(/\/([^/?#]+)\.html$/i);
  if (!m) return null;
  const slugKey = m[1];
  const apiUrl = `https://api-cdn.yotpo.com/v1/widget/${MARTIN_YOTPO_KEY}/products/${encodeURIComponent(slugKey)}/reviews.json`;
  const res = await fetchJson(apiUrl);
  if (res.status !== "ok" || !res.data) return null;
  const parsed = parseYotpoResponse(res.data);
  if (!parsed) return null;
  return buildEntry({
    guitar,
    sourceName: "Martin Official",
    sourceUrl: guitar.officialUrl,
    avgRating: parsed.avgRating,
    reviewCount: parsed.reviewCount,
    snippets: parsed.snippets,
  });
}

async function collectGibsonYotpo(guitar) {
  const url = String(guitar.officialUrl || "").replace(/\/$/, "");
  if (!/^https:\/\/www\.gibson\.com\/products\//i.test(url)) return null;
  const prodJson = await fetchJson(`${url}.json`);
  if (prodJson.status !== "ok" || !prodJson.data?.product?.id) return null;
  const pid = prodJson.data.product.id;
  const apiUrl = `https://api-cdn.yotpo.com/v1/widget/${GIBSON_YOTPO_KEY}/products/${pid}/reviews.json`;
  const res = await fetchJson(apiUrl);
  if (res.status !== "ok" || !res.data) return null;
  const parsed = parseYotpoResponse(res.data);
  if (!parsed) return null;
  return buildEntry({
    guitar,
    sourceName: "Gibson Official",
    sourceUrl: guitar.officialUrl,
    avgRating: parsed.avgRating,
    reviewCount: parsed.reviewCount,
    snippets: parsed.snippets,
  });
}

async function collectOrangewoodJudgeMe(guitar) {
  const res = await fetchText(guitar.officialUrl);
  if (res.status !== "ok") return null;
  const html = res.text;
  const m =
    html.match(/data-average-rating=["']([0-9.]+)["'][^>]{0,160}data-number-of-reviews=["'](\d+)["']/i) ||
    html.match(/data-number-of-reviews=["'](\d+)["'][^>]{0,160}data-average-rating=["']([0-9.]+)["']/i);
  if (!m) return null;
  const isRatingFirst = /data-average-rating/i.test(m[0].slice(0, 25));
  const avg = parseFloat(isRatingFirst ? m[1] : m[2]);
  const cnt = parseInt(isRatingFirst ? m[2] : m[1], 10);
  if (!Number.isFinite(avg) || avg <= 0 || avg > 5 || !Number.isFinite(cnt) || cnt <= 0) return null;

  const snippets = [...html.matchAll(/class=["'][^"']*jdgm-rev__body[^"']*["'][^>]*>([\s\S]*?)<\/div>/gi)]
    .map((x) => decodeHtml(x[1]))
    .filter((s) => s.length >= 10)
    .slice(0, 5);

  return buildEntry({
    guitar,
    sourceName: "Orangewood Official",
    sourceUrl: guitar.officialUrl,
    avgRating: avg,
    reviewCount: cnt,
    snippets,
  });
}

async function collectJsonLdOfficial(guitar, sourceName) {
  const res = await fetchText(guitar.officialUrl);
  if (res.status !== "ok") return null;
  const { agg, snippets } = extractJsonLdRating(res.text);
  if (!agg) return null;
  return buildEntry({
    guitar,
    sourceName,
    sourceUrl: guitar.officialUrl,
    avgRating: agg.avgRating,
    reviewCount: agg.reviewCount,
    origScale: agg.origScale,
    origRating: agg.origRating,
    snippets,
  });
}

function loadAllGuitars() {
  const files = fs
    .readdirSync(DATA_DIR)
    .filter((f) => f === "guitars.json" || /^guitars\.official.*\.json$/.test(f))
    .sort();
  const out = [];
  const seenKey = new Set();
  for (const f of files) {
    const arr = JSON.parse(fs.readFileSync(path.join(DATA_DIR, f), "utf8"));
    for (const g of arr) {
      if (!g || !g.id || !g.brand || !g.model) continue;
      const k = norm(g.brand) + "|" + norm(g.model);
      if (seenKey.has(k)) continue;
      seenKey.add(k);
      out.push(g);
    }
  }
  return out;
}

async function main() {
  const guitars = loadAllGuitars();
  const tasks = [];

  for (const g of guitars) {
    const u = String(g.officialUrl || "");
    if (!isHttps(u)) continue;
    const host = new URL(u).hostname.toLowerCase();

    if (host.endsWith("martinguitar.com")) {
      tasks.push({ g, kind: "martin", fn: () => collectMartinYotpo(g) });
    } else if (host === "www.gibson.com" && /\/products\//i.test(u)) {
      tasks.push({ g, kind: "gibson", fn: () => collectGibsonYotpo(g) });
    } else if (host.endsWith("orangewoodguitars.com")) {
      tasks.push({ g, kind: "orangewood", fn: () => collectOrangewoodJudgeMe(g) });
    } else if (host.endsWith("harleybenton.com")) {
      tasks.push({ g, kind: "harleybenton", fn: () => collectJsonLdOfficial(g, "Harley Benton Official") });
    } else if (host.endsWith("gopherwood.co.kr")) {
      tasks.push({ g, kind: "gopherwood", fn: () => collectJsonLdOfficial(g, "Gopherwood Official") });
    } else if (host.endsWith("hexguitars.com")) {
      tasks.push({ g, kind: "hex", fn: () => collectJsonLdOfficial(g, "HEX Official") });
    }
  }

  console.error(`[reviews] scanning ${tasks.length} official product pages/APIs...`);

  const collected = [];
  const statsByKind = {};
  let checked = 0;

  await pool(tasks, 8, async (task) => {
    statsByKind[task.kind] = statsByKind[task.kind] || { checked: 0, collected: 0 };
    statsByKind[task.kind].checked++;
    const entry = await task.fn();
    checked++;
    if (entry) {
      collected.push(entry);
      statsByKind[task.kind].collected++;
    }
    if (checked % 50 === 0) {
      console.error(`[reviews] progress: ${checked}/${tasks.length}, collected=${collected.length}`);
    }
  });

  // 중복 방어 (guitarId 기준) 및 정렬
  const byId = new Map();
  for (const e of collected) {
    if (!byId.has(e.guitarId)) byId.set(e.guitarId, e);
  }
  const finalList = [...byId.values()].sort((a, b) =>
    `${a.brand}|${a.model}|${a.guitarId}`.localeCompare(`${b.brand}|${b.model}|${b.guitarId}`)
  );

  if (!DRY_RUN) {
    fs.writeFileSync(OUT_FILE, JSON.stringify(finalList, null, 1) + "\n", "utf8");
  }

  const withGlobalText = finalList.filter((e) => e.reviews.global.length > 0).length;
  const totalReviewCount = finalList.reduce((acc, e) => acc + (e.reviewSummary?.reviewCount || 0), 0);
  const byBrand = {};
  for (const e of finalList) byBrand[e.brand] = (byBrand[e.brand] || 0) + 1;

  console.log(
    JSON.stringify(
      {
        dryRun: DRY_RUN,
        outFile: OUT_FILE,
        scanned: tasks.length,
        collectedModels: finalList.length,
        withGlobalReviewTexts: withGlobalText,
        totalVerifiedReviews: totalReviewCount,
        statsByKind,
        byBrand,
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
