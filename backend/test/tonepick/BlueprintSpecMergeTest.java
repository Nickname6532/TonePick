package tonepick;

import com.sun.net.httpserver.HttpServer;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.Comparator;
import java.util.List;
import java.util.Map;

/**
 * Store.java의 blueprints.official.json 병합(blueprintSpec) 및 직렬화 단위/통합 테스트.
 * 실제 backend/data/는 절대 건드리지 않고 임시 디렉터리만 사용한다.
 */
public final class BlueprintSpecMergeTest {
    private static int passed = 0;

    private static final String SAMPLE_GUITARS_JSON = """
            [
              {
                "id": "fender-ampro2-strat",
                "brand": "Fender",
                "model": "American Professional II Stratocaster",
                "guitarType": "electric",
                "priceKrw": 2450000,
                "blueprintUrl": "https://example.com/bp/strat.svg",
                "imageUrl": "https://example.com/img/strat.jpg",
                "reviews": { "mule": ["clean tone"], "dc": ["great neck"], "global": [] }
              },
              {
                "id": "local-lp-50s",
                "brand": "Gibson",
                "model": "Les Paul Standard '50s",
                "guitarType": "electric",
                "priceKrw": 3890000,
                "blueprintUrl": "https://example.com/bp/lp.svg",
                "imageUrl": "https://example.com/img/lp.jpg"
              },
              {
                "id": "prs-se-silver-sky",
                "brand": "PRS",
                "model": "SE Silver Sky",
                "guitarType": "electric",
                "priceKrw": 1150000,
                "blueprintUrl": "https://example.com/bp/prs.svg",
                "imageUrl": "https://example.com/img/prs.jpg"
              }
            ]
            """;

    private static final String SAMPLE_REVIEWS_JSON = """
            [
              {
                "guitarId": "fender-ampro2-strat",
                "brand": "Fender",
                "model": "American Professional II Stratocaster",
                "reviews": { "global": ["versatile modern strat"] },
                "reviewSummary": {
                  "avgRating": 4.8,
                  "ratingScale": 5,
                  "reviewCount": 124,
                  "verdict": "Balanced modern classic",
                  "pros": ["V-Mod II pickups"],
                  "cons": ["Premium price"],
                  "bestFor": "All-round studio and stage"
                }
              }
            ]
            """;

    private static final String FULL_STRAT_BLUEPRINT_ENTRY = """
            {
              "guitarId": "fender-ampro2-strat",
              "brand": "Fender",
              "model": "American Professional II Stratocaster",
              "blueprintSpec": {
                "accuracySource": "official_exact",
                "confidence": 0.98,
                "coordinateSpace": "mm_top_down_v2",
                "dimensionsMm": {
                  "totalLength": 984,
                  "bodyLength": 455,
                  "bodyWidth": 325,
                  "bodyThickness": 44.5,
                  "scaleLength": 648,
                  "nutXMm": 809,
                  "nutWidth": 42.8,
                  "neckWidth12f": 52.4,
                  "frets": 22,
                  "neckJointFret": 17
                },
                "headstockStyle": "6-in-line-stepped",
                "bodyContourSvgPath": "M 0 162.5 L 455 162.5 Z",
                "headstockContourSvgPath": "M 809 140 L 984 140 Z",
                "pickguardSvgPath": "M 120 135 L 330 135 L 330 190 Z",
                "tuners": [
                  { "xMm": 860, "yMm": 134, "side": "top", "diameterMm": 14 }
                ],
                "pickups": [
                  {
                    "slot": "neck",
                    "type": "single",
                    "xMm": 329,
                    "yMm": 162.5,
                    "widthMm": 18,
                    "heightMm": 84,
                    "tiltDeg": 0
                  },
                  {
                    "slot": "bridge",
                    "type": "single",
                    "xMm": 199,
                    "yMm": 162.5,
                    "widthMm": 18,
                    "heightMm": 84,
                    "tiltDeg": 10
                  }
                ],
                "controls": [
                  { "type": "volume", "xMm": 229, "yMm": 235, "diameterMm": 18 },
                  { "type": "switch", "xMm": 254, "yMm": 260, "diameterMm": 12 }
                ],
                "bridge": {
                  "type": "2-point-tremolo",
                  "xMm": 161,
                  "yMm": 162.5,
                  "widthMm": 42,
                  "heightMm": 74
                },
                "sourceUrls": ["https://www.fender.com/en-US/electric-guitars/stratocaster/"]
              }
            }
            """;

