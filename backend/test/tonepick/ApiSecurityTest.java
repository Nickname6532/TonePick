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
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * TonePick P0/P1 HTTP API 보안 회귀 테스트 스위트.
 * 외부 테스트 프레임워크 없이 임시 디렉터리 + 임의 포트(0) 실서버로 검증한다.
 */
public final class ApiSecurityTest {
    private static int passed = 0;

    public static void main(String[] args) throws Exception {
        testAdminTokenValidationAndConstantTime();
        testAdminEmptyTokenFailClosed();
        testAdminPlaceholderTokenFailClosed();
        testAdminTokenMismatchAndMatch();
        testRequestsUnauthDeniedAndPublicResponsesNoPii();
        testPostRequestsValidationAndControlCharSanitization();
        testPostRequestsPayloadTooLarge413();
        testPostRequestsRateLimitAndXffTrustFlag();
        testSlidingWindowRateLimiterClockExpiry();
        testCorsDefaultWildcardAndAllowlistAndSecurityHeaders();
        System.out.println("ALL_API_SECURITY_TESTS_PASSED (" + passed + " assertions)");
    }

    private static void testAdminTokenValidationAndConstantTime() {
        assertTrue(!Main.isValidAdminToken(null), "null admin token invalid");
        assertTrue(!Main.isValidAdminToken(""), "empty admin token invalid");
        assertTrue(!Main.isValidAdminToken("   "), "blank admin token invalid");
        assertTrue(!Main.isValidAdminToken("REPLACE_WITH_ADMIN_TOKEN_IF_NEEDED"), "placeholder invalid");
        assertTrue(!Main.isValidAdminToken("changeme"), "changeme default invalid");
        assertTrue(!Main.isValidAdminToken("admin"), "admin default invalid");
        assertTrue(Main.isValidAdminToken("s3cr3t-tonepick-admin-token-9f8e7d"), "strong token valid");

        assertTrue(Main.constantTimeEquals("alpha-token-123", "alpha-token-123"), "constantTimeEquals match");
        assertTrue(!Main.constantTimeEquals("alpha-token-123", "alpha-token-124"), "constantTimeEquals same-len diff");
        assertTrue(!Main.constantTimeEquals("alpha-token-123", "short"), "constantTimeEquals diff-len");
        assertTrue(!Main.constantTimeEquals("alpha-token-123", null), "constantTimeEquals null actual");
        assertTrue(!Main.constantTimeEquals(null, "alpha-token-123"), "constantTimeEquals null expected");
        System.out.println("[PASS] Admin token validation & constant-time comparison");
    }

    private static void testAdminEmptyTokenFailClosed() throws Exception {
        try (TestServer srv = TestServer.start("", "", false, null)) {
            HttpResponse<String> getReqs = srv.get("/api/requests", null);
            assertEquals(403, getReqs.statusCode(), "empty TONEPICK_ADMIN_TOKEN -> GET /api/requests 403");
            assertTrue(!getReqs.body().contains("demo@example.com"), "403 body must not leak email PII");

            HttpResponse<String> getReqsEmptyHdr = srv.get("/api/requests", Map.of("X-Admin-Token", ""));
            assertEquals(403, getReqsEmptyHdr.statusCode(), "empty header cannot bypass empty token");

            HttpResponse<String> postGuitar = srv.post("/api/guitars",
                    "{\"id\":\"g-test-1\",\"brand\":\"Fender\",\"model\":\"Test\"}", null);
            assertEquals(403, postGuitar.statusCode(), "empty TONEPICK_ADMIN_TOKEN -> POST /api/guitars 403");

            HttpResponse<String> patchReq = srv.patch("/api/requests/req-demo-1",
                    "{\"status\":\"approved\"}", null);
            assertEquals(403, patchReq.statusCode(), "empty TONEPICK_ADMIN_TOKEN -> PATCH /api/requests/{id} 403");
        }
        System.out.println("[PASS] Empty TONEPICK_ADMIN_TOKEN fail-closed (403)");
    }

    private static void testAdminPlaceholderTokenFailClosed() throws Exception {
        String placeholder = "REPLACE_WITH_ADMIN_TOKEN_IF_NEEDED";
        try (TestServer srv = TestServer.start(placeholder, "", false, null)) {
            HttpResponse<String> getReqs = srv.get("/api/requests", Map.of("X-Admin-Token", placeholder));
            assertEquals(403, getReqs.statusCode(), "placeholder admin token must remain fail-closed 403 even if header matches");
        }
        System.out.println("[PASS] Default/placeholder TONEPICK_ADMIN_TOKEN fail-closed (403)");
    }

