package tonepick;

import java.net.URI;
import java.time.Clock;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * POST /api/requests 입력 화이트리스트 검증·제어문자 정리 및 공개 응답 PII 제거 유틸리티.
 */
final class RequestValidator {
    static final int MAX_ID_LEN = 80;
    static final int MAX_BRAND_LEN = 80;
    static final int MAX_MODEL_LEN = 160;
    static final int MAX_SHORT_FIELD_LEN = 80;
    static final int MAX_TINY_FIELD_LEN = 32;
    static final int MAX_URL_LEN = 500;
    static final int MAX_NOTES_LEN = 1000;
    static final int MAX_EMAIL_LEN = 254;

    private static final Pattern SAFE_ID_PATTERN = Pattern.compile("^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$");
    private static final Pattern EMAIL_PATTERN = Pattern.compile(
            "^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9-]+(?:\\.[A-Za-z0-9-]+)+$");

    private static final Set<String> PII_FIELDS = Set.of(
            "requesteremail", "email", "phone", "phonenumber", "contact", "mobile", "tel", "ip", "clientip"
    );

    private RequestValidator() {
    }

    static Map<String, Object> validateAndSanitizeSubmission(Map<String, Object> raw) {
        return validateAndSanitizeSubmission(raw, Clock.systemUTC());
    }

    static Map<String, Object> validateAndSanitizeSubmission(Map<String, Object> raw, Clock clock) {
        if (raw == null) {
            throw new IllegalArgumentException("request body must be a JSON object");
        }

        String id = validateId(raw.get("id"));
        String brand = requireCleanText(raw, "brand", MAX_BRAND_LEN);
        String model = requireCleanText(raw, "model", MAX_MODEL_LEN);

        String bodyShape = optionalCleanText(raw, "bodyShape", MAX_SHORT_FIELD_LEN);
        String pickupConfig = optionalCleanText(raw, "pickupConfig", MAX_SHORT_FIELD_LEN);
        String frets = optionalCleanText(raw, "frets", MAX_TINY_FIELD_LEN);
        String scaleLength = optionalCleanText(raw, "scaleLength", MAX_TINY_FIELD_LEN);
        String toneFeel = optionalCleanText(raw, "toneFeel", MAX_SHORT_FIELD_LEN);
        String officialUrl = optionalCleanUrl(raw, "officialUrl", MAX_URL_LEN);
        String notes = optionalCleanText(raw, "notes", MAX_NOTES_LEN);
        String requesterEmail = optionalRequesterEmail(raw, "requesterEmail");

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("id", id);
        if (!requesterEmail.isEmpty()) {
            out.put("requesterEmail", requesterEmail);
        }
        out.put("brand", brand);
        out.put("model", model);
        out.put("bodyShape", bodyShape);
        out.put("pickupConfig", pickupConfig);
        out.put("frets", frets);
        out.put("scaleLength", scaleLength);
        out.put("toneFeel", toneFeel);
        out.put("officialUrl", officialUrl);
        out.put("notes", notes);
        out.put("status", "pending"); // 클라이언트가 임의 상태로 등록하지 못하게 서버에서 강제
        out.put("createdAt", LocalDate.now(clock.withZone(ZoneOffset.UTC)).toString());
        return out;
    }

    /** 공개 응답용 요청 DTO: 이메일·연락처 등 PII 필드를 완전히 제거한다. */
    static Map<String, Object> sanitizeForPublic(Map<String, Object> raw) {
        Map<String, Object> clean = new LinkedHashMap<>();
        if (raw == null) return clean;
        for (Map.Entry<String, Object> entry : raw.entrySet()) {
            String key = entry.getKey();
            if (key == null) continue;
            if (isPiiFieldName(key)) continue;
            clean.put(key, entry.getValue());
        }
        return clean;
    }

    static boolean isPiiFieldName(String key) {
        if (key == null) return false;
        String lower = key.toLowerCase(Locale.ROOT);
        if (PII_FIELDS.contains(lower)) return true;
        return lower.contains("email") || lower.contains("phone") || lower.contains("contact");
    }

    static String maskEmail(String email) {
        if (email == null) return "";
        String cleaned = cleanSingleLine(email);
        if (cleaned.isEmpty() || cleaned.equalsIgnoreCase("guest")) return cleaned;
        int at = cleaned.indexOf('@');
        if (at <= 0 || at == cleaned.length() - 1) return "***";
        String local = cleaned.substring(0, at);
        String domain = cleaned.substring(at + 1);
        String prefix = local.substring(0, Math.min(1, local.length()));
        return prefix + "***@" + domain;
    }

