package tonepick;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.Properties;

/**
 * PostgreSQL JDBC 연결 및 스키마 초기화 관리자.
 *
 * 환경 변수:
 *   - TONEPICK_DB_URL       (기본: jdbc:postgresql://localhost:5432/tonepick)
 *   - TONEPICK_DB_USER      (기본: 현재 OS 사용자명)
 *   - TONEPICK_DB_PASSWORD  (기본: 빈 문자열)
 *
 * DB가 연결 불가한 환경에서도 카탈로그 읽기 전용 API는 깨지지 않도록
 * 초기화 실패 시 예외로 서버를 종료하지 않고 상태만 비활성으로 기록한다.
 */
final class Database {
    static final String DEFAULT_URL = "jdbc:postgresql://localhost:5432/tonepick";

    private static final String FALLBACK_SCHEMA_SQL = """
            CREATE TABLE IF NOT EXISTS users (
                id UUID PRIMARY KEY,
                email_blind_index BYTEA UNIQUE NOT NULL CHECK (octet_length(email_blind_index) = 32),
                email_encrypted TEXT NOT NULL,
                display_name_encrypted TEXT NOT NULL,
                password_hash TEXT NOT NULL,
                key_version SMALLINT NOT NULL DEFAULT 1 CHECK (key_version >= 1),
                failed_login_attempts INT NOT NULL DEFAULT 0 CHECK (failed_login_attempts >= 0),
                locked_until TIMESTAMPTZ,
                created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
            );
            CREATE TABLE IF NOT EXISTS user_sessions (
                token_hash BYTEA PRIMARY KEY CHECK (octet_length(token_hash) = 32),
                user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                expires_at TIMESTAMPTZ NOT NULL,
                created_at TIMESTAMPTZ NOT NULL DEFAULT now()
            );
            CREATE INDEX IF NOT EXISTS idx_user_sessions_user_id ON user_sessions(user_id);
            CREATE INDEX IF NOT EXISTS idx_user_sessions_expires_at ON user_sessions(expires_at);
            """;

    private final String url;
    private final String user;
    private final String password;
    private final Path schemaPath;
    private volatile boolean schemaInitialized;
    private volatile String lastError;

    Database(String url, String user, String password, Path schemaPath) {
        this.url = (url == null || url.isBlank()) ? DEFAULT_URL : url.trim();
        this.user = (user == null) ? "" : user.trim();
        this.password = (password == null) ? "" : password;
        this.schemaPath = schemaPath;
    }

    static Database fromEnv(Path dataDir) {
        String url = env("TONEPICK_DB_URL", DEFAULT_URL);
        String defaultUser = System.getProperty("user.name", "postgres");
        String user = env("TONEPICK_DB_USER", defaultUser);
        String password = envRaw("TONEPICK_DB_PASSWORD", "");

        Path schemaPath = null;
        if (dataDir != null && dataDir.getParent() != null) {
            Path candidate = dataDir.getParent().resolve("sql").resolve("schema.sql");
            if (Files.isRegularFile(candidate)) {
                schemaPath = candidate;
            }
        }
        if (schemaPath == null) {
            Path fallback = Path.of("backend/sql/schema.sql").toAbsolutePath().normalize();
            if (Files.isRegularFile(fallback)) {
                schemaPath = fallback;
            }
        }
        return new Database(url, user, password, schemaPath);
    }

    /** 기동 시 PostgreSQL 연결 및 스키마 적용을 시도한다. 실패해도 예외를 던지지 않는다. */
    boolean tryInitialize() {
        try (Connection conn = openConnection()) {
            applySchema(conn);
            this.schemaInitialized = true;
            this.lastError = null;
            return true;
        } catch (Exception e) {
            this.schemaInitialized = false;
            this.lastError = e.getMessage();
            System.err.println("[TonePick DB] PostgreSQL unavailable (" + url + "): " + e.getMessage()
                    + " — catalog endpoints remain available; auth endpoints will return 503 until DB is reachable.");
            return false;
        }
    }

    Connection getConnection() throws SQLException {
        Connection conn = openConnection();
        if (!schemaInitialized) {
            synchronized (this) {
                if (!schemaInitialized) {
                    applySchema(conn);
                    schemaInitialized = true;
                    lastError = null;
                }
            }
        }
        return conn;
    }

    boolean isHealthy() {
        try (Connection conn = openConnection();
             PreparedStatement ps = conn.prepareStatement("SELECT 1");
             ResultSet rs = ps.executeQuery()) {
            boolean ok = rs.next();
            if (ok && !schemaInitialized) {
                synchronized (this) {
                    if (!schemaInitialized) {
                        applySchema(conn);
                        schemaInitialized = true;
                    }
                }
            }
            if (ok) lastError = null;
            return ok;
        } catch (Exception e) {
            lastError = e.getMessage();
            return false;
        }
    }

    String url() {
        return url;
    }

    String lastError() {
        return lastError;
    }

    private Connection openConnection() throws SQLException {
        try {
            Class.forName("org.postgresql.Driver");
        } catch (ClassNotFoundException e) {
            throw new SQLException("PostgreSQL JDBC driver not found in classpath", e);
        }
        Properties props = new Properties();
        if (!user.isEmpty()) {
            props.setProperty("user", user);
        }
        if (!password.isEmpty()) {
            props.setProperty("password", password);
        }
        props.setProperty("connectTimeout", "3");
        props.setProperty("socketTimeout", "10");
        props.setProperty("ApplicationName", "tonepick-backend");
        return DriverManager.getConnection(url, props);
    }

    private void applySchema(Connection conn) throws SQLException {
        String sql = loadSchemaSql();
        try (Statement stmt = conn.createStatement()) {
            for (String raw : sql.split(";")) {
                String cleaned = stripSqlComments(raw).trim();
                if (!cleaned.isEmpty()) {
                    stmt.execute(cleaned);
                }
            }
        }
    }

    private String loadSchemaSql() {
        if (schemaPath != null && Files.isRegularFile(schemaPath)) {
            try {
                return Files.readString(schemaPath, StandardCharsets.UTF_8);
            } catch (IOException e) {
                System.err.println("[TonePick DB] Failed to read " + schemaPath + ", using embedded schema: " + e.getMessage());
            }
        }
        return FALLBACK_SCHEMA_SQL;
    }

    private static String stripSqlComments(String sql) {
        StringBuilder sb = new StringBuilder();
        for (String line : sql.split("\n")) {
            String trimmed = line.trim();
            if (!trimmed.startsWith("--")) {
                sb.append(line).append('\n');
            }
        }
        return sb.toString();
    }

    private static String env(String key, String fallback) {
        String v = System.getenv(key);
        return v == null || v.isBlank() ? fallback : v.trim();
    }

    private static String envRaw(String key, String fallback) {
        String v = System.getenv(key);
        return v == null ? fallback : v;
    }
}
