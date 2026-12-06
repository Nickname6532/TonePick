package tonepick;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.nio.file.StandardOpenOption;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/**
 * 파일 기반 저장소.
 *  - guitars.json          : 읽기 전용 기본 카탈로그(JSON 배열)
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

    /** 나무위키 기반 원본 + 정정(overrides) + 시장 조사로 추가된 제조사(extra) */
    @SuppressWarnings("unchecked")
    synchronized String manufacturersJson() throws IOException {
        List<Object> base = Json.parseArray(read("manufacturers.json", "[]"));
        Map<String, Object> overrides = Json.parseObject(read("manufacturers.overrides.json", "{}"));
        List<Object> out = new ArrayList<>();
        for (Object o : base) {
            if (o instanceof Map) {
                Map<String, Object> m = (Map<String, Object>) o;
                Object patch = overrides.get(str(m.get("id")));
                if (patch instanceof Map) m.putAll((Map<String, Object>) patch);
            }
            out.add(o);
        }
        out.addAll(Json.parseArray(read("manufacturers.extra.json", "[]")));
        return Json.write(out);
    }

    synchronized List<Object> guitars(String brandFilter) throws IOException {
        List<Object> all = new ArrayList<>(Json.parseArray(read("guitars.json", "[]")));
        all.addAll(Json.parseArray(read("guitars.catalog.json", "[]")));
        try (var files = Files.list(dir)) {
            for (Path f : (Iterable<Path>) files.filter(x -> x.getFileName().toString().matches("guitars\\.official.*\\.json")).sorted()::iterator) {
                all.addAll(Json.parseArray(Files.readString(f, StandardCharsets.UTF_8)));
            }
        }
        all.addAll(lines("guitars.user.jsonl"));
        all = dedupe(all);
        if (brandFilter == null || brandFilter.isBlank()) return all;
        String b = brandFilter.trim().toLowerCase();
        List<Object> out = new ArrayList<>();
        for (Object o : all) {
            if (o instanceof Map && String.valueOf(((Map<?, ?>) o).get("brand")).toLowerCase().equals(b)) out.add(o);
        }
        return out;
    }

    /** 같은 브랜드+모델은 데이터 품질이 높은 레코드(검증 등록 > 공식 확인 > 검증 전 목록) 하나만 남긴다. */
    private static List<Object> dedupe(List<Object> all) {
        java.util.LinkedHashMap<String, Map<String, Object>> best = new java.util.LinkedHashMap<>();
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

    private static int rank(Map<String, Object> m) {
        String st = str(m.get("dataStatus"));
        if (st.isEmpty()) return 0;          // 기존 검증 등록
        if (st.equals("official")) return 1; // 공식 사이트 확인
        return 2;                            // 검증 전 목록
    }

    private static String norm(String s) {
        return s.toLowerCase().replaceAll("[^a-z0-9가-힣]+", "");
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
        Files.move(tmp, dir.resolve(name), StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
    }
}
