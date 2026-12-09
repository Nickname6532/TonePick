package tonepick;

import java.nio.charset.StandardCharsets;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.time.Duration;
import java.util.Arrays;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;

/**
 * TonePick PostgreSQL + 암호화 보안 단위·통합 테스트 스위트.
 * 외부 테스트 프레임워크 없이 실행 가능.
 */
public final class AuthSecurityTest {
    private static int passed = 0;

    public static void main(String[] args) throws Exception {
        testArgon2idHashingAndPolicy();
        testArgon2idWithPepper();
        testAesGcmAeadAndTamperAndAadSwap();
        testKeyRotationAndBlindIndex();
        testDatabaseGracefulFallbackWhenUnavailable();
        testPostgresIntegrationAndDbTamper();
        System.out.println("ALL_TESTS_PASSED (" + passed + " assertions)");
    }

    private static void testArgon2idHashingAndPolicy() {
        PasswordHasher hasher = new PasswordHasher(null);
        String pw = "my correct horse battery staple"; // NIST Rev.4: 공백 허용, 대문자/특수문자 강제 없음

        String h1 = hasher.hash(pw);
        String h2 = hasher.hash(pw);

        assertTrue(h1.startsWith("$argon2id$v=19$m=65536,t=3,p=1$"), "PHC format prefix");
        assertTrue(h2.startsWith("$argon2id$v=19$m=65536,t=3,p=1$"), "PHC format prefix 2");
        assertTrue(!h1.equals(h2), "same password hashed twice must differ (unique random salt)");

        String[] p1 = h1.split("\\$");
        String[] p2 = h2.split("\\$");
        assertTrue(p1.length == 6 && p2.length == 6, "PHC has 6 $-delimited segments");
        assertTrue(!p1[4].equals(p2[4]), "salts must differ");
        assertTrue(!p1[5].equals(p2[5]), "hashes must differ");

        assertTrue(hasher.verify(pw, h1), "verify h1");
        assertTrue(hasher.verify(pw, h2), "verify h2");
        assertTrue(!hasher.verify(pw + "x", h1), "wrong password rejected");
        assertTrue(!hasher.verify("short", h1), "short wrong password rejected");

        // 정책 검증: 최소 8자, 최대 128자, 공백/한글 허용
        assertThrows(IllegalArgumentException.class, () -> PasswordHasher.validatePolicy("1234567"), "reject < 8 chars");
        assertThrows(IllegalArgumentException.class, () -> PasswordHasher.validatePolicy("a".repeat(129)), "reject > 128 chars");
        assertThrows(IllegalArgumentException.class, () -> PasswordHasher.validatePolicy("abcd\0efgh"), "reject null char");
        PasswordHasher.validatePolicy("한글 비밀번호 8자이상");
        PasswordHasher.validatePolicy("a".repeat(128));
        passed++;
        System.out.println("[PASS] Argon2id PHC format, unique salt, constant-time verify, NIST policy");
    }

    private static void testArgon2idWithPepper() {
        byte[] pepperA = "server-pepper-alpha-secret".getBytes(StandardCharsets.UTF_8);
        byte[] pepperB = "server-pepper-beta-secret".getBytes(StandardCharsets.UTF_8);
        PasswordHasher hasherA = new PasswordHasher(19456, 2, 1, pepperA);
        PasswordHasher hasherB = new PasswordHasher(19456, 2, 1, pepperB);
        PasswordHasher noPepper = new PasswordHasher(19456, 2, 1, null);

        String hash = hasherA.hash("tonepick-passphrase");
        assertTrue(hasherA.verify("tonepick-passphrase", hash), "matching pepper verifies");
        assertTrue(!hasherB.verify("tonepick-passphrase", hash), "wrong pepper fails");
        assertTrue(!noPepper.verify("tonepick-passphrase", hash), "missing pepper fails");
        System.out.println("[PASS] Optional application pepper HMAC-SHA256 pre-hash");
    }

