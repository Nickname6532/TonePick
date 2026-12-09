package tonepick;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.AtomicMoveNotSupportedException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.nio.file.StandardOpenOption;
import java.nio.file.attribute.FileAttribute;
import java.nio.file.attribute.PosixFilePermission;
import java.nio.file.attribute.PosixFilePermissions;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.Base64;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.Properties;
import java.util.Set;

/**
 * 암호화 키 및 보안 설정 로더.
 *
 * 운영 환경(TONEPICK_ENV=production)에서는 반드시 환경변수로 키를 주입해야 한다:
 *   - TONEPICK_ENC_KEY          : Base64 인코딩된 32바이트 AES-256-GCM 키
 *   - TONEPICK_BLIND_INDEX_KEY  : Base64 인코딩된 32바이트 HMAC-SHA256 Blind Index 키
 *   - TONEPICK_PASSWORD_PEPPER  : (선택) 비밀번호 전처리용 애플리케이션 Pepper
 *   - TONEPICK_ENC_KEY_VERSION  : (선택, 기본 1) 현재 활성 암호화 키 버전
 *   - TONEPICK_ENC_KEY_V<n>     : (선택) 키 로테이션 시 이전 버전 복호화용 키
 *
 * 로컬 개발 환경에서 위 환경변수가 미설정인 경우, dataDir/.dev-secrets.properties (권한 600)에
 * 랜덤 키를 자동 생성/재사용하여 로컬 실행·테스트 편의를 제공한다.
 */
final class CryptoConfig {
    static final int KEY_BYTES = 32;

    private static final String DEV_SECRETS_FILE = ".dev-secrets.properties";
    private static final Set<PosixFilePermission> OWNER_ONLY_PERMS = PosixFilePermissions.fromString("rw-------");
    private static final FileAttribute<Set<PosixFilePermission>> OWNER_ONLY_ATTR =
            PosixFilePermissions.asFileAttribute(OWNER_ONLY_PERMS);
    private static final SecureRandom SECURE_RANDOM = new SecureRandom();

    private final int activeKeyVersion;
    private final Map<Integer, byte[]> encKeys;
    private final byte[] blindIndexKey;
    private final byte[] passwordPepper;
    private final boolean usingDevFallback;

    CryptoConfig(int activeKeyVersion,
                 Map<Integer, byte[]> encKeys,
                 byte[] blindIndexKey,
                 byte[] passwordPepper,
                 boolean usingDevFallback) {
        if (activeKeyVersion < 1) {
            throw new IllegalArgumentException("activeKeyVersion must be >= 1");
        }
        if (encKeys == null || !encKeys.containsKey(activeKeyVersion)) {
            throw new IllegalArgumentException("activeKeyVersion key missing");
        }
        Map<Integer, byte[]> copy = new LinkedHashMap<>();
        for (Map.Entry<Integer, byte[]> e : encKeys.entrySet()) {
            if (e.getKey() == null || e.getKey() < 1) {
                throw new IllegalArgumentException("invalid key version: " + e.getKey());
            }
            byte[] k = e.getValue();
            if (k == null || k.length != KEY_BYTES) {
                throw new IllegalArgumentException("encryption key v" + e.getKey() + " must be 32 bytes");
            }
            copy.put(e.getKey(), k.clone());
        }
        if (blindIndexKey == null || blindIndexKey.length != KEY_BYTES) {
            throw new IllegalArgumentException("blindIndexKey must be 32 bytes");
        }
        if (MessageDigest.isEqual(copy.get(activeKeyVersion), blindIndexKey)) {
            throw new IllegalArgumentException("TONEPICK_ENC_KEY and TONEPICK_BLIND_INDEX_KEY must be distinct keys");
        }
        this.activeKeyVersion = activeKeyVersion;
        this.encKeys = Collections.unmodifiableMap(copy);
        this.blindIndexKey = blindIndexKey.clone();
        this.passwordPepper = (passwordPepper == null || passwordPepper.length == 0) ? null : passwordPepper.clone();
        this.usingDevFallback = usingDevFallback;
    }

    static CryptoConfig load(Path dataDir) throws IOException {
        String envMode = env("TONEPICK_ENV", "development").toLowerCase(Locale.ROOT);
        boolean isProd = envMode.equals("production") || envMode.equals("prod");

        int activeVersion = parseVersion(env("TONEPICK_ENC_KEY_VERSION", "1"));
        String envEncKey = env("TONEPICK_ENC_KEY", "");
        String envBlindKey = env("TONEPICK_BLIND_INDEX_KEY", "");
        String envPepper = env("TONEPICK_PASSWORD_PEPPER", "");

        boolean needDevFallback = envEncKey.isEmpty() || envBlindKey.isEmpty();
        if (needDevFallback && isProd) {
            throw new IllegalStateException(
                    "Production mode requires TONEPICK_ENC_KEY and TONEPICK_BLIND_INDEX_KEY environment variables.");
        }

        Properties devProps = new Properties();
        if (needDevFallback) {
            devProps = loadOrCreateDevSecrets(dataDir.resolve(DEV_SECRETS_FILE));
            if (envEncKey.isEmpty()) {
                envEncKey = devProps.getProperty("TONEPICK_ENC_KEY", "");
            }
            if (envBlindKey.isEmpty()) {
                envBlindKey = devProps.getProperty("TONEPICK_BLIND_INDEX_KEY", "");
            }
            System.err.println("[TonePick Security] WARNING: TONEPICK_ENC_KEY / TONEPICK_BLIND_INDEX_KEY not set; "
                    + "using local dev fallback secrets at " + dataDir.resolve(DEV_SECRETS_FILE)
                    + ". MUST set environment variables in production.");
        }

        Map<Integer, byte[]> keys = new LinkedHashMap<>();
        keys.put(activeVersion, decodeKey("TONEPICK_ENC_KEY", envEncKey));

        // Optional rotated/historical encryption keys: TONEPICK_ENC_KEY_V1, TONEPICK_ENC_KEY_V2, ...
        for (Map.Entry<String, String> e : System.getenv().entrySet()) {
            String k = e.getKey();
            if (k.startsWith("TONEPICK_ENC_KEY_V") && e.getValue() != null && !e.getValue().isBlank()) {
                int ver = parseVersion(k.substring("TONEPICK_ENC_KEY_V".length()));
                keys.putIfAbsent(ver, decodeKey(k, e.getValue().trim()));
            }
        }

        byte[] blindKey = decodeKey("TONEPICK_BLIND_INDEX_KEY", envBlindKey);
        byte[] pepperBytes = envPepper.isEmpty() ? null : envPepper.getBytes(StandardCharsets.UTF_8);

        return new CryptoConfig(activeVersion, keys, blindKey, pepperBytes, needDevFallback);
    }