    private static void testAdminTokenMismatchAndMatch() throws Exception {
        String secret = "tp-admin-prod-token-8f3d2a1c9e";
        try (TestServer srv = TestServer.start(secret, "", false, null)) {
            assertEquals(403, srv.get("/api/requests", null).statusCode(), "missing token -> 403");
            assertEquals(403, srv.get("/api/requests", Map.of("X-Admin-Token", "wrong-token")).statusCode(), "wrong token -> 403");
            assertEquals(403, srv.get("/api/requests", Map.of("X-Admin-Token", "tp-admin-prod-token-8f3d2a1c9x")).statusCode(),
                    "same-length wrong token -> 403");

            HttpResponse<String> okGet = srv.get("/api/requests", Map.of("X-Admin-Token", secret));
            assertEquals(200, okGet.statusCode(), "matching token -> GET /api/requests 200");
            assertEquals("no-store", okGet.headers().firstValue("Cache-Control").orElse(""),
                    "admin GET /api/requests sets Cache-Control: no-store");
            assertTrue(okGet.body().contains("req-demo-1"), "admin receives seeded request");

            HttpResponse<String> okPatch = srv.patch("/api/requests/req-demo-1",
                    "{\"status\":\"approved\"}", Map.of("X-Admin-Token", secret));
            assertEquals(200, okPatch.statusCode(), "matching token -> PATCH /api/requests/req-demo-1 200");

            HttpResponse<String> okGuitar = srv.post("/api/guitars",
                    "{\"id\":\"g-admin-ok\",\"brand\":\"Suhr\",\"model\":\"Modern Plus\"}",
                    Map.of("X-Admin-Token", secret));
            assertEquals(201, okGuitar.statusCode(), "matching token -> POST /api/guitars 201");
        }
        System.out.println("[PASS] Admin token mismatch 403 & match 200/201");
    }

    private static void testRequestsUnauthDeniedAndPublicResponsesNoPii() throws Exception {
        String secret = "tp-admin-pii-check-token-4421";
        try (TestServer srv = TestServer.start(secret, "", false, null)) {
            // Unauthenticated GET /api/requests -> 403 and no email leak
            HttpResponse<String> unauth = srv.get("/api/requests", null);
            assertEquals(403, unauth.statusCode(), "unauth GET /api/requests denied (403)");
            assertTrue(!unauth.body().contains("demo@example.com"), "unauth GET /api/requests contains no email");
            assertTrue(!unauth.body().contains("requesterEmail"), "unauth GET /api/requests contains no requesterEmail key");

            // Public POST /api/requests response contains no email/contact PII
            String payload = "{\"id\":\"req-pub-1\",\"requesterEmail\":\"private.user@example.com\","
                    + "\"phone\":\"010-1234-5678\",\"contact\":\"@handle\","
                    + "\"brand\":\"Fender\",\"model\":\"Jazzmaster\",\"status\":\"approved\"}";
            HttpResponse<String> postResp = srv.post("/api/requests", payload, null);
            assertEquals(201, postResp.statusCode(), "public POST /api/requests succeeds (201)");
            assertTrue(!postResp.body().contains("private.user@example.com"), "POST response must not echo email");
            assertTrue(!postResp.body().contains("010-1234-5678"), "POST response must not echo phone");
            assertTrue(!postResp.body().contains("@handle"), "POST response must not echo contact");
            assertTrue(postResp.body().contains("\"status\":\"pending\""), "POST response forces status=pending");

            // Verify unknown PII fields (phone/contact) were dropped before storage
            HttpResponse<String> adminList = srv.get("/api/requests", Map.of("X-Admin-Token", secret));
            assertEquals(200, adminList.statusCode(), "admin GET /api/requests 200");
            assertTrue(!adminList.body().contains("010-1234-5678"), "non-whitelisted phone field dropped");
            assertTrue(!adminList.body().contains("@handle"), "non-whitelisted contact field dropped");

            // sanitizeForPublic helper removes all email/contact/phone keys
            Map<String, Object> raw = new LinkedHashMap<>();
            raw.put("id", "req-pub-1");
            raw.put("brand", "Fender");
            raw.put("requesterEmail", "private.user@example.com");
            raw.put("email", "other@example.com");
            raw.put("phone", "010-9999-8888");
            raw.put("contact", "kakao:abc");
            Map<String, Object> sanitized = RequestValidator.sanitizeForPublic(raw);
            assertTrue(!sanitized.containsKey("requesterEmail"), "sanitizeForPublic strips requesterEmail");
            assertTrue(!sanitized.containsKey("email"), "sanitizeForPublic strips email");
            assertTrue(!sanitized.containsKey("phone"), "sanitizeForPublic strips phone");
            assertTrue(!sanitized.containsKey("contact"), "sanitizeForPublic strips contact");
            assertEquals("Fender", sanitized.get("brand"), "sanitizeForPublic keeps safe brand");
            assertEquals("p***@example.com", RequestValidator.maskEmail("private.user@example.com"), "maskEmail masks local part");
        }
        System.out.println("[PASS] Unauth /api/requests denied (403) & public responses contain no PII");
    }

