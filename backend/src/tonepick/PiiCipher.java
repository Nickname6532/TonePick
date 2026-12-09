package tonepick;

import javax.crypto.Cipher;
import javax.crypto.Mac;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.SecureRandom;
import java.util.Arrays;
import java.util.Base64;
import java.util.Locale;
import java.util.UUID;

/**
 * 개인정보(PII) 컬럼용 AES-256-GCM (AEAD) 암호화 및 HMAC-SHA256 Blind Index 계산기.
 *
 * 보안 속성:
 *   - AES/GCM/NoPadding, 256-bit 키, 128-bit 인증 태그
 *   - 매 암호화마다 SecureRandom 12바이트(96-bit) 신규 Nonce 생성 (재사용 금지)
 *   - AAD(Additional Authenticated Data)에 keyVersion + user_id + 컬럼명을 바인딩하여
 *     레코드 간/컬럼 간 암호문 치환(swap) 및 버전 다운그레이드 공격 차단
 *   - 저장 포맷: v<keyVersion>:<b64nonce>:<b64ciphertext+tag>
 *   - Blind Index: 이메일 소문자·trim 정규화 후 전용 비밀 키로 HMAC-SHA256 (32바이트)
 */
final class PiiCipher {
    static final int NONCE_BYTES = 12;      // 96-bit GCM IV
    static final int TAG_BITS = 128;        // 128-bit GCM authentication tag
    static final int TAG_BYTES = TAG_BITS / 8;

    private static final SecureRandom SECURE_RANDOM = new SecureRandom();
    private static final Base64.Encoder B64_ENCODER = Base64.getEncoder();
    private static final Base64.Decoder B64_DECODER = Base64.getDecoder();

    private final CryptoConfig config;

    PiiCipher(CryptoConfig config) {
        if (config == null) throw new IllegalArgumentException("config is required");
        this.config = config;
    }

    int activeKeyVersion() {
        return config.activeKeyVersion();
    }

    /**
     * PII 평문을 AES-256-GCM으로 암호화한다.
     *
     * @param userId     소유 사용자 UUID (AAD 바인딩)
     * @param columnName 컬럼명 예: "email", "display_name" (AAD 바인딩)
     * @param plaintext  암호화할 평문
     * @return v<version>:<b64nonce>:<b64ciphertext+tag>
     */
    String encrypt(UUID userId, String columnName, String plaintext) {
        if (userId == null) throw new IllegalArgumentException("userId is required");
        if (columnName == null || columnName.isBlank()) throw new IllegalArgumentException("columnName is required");
        if (plaintext == null) throw new IllegalArgumentException("plaintext is required");

        int version = config.activeKeyVersion();
        byte[] key = config.encKey(version);
        byte[] nonce = new byte[NONCE_BYTES];
        SECURE_RANDOM.nextBytes(nonce);
        byte[] aad = buildAad(version, userId, columnName);
        byte[] plainBytes = plaintext.getBytes(StandardCharsets.UTF_8);

        try {
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, new SecretKeySpec(key, "AES"), new GCMParameterSpec(TAG_BITS, nonce));
            cipher.updateAAD(aad);
            byte[] ciphertext = cipher.doFinal(plainBytes);
            return "v" + version + ":" + B64_ENCODER.encodeToString(nonce) + ":" + B64_ENCODER.encodeToString(ciphertext);
        } catch (GeneralSecurityException e) {
            throw new CryptoException("PII encryption failed", e);
        } finally {
            Arrays.fill(key, (byte) 0);
            Arrays.fill(plainBytes, (byte) 0);
        }
    }

    /**
     * AES-256-GCM 암호문을 검증 및 복호화한다.
     * 태그 불일치, 1비트 변조, user_id/컬럼명 AAD 불일치 시 CryptoException 발생.
     */
    String decrypt(UUID userId, String columnName, String encoded) {
        if (userId == null) throw new IllegalArgumentException("userId is required");
        if (columnName == null || columnName.isBlank()) throw new IllegalArgumentException("columnName is required");
        if (encoded == null || encoded.isBlank()) throw new CryptoException("empty ciphertext");

        String[] parts = encoded.split(":", -1);
        if (parts.length != 3 || !parts[0].startsWith("v")) {
            throw new CryptoException("malformed ciphertext envelope");
        }

        int version;
        try {
            version = Integer.parseInt(parts[0].substring(1));
        } catch (NumberFormatException e) {
            throw new CryptoException("invalid key version in ciphertext", e);
        }
        byte[] key = config.encKey(version);
        if (key == null) {
            throw new CryptoException("unknown encryption key version: v" + version);
        }

        byte[] nonce;
        byte[] ciphertext;
        try {
            nonce = B64_DECODER.decode(parts[1]);
            ciphertext = B64_DECODER.decode(parts[2]);
        } catch (IllegalArgumentException e) {
            Arrays.fill(key, (byte) 0);
            throw new CryptoException("invalid base64 in ciphertext", e);
        }

        if (nonce.length != NONCE_BYTES || ciphertext.length < TAG_BYTES) {
            Arrays.fill(key, (byte) 0);
            throw new CryptoException("invalid nonce or ciphertext length");
        }

        byte[] aad = buildAad(version, userId, columnName);
        byte[] plainBytes = null;
        try {
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, new SecretKeySpec(key, "AES"), new GCMParameterSpec(TAG_BITS, nonce));
            cipher.updateAAD(aad);
            plainBytes = cipher.doFinal(ciphertext);
            return new String(plainBytes, StandardCharsets.UTF_8);
        } catch (GeneralSecurityException e) {
            throw new CryptoException("PII decryption/authentication failed", e);
        } finally {
            Arrays.fill(key, (byte) 0);
            if (plainBytes != null) {
                Arrays.fill(plainBytes, (byte) 0);
            }
        }
    }

    /** 이메일 정규화 (trim + lowercase). */
    static String normalizeEmail(String email) {
        if (email == null) return "";
        return email.trim().toLowerCase(Locale.ROOT);
    }

    /**
     * 검색·중복 검사용 Blind Index (HMAC-SHA256, 32바이트).
     * DB에는 평문 이메일을 저장하지 않고 이 Blind Index에 UNIQUE 제약을 건다.
     */
    byte[] emailBlindIndex(String email) {
        String normalized = normalizeEmail(email);
        if (normalized.isEmpty()) {
            throw new IllegalArgumentException("email is required");
        }
        byte[] key = config.blindIndexKey();
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(key, "HmacSHA256"));
            return mac.doFinal(("email:" + normalized).getBytes(StandardCharsets.UTF_8));
        } catch (GeneralSecurityException e) {
            throw new CryptoException("blind index computation failed", e);
        } finally {
            Arrays.fill(key, (byte) 0);
        }
    }

    private static byte[] buildAad(int version, UUID userId, String columnName) {
        return ("tonepick:v" + version + ":" + userId + ":" + columnName).getBytes(StandardCharsets.UTF_8);
    }

    static final class CryptoException extends RuntimeException {
        private static final long serialVersionUID = 1L;

        CryptoException(String message) {
            super(message);
        }

        CryptoException(String message, Throwable cause) {
            super(message, cause);
        }
    }
}
