package tonepick;

import java.time.Clock;
import java.time.Duration;
import java.util.ArrayDeque;
import java.util.Deque;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * IP 기반 슬라이딩 윈도우 속도 제한기 (외부 의존성 없음, 스레드 안전).
 */
final class RateLimiter {
    private static final int MAX_TRACKED_KEYS = 10_000;

    private final int maxRequests;
    private final long windowMillis;
    private final Clock clock;
    private final Map<String, Deque<Long>> buckets = new LinkedHashMap<>();

    RateLimiter(int maxRequests, Duration window) {
        this(maxRequests, window, Clock.systemUTC());
    }

    RateLimiter(int maxRequests, Duration window, Clock clock) {
        if (maxRequests < 1) {
            throw new IllegalArgumentException("maxRequests must be >= 1");
        }
        if (window == null || window.isZero() || window.isNegative()) {
            throw new IllegalArgumentException("window must be positive");
        }
        this.maxRequests = maxRequests;
        this.windowMillis = window.toMillis();
        this.clock = clock == null ? Clock.systemUTC() : clock;
    }

    record Decision(boolean allowed, long retryAfterSeconds) {
        static Decision allow() {
            return new Decision(true, 0);
        }

        static Decision deny(long retryAfterSeconds) {
            return new Decision(false, Math.max(1L, retryAfterSeconds));
        }
    }

    synchronized Decision checkAndRecord(String key) {
        String normalizedKey = (key == null || key.isBlank()) ? "unknown" : key;
        long now = clock.millis();
        long cutoff = now - windowMillis;

        if (buckets.size() >= MAX_TRACKED_KEYS && !buckets.containsKey(normalizedKey)) {
            pruneExpired(cutoff);
            if (buckets.size() >= MAX_TRACKED_KEYS) {
                Iterator<String> it = buckets.keySet().iterator();
                if (it.hasNext()) {
                    it.next();
                    it.remove();
                }
            }
        }

        Deque<Long> timestamps = buckets.computeIfAbsent(normalizedKey, k -> new ArrayDeque<>());
        while (!timestamps.isEmpty() && timestamps.peekFirst() <= cutoff) {
            timestamps.pollFirst();
        }

        if (timestamps.size() >= maxRequests) {
            long oldest = timestamps.peekFirst();
            long remainingMs = Math.max(1L, (oldest + windowMillis) - now);
            long retryAfterSeconds = (remainingMs + 999L) / 1000L;
            return Decision.deny(retryAfterSeconds);
        }

        timestamps.addLast(now);
        return Decision.allow();
    }

    private void pruneExpired(long cutoff) {
        Iterator<Map.Entry<String, Deque<Long>>> it = buckets.entrySet().iterator();
        while (it.hasNext()) {
            Deque<Long> deque = it.next().getValue();
            while (!deque.isEmpty() && deque.peekFirst() <= cutoff) {
                deque.pollFirst();
            }
            if (deque.isEmpty()) {
                it.remove();
            }
        }
    }
}
