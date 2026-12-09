package tonepick;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.sql.SQLException;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayDeque;
import java.util.Base64;
import java.util.Collections;
import java.util.Deque;
import java.util.IdentityHashMap;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Pattern;

/**
 * TonePick 보안 사용자 인증 서비스.
 *
 * - 비밀번호: Argon2id 단방향 해싱 (PHC 포맷, 상수 시간 비교, 타이밍 공격 방지 더미 검증)
 * - PII(이메일·표시 이름): AES-256-GCM AEAD + user_id/컬럼명 AAD 바인딩
 * - 이메일 중복·검색: HMAC-SHA256 Blind Index (DB에 이메일 평문 미저장)
 * - 세션: 256-bit SecureRandom 토큰 발급, DB에는 SHA-256 해시만 저장
 * - 브루트포스 방어: 5회 연속 실패 시 계정 임시 잠금
 */
final class AuthService {
    static final String SESSION_COOKIE_NAME = "tonepick_session";
    static final int DEFAULT_MAX_FAILED_ATTEMPTS = 5;
    static final Duration DEFAULT_LOCKOUT_DURATION = Duration.ofMinutes(15);
    static final Duration DEFAULT_SESSION_TTL = Duration.ofDays(7);

    private static final int MAX_EMAIL_LENGTH = 254;
    private static final int MAX_DISPLAY_NAME_LENGTH = 80;
    private static final int SESSION_TOKEN_BYTES = 32;
    private static final Pattern EMAIL_PATTERN = Pattern.compile("^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$");
    private static final SecureRandom SECURE_RANDOM = new SecureRandom();
    private static final Base64.Encoder B64_URL = Base64.getUrlEncoder().withoutPadding();

    private final UserRepository repo;
    private final PasswordHasher hasher;
    private final PiiCipher cipher;
    private final int maxFailedAttempts;
    private final Duration lockoutDuration;
    private final Duration sessionTtl;

    AuthService(UserRepository repo, PasswordHasher hasher, PiiCipher cipher) {
        this(repo, hasher, cipher, DEFAULT_MAX_FAILED_ATTEMPTS, DEFAULT_LOCKOUT_DURATION, DEFAULT_SESSION_TTL);
    }

    AuthService(UserRepository repo,
                PasswordHasher hasher,
                PiiCipher cipher,
                int maxFailedAttempts,
                Duration lockoutDuration,
                Duration sessionTtl) {
        this.repo = repo;
        this.hasher = hasher;
        this.cipher = cipher;
        this.maxFailedAttempts = maxFailedAttempts;
        this.lockoutDuration = lockoutDuration;
        this.sessionTtl = sessionTtl;
    }

    record UserProfile(UUID id, String email, String displayName, Instant createdAt) {
        Map<String, Object> toJsonMap() {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("id", id.toString());
            m.put("email", email);
            m.put("displayName", displayName);
            m.put("createdAt", createdAt.toString());
            return m;
        }
    }

    record LoginResult(UserProfile user, String sessionToken, Instant expiresAt, long maxAgeSeconds) {}

    UserProfile register(String rawEmail, String password, String rawDisplayName) {
        String email = validateAndNormalizeEmail(rawEmail);
        String displayName = validateDisplayName(rawDisplayName);
        PasswordHasher.validatePolicy(password);

        UUID userId = UUID.randomUUID();
        byte[] blindIndex = cipher.emailBlindIndex(email);
        String emailEncrypted = cipher.encrypt(userId, "email", email);
        String displayNameEncrypted = cipher.encrypt(userId, "display_name", displayName);
        String passwordHash = hasher.hash(password);

        try {
            UserRepository.UserRecord saved = repo.insertUser(
                    userId,
                    blindIndex,
                    emailEncrypted,
                    displayNameEncrypted,
                    passwordHash,
                    cipher.activeKeyVersion());
            return new UserProfile(saved.id(), email, displayName, saved.createdAt());
        } catch (UserRepository.DuplicateEmailException e) {
            throw new AuthException(409, "email already registered");
        } catch (SQLException e) {
            throw mapSqlException(e);
        }
    }

