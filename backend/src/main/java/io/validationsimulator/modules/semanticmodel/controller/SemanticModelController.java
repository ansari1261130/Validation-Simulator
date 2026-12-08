package io.validationsimulator.modules.semanticmodel.controller;

import java.io.IOException;

import com.fasterxml.jackson.databind.ObjectMapper;
import io.validationsimulator.compatibility.LegacyResponse;
import io.validationsimulator.compatibility.LegacySettings;
import io.validationsimulator.compatibility.NativeMetadataController;
import io.validationsimulator.modules.semanticmodel.service.SemanticModelService;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class SemanticModelController {
    private final LegacySettings settings;
    private final ObjectMapper mapper;
    private final SemanticModelService service;

    public SemanticModelController(LegacySettings settings, ObjectMapper mapper,
                                   SemanticModelService service) {
        this.settings = settings;
        this.mapper = mapper;
        this.service = service;
    }

    @PostMapping("/api/models/diff")
    void diff(HttpServletRequest request, HttpServletResponse response) throws IOException {
        var input = NativeMetadataController.body(request, settings, mapper);
        LegacyResponse.write(mapper, response, 200, service.compareDefinition(input));
    }
}
