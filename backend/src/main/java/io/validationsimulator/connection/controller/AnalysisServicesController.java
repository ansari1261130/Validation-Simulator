package io.validationsimulator.connection.controller;

import io.validationsimulator.connection.AnalysisServicesService;

import io.validationsimulator.connection.AnalysisServicesService.Source;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.context.annotation.Profile;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

@RestController
@Profile("entra & entra-discovery & analysis-services")
class AnalysisServicesController {
    private final AnalysisServicesService service;

    AnalysisServicesController(AnalysisServicesService service) {
        this.service = service;
    }

    @PostMapping("/api/v1/analysis-services/catalogs")
    ResponseEntity<?> catalogs(@RequestBody Source source, Authentication person,
                               HttpServletRequest request, HttpServletResponse response) {
        return service.catalogs(source, person, request, response);
    }
}
