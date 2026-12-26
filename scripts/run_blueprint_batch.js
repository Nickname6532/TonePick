#!/usr/bin/env node
/**
 * TonePick 배치 도면 추출 오케스트레이터.
 * 아직 blueprints.official.json에 없는 전체 카탈로그 후보에서
 * 다양한 브랜드·일렉/어쿠스틱·3종 헤드스톡 타입(6-in-line-stepped / 3+3-angled / 6-in-line-angled)이
 * 브랜드 편중 없이 골고루 교차되도록 라운드 로빈 편성해 scripts/extract_blueprint_cv_vlm.py 를 실행한다.
 *
 * 사용:
 *   node scripts/run_blueprint_batch.js [--target 48] [--max-attempts 140] [--model qwen2.5vl:7b] [--write]
 */
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const ROOT = path.join(__dirname, "..");
const DATA = path.join(ROOT, "backend", "data");
const DEFAULT_VENV_PYTHON = "/Users/BDH/orca/.venv-tonepick-cv/bin/python";

function resolvePythonExecutable(cliPython) {
  if (cliPython) {
    return { bin: cliPython, source: "cli(--python)" };
  }
  const envPy = (process.env.TONEPICK_CV_PYTHON || "").trim();
  if (envPy) {
    if (fs.existsSync(envPy)) {
      return { bin: envPy, source: "env(TONEPICK_CV_PYTHON)" };
    }
    console.warn(`[warn] TONEPICK_CV_PYTHON=${envPy} not found; falling back to auto-detection.`);
  }
  if (fs.existsSync(DEFAULT_VENV_PYTHON)) {
    return { bin: DEFAULT_VENV_PYTHON, source: "auto-venv" };
  }
  return { bin: "python3", source: "fallback(python3)" };
}

function parseArgs(argv) {
  const opts = {
    target: 22,
    maxAttempts: 65,
    model: "qwen2.5vl:7b",
    pythonCli: "",
    previewDir: "/tmp/tonepick_bp_previews",
    skipReport: "/tmp/tonepick_bp_batch_skip.json",
    write: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--help" || a === "-h") opts.help = true;
    else if (a === "--target" && argv[i + 1]) opts.target = Number(argv[++i]);
    else if (a === "--max-attempts" && argv[i + 1]) opts.maxAttempts = Number(argv[++i]);
    else if (a === "--model" && argv[i + 1]) opts.model = argv[++i];
    else if (a === "--python" && argv[i + 1]) opts.pythonCli = argv[++i];
    else if (a === "--preview-dir" && argv[i + 1]) opts.previewDir = argv[++i];
    else if (a === "--skip-report" && argv[i + 1]) opts.skipReport = argv[++i];
    else if (a === "--write") opts.write = true;
  }
  return opts;
}

function norm(s) {
  return String(s || "").toLowerCase().replace(/[^a-z0-9가-힣]+/g, "");
}

function dataRank(rec) {
  const st = String(rec.dataStatus || "");
  if (st === "") return 0;
  if (st === "official") return 1;
  return 2;
}

function loadCatalog() {
  const ordered = ["guitars.json"];
  const official = fs
    .readdirSync(DATA)
    .filter((f) => /^guitars\.official.*\.json$/.test(f))
    .sort();
  ordered.push(...official);
  if (fs.existsSync(path.join(DATA, "guitars.catalog.json"))) {
    ordered.push("guitars.catalog.json");
  }

  const byKey = new Map();
  for (const f of ordered) {
    const arr = JSON.parse(fs.readFileSync(path.join(DATA, f), "utf8"));
    for (const r of arr) {
      if (!r || !r.id) continue;
      const k = norm(r.brand) + "|" + norm(r.model);
      const cur = byKey.get(k);
      if (!cur || dataRank(r) < dataRank(cur)) {
        byKey.set(k, r);
      }
    }
  }
  const all = [...byKey.values()].filter((r) => r.imageUrl && r.imageUrl.startsWith("https://"));
  const byId = new Map(all.map((r) => [r.id, r]));
  return { byId, all };
}

function isUnsupportedCandidate(r) {
  const txt = `${r.brand || ""} ${r.model || ""} ${r.bodyShape || ""}`.toLowerCase();
  if (/\b(left[\s\-]?handed|lefty|lh|왼손)\b/.test(txt)) return true;
  if (/\b(7[\s\-]?string|8[\s\-]?string|9[\s\-]?string|12[\s\-]?string|baritone|bass|ukulele|mandolin|banjo)\b/.test(txt)) {
    return true;
  }
  if (/\b(headless|boden|strandberg|multiscale|multi-scale|fanned)\b/.test(txt)) return true;
  const img = String(r.imageUrl || "").toLowerCase();
  if (/(_back_|_rl\.|back-view|side-new)/.test(img)) return true;
  return false;
}

function classifyBucket(r) {
  const gtype = String(r.guitarType || "electric").toLowerCase();
  if (gtype === "acoustic") return "acoustic_3x3";

  const bm = `${r.brand || ""} ${r.model || ""} ${r.bodyShape || ""}`.toLowerCase();
  if (
    /\b(jackson|esp|ltd|e-ii|edwards|grassroots|ibanez rg|ibanez s|ibanez jem|ibanez rga|ibanez rgd|schecter|kramer|b\.?c\.?\s*rich|dean|killer|ormsby|solar)\b/.test(
      bm
    )
  ) {
    if (/\b(ec-?1000|eclipse|les paul|single cut)\b/.test(bm)) {
      return "electric_3x3";
    }
    return "electric_angled";
  }
  if (
    /\b(gibson|epiphone|prs|revstar|gretsch|rickenbacker|eastwood|danelectro|godin|aria pro ii|manson|les paul|es-?335|sg|hollow|semi-hollow|single cut|nlc|cr\d)\b/.test(
      bm
    )
  ) {
    if (/\b(silver sky)\b/.test(bm)) return "electric_stepped";
    return "electric_3x3";
  }
  if (
    /\b(fender|squier|suhr|sire|pacifica|g&l|cort g|hex e|fgn nte|bacchus|tom anderson|charvel|music man|strat|tele|jazzmaster|jaguar|mustang)\b/.test(
      bm
    )
  ) {
    return "electric_stepped";
  }
  return "electric_3x3";
}

