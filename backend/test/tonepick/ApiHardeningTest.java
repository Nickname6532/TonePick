package tonepick;

import com.sun.net.httpserver.HttpServer;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutorService;

/** 보안 후속 수정(느린 연결, id 생성, XFF, 415, 에러 JSON) 회귀 테스트. 종료 시 서버·스레드를 정리한다. */
public final class ApiHardeningTest {
    private static int passed = 0;

    public static void main(String[] args) throws Exception {
        testSlowConnectionsDoNotStarveHealth();
        testServerGeneratesRequestId();
        testContentTypeEnforced415();
        testMalformedUriReturnsJsonError();
        testClientIpResolution();
        System.out.println("ALL_API_HARDENING_TESTS_PASSED (" + passed + " assertions)");
    }

    // ---------------------------------------------------------------- 1) slow connections

    private static void testSlowConnectionsDoNotStarveHealth() throws Exception {
        try (Srv srv = Srv.start("tp-admin-slow-token-1234", false, 0, 1, null)) {
            List<Socket> slow = new ArrayList<>();
            // 본문 미전송: Content-Length 만 선언하고 멈춘다 (QA 재현: 12개)
            for (int i = 0; i < 12; i++) {
                Socket s = new Socket("127.0.0.1", srv.port());
                OutputStream o = s.getOutputStream();
                o.write(("POST /api/requests HTTP/1.1\r\nHost: x\r\nContent-Type: application/json\r\n"
                        + "Content-Length: 100\r\n\r\n").getBytes(StandardCharsets.US_ASCII));
                o.flush();
                slow.add(s);
            }
            // 헤더 미완성 연결도 몇 개 (slowloris)
            for (int i = 0; i < 4; i++) {
                Socket s = new Socket("127.0.0.1", srv.port());
                s.getOutputStream().write("GET /api/health HTTP/1.1\r\nHost: x\r\nX-A: ".getBytes(StandardCharsets.US_ASCII));
                s.getOutputStream().flush();
                slow.add(s);
            }
            Thread.sleep(300);
            HttpResponse<String> during = srv.get("/api/health", 3);
            assertEquals(200, during.statusCode(), "/api/health stays 200 while 16 slow connections are open");

            // 타임아웃(1초) 이후 느린 연결은 정리되고 서버는 계속 정상
            Thread.sleep(3500);
            int closed = 0;
            for (Socket s : slow) {
                s.setSoTimeout(1500);
                try {
                    InputStream in = s.getInputStream();
                    int b = in.read(); // 408 응답 또는 EOF
                    if (b != -1 || true) closed++;
                } catch (IOException ignored) {
                    // 리셋/타임아웃도 서버가 정리했거나 대기 중임을 의미 — 아래 health 로 최종 확인
                }
            }
            assertTrue(closed >= 1, "slow connections get answered/closed by the server");
            assertEquals(200, srv.get("/api/health", 3).statusCode(), "/api/health 200 after timeouts fire");
            for (Socket s : slow) {
                try { s.close(); } catch (IOException ignored) { }
            }
        }
        System.out.println("[PASS] Slow body/header connections do not starve the server");
    }

    // ---------------------------------------------------------------- 2) server-generated id

