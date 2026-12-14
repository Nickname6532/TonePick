#!/usr/bin/env node
/**
 * TonePick 기타 종류(guitarType / acousticSubtype) 분류·적용 스크립트.
 *
 * - 대상: backend/data/guitars*.json (audit_report.json 제외)
 * - 계약: docs/CONTRACT.md 3.1
 *   - guitarType: 'electric' | 'acoustic' (확정 불가 항목은 임의 추정하지 않고 키 생략)
 *   - acousticSubtype: 'steel' | 'classical' | 'electro' (guitarType === 'acoustic' 인 항목에만 기재)
 *
 * 사용:
 *   node scripts/classify_guitar_types.js --dry-run   # 변경 없이 요약·차이점 출력
 *   node scripts/classify_guitar_types.js             # backend/data/guitars*.json 업데이트
 */
const fs = require("fs");
const path = require("path");

const DATA_DIR = path.join(__dirname, "..", "backend", "data");
const DRY_RUN = process.argv.includes("--dry-run");
const VERBOSE = process.argv.includes("--verbose");

const FILES = fs
  .readdirSync(DATA_DIR)
  .filter((f) => /^guitars.*\.json$/.test(f) && f !== "audit_report.json")
  .sort();

/**
 * 공식 정보로 단일 종류(electric/acoustic)를 확정할 수 없는 항목 (임의 추정 금지 → 키 생략).
 */
const UNCONFIRMABLE_IDS = new Map([
  ["catalog-samick-artist-series", "1990년대 Samick Artist Series는 일렉(SA/SAN/SAT)과 어쿠스틱(SW/SF) 라인업을 모두 포함"],
  ["catalog-로그기타-로그기타-대표-라인업-확인전", "단일 모델 미지정 일반 색인 — 어쿠스틱(헤브론) 중심이나 일렉기타도 취급"],
  ["catalog-뮤즈기타-뮤즈기타-대표-라인업-확인전", "단일 모델 미지정 일반 색인 — 과거 수제 어쿠스틱·집시·일렉 커스텀을 모두 제작"],
  ["catalog-볼캔-볼캔-대표-라인업-확인전", "단일 모델 미지정 일반 색인 — 일렉(Studio Plus)과 입문용 통기타 모두 유통"],
  ["catalog-록시-록시-대표-라인업-확인전", "단일 모델 미지정 일반 색인 — 일렉(RS)과 어쿠스틱(RA) 라인업 병행"],
  ["catalog-와일드우드-와일드우드-대표-라인업-확인전", "단일 모델 미지정 일반 색인 — 일렉(WSS)과 어쿠스틱 라인업 병행"],
  ["catalog-이스턴-이스턴-대표-라인업-확인전", "단일 모델 미지정 일반 색인 — 어쿠스틱(엔조이) 중심이나 일렉 라인업도 존재"],
  ["catalog-인디-인디-대표-라인업-확인전", "단일 모델 미지정 일반 색인 — 과거 일렉·어쿠스틱(IA) 병행, 현재 커스텀 일렉 중심"],
  ["catalog-투맨-투맨-대표-라인업-확인전", "단일 모델 미지정 일반 색인 — 어쿠스틱(Study/TM-2E)과 일렉(TTS) 병행"],
  ["catalog-plug-plug-대표-라인업-확인전", "단일 모델 미지정 일반 색인 — 나무위키 일렉트릭 목록 출처이나 플러그뮤직은 일렉(PLP)과 통기타 모두 유통"],
  ["catalog-paul-geppetto-paul-geppetto-대표-라인업-확인전", "단일 모델 미지정 일반 색인 — 나무위키 일렉트릭 목록 출처이나 일렉(Thor/Callisto)과 어쿠스틱(AC-1Q/PG-D) 모두 존재"],
  ["catalog-sole-sole-대표-라인업-확인전", "단일 모델 미지정 일반 색인 — 나무위키 일렉트릭 목록 출처(Sole Phantom/Ghost)이나 국내 솔(Sole)은 어쿠스틱(SG-110/310)도 유통"],
  ["catalog-지우드-s-100", "지우드는 국내 어쿠스틱 전문 브랜드(AD-100/AG-100)이나 S-100은 공식 모델 미확인(타 브랜드 스윙 S-100 등과 혼동된 시드 코드 오류 가능성)"],
  ["catalog-지우드-t-100", "지우드는 국내 어쿠스틱 전문 브랜드이나 T-100은 공식 모델 미확인(타 브랜드 T-100 등과 혼동된 시드 코드 오류 가능성)"],
]);

/**
 * 공식 사이트·카탈로그로 확인된 개별 모델 명시 오버라이드.
 * (하이브리드, 타 카테고리 예외 모델, 비기타 현악기(만돌린·시타르), 특수 서브타입 등)
 */
