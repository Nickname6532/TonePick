#!/usr/bin/env node
/**
 * TonePick 1차 배치 도면 추출 오케스트레이터.
 * 다양한 브랜드·일렉/어쿠스틱·3종 헤드스톡 타입(6-in-line-stepped / 3+3-angled / 6-in-line-angled)
 * 후보 풀을 라운드 로빈으로 구성해 scripts/extract_blueprint_cv_vlm.py 를 실행한다.
 *
 * 사용:
 *   node scripts/run_blueprint_batch.js [--target 22] [--max-attempts 60] [--model qwen2.5vl:7b] [--write]
 */
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const ROOT = path.join(__dirname, "..");
const DATA = path.join(ROOT, "backend", "data");
const DEFAULT_PYTHON = "/Users/BDH/orca/.venv-tonepick-cv/bin/python";

function parseArgs(argv) {
  const opts = {
    target: 22,
    maxAttempts: 65,
    model: "qwen2.5vl:7b",
    python: fs.existsSync(DEFAULT_PYTHON) ? DEFAULT_PYTHON : "python3",
    previewDir: "/tmp/tonepick_bp_previews",
    skipReport: "/tmp/tonepick_bp_batch_skip.json",
    write: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--target" && argv[i + 1]) opts.target = Number(argv[++i]);
    else if (a === "--max-attempts" && argv[i + 1]) opts.maxAttempts = Number(argv[++i]);
    else if (a === "--model" && argv[i + 1]) opts.model = argv[++i];
    else if (a === "--python" && argv[i + 1]) opts.python = argv[++i];
    else if (a === "--preview-dir" && argv[i + 1]) opts.previewDir = argv[++i];
    else if (a === "--skip-report" && argv[i + 1]) opts.skipReport = argv[++i];
    else if (a === "--write") opts.write = true;
  }
  return opts;
}

function norm(s) {
  return String(s || "").toLowerCase().replace(/[^a-z0-9가-힣]+/g, "");
}

function loadCatalog() {
  const ordered = ["guitars.json"];
  const official = fs
    .readdirSync(DATA)
    .filter((f) => /^guitars\.official.*\.json$/.test(f))
    .sort();
  ordered.push(...official);

  const byId = new Map();
  const byKey = new Map();
  for (const f of ordered) {
    const arr = JSON.parse(fs.readFileSync(path.join(DATA, f), "utf8"));
    for (const r of arr) {
      if (!r || !r.id || !r.imageUrl || !r.imageUrl.startsWith("https://")) continue;
      const k = norm(r.brand) + "|" + norm(r.model);
      if (!byKey.has(k)) {
        byKey.set(k, r);
        byId.set(r.id, r);
      }
    }
  }
  return { byId, all: [...byId.values()] };
}