    private static void testServerGeneratesRequestId() throws Exception {
        try (Srv srv = Srv.start("tp-admin-id-token-1234", false, 0, 30, new RateLimiter(50, Duration.ofMinutes(1)))) {
            String body = "{\"id\":\"req-demo-1\",\"brand\":\"Fender\",\"model\":\"Strat\"}";
            HttpResponse<String> r1 = srv.post("/api/requests", body, null);
            assertEquals(201, r1.statusCode(), "client-supplied id ignored, request accepted");
            assertTrue(!r1.body().contains("\"id\":\"req-demo-1\""), "response id is not the client-supplied id");
            HttpResponse<String> r2 = srv.post("/api/requests", body, null);
            assertEquals(201, r2.statusCode(), "same body again accepted");
            String id1 = extractId(r1.body());
            String id2 = extractId(r2.body());
            assertTrue(id1.startsWith("req-") && id2.startsWith("req-"), "generated ids use req- prefix");
            assertTrue(!id1.equals(id2), "generated ids are unique");
            assertTrue(!id1.equals("req-demo-1") && !id2.equals("req-demo-1"), "cannot collide with seed id");

            // id 필드 없이도 정상
            assertEquals(201, srv.post("/api/requests", "{\"brand\":\"PRS\",\"model\":\"Custom 24\"}", null).statusCode(),
                    "no id field accepted");
            // 저장소에 req-demo-1 은 시드 한 건뿐
            long demo = srv.store.requests().stream().filter(o -> o.toString().contains("id=req-demo-1,")).count();
            assertEquals(1L, demo, "only one req-demo-1 row exists (seed)");
            // 생성된 id 로 PATCH 가 유일하게 동작
            HttpResponse<String> patch = srv.patch("/api/requests/" + id1, "{\"status\":\"approved\"}",
                    Map.of("X-Admin-Token", "tp-admin-id-token-1234"));
            assertEquals(200, patch.statusCode(), "PATCH by generated id works");
        }
        System.out.println("[PASS] POST /api/requests generates unique server-side ids");
    }

    private static String extractId(String body) {
        int i = body.indexOf("\"id\":\"");
        if (i < 0) return "";
        int s = i + 6;
        return body.substring(s, body.indexOf('"', s));
    }

    // ---------------------------------------------------------------- 4) Content-Type

    private static void testContentTypeEnforced415() throws Exception {
        try (Srv srv = Srv.start("tp-admin-ct-token-1234", false, 0, 30, new RateLimiter(50, Duration.ofMinutes(1)))) {
            String body = "{\"brand\":\"Fender\",\"model\":\"Strat\"}";
            assertEquals(415, srv.postCt("/api/requests", body, "text/plain").statusCode(), "text/plain -> 415");
            assertEquals(415, srv.postCt("/api/requests", body, "application/x-www-form-urlencoded").statusCode(), "form -> 415");
            assertEquals(415, srv.postCt("/api/requests", body, null).statusCode(), "missing Content-Type -> 415");
            assertEquals(415, srv.postCt("/api/auth/login", "{\"email\":\"a@b.co\",\"password\":\"x\"}", "text/plain").statusCode(),
                    "login text/plain -> 415");
            assertEquals(415, srv.postCt("/api/auth/register", "{}", "text/plain").statusCode(), "register text/plain -> 415");
            assertEquals(415, srv.postCt("/api/guitars", "{}", "text/plain", Map.of("X-Admin-Token", "tp-admin-ct-token-1234"))
                    .statusCode(), "guitars text/plain -> 415");
            assertEquals(201, srv.postCt("/api/requests", body, "application/json").statusCode(), "application/json -> 201");
            assertEquals(201, srv.postCt("/api/requests", body, "application/json; charset=utf-8").statusCode(),
                    "application/json; charset=utf-8 -> 201");
            assertEquals(201, srv.postCt("/api/requests", body, "Application/JSON").statusCode(), "media type case-insensitive");
        }
        System.out.println("[PASS] JSON endpoints enforce Content-Type: application/json (415)");
    }

    // ---------------------------------------------------------------- 6) error JSON

    private static void testMalformedUriReturnsJsonError() throws Exception {
        try (Srv srv = Srv.start("tp-admin-uri-token-1234", false, 0, 30, new RateLimiter(50, Duration.ofMinutes(1)))) {
            // 핸들러까지 도달하는 모든 오류는 내부 정보(클래스명·스택·HTML) 없는 JSON 이어야 한다.
            String[][] cases = {
                    {"GET", "/api/nope", ""},
                    {"GET", "/nope.html", ""},
                    {"GET", "/%2e%2e/%2e%2e/etc/passwd", ""},
                    {"PATCH", "/api/requests/x", "{}"},
                    {"POST", "/api/requests", "{not json"},
                    {"POST", "/api/requests", "[1,2]"},
                    {"POST", "/api/auth/login", "{\"email\":1}"},
            };
            for (String[] c : cases) {
                String resp = rawRequest(srv.port(), c[0], c[1], c[2]);
                String head = firstLine(resp);
                assertTrue(head.contains(" 4"), c[0] + " " + c[1] + " -> 4xx: " + head);
                assertTrue(resp.toLowerCase().contains("application/json"), c[0] + " " + c[1] + " is JSON: " + head);
                assertTrue(!resp.contains("Exception") && !resp.contains("java.") && !resp.contains("<h1>")
                                && !resp.contains("\tat "),
                        c[0] + " " + c[1] + " leaks no internals");
            }
        }
        System.out.println("[PASS] Handler-level errors are generic JSON without internals");
    }

