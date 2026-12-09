package io.validationsimulator.connection;

import java.io.IOException;
import java.util.Map;
import java.util.UUID;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import io.validationsimulator.modules.pivot.engine.DaxGenerator;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.security.oauth2.client.ClientAuthorizationRequiredException;
import org.springframework.security.oauth2.client.OAuth2AuthorizeRequest;
import org.springframework.security.oauth2.client.OAuth2AuthorizedClientManager;
import org.springframework.security.oauth2.core.OAuth2AccessToken;
import org.springframework.security.oauth2.core.oidc.user.OidcUser;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

@Service
@Profile("entra & entra-discovery & analysis-services")
public class DelegatedAnalysisServices {
    private final OAuth2AuthorizedClientManager clients;
    private final AnalysisServicesPool pool;
    private final PowerBiRestProvider powerBi;
    private final ObjectMapper mapper;

    DelegatedAnalysisServices(OAuth2AuthorizedClientManager clients, AnalysisServicesPool pool,
                              PowerBiRestProvider powerBi, ObjectMapper mapper) {
        this.clients = clients;
        this.pool = pool;
        this.powerBi = powerBi;
        this.mapper = mapper;
    }

    DelegatedAnalysisServices(OAuth2AuthorizedClientManager clients, AnalysisServicesPool pool) {
        this.clients = clients;
        this.pool = pool;
        this.powerBi = null;
        this.mapper = new ObjectMapper();
    }

