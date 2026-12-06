#!/usr/bin/env node
/**
 * 제조사별 대표 모델 라인업을 backend/data/guitars.catalog.json 으로 생성한다.
 *
 * 주의: 여기 목록은 "존재가 알려진 모델명" 수준의 색인이며 공식 확인 전이다.
 *  - 바디 형태/픽업 등 사양은 기억에 의존한 값이므로 출력하지 않는다(공식 팩트만 기입).
 *  - 가격, 치수, 이미지, 리뷰는 확인되지 않았으므로 비워 둔다(dataStatus: "catalog").
 *  - 공식 링크는 검색 URL 로 대체한다. 검증된 상세 스펙은 guitars.json 에 있다.
 *  - 모든 모델을 망라한 것이 아니다. 누락 모델은 '기타 요청' 또는 검증 데이터 등록으로 추가한다.
 *
 * 형식: 제조사: [[모델명, 바디쉐입, 픽업구성('' = 미확인)], ...]
 * 사용:  node scripts/build_catalog.js
 */
const fs = require("fs");
const path = require("path");

const OUT = path.join(__dirname, "..", "backend", "data", "guitars.catalog.json");
const GUITARS = path.join(__dirname, "..", "backend", "data", "guitars.json");
const MANU = path.join(__dirname, "..", "backend", "data", "manufacturers.json");

const BIG_FOREIGN = new Set(["Fender", "Gibson", "Ibanez", "Yamaha", "PRS", "ESP", "LTD", "Epiphone", "Squier",
  "Martin", "Taylor", "Jackson", "Charvel", "Gretsch", "Takamine", "Guild", "Music Man", "Washburn", "Ovation", "Kramer"]);
const BIG_DOMESTIC = new Set(["Cort", "Samick", "Young Chang"]);

const S = "Stratocaster", T = "Telecaster", LP = "Les Paul", SG = "SG", SS = "Superstrat", OFF = "Offset",
  SH = "Semi-Hollow", HB = "Hollow Body", FV = "Flying V", DC = "Double Cut", EX = "Explorer", DR = "Dreadnought",
  OM = "OM / Auditorium", GA = "Grand Auditorium", CL = "Classical", JB = "Jumbo", SB = "Single Cut";