const EXPLICIT_OVERRIDES = {
  // Taylor: T5z는 공식 사이트 /guitars/electric/ 소속 2-험버커+바디센서 하이브리드 일렉
  "catalog-taylor-t5z": { guitarType: "electric" },
  "lineup-taylor-academy-12e-n": { guitarType: "acoustic", acousticSubtype: "classical" },

  // Godin: Radium-X는 2-험버커+피에조 일렉 중심 하이브리드, Arena는 나일론, Century Maho EQ는 스틸 일렉트로
  "lineup-godin-radium-x": { guitarType: "electric" },
  "lineup-godin-century-maho-eq": { guitarType: "acoustic", acousticSubtype: "electro" },
  "lineup-godin-arena-cw-clasica-ii": { guitarType: "acoustic", acousticSubtype: "classical" },
  "lineup-godin-arena-flame-maple-cw-eq": { guitarType: "acoustic", acousticSubtype: "classical" },
  "lineup-godin-arena-mahogany-cw-clasica-ii": { guitarType: "acoustic", acousticSubtype: "classical" },
  "lineup-godin-arena-pro-cw-eq": { guitarType: "acoustic", acousticSubtype: "classical" },
  "lineup-godin-arena-pro-ltd-cw-eq": { guitarType: "acoustic", acousticSubtype: "classical" },

  // Kiesel: Zeus Acoustic은 챔버드 피에조 어쿠스틱-일렉트릭
  "lineup-kiesel-zeus-acoustic": { guitarType: "acoustic", acousticSubtype: "electro" },

  // Ovation: Pro Series Viper IV는 솔리드바디 일렉트릭 기타(Lace Sensor 듀얼 픽업)
  "lineup-ovation-pro-series-viper-iv-1-g": { guitarType: "electric" },
  "lineup-ovation-pro-series-viper-iv-dtd-g": { guitarType: "electric" },

  // Lowden: GL-10 / GL-J는 Lollar 픽업 탑재 일렉트릭 기타; Jazz(J) 시리즈는 나일론 크로스오버; Stage Edition은 일렉트로
  "lineup-lowden-gl-10": { guitarType: "electric" },
  "lineup-lowden-gl-j": { guitarType: "electric" },
  "lineup-lowden-50-series-jazz": { guitarType: "acoustic", acousticSubtype: "classical" },
  "lineup-lowden-s-25j": { guitarType: "acoustic", acousticSubtype: "classical" },
  "lineup-lowden-s-32j": { guitarType: "acoustic", acousticSubtype: "classical" },
  "lineup-lowden-s-35j": { guitarType: "acoustic", acousticSubtype: "classical" },
  "lineup-lowden-wl-35j": { guitarType: "acoustic", acousticSubtype: "classical" },
  "lineup-lowden-32-se-stage-edition": { guitarType: "acoustic", acousticSubtype: "electro" },

  // Sigma: HBA/HBSA/HBW 세미할로우 일렉(5종), ATA/SATA-E 아치탑 일렉(3종), SATA-400 순수 아치탑 어쿠스틱, MA/SMA 만돌린(8종)
  "exp-sigma-hba-102h-tbb": { guitarType: "electric" },
  "exp-sigma-hba-102h-tr": { guitarType: "electric" },
  "exp-sigma-hba-102p-vsb": { guitarType: "electric" },
  "exp-sigma-hbsa-102p-an": { guitarType: "electric" },
  "exp-sigma-hbw-102h-ds": { guitarType: "electric" },
  "exp-sigma-ata-100e": { guitarType: "electric" },
  "exp-sigma-sata-200e": { guitarType: "electric" },
  "exp-sigma-sata-400e": { guitarType: "electric" },
  "exp-sigma-sata-400": { guitarType: "acoustic", acousticSubtype: "steel" },
  "exp-sigma-ma-2": { guitarType: "acoustic", acousticSubtype: "steel" },
  "exp-sigma-ma-2e": { guitarType: "acoustic", acousticSubtype: "electro" },
  "exp-sigma-ma-6": { guitarType: "acoustic", acousticSubtype: "steel" },
  "exp-sigma-ma-6e": { guitarType: "acoustic", acousticSubtype: "electro" },
  "exp-sigma-sma-6": { guitarType: "acoustic", acousticSubtype: "steel" },
  "exp-sigma-sma-6e": { guitarType: "acoustic", acousticSubtype: "electro" },
  "exp-sigma-sma-8": { guitarType: "acoustic", acousticSubtype: "steel" },
  "exp-sigma-sma-8e": { guitarType: "acoustic", acousticSubtype: "electro" },

  // Gopherwood: ES Classic X / S classic III / S modern II / TW modern X는 일렉; C100은 클래식(나일론)
  "lineup-gopherwood-es-classic-x-vintage-sunburst": { guitarType: "electric" },
  "lineup-gopherwood-s-classic-iii-s-3-2": { guitarType: "electric" },
  "lineup-gopherwood-s-modern-ii-s-2": { guitarType: "electric" },
  "lineup-gopherwood-tw-modern-x-tw-10": { guitarType: "electric" },
  "lineup-gopherwood-c100": { guitarType: "acoustic", acousticSubtype: "classical" },

  // Rickenbacker: 5002V58(일렉 만돌린), 700C/700S/730L/730S(어쿠스틱 스틸), 760J Jazz-bo(아치탑 어쿠스틱-일렉)
  "exp-rickenbacker-model-5002v58": { guitarType: "electric" },
  "exp-rickenbacker-model-700c-comstock": { guitarType: "acoustic", acousticSubtype: "steel" },
  "exp-rickenbacker-model-700s-shasta": { guitarType: "acoustic", acousticSubtype: "steel" },
  "exp-rickenbacker-model-730l-laramie": { guitarType: "acoustic", acousticSubtype: "steel" },
  "exp-rickenbacker-model-730s-shiloh": { guitarType: "acoustic", acousticSubtype: "steel" },
  "exp-rickenbacker-model-760j-jazz-bo": { guitarType: "acoustic", acousticSubtype: "electro" },

  // Orangewood: Juniper II Live Baritone은 러버브릿지 팔러 어쿠스틱 바디 + Hot Rails 픽업
  "lineup-orangewood-juniper-ii-live-baritone-rubber-bridge": { guitarType: "acoustic", acousticSubtype: "electro" },
  "lineup-orangewood-ava-nylon-string": { guitarType: "acoustic", acousticSubtype: "classical" },
  "lineup-orangewood-mason-live-nylon-string": { guitarType: "acoustic", acousticSubtype: "classical" },

  // Washburn: Deep Forest 시리즈(Burl D, Ebony D = steel; Ebony ACE, Ebony FE = electro), Americana M3SE(일렉트로 어쿠스틱 만돌린)
  "lineup-washburn-burl-d": { guitarType: "acoustic", acousticSubtype: "steel" },
  "lineup-washburn-ebony-d": { guitarType: "acoustic", acousticSubtype: "steel" },
  "lineup-washburn-ebony-ace": { guitarType: "acoustic", acousticSubtype: "electro" },
  "lineup-washburn-ebony-fe": { guitarType: "acoustic", acousticSubtype: "electro" },
  "lineup-washburn-m3se": { guitarType: "acoustic", acousticSubtype: "electro" },

  // Cort: Core-GA Formosan Koa(Fishman Presys VT), Gold-A6(Fishman Flex Blend), Modern Black(Fishman Matrix Infinity VT)
  "lineup-cort-core-ga-formosan-koa": { guitarType: "acoustic", acousticSubtype: "electro" },
  "lineup-cort-gold-a6": { guitarType: "acoustic", acousticSubtype: "electro" },
  "lineup-cort-modern-black": { guitarType: "acoustic", acousticSubtype: "electro" },

  // Yamaha: CSF1M(패시브 언더새들 피에조), FS850(스틸), FSX3(일렉트로), APX600(일렉트로)
  "lineup-yamaha-csf1m": { guitarType: "acoustic", acousticSubtype: "electro" },
  "lineup-yamaha-fs850": { guitarType: "acoustic", acousticSubtype: "steel" },
  "lineup-yamaha-fsx3": { guitarType: "acoustic", acousticSubtype: "electro" },
  "catalog-yamaha-apx600": { guitarType: "acoustic", acousticSubtype: "electro" },

  // LAG: Tramontane 118(classical-4-4-cedar.html), Bluewave/Hyvibe(스마트 어쿠스틱-일렉)
  "lineup-lag-tramontane-118": { guitarType: "acoustic", acousticSubtype: "classical" },
  "lineup-lag-bluewave-1": { guitarType: "acoustic", acousticSubtype: "electro" },
  "lineup-lag-bluewave-2": { guitarType: "acoustic", acousticSubtype: "electro" },
  "lineup-lag-hyvibe-10": { guitarType: "acoustic", acousticSubtype: "electro" },
  "lineup-lag-hyvibe-30": { guitarType: "acoustic", acousticSubtype: "electro" },
  "lineup-lag-hyvibe-50": { guitarType: "acoustic", acousticSubtype: "electro" },

  // Gibson / Epiphone 특수·인증 빈티지 모델
  "gibson-gibson-les-paul-parlor-acoustic": { guitarType: "acoustic", acousticSubtype: "electro" },
  "gibson-gibson-j-160e-original": { guitarType: "acoustic", acousticSubtype: "electro" },
  "gibson-epiphone-dobro-hound-dog-m-14-metal-body-with-rosewood-fretboard": { guitarType: "acoustic", acousticSubtype: "steel" },
  "gibson-epiphone-broadway-with-rosewood-fretboard": { guitarType: "electric" },
  "gibson-epiphone-joan-jett-olympic-special": { guitarType: "electric" },
  "gibson-epiphone-prophecy-victory-fr": { guitarType: "electric" },
  "gibson-epiphone-bonehead-riviera": { guitarType: "electric" },
  "gibson-gibson-victory-baritone": { guitarType: "electric" },
  "gibson-gibson-victory-floyd-rose": { guitarType: "electric" },
  "gibson-gibson-custom-shop-rd-custom": { guitarType: "electric" },
  "gibson-cv-gibson-certified-vintage-1949-gibson-j-50-natural-sn-1991-24": { guitarType: "acoustic", acousticSubtype: "steel" },
  "gibson-cv-gibson-certified-vintage-1957-gibson-j-160e-sn-u-22619": { guitarType: "acoustic", acousticSubtype: "electro" },
  "gibson-cv-gibson-certified-vintage-1959-gibson-country-western-natural-sn-s22384": { guitarType: "acoustic", acousticSubtype: "steel" },
  "gibson-cv-gibson-certified-vintage-1968-gibson-country-western-natural": { guitarType: "acoustic", acousticSubtype: "steel" },
  "gibson-cv-gibson-certified-vintage-1965-gibson-everly-brothers-j-180-ebony": { guitarType: "acoustic", acousticSubtype: "steel" },
  "gibson-cv-gibson-certified-vintage-1957-gibson-lg-3-natural": { guitarType: "acoustic", acousticSubtype: "steel" },
  "gibson-cv-gibson-certified-vintage-1968-gibson-trini-lopez-cherry-red-sn-939060": { guitarType: "electric" },
  "gibson-cv-gibson-certified-vintage-1958-gibson-es-175d-sunburst-sn-a27128": { guitarType: "electric" },
  "gibson-cv-gibson-certified-vintage-1958-gibson-es-175d-tobacco-sunburst-sn-a27906": { guitarType: "electric" },
  "gibson-cv-gibson-certified-vintage-1965-epiphone-e230td-casino-royal-tan-sn-317310": { guitarType: "electric" },
  "gibson-cv-gibson-certified-vintage-1963-gibson-tal-farlow-viceroy-brown-sn-62515": { guitarType: "electric" },
  "gibson-cv-gibson-certified-vintage-1962-epiphone-crestwood-custom-42603": { guitarType: "electric" },
  "gibson-cv-gibson-certified-vintage-1949-gibson-es-5n-a3878": { guitarType: "electric" },
  "gibson-cv-gibson-certified-vintage-1966-epiphone-riviera-sparkling-burgundy": { guitarType: "electric" },
  "gibson-cv-gibson-certified-vintage-1977-gibson-eds-1275-alpine-white": { guitarType: "electric" },
  "gibson-cv-gibson-certified-vintage-1967-epiphone-sheraton-sunburst": { guitarType: "electric" },

  // Danelectro: 전기 픽업 장착 일렉 시타르·레조네이터
  "lineup-danelectro-59-resonator": { guitarType: "electric" },
  "lineup-danelectro-baby-sitar": { guitarType: "electric" },
  "lineup-danelectro-big-sitar": { guitarType: "electric" },
  "lineup-danelectro-sitar": { guitarType: "electric" },

  // Eastwood: Delta 6 Baritone Electric Resonator (P-90 + Piezo electric resonator)
  "lineup-eastwood-delta-6-baritone-electric-resonator-guitar": { guitarType: "electric" },

  // 국내/카탈로그 모델 확정분
  "catalog-fender-duo-sonic": { guitarType: "electric" },
  "exp-fender-brad-paisley-esquire": { guitarType: "electric" },
  "catalog-samick-greg-bennett-design-av-5": { guitarType: "electric" },
  "catalog-samick-greg-bennett-design-d-5": { guitarType: "acoustic", acousticSubtype: "steel" },
  "catalog-dame-lilies-70": { guitarType: "acoustic", acousticSubtype: "steel" },
  "catalog-dame-lilies-150": { guitarType: "acoustic", acousticSubtype: "steel" },
  "catalog-dame-saints-t250": { guitarType: "electric" },
  "catalog-dame-fall-in-acoustic": { guitarType: "acoustic", acousticSubtype: "steel" },
  "catalog-segovia-d-10": { guitarType: "acoustic", acousticSubtype: "steel" },
  "catalog-segovia-c-10": { guitarType: "acoustic", acousticSubtype: "classical" },
  "catalog-segovia-g-07": { guitarType: "acoustic", acousticSubtype: "steel" },
  "catalog-파크우드-pw310m": { guitarType: "acoustic", acousticSubtype: "steel" },
  "catalog-파크우드-pw320m": { guitarType: "acoustic", acousticSubtype: "steel" },
  "catalog-파크우드-pw370m": { guitarType: "acoustic", acousticSubtype: "electro" },
  "catalog-지우드-d-100": { guitarType: "acoustic", acousticSubtype: "steel" },
  "catalog-crafter-silver-series-sa": { guitarType: "acoustic", acousticSubtype: "electro" },
  "catalog-aram-aram-classical-series-확인전": { guitarType: "acoustic", acousticSubtype: "classical" },
  "catalog-심로악기-심로-클래식-어쿠스틱-시리즈-확인전": { guitarType: "acoustic", acousticSubtype: "classical" },
  "catalog-세종기타-세종기타-대표-라인업-확인전": { guitarType: "acoustic", acousticSubtype: "classical" },
  "catalog-프라임기타-프라임기타-대표-라인업-확인전": { guitarType: "acoustic", acousticSubtype: "classical" },
  "catalog-maroo-guitar-maroo-guitar-대표-라인업-확인전": { guitarType: "acoustic", acousticSubtype: "classical" },
};