    public static void main(String[] args) throws Exception {
        testGuitarIdMatchAndFullSpecPreservation();
        testBrandModelFallbackMatch();
        testGuitarIdPrecedenceOverBrandModel();
        testMissingEmptyAndMalformedBlueprintsSafety();
        testDeepCopyImmutability();
        testHttpSerializationGetGuitarsAndBrandFilter();
        System.out.println("ALL_BLUEPRINT_SPEC_MERGE_TESTS_PASSED (" + passed + " assertions)");
    }

    private static void testGuitarIdMatchAndFullSpecPreservation() throws Exception {
        try (TempData td = TempData.create()) {
            td.write("guitars.json", SAMPLE_GUITARS_JSON);
            td.write("reviews.official.json", SAMPLE_REVIEWS_JSON);
            td.write("blueprints.official.json", "[" + FULL_STRAT_BLUEPRINT_ENTRY + "]");

            Store store = new Store(td.dir);
            List<Object> guitars = store.guitars(null);
            assertEquals(3, guitars.size(), "all 3 guitars loaded");

            Map<String, Object> strat = findById(guitars, "fender-ampro2-strat");
            assertTrue(strat != null, "strat found");
            assertEquals("Fender", strat.get("brand"), "existing brand preserved");
            assertEquals("American Professional II Stratocaster", strat.get("model"), "existing model preserved");
            assertEquals(2450000L, strat.get("priceKrw"), "existing priceKrw preserved");
            assertEquals("https://example.com/bp/strat.svg", strat.get("blueprintUrl"), "existing blueprintUrl preserved");

            Map<String, Object> reviewSummary = asMap(strat.get("reviewSummary"));
            assertTrue(reviewSummary != null, "existing reviewSummary preserved");
            assertEquals(4.8, reviewSummary.get("avgRating"), "reviewSummary.avgRating preserved");
            Map<String, Object> reviews = asMap(strat.get("reviews"));
            assertTrue(reviews != null, "existing reviews preserved");
            assertEquals(List.of("clean tone"), reviews.get("mule"), "reviews.mule preserved");
            assertEquals(List.of("versatile modern strat"), reviews.get("global"), "reviews.global preserved");
            Map<String, Object> aiSummary = asMap(strat.get("aiSummary"));
            assertTrue(aiSummary != null, "backfilled aiSummary preserved");
            assertEquals("Balanced modern classic", aiSummary.get("oneLiner"), "aiSummary.oneLiner preserved");

            Map<String, Object> spec = asMap(strat.get("blueprintSpec"));
            assertTrue(spec != null, "blueprintSpec merged by guitarId");
            assertEquals("official_exact", spec.get("accuracySource"), "accuracySource preserved");
            assertEquals(0.98, spec.get("confidence"), "confidence preserved");
            assertEquals("mm_top_down_v2", spec.get("coordinateSpace"), "coordinateSpace preserved");
            assertEquals("6-in-line-stepped", spec.get("headstockStyle"), "headstockStyle preserved");
            assertEquals("M 0 162.5 L 455 162.5 Z", spec.get("bodyContourSvgPath"), "bodyContourSvgPath preserved (body left X=0)");
            assertEquals("M 809 140 L 984 140 Z", spec.get("headstockContourSvgPath"), "headstockContourSvgPath preserved (headstock right X=totalLength)");
            assertEquals("M 120 135 L 330 135 L 330 190 Z", spec.get("pickguardSvgPath"), "pickguardSvgPath preserved");

            Map<String, Object> dims = asMap(spec.get("dimensionsMm"));
            assertTrue(dims != null, "dimensionsMm preserved");
            assertEquals(984L, dims.get("totalLength"), "dimensionsMm.totalLength");
            assertEquals(44.5, dims.get("bodyThickness"), "dimensionsMm.bodyThickness");
            assertEquals(809L, dims.get("nutXMm"), "dimensionsMm.nutXMm");
            assertEquals(42.8, dims.get("nutWidth"), "dimensionsMm.nutWidth");
            assertEquals(52.4, dims.get("neckWidth12f"), "dimensionsMm.neckWidth12f");
            assertEquals(22L, dims.get("frets"), "dimensionsMm.frets");
            assertEquals(17L, dims.get("neckJointFret"), "dimensionsMm.neckJointFret");

            List<Object> tuners = asList(spec.get("tuners"));
            assertTrue(tuners != null && tuners.size() == 1, "tuners array preserved");
            assertEquals(860L, asMap(tuners.get(0)).get("xMm"), "tuners[0].xMm");
            assertEquals("top", asMap(tuners.get(0)).get("side"), "tuners[0].side");

            List<Object> pickups = asList(spec.get("pickups"));
            assertTrue(pickups != null && pickups.size() == 2, "pickups array preserved");
            assertEquals("neck", asMap(pickups.get(0)).get("slot"), "pickups[0].slot");
            assertEquals(329L, asMap(pickups.get(0)).get("xMm"), "pickups[0].xMm");
            assertEquals(199L, asMap(pickups.get(1)).get("xMm"), "pickups[1].xMm");
            assertEquals(10L, asMap(pickups.get(1)).get("tiltDeg"), "pickups[1].tiltDeg");

            List<Object> controls = asList(spec.get("controls"));
            assertTrue(controls != null && controls.size() == 2, "controls array preserved");
            assertEquals("volume", asMap(controls.get(0)).get("type"), "controls[0].type");
            assertEquals(229L, asMap(controls.get(0)).get("xMm"), "controls[0].xMm");

            Map<String, Object> bridge = asMap(spec.get("bridge"));
            assertTrue(bridge != null, "bridge object preserved");
            assertEquals("2-point-tremolo", bridge.get("type"), "bridge.type");
            assertEquals(161L, bridge.get("xMm"), "bridge.xMm");
            assertEquals(42L, bridge.get("widthMm"), "bridge.widthMm (X-axis along strings)");
            assertEquals(74L, bridge.get("heightMm"), "bridge.heightMm (Y-axis across strings)");

            List<Object> sourceUrls = asList(spec.get("sourceUrls"));
            assertEquals(List.of("https://www.fender.com/en-US/electric-guitars/stratocaster/"), sourceUrls, "sourceUrls preserved");

            // 매칭되지 않은 모델은 blueprintSpec 미부착, 기존 필드 유지
            Map<String, Object> prs = findById(guitars, "prs-se-silver-sky");
            assertTrue(prs != null, "unmatched guitar found");
            assertTrue(!prs.containsKey("blueprintSpec"), "unmatched guitar has no blueprintSpec");
            assertEquals("https://example.com/bp/prs.svg", prs.get("blueprintUrl"), "unmatched guitar keeps blueprintUrl");
        }
        System.out.println("[PASS] guitarId match merges blueprintSpec and preserves all existing fields");
    }

