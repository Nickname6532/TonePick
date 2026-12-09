package tonepick;

import com.sun.net.httpserver.Headers;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.Executors;
import java.util.zip.GZIPOutputStream;

/**
 * TonePick 백엔드 (JDK 내장 HTTP 서버 + PostgreSQL 보안 인증).
 *
 * 환경 변수
 *   PORT                      기본 8080
 *   TONEPICK_DATA_DIR         기본 backend/data
 *   TONEPICK_FRONTEND_DIR     지정하면 같은 서버가 프론트엔드 정적 파일도 서빙 (기본 ../frontend 가 있으면 사용)
 *   TONEPICK_CORS_ORIGIN      기본 *  (프론트엔드를 다른 포트/도메인에서 띄울 때 사용)
 *   TONEPICK_ADMIN_TOKEN      지정하면 기타 등록/요청 상태 변경 시 X-Admin-Token 헤더 필요
 *   TONEPICK_DB_URL           기본 jdbc:postgresql://localhost:5432/tonepick
 *   TONEPICK_DB_USER          기본 현재 OS 사용자명
 *   TONEPICK_DB_PASSWORD      기본 빈 문자열
 *   TONEPICK_ENC_KEY          Base64 32바이트 AES-256-GCM 키 (운영 필수)
 *   TONEPICK_BLIND_INDEX_KEY  Base64 32바이트 HMAC-SHA256 Blind Index 키 (운영 필수)
 *   TONEPICK_PASSWORD_PEPPER  (선택) 비밀번호 전처리 Pepper
 *   TONEPICK_COOKIE_SECURE    true 지정 시 세션 쿠키에 Secure 플래그 강제 (HTTPS 프록시 헤더 자동 감지 포함)
 */
public final class Main {
    private static final int MAX_BODY = 256 * 1024;
    /**
     * gzip 압축 최소 바이트 임계치.
     * 256바이트 미만 응답(예: 0바이트 또는 ~50바이트 /api/health)은 gzip 헤더/트레일러(18B+)로
     * 압축 실익이 없거나 오히려 커지므로 원본을 반환하되, Vary: Accept-Encoding 헤더는 유지한다.
     */
    static final int MIN_GZIP_BYTES = 256;

    private static Store store;
    private static Database database;
    private static AuthService authService;
    private static Path frontendDir;
    private static String cors;
    private static String adminToken;
    private static boolean forceSecureCookie;

    public static void main(String[] args) throws Exception {
        int port = Integer.parseInt(env("PORT", "8080"));
        Path data = Path.of(env("TONEPICK_DATA_DIR", "backend/data")).toAbsolutePath().normalize();
        Path fe = Path.of(env("TONEPICK_FRONTEND_DIR", "frontend")).toAbsolutePath().normalize();
        frontendDir = Files.isDirectory(fe) ? fe : null;
        cors = env("TONEPICK_CORS_ORIGIN", "*");
        adminToken = env("TONEPICK_ADMIN_TOKEN", "");
        forceSecureCookie = env("TONEPICK_COOKIE_SECURE", "false").equalsIgnoreCase("true");

        store = new Store(data);
        CryptoConfig cryptoConfig = CryptoConfig.load(data);
        PasswordHasher passwordHasher = new PasswordHasher(cryptoConfig.passwordPepper());
        PiiCipher piiCipher = new PiiCipher(cryptoConfig);
        database = Database.fromEnv(data);
        boolean dbReady = database.tryInitialize();
        authService = new AuthService(new UserRepository(database), passwordHasher, piiCipher);

        HttpServer server = HttpServer.create(new InetSocketAddress(port), 0);
        server.createContext("/api/", Main::api);
        server.createContext("/", Main::staticFile);
        server.setExecutor(Executors.newFixedThreadPool(8));
        server.start();
        System.out.println("TonePick backend  http://localhost:" + port + "/api/health");
        System.out.println("data     : " + data);
        System.out.println("frontend : " + (frontendDir == null ? "(not served)" : frontendDir));
        System.out.println("database : " + database.url() + " (" + (dbReady ? "connected" : "unavailable") + ")");
    }

    // ------------------------------------------------------------------ API