    private static void testPostRequestsValidationAndControlCharSanitization() throws Exception {
        String secret = "tp-admin-validate-token-9911";
        try (TestServer srv = TestServer.start(secret, "", false, new RateLimiter(50, Duration.ofMinutes(1)))) {
            // 클라이언트 제공 id(경로 순회 등)는 무시되고 서버가 id 를 생성한다
            HttpResponse<String> evilId = srv.post("/api/requests",
                    "{\"id\":\"../evil\",\"brand\":\"Fender\",\"model\":\"Strat\"}", null);
            assertEquals(201, evilId.statusCode(), "client-supplied id ignored (201)");
            assertTrue(!evilId.body().contains("evil") && evilId.body().contains("\"id\":\"req-"),
                    "server-generated id replaces client id");
            // Invalid officialUrl scheme -> 400
            assertEquals(400, srv.post("/api/requests",
                    "{\"id\":\"req-bad-url\",\"brand\":\"Fender\",\"model\":\"Strat\",\"officialUrl\":\"javascript:alert(1)\"}",
                    null).statusCode(), "javascript: URL rejected 400");
            // Invalid requesterEmail -> 400
            assertEquals(400, srv.post("/api/requests",
                    "{\"id\":\"req-bad-email\",\"brand\":\"Fender\",\"model\":\"Strat\",\"requesterEmail\":\"not-an-email\"}",
                    null).statusCode(), "malformed email rejected 400");
            // Brand exceeding max length -> 400
            assertEquals(400, srv.post("/api/requests",
                    "{\"id\":\"req-long-brand\",\"brand\":\"" + "B".repeat(81) + "\",\"model\":\"Strat\"}",
                    null).statusCode(), "brand > 80 chars rejected 400");
            // Non-string field type -> 400
            assertEquals(400, srv.post("/api/requests",
                    "{\"id\":\"req-bad-type\",\"brand\":\"Fender\",\"model\":\"Strat\",\"notes\":12345}",
                    null).statusCode(), "non-string notes rejected 400");

            // Control chars & newlines sanitized cleanly
            String dirty = "{\"id\":\"req-clean-1\",\"requesterEmail\":\"guest\","
                    + "\"brand\":\"Fender\\r\\nInjected\\u0000\","
                    + "\"model\":\"Strat\\tCustom\\u001b\","
                    + "\"officialUrl\":\"https://www.fender.com/strat\","
                    + "\"notes\":\"line1\\r\\nline2\\u0007\\tline3\"}";
            HttpResponse<String> ok = srv.post("/api/requests", dirty, null);
            assertEquals(201, ok.statusCode(), "valid payload with escaped newlines/control chars accepted after cleaning");

            List<Object> stored = srv.store.requests();
            @SuppressWarnings("unchecked")
            Map<String, Object> last = (Map<String, Object>) stored.get(stored.size() - 1);
            assertEquals("Fender Injected", last.get("brand"), "brand newlines & NUL cleaned");
            assertEquals("Strat Custom", last.get("model"), "model tabs & ESC cleaned");
            assertEquals("line1 line2 line3", last.get("notes"), "notes newlines & BEL cleaned");
            assertEquals("pending", last.get("status"), "status forced to pending");
        }
        System.out.println("[PASS] POST /api/requests field validation & newline/control-char sanitization");
    }

    private static void testPostRequestsPayloadTooLarge413() throws Exception {
        try (TestServer srv = TestServer.start("tp-admin-413-token-1234", "", false, null)) {
            String hugeNotes = "a".repeat(Main.MAX_REQUEST_BODY + 256);
            String body = "{\"id\":\"req-huge\",\"brand\":\"Fender\",\"model\":\"Strat\",\"notes\":\"" + hugeNotes + "\"}";
            HttpResponse<String> resp = srv.post("/api/requests", body, null);
            assertEquals(413, resp.statusCode(), "POST /api/requests > 16KB returns 413");
        }
        System.out.println("[PASS] POST /api/requests oversized payload rejected with 413");
    }