    private static void testBrandModelFallbackMatch() throws Exception {
        try (TempData td = TempData.create()) {
            td.write("guitars.json", SAMPLE_GUITARS_JSON);
            td.write("blueprints.official.json", """
                    [
                      {
                        "guitarId": "gibson-different-id",
                        "brand": "  GIBSON ",
                        "model": "les-paul standard 50s",
                        "blueprintSpec": {
                          "accuracySource": "image_estimated",
                          "confidence": 0.85,
                          "coordinateSpace": "mm_top_down_v2",
                          "dimensionsMm": { "totalLength": 1005, "scaleLength": 628.65 }
                        }
                      }
                    ]
                    """);

            Store store = new Store(td.dir);
            Map<String, Object> lp = findById(store.guitars(null), "local-lp-50s");
            assertTrue(lp != null, "LP guitar found");
            Map<String, Object> spec = asMap(lp.get("blueprintSpec"));
            assertTrue(spec != null, "blueprintSpec merged via norm(brand)|norm(model) fallback");
            assertEquals("image_estimated", spec.get("accuracySource"), "fallback accuracySource");
            assertEquals(0.85, spec.get("confidence"), "fallback confidence");
            assertEquals("mm_top_down_v2", spec.get("coordinateSpace"), "fallback coordinateSpace");
            assertEquals(628.65, asMap(spec.get("dimensionsMm")).get("scaleLength"), "fallback scaleLength");
            assertEquals("local-lp-50s", lp.get("id"), "original guitar id preserved");
        }
        System.out.println("[PASS] norm(brand)|norm(model) fallback matching works when guitarId differs");
    }