function roundRobinByBrand(items, existingBrandCounts) {
  const byBrand = new Map();
  for (const r of items) {
    const b = String(r.brand || "Unknown");
    if (!byBrand.has(b)) byBrand.set(b, []);
    byBrand.get(b).push(r);
  }
  // Spread models within each brand across bodyShape / name diversity
  for (const [b, list] of byBrand.entries()) {
    list.sort((a, c) => {
      const sa = `${a.bodyShape || ""}|${a.model || ""}`;
      const sc = `${c.bodyShape || ""}|${c.model || ""}`;
      return sa.localeCompare(sc);
    });
    // Reorder list by bodyShape round-robin so a single brand shows diverse shapes first
    const byShape = new Map();
    for (const r of list) {
      const sh = norm(r.bodyShape || "default") || "default";
      if (!byShape.has(sh)) byShape.set(sh, []);
      byShape.get(sh).push(r);
    }
    const shapeLists = [...byShape.values()];
    const spread = [];
    let idx = 0;
    let added = true;
    while (added) {
      added = false;
      for (const sl of shapeLists) {
        if (idx < sl.length) {
          spread.push(sl[idx]);
          added = true;
        }
      }
      idx++;
    }
    byBrand.set(b, spread);
  }

  // Brands with fewer existing blueprints come first to maximize brand diversity
  const brands = [...byBrand.keys()].sort((a, b) => {
    const ca = existingBrandCounts.get(a) || 0;
    const cb = existingBrandCounts.get(b) || 0;
    if (ca !== cb) return ca - cb;
    return byBrand.get(b).length - byBrand.get(a).length;
  });

  const out = [];
  let round = 0;
  let more = true;
  while (more) {
    more = false;
    for (const b of brands) {
      const list = byBrand.get(b);
      if (round < list.length) {
        out.push(list[round]);
        more = true;
      }
    }
    round++;
  }
  return out;
}

function buildBalancedCandidateIds() {
  const existing = JSON.parse(fs.readFileSync(path.join(DATA, "blueprints.official.json"), "utf8"));
  const existingIds = new Set(existing.map((e) => e.guitarId));
  const existingKeys = new Set(existing.map((e) => norm(e.brand) + "|" + norm(e.model)));
  const existingBrandCounts = new Map();
  for (const e of existing) {
    existingBrandCounts.set(e.brand, (existingBrandCounts.get(e.brand) || 0) + 1);
  }

  const { all } = loadCatalog();
  const buckets = {
    electric_stepped: [],
    electric_3x3: [],
    electric_angled: [],
    acoustic_3x3: [],
  };

  for (const r of all) {
    if (existingIds.has(r.id)) continue;
    const k = norm(r.brand) + "|" + norm(r.model);
    if (existingKeys.has(k)) continue;
    if (isUnsupportedCandidate(r)) continue;
    const bucket = classifyBucket(r);
    buckets[bucket].push(r);
  }

  const orderedBuckets = {
    electric_stepped: roundRobinByBrand(buckets.electric_stepped, existingBrandCounts),
    electric_3x3: roundRobinByBrand(buckets.electric_3x3, existingBrandCounts),
    electric_angled: roundRobinByBrand(buckets.electric_angled, existingBrandCounts),
    acoustic_3x3: roundRobinByBrand(buckets.acoustic_3x3, existingBrandCounts),
  };

  const bucketNames = ["electric_stepped", "electric_3x3", "electric_angled", "acoustic_3x3"];
  const picked = [];
  const pickedSet = new Set();
  const idxMap = Object.fromEntries(bucketNames.map((n) => [n, 0]));
  let added = true;
  while (added) {
    added = false;
    for (const name of bucketNames) {
      const list = orderedBuckets[name];
      while (idxMap[name] < list.length && pickedSet.has(list[idxMap[name]].id)) {
        idxMap[name]++;
      }
      if (idxMap[name] < list.length) {
        const rec = list[idxMap[name]++];
        picked.push(rec.id);
        pickedSet.add(rec.id);
        added = true;
      }
    }
  }

  const stats = Object.fromEntries(bucketNames.map((n) => [n, orderedBuckets[n].length]));
  return { ids: picked, stats };
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    console.log(
      "Usage: node scripts/run_blueprint_batch.js [--target N] [--max-attempts N] [--model NAME] [--python PATH] [--preview-dir DIR] [--skip-report PATH] [--write]"
    );
    return;
  }

  const pyInfo = resolvePythonExecutable(opts.pythonCli);
  console.log(`Using Python interpreter: ${pyInfo.bin} (source: ${pyInfo.source})`);

  const { ids, stats } = buildBalancedCandidateIds();
  const idsFile = "/tmp/tonepick_bp_candidate_ids.json";
  fs.writeFileSync(idsFile, JSON.stringify(ids, null, 2), "utf8");
  console.log(`Prepared ${ids.length} diverse candidate IDs -> ${idsFile}`);
  console.log(`Candidate buckets: ${JSON.stringify(stats)}`);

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

  const res = spawnSync(pyInfo.bin, pyArgs, {
    cwd: ROOT,
    stdio: "inherit",
    env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" },
  });
  if (res.status !== 0) {
    process.exit(res.status || 1);
  }
}

main();