    int activeKeyVersion() {
        return activeKeyVersion;
    }

    byte[] encKey(int version) {
        byte[] key = encKeys.get(version);
        return key == null ? null : key.clone();
    }

    byte[] activeEncKey() {
        return encKeys.get(activeKeyVersion).clone();
    }

    byte[] blindIndexKey() {
        return blindIndexKey.clone();
    }

    byte[] passwordPepper() {
        return passwordPepper == null ? null : passwordPepper.clone();
    }

    boolean isUsingDevFallback() {
        return usingDevFallback;
    }

    static byte[] randomKeyBytes() {
        byte[] buf = new byte[KEY_BYTES];
        SECURE_RANDOM.nextBytes(buf);
        return buf;
    }

    static Properties loadOrCreateDevSecrets(Path path) throws IOException {
        Path normalized = path.toAbsolutePath().normalize();
        Properties props = new Properties();
        boolean changed = false;
        if (Files.isRegularFile(normalized)) {
            try (InputStream in = Files.newInputStream(normalized)) {
                props.load(in);
            }
        }
        if (isBlank(props.getProperty("TONEPICK_ENC_KEY"))) {
            props.setProperty("TONEPICK_ENC_KEY", Base64.getEncoder().encodeToString(randomKeyBytes()));
            changed = true;
        }
        if (isBlank(props.getProperty("TONEPICK_BLIND_INDEX_KEY"))) {
            props.setProperty("TONEPICK_BLIND_INDEX_KEY", Base64.getEncoder().encodeToString(randomKeyBytes()));
            changed = true;
        }
        if (changed || !Files.exists(normalized)) {
            Path parent = normalized.getParent();
            if (parent != null) {
                Files.createDirectories(parent);
            }
            Path tmp = createOwnerOnlyTempFile(parent != null ? parent : Path.of("."));
            try {
                try (OutputStream out = Files.newOutputStream(tmp, StandardOpenOption.WRITE, StandardOpenOption.TRUNCATE_EXISTING)) {
                    props.store(out, "TonePick local development secrets (DO NOT COMMIT; set env vars in production)");
                }
                try {
                    Files.move(tmp, normalized, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
                } catch (AtomicMoveNotSupportedException e) {
                    Files.move(tmp, normalized, StandardCopyOption.REPLACE_EXISTING);
                }
            } catch (IOException | RuntimeException e) {
                Files.deleteIfExists(tmp);
                throw e;
            }
        }
        return props;
    }

    private static Path createOwnerOnlyTempFile(Path dir) throws IOException {
        try {
            return Files.createTempFile(dir, ".dev-secrets-", ".tmp", OWNER_ONLY_ATTR);
        } catch (UnsupportedOperationException e) {
            System.err.println("[TonePick Security] POSIX file attributes unsupported on " + dir
                    + "; falling back to default temp file permissions.");
            return Files.createTempFile(dir, ".dev-secrets-", ".tmp");
        }
    }

    private static byte[] decodeKey(String name, String base64) {
        if (base64 == null || base64.isBlank()) {
            throw new IllegalArgumentException("Missing required key: " + name);
        }
        byte[] decoded;
        try {
            decoded = Base64.getDecoder().decode(base64.trim());
        } catch (IllegalArgumentException e) {
            throw new IllegalArgumentException("Invalid Base64 encoding for " + name, e);
        }
        if (decoded.length != KEY_BYTES) {
            throw new IllegalArgumentException(name + " must decode to exactly 32 bytes (256-bit), got " + decoded.length);
        }
        return decoded;
    }

    private static int parseVersion(String raw) {
        try {
            int v = Integer.parseInt(raw.trim());
            if (v < 1 || v > Short.MAX_VALUE) {
                throw new IllegalArgumentException("key version out of range: " + v);
            }
            return v;
        } catch (NumberFormatException e) {
            throw new IllegalArgumentException("invalid key version: " + raw, e);
        }
    }

    private static boolean isBlank(String s) {
        return s == null || s.isBlank();
    }

    private static String env(String key, String fallback) {
        String v = System.getenv(key);
        return v == null || v.isBlank() ? fallback : v.trim();
    }
}
