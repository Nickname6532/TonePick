package tonepick;

import com.sun.net.httpserver.Headers;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Semaphore;
import java.util.concurrent.SynchronousQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.regex.Pattern;
import java.util.zip.GZIPOutputStream;

/**
 * TonePick 백엔드 (JDK 내장 HTTP 서버 + PostgreSQL 보안 인증).
 *
 * 환경 변수
 *   PORT                                  기본 8080
 *   TONEPICK_DATA_DIR                     기본 backend/data
 *   TONEPICK_FRONTEND_DIR                 지정하면 같은 서버가 프론트엔드 정적 파일도 서빙 (기본 frontend)
 *   TONEPICK_CORS_ORIGIN                  기본 빈 값(동일 출처 전용, 와일드카드 '*' 금지).
 *                                         필요 시 쉼표 구분 명시적 출처 목록 지정 (예: https://tonepick.kr,http://localhost:5173)
 *   TONEPICK_ADMIN_TOKEN                  관리자 API(POST /api/guitars, GET /api/requests, PATCH /api/requests/{id}) 인증 토큰.
 *                                         미설정 또는 기본 플레이스홀더인 경우 fail-closed(403)로 관리자 엔드포인트 전면 차단
 *   TONEPICK_TRUST_PROXY                  기본 false. true 지정 시에만 X-Forwarded-Proto 신뢰(Secure 쿠키 판단)
 *   TONEPICK_TRUSTED_PROXY_HOPS           기본 0. 앞단 신뢰 프록시 수 N. N>0 이면 X-Forwarded-For 의 오른쪽에서 N번째 값을 클라이언트 IP 로 사용
 *                                         (0 이면 X-Forwarded-For 무시, 소켓 주소 사용. 항목 수가 N 보다 적거나 형식이 이상하면 소켓 주소)
 *   TONEPICK_TRUST_CF_CONNECTING_IP       기본 false. true 이면 CF-Connecting-IP(Cloudflare)를 클라이언트 IP 로 우선 사용 (Cloudflare 뒤에서만 켤 것)
 *   TONEPICK_READ_TIMEOUT_SECONDS         기본 10. 요청 라인·헤더·본문 수신 및 유휴 연결 제한 시간(초) — 느린 연결(slowloris) 방어
 *   TONEPICK_MAX_CONNECTION_SECONDS       기본 30. 요청 처리·응답 전송 최대 시간(초)
 *   TONEPICK_MAX_INFLIGHT                 기본 48. 동시 처리 요청 상한(/api/health 제외). 초과 시 503 + Retry-After
 *   TONEPICK_MAX_THREADS                  기본 64. 연결 처리 스레드 상한
 *   TONEPICK_REQUEST_RATE_LIMIT_MAX       POST /api/requests IP당 윈도우 최대 허용 횟수 (기본 5)
 *   TONEPICK_REQUEST_RATE_LIMIT_WINDOW_SECONDS POST /api/requests 슬라이딩 윈도우 초 (기본 60)
 *   TONEPICK_DB_URL                       기본 jdbc:postgresql://localhost:5432/tonepick
 *   TONEPICK_DB_USER                      기본 현재 OS 사용자명
 *   TONEPICK_DB_PASSWORD                  기본 빈 문자열
 *   TONEPICK_ENC_KEY                      Base64 32바이트 AES-256-GCM 키 (운영 필수)
 *   TONEPICK_BLIND_INDEX_KEY              Base64 32바이트 HMAC-SHA256 Blind Index 키 (운영 필수)
 *   TONEPICK_PASSWORD_PEPPER              (선택) 비밀번호 전처리 Pepper
 *   TONEPICK_COOKIE_SECURE                true 지정 시 세션 쿠키에 Secure 플래그 강제
 */
public final class Main {
    static final int MAX_BODY = 256 * 1024;
    static final int MAX_REQUEST_BODY = 16 * 1024;
    static final int DEFAULT_REQUEST_RATE_LIMIT_MAX = 5;
    static final int DEFAULT_REQUEST_RATE_LIMIT_WINDOW_SECONDS = 60;

