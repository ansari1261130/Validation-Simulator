package io.validationsimulator.discovery.controller;

import io.validationsimulator.discovery.DiscoveryService;
import io.validationsimulator.discovery.MicrosoftInventory;

import com.fasterxml.jackson.databind.JsonNode;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

import java.util.Map;
import java.util.UUID;
import java.util.function.Supplier;

@RestController
@Profile("entra & entra-discovery")
public class DelegatedDiscoveryController {
    private final DiscoveryService service;

    public DelegatedDiscoveryController(DiscoveryService service) {
        this.service = service;
    }

    @GetMapping("/api/v1/discovery/{provider}/workspaces")
    public ResponseEntity<?> workspaces(@PathVariable String provider, Authentication person,
                                 HttpServletRequest request, HttpServletResponse response) {
        return execute(() -> service.workspaces(provider, person, request, response));
    }

    @GetMapping("/api/v1/discovery/fabric/workspaces/{workspace}/folders")
    ResponseEntity<?> folders(@PathVariable UUID workspace, Authentication person,
                              HttpServletRequest request, HttpServletResponse response) {
        return execute(() -> service.folders(workspace, person, request, response));
    }

    @GetMapping("/api/v1/discovery/fabric/workspaces/{workspace}/descriptor")
    ResponseEntity<?> descriptor(@PathVariable UUID workspace, @RequestParam(defaultValue = "false") boolean refresh,
                                 Authentication person, HttpServletRequest request, HttpServletResponse response) {
        return execute(() -> service.descriptor(workspace, refresh, person, request, response));
    }

    @GetMapping("/api/v1/discovery/fabric/workspaces/{workspace}/items/{type}")
    ResponseEntity<?> items(@PathVariable UUID workspace, @PathVariable MicrosoftInventory.FabricItem type,
                            Authentication person, HttpServletRequest request, HttpServletResponse response) {
        return execute(() -> service.items(workspace, type, person, request, response));
    }

    @GetMapping("/api/v1/discovery/power-bi/workspaces/{workspace}/models")
    ResponseEntity<?> models(@PathVariable UUID workspace, Authentication person,
                             HttpServletRequest request, HttpServletResponse response) {
        return execute(() -> service.models(workspace, person, request, response));
    }

    private ResponseEntity<?> execute(Supplier<JsonNode> operation) {
        try {
            return ResponseEntity.ok(operation.get());
        } catch (DiscoveryService.DiscoveryAuthorizationException failure) {
            return ResponseEntity.status(HttpStatus.CONFLICT).body(java.util.Map.of(
                    "error", "Delegated authorization required.",
                    "authorizationUrl", "/oauth2/authorization/" + failure.registration()));
        }
    }
}
