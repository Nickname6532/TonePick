#!/usr/bin/env node
/**
 * 시장 조사 결과(domestic.json, foreign.json)를 사이트 데이터로 옮긴다.
 *
 * 사용:  node scripts/apply_research.js <연구 폴더> <라인업 출력 폴더>
 *  1) backend/data/manufacturers.extra.json     : 나무위키 목록에 없던 제조사 (근거 URL, 신뢰도 포함)
 *  2) backend/data/manufacturers.overrides.json : 기존 제조사 정정 (id -> 덮어쓸 필드, 근거 포함)
 *  3) <라인업 출력 폴더>/groupH.json, groupI.json : 새로 조사된 라인업 (scripts/merge_lineup.js --append 로 검수 병합)
 *
 * 원칙: 근거 URL 이 하나라도 있는 항목만 추가한다. 개인 정보는 다루지 않는다.
 *       원본 나무위키 데이터(manufacturers.json)는 수정하지 않는다.
 */
const fs = require("fs");
const path = require("path");

const [researchDir, outDir] = process.argv.slice(2);
if (!researchDir || !outDir) { console.error("usage: node scripts/apply_research.js <research dir> <lineup out dir>"); process.exit(1); }

const DATA = path.join(__dirname, "..", "backend", "data");
const base = JSON.parse(fs.readFileSync(path.join(DATA, "manufacturers.json"), "utf8"));
const today = new Date().toISOString().slice(0, 10);
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9가-힣]+/g, "-").replace(/^-|-$/g, "");
const isUrl = (u) => { try { const p = new URL(u).protocol; return p === "https:" || p === "http:"; } catch (e) { return false; } };
const known = new Set();
base.forEach((m) => { if (m.nameEn) known.add(m.nameEn.toLowerCase()); if (m.nameKo) known.add(m.nameKo.toLowerCase()); });