/**
 * 카탈로그에 수록된 모델 기준 일렉트릭 전용 브랜드 (오버라이드 우선 적용 후 폴백).
 */
const PURE_ELECTRIC_BRANDS = new Set([
  "Jackson",
  "Eastwood",
  "Ibanez",
  "LTD",
  "Kiesel",
  "B.C Rich",
  "Gretsch",
  "G&L",
  "Squier",
  "Danelectro",
  "Charvel",
  "Bacchus",
  "Ormsby",
  "Strandberg",
  "ESP",
  "Tom Anderson",
  "Music Man",
  "Suhr",
  "Hagstrom",
  "Manson",
  "PRS",
  "E-II",
  "Edwards",
  "코로나",
  "GrassRoots",
  "Kramer",
  "Schecter",
  "Killer",
  "Sire",
  "Schecter Japan",
  "Legator",
  "윌로우스",
  "Fernandes",
  "Navigator",
  "JAMES TYLER",
  "STEINBERGER",
  "Moollon",
  "스피어",
  "Young Chang",
  "Tokai",
  "레독스",
  "우노",
  "크라켄",
  "Fluffy",
  "Gilmour Guitars",
  "FGN (Fujigen)",
  "Swing",
  "Strictly 7 Guitars",
  // 국내 일렉트릭 전문 브랜드·공방 (manufacturers.extra.json 및 공식 문헌 확인)
  "비욘드",
  "베스타",
  "스매쉬",
  "벤처스",
  "은성악기",
  "마제스트",
  "TUNE",
  "JB Custom shop",
  "Fodera",
  "Edge",
  "Mutzil Lab",
  "Nowide",
  "Marvin",
  "Moog Guitar",
  "Shinil Akgi",
  "Craft House",
  "혼기타",
  "테이강",
  "베스트파츠",
  "Mark James",
  "Sean",
  "Seek Music",
  "Slater",
  "Xenon",
  "Jeonseol Guitar",
]);

