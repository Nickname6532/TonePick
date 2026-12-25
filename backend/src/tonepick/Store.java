package tonepick;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.AtomicMoveNotSupportedException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.nio.file.StandardOpenOption;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/**
 * 파일 기반 저장소.
 *  - guitars.json          : 읽기 전용 기본 카탈로그(JSON 배열)
 *  - guitars.catalog.json  : 미검증 색인(JSON 배열)
 *  - guitars.official.*.json : 제조사별 공식 확인 라인업(JSON 배열)
 *  - reviews.*.json        : 분리된 모델별 구조화 리뷰/평가 데이터(JSON 배열)
 *  - blueprints.official.json : 분리된 모델별 정밀 도면·3D 명세(JSON 배열)
 *  - manufacturers.json    : 읽기 전용 제조사 목록(JSON 배열)
 *  - guitars.user.jsonl    : 어드민이 추가한 기타(한 줄 = 한 레코드)
 *  - requests.jsonl        : 기타 추가 요청(한 줄 = 한 레코드)
 */
final class Store {
    private final Path dir;

    Store(Path dir) throws IOException {
        this.dir = dir;
        Files.createDirectories(dir);
    }

    /** 나무위키 기반 원본 + 정정(overrides) + 시장 조사로 추가된 제조사(extra) + 커버리지 통계 */
    synchronized String manufacturersJson() throws IOException {
        return Json.write(manufacturers());
    }

    synchronized int manufacturerCount() throws IOException {
        return loadManufacturersRaw().size();
    }

    @SuppressWarnings("unchecked")
    synchronized List<Object> manufacturers() throws IOException {
        List<Object> raw = loadManufacturersRaw();
        List<Object> allGuitars = guitars(null);

        // int[4]: [modelCount, officialCount, pricedCount, reviewedCount]
        Map<String, int[]> brandStats = new LinkedHashMap<>();
        for (Object go : allGuitars) {
            if (!(go instanceof Map)) continue;
            Map<String, Object> g = (Map<String, Object>) go;
            String bn = norm(str(g.get("brand")));
            if (bn.isEmpty()) continue;
            int[] c = brandStats.computeIfAbsent(bn, k -> new int[4]);
            c[0]++;
            if (isOfficial(g)) c[1]++;
            if (hasPrice(g)) c[2]++;
            if (hasReview(g)) c[3]++;
        }

        List<Object> out = new ArrayList<>(raw.size());
        for (Object o : raw) {
            if (!(o instanceof Map)) {
                out.add(o);
                continue;
            }
            Map<String, Object> m = deepCopyMap((Map<String, Object>) o);
            Set<String> keys = new LinkedHashSet<>();
            addNormKey(keys, m.get("id"));
            addNormKey(keys, m.get("nameEn"));
            addNormKey(keys, m.get("nameKo"));

            int modelCount = 0;
            int officialCount = 0;
            int pricedCount = 0;
            int reviewedCount = 0;
            for (String key : keys) {
                int[] c = brandStats.get(key);
                if (c != null) {
                    modelCount += c[0];
                    officialCount += c[1];
                    pricedCount += c[2];
                    reviewedCount += c[3];
                }
            }

            Map<String, Object> stats = new LinkedHashMap<>();
            stats.put("modelCount", modelCount);
            stats.put("officialCount", officialCount);
            stats.put("pricedCount", pricedCount);
            stats.put("reviewedCount", reviewedCount);
            m.put("stats", stats);
            out.add(m);
        }
        return out;
    }

    @SuppressWarnings("unchecked")
    private List<Object> loadManufacturersRaw() throws IOException {
        List<Object> base = Json.parseArray(read("manufacturers.json", "[]"));
        Map<String, Object> overrides = Json.parseObject(read("manufacturers.overrides.json", "{}"));
        List<Object> out = new ArrayList<>();
        for (Object o : base) {
            if (o instanceof Map) {
                Map<String, Object> m = deepCopyMap((Map<String, Object>) o);
                Object patch = overrides.get(str(m.get("id")));
                if (patch instanceof Map) {
                    for (Map.Entry<String, Object> e : ((Map<String, Object>) patch).entrySet()) {
                        m.put(e.getKey(), deepCopy(e.getValue()));
                    }
                }
                out.add(m);
            } else {
                out.add(o);
            }
        }
        for (Object o : Json.parseArray(read("manufacturers.extra.json", "[]"))) {
            if (o instanceof Map) out.add(deepCopyMap((Map<String, Object>) o));
            else out.add(o);
        }
        return out;
    }

