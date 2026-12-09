package io.validationsimulator.connection;

import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.springframework.stereotype.Service;
import org.springframework.web.client.RestClient;
import org.springframework.beans.factory.annotation.Autowired;

@Service
public class PowerBiRestProvider {
    private static final String API = "https://api.powerbi.com/v1.0/myorg";
    private static final int LIMIT = 100_000;

    private final RestClient client;
    private final ObjectMapper mapper;

    @Autowired
    public PowerBiRestProvider(ObjectMapper mapper) {
        this.client = RestClient.create();
        this.mapper = mapper;
    }

    PowerBiRestProvider(RestClient client, ObjectMapper mapper) {
        this.client = client;
        this.mapper = mapper;
    }

    public List<String> catalogs(String server, String token) {
        String workspace = workspaceName(server);
        String workspaceId = workspaceId(token, workspace);
        JsonNode page = get(token, "/groups/" + workspaceId + "/datasets");
        var names = new ArrayList<String>();
        page.path("value").forEach(dataset -> names.add(dataset.path("name").asText()));
        names.sort(String.CASE_INSENSITIVE_ORDER);
        return names;
    }

    public JsonNode schema(String server, String catalog, String token) {
        JsonNode columns = query(server, catalog, token,
                "EVALUATE INFO.VIEW.COLUMNS()", LIMIT);
        JsonNode measures = query(server, catalog, token,
                "EVALUATE INFO.VIEW.MEASURES()", LIMIT);
        var tables = new java.util.LinkedHashMap<String, Set<String>>();
        for (JsonNode row : columns.path("rows")) {
            ObjectNode data = rowObject(columns.path("columns"), row);
            if (Boolean.FALSE.equals(asBoolean(data.path("IsHidden")))
                    && data.path("Table").isTextual()
                    && data.path("Name").isTextual()) {
                String table = data.path("Table").textValue();
                String name = data.path("Name").textValue();
                if (!name.startsWith("RowNumber")) {
                    tables.computeIfAbsent(table, ignored -> new HashSet<>()).add(name);
                }
            }
        }
        var tableNodes = mapper.createArrayNode();
        tables.keySet().stream().sorted(String.CASE_INSENSITIVE_ORDER).forEach(table ->
                tableNodes.add(mapper.createObjectNode().put("name", table).set("columns",
                        mapper.valueToTree(tables.get(table).stream()
                                .sorted(String.CASE_INSENSITIVE_ORDER).toList()))));
        var measureNodes = mapper.createArrayNode();
        for (JsonNode row : measures.path("rows")) {
            ObjectNode data = rowObject(measures.path("columns"), row);
            if (!Boolean.TRUE.equals(asBoolean(data.path("IsHidden"))) && data.path("Name").isTextual()) {
                measureNodes.add(mapper.createObjectNode()
                        .put("name", data.path("Name").textValue())
                        .put("table", data.path("Table").isTextual() ? data.path("Table").textValue() : "")
                        .put("folder", data.path("DisplayFolder").isTextual() ? data.path("DisplayFolder").textValue() : ""));
            }
        }
        ObjectNode schema = mapper.createObjectNode();
        schema.put("cube", "Model");
        schema.set("tables", tableNodes);
        schema.set("measures", measureNodes);
        return schema;
    }