    /**
     * gzip 압축 최소 바이트 임계치.
     * 256바이트 미만 응답(예: 0바이트 또는 ~50바이트 /api/health)은 gzip 헤더/트레일러(18B+)로
     * 압축 실익이 없거나 오히려 커지므로 원본을 반환하되, Vary: Accept-Encoding 헤더는 유지한다.
     */
    static final int MIN_GZIP_BYTES = 256;

    private static final Set<String> DISALLOWED_DEFAULT_ADMIN_TOKENS = Set.of(
            "changeme", "change-me", "change_me", "default", "admin", "password",
            "secret", "token", "placeholder", "example", "your-admin-token",
            "your_admin_token", "none", "null"
    );
    private static final Pattern SAFE_IP_PATTERN = Pattern.compile("^[0-9a-fA-F:.%]{1,64}$");

    private final Store store;
    private final Database database;
    private final AuthService authService;
    private final Path frontendDir;
    private final Set<String> allowedCorsOrigins;
    private final String adminToken;
    private final boolean adminEnabled;
    private final boolean forceSecureCookie;
    private final boolean trustProxy;
    private final RateLimiter requestRateLimiter;
    private final NetConfig net;
    private final Semaphore inflight;

    /** 네트워크 계층 보호 설정 (프록시 신뢰, 타임아웃, 동시성 상한). */
    record NetConfig(
            int trustedProxyHops,
            boolean trustCfConnectingIp,
            int readTimeoutSeconds,
            int connectionMaxSeconds,
            int maxInflight,
            int maxThreads
    ) {
        static NetConfig defaults() {
            return new NetConfig(0, false, 10, 30, 48, 64);
        }
    }

    record ServerConfig(
            int port,
            Store store,
            Database database,
            AuthService authService,
            Path frontendDir,
            String corsOriginEnv,
            String adminToken,
            boolean forceSecureCookie,
            boolean trustProxy,
            RateLimiter requestRateLimiter,
            NetConfig net
    ) {
        ServerConfig(int port, Store store, Database database, AuthService authService, Path frontendDir,
                     String corsOriginEnv, String adminToken, boolean forceSecureCookie, boolean trustProxy,
                     RateLimiter requestRateLimiter) {
            this(port, store, database, authService, frontendDir, corsOriginEnv, adminToken,
                    forceSecureCookie, trustProxy, requestRateLimiter, NetConfig.defaults());
        }
    }

    Main(ServerConfig cfg) {
        this.store = cfg.store();
        this.database = cfg.database();
        this.authService = cfg.authService();
        this.frontendDir = cfg.frontendDir();
        this.allowedCorsOrigins = parseAllowedCorsOrigins(cfg.corsOriginEnv());
        String trimmedAdmin = cfg.adminToken() == null ? "" : cfg.adminToken().trim();
        this.adminEnabled = isValidAdminToken(trimmedAdmin);
        this.adminToken = this.adminEnabled ? trimmedAdmin : "";
        this.forceSecureCookie = cfg.forceSecureCookie();
        this.trustProxy = cfg.trustProxy();
        this.requestRateLimiter = cfg.requestRateLimiter() != null
                ? cfg.requestRateLimiter()
                : new RateLimiter(DEFAULT_REQUEST_RATE_LIMIT_MAX,
                        Duration.ofSeconds(DEFAULT_REQUEST_RATE_LIMIT_WINDOW_SECONDS));
        this.net = cfg.net() != null ? cfg.net() : NetConfig.defaults();
        this.inflight = new Semaphore(Math.max(1, this.net.maxInflight()));
    }

    static HttpServer startServer(ServerConfig cfg) throws IOException {
        Main app = new Main(cfg);
        if (!app.adminEnabled) {
            System.err.println("[TonePick Security] WARNING: TONEPICK_ADMIN_TOKEN is empty or uses a default placeholder; "
                    + "admin endpoints (POST /api/guitars, GET /api/requests, PATCH /api/requests/{id}) are disabled (fail-closed 403).");
        }
        applyJdkServerTimeouts(app.net);
        HttpServer server = HttpServer.create(new InetSocketAddress(cfg.port()), 0);
        server.createContext("/api/", app::api);
        server.createContext("/", app::staticFile);
        server.setExecutor(newBoundedExecutor(app.net));
        server.start();
        return server;
    }

