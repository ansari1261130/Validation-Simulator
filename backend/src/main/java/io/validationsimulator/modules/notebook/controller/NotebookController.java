package io.validationsimulator.modules.notebook.controller;

import java.io.IOException;

import com.fasterxml.jackson.databind.ObjectMapper;
import io.validationsimulator.compatibility.LegacyResponse;
import io.validationsimulator.compatibility.LegacySettings;
import io.validationsimulator.compatibility.NativeMetadataController;
import io.validationsimulator.modules.notebook.service.NotebookService;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class NotebookController {
    private final LegacySettings settings;
    private final ObjectMapper mapper;
    private final NotebookService service;

    public NotebookController(LegacySettings settings, ObjectMapper mapper, NotebookService service) {
        this.settings = settings;
        this.mapper = mapper;
        this.service = service;
    }

    @PostMapping("/api/notebooks/diff")
    void diff(HttpServletRequest request, HttpServletResponse response) throws IOException {
        var input = NativeMetadataController.body(request, settings, mapper);
        LegacyResponse.write(mapper, response, 200, service.lineDiff(input));
    }

    @PostMapping("/api/notebooks/compare")
    void compare(HttpServletRequest request, HttpServletResponse response) throws IOException {
        var input = NativeMetadataController.body(request, settings, mapper);
        LegacyResponse.write(mapper, response, 200, service.compare(input));
    }

    @PostMapping("/api/notebooks/import")
    void upload(HttpServletRequest request, HttpServletResponse response) throws IOException {
        var input = NativeMetadataController.body(request, settings, mapper);
        LegacyResponse.write(mapper, response, 200, service.importFiles(input));
    }
}
