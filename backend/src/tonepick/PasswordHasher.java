package tonepick;

import org.bouncycastle.crypto.generators.Argon2BytesGenerator;
import org.bouncycastle.crypto.params.Argon2Parameters;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.Arrays;
import java.util.Base64;

/**
 * Argon2id 기반 단방향 비밀번호 해싱기.
 *
 * 준수 기준:
 *   - OWASP Password Storage Cheat Sheet (1순위 Argon2id)
 *   - RFC 9106 (Argon2id v=19)
 *   - NIST SP 800-63B Rev.4 (최소 8자, 공백/특수문자 허용, 임의 복잡도 강제 금지, 최대 길이 제한으로 DoS 방지)
 *   - 저장 포맷: PHC 문자열 ($argon2id$v=19$m=65536,t=3,p=1$<b64salt>$<b64hash>)
 *   - 선택적 Pepper(HMAC-SHA256 전처리) 및 상수 시간 비교(MessageDigest.isEqual)
 */
final class PasswordHasher {
    static final int MIN_PASSWORD_LENGTH = 8;
    static final int MAX_PASSWORD_LENGTH = 128;

    static final int DEFAULT_MEMORY_KIB = 65536; // 64 MiB (OWASP 권장 19 MiB 이상 충족)
    static final int DEFAULT_ITERATIONS = 3;     // t = 3 (OWASP 권장)
    static final int DEFAULT_PARALLELISM = 1;    // p = 1
    static final int SALT_BYTES = 16;            // 128-bit per-user salt
    static final int HASH_BYTES = 32;            // 256-bit output hash

    private static final int MIN_ALLOWED_MEMORY_KIB = 4096;
    private static final int MAX_ALLOWED_MEMORY_KIB = 524288;
    private static final int MIN_ALLOWED_ITERATIONS = 1;
    private static final int MAX_ALLOWED_ITERATIONS = 20;
    private static final int MIN_ALLOWED_PARALLELISM = 1;
    private static final int MAX_ALLOWED_PARALLELISM = 16;

    private static final SecureRandom SECURE_RANDOM = new SecureRandom();
    private static final Base64.Encoder B64_NO_PAD = Base64.getEncoder().withoutPadding();
    private static final Base64.Decoder B64_DECODER = Base64.getDecoder();

    private final int memoryKiB;
    private final int iterations;
    private final int parallelism;
    private final byte[] pepper;
    private final String dummyHash;

    PasswordHasher(byte[] pepper) {
        this(DEFAULT_MEMORY_KIB, DEFAULT_ITERATIONS, DEFAULT_PARALLELISM, pepper);
    }

    PasswordHasher(int memoryKiB, int iterations, int parallelism, byte[] pepper) {
        if (memoryKiB < MIN_ALLOWED_MEMORY_KIB || memoryKiB > MAX_ALLOWED_MEMORY_KIB) {
            throw new IllegalArgumentException("memoryKiB out of range: " + memoryKiB);
        }
        if (iterations < MIN_ALLOWED_ITERATIONS || iterations > MAX_ALLOWED_ITERATIONS) {
            throw new IllegalArgumentException("iterations out of range: " + iterations);
        }
        if (parallelism < MIN_ALLOWED_PARALLELISM || parallelism > MAX_ALLOWED_PARALLELISM) {
            throw new IllegalArgumentException("parallelism out of range: " + parallelism);
        }
        this.memoryKiB = memoryKiB;
        this.iterations = iterations;
        this.parallelism = parallelism;
        this.pepper = (pepper == null || pepper.length == 0) ? null : pepper.clone();
        // 타이밍 공격 완화를 위한 더미 해시(동일 파라미터로 사전 계산)
        this.dummyHash = hash("tonepick-dummy-password-for-timing-equalization");
    }

    /** NIST SP 800-63B Rev.4 기준 비밀번호 정책 검증 (공백·특수문자·유니코드 허용, 임의 복잡도 강제 금지). */
    static void validatePolicy(String password) {
        if (password == null) {
            throw new IllegalArgumentException("password is required");
        }
        if (password.length() < MIN_PASSWORD_LENGTH) {
            throw new IllegalArgumentException("password must be at least " + MIN_PASSWORD_LENGTH + " characters");
        }
        if (password.length() > MAX_PASSWORD_LENGTH) {
            throw new IllegalArgumentException("password must be at most " + MAX_PASSWORD_LENGTH + " characters");
        }
        if (password.indexOf('\0') >= 0) {
            throw new IllegalArgumentException("password must not contain null characters");
        }
    }

    String hash(String password) {
        validatePolicy(password);
        byte[] salt = new byte[SALT_BYTES];
        SECURE_RANDOM.nextBytes(salt);
        byte[] input = prepareInput(password);
        byte[] out = new byte[HASH_BYTES];
        try {
            computeArgon2id(input, salt, memoryKiB, iterations, parallelism, out);
            return "$argon2id$v=" + Argon2Parameters.ARGON2_VERSION_13
                    + "$m=" + memoryKiB + ",t=" + iterations + ",p=" + parallelism
                    + "$" + B64_NO_PAD.encodeToString(salt)
                    + "$" + B64_NO_PAD.encodeToString(out);
        } finally {
            Arrays.fill(input, (byte) 0);
            Arrays.fill(out, (byte) 0);
        }
    }