function buildBalancedCandidateIds() {
  const existing = JSON.parse(fs.readFileSync(path.join(DATA, "blueprints.official.json"), "utf8"));
  const existingIds = new Set(existing.map((e) => e.guitarId));
  const existingKeys = new Set(existing.map((e) => norm(e.brand) + "|" + norm(e.model)));
  const { byId, all } = loadCatalog();

  // Priority curated pool interleaved across all 4 categories:
  // (A) 6-in-line-stepped electric, (B) 3+3-angled electric, (C) 6-in-line-angled electric, (D) acoustic 3+3-angled
  const priorityIds = [
    // Round 1
    "sire-s7-hss",
    "prs-se-custom24-quilt",
    "lineup-jackson-american-series-rhoads-rr24",
    "lineup-martin-0-17",
    // Round 2
    "yamaha-pacifica-612viifm",
    "yamaha-revstar-rss20",
    "lineup-esp-e-ii-horizon-fr-ii",
    "lineup-guild-d-120",
    // Round 3
    "suhr-classic-s-antique",
    "esp-ltd-ec1000-fluence",
    "charvel-dk24-hss",
    "lineup-orangewood-austen-retro",
    // Round 4
    "sire-t7-newgen",
    "gretsch-g5420t-electromatic",
    "jackson-js32-dinky",
    "exp-cordoba-c3m",
    // Round 5
    "prs-se-silver-sky",
    "gibson-es335-cherry",
    "schecter-hellraiser-c1",
    "exp-furch-blue-cm-a",
    // Round 6
    "hex-e300-gbg",
    "epiphone-dg335-pelham",
    "lineup-ltd-alexi-arrowhead-se",
    "lineup-lowden-32-se-stage-edition",
    // Round 7
    "cort-g300-pro",
    "fgn-nlc10rmp",
    "lineup-charvel-charvel-pro-mod-dk24-hh-2pt-eb",
    "lineup-taylor-110ce",
    // Round 8
    "fgn-nte210rah",
    "lineup-esp-e-ii-eclipse",
    "jackson-js32-king-v",
    "lineup-guild-d-120ce",
    // Round 9
    "exp-bacchus-bjm-1-rsm-r-lx",
    "exp-rickenbacker-model-1996-afg-amber-fireglo",
    "lineup-ibanez-a528",
    "lineup-martin-0-x2e",
    // Round 10
    "lineup-danelectro-57-guitar",
    "exp-aria-pro-ii-212-mk2-bowery",
    "musicman-majesty",
    "lineup-orangewood-austen-retro-live",
    // Round 11
    "exp-sigma-ata-100e",
    "lineup-taylor-112ce",
    "lineup-lowden-35-series-ancient-bog-oak",
    "exp-harley-benton-cld-65ae-nt",
  ];

  const picked = [];
  const pickedSet = new Set();

  const tryAdd = (r) => {
    if (!r || !r.id) return false;
    if (existingIds.has(r.id) || pickedSet.has(r.id)) return false;
    const k = norm(r.brand) + "|" + norm(r.model);
    if (existingKeys.has(k)) return false;
    picked.push(r.id);
    pickedSet.add(r.id);
    return true;
  };

  for (const id of priorityIds) {
    if (byId.has(id)) tryAdd(byId.get(id));
  }

  // Supplement with round-robin from clean official PNG/JPG brands (Ibanez RG/S, Fender, Martin, Guild, ESP, Cordoba, Orangewood)
  const extraBrands = ["Ibanez", "Fender", "ESP", "LTD", "Jackson", "Martin", "Guild", "Orangewood", "Cordoba", "Furch", "Lowden", "Bacchus", "Danelectro", "Gibson", "Epiphone"];
  const byBrand = new Map(extraBrands.map((b) => [b, []]));
  for (const r of all) {
    if (byBrand.has(r.brand) && !pickedSet.has(r.id) && !existingIds.has(r.id)) {
      // Skip obvious 7/8/12-string or lefty
      const txt = `${r.model || ""} ${r.bodyShape || ""}`.toLowerCase();
      if (/\b(7|8|12)[\s-]?string|left|lh|bass|baritone|headless\b/.test(txt)) continue;
      byBrand.get(r.brand).push(r);
    }
  }
  for (let round = 0; round < 3; round++) {
    for (const b of extraBrands) {
      const list = byBrand.get(b);
      if (list && list[round]) tryAdd(list[round]);
    }
  }

  return picked;
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const ids = buildBalancedCandidateIds();
  const idsFile = "/tmp/tonepick_bp_candidate_ids.json";
  fs.writeFileSync(idsFile, JSON.stringify(ids, null, 2), "utf8");
  console.log(`Prepared ${ids.length} diverse candidate IDs -> ${idsFile}`);

  const pyArgs = [
    path.join(ROOT, "scripts", "extract_blueprint_cv_vlm.py"),
    "--ids-file",
    idsFile,
    "--target-count",
    String(opts.target),
    "--max-attempts",
    String(opts.maxAttempts),
    "--model",
    opts.model,
    "--preview-dir",
    opts.previewDir,
    "--skip-report",
    opts.skipReport,
  ];
  if (opts.write) pyArgs.push("--write");

  const res = spawnSync(opts.python, pyArgs, {
    cwd: ROOT,
    stdio: "inherit",
    env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" },
  });
  if (res.status !== 0) {
    process.exit(res.status || 1);
  }
}

main();