    /**
     * 줄바꿈(\r, \n, \u2028, \u2029)·탭을 공백으로 치환하고 C0/C1 제어문자를 제거한 뒤
     * 연속 공백을 단일 공백으로 정리한다.
     */
    static String cleanSingleLine(String raw) {
        if (raw == null) return "";
        StringBuilder sb = new StringBuilder(raw.length());
        boolean prevSpace = false;
        for (int i = 0; i < raw.length(); i++) {
            char c = raw.charAt(i);
            if (c == '\r' || c == '\n' || c == '\t' || c == '\u2028' || c == '\u2029') {
                if (!prevSpace && sb.length() > 0) {
                    sb.append(' ');
                    prevSpace = true;
                }
                continue;
            }
            if (c < 0x20 || (c >= 0x7F && c <= 0x9F)) {
                continue;
            }
            if (c == ' ') {
                if (!prevSpace && sb.length() > 0) {
                    sb.append(' ');
                    prevSpace = true;
                }
            } else {
                sb.append(c);
                prevSpace = false;
            }
        }
        int end = sb.length();
        while (end > 0 && sb.charAt(end - 1) == ' ') {
            end--;
        }
        return sb.substring(0, end);
    }

    private static String validateId(Object value) {
        if (!(value instanceof String s)) {
            throw new IllegalArgumentException("invalid field: id");
        }
        String trimmed = s.trim();
        if (trimmed.isEmpty() || trimmed.length() > MAX_ID_LEN || !SAFE_ID_PATTERN.matcher(trimmed).matches()) {
            throw new IllegalArgumentException("invalid field: id");
        }
        return trimmed;
    }

    private static String requireCleanText(Map<String, Object> m, String key, int maxLen) {
        Object v = m.get(key);
        if (!(v instanceof String s)) {
            throw new IllegalArgumentException("invalid field: " + key);
        }
        String cleaned = cleanSingleLine(s);
        if (cleaned.isEmpty() || cleaned.length() > maxLen) {
            throw new IllegalArgumentException("invalid field: " + key);
        }
        return cleaned;
    }

    private static String optionalCleanText(Map<String, Object> m, String key, int maxLen) {
        Object v = m.get(key);
        if (v == null) return "";
        if (!(v instanceof String s)) {
            throw new IllegalArgumentException("invalid field: " + key);
        }
        String cleaned = cleanSingleLine(s);
        if (cleaned.length() > maxLen) {
            throw new IllegalArgumentException("field too long: " + key);
        }
        return cleaned;
    }

    private static String optionalCleanUrl(Map<String, Object> m, String key, int maxLen) {
        Object v = m.get(key);
        if (v == null) return "";
        if (!(v instanceof String s)) {
            throw new IllegalArgumentException("invalid field: " + key);
        }
        if (containsControlOrNewline(s)) {
            throw new IllegalArgumentException("invalid field: " + key);
        }
        String trimmed = s.trim();
        if (trimmed.isEmpty()) return "";
        if (trimmed.length() > maxLen) {
            throw new IllegalArgumentException("field too long: " + key);
        }
        try {
            URI uri = URI.create(trimmed);
            String scheme = uri.getScheme();
            String host = uri.getHost();
            if (scheme == null || host == null || host.isBlank()) {
                throw new IllegalArgumentException("invalid field: " + key);
            }
            String lowerScheme = scheme.toLowerCase(Locale.ROOT);
            if (!lowerScheme.equals("http") && !lowerScheme.equals("https")) {
                throw new IllegalArgumentException("invalid field: " + key);
            }
        } catch (IllegalArgumentException e) {
            throw new IllegalArgumentException("invalid field: " + key);
        }
        return trimmed;
    }

    private static String optionalRequesterEmail(Map<String, Object> m, String key) {
        Object v = m.get(key);
        if (v == null) return "";
        if (!(v instanceof String s)) {
            throw new IllegalArgumentException("invalid field: " + key);
        }
        if (containsControlOrNewline(s)) {
            throw new IllegalArgumentException("invalid field: " + key);
        }
        String trimmed = s.trim();
        if (trimmed.isEmpty()) return "";
        if (trimmed.equalsIgnoreCase("guest")) return "guest";
        if (trimmed.length() > MAX_EMAIL_LEN || !EMAIL_PATTERN.matcher(trimmed).matches()) {
            throw new IllegalArgumentException("invalid field: " + key);
        }
        return trimmed.toLowerCase(Locale.ROOT);
    }

    private static boolean containsControlOrNewline(String s) {
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c < 0x20 || (c >= 0x7F && c <= 0x9F) || c == '\u2028' || c == '\u2029') {
                return true;
            }
        }
        return false;
    }
}