    private static void api(HttpExchange ex) throws IOException {
        try {
            addCors(ex);
            addSecurityHeaders(ex);
            String method = ex.getRequestMethod();
            if (method.equals("OPTIONS")) {
                ex.sendResponseHeaders(204, -1);
                ex.close();
                return;
            }
            String path = ex.getRequestURI().getPath();
            String query = ex.getRequestURI().getRawQuery();
            boolean isRead = method.equals("GET") || method.equals("HEAD");

            if (path.equals("/api/health") && isRead) {
                json(ex, 200, healthJson());
            } else if (path.equals("/api/auth/register") && method.equals("POST")) {
                noStore(ex);
                Map<String, Object> req = Json.parseObject(body(ex));
                String email = requireStringField(req, "email");
                String password = requireStringField(req, "password");
                String displayName = requireStringField(req, "displayName");
                AuthService.UserProfile created = authService.register(email, password, displayName);
                json(ex, 201, Json.write(created.toJsonMap()));
            } else if (path.equals("/api/auth/login") && method.equals("POST")) {
                noStore(ex);
                Map<String, Object> req = Json.parseObject(body(ex));
                String email = requireStringField(req, "email");
                String password = requireStringField(req, "password");
                AuthService.LoginResult result = authService.login(email, password);
                setSessionCookie(ex, result.sessionToken(), result.maxAgeSeconds());
                json(ex, 200, Json.write(result.user().toJsonMap()));
            } else if (path.equals("/api/auth/me") && method.equals("GET")) {
                noStore(ex);
                String token = extractCookie(ex, AuthService.SESSION_COOKIE_NAME);
                AuthService.UserProfile me = authService.authenticate(token);
                json(ex, 200, Json.write(me.toJsonMap()));
            } else if (path.equals("/api/auth/logout") && method.equals("POST")) {
                noStore(ex);
                String token = extractCookie(ex, AuthService.SESSION_COOKIE_NAME);
                authService.logout(token);
                clearSessionCookie(ex);
                json(ex, 200, "{\"ok\":true}");
            } else if (path.equals("/api/manufacturers") && isRead) {
                json(ex, 200, store.manufacturersJson());
            } else if (path.equals("/api/used-market") && isRead) {
                json(ex, 200, store.usedMarketJson());
            } else if (path.equals("/api/guitars") && isRead) {
                json(ex, 200, Json.write(store.guitars(queryParam(query, "brand"))));
            } else if (path.equals("/api/guitars") && method.equals("POST")) {
                requireAdmin(ex);
                Map<String, Object> g = Json.parseObject(body(ex));
                requireText(g, "id", 80);
                requireText(g, "brand", 80);
                requireText(g, "model", 160);
                store.addGuitar(g);
                json(ex, 201, "{\"ok\":true}");
            } else if (path.equals("/api/requests") && isRead) {
                json(ex, 200, Json.write(store.requests()));
            } else if (path.equals("/api/requests") && method.equals("POST")) {
                Map<String, Object> r = Json.parseObject(body(ex));
                requireText(r, "id", 80);
                requireText(r, "brand", 80);
                requireText(r, "model", 160);
                r.put("status", "pending"); // 클라이언트가 임의 상태로 등록하지 못하게 함
                store.addRequest(r);
                json(ex, 201, "{\"ok\":true}");
            } else if (path.startsWith("/api/requests/") && method.equals("PATCH")) {
                requireAdmin(ex);
                String id = java.net.URLDecoder.decode(path.substring("/api/requests/".length()), StandardCharsets.UTF_8);
                String status = Store.str(Json.parseObject(body(ex)).get("status"));
                if (!status.equals("pending") && !status.equals("approved") && !status.equals("rejected")) {
                    throw new IllegalArgumentException("status must be pending|approved|rejected");
                }
                if (store.setRequestStatus(id, status)) json(ex, 200, "{\"ok\":true}");
                else error(ex, 404, "request not found");
            } else {
                error(ex, 404, "not found");
            }
        } catch (AuthService.AuthException e) {
            if (e.retryAfterSeconds() > 0) {
                ex.getResponseHeaders().set("Retry-After", Long.toString(e.retryAfterSeconds()));
            }
            error(ex, e.statusCode(), e.getMessage());
        } catch (PiiCipher.CryptoException e) {
            System.err.println("[TonePick Security] Crypto error: " + e.getMessage());
            error(ex, 500, "internal error");
        } catch (SecurityException e) {
            error(ex, 403, e.getMessage());
        } catch (IllegalArgumentException e) {
            error(ex, 400, e.getMessage());
        } catch (Exception e) {
            e.printStackTrace();
            error(ex, 500, "internal error");
        }
    }

