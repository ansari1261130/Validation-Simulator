package io.validationsimulator.modules.pivot.service;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.time.Instant;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.TimeUnit;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import io.validationsimulator.connection.AnalysisServicesPool;
import io.validationsimulator.connection.PowerBiRestProvider;
import io.validationsimulator.modules.pivot.engine.DaxGenerator;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

@Service
public class LivePivotService {
    private final PowerBiRestProvider powerBi;
    private final AnalysisServicesPool pool;
    private final ObjectMapper mapper;
    private final String powershell;
    private final Path scripts;
    private final Map<String, CacheEntry> schemaCache = new ConcurrentHashMap<>();

    public LivePivotService(PowerBiRestProvider powerBi, AnalysisServicesPool pool, ObjectMapper mapper,
                            @Value("${POWERSHELL_EXECUTABLE:powershell.exe}") String powershell,
                            @Value("${VSIM_PS_DIR:ps}") Path scripts) {
        this.powerBi = powerBi;
        this.pool = pool;
        this.mapper = mapper;
        this.powershell = powershell;
        this.scripts = scripts;
    }

    public Object execute(String path, JsonNode connection, JsonNode body) {
        if (path.equals("/api/pivot") && (!body.path("queries").isArray()
                || body.path("queries").isEmpty())) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "No queries supplied.");
        }
        if (path.equals("/api/values")
                && (body.path("table").asText("").isBlank() || body.path("column").asText("").isBlank())) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "table and column are required.");
        }
        String server = connection.path("server").asText("");
        if (server.isBlank()) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Enter a server name.");
        if (server.startsWith("demo:")) throw new IllegalArgumentException("Live service does not handle demo servers.");
        try {
            return switch (path) {
                case "/api/connect" -> connect(connection);
                case "/api/schema" -> schema(connection, body.path("refresh").asBoolean(false));
                case "/api/values" -> values(connection, body);
                case "/api/pivot" -> pivot(connection, body.path("queries"), body.path("maxRows").isNumber()
                        ? body.path("maxRows").intValue() : 50000);
                default -> throw new ResponseStatusException(HttpStatus.NOT_FOUND);
            };
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE,
                    "Live validation was interrupted.");
        } catch (IOException unavailable) {
            throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, unavailable.getMessage());
        } catch (SecurityException denied) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, denied.getMessage());
        } catch (IllegalArgumentException invalid) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, invalid.getMessage(), invalid);
        }
    }

    private Object connect(JsonNode connection) throws IOException, InterruptedException {
        String server = connection.path("server").asText();
        Grant grant = grant(connection);
        if (server.toLowerCase(Locale.ROOT).startsWith("powerbi://")) {
            if (grant == null) throw new SecurityException("A current Power BI grant is required.");
            return Map.of("catalogs", powerBi.catalogs(server, grant.token()),
                    "auth", grant.source());
        }
        var owner = owner(connection);
        var result = pool.catalogs(owner, server, grant == null ? "" : grant.token(),
                grant == null ? null : grant.expires());
        var catalogs = mapper.createArrayNode();
        result.path("catalogs").forEach(catalogs::add);
        return Map.of("catalogs", catalogs,
                "auth", grant == null ? "Windows integrated" : grant.source());
    }

    private Object schema(JsonNode connection, boolean refresh)
            throws IOException, InterruptedException {
        String server = connection.path("server").asText();
        String catalog = connection.path("catalog").asText("");
        if (catalog.isBlank()) throw new IllegalArgumentException("Select a database / semantic model.");
        String key = (server + "|" + catalog).toLowerCase(Locale.ROOT);
        if (!refresh) {
            CacheEntry hit = schemaCache.get(key);
            if (hit != null && System.currentTimeMillis() - hit.at < 15 * 60 * 1000) return hit.data;
        }
        Grant grant = grant(connection);
        JsonNode result;
        if (server.toLowerCase(Locale.ROOT).startsWith("powerbi://")) {
            if (grant == null) throw new SecurityException("A current Power BI grant is required.");
            result = powerBi.schema(server, catalog, grant.token());
        } else {
            result = pool.schema(owner(connection), server, catalog,
                    grant == null ? "" : grant.token(), grant == null ? null : grant.expires());
        }
        schemaCache.put(key, new CacheEntry(System.currentTimeMillis(), result));
        return result;
    }

    private Map<String, Object> values(JsonNode connection, JsonNode body)
            throws IOException, InterruptedException {
        String table = body.path("table").asText("");
        String column = body.path("column").asText("");
        if (table.isBlank() || column.isBlank())
            throw new IllegalArgumentException("table and column are required.");
        int limit = Math.min(Math.max(body.path("limit").isNumber() ? body.path("limit").intValue() : 500, 1), 5000);
        String dax = DaxGenerator.values(table, column, body.path("search"), limit);
        String server = connection.path("server").asText();
        Grant grant = grant(connection);
        JsonNode result;
        if (server.toLowerCase(Locale.ROOT).startsWith("powerbi://")) {
            if (grant == null) throw new SecurityException("A current Power BI grant is required.");
            result = powerBi.query(server, connection.path("catalog").asText(), grant.token(), dax, limit + 1);
        } else {
            result = pool.query(owner(connection), server, connection.path("catalog").asText(),
                    grant == null ? "" : grant.token(), grant == null ? null : grant.expires(),
                    dax, limit + 1, 120);
        }
        var values = mapper.createArrayNode();
        for (JsonNode row : result.path("rows")) {
            if (values.size() < limit) values.add(row.isArray() && row.size() > 0 ? row.get(0) : mapper.nullNode());
        }
        return Map.of("type", type(result), "values", values,
                "truncated", values.size() < result.path("rows").size()
                        || result.path("truncated").asBoolean(false));
    }

    private Map<String, Object> pivot(JsonNode connection, JsonNode queries, int maxRows)
            throws IOException, InterruptedException {
        if (!queries.isArray() || queries.isEmpty())
            throw new IllegalArgumentException("No queries supplied.");
        int limit = Math.max(maxRows, 1);
        Grant grant = grant(connection);
        String server = connection.path("server").asText();
        var results = mapper.createArrayNode();
        for (JsonNode query : queries) {
            long started = System.nanoTime();
            String dax = DaxGenerator.pivot(query.path("spec"));
            JsonNode data;
            if (server.toLowerCase(Locale.ROOT).startsWith("powerbi://")) {
                if (grant == null) throw new SecurityException("A current Power BI grant is required.");
                data = powerBi.query(server, connection.path("catalog").asText(), grant.token(), dax, limit);
            } else {
                data = pool.query(owner(connection), server, connection.path("catalog").asText(),
                        grant == null ? "" : grant.token(), grant == null ? null : grant.expires(),
                        dax, limit, 600);
            }
            var result = results.addObject();
            if (query.has("name")) result.set("name", query.get("name"));
            result.put("dax", dax);
            result.set("columns", data.path("columns"));
            result.set("rows", data.path("rows"));
            result.put("truncated", data.path("truncated").asBoolean(false));
            result.put("ms", TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - started));
        }
        return Map.of("results", results);
    }

    private String type(JsonNode result) {
        JsonNode columns = result.path("columns");
        if (columns.isEmpty()) return "number";
        return switch (columns.get(0).path("type").asText("String")) {
            case "Boolean" -> "boolean";
            case "DateTime" -> "date";
            case "String", "Object" -> "string";
            default -> "number";
        };
    }

    private AnalysisServicesPool.Owner owner(JsonNode connection) {
        String tenant = connection.path("tenant").asText("");
        String user = connection.path("owner").asText("");
        if (tenant.isBlank() || user.isBlank()) {
            return new AnalysisServicesPool.Owner(UUID.fromString("00000000-0000-0000-0000-000000000001"),
                    UUID.fromString("00000000-0000-0000-0000-000000000002"));
        }
        return new AnalysisServicesPool.Owner(UUID.fromString(tenant), UUID.fromString(user));
    }

    private Grant grant(JsonNode connection) throws IOException, InterruptedException {
        String pasted = connection.path("token").asText("").trim();
        if (!pasted.isBlank()) return new Grant(pasted, jwtExpiry(pasted), "pasted token");
        String server = connection.path("server").asText("");
        if (!server.toLowerCase(Locale.ROOT).startsWith("powerbi://")
                && !server.toLowerCase(Locale.ROOT).startsWith("asazure://")) return null;
        String resource = server.toLowerCase(Locale.ROOT).startsWith("powerbi://")
                ? "https://analysis.windows.net/powerbi/api"
                : "https://" + server.substring(server.indexOf("://") + 3).split("/")[0];
        Process process = new ProcessBuilder(powershell, "-NoProfile", "-NonInteractive",
                "-File", scripts.resolve("gettoken.ps1").toAbsolutePath().normalize().toString(),
                "-Resource", resource)
                .redirectError(ProcessBuilder.Redirect.DISCARD)
                .start();
        String output = new String(process.getInputStream().readAllBytes(), StandardCharsets.UTF_8);
        if (!process.waitFor(5, java.util.concurrent.TimeUnit.MINUTES))
            throw new IOException("Sign-in timed out after 5 minutes.");
        for (String line : output.lines().toList().reversed()) {
            if (!line.trim().startsWith("{")) continue;
            JsonNode result = mapper.readTree(line);
            if (result.path("ok").asBoolean(false)) {
                return new Grant(result.path("token").asText(),
                        parseExpiry(result.path("expiresOn").asText()),
                        result.path("source").asText("PowerShell"));
            }
            throw new IOException(result.path("error").asText("Could not obtain a token."));
        }
        throw new IOException("Could not obtain a token.");
    }

    private static Instant jwtExpiry(String token) {
        try {
            String[] parts = token.split("\\.");
            if (parts.length < 2) return Instant.now().plusSeconds(50 * 60);
            String payload = new String(java.util.Base64.getUrlDecoder().decode(parts[1]), StandardCharsets.UTF_8);
            ObjectMapper local = new ObjectMapper();
            JsonNode parsed = local.readTree(payload);
            if (parsed.has("exp")) return Instant.ofEpochSecond(parsed.path("exp").asLong());
        } catch (Exception ignored) {
        }
        return Instant.now().plusSeconds(50 * 60);
    }

    private static Instant parseExpiry(String value) {
        try {
            return value.isBlank() ? Instant.now().plusSeconds(50 * 60) : Instant.parse(value);
        } catch (Exception invalid) {
            return Instant.now().plusSeconds(50 * 60);
        }
    }

    private record Grant(String token, Instant expires, String source) {}
    private record CacheEntry(long at, JsonNode data) {}
}