    public JsonNode query(String server, String catalog, String token, String dax, int maxRows) {
        if (catalog == null || catalog.isBlank()) throw new IllegalArgumentException("Select a database / semantic model.");
        String workspace = workspaceName(server);
        String workspaceId = workspaceId(token, workspace);
        String datasetId = datasetId(token, workspaceId, catalog);
        ObjectNode request = mapper.createObjectNode();
        request.set("queries", mapper.createArrayNode().add(mapper.createObjectNode().put("query", dax)));
        request.set("serializerSettings", mapper.createObjectNode().put("includeNulls", true));
        JsonNode response = post(token, "/groups/" + workspaceId + "/datasets/" + datasetId + "/executeQueries", request);
        JsonNode result = response.path("results").get(0);
        if (response.has("error") || result.has("error")
                || !result.path("tables").isArray() || result.path("tables").size() != 1) {
            throw new IllegalStateException("Power BI DAX result error: " + response.toString());
        }
        JsonNode rows = result.path("tables").get(0).path("rows");
        if (!rows.isArray()) throw new IllegalStateException("Power BI did not return a single query table.");
        var outputColumns = mapper.createArrayNode();
        var outputRows = mapper.createArrayNode();
        if (!rows.isEmpty()) {
            var first = rows.get(0);
            var names = new ArrayList<String>();
            first.fieldNames().forEachRemaining(names::add);
            for (String name : names) {
                outputColumns.add(mapper.createObjectNode()
                        .put("name", name)
                        .put("type", inferType(first.path(name))));
            }
            int limit = Math.min(Math.max(maxRows, 1), LIMIT);
            int count = 0;
            for (JsonNode row : rows) {
                if (count++ >= limit) break;
                var output = mapper.createArrayNode();
                for (String name : names) output.add(row.has(name) && !row.get(name).isNull() ? row.get(name) : mapper.nullNode());
                outputRows.add(output);
            }
        }
        ObjectNode output = mapper.createObjectNode();
        output.set("columns", outputColumns);
        output.set("rows", outputRows);
        output.put("truncated", rows.size() > Math.min(Math.max(maxRows, 1), LIMIT) || rows.size() >= LIMIT);
        return output;
    }

    private String workspaceName(String server) {
        java.util.regex.Matcher matcher = java.util.regex.Pattern
                .compile("^powerbi://[^/]+/v1\\.0/[^/]+/(.+?)/?$", java.util.regex.Pattern.CASE_INSENSITIVE)
                .matcher(server == null ? "" : server.trim());
        if (!matcher.find()) throw new IllegalArgumentException(
                "Power BI server must look like powerbi://api.powerbi.com/v1.0/myorg/<workspace name>");
        return java.net.URLDecoder.decode(matcher.group(1), StandardCharsets.UTF_8);
    }

    private String workspaceId(String token, String name) {
        String filter = "name eq '" + name.replace("'", "''") + "'";
        String path = "/groups?$filter=" + URLEncoder.encode(filter, StandardCharsets.UTF_8) + "&$top=5";
        JsonNode page = get(token, path);
        for (JsonNode group : page.path("value")) {
            if (name.equalsIgnoreCase(group.path("name").asText())) return group.path("id").asText();
        }
        throw new IllegalStateException("Workspace \"" + name + "\" was not found, or your account has no access to it.");
    }

    private String datasetId(String token, String workspaceId, String catalog) {
        JsonNode page = get(token, "/groups/" + workspaceId + "/datasets");
        for (JsonNode dataset : page.path("value")) {
            if (catalog.equalsIgnoreCase(dataset.path("name").asText())) return dataset.path("id").asText();
        }
        throw new IllegalStateException("Semantic model \"" + catalog + "\" was not found.");
    }

    private JsonNode get(String token, String path) {
        return client.get().uri(API + path)
                .header("Authorization", "Bearer " + token)
                .retrieve()
                .body(JsonNode.class);
    }

    private JsonNode post(String token, String path, JsonNode body) {
        return client.post().uri(API + path)
                .header("Authorization", "Bearer " + token)
                .body(body)
                .retrieve()
                .body(JsonNode.class);
    }

    private ObjectNode rowObject(JsonNode columns, JsonNode row) {
        var result = mapper.createObjectNode();
        for (int i = 0; i < columns.size(); i++) {
            JsonNode column = columns.get(i);
            String name = column.path("name").asText();
            result.set(name, i < row.size() ? row.get(i) : mapper.nullNode());
        }
        return result;
    }

    private Boolean asBoolean(JsonNode node) {
        return node.isBoolean() ? node.booleanValue() : null;
    }

    private String inferType(JsonNode value) {
        if (value.isNumber()) return "Double";
        if (value.isBoolean()) return "Boolean";
        if (value.isTextual() && value.asText().matches("^\\d{4}-\\d{2}-\\d{2}T")) return "DateTime";
        return "String";
    }
}