    private static String healthJson() {
        Map<String, Object> health = new LinkedHashMap<>();
        health.put("status", "ok");
        int guitarCount = 0;
        int manufacturerCount = 0;
        try {
            guitarCount = store.guitars(null).size();
        } catch (Exception e) {
            System.err.println("health guitar count error: " + e.getMessage());
        }
        try {
            manufacturerCount = store.manufacturerCount();
        } catch (Exception e) {
            System.err.println("health manufacturer count error: " + e.getMessage());
        }
        health.put("guitars", guitarCount);
        health.put("manufacturers", manufacturerCount);
        health.put("database", database != null && database.isHealthy() ? "connected" : "unavailable");
        return Json.write(health);
    }

    private static void requireAdmin(HttpExchange ex) {
        if (adminToken.isEmpty()) return;
        String t = ex.getRequestHeaders().getFirst("X-Admin-Token");
        if (!adminToken.equals(t)) throw new SecurityException("admin token required");
    }

    private static void requireText(Map<String, Object> m, String key, int max) {
        Object v = m.get(key);
        if (!(v instanceof String) || ((String) v).isBlank() || ((String) v).length() > max) {
            throw new IllegalArgumentException("invalid field: " + key);
        }
    }

    private static String requireStringField(Map<String, Object> m, String key) {
        Object v = m.get(key);
        if (!(v instanceof String s)) {
            throw new IllegalArgumentException("invalid field: " + key);
        }
        return s;
    }

    private static void setSessionCookie(HttpExchange ex, String token, long maxAgeSeconds) {
        StringBuilder cookie = new StringBuilder();
        cookie.append(AuthService.SESSION_COOKIE_NAME).append('=').append(token);
        cookie.append("; HttpOnly; SameSite=Lax; Path=/; Max-Age=").append(maxAgeSeconds);
        if (isSecureRequest(ex)) {
            cookie.append("; Secure");
        }
        ex.getResponseHeaders().add("Set-Cookie", cookie.toString());
    }

    private static void clearSessionCookie(HttpExchange ex) {
        StringBuilder cookie = new StringBuilder();
        cookie.append(AuthService.SESSION_COOKIE_NAME).append("=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0");
        if (isSecureRequest(ex)) {
            cookie.append("; Secure");
        }
        ex.getResponseHeaders().add("Set-Cookie", cookie.toString());
    }

    private static boolean isSecureRequest(HttpExchange ex) {
        if (forceSecureCookie) return true;
        String proto = ex.getRequestHeaders().getFirst("X-Forwarded-Proto");
        return proto != null && proto.trim().equalsIgnoreCase("https");
    }

    private static String extractCookie(HttpExchange ex, String name) {
        List<String> headers = ex.getRequestHeaders().get("Cookie");
        if (headers == null) return null;
        for (String header : headers) {
            if (header == null) continue;
            for (String part : header.split(";")) {
                int eq = part.indexOf('=');
                if (eq > 0 && part.substring(0, eq).trim().equals(name)) {
                    return part.substring(eq + 1).trim();
                }
            }
        }
        return null;
    }

    private static void noStore(HttpExchange ex) {
        ex.getResponseHeaders().set("Cache-Control", "no-store");
        ex.getResponseHeaders().set("Pragma", "no-cache");
    }

    private static String body(HttpExchange ex) throws IOException {
        try (InputStream in = ex.getRequestBody()) {
            byte[] b = in.readNBytes(MAX_BODY + 1);
            if (b.length > MAX_BODY) throw new IllegalArgumentException("body too large");
            return new String(b, StandardCharsets.UTF_8);
        }
    }

    private static String queryParam(String rawQuery, String name) {
        if (rawQuery == null) return null;
        for (String part : rawQuery.split("&")) {
            int eq = part.indexOf('=');
            if (eq > 0 && part.substring(0, eq).equals(name)) {
                return java.net.URLDecoder.decode(part.substring(eq + 1), StandardCharsets.UTF_8);
            }
        }
        return null;
    }

    private static void addCors(HttpExchange ex) {
        var h = ex.getResponseHeaders();
        h.set("Access-Control-Allow-Origin", cors);
        if (!"*".equals(cors)) {
            h.set("Access-Control-Allow-Credentials", "true");
        }
        h.set("Access-Control-Allow-Methods", "GET, POST, PATCH, OPTIONS");
        h.set("Access-Control-Allow-Headers", "Content-Type, X-Admin-Token");
    }