    private static void testGuitarIdPrecedenceOverBrandModel() throws Exception {
        try (TempData td = TempData.create()) {
            td.write("guitars.json", SAMPLE_GUITARS_JSON);
            // brand|model 항목을 뒤쪽에 배치해도 guitarId 일치가 우선해야 한다.
            td.write("blueprints.official.json", """
                    [
                      {
                        "guitarId": "fender-ampro2-strat",
                        "brand": "Unrelated Brand",
                        "model": "Unrelated Model",
                        "blueprintSpec": {
                          "accuracySource": "official_exact",
                          "confidence": 0.99,
                          "coordinateSpace": "mm_top_down_v2"
                        }
                      },
                      {
                        "guitarId": "other-strat-id",
                        "brand": "Fender",
                        "model": "American Professional II Stratocaster",
                        "blueprintSpec": {
                          "accuracySource": "template_fallback",
                          "confidence": 0.40,
                          "coordinateSpace": "mm_top_down_v2"
                        }
                      }
                    ]
                    """);

            Store store = new Store(td.dir);
            Map<String, Object> strat = findById(store.guitars(null), "fender-ampro2-strat");
            Map<String, Object> spec = asMap(strat.get("blueprintSpec"));
            assertTrue(spec != null, "strat matched");
            assertEquals("official_exact", spec.get("accuracySource"), "guitarId takes precedence over brand|model");
            assertEquals(0.99, spec.get("confidence"), "guitarId confidence wins");
        }
        System.out.println("[PASS] guitarId takes precedence over brand|model fallback");
    }

    private static void testMissingEmptyAndMalformedBlueprintsSafety() throws Exception {
        // 1) 파일 미존재
        try (TempData td = TempData.create()) {
            td.write("guitars.json", SAMPLE_GUITARS_JSON);
            Store store = new Store(td.dir);
            List<Object> guitars = store.guitars(null);
            assertEquals(3, guitars.size(), "missing blueprints file returns all guitars safely");
            assertTrue(!findById(guitars, "fender-ampro2-strat").containsKey("blueprintSpec"), "no blueprintSpec when file missing");
        }

        // 2) 빈 배열 []
        try (TempData td = TempData.create()) {
            td.write("guitars.json", SAMPLE_GUITARS_JSON);
            td.write("blueprints.official.json", "[]");
            Store store = new Store(td.dir);
            List<Object> guitars = store.guitars(null);
            assertEquals(3, guitars.size(), "empty array returns all guitars safely");
            assertTrue(!findById(guitars, "fender-ampro2-strat").containsKey("blueprintSpec"), "no blueprintSpec on empty array");
        }

        // 3) 공백 파일
        try (TempData td = TempData.create()) {
            td.write("guitars.json", SAMPLE_GUITARS_JSON);
            td.write("blueprints.official.json", "   \n\t  ");
            Store store = new Store(td.dir);
            assertEquals(3, store.guitars(null).size(), "blank file returns all guitars safely");
        }

        // 4) 깨진 JSON / 배열이 아닌 JSON 객체
        try (TempData td = TempData.create()) {
            td.write("guitars.json", SAMPLE_GUITARS_JSON);
            td.write("blueprints.official.json", "{not-valid-json");
            Store store = new Store(td.dir);
            assertEquals(3, store.guitars(null).size(), "malformed JSON does not throw");

            td.write("blueprints.official.json", "{\"guitarId\":\"fender-ampro2-strat\"}");
            assertEquals(3, store.guitars(null).size(), "non-array root JSON does not throw");
        }

        // 5) 비정상 항목과 정상 항목 혼재 — 비정상 항목은 건너뛰고 정상 항목만 병합
        try (TempData td = TempData.create()) {
            td.write("guitars.json", SAMPLE_GUITARS_JSON);
            td.write("blueprints.official.json", """
                    [
                      null,
                      123,
                      "bad",
                      { "blueprintSpec": { "accuracySource": "official_exact" } },
                      { "guitarId": "fender-ampro2-strat" },
                      { "guitarId": "fender-ampro2-strat", "blueprintSpec": null },
                      { "guitarId": "fender-ampro2-strat", "blueprintSpec": {} },
                      { "guitarId": "fender-ampro2-strat", "blueprintSpec": "invalid" },
                      {
                        "brand": "Fender",
                        "model": "American Professional II Stratocaster",
                        "blueprintSpec": {
                          "accuracySource": "template_fallback",
                          "confidence": 0.72,
                          "coordinateSpace": "mm_top_down_v2"
                        }
                      }
                    ]
                    """);
            Store store = new Store(td.dir);
            Map<String, Object> strat = findById(store.guitars(null), "fender-ampro2-strat");
            Map<String, Object> spec = asMap(strat.get("blueprintSpec"));
            assertTrue(spec != null, "valid fallback still merges when malformed guitarId entries are skipped");
            assertEquals("template_fallback", spec.get("accuracySource"), "valid entry applied after skipping malformed ones");
        }
        System.out.println("[PASS] Missing, empty, blank, and malformed blueprint files/entries are handled safely");
    }

