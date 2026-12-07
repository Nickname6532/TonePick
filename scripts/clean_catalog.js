#!/usr/bin/env node
/**
 * 카탈로그 중복 및 부품/액세서리 노이즈 정제 스크립트 (재실행 가능).
 *
 * 사용:
 *   node scripts/clean_catalog.js [--dry-run]
 *
 * 동작:
 *  1. backend/data/guitars.json (검증등록, 읽기 전용)을 기준 집합으로 로드한다.
 *  2. backend/data/guitars.official.*.json 및 guitars.catalog.json 에서:
 *     - 기타 본체가 아닌 부품/액세서리(Knob, Bridge, Strap, Case, Gig Bag, Strings, Pick,
 *       Cable, Tuner, Stand, Capo, Slide, Amplifier, Pedal, Pickup Set 등 단독 항목)를 정밀 필터링한다.
 *     - Store.java 와 동일한 정규화 키(norm(brand) + "|" + norm(model)) 기준으로 중복을 해소한다.
 *       우선순위: guitars.json(읽기 전용) > official(정보 풍부도 순) > catalog(정보 풍부도 순).
 *     - 고유 ID 충돌을 해소한다.
 *  3. --dry-run 이 아니면 수정 허용 파일(guitars.official.*.json, guitars.catalog.json)에 저장한다.
 */
const fs = require("fs");
const path = require("path");

const DATA_DIR = path.join(__dirname, "..", "backend", "data");
const DRY_RUN = process.argv.includes("--dry-run");

const norm = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9가-힣]+/g, "");

/**
 * 기타 본체가 아닌 단독 부품/액세서리/비기타 항목 판별.
 * 실제 기타 모델명("with Quad Bridge", "Rubber Bridge", "Billy Strings", "12-String",
 * "with Gold Hardware", "1 Pickup", "with ... Amplifier" 번들 등)은 오탐하지 않도록 정밀 규칙 적용.
 */