    /**
     * JDK 내장 서버의 요청/응답 타임아웃은 서버 생성 전에 시스템 프로퍼티로만 지정할 수 있다.
     * (미지정 시 무제한이라 본문을 보내지 않는 연결이 스레드 풀을 고갈시킨다.)
     */
    private static void applyJdkServerTimeouts(NetConfig net) {
        int read = Math.max(1, net.readTimeoutSeconds());
        int conn = Math.max(read, net.connectionMaxSeconds());
        System.setProperty("sun.net.httpserver.maxReqTime", Integer.toString(read));
        System.setProperty("sun.net.httpserver.maxRspTime", Integer.toString(conn));
        System.setProperty("sun.net.httpserver.idleInterval", Integer.toString(read));
    }

    private static ExecutorService newBoundedExecutor(NetConfig net) {
        AtomicInteger seq = new AtomicInteger();
        int max = Math.max(8, net.maxThreads());
        ThreadPoolExecutor pool = new ThreadPoolExecutor(8, max, 30, TimeUnit.SECONDS,
                new SynchronousQueue<>(), r -> {
                    Thread t = new Thread(r, "tonepick-http-" + seq.incrementAndGet());
                    t.setDaemon(true);
                    return t;
                }, (r, executor) -> {
                    // 스레드 상한 초과: 대기열을 쌓지 않고 폐기(연결은 JDK 타임아웃이 정리). 정상 경로의 503 은 api()/staticFile() 에서 처리.
                    System.err.println("[TonePick] connection dropped: thread pool saturated");
                });
        return pool;
    }

    /** 서버 중지 + 스레드 풀 정리 (테스트/종료 훅용). */
    static void stopServer(HttpServer server) {
        server.stop(0);
        if (server.getExecutor() instanceof ExecutorService es) {
            es.shutdownNow();
        }
    }

    public static void main(String[] args) throws Exception {
        int port = Integer.parseInt(env("PORT", "8080"));
        Path data = Path.of(env("TONEPICK_DATA_DIR", "backend/data")).toAbsolutePath().normalize();
        Path fe = Path.of(env("TONEPICK_FRONTEND_DIR", "frontend")).toAbsolutePath().normalize();
        Path frontendDir = Files.isDirectory(fe) ? fe : null;
        String corsOriginEnv = env("TONEPICK_CORS_ORIGIN", "");
        String adminToken = env("TONEPICK_ADMIN_TOKEN", "");
        boolean forceSecureCookie = env("TONEPICK_COOKIE_SECURE", "false").equalsIgnoreCase("true");
        boolean trustProxy = env("TONEPICK_TRUST_PROXY", "false").equalsIgnoreCase("true");
        NetConfig net = new NetConfig(
                parseNonNegativeIntEnv("TONEPICK_TRUSTED_PROXY_HOPS", 0),
                env("TONEPICK_TRUST_CF_CONNECTING_IP", "false").equalsIgnoreCase("true"),
                parsePositiveIntEnv("TONEPICK_READ_TIMEOUT_SECONDS", 10),
                parsePositiveIntEnv("TONEPICK_MAX_CONNECTION_SECONDS", 30),
                parsePositiveIntEnv("TONEPICK_MAX_INFLIGHT", 48),
                parsePositiveIntEnv("TONEPICK_MAX_THREADS", 64));
        int rateMax = parsePositiveIntEnv("TONEPICK_REQUEST_RATE_LIMIT_MAX", DEFAULT_REQUEST_RATE_LIMIT_MAX);
        int rateWindowSec = parsePositiveIntEnv("TONEPICK_REQUEST_RATE_LIMIT_WINDOW_SECONDS",
                DEFAULT_REQUEST_RATE_LIMIT_WINDOW_SECONDS);

        Store store = new Store(data);
        CryptoConfig cryptoConfig = CryptoConfig.load(data);
        PasswordHasher passwordHasher = new PasswordHasher(cryptoConfig.passwordPepper());
        PiiCipher piiCipher = new PiiCipher(cryptoConfig);
        Database database = Database.fromEnv(data);
        boolean dbReady = database.tryInitialize();
        AuthService authService = new AuthService(new UserRepository(database), passwordHasher, piiCipher);
        RateLimiter rateLimiter = new RateLimiter(rateMax, Duration.ofSeconds(rateWindowSec));

        ServerConfig cfg = new ServerConfig(
                port, store, database, authService, frontendDir,
                corsOriginEnv, adminToken, forceSecureCookie, trustProxy, rateLimiter, net
        );
        startServer(cfg);

        System.out.println("TonePick backend  http://localhost:" + port + "/api/health");
        System.out.println("data     : " + data);
        System.out.println("frontend : " + (frontendDir == null ? "(not served)" : frontendDir));
        System.out.println("database : " + database.url() + " (" + (dbReady ? "connected" : "unavailable") + ")");
        System.out.println("admin    : " + (isValidAdminToken(adminToken) ? "enabled" : "disabled (fail-closed)"));
        System.out.println("cors     : " + (parseAllowedCorsOrigins(corsOriginEnv).isEmpty() ? "same-origin only" : corsOriginEnv));
    }