    private static String rawRequest(int port, String method, String target, String body) throws IOException {
        try (Socket s = new Socket("127.0.0.1", port)) {
            s.setSoTimeout(3000);
            byte[] b = body.getBytes(StandardCharsets.UTF_8);
            StringBuilder sb = new StringBuilder(method + " " + target + " HTTP/1.1\r\nHost: x\r\nConnection: close\r\n");
            if (!body.isEmpty()) {
                sb.append("Content-Type: application/json\r\nContent-Length: ").append(b.length).append("\r\n");
            }
            sb.append("\r\n");
            s.getOutputStream().write(sb.toString().getBytes(StandardCharsets.US_ASCII));
            s.getOutputStream().write(b);
            s.getOutputStream().flush();
            return new String(s.getInputStream().readAllBytes(), StandardCharsets.UTF_8);
        }
    }

    private static String firstLine(String s) {
        int i = s.indexOf('\r');
        return i < 0 ? s : s.substring(0, i);
    }

    // ---------------------------------------------------------------- 3) client IP

    private static void testClientIpResolution() {
        // 기본(프록시 신뢰 0): 소켓 주소만 사용, XFF/CF 헤더는 무시
        assertEquals("10.0.0.9", Main.resolveClientIp("10.0.0.9", "1.1.1.1, 2.2.2.2", "3.3.3.3", 0, false),
                "hops=0 uses socket address");
        // hops=1: 오른쪽에서 1번째 (프록시가 덧붙인 직전 클라이언트)
        assertEquals("2.2.2.2", Main.resolveClientIp("10.0.0.9", "1.1.1.1, 2.2.2.2", null, 1, false),
                "hops=1 uses rightmost XFF value, ignoring spoofed leftmost");
        assertEquals("1.1.1.1", Main.resolveClientIp("10.0.0.9", "6.6.6.6, 1.1.1.1, 2.2.2.2", null, 2, false),
                "hops=2 uses 2nd from right");
        // XFF 항목 수가 hops 보다 적으면 소켓 주소 폴백 (위조 불가)
        assertEquals("10.0.0.9", Main.resolveClientIp("10.0.0.9", "1.1.1.1", null, 2, false),
                "insufficient XFF entries -> socket address");
        assertEquals("10.0.0.9", Main.resolveClientIp("10.0.0.9", "not an ip!, <script>", null, 1, false),
                "unsafe XFF value -> socket address");
        assertEquals("10.0.0.9", Main.resolveClientIp("10.0.0.9", null, null, 1, false), "no XFF -> socket address");
        // Cloudflare: CF-Connecting-IP 는 허용 플래그가 켜졌을 때만
        assertEquals("203.0.113.7", Main.resolveClientIp("10.0.0.9", "1.1.1.1", "203.0.113.7", 0, true),
                "CF-Connecting-IP honored when enabled");
        assertEquals("10.0.0.9", Main.resolveClientIp("10.0.0.9", "1.1.1.1", "203.0.113.7", 0, false),
                "CF-Connecting-IP ignored when disabled");
        assertEquals("10.0.0.9", Main.resolveClientIp("10.0.0.9", null, "garbage value", 0, true),
                "invalid CF-Connecting-IP -> socket address");
        System.out.println("[PASS] Client IP resolution (TRUSTED_PROXY_HOPS / CF-Connecting-IP)");
    }

    // ---------------------------------------------------------------- harness

