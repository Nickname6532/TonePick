package tonepick;

import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.util.Optional;
import java.util.UUID;

/**
 * PostgreSQL 사용자 및 세션 저장소.
 * 모든 SQL은 PreparedStatement 파라미터 바인딩만 사용하여 SQL Injection을 원천 차단한다.
 */
final class UserRepository {
    private static final String PG_UNIQUE_VIOLATION = "23505";

    private final Database db;

    UserRepository(Database db) {
        if (db == null) throw new IllegalArgumentException("db is required");
        this.db = db;
    }

    record UserRecord(
            UUID id,
            byte[] emailBlindIndex,
            String emailEncrypted,
            String displayNameEncrypted,
            String passwordHash,
            int keyVersion,
            int failedLoginAttempts,
            Instant lockedUntil,
            Instant createdAt,
            Instant updatedAt) {}

    record SessionRecord(
            byte[] tokenHash,
            UUID userId,
            Instant expiresAt,
            Instant createdAt) {}

    UserRecord insertUser(UUID id,
                          byte[] emailBlindIndex,
                          String emailEncrypted,
                          String displayNameEncrypted,
                          String passwordHash,
                          int keyVersion) throws SQLException {
        String sql = """
                INSERT INTO users (
                    id, email_blind_index, email_encrypted, display_name_encrypted,
                    password_hash, key_version
                )
                VALUES (?, ?, ?, ?, ?, ?)
                RETURNING id, email_blind_index, email_encrypted, display_name_encrypted,
                          password_hash, key_version, failed_login_attempts, locked_until,
                          created_at, updated_at
                """;
        try (Connection conn = db.getConnection();
             PreparedStatement ps = conn.prepareStatement(sql)) {
            ps.setObject(1, id);
            ps.setBytes(2, emailBlindIndex);
            ps.setString(3, emailEncrypted);
            ps.setString(4, displayNameEncrypted);
            ps.setString(5, passwordHash);
            ps.setShort(6, (short) keyVersion);
            try (ResultSet rs = ps.executeQuery()) {
                if (!rs.next()) {
                    throw new SQLException("INSERT INTO users returned no row");
                }
                return mapUser(rs);
            }
        } catch (SQLException e) {
            if (PG_UNIQUE_VIOLATION.equals(e.getSQLState())) {
                throw new DuplicateEmailException("email already registered", e);
            }
            throw e;
        }
    }

    Optional<UserRecord> findUserByEmailBlindIndex(byte[] blindIndex) throws SQLException {
        String sql = """
                SELECT id, email_blind_index, email_encrypted, display_name_encrypted,
                       password_hash, key_version, failed_login_attempts, locked_until,
                       created_at, updated_at
                FROM users
                WHERE email_blind_index = ?
                """;
        try (Connection conn = db.getConnection();
             PreparedStatement ps = conn.prepareStatement(sql)) {
            ps.setBytes(1, blindIndex);
            try (ResultSet rs = ps.executeQuery()) {
                return rs.next() ? Optional.of(mapUser(rs)) : Optional.empty();
            }
        }
    }

    Optional<UserRecord> findUserById(UUID userId) throws SQLException {
        String sql = """
                SELECT id, email_blind_index, email_encrypted, display_name_encrypted,
                       password_hash, key_version, failed_login_attempts, locked_until,
                       created_at, updated_at
                FROM users
                WHERE id = ?
                """;
        try (Connection conn = db.getConnection();
             PreparedStatement ps = conn.prepareStatement(sql)) {
            ps.setObject(1, userId);
            try (ResultSet rs = ps.executeQuery()) {
                return rs.next() ? Optional.of(mapUser(rs)) : Optional.empty();
            }
        }
    }

    /**
     * 로그인 실패 횟수를 원자적으로 증가시키고, 임계치 도달 시 계정을 일정 시간 잠근다.
     */
    int recordFailedLogin(UUID userId, int maxAttempts, Duration lockDuration) throws SQLException {
        long lockSeconds = Math.max(1L, lockDuration.toSeconds());
        String sql = """
                UPDATE users
                SET failed_login_attempts = CASE
                        WHEN locked_until IS NOT NULL AND locked_until <= now() THEN 1
                        ELSE failed_login_attempts + 1
                    END,
                    locked_until = CASE
                        WHEN (CASE
                                WHEN locked_until IS NOT NULL AND locked_until <= now() THEN 1
                                ELSE failed_login_attempts + 1
                              END) >= ?
                        THEN now() + (? * interval '1 second')
                        ELSE NULL
                    END,
                    updated_at = now()
                WHERE id = ?
                RETURNING failed_login_attempts
                """;
        try (Connection conn = db.getConnection();
             PreparedStatement ps = conn.prepareStatement(sql)) {
            ps.setInt(1, maxAttempts);
            ps.setLong(2, lockSeconds);
            ps.setObject(3, userId);
            try (ResultSet rs = ps.executeQuery()) {
                return rs.next() ? rs.getInt(1) : 0;
            }
        }
    }