/**
 * 카탈로그에 수록된 모델 기준 어쿠스틱 전용 브랜드 (오버라이드 우선 적용 후 폴백).
 */
const PURE_ACOUSTIC_BRANDS = new Set([
  "Martin",
  "Taylor",
  "Orangewood",
  "Lowden",
  "Furch",
  "Sigma",
  "Cordoba",
  "Takamine",
  "Cole Clark",
  "Zamar",
  "Gopherwood",
  "LAG",
  "Ovation",
  "Crafter",
  "덱스터",
  "Segovia",
  "브리티시",
  "파크우드",
  "Seagull",
  "벤티볼리오",
  "피어리스",
  "Dynatone",
  "심로악기",
  "Aram",
  "오봉기타",
  "Eminence",
  "사르지오",
  "세종기타",
  "셀마 기타",
  "마에스트로",
  "프라임기타",
  "Maroo Guitar",
]);

function known(v) {
  return v !== undefined && v !== null && v !== "" && v !== "정보 없음";
}

function inferAcousticSubtype(g) {
  const brand = String(g.brand || "");
  const model = String(g.model || "");
  const shape = known(g.bodyShape) ? String(g.bodyShape) : "";
  const pu = known(g.pickupConfig) ? String(g.pickupConfig) : "";
  const url = String(g.officialUrl || "");
  const combined = `${shape} ${model} ${pu} ${url}`;

  // 1. 클래식 / 나일론 / 사일런트 우선
  if (
    brand === "Cordoba" ||
    /classical|nylon|silent|clasica|crossover|플라멩코|클래식/i.test(`${shape} ${model} ${url}`) ||
    /\/classical-|nylon-string/i.test(url)
  ) {
    return "classical";
  }

  // 2. 온보드 픽업 / 프리앰프 / 일렉트로-어쿠스틱 시그널
  if (brand === "Ovation") return "electro"; // Ovation 라운드백 전 모델 온보드 픽업
  if (brand === "Cole Clark") {
    // CCFL1-SSO (비-E) 제외 전 모델 일렉트로
    if (/cc[a-z]+\d+e/i.test(model)) return "electro";
    return "steel";
  }
  if (brand === "Orangewood") {
    if (/\blive\b/i.test(model) || /acoustic-electric/i.test(url)) return "electro";
    return "steel";
  }
  if (brand === "Taylor") {
    if (/(?:ce|e)\b|-e\b/i.test(model) || /expression|es-?b/i.test(pu)) return "electro";
    return "steel";
  }
  if (brand === "Martin") {
    if (/(?:\d+e|x\de|jr\s*e|\bde\b|sc-\d+e|j-28e|hd-28e|om-28e|om-13e)\b/i.test(model) || /martin e-?1|fishman|baggs/i.test(pu)) {
      return "electro";
    }
    return "steel";
  }
  if (brand === "Takamine") {
    if (/^(?:p\d|ef|dh\d)/i.test(model) || /(?:ce|sc)\b/i.test(model) || /ct\d|ct-|tp-\d|ctf|palathetic/i.test(pu)) {
      return "electro";
    }
    return "steel";
  }
  if (brand === "Guild") {
    if (/(?:ce|e)\b/i.test(model) || /jumbo junior/i.test(model)) return "electro";
    return "steel";
  }
  if (brand === "Gibson" || brand === "Epiphone") {
    const text = `${model} ${shape} ${url}`;
    // 명시적 픽업/프리앰프 표기 모델은 항상 electro (예: 1942 Banner / 1957 SJ-200 Reissue with HiFi)
    if (/hifi|\bec\b|j-?160e|fishman|baggs|lr baggs/i.test(text)) return "electro";
    // 공장 출고 무픽업 순수 어쿠스틱 라인업:
    // - Certified Vintage (1949~1968 원년 빈티지, J-160E 제외)
    // - Dobro 레조네이터, Epiphone Tribute (무픽업 입문 라인)
    // - Gibson Century 12-Fret 시리즈 (12프렛 순수 어쿠스틱)
    // - Gibson Custom Shop Historic/Banner/Pre-War 리이슈, L-1 Anniversary, Doves In Flight
    if (
      /certified vintage|dobro|\btribute\b|century 12-fret|doves in flight|\bl-1 anniversary\b/i.test(model) ||
      (brand === "Gibson" &&
        /custom shop/i.test(model) &&
        /\b(?:192\d|193\d|194\d|195\d|196\d|pre-war)\b|\bbanner\b/i.test(model))
    ) {
      return "steel";
    }
    // 그 외 현대 Gibson USA / Custom Select / Epiphone Standard·Studio·IGC 어쿠스틱은
    // 공장 출고 L.R. Baggs(VTC·Element Bronze·Anthem·HiFi) 또는 Fishman(Presys VT·Sonitone) 탑재
    return "electro";
  }
  if (brand === "Fender") {
    if (/(?:ce|ae)\b/i.test(model)) return "electro";
    return "steel";
  }
  if (brand === "Harley Benton") {
    if (/(?:ae|ce|se|\d+e)\b/i.test(model)) return "electro";
    return "steel";
  }
  if (brand === "Aria Pro II") {
    if (/(?:ce|ape-)/i.test(model)) return "electro";
    return "steel";
  }
  if (brand === "Sigma") {
    if (/(?:ce|e)\b|-e-/i.test(model)) return "electro";
    return "steel";
  }
  if (brand === "HEX") {
    if (/(?:ce|\d+e)\b/i.test(model)) return "electro";
    return "steel";
  }
  if (brand === "Gopherwood") {
    if (/rce\b/i.test(model)) return "electro";
    return "steel";
  }
  if (brand === "Dean") {
    if (/\ba\/e\b/i.test(model)) return "electro";
    return "steel";
  }
  if (brand === "Washburn") {
    if (/acoustic[- /]?ele?ctric|under saddle|transducer|piezo|barcus|(?:ce|se|ace|fe)\b/i.test(`${model} ${pu}`)) {
      return "electro";
    }
    return "steel";
  }
  if (brand === "LAG") {
    if (/acoustic-electric|smart-guitar/i.test(url)) return "electro";
    return "steel";
  }

  // 일반 일렉트로 시그널
  if (
    /expression|under saddle|transducer|piezo|e-?1\b|es-b|ct\d|tp-\d|ctf|srt|fishman|baggs|preamp|eq\b/i.test(pu) ||
    /acoustic[- /]?electric|\ba\/e\b|\b(?:ce|ace|gace|rce|eq)\b/i.test(`${model} ${url}`)
  ) {
    return "electro";
  }

  // 3. 기본 스틸 현 어쿠스틱
  return "steel";
}

