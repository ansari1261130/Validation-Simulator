package io.validationsimulator.compatibility;

import java.io.IOException;
import java.nio.file.Files;
import java.util.List;
import java.util.Map;

import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

@RestController
class LegacyController {
    private final LegacySettings settings;
    private final ObjectMapper mapper;
    private final LegacyUpstream upstream;

    LegacyController(LegacySettings settings, ObjectMapper mapper, LegacyUpstream upstream) {
        this.settings = settings;
        this.mapper = mapper;
        this.upstream = upstream;
    }

    @GetMapping("/api/health")
    void health(HttpServletRequest request, HttpServletResponse response) throws IOException {
        var body = mapper.createObjectNode().put("ok", true);
        String version = upstream.nodeVersion(request.getLocalPort());
        body.put("node", version);
        LegacyResponse.write(mapper, response, 200, body);
    }

    @GetMapping("/api/config")
    void config(HttpServletResponse response) throws IOException {
        LegacyResponse.write(mapper, response, 200, Map.of(
                "connections", read("connections.json", mapper.createObjectNode()),
                "aliases", read("aliases.json", mapper.createArrayNode())));
    }

    private JsonNode read(String file, JsonNode fallback) {
        try (var input = Files.newInputStream(settings.configDirectory().resolve(file))) {
            var content = mapper.reader().with(DeserializationFeature.FAIL_ON_TRAILING_TOKENS).readTree(input);
            return content == null || content.isMissingNode() ? fallback : content;
        } catch (IOException ignored) {
            return fallback;
        }
    }
}

