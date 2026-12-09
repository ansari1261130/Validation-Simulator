package io.validationsimulator.compatibility;

import java.io.ByteArrayInputStream;
import java.io.InputStream;
import java.net.http.HttpHeaders;
import java.net.http.HttpResponse;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.WebMvcTest;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import io.validationsimulator.modules.pivot.service.DemoPivotService;
import io.validationsimulator.modules.pivot.service.LivePivotService;
import io.validationsimulator.connection.AnalysisServicesPool;
import io.validationsimulator.connection.PowerBiRestProvider;
import org.springframework.context.annotation.Import;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

import io.validationsimulator.identity.SecurityConfiguration;

import static java.nio.charset.StandardCharsets.UTF_8;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@WebMvcTest({LegacyController.class, LegacyForwardingController.class, io.validationsimulator.modules.pivot.controller.PivotController.class})
@Import({SecurityConfiguration.class, DemoPivotService.class, LivePivotService.class})
@EnableConfigurationProperties(LegacySettings.class)
@ActiveProfiles("local")
class LegacyApiTest {
    @MockitoBean
    AnalysisServicesPool analysisServicesPool;
    @MockitoBean
    PowerBiRestProvider powerBiRestProvider;
    @TempDir
    static Path configuration;

    @DynamicPropertySource
    static void paths(DynamicPropertyRegistry properties) {
        properties.add("vsim.legacy.config-directory", () -> configuration.toString());
    }

    @Autowired
    MockMvc mvc;

    @MockitoBean
    LegacyUpstream upstream;

    @BeforeEach
    void seedConfig() throws Exception {
        Files.writeString(configuration.resolve("connections.json"), "{\"A\":{\"server\":\"demo:ours\"}}");
        Files.writeString(configuration.resolve("aliases.json"), "[]");
    }

    @Test
    void healthPreservesLegacyFieldsAndNoStore() throws Exception {
        when(upstream.nodeVersion(anyInt())).thenReturn("v22.13.0");
        mvc.perform(get("/api/health")).andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(header().doesNotExist("Content-Type"))
                .andExpect(content().json("{\"ok\":true,\"node\":\"v22.13.0\"}"));
    }

    @Test
    void configurationReadsAndIndependentlyFallsBackOnInvalidFiles() throws Exception {
        Files.writeString(configuration.resolve("aliases.json"), "[] garbage");
        mvc.perform(get("/api/config")).andExpect(status().isOk())
                .andExpect(content().json("{\"connections\":{\"A\":{\"server\":\"demo:ours\"}},\"aliases\":[]}"));
        Files.writeString(configuration.resolve("aliases.json"), "[[\"A\",\"B\"]]");
        Files.delete(configuration.resolve("connections.json"));
        mvc.perform(get("/api/config")).andExpect(status().isOk())
                .andExpect(content().json("{\"connections\":{},\"aliases\":[[\"A\",\"B\"]]}"));
    }

    @Test
    void rejectsCrossOriginAndUnknownOperations() throws Exception {
        mvc.perform(post("/api/pivot").header("Origin", "https://example.invalid").content("{}"))
                .andExpect(status().isForbidden()).andExpect(content().json("{\"error\":\"Forbidden\"}"));
        mvc.perform(post("/api/unknown")).andExpect(status().isNotFound())
                .andExpect(content().json("{\"error\":\"Unknown endpoint\"}"));
        verifyNoInteractions(upstream);
    }

    @Test
    void forwardsNdjsonAndPreservesUpstreamErrorEnvelope() throws Exception {
        String stream = "{\"type\":\"started\"}\n{\"type\":\"complete\",\"results\":[]}\n";
        var streamed = reply(200, "application/x-ndjson; charset=utf-8", stream);
        when(upstream.forward(eq("/api/notebooks/compare-batch"), any(), eq("{\"stream\":true}".getBytes(UTF_8))))
                .thenReturn(streamed);
        mvc.perform(post("/api/notebooks/compare-batch").content("{\"stream\":true}")).andExpect(status().isOk())
                .andExpect(header().string("Content-Type", "application/x-ndjson; charset=utf-8"))
                .andExpect(content().bytes(stream.getBytes(UTF_8)));
        var rejected = reply(400, null, "{\"error\":\"No queries supplied.\"}");
        when(upstream.forward(eq("/api/pivot"), any(), any())).thenReturn(rejected);
        mvc.perform(post("/api/pivot").content("{}")).andExpect(status().isBadRequest())
                .andExpect(content().json("{\"error\":\"No queries supplied.\"}"));
    }

    @Test
    void packagedBrowserResourcesUseExistingPaths() throws Exception {
        mvc.perform(get("/index.html")).andExpect(status().isOk());
        mvc.perform(get("/file-worker.js")).andExpect(status().isOk());
        mvc.perform(get("/vendor/cytoscape.min.js")).andExpect(status().isOk());
        mvc.perform(get("/vendor/cytoscape-dagre.min.js")).andExpect(status().isOk());
    }

    @SuppressWarnings("unchecked")
    private HttpResponse<InputStream> reply(int status, String contentType, String body) {
        HttpResponse<InputStream> response = mock(HttpResponse.class);
        when(response.statusCode()).thenReturn(status);
        when(response.headers()).thenReturn(HttpHeaders.of(contentType == null
                ? Map.of("Cache-Control", List.of("no-store"))
                : Map.of("Content-Type", List.of(contentType)), (name, value) -> true));
        when(response.body()).thenReturn(new ByteArrayInputStream(body.getBytes(UTF_8)));
        return response;
    }
}
