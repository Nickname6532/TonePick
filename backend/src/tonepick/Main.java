package tonepick;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Map;
import java.util.concurrent.Executors;

/**
 * TonePick 백엔드 (JDK 내장 HTTP 서버, 외부 의존성 없음).
 *
 * 환경 변수
 *   PORT                    기본 8080
 *   TONEPICK_DATA_DIR       기본 backend/data
 *   TONEPICK_FRONTEND_DIR   지정하면 같은 서버가 프론트엔드 정적 파일도 서빙 (기본 ../frontend 가 있으면 사용)
 *   TONEPICK_CORS_ORIGIN    기본 *  (프론트엔드를 다른 포트/도메인에서 띄울 때 사용)
 *   TONEPICK_ADMIN_TOKEN    지정하면 기타 등록/요청 상태 변경 시 X-Admin-Token 헤더 필요
 */
public final class Main {
    private static final int MAX_BODY = 256 * 1024;

    private static Store store;
    private static Path frontendDir;
    private static String cors;
    private static String adminToken;

    public static void main(String[] args) throws Exception {
        int port = Integer.parseInt(env("PORT", "8080"));
        Path data = Path.of(env("TONEPICK_DATA_DIR", "backend/data")).toAbsolutePath().normalize();
        Path fe = Path.of(env("TONEPICK_FRONTEND_DIR", "frontend")).toAbsolutePath().normalize();
        frontendDir = Files.isDirectory(fe) ? fe : null;
        cors = env("TONEPICK_CORS_ORIGIN", "*");
        adminToken = env("TONEPICK_ADMIN_TOKEN", "");
        store = new Store(data);

        HttpServer server = HttpServer.create(new InetSocketAddress(port), 0);
        server.createContext("/api/", Main::api);
        server.createContext("/", Main::staticFile);
        server.setExecutor(Executors.newFixedThreadPool(8));
        server.start();
        System.out.println("TonePick backend  http://localhost:" + port + "/api/health");
        System.out.println("data     : " + data);
        System.out.println("frontend : " + (frontendDir == null ? "(not served)" : frontendDir));
    }

    // ------------------------------------------------------------------ API

    private static void api(HttpExchange ex) throws IOException {
        try {
            addCors(ex);
            String method = ex.getRequestMethod();
            if (method.equals("OPTIONS")) {
                ex.sendResponseHeaders(204, -1);
                ex.close();
                return;
            }
            String path = ex.getRequestURI().getPath();
            String query = ex.getRequestURI().getRawQuery();

            if (path.equals("/api/health") && method.equals("GET")) {
                json(ex, 200, "{\"status\":\"ok\"}");
            } else if (path.equals("/api/manufacturers") && method.equals("GET")) {
                json(ex, 200, store.manufacturersJson());
            } else if (path.equals("/api/used-market") && method.equals("GET")) {
                json(ex, 200, store.usedMarketJson());
            } else if (path.equals("/api/guitars") && method.equals("GET")) {
                json(ex, 200, Json.write(store.guitars(queryParam(query, "brand"))));
            } else if (path.equals("/api/guitars") && method.equals("POST")) {
                requireAdmin(ex);
                Map<String, Object> g = Json.parseObject(body(ex));
                requireText(g, "id", 80);
                requireText(g, "brand", 80);
                requireText(g, "model", 160);
                store.addGuitar(g);
                json(ex, 201, "{\"ok\":true}");
            } else if (path.equals("/api/requests") && method.equals("GET")) {
                json(ex, 200, Json.write(store.requests()));
            } else if (path.equals("/api/requests") && method.equals("POST")) {
                Map<String, Object> r = Json.parseObject(body(ex));
                requireText(r, "id", 80);
                requireText(r, "brand", 80);
                requireText(r, "model", 160);
                r.putIfAbsent("status", "pending");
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
        } catch (SecurityException e) {
            error(ex, 403, e.getMessage());
        } catch (IllegalArgumentException e) {
            error(ex, 400, e.getMessage());
        } catch (Exception e) {
            e.printStackTrace();
            error(ex, 500, "internal error");
        }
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
        h.set("Access-Control-Allow-Methods", "GET, POST, PATCH, OPTIONS");
        h.set("Access-Control-Allow-Headers", "Content-Type, X-Admin-Token");
    }

    private static void json(HttpExchange ex, int code, String body) throws IOException {
        send(ex, code, "application/json; charset=utf-8", body.getBytes(StandardCharsets.UTF_8));
    }

    private static void error(HttpExchange ex, int code, String msg) throws IOException {
        json(ex, code, Json.write(Map.of("error", msg == null ? "error" : msg)));
    }

    private static void send(HttpExchange ex, int code, String type, byte[] data) throws IOException {
        ex.getResponseHeaders().set("Content-Type", type);
        ex.sendResponseHeaders(code, data.length);
        try (OutputStream os = ex.getResponseBody()) {
            os.write(data);
        }
    }

    // --------------------------------------------------------------- static

    private static void staticFile(HttpExchange ex) throws IOException {
        if (frontendDir == null || !ex.getRequestMethod().equals("GET")) {
            error(ex, 404, "not found");
            return;
        }
        String p = java.net.URLDecoder.decode(ex.getRequestURI().getPath(), StandardCharsets.UTF_8);
        if (p.endsWith("/")) p += "index.html";
        Path f = frontendDir.resolve(p.substring(1)).normalize();
        if (!f.startsWith(frontendDir) || !Files.isRegularFile(f)) {
            error(ex, 404, "not found");
            return;
        }
        ex.getResponseHeaders().set("Cache-Control", "no-cache");
        send(ex, 200, mime(f.getFileName().toString()), Files.readAllBytes(f));
    }

    private static String mime(String name) {
        String n = name.toLowerCase();
        if (n.endsWith(".html")) return "text/html; charset=utf-8";
        if (n.endsWith(".css")) return "text/css; charset=utf-8";
        if (n.endsWith(".js")) return "text/javascript; charset=utf-8";
        if (n.endsWith(".json")) return "application/json; charset=utf-8";
        if (n.endsWith(".svg")) return "image/svg+xml";
        if (n.endsWith(".png")) return "image/png";
        if (n.endsWith(".ico")) return "image/x-icon";
        return "application/octet-stream";
    }

    private static String env(String k, String d) {
        String v = System.getenv(k);
        return v == null || v.isBlank() ? d : v;
    }
}
