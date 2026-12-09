package io.validationsimulator.modules.pivot.controller;

import java.io.IOException;

import com.fasterxml.jackson.databind.ObjectMapper;
import io.validationsimulator.connection.DelegatedAnalysisServices;
import io.validationsimulator.modules.pivot.service.DemoPivotService;
import io.validationsimulator.modules.pivot.service.LivePivotService;
import io.validationsimulator.compatibility.LegacyResponse;
import io.validationsimulator.compatibility.LegacySettings;
import io.validationsimulator.compatibility.NativeMetadataController;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

@RestController
public class PivotController {
    private final LegacySettings settings;
    private final ObjectMapper mapper;
    private final DemoPivotService demo;
    private final ObjectProvider<DelegatedAnalysisServices> delegated;
    private final LivePivotService live;

    public PivotController(LegacySettings settings, ObjectMapper mapper, DemoPivotService demo,
            ObjectProvider<DelegatedAnalysisServices> delegated,
            LivePivotService live) {
        this.settings = settings;
        this.mapper = mapper;
        this.demo = demo;
        this.delegated = delegated;
        this.live = live;
    }

    @PostMapping({"/api/connect", "/api/schema", "/api/values", "/api/pivot"})
    void execute(HttpServletRequest request, HttpServletResponse response) throws IOException {
        var bytes = NativeMetadataController.readBody(request, settings);
        var body = NativeMetadataController.parseBody(bytes, mapper);
        if (body == null || body.isMissingNode()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid JSON body.");
        }
        String server = body.path("conn").path("server").asText("");
        String path = request.getRequestURI().substring(request.getContextPath().length());
        if (!server.startsWith("demo:")) {
            var provider = delegated.getIfAvailable();
            if (provider != null && (path.equals("/api/connect") || path.equals("/api/schema"))) {
                var result = provider.metadata(path.equals("/api/schema"), body.path("conn"), request, response);
                LegacyResponse.write(mapper, response, result.getStatusCode().value(), result.getBody());
                return;
            }
            if (provider != null && path.equals("/api/values")) {
                LegacyResponse.write(mapper, response, 200,
                        provider.values(body.path("conn"), body, request, response));
                return;
            }
            if (provider != null && path.equals("/api/pivot")) {
                LegacyResponse.write(mapper, response, 200,
                        provider.pivot(body.path("conn"), body.path("queries"),
                                body.path("maxRows").isNumber() ? body.path("maxRows").intValue() : 50000,
                                request, response));
                return;
            }
            Object result = live.execute(path, body.path("conn"), body);
            LegacyResponse.write(mapper, response, 200, result);
            return;
        }

        Object result = demo.execute(path, server, body);
        LegacyResponse.write(mapper, response, 200, result);
    }

}