    // ------------------------------------------------------------------ API

    private void api(HttpExchange ex) throws IOException {
        String reqPath = ex.getRequestURI().getRawPath();
        boolean gated = reqPath == null || !reqPath.equals("/api/health");
        if (gated && !inflight.tryAcquire()) {
            overloaded(ex);
            return;
        }
        try {
            apiInner(ex);
        } finally {
            if (gated) inflight.release();
        }
    }

    private static void overloaded(HttpExchange ex) throws IOException {
        try {
            addSecurityHeaders(ex);
            ex.getResponseHeaders().set("Retry-After", "5");
            ex.getResponseHeaders().set("Connection", "close");
            error(ex, 503, "server busy");
        } finally {
            ex.close();
        }
    }

    private void apiInner(HttpExchange ex) throws IOException {
        try {
            boolean corsAllowed = addCors(ex);
            addSecurityHeaders(ex);
            String method = ex.getRequestMethod();
            if (method.equals("OPTIONS")) {
                String origin = ex.getRequestHeaders().getFirst("Origin");
                if (origin != null && !origin.isBlank() && !corsAllowed && !isSameOrigin(ex, origin)) {
                    error(ex, 403, "origin not allowed");
                    return;
                }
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
                requireJsonContentType(ex);
                Map<String, Object> req = Json.parseObject(body(ex, MAX_REQUEST_BODY));
                String email = requireStringField(req, "email");
                String password = requireStringField(req, "password");
                String displayName = requireStringField(req, "displayName");
                AuthService.UserProfile created = authService.register(email, password, displayName);
                json(ex, 201, Json.write(created.toJsonMap()));
            } else if (path.equals("/api/auth/login") && method.equals("POST")) {
                noStore(ex);
                requireJsonContentType(ex);
                Map<String, Object> req = Json.parseObject(body(ex, MAX_REQUEST_BODY));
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
                noStore(ex);
                requireAdmin(ex);
                requireJsonContentType(ex);
                Map<String, Object> g = Json.parseObject(body(ex, MAX_BODY));
                requireText(g, "id", 80);
                requireText(g, "brand", 80);
                requireText(g, "model", 160);
                store.addGuitar(g);
                json(ex, 201, "{\"ok\":true}");
            } else if (path.equals("/api/requests") && isRead) {
                noStore(ex);
                requireAdmin(ex);
                json(ex, 200, Json.write(store.requests()));
            } else if (path.equals("/api/requests") && method.equals("POST")) {
                noStore(ex);
                requireJsonContentType(ex);
                checkContentLength(ex, MAX_REQUEST_BODY);
                RateLimiter.Decision decision = requestRateLimiter.checkAndRecord(clientIp(ex));
                if (!decision.allowed()) {
                    ex.getResponseHeaders().set("Retry-After", Long.toString(decision.retryAfterSeconds()));
                    error(ex, 429, "too many requests");
                    return;
                }
                Map<String, Object> raw = Json.parseObject(body(ex, MAX_REQUEST_BODY));
                Map<String, Object> sanitized = RequestValidator.validateAndSanitizeSubmission(raw);
                store.addRequest(sanitized);
                Map<String, Object> publicResponse = new LinkedHashMap<>();
                publicResponse.put("ok", true);
                publicResponse.put("id", sanitized.get("id"));
                publicResponse.put("status", sanitized.get("status"));
                json(ex, 201, Json.write(publicResponse));
            } else if (path.startsWith("/api/requests/") && method.equals("PATCH")) {
                noStore(ex);
                requireAdmin(ex);
                requireJsonContentType(ex);
                String id = java.net.URLDecoder.decode(path.substring("/api/requests/".length()), StandardCharsets.UTF_8);
                String status = Store.str(Json.parseObject(body(ex, MAX_REQUEST_BODY)).get("status"));
                if (!status.equals("pending") && !status.equals("approved") && !status.equals("rejected")) {
                    throw new IllegalArgumentException("status must be pending|approved|rejected");
                }
                if (store.setRequestStatus(id, status)) json(ex, 200, "{\"ok\":true}");
                else error(ex, 404, "request not found");
            } else {
                error(ex, 404, "not found");
            }
        } catch (PayloadTooLargeException e) {
            error(ex, 413, e.getMessage());
        } catch (UnsupportedMediaTypeException e) {
            error(ex, 415, e.getMessage());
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
        } catch (IOException e) {
            // 느린/끊어진 연결(읽기 타임아웃으로 서버가 닫은 경우 포함): 스택트레이스 없이 조용히 정리한다.
            System.err.println("[TonePick] connection closed while handling request: " + e.getClass().getSimpleName());
            try {
                ex.close();
            } catch (RuntimeException ignored) {
                // already closed
            }
        } catch (Exception e) {
            e.printStackTrace();
            error(ex, 500, "internal error");
        }
    }

