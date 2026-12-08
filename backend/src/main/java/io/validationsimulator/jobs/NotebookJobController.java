package io.validationsimulator.jobs;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.ObjectMapper;
import io.validationsimulator.modules.notebook.service.NotebookService;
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
    private final NotebookJobStore store;
    private final NotebookService comparator;
    private final ObjectMapper mapper;

    NotebookJobController(NotebookJobStore store, NotebookService comparator, ObjectMapper mapper) {
        this.store = store;
        this.comparator = comparator;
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
        var descriptor = mapper.createObjectNode();
        try {
            var data = mapper.reader().with(DeserializationFeature.FAIL_ON_TRAILING_TOKENS).readTree(bytes);
            if (!data.path("persistInput").isBoolean() || !data.path("persistInput").booleanValue())
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Durable notebook jobs require persistInput=true.");
            descriptor.set("a", comparator.durableInput(data.path("a")));
            descriptor.set("b", comparator.durableInput(data.path("b")));
        } catch (JsonProcessingException invalidJson) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid JSON body.");
        } catch (ResponseStatusException invalidDocument) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, invalidDocument.getReason());
        }
        var job = store.submit(owner, key, descriptor);
        return Map.of("id", job.id(), "state", job.state());
    }

    @GetMapping("/api/v1/jobs/notebooks/{id}")
    Map<String, Object> status(@AuthenticationPrincipal OidcUser user, @PathVariable UUID id) {
        return store.status(owner(user), id);
    }

    @GetMapping("/api/v1/jobs/notebooks/{id}/progress")
    List<Map<String, Object>> progress(@AuthenticationPrincipal OidcUser user, @PathVariable UUID id) {
        return store.progress(owner(user), id);
    }

    @PostMapping("/api/v1/jobs/notebooks/{id}/cancel")
    Map<String, Object> cancel(@AuthenticationPrincipal OidcUser user, @PathVariable UUID id) {
        return Map.of("id", id, "state", store.cancel(owner(user), id));
    }

    private static NotebookJobStore.Owner owner(OidcUser user) {
        try {
            return new NotebookJobStore.Owner(UUID.fromString(user.getClaimAsString("tid")),
                    UUID.fromString(user.getClaimAsString("oid")));
        } catch (IllegalArgumentException | NullPointerException failure) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Entra tenant and user identity required.");
        }
    }
}
