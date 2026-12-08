package io.validationsimulator.modules.filevalidation.controller;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

import java.io.IOException;
import io.validationsimulator.compatibility.LegacyResponse;
import io.validationsimulator.compatibility.LegacySettings;
import io.validationsimulator.compatibility.LegacyXlsx;
import io.validationsimulator.compatibility.NativeMetadataController;
import io.validationsimulator.modules.filevalidation.service.WorkbookService;

@RestController
public class WorkbookController {
    private final ObjectMapper mapper;
    private final LegacySettings settings;
    private final WorkbookService service;

    public WorkbookController(ObjectMapper mapper, LegacySettings settings, WorkbookService service) {
        this.mapper = mapper;
        this.settings = settings;
        this.service = service;
    }

    @PostMapping("/api/export")
    void export(HttpServletRequest request, HttpServletResponse response) throws IOException {
        var input = NativeMetadataController.body(request, settings, mapper);
        JsonNode sheets = input.path("sheets");
        if (!sheets.isArray() || sheets.isEmpty()) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "No sheets to export.");
        String name = LegacyXlsx.text(input.path("filename"), "validation").replaceAll("[^a-zA-Z0-9_ .-]", "_");
        byte[] bytes = service.export(sheets);
        response.setContentType("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
        response.setHeader("Content-Disposition", "attachment; filename=\"" + name.substring(0, Math.min(80, name.length())) + ".xlsx\"");
        response.setHeader("Cache-Control", "no-store");
        response.setContentLength(bytes.length);
        response.getOutputStream().write(bytes);
    }
}