const CATALOG = {
  Fender: [
    ["Player Stratocaster", S, "SSS"], ["Player Telecaster", T, "SS"], ["Player Jazzmaster", OFF, ""],
    ["Player Plus Stratocaster", S, "SSS"], ["Player Plus Telecaster", T, "SS"],
    ["American Ultra II Stratocaster", S, ""], ["American Ultra II Telecaster", T, ""],
    ["American Professional II Jazzmaster", OFF, ""], ["American Professional II Jaguar", OFF, ""],
    ["Vintera II '60s Stratocaster", S, "SSS"], ["Vintera II '50s Telecaster", T, "SS"],
    ["Telecaster Thinline", T, ""], ["Mustang", OFF, ""], ["Duo-Sonic", OFF, ""],
    ["Jim Root Telecaster", T, "HH"], ["Eric Clapton Stratocaster", S, "SSS"],
  ],
  Squier: [
    ["Affinity Series Stratocaster", S, "SSS"], ["Affinity Series Telecaster", T, "SS"],
    ["Classic Vibe '50s Telecaster", T, "SS"], ["Classic Vibe '70s Stratocaster", S, "SSS"],
    ["Classic Vibe '60s Jazzmaster", OFF, ""], ["Contemporary Stratocaster HH", S, "HH"],
    ["Bullet Stratocaster", S, "SSS"], ["Paranormal Cabronita Telecaster Thinline", T, ""],
  ],
  Gibson: [
    ["Les Paul Standard '50s", LP, "HH"], ["Les Paul Studio", LP, "HH"], ["Les Paul Classic", LP, "HH"],
    ["Les Paul Custom", LP, "HH"], ["Les Paul Junior", LP, "P-90"], ["Les Paul Special", LP, "P-90"],
    ["SG Special", SG, "HH"], ["SG Junior", SG, "P-90"], ["ES-335", SH, "HH"], ["ES-339", SH, "HH"],
    ["ES-175", HB, "HH"], ["Flying V", FV, "HH"], ["Explorer", EX, "HH"], ["Firebird", "Firebird", "HH"],
    ["J-45 Standard", DR, "Acoustic"], ["Hummingbird", DR, "Acoustic"], ["SJ-200", JB, "Acoustic"],
  ],
  Epiphone: [
    ["Les Paul Standard 50s", LP, "HH"], ["Les Paul Standard 60s", LP, "HH"], ["Les Paul Special", LP, "P-90"],
    ["Les Paul Studio", LP, "HH"], ["Les Paul Custom", LP, "HH"], ["SG Standard", SG, "HH"],
    ["SG Special", SG, "HH"], ["Casino", HB, "P-90"], ["Sheraton", SH, "HH"], ["Dot", SH, "HH"],
    ["Flying V", FV, "HH"], ["Explorer", EX, "HH"], ["Texan", DR, "Acoustic"], ["J-45", DR, "Acoustic"],
  ],
  Ibanez: [
    ["RG550", SS, "HSH"], ["RG421", SS, "HH"], ["RG Standard", SS, "HH"], ["S Series S521", SS, "HH"],
    ["AZ Standard", SS, ""], ["Iceman", "Iceman", "HH"], ["JEM", SS, "HSH"], ["Gio GRG170DX", SS, "HSH"],
    ["Gio GRX70QA", SS, "HSH"], ["Talman", SS, ""], ["AS Artcore", SH, "HH"], ["AF Artcore", HB, "HH"],
    ["FR Flat Radius", SS, ""], ["RGA", SS, "HH"], ["Xiphos", "Xiphos", "HH"],
  ],
  Yamaha: [
    ["Pacifica 112V", S, "HSS"], ["Pacifica 212V", S, "HSS"], ["Pacifica Standard Plus", S, "HSS"],
    ["Revstar RSE20", SB, ""], ["Revstar RSS02T", SB, ""], ["Revstar Professional", SB, ""],
    ["SG1820", SG, "HH"], ["SA2200", SH, "HH"], ["APX600", "Thinline Acoustic", "Acoustic"],
    ["FG800", DR, "Acoustic"], ["FS800", "Concert", "Acoustic"], ["C40 Classical", CL, "Acoustic"],
  ],
  PRS: [
    ["Custom 24", DC, "HH"], ["Custom 22", DC, "HH"], ["McCarty 594", DC, "HH"], ["Silver Sky", S, "SSS"],
    ["SE Custom 24", DC, "HH"], ["SE Standard 24", DC, "HH"], ["SE Santana", DC, "HH"], ["SE McCarty 594", DC, "HH"],
    ["S2 Standard 24", DC, "HH"], ["S2 Custom 24", DC, "HH"], ["Mark Tremonti SE", DC, "HH"], ["CE 24", DC, "HH"],
  ],
  ESP: [
    ["Eclipse", SB, "HH"], ["Horizon", SS, "HH"], ["Mirage", SS, "HH"], ["Snakebyte", SB, "HH"],
    ["Viper", SB, "HH"], ["Ultratone", S, ""], ["Truckster", T, ""], ["Mystique", SB, ""],
  ],
  LTD: [
    ["EC-256", SB, "HH"], ["EC-1000", SB, "HH"], ["EC-1000 Fluence", SB, "HH"], ["MH-1000", SS, "HH"],
    ["M-1000", SS, "HH"], ["Viper-1000", SB, "HH"], ["Deluxe H-1001", SS, "HH"], ["Alexi Ripped", "Alexi", "HH"],
    ["Kirk Hammett KH-602", "KH", "HH"], ["Snakebyte James Hetfield", SB, "HH"],
  ],
  Jackson: [
    ["JS Series Dinky JS22", SS, "HH"], ["JS Series Dinky Arch Top JS32", SS, "HH"], ["JS Series King V JS32", FV, "HH"],
    ["JS Series Rhoads JS32", "Rhoads", "HH"], ["X Series Soloist SL3", SS, "HH"], ["X Series Dinky DK3", SS, "HH"],
    ["Pro Series Soloist SL2", SS, "HH"], ["Pro Series Dinky DK2", SS, "HH"], ["American Series Virtuoso", SS, "HH"],
    ["Rhoads RR", "Rhoads", "HH"], ["King V", FV, "HH"], ["Kelly KE", "Kelly", "HH"],
  ],
  Charvel: [
    ["Pro-Mod DK24 HH", SS, "HH"], ["Pro-Mod DK24 HSS", SS, "HSS"], ["Pro-Mod So-Cal Style 1", S, "HSS"],
    ["Pro-Mod San Dimas Style 1", SS, "HH"], ["Pro-Mod San Dimas Style 2", SS, "HH"], ["Pro-Mod Snow Blind", SS, ""],
    ["Pro-Mod Dinky", SS, ""], ["Pro-Mod DK22", SS, ""], ["Pro-Mod DK24 HH", SS, "HH"], ["Pro-Mod So-Cal", S, ""],
  ],
  Gretsch: [
    ["G5420T Electromatic Hollow Body w/ Bigsby", HB, "HH"], ["G5422T Electromatic Double Cut Hollow Body", HB, "HH"],
    ["G5622T Electromatic Center Block", SH, "HH"], ["G5220 Electromatic Jet BT", SB, "HH"],
    ["G5230T Electromatic Jet FT", SB, "HH"], ["G2655T Streamliner Center Block Jr.", SH, "HH"],
    ["G6120 Nashville", HB, "HH"], ["G6136T White Falcon", HB, "HH"], ["G6128T Duo Jet", SB, "HH"],
  ],
  "Music Man": [
    ["Silhouette", S, "HSS"], ["Axis", SS, "HH"], ["Luke", SS, ""], ["Cutlass", S, ""], ["JP15", "JP", "HH"],
    ["JP6", "JP", "HH"], ["Majesty", "Majesty", "HH"], ["StingRay Guitar", "StingRay", "HH"],
    ["Albert Lee HSS", S, "HSS"], ["Steve Morse", "Morse", "HH"],
  ],
  Suhr: [
    ["Classic S", S, "SSS"], ["Classic T", T, "SS"], ["Modern", SS, "HH"], ["Standard Legacy", SS, ""],
    ["Pete Thorn Signature Standard", SS, "HH"], ["Alt T", T, ""], ["Mateus Asato Signature Classic S", S, "SSS"],
    ["Standard Plus", SS, ""], ["Core Line Modern Plus", SS, ""],
  ],
  Schecter: [
    ["C-1 Hellraiser", SB, "HH"], ["Omen Extreme-6", SS, "HH"], ["Omen-6", SS, "HH"], ["Banshee", SS, "HH"],
    ["Hellraiser C-1 FR", SB, "HH"], ["Demon-6", SS, "HH"], ["KM-6 MK-III", SS, "HH"], ["Damien Platinum-6", SS, "HH"],
    ["PT Standard", T, ""], ["Solo-II Standard", SB, "HH"], ["Synyster Gates Custom", SS, "HH"],
  ],
  Kramer: [
    ["Baretta", SS, "HSS"], ["Pacer Classic", SS, ""], ["Focus VT-211S", SS, "HSS"], ["Striker", SS, "HH"],
    ["Assault 220", SS, ""], ["Jersey Star", SS, ""], ["Nightswan", SS, ""],
  ],
  Dean: [
    ["Razorback", FV, "HH"], ["ML", "ML", "HH"], ["V", FV, "HH"], ["Z", "Z", "HH"], ["Custom 450", SB, "HH"],
    ["MD24 Select", SS, ""], ["Exile Select", SS, ""],
  ],
  "B.C Rich": [
    ["Mockingbird", "Mockingbird", "HH"], ["Warlock", "Warlock", "HH"], ["Beast", "Beast", "HH"],
    ["Ironbird", "Ironbird", "HH"], ["Gunslinger", "Gunslinger", "HH"], ["Bich", "Bich", "HH"],
  ],
  "G&L": [
    ["Tribute ASAT Classic", T, "SS"], ["Tribute Legacy", S, "SSS"], ["Tribute Fallout", OFF, ""],
    ["Tribute Comanche", S, ""], ["Tribute S-500", S, ""], ["Tribute ASAT Classic Bluesboy", T, ""],
  ],
  Danelectro: [
    ["59M NOS+", OFF, ""], ["Dano '59", OFF, ""], ["'56 Baritone", OFF, ""], ["DC 3699", OFF, ""],
    ["Hodad", OFF, ""], ["Stock '59", OFF, ""],
  ],
  Guild: [
    ["Starfire", HB, "HH"], ["S-100 Polara", OFF, "HH"], ["Newark St. Collection", SH, ""], ["D-40", DR, "Acoustic"],
    ["F-30", "Grand Concert", "Acoustic"],
  ],
  Martin: [
    ["D-28", DR, "Acoustic"], ["D-18", DR, "Acoustic"], ["D-35", DR, "Acoustic"], ["000-28", OM, "Acoustic"],
    ["OM-28", OM, "Acoustic"], ["00-28", "Grand Concert", "Acoustic"], ["D-10E", DR, "Acoustic"],
    ["D-X2E", DR, "Acoustic"], ["LX1 Little Martin", "Travel", "Acoustic"], ["HD-28", DR, "Acoustic"],
  ],
  Taylor: [
    ["214ce", GA, "Acoustic"], ["314ce", GA, "Acoustic"], ["414ce", GA, "Acoustic"], ["814ce", GA, "Acoustic"],
    ["110e", DR, "Acoustic"], ["210e", DR, "Acoustic"], ["GS Mini", "Travel", "Acoustic"], ["Baby Taylor", "Travel", "Acoustic"],
    ["Academy 12e", GA, "Acoustic"], ["T5z", "Hybrid", "Acoustic"],
  ],
  Takamine: [
    ["GD11M", DR, "Acoustic"], ["GD30CE", DR, "Acoustic"], ["GD93CE", DR, "Acoustic"], ["P1DC", DR, "Acoustic"],
    ["GN30CE", "NEX", "Acoustic"], ["EF341SC", DR, "Acoustic"], ["GX18CE", "Travel", "Acoustic"],
  ],
  Ovation: [
    ["Celebrity CS24", "Mid-Depth", "Acoustic"], ["Applause AE44", "Mid-Depth", "Acoustic"], ["Legend 1717", "Deep Bowl", "Acoustic"],
    ["Adamas", "Deep Bowl", "Acoustic"],
  ],
  Washburn: [
    ["Parallaxe PXS", SS, ""], ["WI14", SS, ""], ["Nuno Bettencourt N4", "N4", "HH"], ["Idol", SS, ""],
    ["Heritage HD10S", DR, "Acoustic"], ["WD10S", DR, "Acoustic"],
  ],
  Epiphone_acoustic_placeholder: [],
  Godin: [
    ["Stadium HT", SS, "HH"], ["Session", S, "HSS"], ["Progression", S, "HSS"], ["5th Avenue", HB, "P-90"],
    ["Multiac Nylon", CL, "Acoustic"], ["Radiator", T, ""],
  ],
  Manson: [["Matthew Bellamy MBM-1", "MBM", "HH"], ["Matthew Bellamy MB-1", "MB", "HH"], ["META Series", SS, "HH"]],
  Sigma: [["DM-1", DR, "Acoustic"], ["000M-1", OM, "Acoustic"], ["DR-28", DR, "Acoustic"], ["GCS-5", "Grand Concert", "Acoustic"]],
  Fernandes: [["Burny RLG-55", LP, "HH"], ["Burny FLG-70", LP, "HH"], ["Burny SRG", "SRG", ""], ["Revival Series", S, ""]],
  Lowden: [["F-23", "Auditorium", "Acoustic"], ["O-32", OM, "Acoustic"], ["S-25", "Auditorium", "Acoustic"], ["WL-22", "Auditorium", "Acoustic"]],
  LAG: [["Tramontane T88", DR, "Acoustic"], ["Imperator I200", SS, "HH"], ["Arkane", SS, ""], ["Roxane R", "Roxane", ""]],
  Eastwood: [["Airline Map", "Map", ""], ["Sidejack", "Sidejack", ""], ["Warren Ellis Tenor", "Tenor", "Acoustic"], ["Classic 4", OFF, ""]],
  Cort: [
    ["G250", S, "HSS"], ["G280 Select", S, "HSS"], ["G300 Pro", S, "HSS"], ["X300", SS, ""], ["X700 Duality", SS, ""],
    ["KX300", SS, "HH"], ["KX500", SS, "HH"], ["CR100", LP, "HH"], ["CR200", LP, "HH"], ["EVL-K4", SS, "HH"],
    ["Earth 70", DR, "Acoustic"], ["AD810", DR, "Acoustic"],
  ],
  Strandberg: [["Boden Standard NX 6", "Headless", "HH"], ["Boden Essential", "Headless", "HH"], ["Boden Original", "Headless", "HH"], ["Salen Classic", "Headless", ""]],
  Kiesel: [["Aries", "Headless", ""], ["Vader", "Headless", ""], ["Zeus", "Headless", ""], ["Ares", "Headless", ""], ["Delos", "Headless", ""]],
  "Strictly 7 Guitars": [["Cobra", "Cobra", "HH"], ["Viper", "Viper", "HH"], ["Rattler", "Rattler", "HH"], ["Boomslang", "Boomslang", "HH"]],
  "Tom Anderson": [["Drop Top", S, "HSS"], ["Cobra", T, ""], ["Angel", S, ""], ["Hollow Drop Top", SH, ""]],
  "JAMES TYLER": [["Studio Elite HD", S, "SSS"], ["Studio Elite", S, "SSS"], ["Variax", S, ""]],
  STEINBERGER: [["GL2T", "Headless", "HH"], ["ZT-3", "Headless", ""], ["Synapse", "Headless", ""], ["GT-PRO Deluxe", "Headless", ""]],
  Orangewood: [["Ava", "Auditorium", "Acoustic"], ["Oliver", DR, "Acoustic"], ["Juniper", "Parlor", "Acoustic"], ["Dana", "Dreadnought Cutaway", "Acoustic"]],
  Crafter: [["HD-100", DR, "Acoustic"], ["T 035", DR, "Acoustic"], ["Mino", "Travel", "Acoustic"], ["Silver Series SA", "Grand Auditorium", "Acoustic"]],
  Samick: [["Greg Bennett Design AV-5", "Archtop", "Acoustic"], ["Greg Bennett Design D-5", DR, "Acoustic"], ["Artist Series", "Archtop", ""]],
};

