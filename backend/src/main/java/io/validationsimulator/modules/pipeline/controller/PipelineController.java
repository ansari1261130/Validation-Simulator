package io.validationsimulator.modules.pipeline.controller;

import java.io.IOException;

import com.fasterxml.jackson.databind.ObjectMapper;
import io.validationsimulator.compatibility.LegacyResponse;
import io.validationsimulator.compatibility.LegacySettings;
import io.validationsimulator.compatibility.NativeMetadataController;
import io.validationsimulator.modules.pipeline.service.PipelineService;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class PipelineController {
    private final LegacySettings settings;
    private final ObjectMapper mapper;
    private final PipelineService service;

    public PipelineController(LegacySettings settings, ObjectMapper mapper, PipelineService service) {
        this.settings = settings;
        this.mapper = mapper;
        this.service = service;
    }

    @PostMapping("/api/pipelines/compare")
    void compare(HttpServletRequest request, HttpServletResponse response) throws IOException {
        var input = NativeMetadataController.body(request, settings, mapper);
        LegacyResponse.write(mapper, response, 200, service.compare(input));
    }
}