    synchronized List<Object> guitars(String brandFilter) throws IOException {
        List<Object> all = new ArrayList<>(Json.parseArray(read("guitars.json", "[]")));
        all.addAll(Json.parseArray(read("guitars.catalog.json", "[]")));
        List<Path> officialFiles;
        try (var files = Files.list(dir)) {
            officialFiles = files
                    .filter(Files::isRegularFile)
                    .filter(x -> x.getFileName().toString().matches("guitars\\.official.*\\.json"))
                    .sorted(Comparator.comparing(p -> p.getFileName().toString()))
                    .toList();
        }
        for (Path f : officialFiles) {
            all.addAll(Json.parseArray(Files.readString(f, StandardCharsets.UTF_8)));
        }
        all.addAll(lines("guitars.user.jsonl"));
        all = dedupe(all);
        all = mergeReviews(all);
        all = mergeBlueprints(all);
        if (brandFilter == null || brandFilter.isBlank()) return all;
        String b = brandFilter.trim().toLowerCase(Locale.ROOT);
        List<Object> out = new ArrayList<>();
        for (Object o : all) {
            if (o instanceof Map && str(((Map<?, ?>) o).get("brand")).trim().toLowerCase(Locale.ROOT).equals(b)) {
                out.add(o);
            }
        }
        return out;
    }

    /** 같은 브랜드+모델은 데이터 품질이 높은 레코드(검증 등록 > 공식 확인 > 검증 전 목록) 하나만 남긴다. */
    private static List<Object> dedupe(List<Object> all) {
        LinkedHashMap<String, Map<String, Object>> best = new LinkedHashMap<>();
        List<Object> passthrough = new ArrayList<>();
        for (Object o : all) {
            if (!(o instanceof Map)) { passthrough.add(o); continue; }
            @SuppressWarnings("unchecked")
            Map<String, Object> m = (Map<String, Object>) o;
            String key = norm(str(m.get("brand"))) + "|" + norm(str(m.get("model")));
            Map<String, Object> cur = best.get(key);
            if (cur == null || rank(m) < rank(cur)) best.put(key, m);
        }
        List<Object> out = new ArrayList<>(best.values());
        out.addAll(passthrough);
        return out;
    }

    /**
     * dir 내 reviews.*\.json 파일을 이름순으로 읽어 기타 레코드에 병합한다.
     *  - 1순위: guitarId 일치
     *  - 2순위: norm(brand) + "|" + norm(model) 일치
     */
    @SuppressWarnings("unchecked")
    private List<Object> mergeReviews(List<Object> guitars) throws IOException {
        List<Map<String, Object>> reviewEntries = loadReviewEntries();
        Map<String, List<Map<String, Object>>> byId = new LinkedHashMap<>();
        Map<String, List<Map<String, Object>>> byBrandModel = new LinkedHashMap<>();

        for (Map<String, Object> entry : reviewEntries) {
            String gid = str(entry.get("guitarId")).trim();
            if (!gid.isEmpty()) {
                byId.computeIfAbsent(gid, k -> new ArrayList<>()).add(entry);
            }
            String bn = norm(str(entry.get("brand")));
            String mn = norm(str(entry.get("model")));
            if (!bn.isEmpty() && !mn.isEmpty()) {
                byBrandModel.computeIfAbsent(bn + "|" + mn, k -> new ArrayList<>()).add(entry);
            }
        }

        List<Object> out = new ArrayList<>(guitars.size());
        for (Object o : guitars) {
            if (!(o instanceof Map)) {
                out.add(o);
                continue;
            }
            Map<String, Object> g = deepCopyMap((Map<String, Object>) o);
            String gid = str(g.get("id")).trim();
            List<Map<String, Object>> matched = gid.isEmpty() ? null : byId.get(gid);
            if (matched == null || matched.isEmpty()) {
                String bn = norm(str(g.get("brand")));
                String mn = norm(str(g.get("model")));
                if (!bn.isEmpty() && !mn.isEmpty()) {
                    matched = byBrandModel.get(bn + "|" + mn);
                }
            }
            if (matched != null) {
                for (Map<String, Object> entry : matched) {
                    applyReviewEntry(g, entry);
                }
            }
            backfillAiSummaryFromReviewSummary(g);
            out.add(g);
        }
        return out;
    }