    private static void testAesGcmAeadAndTamperAndAadSwap() {
        Map<Integer, byte[]> keys = new LinkedHashMap<>();
        keys.put(1, CryptoConfig.randomKeyBytes());
        CryptoConfig cfg = new CryptoConfig(1, keys, CryptoConfig.randomKeyBytes(), null, false);
        PiiCipher cipher = new PiiCipher(cfg);

        UUID userA = UUID.randomUUID();
        UUID userB = UUID.randomUUID();
        String email = "guitarist@tonepick.example";

        String ct1 = cipher.encrypt(userA, "email", email);
        String ct2 = cipher.encrypt(userA, "email", email);
        assertTrue(ct1.startsWith("v1:"), "key version envelope v1:");
        assertTrue(!ct1.equals(ct2), "fresh 12B nonce per encryption produces distinct ciphertexts");
        assertTrue(!ct1.contains(email), "ciphertext does not contain plaintext");
        assertEquals(email, cipher.decrypt(userA, "email", ct1), "roundtrip decrypt ct1");
        assertEquals(email, cipher.decrypt(userA, "email", ct2), "roundtrip decrypt ct2");

        // 1-bit flip in ciphertext/tag must fail GCM authentication
        String tamperedCt = flipOneBitInCiphertext(ct1, 2);
        assertThrows(PiiCipher.CryptoException.class,
                () -> cipher.decrypt(userA, "email", tamperedCt),
                "1-bit ciphertext/tag flip must fail GCM auth");

        // 1-bit flip in nonce must fail GCM authentication
        String tamperedNonce = flipOneBitInCiphertext(ct1, 1);
        assertThrows(PiiCipher.CryptoException.class,
                () -> cipher.decrypt(userA, "email", tamperedNonce),
                "1-bit nonce flip must fail GCM auth");

        // Cross-user AAD swap attack must fail
        assertThrows(PiiCipher.CryptoException.class,
                () -> cipher.decrypt(userB, "email", ct1),
                "cross-user AAD swap must be rejected");

        // Cross-column AAD swap attack must fail
        assertThrows(PiiCipher.CryptoException.class,
                () -> cipher.decrypt(userA, "display_name", ct1),
                "cross-column AAD swap must be rejected");

        System.out.println("[PASS] AES-256-GCM AEAD, unique nonce, 1-bit tamper rejection, AAD swap rejection");
    }

    private static void testKeyRotationAndBlindIndex() {
        byte[] k1 = CryptoConfig.randomKeyBytes();
        byte[] k2 = CryptoConfig.randomKeyBytes();
        byte[] blindKey = CryptoConfig.randomKeyBytes();

        CryptoConfig cfgV1 = new CryptoConfig(1, Map.of(1, k1), blindKey, null, false);
        PiiCipher cipherV1 = new PiiCipher(cfgV1);
        UUID uid = UUID.randomUUID();
        String ctV1 = cipherV1.encrypt(uid, "display_name", "지미 헨드릭스");

        Map<Integer, byte[]> rotatedKeys = new LinkedHashMap<>();
        rotatedKeys.put(1, k1);
        rotatedKeys.put(2, k2);
        CryptoConfig cfgV2 = new CryptoConfig(2, rotatedKeys, blindKey, null, false);
        PiiCipher cipherV2 = new PiiCipher(cfgV2);

        assertEquals("지미 헨드릭스", cipherV2.decrypt(uid, "display_name", ctV1), "v2 config decrypts v1 ciphertext");
        String ctV2 = cipherV2.encrypt(uid, "display_name", "지미 헨드릭스");
        assertTrue(ctV2.startsWith("v2:"), "new encryption uses active v2");
        assertEquals("지미 헨드릭스", cipherV2.decrypt(uid, "display_name", ctV2), "v2 decrypts v2 ciphertext");

        // Blind index normalization
        byte[] bi1 = cipherV2.emailBlindIndex("  Hendrix@TonePick.Example ");
        byte[] bi2 = cipherV2.emailBlindIndex("hendrix@tonepick.example");
        byte[] bi3 = cipherV2.emailBlindIndex("clapton@tonepick.example");
        assertTrue(bi1.length == 32, "HMAC-SHA256 blind index is 32 bytes");
        assertTrue(Arrays.equals(bi1, bi2), "email blind index normalizes case and whitespace");
        assertTrue(!Arrays.equals(bi1, bi3), "distinct emails yield distinct blind indexes");
        System.out.println("[PASS] Key rotation (v1->v2) and HMAC-SHA256 blind index normalization");
    }

    private static void testDatabaseGracefulFallbackWhenUnavailable() {
        Database badDb = new Database("jdbc:postgresql://127.0.0.1:1/nonexistent", "nobody", "", null);
        assertTrue(!badDb.tryInitialize(), "unreachable DB returns false without crashing");
        assertTrue(!badDb.isHealthy(), "unreachable DB reports unhealthy");
        System.out.println("[PASS] Graceful fallback when PostgreSQL is unavailable");
    }