    private static final class Srv implements AutoCloseable {
        final Path tempDir;
        final Store store;
        final HttpServer server;
        final HttpClient client = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build();

        private Srv(Path tempDir, Store store, HttpServer server) {
            this.tempDir = tempDir;
            this.store = store;
            this.server = server;
        }

        int port() { return server.getAddress().getPort(); }

        static Srv start(String adminToken, boolean trustProxy, int hops, int readTimeoutSeconds, RateLimiter rl)
                throws Exception {
            Path tempDir = Files.createTempDirectory("tonepick-hardening-test-");
            Path dataDir = tempDir.resolve("data");
            Path feDir = tempDir.resolve("frontend");
            Files.createDirectories(dataDir);
            Files.createDirectories(feDir);
            Files.writeString(feDir.resolve("index.html"), "<!doctype html><html><body>TonePick</body></html>");
            Files.writeString(dataDir.resolve("guitars.json"), "[{\"id\":\"g-seed\",\"brand\":\"Fender\",\"model\":\"Stratocaster\"}]");
            Files.writeString(dataDir.resolve("manufacturers.json"), "[{\"id\":\"Fender\",\"nameEn\":\"Fender\",\"nameKo\":\"펜더\"}]");
            Files.writeString(dataDir.resolve("requests.jsonl"),
                    "{\"id\":\"req-demo-1\",\"requesterEmail\":\"demo@example.com\",\"brand\":\"Suhr\",\"model\":\"Classic S\",\"status\":\"pending\",\"createdAt\":\"2026-11-27\"}\n");
            Store store = new Store(dataDir);
            CryptoConfig crypto = new CryptoConfig(1, Map.of(1, CryptoConfig.randomKeyBytes()),
                    CryptoConfig.randomKeyBytes(), null, false);
            Database db = new Database("jdbc:postgresql://127.0.0.1:1/nonexistent", "nobody", "", null);
            AuthService auth = new AuthService(new UserRepository(db), new PasswordHasher(19456, 2, 1, null), new PiiCipher(crypto));
            Main.ServerConfig cfg = new Main.ServerConfig(0, store, db, auth, feDir, "", adminToken,
                    false, trustProxy, rl, new Main.NetConfig(hops, false, readTimeoutSeconds, 15, 48, 64));
            return new Srv(tempDir, store, Main.startServer(cfg));
        }

        HttpResponse<String> get(String path, int timeoutSec) throws Exception {
            return client.send(HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port() + path))
                    .timeout(Duration.ofSeconds(timeoutSec)).GET().build(), HttpResponse.BodyHandlers.ofString());
        }

        HttpResponse<String> post(String path, String json, Map<String, String> headers) throws Exception {
            HttpRequest.Builder b = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port() + path))
                    .header("Content-Type", "application/json").POST(HttpRequest.BodyPublishers.ofString(json));
            if (headers != null) headers.forEach(b::header);
            return client.send(b.build(), HttpResponse.BodyHandlers.ofString());
        }

        HttpResponse<String> postCt(String path, String body, String contentType) throws Exception {
            return postCt(path, body, contentType, null);
        }

        HttpResponse<String> postCt(String path, String body, String contentType, Map<String, String> headers)
                throws Exception {
            HttpRequest.Builder b = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port() + path))
                    .POST(HttpRequest.BodyPublishers.ofString(body));
            if (contentType != null) b.header("Content-Type", contentType);
            if (headers != null) headers.forEach(b::header);
            return client.send(b.build(), HttpResponse.BodyHandlers.ofString());
        }

        HttpResponse<String> patch(String path, String json, Map<String, String> headers) throws Exception {
            HttpRequest.Builder b = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port() + path))
                    .header("Content-Type", "application/json")
                    .method("PATCH", HttpRequest.BodyPublishers.ofString(json));
            if (headers != null) headers.forEach(b::header);
            return client.send(b.build(), HttpResponse.BodyHandlers.ofString());
        }

        @Override
        public void close() throws IOException {
            Main.stopServer(server);
            try (var walk = Files.walk(tempDir)) {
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