    private static void addSecurityHeaders(HttpExchange ex) {
        var h = ex.getResponseHeaders();
        h.set("X-Content-Type-Options", "nosniff");
        h.set("Referrer-Policy", "no-referrer-when-downgrade");
    }

    private static void json(HttpExchange ex, int code, String body) throws IOException {
        send(ex, code, "application/json; charset=utf-8", body.getBytes(StandardCharsets.UTF_8));
    }

    private static void error(HttpExchange ex, int code, String msg) throws IOException {
        json(ex, code, Json.write(Map.of("error", msg == null ? "error" : msg)));
    }

    private static void send(HttpExchange ex, int code, String type, byte[] data) throws IOException {
        addSecurityHeaders(ex);
        Headers headers = ex.getResponseHeaders();
        headers.set("Content-Type", type);

        byte[] payload = data;
        if (isCompressible(type)) {
            addVaryHeader(headers, "Accept-Encoding");
            if (!headers.containsKey("Content-Encoding")
                    && data.length >= MIN_GZIP_BYTES
                    && acceptsGzip(ex.getRequestHeaders().get("Accept-Encoding"))) {
                byte[] compressed = gzip(data);
                if (compressed.length < data.length) {
                    payload = compressed;
                    headers.set("Content-Encoding", "gzip");
                }
            }
        }

        if (ex.getRequestMethod().equalsIgnoreCase("HEAD")) {
            headers.set("Content-Length", Integer.toString(payload.length));
            ex.sendResponseHeaders(code, -1);
            ex.close();
            return;
        }

        if (payload.length == 0) {
            headers.set("Content-Length", "0");
            ex.sendResponseHeaders(code, -1);
            ex.close();
            return;
        }

        ex.sendResponseHeaders(code, payload.length);
        try (OutputStream os = ex.getResponseBody()) {
            os.write(payload);
        }
    }

    static boolean isCompressible(String contentType) {
        if (contentType == null || contentType.isBlank()) return false;
        int semi = contentType.indexOf(';');
        String media = (semi >= 0 ? contentType.substring(0, semi) : contentType)
                .trim()
                .toLowerCase(Locale.ROOT);
        if (media.startsWith("text/")) return true;
        return media.equals("application/javascript")
                || media.equals("application/ecmascript")
                || media.equals("application/json")
                || media.equals("application/xml")
                || media.equals("application/xhtml+xml")
                || media.equals("image/svg+xml")
                || media.endsWith("+json")
                || media.endsWith("+xml");
    }

    /** RFC 9110 §12.5.3 / §12.4.2 준수 Accept-Encoding 협상 (대소문자 무시, q-value 처리). */
    static boolean acceptsGzip(List<String> headerValues) {
        if (headerValues == null || headerValues.isEmpty()) return false;
        boolean accepted = false;
        boolean rejected = false;
        for (String header : headerValues) {
            if (header == null || header.isBlank()) continue;
            for (String rawItem : header.split(",")) {
                String item = rawItem.trim();
                if (item.isEmpty()) continue;
                String[] parts = item.split(";");
                String coding = parts[0].trim().toLowerCase(Locale.ROOT);
                if (!coding.equals("gzip")) continue;

                double q = 1.0;
                boolean sawQ = false;
                boolean valid = true;
                for (int i = 1; i < parts.length; i++) {
                    String param = parts[i].trim();
                    if (param.isEmpty()) continue;
                    int eq = param.indexOf('=');
                    if (eq < 0) continue;
                    String k = param.substring(0, eq).trim().toLowerCase(Locale.ROOT);
                    if (k.equals("q")) {
                        if (sawQ) {
                            valid = false;
                            break;
                        }
                        sawQ = true;
                        double parsed = parseQValue(param.substring(eq + 1));
                        if (parsed < 0.0) {
                            valid = false;
                            break;
                        }
                        q = parsed;
                    }
                }
                if (!valid) continue;
                if (q == 0.0) {
                    rejected = true;
                } else if (q > 0.0) {
                    accepted = true;
                }
            }
        }
        return accepted && !rejected;
    }