    LoginResult login(String rawEmail, String password) {
        String email = validateLoginEmail(rawEmail);
        if (password == null || password.isEmpty()) {
            throw new IllegalArgumentException("password is required");
        }

        byte[] blindIndex = cipher.emailBlindIndex(email);
        Optional<UserRepository.UserRecord> found;
        try {
            found = repo.findUserByEmailBlindIndex(blindIndex);
        } catch (SQLException e) {
            throw mapSqlException(e);
        }

        if (found.isEmpty()) {
            // 이메일 존재 여부 타이밍 노출 완화
            hasher.verifyDummy(password);
            throw new AuthException(401, "invalid email or password");
        }

        UserRepository.UserRecord user = found.get();
        Instant now = Instant.now();
        if (user.lockedUntil() != null && user.lockedUntil().isAfter(now)) {
            long retryAfter = Math.max(1L, Duration.between(now, user.lockedUntil()).toSeconds());
            throw new AuthException(429, "account temporarily locked due to too many failed attempts", retryAfter);
        }

        boolean valid = hasher.verify(password, user.passwordHash());
        if (!valid) {
            try {
                repo.recordFailedLogin(user.id(), maxFailedAttempts, lockoutDuration);
            } catch (SQLException e) {
                throw mapSqlException(e);
            }
            throw new AuthException(401, "invalid email or password");
        }

        try {
            if (user.failedLoginAttempts() > 0 || user.lockedUntil() != null) {
                repo.resetLoginFailures(user.id());
            }
            if (hasher.needsRehash(user.passwordHash())) {
                repo.updatePasswordHash(user.id(), hasher.hash(password));
            }

            String rawToken = generateSessionToken();
            byte[] tokenHash = hashSessionToken(rawToken);
            Instant expiresAt = Instant.now().plus(sessionTtl);
            repo.createSession(tokenHash, user.id(), expiresAt);

            UserProfile profile = decryptProfile(user);
            return new LoginResult(profile, rawToken, expiresAt, sessionTtl.toSeconds());
        } catch (SQLException e) {
            throw mapSqlException(e);
        }
    }

    UserProfile authenticate(String rawSessionToken) {
        if (rawSessionToken == null || rawSessionToken.isBlank()) {
            throw new AuthException(401, "authentication required");
        }
        byte[] tokenHash = hashSessionToken(rawSessionToken.trim());
        try {
            Optional<UserRepository.SessionRecord> sessionOpt = repo.findValidSession(tokenHash);
            if (sessionOpt.isEmpty()) {
                throw new AuthException(401, "invalid or expired session");
            }
            Optional<UserRepository.UserRecord> userOpt = repo.findUserById(sessionOpt.get().userId());
            if (userOpt.isEmpty()) {
                throw new AuthException(401, "invalid or expired session");
            }
            return decryptProfile(userOpt.get());
        } catch (SQLException e) {
            throw mapSqlException(e);
        }
    }

    void logout(String rawSessionToken) {
        if (rawSessionToken == null || rawSessionToken.isBlank()) {
            return;
        }
        byte[] tokenHash = hashSessionToken(rawSessionToken.trim());
        try {
            repo.deleteSession(tokenHash);
        } catch (SQLException e) {
            throw mapSqlException(e);
        }
    }

    private UserProfile decryptProfile(UserRepository.UserRecord user) {
        String email = cipher.decrypt(user.id(), "email", user.emailEncrypted());
        String displayName = cipher.decrypt(user.id(), "display_name", user.displayNameEncrypted());
        return new UserProfile(user.id(), email, displayName, user.createdAt());
    }

    static String generateSessionToken() {
        byte[] bytes = new byte[SESSION_TOKEN_BYTES];
        SECURE_RANDOM.nextBytes(bytes);
        return B64_URL.encodeToString(bytes);
    }