    public ResponseEntity<?> metadata(boolean schema, JsonNode connection, HttpServletRequest request,
                                      HttpServletResponse response) {
        String server = connection.path("server").asText("");
        String catalog = connection.path("catalog").asText("");
        if (server.isBlank()) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Enter a server name.");
        if (schema && catalog.isBlank())
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Select a database / semantic model.");
        return authorize(connection, request, response, (owner, grant) -> {
            try {
                if (schema) {
                    if (powerBi != null && server.startsWith("powerbi://")) {
                        return ResponseEntity.ok(powerBi.schema(server, catalog, grant.getTokenValue()));
                    }
                    return ResponseEntity.ok(pool.schema(owner, server, catalog, grant.getTokenValue(),
                            grant.getExpiresAt()));
                }
                if (powerBi != null && server.startsWith("powerbi://")) {
                    return ResponseEntity.ok(Map.of("catalogs",
                            powerBi.catalogs(server, grant.getTokenValue()), "auth", "Microsoft Entra ID"));
                }
                var result = pool.catalogs(owner, server, grant.getTokenValue(), grant.getExpiresAt());
                return ResponseEntity.ok(Map.of("catalogs", result.path("catalogs"),
                        "auth", "Microsoft Entra ID"));
            } catch (IOException | InterruptedException failure) {
                throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, failure.getMessage(), failure);
            }
        });
    }

    public Object values(JsonNode connection, JsonNode body, HttpServletRequest request,
                         HttpServletResponse response) {
        String table = body.path("table").asText("");
        String column = body.path("column").asText("");
        if (table.isBlank() || column.isBlank())
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "table and column are required.");
        int limit = Math.min(Math.max(body.path("limit").isNumber() ? body.path("limit").intValue() : 500, 1), 5000);
        String dax = DaxGenerator.values(table, column, body.path("search"), limit);
        return authorize(connection, request, response, (owner, grant) -> {
            try {
                JsonNode result = powerBi != null && connection.path("server").asText("").startsWith("powerbi://")
                        ? powerBi.query(connection.path("server").asText(), connection.path("catalog").asText(),
                        grant.getTokenValue(), dax, limit + 1)
                        : pool.query(owner, connection.path("server").asText(),
                                connection.path("catalog").asText(), grant.getTokenValue(), grant.getExpiresAt(),
                                dax, limit + 1, 120);
                return valuesResponse(result, limit);
            } catch (IOException | InterruptedException failure) {
                throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, failure.getMessage(), failure);
            }
        });
    }

    public Object pivot(JsonNode connection, JsonNode queries, int maxRows,
                        HttpServletRequest request, HttpServletResponse response) {
        if (!queries.isArray() || queries.isEmpty())
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "No queries supplied.");
        return authorize(connection, request, response, (owner, grant) -> {
            var results = mapper.createArrayNode();
            for (JsonNode query : queries) {
                long started = System.nanoTime();
                String dax = DaxGenerator.pivot(query.path("spec"));
                try {
                    JsonNode data = powerBi != null && connection.path("server").asText("").startsWith("powerbi://")
                            ? powerBi.query(connection.path("server").asText(), connection.path("catalog").asText(),
                            grant.getTokenValue(), dax, maxRows)
                            : pool.query(owner, connection.path("server").asText(),
                                    connection.path("catalog").asText(), grant.getTokenValue(), grant.getExpiresAt(),
                                    dax, maxRows, 600);
                    var result = results.addObject();
                    if (query.has("name")) result.set("name", query.get("name"));
                    result.put("dax", dax);
                    result.set("columns", data.path("columns"));
                    result.set("rows", data.path("rows"));
                    result.put("truncated", data.path("truncated").asBoolean(false));
                    result.put("ms", java.util.concurrent.TimeUnit.NANOSECONDS.toMillis(
                            System.nanoTime() - started));
                } catch (IOException | InterruptedException failure) {
                    throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, failure.getMessage(), failure);
                }
            }
            return Map.of("results", results);
        });
    }

    private Map<String, Object> valuesResponse(JsonNode result, int limit) {
        JsonNode columns = result.path("columns");
        JsonNode rows = result.path("rows");
        var values = mapper.createArrayNode();
        for (JsonNode row : rows) {
            if (values.size() < limit) {
                values.add(row.isArray() && row.size() > 0 ? row.get(0) : mapper.nullNode());
            }
        }
        String type = "number";
        if (!columns.isEmpty()) {
            String clr = columns.get(0).path("type").asText("String");
            type = switch (clr) {
                case "Boolean" -> "boolean";
                case "DateTime" -> "date";
                case "String", "Object" -> "string";
                default -> "number";
            };
        }
        return Map.of("type", type, "values", values,
                "truncated", values.size() < rows.size() || result.path("truncated").asBoolean(false));
    }

    private ResponseEntity<?> authorize(JsonNode connection, HttpServletRequest request,
                                        HttpServletResponse response, AuthorizedCall call) {
        if (!(request.getUserPrincipal() instanceof Authentication authentication)
                || !(authentication.getPrincipal() instanceof OidcUser user)) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Entra tenant and user identity required.");
        }
        AnalysisServicesPool.Owner owner;
        try {
            owner = new AnalysisServicesPool.Owner(UUID.fromString(user.getClaimAsString("tid")),
                    UUID.fromString(user.getClaimAsString("oid")));
        } catch (IllegalArgumentException | NullPointerException invalid) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Entra tenant and user identity required.");
        }
        try {
            var client = clients.authorize(OAuth2AuthorizeRequest.withClientRegistrationId("power-bi")
                    .principal(authentication).attribute(HttpServletRequest.class.getName(), request)
                    .attribute(HttpServletResponse.class.getName(), response).build());
            if (client != null) {
                var grant = client.getAccessToken();
                Object body = call.execute(owner, grant);
                if (body instanceof ResponseEntity<?> entity) return entity;
                return ResponseEntity.ok(body);
            }
        } catch (ClientAuthorizationRequiredException required) {
            // Browser completes consent and retries.
        } catch (SecurityException denied) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, denied.getMessage());
        } catch (ResponseStatusException failure) {
            throw failure;
        }
        return ResponseEntity.status(HttpStatus.CONFLICT).body(Map.of(
                "error", "Delegated authorization required.",
                "authorizationUrl", "/oauth2/authorization/power-bi"));
    }

    @FunctionalInterface
    private interface AuthorizedCall {
        Object execute(AnalysisServicesPool.Owner owner, OAuth2AccessToken grant);
    }
}