    void resetLoginFailures(UUID userId) throws SQLException {
        String sql = """
                UPDATE users
                SET failed_login_attempts = 0,
                    locked_until = NULL,
                    updated_at = now()
                WHERE id = ?
                """;
        try (Connection conn = db.getConnection();
             PreparedStatement ps = conn.prepareStatement(sql)) {
            ps.setObject(1, userId);
            ps.executeUpdate();
        }
    }

    void updatePasswordHash(UUID userId, String newPhcHash) throws SQLException {
        String sql = """
                UPDATE users
                SET password_hash = ?,
                    updated_at = now()
                WHERE id = ?
                """;
        try (Connection conn = db.getConnection();
             PreparedStatement ps = conn.prepareStatement(sql)) {
            ps.setString(1, newPhcHash);
            ps.setObject(2, userId);
            ps.executeUpdate();
        }
    }

    void createSession(byte[] tokenHash, UUID userId, Instant expiresAt) throws SQLException {
        String sql = """
                INSERT INTO user_sessions (token_hash, user_id, expires_at)
                VALUES (?, ?, ?)
                """;
        try (Connection conn = db.getConnection();
             PreparedStatement ps = conn.prepareStatement(sql)) {
            ps.setBytes(1, tokenHash);
            ps.setObject(2, userId);
            ps.setTimestamp(3, Timestamp.from(expiresAt));
            ps.executeUpdate();
        }
    }

    Optional<SessionRecord> findValidSession(byte[] tokenHash) throws SQLException {
        String sql = """
                SELECT token_hash, user_id, expires_at, created_at
                FROM user_sessions
                WHERE token_hash = ? AND expires_at > now()
                """;
        try (Connection conn = db.getConnection();
             PreparedStatement ps = conn.prepareStatement(sql)) {
            ps.setBytes(1, tokenHash);
            try (ResultSet rs = ps.executeQuery()) {
                return rs.next() ? Optional.of(mapSession(rs)) : Optional.empty();
            }
        }
    }

    void deleteSession(byte[] tokenHash) throws SQLException {
        String sql = "DELETE FROM user_sessions WHERE token_hash = ?";
        try (Connection conn = db.getConnection();
             PreparedStatement ps = conn.prepareStatement(sql)) {
            ps.setBytes(1, tokenHash);
            ps.executeUpdate();
        }
    }

    int deleteExpiredSessions() throws SQLException {
        String sql = "DELETE FROM user_sessions WHERE expires_at <= now()";
        try (Connection conn = db.getConnection();
             PreparedStatement ps = conn.prepareStatement(sql)) {
            return ps.executeUpdate();
        }
    }

    private static UserRecord mapUser(ResultSet rs) throws SQLException {
        Timestamp locked = rs.getTimestamp("locked_until");
        return new UserRecord(
                rs.getObject("id", UUID.class),
                rs.getBytes("email_blind_index"),
                rs.getString("email_encrypted"),
                rs.getString("display_name_encrypted"),
                rs.getString("password_hash"),
                rs.getShort("key_version"),
                rs.getInt("failed_login_attempts"),
                locked == null ? null : locked.toInstant(),
                rs.getTimestamp("created_at").toInstant(),
                rs.getTimestamp("updated_at").toInstant());
    }

    private static SessionRecord mapSession(ResultSet rs) throws SQLException {
        return new SessionRecord(
                rs.getBytes("token_hash"),
                rs.getObject("user_id", UUID.class),
                rs.getTimestamp("expires_at").toInstant(),
                rs.getTimestamp("created_at").toInstant());
    }

    static final class DuplicateEmailException extends RuntimeException {
        private static final long serialVersionUID = 1L;

        DuplicateEmailException(String message, Throwable cause) {
            super(message, cause);
        }
    }
}
