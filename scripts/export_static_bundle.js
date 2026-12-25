#!/usr/bin/env node
/**
 * Cloudflare Pages 정적 배포용 JSON 번들 생성기.
 * backend/src/tonepick/Store.java 와 동일한 중복 제거(dedupe), 리뷰 병합(mergeReviews),
 * 정밀 도면 병합(mergeBlueprints), 제조사 커버리지 통계(stats) 집계 로직으로 아래 3개 파일을 생성한다:
 *   - <outDir>/guitars.json
 *   - <outDir>/manufacturers.json
 *   - <outDir>/used-market.json
 *
 * 사용:
 *   node scripts/export_static_bundle.js [--out <dir>]
 *   (기본 출력 경로: frontend/data)
 */
const fs = require("fs");
const path = require("path");

const ROOT_DIR = path.join(__dirname, "..");
const DATA_DIR = path.join(ROOT_DIR, "backend", "data");

function parseOutDir(argv) {
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--out" && i + 1 < argv.length) {
      return path.resolve(argv[i + 1]);
    }
    if (arg.startsWith("--out=")) {
      return path.resolve(arg.slice("--out=".length));
    }
  }
  return path.join(ROOT_DIR, "frontend", "data");
}

function isPlainObject(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

function str(v) {
  return v === null || v === undefined ? "" : String(v);
}

function norm(s) {
  return str(s)
    .toLowerCase()
    .replace(/[^a-z0-9가-힣]+/g, "");
}

function deepCopy(v) {
  if (Array.isArray(v)) return v.map(deepCopy);
  if (isPlainObject(v)) {
    const out = {};
    for (const [k, val] of Object.entries(v)) out[k] = deepCopy(val);
    return out;
  }
  return v;
}

function readText(name, fallback) {
  const p = path.join(DATA_DIR, name);
  return fs.existsSync(p) ? fs.readFileSync(p, "utf8") : fallback;
}

function readJsonArray(name) {
  const raw = readText(name, "[]");
  const parsed = JSON.parse(raw);
  if (!Array.isArray(parsed)) {
    throw new Error(`${name}: expected JSON array`);
  }
  return parsed;
}

function readJsonObject(name) {
  const raw = readText(name, "{}");
  const parsed = JSON.parse(raw);
  if (!isPlainObject(parsed)) {
    throw new Error(`${name}: expected JSON object`);
  }
  return parsed;
}

function readJsonl(name) {
  const p = path.join(DATA_DIR, name);
  if (!fs.existsSync(p)) return [];
  const out = [];
  for (const line of fs.readFileSync(p, "utf8").split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      const obj = JSON.parse(line);
      if (isPlainObject(obj)) out.push(obj);
    } catch (e) {
      console.error(`skip malformed line in ${name}: ${e.message}`);
    }
  }
  return out;
}