    private static void testPostRequestsRateLimitAndXffTrustFlag() throws Exception {
        // 1. Default trustProxy=false: spoofing X-Forwarded-For must NOT bypass 5/min limit
        try (TestServer srv = TestServer.start("tp-admin-rl-1234", "", false,
                new RateLimiter(5, Duration.ofMinutes(1)))) {
            for (int i = 1; i <= 5; i++) {
                String body = "{\"id\":\"req-rl-" + i + "\",\"brand\":\"Gibson\",\"model\":\"Les Paul " + i + "\"}";
                HttpResponse<String> r = srv.post("/api/requests", body,
                        Map.of("X-Forwarded-For", "203.0.113." + i));
                assertEquals(201, r.statusCode(), "request #" + i + " allowed (201)");
            }
            HttpResponse<String> sixth = srv.post("/api/requests",
                    "{\"id\":\"req-rl-6\",\"brand\":\"Gibson\",\"model\":\"Les Paul 6\"}",
                    Map.of("X-Forwarded-For", "198.51.100.99"));
            assertEquals(429, sixth.statusCode(), "6th request within minute rejected with 429 despite spoofed XFF");
            String retryAfter = sixth.headers().firstValue("Retry-After").orElse("");
            assertTrue(!retryAfter.isBlank() && Long.parseLong(retryAfter) >= 1,
                    "429 includes positive numeric Retry-After header");
        }

        // 2. TRUSTED_PROXY_HOPS=1 (trustProxy=true): XFF 오른쪽 1번째 값으로 클라이언트 구분, 왼쪽 위조 값은 무시
        try (TestServer srv = TestServer.start("tp-admin-rl-proxy-1234", "", true,
                new RateLimiter(2, Duration.ofMinutes(1)))) {
            assertEquals(201, srv.post("/api/requests",
                    "{\"id\":\"req-p-1\",\"brand\":\"PRS\",\"model\":\"Custom 24\"}",
                    Map.of("X-Forwarded-For", "6.6.6.1, 203.0.113.10")).statusCode(), "client A #1");
            assertEquals(201, srv.post("/api/requests",
                    "{\"id\":\"req-p-2\",\"brand\":\"PRS\",\"model\":\"Silver Sky\"}",
                    Map.of("X-Forwarded-For", "6.6.6.2, 203.0.113.10")).statusCode(), "client A #2 (spoofed leftmost value ignored)");
            assertEquals(429, srv.post("/api/requests",
                    "{\"id\":\"req-p-3\",\"brand\":\"PRS\",\"model\":\"McCarty\"}",
                    Map.of("X-Forwarded-For", "6.6.6.3, 203.0.113.10")).statusCode(), "client A #3 -> 429");
            assertEquals(201, srv.post("/api/requests",
                    "{\"id\":\"req-p-4\",\"brand\":\"PRS\",\"model\":\"SE CE 24\"}",
                    Map.of("X-Forwarded-For", "6.6.6.4, 198.51.100.20")).statusCode(), "client B #1 still allowed (201)");
        }
        System.out.println("[PASS] POST /api/requests sliding-window rate limit (429 + Retry-After) & X-Forwarded-For trust gate");
    }

    private static void testSlidingWindowRateLimiterClockExpiry() {
        MutableClock clock = new MutableClock(Instant.parse("2026-12-14T00:00:00Z"));
        RateLimiter rl = new RateLimiter(2, Duration.ofSeconds(60), clock);

        assertTrue(rl.checkAndRecord("127.0.0.1").allowed(), "t=0 #1 allowed");
        clock.advanceSeconds(10);
        assertTrue(rl.checkAndRecord("127.0.0.1").allowed(), "t=10 #2 allowed");
        clock.advanceSeconds(10);
        RateLimiter.Decision denied = rl.checkAndRecord("127.0.0.1");
        assertTrue(!denied.allowed(), "t=20 #3 denied");
        assertEquals(40L, denied.retryAfterSeconds(), "retryAfter is 40s until t=0 entry expires");

        clock.advanceSeconds(41); // t=61, t=0 entry expired
        assertTrue(rl.checkAndRecord("127.0.0.1").allowed(), "t=61 allowed after oldest timestamp slides out");
        System.out.println("[PASS] RateLimiter sliding-window expiry & exact Retry-After calculation");
    }