    static byte[] hashSessionToken(String rawToken) {
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            return md.digest(rawToken.getBytes(StandardCharsets.UTF_8));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256 unavailable", e);
        }
    }

    private static String validateAndNormalizeEmail(String rawEmail) {
        if (rawEmail == null) {
            throw new IllegalArgumentException("email is required");
        }
        String normalized = PiiCipher.normalizeEmail(rawEmail);
        if (normalized.isEmpty() || normalized.length() > MAX_EMAIL_LENGTH || containsControlChar(normalized)) {
            throw new IllegalArgumentException("invalid email");
        }
        if (!EMAIL_PATTERN.matcher(normalized).matches()) {
            throw new IllegalArgumentException("invalid email format");
        }
        return normalized;
    }

    private static String validateLoginEmail(String rawEmail) {
        if (rawEmail == null) {
            throw new IllegalArgumentException("email is required");
        }
        String normalized = PiiCipher.normalizeEmail(rawEmail);
        if (normalized.isEmpty() || normalized.length() > MAX_EMAIL_LENGTH || containsControlChar(normalized)) {
            throw new IllegalArgumentException("invalid email");
        }
        return normalized;
    }

    private static String validateDisplayName(String rawDisplayName) {
        if (rawDisplayName == null) {
            throw new IllegalArgumentException("displayName is required");
        }
        String trimmed = rawDisplayName.trim();
        if (trimmed.isEmpty() || trimmed.length() > MAX_DISPLAY_NAME_LENGTH || containsControlChar(trimmed)) {
            throw new IllegalArgumentException("invalid displayName");
        }
        return trimmed;
    }

    private static boolean containsControlChar(String s) {
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c < 0x20 || c == 0x7F) return true;
        }
        return false;
    }

    static AuthException mapSqlException(SQLException e) {
        if (e == null) {
            return new AuthException(503, "authentication database unavailable");
        }
        Set<Throwable> visited = Collections.newSetFromMap(new IdentityHashMap<>());
        Deque<Throwable> queue = new ArrayDeque<>();
        queue.add(e);
        boolean sawExplicitSqlState = false;

        while (!queue.isEmpty()) {
            Throwable cur = queue.poll();
            if (cur == null || !visited.add(cur)) {
                continue;
            }
            if (cur instanceof SQLException sqlEx) {
                String state = sqlEx.getSQLState();
                if (state != null && !state.isBlank()) {
                    sawExplicitSqlState = true;
                    if (isUnavailableSqlState(state)) {
                        return new AuthException(503, "authentication database unavailable");
                    }
                }
                if (sqlEx.getNextException() != null) {
                    queue.add(sqlEx.getNextException());
                }
            }
            if (cur.getCause() != null) {
                queue.add(cur.getCause());
            }
        }

        if (!sawExplicitSqlState) {
            return new AuthException(503, "authentication database unavailable");
        }
        return new AuthException(500, "database error");
    }

    private static boolean isUnavailableSqlState(String state) {
        // 08xxx: Connection Exception
        // 28xxx: Invalid Authorization Specification (28000 / 28P01)
        // 3Dxxx: Invalid Catalog Name / DB does not exist (3D000)
        // 53xxx: Insufficient Resources / too many connections (53300)
        // 57xxx: Operator Intervention / Admin Shutdown (57P01 / 57P03)
        return state.startsWith("08")
                || state.startsWith("28")
                || state.startsWith("3D")
                || state.startsWith("53")
                || state.startsWith("57");
    }

    static final class AuthException extends RuntimeException {
        private static final long serialVersionUID = 1L;

        private final int statusCode;
        private final long retryAfterSeconds;

        AuthException(int statusCode, String message) {
            this(statusCode, message, 0L);
        }

        AuthException(int statusCode, String message, long retryAfterSeconds) {
            super(message);
            this.statusCode = statusCode;
            this.retryAfterSeconds = retryAfterSeconds;
        }

        int statusCode() {
            return statusCode;
        }

        long retryAfterSeconds() {
            return retryAfterSeconds;
        }
    }
}