function isNonGuitarAccessory(rec) {
  const model = String(rec.model || "").trim();
  const lower = model.toLowerCase();
  const url = String(rec.officialUrl || "").toLowerCase();

  // 명확한 기타 본체 지시어가 포함된 경우 (단, 단독 부품/케이스/스트랩/픽가드 등은 제외)
  const hasGuitarBodyHint =
    /\b(stratocaster|telecaster|les paul|sg\b|flying v|explorer|jazzmaster|jaguar|mustang|dreadnought|auditorium|parlor|concert|jumbo|classical|hollow\s*body|semi-?hollow|solid\s*body|archtop|superstrat|dinky|warlock|mockingbird|shredzilla|stealth|warbeast|baritone|12-?string|7-?string|8-?string|6-?string|nylon-?string|3-?string|acoustic|electric guitar|classical guitar)\b/i.test(
      model
    );

  // URL 경로 자체가 부품/액세서리/의류 전용 카테고리인 경우
  if (
    /\/(accessories|parts|merch|merchandise|apparel|clothing|straps|cables|cases|gig-?bags|strings|picks|tuners|capos|stands|pedals|amplifiers|amps|pickups)\//i.test(
      url
    ) &&
    !hasGuitarBodyHint
  ) {
    return { noise: true, reason: "accessory URL category" };
  }

  // 단독 부품/액세서리 패턴 (모델명 끝부분이나 단독 명칭으로 등장)
  const standalonePartPatterns = [
    [/\b(hat\s+)?knobs?\s*$/i, "knob part"],
    [/\b(quad|tremolo|fixed|tune-?o-?matic|floyd\s*rose|hardtail|replacement)\s+bridge\s*$/i, "bridge part"],
    [/\bguitar\s+bridge\s*$/i, "bridge part"],
    [/\b(leather|nylon|woven|cotton|padded|guitar)?\s*straps?\s*$/i, "strap accessory"],
    [/\b(hardshell|hard|soft|molded|tweed|flight|deluxe|guitar)?\s*(case|gig\s*bag|gigbag)\s*$/i, "case/gig bag"],
    [/\b(electric|acoustic|classical|phosphor|bronze|nickel|coated)?\s*guitar\s+strings?\b/i, "strings accessory"],
    [/\bstring\s+(set|pack)\b/i, "strings accessory"],
    [/\b(guitar|celluloid|delrin|nylon|jazz)?\s*picks?\s*(pack|tin|set|holder)?\s*$/i, "pick accessory"],
    [/\b(instrument|guitar|patch|speaker|coiled)?\s*cables?\s*$/i, "cable accessory"],
    [/\b(clip-?on|chromatic|pedal|polyphonic|headstock)?\s*tuners?\s*$/i, "tuner accessory"],
    [/\b(guitar|folding|multi|wall|floor|a-?frame)?\s*stands?\s*$/i, "stand accessory"],
    [/\b(trigger|shubb|kyser|guitar)?\s*capos?\s*$/i, "capo accessory"],
    [/\b(glass|brass|steel|ceramic|guitar)\s+slides?\s*$/i, "slide accessory"],
    [/\b(pickup|humbucker|single-?coil|p-?90)\s+(set|kit|pair|cover|ring|frame)\b/i, "pickup part"],
    [/\b(replacement|loaded|wired)?\s*pickguards?\s*$/i, "pickguard part"],
    [/\b(tuning\s+machines?|machine\s+heads?|locking\s+tuners?|truss\s+rod\s+cover|tremolo\s+arm|whammy\s+bar|neck\s+plate|jack\s+plate|switch\s+tip|strap\s+locks?|string\s+trees?|bridge\s+pins?|saddle\s+set|nut\s+blank)\b/i, "hardware part"],
    [/\b(overdrive|distortion|fuzz|delay|reverb|chorus|compressor|wah|looper|boost|eq|multi-?effects?)\s+pedal\b/i, "effect pedal"],
    [/\b(combo|tube|solid-?state|modeling|practice|guitar)?\s*(amplifier|amp\s+head|speaker\s+cabinet)\s*$/i, "amplifier"],
    [/\b(t-?shirt|tee|hoodie|sweatshirt|beanie|baseball\s+cap|trucker\s+hat|bar\s*stool|coffee\s+mug|coaster|keychain|sticker\s+pack|gift\s+card|care\s+kit|polish|lemon\s+oil|cleaning\s+cloth|humidifier|metronome)\b/i, "merch/care accessory"],
    [/\b(custom\s+setup|guitar\s+setup|setup\s+service|deposit\s*only|pre-?sale.*deposit)\b/i, "service/deposit listing"],
  ];

  // "with ... Bridge" / "Rubber Bridge" / "with ... Amplifier" 같은 기타 본체 수식어는 제외
  const isGuitarWithFeature =
    /\bwith\s+[^,]+(bridge|hardware|amplifier|case|gig\s*bag|strap|pickups?)\b/i.test(model) ||
    /\brubber\s+bridge\b/i.test(model) ||
    /\bbilly\s+strings\b/i.test(model);

  if (!isGuitarWithFeature) {
    for (const [re, reason] of standalonePartPatterns) {
      if (re.test(model)) {
        // hasGuitarBodyHint가 있더라도 "Les Paul Case", "Stratocaster Pickguard" 등은 액세서리임
        const accessoryForGuitarModel =
          /\b(case|gig\s*bag|gigbag|strap|pickguard|knob|knobs|cover|strings?|string\s+set|capo|stand|cable|tuner|t-?shirt|hoodie|mug|stool|pickup\s+set)\s*$/i.test(
            model
          );
        if (!hasGuitarBodyHint || accessoryForGuitarModel) {
          return { noise: true, reason };
        }
      }
    }
  }

  // 비기타 악기(단독 우쿨렐레/밴조/만돌린) 필터링
  if (/\b(ukulele|banjo|mandolin)\b/i.test(lower) && !/\bguitar\b/i.test(lower)) {
    return { noise: true, reason: "non-guitar instrument" };
  }

  return { noise: false, reason: null };
}

/** 같은 rank 내에서 정보 풍부도 점수 (높을수록 우선 보존) */
function richnessScore(rec) {
  let score = 0;
  if (rec.priceKrw > 0) score += 20;
  if (rec.priceUsd > 0 || (rec.priceForeign && rec.priceForeign.amount > 0)) score += 15;
  if (rec.imageUrl) score += 12;
  if (rec.blueprintUrl) score += 6;
  if (rec.officialUrl && !/google\.com\/search/.test(rec.officialUrl)) score += 8;
  if (rec.verification === "verified") score += 10;
  else if (rec.verification === "partial") score += 5;
  if (rec.saleStatus === "판매중") score += 4;
  const specKeys = [
    "bodyShape",
    "bodyWood",
    "neckWood",
    "frets",
    "scaleLength",
    "pickupConfig",
    "bridgeType",
    "nutType",
    "headstockDesign",
    "scaleMm",
  ];
  for (const k of specKeys) {
    if (rec[k]) score += 1;
  }
  return score;
}

function rankOf(rec, fileName) {
  if (fileName === "guitars.json") return 0;
  const st = String(rec.dataStatus || "");
  if (st === "") return 0;
  if (st === "official") return 1;
  return 2;
}