    /**
     * dir 내 blueprints.official(.<suffix>).json 파일을 이름순으로 읽어 기타 레코드에 blueprintSpec을 병합한다.
     *  - 1순위: guitarId 일치
     *  - 2순위: norm(brand) + "|" + norm(model) 일치
     */
    @SuppressWarnings("unchecked")
    private List<Object> mergeBlueprints(List<Object> guitars) throws IOException {
        List<Map<String, Object>> blueprintEntries = loadBlueprintEntries();
        if (blueprintEntries.isEmpty()) {
            return guitars;
        }
        Map<String, Map<String, Object>> byId = new LinkedHashMap<>();
        Map<String, Map<String, Object>> byBrandModel = new LinkedHashMap<>();

        for (Map<String, Object> entry : blueprintEntries) {
            Map<String, Object> spec = (Map<String, Object>) entry.get("blueprintSpec");
            String gid = str(entry.get("guitarId")).trim();
            if (!gid.isEmpty()) {
                byId.put(gid, spec);
            }
            String bn = norm(str(entry.get("brand")));
            String mn = norm(str(entry.get("model")));
            if (!bn.isEmpty() && !mn.isEmpty()) {
                byBrandModel.put(bn + "|" + mn, spec);
            }
        }

        List<Object> out = new ArrayList<>(guitars.size());
        for (Object o : guitars) {
            if (!(o instanceof Map)) {
                out.add(o);
                continue;
            }
            Map<String, Object> g = deepCopyMap((Map<String, Object>) o);
            String gid = str(g.get("id")).trim();
            Map<String, Object> matchedSpec = gid.isEmpty() ? null : byId.get(gid);
            if (matchedSpec == null) {
                String bn = norm(str(g.get("brand")));
                String mn = norm(str(g.get("model")));
                if (!bn.isEmpty() && !mn.isEmpty()) {
                    matchedSpec = byBrandModel.get(bn + "|" + mn);
                }
            }
            if (matchedSpec != null) {
                g.put("blueprintSpec", deepCopy(matchedSpec));
            }
            out.add(g);
        }
        return out;
    }

    @SuppressWarnings("unchecked")
    private List<Map<String, Object>> loadBlueprintEntries() throws IOException {
        List<Map<String, Object>> entries = new ArrayList<>();
        List<Path> files;
        try (var stream = Files.list(dir)) {
            files = stream
                    .filter(Files::isRegularFile)
                    .filter(p -> p.getFileName().toString().matches("blueprints\\.official(?:\\..*)?\\.json"))
                    .sorted(Comparator.comparing(p -> p.getFileName().toString()))
                    .toList();
        }
        for (Path f : files) {
            String content = Files.readString(f, StandardCharsets.UTF_8);
            if (content.isBlank()) continue;
            List<Object> arr;
            try {
                arr = Json.parseArray(content);
            } catch (IllegalArgumentException e) {
                System.err.println("skip malformed blueprint file " + f.getFileName() + ": " + e.getMessage());
                continue;
            }
            int idx = 0;
            for (Object item : arr) {
                if (!(item instanceof Map)) {
                    System.err.println("skip invalid blueprint entry #" + idx + " in " + f.getFileName() + ": not an object");
                    idx++;
                    continue;
                }
                Map<String, Object> entry = (Map<String, Object>) item;
                String gid = str(entry.get("guitarId")).trim();
                String bn = norm(str(entry.get("brand")));
                String mn = norm(str(entry.get("model")));
                if (gid.isEmpty() && (bn.isEmpty() || mn.isEmpty())) {
                    System.err.println("skip invalid blueprint entry #" + idx + " in " + f.getFileName() + ": missing guitarId and brand/model");
                    idx++;
                    continue;
                }
                Object rawSpec = entry.get("blueprintSpec");
                if (!(rawSpec instanceof Map<?, ?> specMap) || specMap.isEmpty()) {
                    System.err.println("skip invalid blueprint entry #" + idx + " in " + f.getFileName() + ": missing or empty blueprintSpec");
                    idx++;
                    continue;
                }
                entries.add(entry);
                idx++;
            }
        }
        return entries;
    }