    boolean verify(String password, String phcHash) {
        if (password == null || phcHash == null || password.length() > MAX_PASSWORD_LENGTH || password.isEmpty()) {
            return false;
        }
        ParsedPhc parsed = parsePhc(phcHash);
        if (parsed == null) {
            return false;
        }
        byte[] input = prepareInput(password);
        byte[] computed = new byte[parsed.hash.length];
        try {
            computeArgon2id(input, parsed.salt, parsed.memoryKiB, parsed.iterations, parsed.parallelism, computed);
            return MessageDigest.isEqual(parsed.hash, computed);
        } finally {
            Arrays.fill(input, (byte) 0);
            Arrays.fill(computed, (byte) 0);
            Arrays.fill(parsed.hash, (byte) 0);
        }
    }

    /** 존재하지 않는 이메일로 로그인 시도 시 타이밍 차이를 줄이기 위한 더미 검증. */
    void verifyDummy(String password) {
        String candidate = (password == null || password.isEmpty() || password.length() > MAX_PASSWORD_LENGTH)
                ? "dummy-fallback-password"
                : password;
        verify(candidate, dummyHash);
    }

    /** 향후 파라미터 업그레이드 시 재해싱이 필요한지 판별. */
    boolean needsRehash(String phcHash) {
        ParsedPhc parsed = parsePhc(phcHash);
        if (parsed == null) return true;
        return parsed.memoryKiB < memoryKiB
                || parsed.iterations < iterations
                || parsed.parallelism != parallelism
                || parsed.hash.length != HASH_BYTES;
    }

    private byte[] prepareInput(String password) {
        byte[] raw = password.getBytes(StandardCharsets.UTF_8);
        if (pepper == null) {
            return raw;
        }
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(pepper, "HmacSHA256"));
            return mac.doFinal(raw);
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException("HMAC-SHA256 unavailable", e);
        } finally {
            Arrays.fill(raw, (byte) 0);
        }
    }

    private static void computeArgon2id(byte[] input,
                                        byte[] salt,
                                        int m,
                                        int t,
                                        int p,
                                        byte[] out) {
        Argon2Parameters params = new Argon2Parameters.Builder(Argon2Parameters.ARGON2_id)
                .withVersion(Argon2Parameters.ARGON2_VERSION_13)
                .withSalt(salt)
                .withMemoryAsKB(m)
                .withIterations(t)
                .withParallelism(p)
                .build();
        Argon2BytesGenerator gen = new Argon2BytesGenerator();
        gen.init(params);
        gen.generateBytes(input, out, 0, out.length);
    }

    private static ParsedPhc parsePhc(String phc) {
        // Expected: $argon2id$v=19$m=65536,t=3,p=1$<salt>$<hash>
        if (!phc.startsWith("$argon2id$")) return null;
        String[] parts = phc.split("\\$");
        if (parts.length != 6) return null;
        if (!parts[0].isEmpty() || !parts[1].equals("argon2id")) return null;
        if (!parts[2].equals("v=" + Argon2Parameters.ARGON2_VERSION_13)) return null;

        int m = -1;
        int t = -1;
        int p = -1;
        for (String kv : parts[3].split(",")) {
            int eq = kv.indexOf('=');
            if (eq <= 0 || eq >= kv.length() - 1) return null;
            String key = kv.substring(0, eq);
            int val;
            try {
                val = Integer.parseInt(kv.substring(eq + 1));
            } catch (NumberFormatException e) {
                return null;
            }
            switch (key) {
                case "m" -> m = val;
                case "t" -> t = val;
                case "p" -> p = val;
                default -> { return null; }
            }
        }
        if (m < MIN_ALLOWED_MEMORY_KIB || m > MAX_ALLOWED_MEMORY_KIB) return null;
        if (t < MIN_ALLOWED_ITERATIONS || t > MAX_ALLOWED_ITERATIONS) return null;
        if (p < MIN_ALLOWED_PARALLELISM || p > MAX_ALLOWED_PARALLELISM) return null;

        byte[] salt;
        byte[] hash;
        try {
            salt = B64_DECODER.decode(parts[4]);
            hash = B64_DECODER.decode(parts[5]);
        } catch (IllegalArgumentException e) {
            return null;
        }
        if (salt.length < 8 || salt.length > 64) return null;
        if (hash.length < 16 || hash.length > 64) return null;
        return new ParsedPhc(m, t, p, salt, hash);
    }

    private record ParsedPhc(int memoryKiB, int iterations, int parallelism, byte[] salt, byte[] hash) {}
}
