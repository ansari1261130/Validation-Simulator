package io.validationsimulator.modules.pivot.service;

import java.nio.file.Path;
import java.time.Instant;
import java.util.Map;
import java.util.UUID;
import java.time.Instant;

import com.fasterxml.jackson.databind.ObjectMapper;
import io.validationsimulator.connection.AnalysisServicesPool;
import io.validationsimulator.connection.PowerBiRestProvider;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.mockito.ArgumentMatchers.nullable;
import static org.mockito.ArgumentMatchers.anyString;

class LivePivotServiceTest {
    private final ObjectMapper mapper = new ObjectMapper();

    @Test
    void manualAnalysisServicesValuesAreExecutedNatively() throws Exception {
        var powerBi = mock(PowerBiRestProvider.class);
        var pool = mock(AnalysisServicesPool.class);
        var service = new LivePivotService(powerBi, pool, mapper, "powershell.exe", Path.of("ps"));
        var connection = mapper.createObjectNode()
                .put("server", "analysis.example.invalid")
                .put("catalog", "Fixture");
        var body = mapper.createObjectNode()
                .put("table", "Date")
                .put("column", "Fiscal Month")
                .put("limit", 500);
        var result = mapper.createObjectNode();
        var columns = result.putArray("columns").add(mapper.createObjectNode().put("type", "String").put("name", "Fiscal Month"));
        var rows = result.putArray("rows");
        rows.add(mapper.createArrayNode().add("FY27 Jul"));
        rows.add(mapper.createArrayNode().add("FY27 Aug"));
        result.put("truncated", false);
        when(pool.query(any(AnalysisServicesPool.Owner.class), eq("analysis.example.invalid"), eq("Fixture"),
                eq(""), nullable(Instant.class), anyString(), eq(501), eq(120))).thenReturn(result);

        @SuppressWarnings("unchecked")
        Map<String, Object> response = (Map<String, Object>) service.execute("/api/values", connection, body);

        assertThat(response.get("type")).isEqualTo("string");
        assertThat(response.get("values").toString()).contains("FY27 Jul");
        verify(pool).query(any(AnalysisServicesPool.Owner.class), eq("analysis.example.invalid"), eq("Fixture"),
                eq(""), nullable(Instant.class), anyString(), eq(501), eq(120));
    }

    @Test
    void powerBiPivotUsesNativeRestQueryInsteadOfNode() throws Exception {
        var powerBi = mock(PowerBiRestProvider.class);
        var pool = mock(AnalysisServicesPool.class);
        var service = new LivePivotService(powerBi, pool, mapper, "powershell.exe", Path.of("ps"));
        var connection = mapper.createObjectNode()
                .put("server", "powerbi://api.powerbi.com/v1.0/myorg/Fixture")
                .put("catalog", "Model")
                .put("token", "fixture-token");
        var spec = mapper.createObjectNode();
        spec.set("rows", mapper.createArrayNode().add(
                mapper.createObjectNode().put("table", "Date").put("column", "Month")));
        spec.set("values", mapper.createArrayNode().add(
                mapper.createObjectNode().put("measure", "Amount")));
        var queries = mapper.createArrayNode().add(mapper.createObjectNode().put("name", "main").set("spec", spec));
        var body = mapper.createObjectNode();
        body.set("queries", queries);
        body.put("maxRows", 42);
        var data = mapper.createObjectNode();
        data.set("columns", mapper.createArrayNode());
        data.set("rows", mapper.createArrayNode());
        data.put("truncated", false);
        when(powerBi.query(eq(connection.path("server").asText()), eq("Model"), eq("fixture-token"),
                any(String.class), eq(42))).thenReturn(data);

        @SuppressWarnings("unchecked")
        Map<String, Object> response = (Map<String, Object>) service.execute("/api/pivot", connection, body);

        assertThat(response).containsKey("results");
        verify(powerBi).query(eq(connection.path("server").asText()), eq("Model"), eq("fixture-token"),
                any(String.class), eq(42));
    }
}