function cmpCodeUnit(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function rank(m) {
  const st = str(m.dataStatus);
  if (st === "") return 0;
  if (st === "official") return 1;
  return 2;
}

function dedupe(all) {
  const best = new Map();
  const passthrough = [];
  for (const o of all) {
    if (!isPlainObject(o)) {
      passthrough.push(o);
      continue;
    }
    const key = norm(o.brand) + "|" + norm(o.model);
    const cur = best.get(key);
    if (!cur || rank(o) < rank(cur)) {
      best.set(key, o);
    }
  }
  return [...best.values(), ...passthrough];
}

function addNonBlankStrings(target, raw) {
  if (!Array.isArray(raw)) return;
  for (const item of raw) {
    if (item === null || item === undefined) continue;
    const s = String(item).trim();
    if (s) target.add(s);
  }
}

function mergeStringLists(existing, incoming) {
  const seen = new Set();
  addNonBlankStrings(seen, existing);
  addNonBlankStrings(seen, incoming);
  return [...seen];
}

function copyNonBlankStrings(raw) {
  const seen = new Set();
  addNonBlankStrings(seen, raw);
  return [...seen];
}

function loadReviewEntries() {
  const entries = [];
  const files = fs
    .readdirSync(DATA_DIR)
    .filter((f) => {
      const full = path.join(DATA_DIR, f);
      return fs.statSync(full).isFile() && /^reviews.*\.json$/.test(f);
    })
    .sort(cmpCodeUnit);

  for (const f of files) {
    const content = fs.readFileSync(path.join(DATA_DIR, f), "utf8");
    if (!content.trim()) continue;
    let arr;
    try {
      arr = JSON.parse(content);
      if (!Array.isArray(arr)) throw new Error("expected array");
    } catch (e) {
      console.error(`skip malformed review file ${f}: ${e.message}`);
      continue;
    }
    arr.forEach((item, idx) => {
      if (!isPlainObject(item)) {
        console.error(`skip invalid review entry #${idx} in ${f}: not an object`);
        return;
      }
      const gid = str(item.guitarId).trim();
      const bn = norm(item.brand);
      const mn = norm(item.model);
      if (!gid && (!bn || !mn)) {
        console.error(`skip invalid review entry #${idx} in ${f}: missing guitarId and brand/model`);
        return;
      }
      entries.push(item);
    });
  }
  return entries;
}

function applyReviewEntry(guitar, entry) {
  if (isPlainObject(entry.reviews)) {
    const mergedReviews = isPlainObject(guitar.reviews) ? deepCopy(guitar.reviews) : {};
    mergedReviews.mule = mergeStringLists(mergedReviews.mule, entry.reviews.mule);
    mergedReviews.dc = mergeStringLists(mergedReviews.dc, entry.reviews.dc);
    mergedReviews.global = mergeStringLists(mergedReviews.global, entry.reviews.global);
    guitar.reviews = mergedReviews;
  }

  if (isPlainObject(entry.reviewSummary)) {
    guitar.reviewSummary = deepCopy(entry.reviewSummary);
  }

  if (isPlainObject(entry.aiSummary)) {
    const existingAi = isPlainObject(guitar.aiSummary) ? deepCopy(guitar.aiSummary) : {};
    if (!str(existingAi.oneLiner).trim()) {
      const oneLiner = str(entry.aiSummary.oneLiner).trim();
      const pros = copyNonBlankStrings(entry.aiSummary.pros);
      const cons = copyNonBlankStrings(entry.aiSummary.cons);
      const bestFor = str(entry.aiSummary.bestFor).trim();
      if (oneLiner || pros.length || cons.length || bestFor) {
        if (oneLiner) existingAi.oneLiner = oneLiner;
        else if (!Object.prototype.hasOwnProperty.call(existingAi, "oneLiner")) existingAi.oneLiner = "";
        if (!copyNonBlankStrings(existingAi.pros).length) existingAi.pros = pros;
        if (!copyNonBlankStrings(existingAi.cons).length) existingAi.cons = cons;
        if (!str(existingAi.bestFor).trim()) existingAi.bestFor = bestFor;
        guitar.aiSummary = existingAi;
      }
    }
  }
}

function backfillAiSummaryFromReviewSummary(guitar) {
  if (!isPlainObject(guitar.reviewSummary)) return;
  const rs = guitar.reviewSummary;
  const ai = isPlainObject(guitar.aiSummary) ? deepCopy(guitar.aiSummary) : {};
  if (str(ai.oneLiner).trim()) return;

  const verdict = str(rs.verdict).trim();
  const pros = copyNonBlankStrings(rs.pros);
  const cons = copyNonBlankStrings(rs.cons);
  const bestFor = str(rs.bestFor).trim();
  if (!verdict && !pros.length && !cons.length && !bestFor) return;

  ai.oneLiner = verdict;
  if (!copyNonBlankStrings(ai.pros).length) ai.pros = pros;
  if (!copyNonBlankStrings(ai.cons).length) ai.cons = cons;
  if (!str(ai.bestFor).trim()) ai.bestFor = bestFor;
  guitar.aiSummary = ai;
}

function mergeReviews(guitars) {
  const reviewEntries = loadReviewEntries();
  const byId = new Map();
  const byBrandModel = new Map();

  for (const entry of reviewEntries) {
    const gid = str(entry.guitarId).trim();
    if (gid) {
      if (!byId.has(gid)) byId.set(gid, []);
      byId.get(gid).push(entry);
    }
    const bn = norm(entry.brand);
    const mn = norm(entry.model);
    if (bn && mn) {
      const k = `${bn}|${mn}`;
      if (!byBrandModel.has(k)) byBrandModel.set(k, []);
      byBrandModel.get(k).push(entry);
    }
  }

  return guitars.map((o) => {
    if (!isPlainObject(o)) return o;
    const g = deepCopy(o);
    const gid = str(g.id).trim();
    let matched = gid ? byId.get(gid) : null;
    if (!matched || !matched.length) {
      const bn = norm(g.brand);
      const mn = norm(g.model);
      if (bn && mn) {
        matched = byBrandModel.get(`${bn}|${mn}`);
      }
    }
    if (matched) {
      for (const entry of matched) {
        applyReviewEntry(g, entry);
      }
    }
    backfillAiSummaryFromReviewSummary(g);
    return g;
  });
}

function loadBlueprintEntries() {
  const entries = [];
  const files = fs
    .readdirSync(DATA_DIR)
    .filter((f) => {
      const full = path.join(DATA_DIR, f);
      return fs.statSync(full).isFile() && /^blueprints.*\.json$/.test(f);
    })
    .sort(cmpCodeUnit);

  for (const f of files) {
    const content = fs.readFileSync(path.join(DATA_DIR, f), "utf8");
    if (!content.trim()) continue;
    let arr;
    try {
      arr = JSON.parse(content);
      if (!Array.isArray(arr)) throw new Error("expected array");
    } catch (e) {
      console.error(`skip malformed blueprint file ${f}: ${e.message}`);
      continue;
    }
    arr.forEach((item, idx) => {
      if (!isPlainObject(item)) {
        console.error(`skip invalid blueprint entry #${idx} in ${f}: not an object`);
        return;
      }
      const gid = str(item.guitarId).trim();
      const bn = norm(item.brand);
      const mn = norm(item.model);
      if (!gid && (!bn || !mn)) {
        console.error(`skip invalid blueprint entry #${idx} in ${f}: missing guitarId and brand/model`);
        return;
      }
      if (!isPlainObject(item.blueprintSpec)) {
        console.error(`skip invalid blueprint entry #${idx} in ${f}: missing blueprintSpec object`);
        return;
      }
      entries.push(item);
    });
  }
  return entries;
}

function mergeBlueprints(guitars) {
  const blueprintEntries = loadBlueprintEntries();
  if (!blueprintEntries.length) return guitars;

  const byId = new Map();
  const byBrandModel = new Map();

  for (const entry of blueprintEntries) {
    const gid = str(entry.guitarId).trim();
    if (gid) byId.set(gid, entry);
    const bn = norm(entry.brand);
    const mn = norm(entry.model);
    if (bn && mn) byBrandModel.set(`${bn}|${mn}`, entry);
  }

  return guitars.map((o) => {
    if (!isPlainObject(o)) return o;
    const g = deepCopy(o);
    const gid = str(g.id).trim();
    let matched = gid ? byId.get(gid) : null;
    if (!matched) {
      const bn = norm(g.brand);
      const mn = norm(g.model);
      if (bn && mn) matched = byBrandModel.get(`${bn}|${mn}`);
    }
    if (matched && isPlainObject(matched.blueprintSpec)) {
      g.blueprintSpec = deepCopy(matched.blueprintSpec);
    }
    return g;
  });
}

function isOfficial(g) {
  const st = str(g.dataStatus).trim();
  return st === "" || st === "official";
}

function isPositiveNumber(o) {
  return typeof o === "number" && Number.isFinite(o) && o > 0;
}

function hasPrice(g) {
  if (isPositiveNumber(g.priceKrw) || isPositiveNumber(g.priceUsd)) return true;
  const pf = g.priceForeign;
  if (pf === null || pf === undefined) return false;
  if (isPlainObject(pf)) {
    if (Object.keys(pf).length === 0) return false;
    if (Object.prototype.hasOwnProperty.call(pf, "amount")) {
      return isPositiveNumber(pf.amount);
    }
    return true;
  }
  if (typeof pf === "number") return isPositiveNumber(pf);
  return str(pf).trim().length > 0;
}

function hasNonEmptyList(o) {
  return Array.isArray(o) && o.length > 0;
}

function hasReview(g) {
  if (isPlainObject(g.reviewSummary) && Object.keys(g.reviewSummary).length > 0) {
    return true;
  }
  if (isPlainObject(g.reviews)) {
    return (
      hasNonEmptyList(g.reviews.mule) ||
      hasNonEmptyList(g.reviews.dc) ||
      hasNonEmptyList(g.reviews.global)
    );
  }
  return false;
}

function loadGuitars() {
  const all = [...readJsonArray("guitars.json"), ...readJsonArray("guitars.catalog.json")];
  const officialFiles = fs
    .readdirSync(DATA_DIR)
    .filter((f) => {
      const full = path.join(DATA_DIR, f);
      return fs.statSync(full).isFile() && /^guitars\.official.*\.json$/.test(f);
    })
    .sort(cmpCodeUnit);

  for (const f of officialFiles) {
    all.push(...readJsonArray(f));
  }
  all.push(...readJsonl("guitars.user.jsonl"));

  return mergeBlueprints(mergeReviews(dedupe(all)));
}

function loadManufacturersRaw() {
  const base = readJsonArray("manufacturers.json");
  const overrides = readJsonObject("manufacturers.overrides.json");
  const out = [];

  for (const o of base) {
    if (isPlainObject(o)) {
      const m = deepCopy(o);
      const patch = overrides[str(m.id)];
      if (isPlainObject(patch)) {
        for (const [k, v] of Object.entries(patch)) {
          m[k] = deepCopy(v);
        }
      }
      out.push(m);
    } else {
      out.push(o);
    }
  }

  for (const o of readJsonArray("manufacturers.extra.json")) {
    out.push(isPlainObject(o) ? deepCopy(o) : o);
  }
  return out;
}

function buildManufacturers(allGuitars) {
  const raw = loadManufacturersRaw();
  const brandStats = new Map();

  for (const g of allGuitars) {
    if (!isPlainObject(g)) continue;
    const bn = norm(g.brand);
    if (!bn) continue;
    let c = brandStats.get(bn);
    if (!c) {
      c = [0, 0, 0, 0];
      brandStats.set(bn, c);
    }
    c[0]++;
    if (isOfficial(g)) c[1]++;
    if (hasPrice(g)) c[2]++;
    if (hasReview(g)) c[3]++;
  }

  return raw.map((o) => {
    if (!isPlainObject(o)) return o;
    const m = deepCopy(o);
    const keys = new Set();
    for (const val of [m.id, m.nameEn, m.nameKo]) {
      const n = norm(val);
      if (n) keys.add(n);
    }
    let modelCount = 0;
    let officialCount = 0;
    let pricedCount = 0;
    let reviewedCount = 0;
    for (const key of keys) {
      const c = brandStats.get(key);
      if (c) {
        modelCount += c[0];
        officialCount += c[1];
        pricedCount += c[2];
        reviewedCount += c[3];
      }
    }
    m.stats = { modelCount, officialCount, pricedCount, reviewedCount };
    return m;
  });
}

function loadUsedMarket() {
  const raw = readText("used_market.json", '{"models":[]}');
  return JSON.parse(raw);
}

function main() {
  const outDir = parseOutDir(process.argv.slice(2));
  fs.mkdirSync(outDir, { recursive: true });

  const guitars = loadGuitars();
  const manufacturers = buildManufacturers(guitars);
  const usedMarket = loadUsedMarket();

  const guitarsOut = path.join(outDir, "guitars.json");
  const manufacturersOut = path.join(outDir, "manufacturers.json");
  const usedMarketOut = path.join(outDir, "used-market.json");

  fs.writeFileSync(guitarsOut, JSON.stringify(guitars) + "\n", "utf8");
  fs.writeFileSync(manufacturersOut, JSON.stringify(manufacturers) + "\n", "utf8");
  fs.writeFileSync(usedMarketOut, JSON.stringify(usedMarket) + "\n", "utf8");

  const mfrWithModels = manufacturers.filter((m) => m?.stats?.modelCount > 0).length;
  const guitarsPriced = guitars.filter(hasPrice).length;
  const guitarsReviewed = guitars.filter(hasReview).length;
  const guitarsWithBlueprintSpec = guitars.filter((g) => isPlainObject(g?.blueprintSpec)).length;

  console.log(
    JSON.stringify(
      {
        outDir,
        files: {
          guitars: {
            path: guitarsOut,
            count: guitars.length,
            priced: guitarsPriced,
            reviewed: guitarsReviewed,
            withBlueprintSpec: guitarsWithBlueprintSpec,
          },
          manufacturers: { path: manufacturersOut, count: manufacturers.length, withModels: mfrWithModels },
          usedMarket: {
            path: usedMarketOut,
            models: Array.isArray(usedMarket.models) ? usedMarket.models.length : 0,
          },
        },
      },
      null,
      2
    )
  );
}

main();
