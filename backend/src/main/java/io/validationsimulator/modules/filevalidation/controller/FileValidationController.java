package io.validationsimulator.modules.filevalidation.controller;

import java.io.IOException;

import com.fasterxml.jackson.databind.ObjectMapper;
import io.validationsimulator.compatibility.LegacyResponse;
import io.validationsimulator.compatibility.LegacySettings;
import io.validationsimulator.compatibility.NativeMetadataController;
import io.validationsimulator.modules.filevalidation.service.FileValidationService;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class FileValidationController {
    private final LegacySettings settings;
    private final ObjectMapper mapper;
    private final FileValidationService service;

    public FileValidationController(LegacySettings settings, ObjectMapper mapper,
                                    FileValidationService service) {
        this.settings = settings;
        this.mapper = mapper;
        this.service = service;
    }

    @PostMapping("/api/files/import")
    void importFile(HttpServletRequest request, HttpServletResponse response) throws IOException {
        var body = NativeMetadataController.body(request, settings, mapper);
        LegacyResponse.write(mapper, response, 200, service.importFile(body));
    }
}