    private static void testCorsDefaultWildcardAndAllowlistAndSecurityHeaders() throws Exception {
        // 1. Default empty CORS: no Access-Control-Allow-Origin, security headers present on API & static
        try (TestServer srv = TestServer.start("tp-admin-cors-1234", "", false, null)) {
            HttpResponse<String> apiResp = srv.get("/api/health", Map.of("Origin", "https://evil.example"));
            assertEquals(200, apiResp.statusCode(), "GET /api/health 200");
            assertTrue(apiResp.headers().firstValue("Access-Control-Allow-Origin").isEmpty(),
                    "default CORS must not emit Access-Control-Allow-Origin");
            assertEquals("nosniff", apiResp.headers().firstValue("X-Content-Type-Options").orElse(""), "API nosniff");
            assertEquals("strict-origin-when-cross-origin",
                    apiResp.headers().firstValue("Referrer-Policy").orElse(""), "API Referrer-Policy");
            assertEquals("DENY", apiResp.headers().firstValue("X-Frame-Options").orElse(""), "API X-Frame-Options DENY");

            HttpResponse<String> preflight = srv.options("/api/requests", Map.of("Origin", "https://evil.example"));
            assertEquals(403, preflight.statusCode(), "cross-origin OPTIONS rejected when no CORS allowlist");
            assertTrue(preflight.headers().firstValue("Access-Control-Allow-Origin").isEmpty(),
                    "rejected OPTIONS has no Access-Control-Allow-Origin");

            HttpResponse<String> staticResp = srv.get("/index.html", null);
            assertEquals(200, staticResp.statusCode(), "static /index.html 200");
            assertEquals("nosniff", staticResp.headers().firstValue("X-Content-Type-Options").orElse(""), "static nosniff");
            assertEquals("strict-origin-when-cross-origin",
                    staticResp.headers().firstValue("Referrer-Policy").orElse(""), "static Referrer-Policy");
            assertEquals("DENY", staticResp.headers().firstValue("X-Frame-Options").orElse(""), "static X-Frame-Options DENY");
        }

        // 2. Wildcard '*' ignored: never emits Access-Control-Allow-Origin: *
        try (TestServer srv = TestServer.start("tp-admin-cors-star-1234", "*", false, null)) {
            HttpResponse<String> resp = srv.get("/api/health", Map.of("Origin", "https://anything.example"));
            assertTrue(resp.headers().firstValue("Access-Control-Allow-Origin").isEmpty(),
                    "wildcard '*' must not emit Access-Control-Allow-Origin");
        }

        // 3. Explicit allowlist: matches allowed origin, blocks disallowed origin, includes Vary: Origin
        try (TestServer srv = TestServer.start("tp-admin-cors-list-1234",
                "https://app.tonepick.example, http://localhost:5173", false, null)) {
            HttpResponse<String> okOrigin = srv.get("/api/health", Map.of("Origin", "https://app.tonepick.example"));
            assertEquals("https://app.tonepick.example",
                    okOrigin.headers().firstValue("Access-Control-Allow-Origin").orElse(""),
                    "allowed origin echoed in ACAO");
            assertEquals("true", okOrigin.headers().firstValue("Access-Control-Allow-Credentials").orElse(""),
                    "allowed origin sets ACAC=true");
            assertTrue(okOrigin.headers().firstValue("Vary").orElse("").contains("Origin"),
                    "allowed origin sets Vary: Origin");

            HttpResponse<String> badOrigin = srv.get("/api/health", Map.of("Origin", "https://evil.example"));
            assertTrue(badOrigin.headers().firstValue("Access-Control-Allow-Origin").isEmpty(),
                    "disallowed origin gets no ACAO");
            assertTrue(badOrigin.headers().firstValue("Vary").orElse("").contains("Origin"),
                    "disallowed origin still sets Vary: Origin");
        }
        System.out.println("[PASS] CORS default same-origin, wildcard blocked, explicit allowlist & security headers");
    }

    // ------------------------------------------------------------- Harness

    private static final class TestServer implements AutoCloseable {
        final Path tempDir;
        final Store store;
        final HttpServer server;
        final HttpClient client;
        final String baseUrl;

        private TestServer(Path tempDir, Store store, HttpServer server) {
            this.tempDir = tempDir;
            this.store = store;
            this.server = server;
            this.client = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build();
            this.baseUrl = "http://127.0.0.1:" + server.getAddress().getPort();
        }