    private static void testDeepCopyImmutability() throws Exception {
        try (TempData td = TempData.create()) {
            td.write("guitars.json", SAMPLE_GUITARS_JSON);
            td.write("blueprints.official.json", "[" + FULL_STRAT_BLUEPRINT_ENTRY + "]");

            Store store = new Store(td.dir);
            Map<String, Object> firstStrat = findById(store.guitars(null), "fender-ampro2-strat");
            Map<String, Object> firstSpec = asMap(firstStrat.get("blueprintSpec"));

            // 호출자가 반환된 맵과 중첩 구조를 대대적으로 변조
            firstStrat.put("brand", "MUTATED");
            firstSpec.put("accuracySource", "MUTATED_SOURCE");
            firstSpec.put("confidence", 0.01);
            asMap(firstSpec.get("dimensionsMm")).put("totalLength", -999L);
            asMap(asList(firstSpec.get("tuners")).get(0)).put("xMm", -1L);
            asList(firstSpec.get("tuners")).clear();
            asMap(asList(firstSpec.get("pickups")).get(0)).put("slot", "MUTATED_SLOT");
            asList(firstSpec.get("pickups")).clear();
            asMap(firstSpec.get("bridge")).put("type", "MUTATED_BRIDGE");
            asList(firstSpec.get("sourceUrls")).add("https://evil.example/");

            // 재조회(전체 및 브랜드 필터 모두) 시 원본이 완전히 불변이어야 함
            Map<String, Object> secondStrat = findById(store.guitars(null), "fender-ampro2-strat");
            Map<String, Object> secondSpec = asMap(secondStrat.get("blueprintSpec"));
            assertEquals("Fender", secondStrat.get("brand"), "re-fetched brand unaffected");
            assertEquals("official_exact", secondSpec.get("accuracySource"), "re-fetched accuracySource unaffected");
            assertEquals(0.98, secondSpec.get("confidence"), "re-fetched confidence unaffected");
            assertEquals(984L, asMap(secondSpec.get("dimensionsMm")).get("totalLength"), "re-fetched dimensionsMm unaffected");
            assertEquals(1, asList(secondSpec.get("tuners")).size(), "re-fetched tuners size unaffected");
            assertEquals(860L, asMap(asList(secondSpec.get("tuners")).get(0)).get("xMm"), "re-fetched tuners[0].xMm unaffected");
            assertEquals(2, asList(secondSpec.get("pickups")).size(), "re-fetched pickups size unaffected");
            assertEquals("neck", asMap(asList(secondSpec.get("pickups")).get(0)).get("slot"), "re-fetched pickups[0].slot unaffected");
            assertEquals("2-point-tremolo", asMap(secondSpec.get("bridge")).get("type"), "re-fetched bridge.type unaffected");
            assertEquals(1, asList(secondSpec.get("sourceUrls")).size(), "re-fetched sourceUrls unaffected");

            List<Object> fenderOnly = store.guitars("Fender");
            assertEquals(1, fenderOnly.size(), "brand filter returns 1 Fender");
            assertEquals("official_exact", asMap(asMap(fenderOnly.get(0)).get("blueprintSpec")).get("accuracySource"),
                    "brand-filtered result has intact blueprintSpec");
        }
        System.out.println("[PASS] deepCopy immutability isolates caller mutations");
    }