delete CATALOG.Epiphone_acoustic_placeholder;

function slug(s) {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

const manu = JSON.parse(fs.readFileSync(MANU, "utf8"));
const byName = new Map(manu.map((m) => [(m.nameEn || m.nameKo).toLowerCase(), m]));
const existing = JSON.parse(fs.readFileSync(GUITARS, "utf8"));
const have = new Set(existing.map((g) => (g.brand + "|" + g.model).toLowerCase()));
const ids = new Set(existing.map((g) => g.id));

function tier(brand, origin) {
  if (origin === "domestic") return BIG_DOMESTIC.has(brand) ? "국내 대기업" : "국내 중소·부티크";
  return BIG_FOREIGN.has(brand) ? "해외 대기업" : "해외 중소·부티크";
}

const out = [];
const missing = [];
for (const [brand, models] of Object.entries(CATALOG)) {
  const m = byName.get(brand.toLowerCase()) || (brand === "Schecter" ? { origin: "foreign" } : null); // Schecter: 문서에는 Schecter Japan 만 있어 기존 카탈로그 브랜드로 취급
  if (!m) { missing.push(brand); continue; }
  const t = tier(brand, m.origin);
  for (const [model, shape, pickup] of models) {
    if (have.has((brand + "|" + model).toLowerCase())) continue;
    let id = "catalog-" + slug(brand) + "-" + slug(model);
    for (let n = 2; ids.has(id); n++) id = "catalog-" + slug(brand) + "-" + slug(model) + "-" + n;
    ids.add(id);
    const q = encodeURIComponent(brand + " " + model);
    out.push({
      id, brand, brandTier: t, model,
      dataStatus: "catalog",
      sourceNote: "공식 확인 전 모델명 색인 — 공식 사이트 접속이 불가해 사양·가격·이미지를 확인하지 못함",
      saleStatus: "정보 없음",
      officialUrl: "https://www.google.com/search?q=" + q + "+official",
      dealerSearchUrl: "https://www.mule.co.kr/bbs/market/sell?qf=title&qs=" + q,
    });
  }
}
fs.writeFileSync(OUT, JSON.stringify(out, null, 1));
console.log(`${out.length} catalog models for ${new Set(out.map((g) => g.brand)).size} manufacturers -> ${OUT}`);
if (missing.length) console.log("brand not in manufacturers.json:", missing.join(", "));