function classify(g) {
  if (UNCONFIRMABLE_IDS.has(g.id)) {
    return { unconfirmable: true, reason: UNCONFIRMABLE_IDS.get(g.id) };
  }
  if (EXPLICIT_OVERRIDES[g.id]) {
    return { ...EXPLICIT_OVERRIDES[g.id], rule: "explicit-override" };
  }

  const brand = String(g.brand || "");
  const model = String(g.model || "");
  const shape = known(g.bodyShape) ? String(g.bodyShape) : "";
  const pu = known(g.pickupConfig) ? String(g.pickupConfig) : "";
  const url = String(g.officialUrl || "");
  const note = String(g.sourceNote || "");

  // 공식 카탈로그 명시 카테고리 (sourceNote / officialUrl)
  if (/\(일렉트릭\)|official shop category listing \(electric\)|국내 일렉트릭 브랜드|국내 커스텀·일렉트릭 브랜드/.test(note)) {
    return { guitarType: "electric", rule: "sourceNote-electric" };
  }
  if (
    /\(어쿠스틱\)|어쿠스틱 카탈로그|official shop category listing \(acoustic\)|official acoustics category page|Guild acoustic listing page|국내 어쿠스틱 브랜드/.test(
      note
    )
  ) {
    return { guitarType: "acoustic", acousticSubtype: inferAcousticSubtype(g), rule: "sourceNote-acoustic" };
  }
  if (/\/electric-guitars\/|\/el_guitars\/|\/electrics\//i.test(url)) {
    return { guitarType: "electric", rule: "url-electric" };
  }
  if (/\/acoustic-guitars\/|\/acoustics\//i.test(url)) {
    return { guitarType: "acoustic", acousticSubtype: inferAcousticSubtype(g), rule: "url-acoustic" };
  }

  // 혼합 브랜드별 공식 규칙
  if (brand === "Gibson" || brand === "Epiphone") {
    if (pu.toLowerCase() === "acoustic") {
      return { guitarType: "acoustic", acousticSubtype: inferAcousticSubtype(g), rule: "gibson-pu-acoustic" };
    }
    if (/j-?45|j-?50|j-?160|j-?180|j-?185|j-?200|sj-?100|sj-?200|lg-?2|lg-?3|l-?00|l-?1|hummingbird|dove|songwriter|country western|southern jumbo|advanced jumbo|parlor|blues king|el dorado|dobro/i.test(`${shape} ${model}`)) {
      return { guitarType: "acoustic", acousticSubtype: inferAcousticSubtype(g), rule: "gibson-model-acoustic" };
    }
    return { guitarType: "electric", rule: "gibson-electric" };
  }

  if (brand === "Fender") {
    if (/dreadnought|concert|classical|nylon|parlor|redondo|malibu|newporter|cd-60|cc-60|fa-\d|cn-\d/i.test(`${shape} ${model}`)) {
      return { guitarType: "acoustic", acousticSubtype: inferAcousticSubtype(g), rule: "fender-acoustic" };
    }
    return { guitarType: "electric", rule: "fender-electric" };
  }

  if (brand === "Dean") {
    if (/\ba\/e\b|dreadnought|parlor|grand auditorium|folk|st\.?\s*augustine|exotica|exhibition|mako valor|ax[es]\s+exotic/i.test(model)) {
      return { guitarType: "acoustic", acousticSubtype: inferAcousticSubtype(g), rule: "dean-acoustic" };
    }
    return { guitarType: "electric", rule: "dean-electric" };
  }

  if (brand === "Washburn") {
    if (/acoustic[- /]?ele?ctric|acoustic guitar|classical|dreadnought|grand auditorium|orchestra|parlor|folk|mini jumbo|g-mini|\b(?:d10s|d5|f5|f11s|g7s|g12s|g15s|g20s|g25s|g55|g66|wcg|wd100|ea\d|o10|o12|o20|j40|wa90|c5|c64|btsc|bts|vite s9|novo s9|allure sc56|elegante s24)/i.test(`${model} ${shape}`)) {
      return { guitarType: "acoustic", acousticSubtype: inferAcousticSubtype(g), rule: "washburn-acoustic" };
    }
    if (/electric guitar|sonamaster|wing series|h10ts|h12tb|hawk|r5cb|sh35|sdfsb|sdftb/i.test(`${model} ${shape}`)) {
      return { guitarType: "electric", rule: "washburn-electric" };
    }
  }

  if (brand === "Godin") {
    if (/multiac|arena|clasica|nylon|classical|acoustic/i.test(`${model} ${shape}`)) {
      return { guitarType: "acoustic", acousticSubtype: inferAcousticSubtype(g), rule: "godin-acoustic" };
    }
    // 5th Avenue(archtop electric), Session, Stadium, Artisan, Radiator, Redline
    return { guitarType: "electric", rule: "godin-electric" };
  }

  if (brand === "Cort") {
    if (pu.toLowerCase() === "acoustic" || /earth|ad810|dreadnought|concert/i.test(`${model} ${shape}`)) {
      return { guitarType: "acoustic", acousticSubtype: inferAcousticSubtype(g), rule: "cort-acoustic" };
    }
    return { guitarType: "electric", rule: "cort-electric" };
  }

  if (brand === "Yamaha") {
    if (/pacifica|pac\d|revstar|sg\d|sa\d/i.test(model)) {
      return { guitarType: "electric", rule: "yamaha-electric" };
    }
    if (/fg\d|fs\d|fsx|csf|apx|slg|silent|acoustic|western|concert|parlor/i.test(`${model} ${shape}`)) {
      return { guitarType: "acoustic", acousticSubtype: inferAcousticSubtype(g), rule: "yamaha-acoustic" };
    }
  }

  if (brand === "Guild") {
    if (/starfire|polara|surfliner|jetstar|t-bird|s-100/i.test(model) || /hollow body/i.test(shape)) {
      return { guitarType: "electric", rule: "guild-electric" };
    }
    return { guitarType: "acoustic", acousticSubtype: inferAcousticSubtype(g), rule: "guild-acoustic" };
  }

  if (brand === "Rickenbacker") {
    // 700/730/760J는 오버라이드에서 어쿠스틱 처리됨; 나머지 1996/325/330/350/360/381/660은 모두 일렉
    return { guitarType: "electric", rule: "rickenbacker-electric" };
  }

  if (brand === "HEX") {
    if (/^(?:e\d|n\d|ns\d|nt\d)/i.test(model) || /stratocaster/i.test(shape)) {
      return { guitarType: "electric", rule: "hex-electric" };
    }
    return { guitarType: "acoustic", acousticSubtype: inferAcousticSubtype(g), rule: "hex-acoustic" };
  }

  if (PURE_ELECTRIC_BRANDS.has(brand)) {
    return { guitarType: "electric", rule: "pure-electric-brand" };
  }
  if (PURE_ACOUSTIC_BRANDS.has(brand)) {
    return { guitarType: "acoustic", acousticSubtype: inferAcousticSubtype(g), rule: "pure-acoustic-brand" };
  }

  throw new Error(`분류 규칙 미정의 항목 발견: id=${g.id}, brand=${brand}, model=${model}`);
}