    private static void testHttpSerializationGetGuitarsAndBrandFilter() throws Exception {
        try (TempData td = TempData.create()) {
            td.write("guitars.json", SAMPLE_GUITARS_JSON);
            td.write("reviews.official.json", SAMPLE_REVIEWS_JSON);
            td.write("blueprints.official.json", "[" + FULL_STRAT_BLUEPRINT_ENTRY + "]");
            td.write("manufacturers.json", "[{\"id\":\"Fender\",\"nameEn\":\"Fender\",\"nameKo\":\"펜더\"}]");

            Store store = new Store(td.dir);
            CryptoConfig crypto = new CryptoConfig(1, Map.of(1, CryptoConfig.randomKeyBytes()),
                    CryptoConfig.randomKeyBytes(), null, false);
            Database db = new Database("jdbc:postgresql://127.0.0.1:1/nonexistent", "nobody", "", null);
            AuthService auth = new AuthService(new UserRepository(db), new PasswordHasher(19456, 2, 1, null), new PiiCipher(crypto));
            Main.ServerConfig cfg = new Main.ServerConfig(0, store, db, auth, null, "", "", false, false, null);
            HttpServer server = Main.startServer(cfg);
            try {
                int port = server.getAddress().getPort();
                HttpClient client = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build();

                HttpResponse<String> allResp = client.send(
                        HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + "/api/guitars")).GET().build(),
                        HttpResponse.BodyHandlers.ofString());
                assertEquals(200, allResp.statusCode(), "GET /api/guitars -> 200");
                List<Object> allGuitars = Json.parseArray(allResp.body());
                assertEquals(3, allGuitars.size(), "GET /api/guitars returns 3 models");
                Map<String, Object> httpStrat = findById(allGuitars, "fender-ampro2-strat");
                assertTrue(httpStrat != null && asMap(httpStrat.get("blueprintSpec")) != null,
                        "GET /api/guitars serializes blueprintSpec");
                assertEquals("mm_top_down_v2", asMap(httpStrat.get("blueprintSpec")).get("coordinateSpace"),
                        "HTTP blueprintSpec.coordinateSpace");
                assertEquals(809L, asMap(asMap(httpStrat.get("blueprintSpec")).get("dimensionsMm")).get("nutXMm"),
                        "HTTP blueprintSpec.dimensionsMm.nutXMm");
                assertEquals(161L, asMap(asMap(httpStrat.get("blueprintSpec")).get("bridge")).get("xMm"),
                        "HTTP blueprintSpec.bridge.xMm");

                HttpResponse<String> brandResp = client.send(
                        HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + "/api/guitars?brand=Fender")).GET().build(),
                        HttpResponse.BodyHandlers.ofString());
                assertEquals(200, brandResp.statusCode(), "GET /api/guitars?brand=Fender -> 200");
                List<Object> brandGuitars = Json.parseArray(brandResp.body());
                assertEquals(1, brandGuitars.size(), "GET /api/guitars?brand=Fender returns 1 model");
                Map<String, Object> brandStrat = asMap(brandGuitars.get(0));
                assertEquals("official_exact", asMap(brandStrat.get("blueprintSpec")).get("accuracySource"),
                        "GET /api/guitars?brand=Fender serializes blueprintSpec");
                assertEquals(42.8, asMap(asMap(brandStrat.get("blueprintSpec")).get("dimensionsMm")).get("nutWidth"),
                        "HTTP blueprintSpec.dimensionsMm.nutWidth");
            } finally {
                Main.stopServer(server);
            }
        }
        System.out.println("[PASS] HTTP GET /api/guitars and ?brand=... serialize blueprintSpec accurately");
    }

    // ---------------------------------------------------------------- helpers

    private static Map<String, Object> findById(List<Object> list, String id) {
        for (Object o : list) {
            Map<String, Object> m = asMap(o);
            if (m != null && id.equals(Store.str(m.get("id")))) {
                return m;
            }
        }
        return null;
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> asMap(Object o) {
        return o instanceof Map<?, ?> ? (Map<String, Object>) o : null;
    }

    @SuppressWarnings("unchecked")
    private static List<Object> asList(Object o) {
        return o instanceof List<?> ? (List<Object>) o : null;
    }

    private static final class TempData implements AutoCloseable {
        final Path dir;

        private TempData(Path dir) {
            this.dir = dir;
        }

        static TempData create() throws IOException {
            return new TempData(Files.createTempDirectory("tonepick-blueprint-test-"));
        }

        void write(String name, String content) throws IOException {
            Files.writeString(dir.resolve(name), content, StandardCharsets.UTF_8);
        }

        @Override
        public void close() throws IOException {
            try (var walk = Files.walk(dir)) {
                walk.sorted(Comparator.reverseOrder()).forEach(p -> {
                    try { Files.deleteIfExists(p); } catch (IOException ignored) { }
                });
            }
        }
    }

    private static void assertTrue(boolean cond, String msg) {
        if (!cond) throw new AssertionError("Assertion failed: " + msg);
        passed++;
    }

    private static void assertEquals(Object expected, Object actual, String msg) {
        if (expected == null ? actual != null : !expected.equals(actual)) {
            throw new AssertionError("Assertion failed (" + msg + "): expected=" + expected + ", actual=" + actual);
        }
        passed++;
    }
}