    private String healthJson() {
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

    // -------------------------------------------------------------- Security

    private void requireAdmin(HttpExchange ex) {
        if (!adminEnabled) {
            throw new SecurityException("admin endpoints disabled");
        }
        String provided = ex.getRequestHeaders().getFirst("X-Admin-Token");
        if (provided == null || !constantTimeEquals(adminToken, provided)) {
            throw new SecurityException("admin token required");
        }
    }

    static boolean isValidAdminToken(String raw) {
        if (raw == null || raw.isBlank()) return false;
        String trimmed = raw.trim();
        String lower = trimmed.toLowerCase(Locale.ROOT);
        if (lower.startsWith("replace_with_")) return false;
        return !DISALLOWED_DEFAULT_ADMIN_TOKENS.contains(lower);
    }

    /** SHA-256 해시 후 MessageDigest.isEqual 로 길이 누출 없이 상수 시간 비교한다. */
    static boolean constantTimeEquals(String expected, String actual) {
        if (expected == null || actual == null) return false;
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            byte[] expectedHash = md.digest(expected.getBytes(StandardCharsets.UTF_8));
            md.reset();
            byte[] actualHash = md.digest(actual.getBytes(StandardCharsets.UTF_8));
            return MessageDigest.isEqual(expectedHash, actualHash);
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256 unavailable", e);
        }
    }

    String clientIp(HttpExchange ex) {
        InetSocketAddress remote = ex.getRemoteAddress();
        String socketIp;
        if (remote == null) {
            socketIp = "unknown";
        } else {
            InetAddress addr = remote.getAddress();
            socketIp = addr != null ? addr.getHostAddress() : remote.getHostString();
        }
        Headers h = ex.getRequestHeaders();
        return resolveClientIp(socketIp,
                joinHeader(h.get("X-Forwarded-For")),
                h.getFirst("CF-Connecting-IP"),
                net.trustedProxyHops(),
                net.trustCfConnectingIp());
    }

    private static String joinHeader(List<String> values) {
        return values == null || values.isEmpty() ? null : String.join(",", values);
    }