/**
 * guitarType / acousticSubtype 키를 model 바로 다음에 깔끔하게 배치한다.
 */
function applyFields(rec, result) {
  const out = {};
  let inserted = false;
  for (const [k, v] of Object.entries(rec)) {
    if (k === "guitarType" || k === "acousticSubtype") continue;
    out[k] = v;
    if (k === "model") {
      if (!result.unconfirmable) {
        out.guitarType = result.guitarType;
        if (result.guitarType === "acoustic" && result.acousticSubtype) {
          out.acousticSubtype = result.acousticSubtype;
        }
      }
      inserted = true;
    }
  }
  if (!inserted && !result.unconfirmable) {
    out.guitarType = result.guitarType;
    if (result.guitarType === "acoustic" && result.acousticSubtype) {
      out.acousticSubtype = result.acousticSubtype;
    }
  }
  return out;
}

function main() {
  const gt = require("../frontend/js/guitar-type.js");

  const stats = {
    total: 0,
    electric: 0,
    acoustic: 0,
    unconfirmable: 0,
    subtypes: { steel: 0, classical: 0, electro: 0 },
    byFile: {},
    diffVsHeuristic: { total: 0, transitions: {} },
  };
  const unconfirmableList = [];
  const diffs = [];

  for (const f of FILES) {
    const p = path.join(DATA_DIR, f);
    const arr = JSON.parse(fs.readFileSync(p, "utf8"));
    const fStat = { total: arr.length, electric: 0, acoustic: 0, unconfirmable: 0 };
    const updated = [];

    for (const rec of arr) {
      // 기존 휴리스틱 결과(필드 제거 상태)와 비교
      const stripped = { ...rec };
      delete stripped.guitarType;
      delete stripped.acousticSubtype;
      const oldType = gt.typeOf(stripped);

      const res = classify(rec);
      const next = applyFields(rec, res);
      updated.push(next);

      stats.total++;
      if (res.unconfirmable) {
        stats.unconfirmable++;
        fStat.unconfirmable++;
        unconfirmableList.push({ id: rec.id, brand: rec.brand, model: rec.model, reason: res.reason });
      } else if (res.guitarType === "electric") {
        stats.electric++;
        fStat.electric++;
      } else {
        stats.acoustic++;
        fStat.acoustic++;
        stats.subtypes[res.acousticSubtype]++;
      }

      const newType = res.unconfirmable ? "unknown" : res.guitarType;
      if (oldType !== newType) {
        stats.diffVsHeuristic.total++;
        const tr = `${oldType}->${newType}`;
        stats.diffVsHeuristic.transitions[tr] = (stats.diffVsHeuristic.transitions[tr] || 0) + 1;
        diffs.push({ tr, id: rec.id, brand: rec.brand, model: rec.model, rule: res.rule || "unconfirmable" });
      }
    }

    stats.byFile[f] = fStat;
    if (!DRY_RUN) {
      fs.writeFileSync(p, JSON.stringify(updated, null, 1) + "\n", "utf8");
    }
  }

  console.log(JSON.stringify({ dryRun: DRY_RUN, stats }, null, 2));

  if (VERBOSE) {
    console.log("\n=== Unconfirmable (" + unconfirmableList.length + ") ===");
    for (const u of unconfirmableList) console.log(`  ${u.id} | ${u.brand} | ${u.model} | ${u.reason}`);

    console.log("\n=== Reclassified electric<->acoustic (" + diffs.filter((d) => !d.tr.startsWith("unknown")).length + ") ===");
    for (const d of diffs.filter((d) => !d.tr.startsWith("unknown"))) {
      console.log(`  [${d.tr}] ${d.id} | ${d.brand} | ${d.model} (${d.rule})`);
    }
  }
}

main();
