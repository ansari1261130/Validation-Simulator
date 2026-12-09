package io.validationsimulator.jobs.controller;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import io.validationsimulator.jobs.service.NotebookJobService;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.core.oidc.user.OidcUser;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

import java.io.IOException;
import java.util.List;
import java.util.Map;
import java.util.UUID;

@RestController
@Profile("entra & jobs")
class NotebookJobController {
    private static final int LIMIT = 5 * 1024 * 1024;
    private final NotebookJobService service;
    private final ObjectMapper mapper;

    NotebookJobController(NotebookJobService service, ObjectMapper mapper) {
        this.service = service;
        this.mapper = mapper;
    }

    @PostMapping("/api/v1/jobs/notebooks")
    @org.springframework.web.bind.annotation.ResponseStatus(HttpStatus.ACCEPTED)
    Map<String, Object> submit(@AuthenticationPrincipal OidcUser user,
                               @RequestHeader(name = "Idempotency-Key", required = false) String key,
                               HttpServletRequest request) throws IOException {
        var owner = owner(user);
        if (key == null || key.isBlank() || key.length() > 128)
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Supply an Idempotency-Key of 1 to 128 characters.");
        byte[] bytes = request.getInputStream().readNBytes(LIMIT + 1);
        if (bytes.length > LIMIT) throw new ResponseStatusException(HttpStatus.PAYLOAD_TOO_LARGE, "Notebook job payload exceeds 5 MB.");
        JsonNode descriptor;
        try {
            var data = mapper.reader().with(DeserializationFeature.FAIL_ON_TRAILING_TOKENS).readTree(bytes);
            if (!data.path("persistInput").isBoolean() || !data.path("persistInput").booleanValue())
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Durable notebook jobs require persistInput=true.");
            descriptor = service.descriptor(data);
        } catch (JsonProcessingException invalidJson) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid JSON body.");
        } catch (ResponseStatusException invalidDocument) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, invalidDocument.getReason());
        }
        var job = service.submit(owner.tenant(), owner.user(), key, descriptor);
        return Map.of("id", job.id(), "state", job.state());
    }

    @GetMapping("/api/v1/jobs/notebooks/{id}")
    Map<String, Object> status(@AuthenticationPrincipal OidcUser user, @PathVariable UUID id) {
        var owner = owner(user);
        return service.status(owner.tenant(), owner.user(), id);
    }

    @GetMapping("/api/v1/jobs/notebooks/{id}/progress")
    List<Map<String, Object>> progress(@AuthenticationPrincipal OidcUser user, @PathVariable UUID id) {
        var owner = owner(user);
        return service.progress(owner.tenant(), owner.user(), id);
    }

    @PostMapping("/api/v1/jobs/notebooks/{id}/cancel")
    Map<String, Object> cancel(@AuthenticationPrincipal OidcUser user, @PathVariable UUID id) {
        var owner = owner(user);
        return Map.of("id", id, "state", service.cancel(owner.tenant(), owner.user(), id));
    }

    private static Owner owner(OidcUser user) {
        try {
            return new Owner(UUID.fromString(user.getClaimAsString("tid")),
                    UUID.fromString(user.getClaimAsString("oid")));
        } catch (IllegalArgumentException | NullPointerException failure) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Entra tenant and user identity required.");
        }
    }

    private record Owner(UUID tenant, UUID user) {}
}