    /**
     * 클라이언트 IP 결정. 기본(hops=0)은 소켓 주소만 사용한다.
     * hops=N(>0) 이면 X-Forwarded-For 의 오른쪽에서 N번째 값(신뢰 프록시가 덧붙인 값)을 사용하고,
     * 왼쪽 값(클라이언트가 위조 가능)은 사용하지 않는다. 항목이 모자라거나 형식이 올바르지 않으면 소켓 주소로 폴백한다.
     */
    static String resolveClientIp(String socketIp, String xForwardedFor, String cfConnectingIp,
                                  int trustedProxyHops, boolean trustCfConnectingIp) {
        if (trustCfConnectingIp && cfConnectingIp != null) {
            String cf = cfConnectingIp.trim();
            if (SAFE_IP_PATTERN.matcher(cf).matches()) return cf;
        }
        if (trustedProxyHops > 0 && xForwardedFor != null && !xForwardedFor.isBlank()) {
            String[] parts = xForwardedFor.split(",");
            int idx = parts.length - trustedProxyHops;
            if (idx >= 0) {
                String candidate = parts[idx].trim();
                if (SAFE_IP_PATTERN.matcher(candidate).matches()) return candidate;
            }
        }
        return socketIp;
    }

    static Set<String> parseAllowedCorsOrigins(String raw) {
        if (raw == null || raw.isBlank()) {
            return Collections.emptySet();
        }
        Set<String> origins = new LinkedHashSet<>();
        for (String part : raw.split(",")) {
            String candidate = part.trim();
            if (candidate.isEmpty()) continue;
            if (candidate.equals("*")) {
                System.err.println("[TonePick Security] WARNING: Wildcard '*' in TONEPICK_CORS_ORIGIN is disallowed and ignored.");
                continue;
            }
            while (candidate.endsWith("/")) {
                candidate = candidate.substring(0, candidate.length() - 1);
            }
            try {
                URI uri = URI.create(candidate);
                String scheme = uri.getScheme();
                String host = uri.getHost();
                if (scheme != null && host != null && !host.isBlank()
                        && (scheme.equalsIgnoreCase("http") || scheme.equalsIgnoreCase("https"))
                        && (uri.getRawPath() == null || uri.getRawPath().isEmpty())
                        && uri.getRawQuery() == null
                        && uri.getRawFragment() == null) {
                    origins.add(candidate);
                } else {
                    System.err.println("[TonePick Security] WARNING: Ignoring invalid CORS origin: " + candidate);
                }
            } catch (IllegalArgumentException e) {
                System.err.println("[TonePick Security] WARNING: Ignoring invalid CORS origin: " + candidate);
            }
        }
        return Collections.unmodifiableSet(origins);
    }

    private boolean addCors(HttpExchange ex) {
        Headers h = ex.getResponseHeaders();
        if (!allowedCorsOrigins.isEmpty()) {
            addVaryHeader(h, "Origin");
        }
        String origin = ex.getRequestHeaders().getFirst("Origin");
        if (origin == null || origin.isBlank()) {
            return false;
        }
        String trimmed = origin.trim();
        if (!allowedCorsOrigins.contains(trimmed)) {
            return false;
        }
        h.set("Access-Control-Allow-Origin", trimmed);
        h.set("Access-Control-Allow-Credentials", "true");
        h.set("Access-Control-Allow-Methods", "GET, POST, PATCH, OPTIONS");
        h.set("Access-Control-Allow-Headers", "Content-Type, X-Admin-Token");
        return true;
    }

    private boolean isSameOrigin(HttpExchange ex, String originHeader) {
        String host = ex.getRequestHeaders().getFirst("Host");
        if (host == null || host.isBlank()) return false;
        try {
            URI origin = URI.create(originHeader.trim());
            if (origin.getHost() == null) return false;
            String originAuthority = origin.getPort() > 0
                    ? origin.getHost() + ":" + origin.getPort()
                    : origin.getHost();
            return originAuthority.equalsIgnoreCase(host.trim());
        } catch (IllegalArgumentException e) {
            return false;
        }
    }

    private static void addSecurityHeaders(HttpExchange ex) {
        var h = ex.getResponseHeaders();
        h.set("X-Content-Type-Options", "nosniff");
        h.set("Referrer-Policy", "strict-origin-when-cross-origin");
        h.set("X-Frame-Options", "DENY");
    }

