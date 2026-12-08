package io.validationsimulator.modules.pivot.service;

import java.util.Map;
import java.util.concurrent.TimeUnit;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import io.validationsimulator.modules.pivot.engine.DaxGenerator;
import io.validationsimulator.modules.pivot.engine.DemoModels;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

@Service
public class DemoPivotService {
    private final ObjectMapper mapper;

    public DemoPivotService(ObjectMapper mapper) {
        this.mapper = mapper;
    }

    public Object execute(String path, String server, JsonNode body) {
        try {
            return switch (path) {
                case "/api/connect" -> Map.of("catalogs", DemoModels.catalogs(server), "auth", "demo");
                case "/api/schema" -> DemoModels.schema(server);
                case "/api/values" -> values(server, body);
                case "/api/pivot" -> pivot(server, body.path("queries"));
                default -> throw new ResponseStatusException(HttpStatus.NOT_FOUND);
            };
        } catch (IllegalArgumentException failure) {
            throw new ResponseStatusException(HttpStatus.INTERNAL_SERVER_ERROR, failure.getMessage(), failure);
        }
    }

    private Map<String, Object> values(String server, JsonNode body) {
        if (!DaxGenerator.truthy(body.path("table")) || !DaxGenerator.truthy(body.path("column"))) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "table and column are required.");
        }
        return DemoModels.values(server, body);
    }

    private Map<String, Object> pivot(String server, JsonNode queries) {
        if (!queries.isArray() || queries.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "No queries supplied.");
        }
        var results = mapper.createArrayNode();
        for (var query : queries) {
            long started = System.nanoTime();
            var spec = query.path("spec");
            String dax = DaxGenerator.pivot(spec);
            var data = DemoModels.pivot(server, spec);
            var result = results.addObject();
            if (query.has("name")) result.set("name", query.get("name"));
            result.put("dax", dax);
            result.set("columns", mapper.valueToTree(data.columns()));
            result.set("rows", mapper.valueToTree(data.rows()));
            result.put("truncated", data.truncated());
            result.put("ms", TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - started));
        }
        return Map.of("results", results);
    }
}