    @SuppressWarnings("unchecked")
    private List<Map<String, Object>> loadReviewEntries() throws IOException {
        List<Map<String, Object>> entries = new ArrayList<>();
        List<Path> files;
        try (var stream = Files.list(dir)) {
            files = stream
                    .filter(Files::isRegularFile)
                    .filter(p -> p.getFileName().toString().matches("reviews.*\\.json"))
                    .sorted(Comparator.comparing(p -> p.getFileName().toString()))
                    .toList();
        }
        for (Path f : files) {
            String content = Files.readString(f, StandardCharsets.UTF_8);
            if (content.isBlank()) continue;
            List<Object> arr;
            try {
                arr = Json.parseArray(content);
            } catch (IllegalArgumentException e) {
                System.err.println("skip malformed review file " + f.getFileName() + ": " + e.getMessage());
                continue;
            }
            int idx = 0;
            for (Object item : arr) {
                if (!(item instanceof Map)) {
                    System.err.println("skip invalid review entry #" + idx + " in " + f.getFileName() + ": not an object");
                    idx++;
                    continue;
                }
                Map<String, Object> entry = (Map<String, Object>) item;
                String gid = str(entry.get("guitarId")).trim();
                String bn = norm(str(entry.get("brand")));
                String mn = norm(str(entry.get("model")));
                if (gid.isEmpty() && (bn.isEmpty() || mn.isEmpty())) {
                    System.err.println("skip invalid review entry #" + idx + " in " + f.getFileName() + ": missing guitarId and brand/model");
                    idx++;
                    continue;
                }
                entries.add(entry);
                idx++;
            }
        }
        return entries;
    }

    @SuppressWarnings("unchecked")
    private static void applyReviewEntry(Map<String, Object> guitar, Map<String, Object> entry) {
        Object rawEntryReviews = entry.get("reviews");
        if (rawEntryReviews instanceof Map) {
            Map<String, Object> entryReviews = (Map<String, Object>) rawEntryReviews;
            Map<String, Object> mergedReviews = guitar.get("reviews") instanceof Map
                    ? deepCopyMap((Map<String, Object>) guitar.get("reviews"))
                    : new LinkedHashMap<>();

            mergedReviews.put("mule", mergeStringLists(mergedReviews.get("mule"), entryReviews.get("mule")));
            mergedReviews.put("dc", mergeStringLists(mergedReviews.get("dc"), entryReviews.get("dc")));
            mergedReviews.put("global", mergeStringLists(mergedReviews.get("global"), entryReviews.get("global")));
            guitar.put("reviews", mergedReviews);
        }

        Object rawReviewSummary = entry.get("reviewSummary");
        if (rawReviewSummary instanceof Map) {
            guitar.put("reviewSummary", deepCopy(rawReviewSummary));
        }

        Object rawEntryAi = entry.get("aiSummary");
        if (rawEntryAi instanceof Map) {
            Map<String, Object> existingAi = guitar.get("aiSummary") instanceof Map
                    ? deepCopyMap((Map<String, Object>) guitar.get("aiSummary"))
                    : new LinkedHashMap<>();
            if (str(existingAi.get("oneLiner")).trim().isEmpty()) {
                Map<String, Object> entryAi = (Map<String, Object>) rawEntryAi;
                String oneLiner = str(entryAi.get("oneLiner")).trim();
                List<Object> pros = copyNonBlankStrings(entryAi.get("pros"));
                List<Object> cons = copyNonBlankStrings(entryAi.get("cons"));
                String bestFor = str(entryAi.get("bestFor")).trim();
                if (!oneLiner.isEmpty() || !pros.isEmpty() || !cons.isEmpty() || !bestFor.isEmpty()) {
                    if (!oneLiner.isEmpty()) existingAi.put("oneLiner", oneLiner);
                    else existingAi.putIfAbsent("oneLiner", "");
                    if (copyNonBlankStrings(existingAi.get("pros")).isEmpty()) existingAi.put("pros", pros);
                    if (copyNonBlankStrings(existingAi.get("cons")).isEmpty()) existingAi.put("cons", cons);
                    if (str(existingAi.get("bestFor")).trim().isEmpty()) existingAi.put("bestFor", bestFor);
                    guitar.put("aiSummary", existingAi);
                }
            }
        }
    }