    // -------------------------------------------------------------- Helpers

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

    private void setSessionCookie(HttpExchange ex, String token, long maxAgeSeconds) {
        StringBuilder cookie = new StringBuilder();
        cookie.append(AuthService.SESSION_COOKIE_NAME).append('=').append(token);
        cookie.append("; HttpOnly; SameSite=Lax; Path=/; Max-Age=").append(maxAgeSeconds);
        if (isSecureRequest(ex)) {
            cookie.append("; Secure");
        }
        ex.getResponseHeaders().add("Set-Cookie", cookie.toString());
    }

    private void clearSessionCookie(HttpExchange ex) {
        StringBuilder cookie = new StringBuilder();
        cookie.append(AuthService.SESSION_COOKIE_NAME).append("=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0");
        if (isSecureRequest(ex)) {
            cookie.append("; Secure");
        }
        ex.getResponseHeaders().add("Set-Cookie", cookie.toString());
    }

    private boolean isSecureRequest(HttpExchange ex) {
        if (forceSecureCookie) return true;
        if (!trustProxy) return false;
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

    /** JSON 본문 엔드포인트는 Content-Type: application/json 만 허용한다 (교차 출처 text/plain "단순 요청" 차단). */
    static void requireJsonContentType(HttpExchange ex) {
        String ct = ex.getRequestHeaders().getFirst("Content-Type");
        if (!isJsonMediaType(ct)) {
            throw new UnsupportedMediaTypeException("content-type must be application/json");
        }
    }

    static boolean isJsonMediaType(String contentType) {
        if (contentType == null) return false;
        int semi = contentType.indexOf(';');
        String media = (semi >= 0 ? contentType.substring(0, semi) : contentType).trim().toLowerCase(Locale.ROOT);
        return media.equals("application/json");
    }

    private static void checkContentLength(HttpExchange ex, int maxBytes) {
        String cl = ex.getRequestHeaders().getFirst("Content-Length");
        if (cl == null || cl.isBlank()) return;
        try {
            long len = Long.parseLong(cl.trim());
            if (len > maxBytes) {
                throw new PayloadTooLargeException("payload too large");
            }
        } catch (NumberFormatException ignored) {
            // Stream read below enforces exact byte cap regardless of malformed header.
        }
    }

    private static String body(HttpExchange ex, int maxBytes) throws IOException {
        checkContentLength(ex, maxBytes);
        try (InputStream in = ex.getRequestBody()) {
            byte[] b = in.readNBytes(maxBytes + 1);
            if (b.length > maxBytes) {
                throw new PayloadTooLargeException("payload too large");
            }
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

    private void staticFile(HttpExchange ex) throws IOException {
        if (!inflight.tryAcquire()) {
            overloaded(ex);
            return;
        }
        try {
            staticFileInner(ex);
        } finally {
            inflight.release();
        }
    }

    private void staticFileInner(HttpExchange ex) throws IOException {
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

    private static int parsePositiveIntEnv(String key, int fallback) {
        String raw = System.getenv(key);
        if (raw == null || raw.isBlank()) return fallback;
        try {
            int parsed = Integer.parseInt(raw.trim());
            return parsed > 0 ? parsed : fallback;
        } catch (NumberFormatException e) {
            return fallback;
        }
    }

    private static int parseNonNegativeIntEnv(String key, int fallback) {
        String raw = System.getenv(key);
        if (raw == null || raw.isBlank()) return fallback;
        try {
            int parsed = Integer.parseInt(raw.trim());
            return parsed >= 0 ? parsed : fallback;
        } catch (NumberFormatException e) {
            return fallback;
        }
    }

    private static String env(String k, String d) {
        String v = System.getenv(k);
        return v == null || v.isBlank() ? d : v;
    }

    static final class UnsupportedMediaTypeException extends RuntimeException {
        private static final long serialVersionUID = 1L;
        UnsupportedMediaTypeException(String message) {
            super(message);
        }
    }

    static final class PayloadTooLargeException extends RuntimeException {
        private static final long serialVersionUID = 1L;
        PayloadTooLargeException(String message) {
            super(message);
        }
    }
}