    private static void testPostgresIntegrationAndDbTamper() throws Exception {
        Database db = Database.fromEnv(null);
        assertTrue(db.tryInitialize(), "local PostgreSQL tonepick DB must be reachable");
        assertTrue(db.isHealthy(), "local PostgreSQL health check");

        Map<Integer, byte[]> keys = Map.of(1, CryptoConfig.randomKeyBytes());
        CryptoConfig cfg = new CryptoConfig(1, keys, CryptoConfig.randomKeyBytes(), null, false);
        PasswordHasher hasher = new PasswordHasher(cfg.passwordPepper());
        PiiCipher cipher = new PiiCipher(cfg);
        UserRepository repo = new UserRepository(db);
        AuthService auth = new AuthService(repo, hasher, cipher, 5, Duration.ofMinutes(5), Duration.ofHours(1));

        String uniqueEmail = "sec-test-" + UUID.randomUUID() + "@tonepick.test";
        String displayName = "테스트 기타리스트 " + UUID.randomUUID().toString().substring(0, 6);
        String password = "correct horse battery staple!";

        UUID createdUserId = null;
        try {
            // 1. Register
            AuthService.UserProfile profile = auth.register(uniqueEmail, password, displayName);
            createdUserId = profile.id();
            assertEquals(uniqueEmail.toLowerCase(), profile.email(), "registered email matches");
            assertEquals(displayName, profile.displayName(), "registered displayName matches");

            // 2. Duplicate email (uppercase + whitespace) -> 409
            AuthService.AuthException dupEx = assertThrows(AuthService.AuthException.class,
                    () -> auth.register("  " + uniqueEmail.toUpperCase() + " ", password, "Other"),
                    "duplicate email rejected");
            assertEquals(409, dupEx.statusCode(), "duplicate email HTTP 409");

            // 3. Direct SQL inspection: NO plaintext email/displayName/password in DB
            try (Connection conn = db.getConnection();
                 PreparedStatement ps = conn.prepareStatement(
                         "SELECT email_blind_index, email_encrypted, display_name_encrypted, password_hash, key_version FROM users WHERE id = ?")) {
                ps.setObject(1, createdUserId);
                try (ResultSet rs = ps.executeQuery()) {
                    assertTrue(rs.next(), "user row exists in PostgreSQL");
                    byte[] bi = rs.getBytes("email_blind_index");
                    String emailEnc = rs.getString("email_encrypted");
                    String nameEnc = rs.getString("display_name_encrypted");
                    String pwHash = rs.getString("password_hash");
                    int kv = rs.getInt("key_version");

                    assertTrue(bi.length == 32, "DB email_blind_index is 32 bytes");
                    assertTrue(emailEnc.startsWith("v1:"), "DB email_encrypted has v1 envelope");
                    assertTrue(!emailEnc.contains(uniqueEmail), "DB email_encrypted has no plaintext email");
                    assertTrue(nameEnc.startsWith("v1:"), "DB display_name_encrypted has v1 envelope");
                    assertTrue(!nameEnc.contains(displayName), "DB display_name_encrypted has no plaintext displayName");
                    assertTrue(pwHash.startsWith("$argon2id$v=19$"), "DB password_hash is Argon2id PHC");
                    assertTrue(!pwHash.contains(password), "DB password_hash has no plaintext password");
                    assertEquals(1, kv, "DB key_version is 1");
                }
            }

            // 4. Login success -> session token hash stored (not raw token) -> authenticate -> logout -> 401
            AuthService.LoginResult login = auth.login(uniqueEmail, password);
            assertEquals(createdUserId, login.user().id(), "login user id");
            assertEquals(displayName, login.user().displayName(), "login decrypted displayName");

            try (Connection conn = db.getConnection();
                 PreparedStatement ps = conn.prepareStatement(
                         "SELECT token_hash FROM user_sessions WHERE user_id = ?")) {
                ps.setObject(1, createdUserId);
                try (ResultSet rs = ps.executeQuery()) {
                    assertTrue(rs.next(), "session row exists");
                    byte[] storedHash = rs.getBytes("token_hash");
                    assertTrue(storedHash.length == 32, "session token_hash is SHA-256 32 bytes");
                    assertTrue(!Arrays.equals(storedHash, login.sessionToken().getBytes(StandardCharsets.UTF_8)),
                            "raw session token is NOT stored in DB");
                }
            }

            AuthService.UserProfile me = auth.authenticate(login.sessionToken());
            assertEquals(uniqueEmail, me.email(), "authenticate decrypts email");
            assertEquals(displayName, me.displayName(), "authenticate decrypts displayName");

            auth.logout(login.sessionToken());
            AuthService.AuthException afterLogout = assertThrows(AuthService.AuthException.class,
                    () -> auth.authenticate(login.sessionToken()),
                    "logged out session rejected");
            assertEquals(401, afterLogout.statusCode(), "post-logout authenticate HTTP 401");

            // 5. Nonexistent email vs wrong password -> identical 401 message
            AuthService.AuthException missingEx = assertThrows(AuthService.AuthException.class,
                    () -> auth.login("nonexistent-" + UUID.randomUUID() + "@tonepick.test", password),
                    "nonexistent email rejected");
            assertEquals(401, missingEx.statusCode(), "nonexistent email HTTP 401");

            // 6. Brute-force lockout after 5 wrong attempts
            for (int attempt = 1; attempt <= 5; attempt++) {
                AuthService.AuthException badPw = assertThrows(AuthService.AuthException.class,
                        () -> auth.login(uniqueEmail, "wrong-password-12345"),
                        "wrong password attempt rejected");
                assertEquals(401, badPw.statusCode(), "wrong password HTTP 401");
                assertEquals(missingEx.getMessage(), badPw.getMessage(),
                        "nonexistent email and wrong password return identical error message");
            }
            // 6th attempt even with CORRECT password must be locked (429)
            AuthService.AuthException lockedEx = assertThrows(AuthService.AuthException.class,
                    () -> auth.login(uniqueEmail, password),
                    "account must be locked after 5 failed attempts");
            assertEquals(429, lockedEx.statusCode(), "locked account HTTP 429");

            // 7. DB ciphertext 1-bit tamper test: unlock user, flip 1 bit in DB email_encrypted, verify decryption rejected
            repo.resetLoginFailures(createdUserId);
            String originalEmailEnc;
            try (Connection conn = db.getConnection();
                 PreparedStatement ps = conn.prepareStatement("SELECT email_encrypted FROM users WHERE id = ?")) {
                ps.setObject(1, createdUserId);
                try (ResultSet rs = ps.executeQuery()) {
                    assertTrue(rs.next(), "fetch email_encrypted");
                    originalEmailEnc = rs.getString(1);
                }
            }
            String flippedEmailEnc = flipOneBitInCiphertext(originalEmailEnc, 2);
            try (Connection conn = db.getConnection();
                 PreparedStatement ps = conn.prepareStatement("UPDATE users SET email_encrypted = ? WHERE id = ?")) {
                ps.setString(1, flippedEmailEnc);
                ps.setObject(2, createdUserId);
                ps.executeUpdate();
            }
            assertThrows(PiiCipher.CryptoException.class,
                    () -> auth.login(uniqueEmail, password),
                    "1-bit tampered DB ciphertext must be rejected by AES-256-GCM tag verification");

            System.out.println("[PASS] PostgreSQL integration: register, duplicate 409, raw DB check, login/me/logout, brute-force lock, DB 1-bit tamper rejection");
        } finally {
            if (createdUserId != null) {
                try (Connection conn = db.getConnection();
                     PreparedStatement ps = conn.prepareStatement("DELETE FROM users WHERE id = ?")) {
                    ps.setObject(1, createdUserId);
                    ps.executeUpdate();
                }
            }
        }
    }

    private static String flipOneBitInCiphertext(String envelope, int partIndex) {
        String[] parts = envelope.split(":", -1);
        byte[] raw = Base64.getDecoder().decode(parts[partIndex]);
        raw[0] ^= 0x01;
        parts[partIndex] = Base64.getEncoder().encodeToString(raw);
        return String.join(":", parts);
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

    private static <T extends Throwable> T assertThrows(Class<T> type, Runnable action, String msg) {
        try {
            action.run();
        } catch (Throwable t) {
            if (type.isInstance(t)) {
                passed++;
                return type.cast(t);
            }
            throw new AssertionError("Wrong exception for (" + msg + "): expected " + type.getName() + " but got " + t, t);
        }
        throw new AssertionError("Expected exception " + type.getName() + " for: " + msg);
    }
}