function main() {
  const basePath = path.join(DATA_DIR, "guitars.json");
  const baseRecords = fs.existsSync(basePath) ? JSON.parse(fs.readFileSync(basePath, "utf8")) : [];

  const editableFiles = fs
    .readdirSync(DATA_DIR)
    .filter((f) => f === "guitars.catalog.json" || /^guitars\.official.*\.json$/.test(f))
    .sort();

  const fileData = new Map();
  for (const f of editableFiles) {
    fileData.set(f, JSON.parse(fs.readFileSync(path.join(DATA_DIR, f), "utf8")));
  }

  // 1단계: 부품/액세서리 노이즈 필터링
  const removedNoise = [];
  const filteredByFile = new Map();
  for (const [f, arr] of fileData) {
    const kept = [];
    for (const r of arr) {
      const check = isNonGuitarAccessory(r);
      if (check.noise) {
        removedNoise.push({ file: f, id: r.id, brand: r.brand, model: r.model, reason: check.reason });
      } else {
        kept.push(r);
      }
    }
    filteredByFile.set(f, kept);
  }

  // 2단계: 전체 레코드 기준 브랜드+모델 중복 및 ID 중복 해소
  // guitars.json (읽기 전용)은 무조건 승자로 선등록
  const bestByKey = new Map(); // norm(brand)|norm(model) -> { file, idx, rank, score, id, rec }
  const seenIds = new Set();

  baseRecords.forEach((r, idx) => {
    const key = norm(r.brand) + "|" + norm(r.model);
    bestByKey.set(key, { file: "guitars.json", idx, rank: 0, score: 10000, id: r.id, rec: r });
    if (r.id) seenIds.add(r.id);
  });

  // 편집 가능 파일 순서: official 파일들 먼저, 그다음 catalog
  const orderedEditable = [
    ...editableFiles.filter((f) => f.startsWith("guitars.official")),
    ...editableFiles.filter((f) => f === "guitars.catalog.json"),
  ];

  // 먼저 모든 후보를 훑어 각 key 의 최적 승자를 결정
  const dropMarks = new Map(); // file -> Set(idx)
  for (const f of editableFiles) dropMarks.set(f, new Set());
  const removedDupes = [];

  for (const f of orderedEditable) {
    const arr = filteredByFile.get(f);
    arr.forEach((r, idx) => {
      const key = norm(r.brand) + "|" + norm(r.model);
      const rk = rankOf(r, f);
      const sc = richnessScore(r);
      const cur = bestByKey.get(key);
      if (!cur) {
        bestByKey.set(key, { file: f, idx, rank: rk, score: sc, id: r.id, rec: r });
      } else {
        // 기존 승자가 읽기 전용(guitars.json)이면 새 후보 제거
        if (cur.file === "guitars.json") {
          dropMarks.get(f).add(idx);
          removedDupes.push({
            removedFile: f,
            removedId: r.id,
            keptFile: cur.file,
            keptId: cur.id,
            brand: r.brand,
            model: r.model,
            reason: "duplicate of verified guitars.json",
          });
        } else if (rk < cur.rank || (rk === cur.rank && sc > cur.score)) {
          // 새 후보가 더 우수 -> 기존 승자 제거
          dropMarks.get(cur.file).add(cur.idx);
          removedDupes.push({
            removedFile: cur.file,
            removedId: cur.id,
            keptFile: f,
            keptId: r.id,
            brand: cur.rec.brand,
            model: cur.rec.model,
            reason: "superseded by higher-rank/richer record",
          });
          bestByKey.set(key, { file: f, idx, rank: rk, score: sc, id: r.id, rec: r });
        } else {
          // 기존 승자 유지 -> 새 후보 제거
          dropMarks.get(f).add(idx);
          removedDupes.push({
            removedFile: f,
            removedId: r.id,
            keptFile: cur.file,
            keptId: cur.id,
            brand: r.brand,
            model: r.model,
            reason: "duplicate brand+model",
          });
        }
      }
    });
  }

  // 3단계: ID 중복 방어 및 파일 저장
  const summaryByFile = {};
  let totalBefore = baseRecords.length;
  let totalAfter = baseRecords.length;

  for (const f of orderedEditable) {
    const origArr = fileData.get(f);
    const filteredArr = filteredByFile.get(f);
    const drops = dropMarks.get(f);
    const finalArr = [];

    filteredArr.forEach((r, idx) => {
      if (drops.has(idx)) return;
      if (r.id && seenIds.has(r.id)) {
        removedDupes.push({
          removedFile: f,
          removedId: r.id,
          keptFile: "earlier",
          keptId: r.id,
          brand: r.brand,
          model: r.model,
          reason: "duplicate id",
        });
        return;
      }
      if (r.id) seenIds.add(r.id);
      finalArr.push(r);
    });

    totalBefore += origArr.length;
    totalAfter += finalArr.length;
    summaryByFile[f] = { before: origArr.length, after: finalArr.length, removed: origArr.length - finalArr.length };

    if (!DRY_RUN && finalArr.length !== origArr.length) {
      fs.writeFileSync(path.join(DATA_DIR, f), JSON.stringify(finalArr, null, 1) + "\n", "utf8");
    }
  }

  console.log(
    JSON.stringify(
      {
        dryRun: DRY_RUN,
        totalBefore,
        totalAfter,
        removedNoiseCount: removedNoise.length,
        removedDupeCount: removedDupes.length,
        byFile: summaryByFile,
        removedNoise,
        removedDupes,
      },
      null,
      2
    )
  );
}

main();