    private static double parseQValue(String raw) {
        if (raw == null) return -1.0;
        String s = raw.trim();
        int len = s.length();
        if (len == 0 || len > 16) return -1.0;
        char first = s.charAt(0);
        if (first == '0') {
            if (len == 1) return 0.0;
            if (s.charAt(1) != '.') return -1.0;
            for (int i = 2; i < len; i++) {
                char c = s.charAt(i);
                if (c < '0' || c > '9') return -1.0;
            }
            return Double.parseDouble(s);
        }
        if (first == '1') {
            if (len == 1) return 1.0;
            if (s.charAt(1) != '.') return -1.0;
            for (int i = 2; i < len; i++) {
                if (s.charAt(i) != '0') return -1.0;
            }
            return 1.0;
        }
        return -1.0;
    }

    static void addVaryHeader(Headers headers, String token) {
        List<String> existing = headers.get("Vary");
        List<String> values = new ArrayList<>();
        boolean present = false;
        if (existing != null) {
            for (String raw : existing) {
                if (raw == null) continue;
                for (String part : raw.split(",")) {
                    String v = part.trim();
                    if (v.isEmpty()) continue;
                    if (v.equalsIgnoreCase(token)) {
                        if (!present) {
                            values.add(token);
                            present = true;
                        }
                    } else if (!containsIgnoreCase(values, v)) {
                        values.add(v);
                    }
                }
            }
        }
        if (!present) {
            values.add(token);
        }
        headers.set("Vary", String.join(", ", values));
    }

    private static boolean containsIgnoreCase(List<String> list, String target) {
        for (String s : list) {
            if (s.equalsIgnoreCase(target)) return true;
        }
        return false;
    }

    private static byte[] gzip(byte[] data) throws IOException {
        ByteArrayOutputStream baos = new ByteArrayOutputStream(Math.max(64, data.length / 2));
        try (GZIPOutputStream gos = new GZIPOutputStream(baos)) {
            gos.write(data);
        }
        return baos.toByteArray();
    }

    // --------------------------------------------------------------- static

    private static void staticFile(HttpExchange ex) throws IOException {
        try {
            addSecurityHeaders(ex);
            String method = ex.getRequestMethod();
            if (frontendDir == null || (!method.equals("GET") && !method.equals("HEAD"))) {
                error(ex, 404, "not found");
                return;
            }
            String p = java.net.URLDecoder.decode(ex.getRequestURI().getPath(), StandardCharsets.UTF_8);
            if (p.endsWith("/")) p += "index.html";
            String rel = p.startsWith("/") ? p.substring(1) : p;
            Path f = frontendDir.resolve(rel).normalize();
            if (!f.startsWith(frontendDir) || !Files.isRegularFile(f)) {
                error(ex, 404, "not found");
                return;
            }
            ex.getResponseHeaders().set("Cache-Control", "no-cache");
            send(ex, 200, mime(f.getFileName().toString()), Files.readAllBytes(f));
        } catch (IllegalArgumentException e) {
            error(ex, 400, "invalid path");
        } catch (Exception e) {
            e.printStackTrace();
            error(ex, 500, "internal error");
        }
    }

    private static String mime(String name) {
        String n = name.toLowerCase(Locale.ROOT);
        if (n.endsWith(".html")) return "text/html; charset=utf-8";
        if (n.endsWith(".css")) return "text/css; charset=utf-8";
        if (n.endsWith(".js") || n.endsWith(".mjs")) return "text/javascript; charset=utf-8";
        if (n.endsWith(".json")) return "application/json; charset=utf-8";
        if (n.endsWith(".xml")) return "application/xml; charset=utf-8";
        if (n.endsWith(".txt")) return "text/plain; charset=utf-8";
        if (n.endsWith(".svg")) return "image/svg+xml";
        if (n.endsWith(".png")) return "image/png";
        if (n.endsWith(".webp")) return "image/webp";
        if (n.endsWith(".gif")) return "image/gif";
        if (n.endsWith(".jpg") || n.endsWith(".jpeg")) return "image/jpeg";
        if (n.endsWith(".ico")) return "image/x-icon";
        if (n.endsWith(".woff2")) return "font/woff2";
        if (n.endsWith(".woff")) return "font/woff";
        if (n.endsWith(".ttf")) return "font/ttf";
        if (n.endsWith(".pdf")) return "application/pdf";
        if (n.endsWith(".zip")) return "application/zip";
        if (n.endsWith(".gz")) return "application/gzip";
        if (n.endsWith(".mp3")) return "audio/mpeg";
        if (n.endsWith(".mp4")) return "video/mp4";
        return "application/octet-stream";
    }

    private static String env(String k, String d) {
        String v = System.getenv(k);
        return v == null || v.isBlank() ? d : v;
    }
}