        static TestServer start(String adminToken, String corsOrigin, boolean trustProxy, RateLimiter rateLimiter)
                throws Exception {
            Path tempDir = Files.createTempDirectory("tonepick-api-sec-test-");
            Path dataDir = tempDir.resolve("data");
            Path feDir = tempDir.resolve("frontend");
            Files.createDirectories(dataDir);
            Files.createDirectories(feDir);
            Files.writeString(feDir.resolve("index.html"), "<!doctype html><html><body>TonePick</body></html>",
                    StandardCharsets.UTF_8);
            Files.writeString(dataDir.resolve("guitars.json"),
                    "[{\"id\":\"g-seed\",\"brand\":\"Fender\",\"model\":\"Stratocaster\"}]", StandardCharsets.UTF_8);
            Files.writeString(dataDir.resolve("manufacturers.json"),
                    "[{\"id\":\"Fender\",\"nameEn\":\"Fender\",\"nameKo\":\"펜더\"}]", StandardCharsets.UTF_8);
            Files.writeString(dataDir.resolve("requests.jsonl"),
                    "{\"id\":\"req-demo-1\",\"requesterEmail\":\"demo@example.com\",\"brand\":\"Suhr\",\"model\":\"Classic S\",\"status\":\"pending\",\"createdAt\":\"2026-11-27\"}\n",
                    StandardCharsets.UTF_8);

            Store store = new Store(dataDir);
            CryptoConfig cryptoConfig = new CryptoConfig(1, Map.of(1, CryptoConfig.randomKeyBytes()),
                    CryptoConfig.randomKeyBytes(), null, false);
            Database db = new Database("jdbc:postgresql://127.0.0.1:1/nonexistent", "nobody", "", null);
            AuthService auth = new AuthService(new UserRepository(db),
                    new PasswordHasher(19456, 2, 1, null), new PiiCipher(cryptoConfig));

            Main.ServerConfig cfg = new Main.ServerConfig(
                    0, store, db, auth, feDir, corsOrigin, adminToken, false, trustProxy, rateLimiter,
                    new Main.NetConfig(trustProxy ? 1 : 0, false, 10, 30, 48, 64)
            );
            HttpServer server = Main.startServer(cfg);
            return new TestServer(tempDir, store, server);
        }

        HttpResponse<String> get(String path, Map<String, String> headers) throws Exception {
            HttpRequest.Builder b = HttpRequest.newBuilder(URI.create(baseUrl + path)).GET();
            if (headers != null) headers.forEach(b::header);
            return client.send(b.build(), HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
        }

        HttpResponse<String> options(String path, Map<String, String> headers) throws Exception {
            HttpRequest.Builder b = HttpRequest.newBuilder(URI.create(baseUrl + path))
                    .method("OPTIONS", HttpRequest.BodyPublishers.noBody());
            if (headers != null) headers.forEach(b::header);
            return client.send(b.build(), HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
        }

        HttpResponse<String> post(String path, String json, Map<String, String> headers) throws Exception {
            HttpRequest.Builder b = HttpRequest.newBuilder(URI.create(baseUrl + path))
                    .header("Content-Type", "application/json")
                    .POST(HttpRequest.BodyPublishers.ofString(json, StandardCharsets.UTF_8));
            if (headers != null) headers.forEach(b::header);
            return client.send(b.build(), HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
        }

        HttpResponse<String> patch(String path, String json, Map<String, String> headers) throws Exception {
            HttpRequest.Builder b = HttpRequest.newBuilder(URI.create(baseUrl + path))
                    .header("Content-Type", "application/json")
                    .method("PATCH", HttpRequest.BodyPublishers.ofString(json, StandardCharsets.UTF_8));
            if (headers != null) headers.forEach(b::header);
            return client.send(b.build(), HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
        }

        @Override
        public void close() throws IOException {
            Main.stopServer(server);
            try (var walk = Files.walk(tempDir)) {
                walk.sorted(Comparator.reverseOrder()).forEach(p -> {
                    try {
                        Files.deleteIfExists(p);
                    } catch (IOException ignored) {
                    }
                });
            }
        }
    }

    private static final class MutableClock extends Clock {
        private Instant current;

        MutableClock(Instant start) {
            this.current = start;
        }

        void advanceSeconds(long seconds) {
            this.current = this.current.plusSeconds(seconds);
        }

        @Override
        public ZoneId getZone() {
            return ZoneOffset.UTC;
        }

        @Override
        public Clock withZone(ZoneId zone) {
            return this;
        }

        @Override
        public Instant instant() {
            return current;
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