// 한국어/영문 표기가 한 필드에 섞여 있으면 첫 표기만 쓴다. 여러 브랜드를 묶은 항목은 건너뛴다.
const firstName = (s) => String(s || "").split(/\s\/\s|\s\(also/i)[0].trim();

const extras = [];
const skipped = [];
for (const file of ["domestic.json", "foreign.json"]) {
  const j = JSON.parse(fs.readFileSync(path.join(researchDir, file), "utf8"));
  for (const b of j.missingBrands || []) {
    if (/ \/ .* \/ /.test(String(b.nameKo || ""))) { skipped.push((b.nameKo || b.nameEn) + " (여러 브랜드 묶음)"); continue; }
    const nameEn = firstName(b.nameEn).replace(/\s*\(.*\)\s*$/, "");
    const nameKo = firstName(b.nameKo);
    const evidence = (b.evidence || []).filter(isUrl);
    if (!nameEn && !nameKo) continue;
    if (evidence.length === 0) { skipped.push((nameEn || nameKo) + " (근거 URL 없음)"); continue; }
    if (known.has(nameEn.toLowerCase()) || known.has(nameKo.toLowerCase())) { skipped.push((nameEn || nameKo) + " (이미 목록에 있음)"); continue; }
    extras.push({
      id: slug(nameEn || nameKo),
      nameEn, nameKo,
      origin: b.origin === "domestic" ? "domestic" : "foreign",
      parent: null,
      namuUrl: null,
      source: "market-research",
      confidence: b.officialSite || evidence.length >= 3 ? "high" : "low",
      officialSite: b.officialSite && isUrl(b.officialSite) ? b.officialSite : null,
      evidence,
      note: String(b.whatTheyMake || "").slice(0, 140),
      status: /defunct/i.test(String(b.whatTheyMake || "") + " " + String(b.popularity || "")) ? "defunct" : "active",
      checkedAt: today,
    });
  }
}

// 기존 항목 정정 (조사에서 근거가 확인된 것만). 키는 manufacturers.json 의 id.
const ov = (fields) => Object.assign({ source: "market-research", checkedAt: today }, fields);
const overrides = {
  "jackson": ov({ parent: "Fender", note: "Jackson 과 Charvel 은 별개 브랜드이며 둘 다 Fender 소유" }),
  "guild": ov({ parent: "Cordoba", note: "2014년 Fender 에서 Cordoba Music Group 으로 매각 (이후 Yamaha 인수)" }),
  "ovation": ov({ parent: null, note: "Fender 소유는 과거 한때이며 이후 소유 이력은 자료마다 달라 상위 브랜드를 비움" }),
  "sigma": ov({ parent: "Martin", note: "C.F. Martin 의 하위 브랜드" }),
  "사이어": ov({ nameEn: "Sire", parent: null, note: "한국에서 출발한 별도 브랜드(Sire). 기존에 Dame 하위로 표기되어 있었으나 독립 브랜드로 취급" }),
  "비욘드": ov({ parent: "Freebird", note: "Freebird 의 자체 브랜드 (이전 이름 Hohn)" }),
  "브리티시": ov({ namuUrl: null, note: "기존 나무위키 링크가 다른 문서(위키위키 기업)를 가리켜 제거" }),
  "코로나": ov({ namuUrl: null, note: "기존 나무위키 링크가 스쿨뮤직 문서를 가리켜 제거" }),
  "플러피-relic-custom-shop": ov({ nameKo: "플러피", nameEn: "Fluffy", note: "표기에 섞여 있던 'Relic Custom shop' 설명을 분리" }),
  "eminence": ov({ nameKo: "에미넨스" }),
  "볼캔": ov({ status: "defunct", note: "나무위키에 폐업으로 표기" }),
  "고퍼우드": ov({ nameEn: "Gopherwood" }),
};
const ids = new Set(base.map((m) => m.id));
for (const id of Object.keys(overrides)) if (!ids.has(id)) { skipped.push("override id 없음: " + id); delete overrides[id]; }

fs.writeFileSync(path.join(DATA, "manufacturers.extra.json"), JSON.stringify(extras, null, 1));
fs.writeFileSync(path.join(DATA, "manufacturers.overrides.json"), JSON.stringify(overrides, null, 1));

// 라인업 -> 검수 병합용 입력
fs.mkdirSync(outDir, { recursive: true });
const dom = JSON.parse(fs.readFileSync(path.join(researchDir, "domestic.json"), "utf8")).lineups || [];
const frn = JSON.parse(fs.readFileSync(path.join(researchDir, "foreign.json"), "utf8")).lineups || [];
fs.writeFileSync(path.join(outDir, "groupH.json"), JSON.stringify(dom, null, 1));
fs.writeFileSync(path.join(outDir, "groupI.json"), JSON.stringify(frn, null, 1));

// 중고 시세: 개별 매물/판매자 정보 없이 집계만. 표본 5건 이상, 최고가가 최저가의 3배 이내인 것만 싣는다(서로 다른 제품이 섞인 집계 제외).
let usedKept = 0, usedDropped = 0;
const usedFile = path.join(researchDir, "used_market.json");
if (fs.existsSync(usedFile)) {
  const u = JSON.parse(fs.readFileSync(usedFile, "utf8"));
  const models = (u.models || []).filter((m) => {
    const p = m.usedPrice || {};
    const ok = p.currency === "KRW" && p.sampleSize >= 5 && p.min > 0 && p.max <= p.min * 3 && p.min <= p.median && p.median <= p.max && isUrl(p.sourceUrl);
    ok ? usedKept++ : usedDropped++;
    return ok;
  }).map((m) => ({ brand: m.brand, model: m.model, usedPrice: { currency: "KRW", min: m.usedPrice.min, median: m.usedPrice.median, max: m.usedPrice.max, sampleSize: m.usedPrice.sampleSize, asOf: m.usedPrice.asOf, sourceName: m.usedPrice.sourceName, sourceUrl: m.usedPrice.sourceUrl } }));
  fs.writeFileSync(path.join(DATA, "used_market.json"), JSON.stringify({
    note: "공개 검색 결과의 호가를 집계한 참고용 추정치입니다. 개별 매물·판매자 정보는 수집하지 않았고 정확하지 않을 수 있습니다.",
    models,
  }, null, 1));
}

console.log(JSON.stringify({ extras: extras.length, extrasHigh: extras.filter((e) => e.confidence === "high").length, overrides: Object.keys(overrides).length, lineupsDomestic: dom.length, lineupsForeign: frn.length, usedKept, usedDropped, skipped }, null, 1));