    @SuppressWarnings("unchecked")
    private static void backfillAiSummaryFromReviewSummary(Map<String, Object> guitar) {
        Object rawRs = guitar.get("reviewSummary");
        if (!(rawRs instanceof Map)) return;
        Map<String, Object> rs = (Map<String, Object>) rawRs;

        Map<String, Object> ai = guitar.get("aiSummary") instanceof Map
                ? deepCopyMap((Map<String, Object>) guitar.get("aiSummary"))
                : new LinkedHashMap<>();
        if (!str(ai.get("oneLiner")).trim().isEmpty()) return;

        String verdict = str(rs.get("verdict")).trim();
        List<Object> pros = copyNonBlankStrings(rs.get("pros"));
        List<Object> cons = copyNonBlankStrings(rs.get("cons"));
        String bestFor = str(rs.get("bestFor")).trim();
        if (verdict.isEmpty() && pros.isEmpty() && cons.isEmpty() && bestFor.isEmpty()) return;

        ai.put("oneLiner", verdict);
        if (copyNonBlankStrings(ai.get("pros")).isEmpty()) ai.put("pros", pros);
        if (copyNonBlankStrings(ai.get("cons")).isEmpty()) ai.put("cons", cons);
        if (str(ai.get("bestFor")).trim().isEmpty()) ai.put("bestFor", bestFor);
        guitar.put("aiSummary", ai);
    }

    private static List<Object> mergeStringLists(Object existing, Object incoming) {
        LinkedHashSet<String> seen = new LinkedHashSet<>();
        addNonBlankStrings(seen, existing);
        addNonBlankStrings(seen, incoming);
        return new ArrayList<>(seen);
    }

    private static List<Object> copyNonBlankStrings(Object raw) {
        LinkedHashSet<String> seen = new LinkedHashSet<>();
        addNonBlankStrings(seen, raw);
        return new ArrayList<>(seen);
    }

    private static void addNonBlankStrings(Set<String> target, Object raw) {
        if (!(raw instanceof List<?> list)) return;
        for (Object item : list) {
            if (item == null) continue;
            String s = item.toString().trim();
            if (!s.isEmpty()) target.add(s);
        }
    }

    private static boolean isOfficial(Map<String, Object> g) {
        String st = str(g.get("dataStatus")).trim();
        return st.isEmpty() || st.equals("official");
    }

    private static boolean hasPrice(Map<String, Object> g) {
        if (isPositiveNumber(g.get("priceKrw")) || isPositiveNumber(g.get("priceUsd"))) {
            return true;
        }
        Object pf = g.get("priceForeign");
        if (pf == null) return false;
        if (pf instanceof Map<?, ?> pfMap) {
            if (pfMap.isEmpty()) return false;
            if (pfMap.containsKey("amount")) {
                return isPositiveNumber(pfMap.get("amount"));
            }
            return true;
        }
        if (pf instanceof Number) return isPositiveNumber(pf);
        return !str(pf).isBlank();
    }

    private static boolean isPositiveNumber(Object o) {
        if (o instanceof Number n) {
            double d = n.doubleValue();
            return Double.isFinite(d) && d > 0;
        }
        return false;
    }

    private static boolean hasReview(Map<String, Object> g) {
        Object rs = g.get("reviewSummary");
        if (rs instanceof Map<?, ?> rsMap && !rsMap.isEmpty()) {
            return true;
        }
        Object rev = g.get("reviews");
        if (rev instanceof Map<?, ?> revMap) {
            return hasNonEmptyList(revMap.get("mule"))
                    || hasNonEmptyList(revMap.get("dc"))
                    || hasNonEmptyList(revMap.get("global"));
        }
        return false;
    }

    private static boolean hasNonEmptyList(Object o) {
        return o instanceof List<?> list && !list.isEmpty();
    }

    private static void addNormKey(Set<String> keys, Object val) {
        String n = norm(str(val));
        if (!n.isEmpty()) keys.add(n);
    }

    private static Map<String, Object> deepCopyMap(Map<String, Object> src) {
        Map<String, Object> copy = new LinkedHashMap<>(src.size());
        for (Map.Entry<String, Object> e : src.entrySet()) {
            copy.put(e.getKey(), deepCopy(e.getValue()));
        }
        return copy;
    }

    @SuppressWarnings("unchecked")
    private static Object deepCopy(Object v) {
        if (v instanceof Map) {
            return deepCopyMap((Map<String, Object>) v);
        }
        if (v instanceof List<?> list) {
            List<Object> copy = new ArrayList<>(list.size());
            for (Object item : list) {
                copy.add(deepCopy(item));
            }
            return copy;
        }
        return v;
    }

    private static int rank(Map<String, Object> m) {
        String st = str(m.get("dataStatus"));
        if (st.isEmpty()) return 0;          // 기존 검증 등록
        if (st.equals("official")) return 1; // 공식 사이트 확인
        return 2;                            // 검증 전 목록
    }

    private static String norm(String s) {
        return s.toLowerCase(Locale.ROOT).replaceAll("[^a-z0-9가-힣]+", "");
    }

    synchronized void addGuitar(Map<String, Object> g) throws IOException {
        String id = str(g.get("id"));
        for (Object o : guitars(null)) {
            if (o instanceof Map && id.equals(str(((Map<?, ?>) o).get("id")))) {
                throw new IllegalArgumentException("duplicate id: " + id);
            }
        }
        append("guitars.user.jsonl", g);
    }

    String usedMarketJson() throws IOException {
        return read("used_market.json", "{\"models\":[]}");
    }

    synchronized List<Object> requests() throws IOException {
        return lines("requests.jsonl");
    }

    synchronized void addRequest(Map<String, Object> r) throws IOException {
        append("requests.jsonl", r);
    }

    synchronized boolean setRequestStatus(String id, String status) throws IOException {
        List<Object> all = lines("requests.jsonl");
        boolean found = false;
        StringBuilder sb = new StringBuilder();
        for (Object o : all) {
            @SuppressWarnings("unchecked")
            Map<String, Object> m = (Map<String, Object>) o;
            if (id.equals(str(m.get("id")))) {
                m.put("status", status);
                found = true;
            }
            sb.append(Json.write(m)).append('\n');
        }
        if (found) atomicWrite("requests.jsonl", sb.toString());
        return found;
    }

    static String str(Object o) {
        return o == null ? "" : o.toString();
    }

    private String read(String name, String fallback) throws IOException {
        Path p = dir.resolve(name);
        return Files.exists(p) ? Files.readString(p, StandardCharsets.UTF_8) : fallback;
    }

    private List<Object> lines(String name) throws IOException {
        List<Object> out = new ArrayList<>();
        Path p = dir.resolve(name);
        if (!Files.exists(p)) return out;
        for (String line : Files.readAllLines(p, StandardCharsets.UTF_8)) {
            if (line.isBlank()) continue;
            try {
                out.add(Json.parseObject(line));
            } catch (IllegalArgumentException e) {
                System.err.println("skip malformed line in " + name + ": " + e.getMessage());
            }
        }
        return out;
    }

    private void append(String name, Map<String, Object> rec) throws IOException {
        Files.writeString(dir.resolve(name), Json.write(rec) + "\n", StandardCharsets.UTF_8,
                StandardOpenOption.CREATE, StandardOpenOption.APPEND);
    }

    private void atomicWrite(String name, String content) throws IOException {
        Path tmp = dir.resolve(name + ".tmp");
        Files.writeString(tmp, content, StandardCharsets.UTF_8);
        try {
            Files.move(tmp, dir.resolve(name), StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
        } catch (AtomicMoveNotSupportedException e) {
            Files.move(tmp, dir.resolve(name), StandardCopyOption.REPLACE_EXISTING);
        }
    }
}
