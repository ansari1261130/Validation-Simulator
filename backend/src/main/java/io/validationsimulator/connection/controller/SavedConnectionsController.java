package io.validationsimulator.connection.controller;

import java.util.List;
import java.util.UUID;

import io.validationsimulator.connection.dto.CloudConnection;
import io.validationsimulator.connection.dto.Preferences;
import io.validationsimulator.connection.service.SavedConnectionService;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.core.oidc.user.OidcUser;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

@Profile("entra")
@RestController
public class SavedConnectionsController {
    private final SavedConnectionService service;

    public SavedConnectionsController(SavedConnectionService service) {
        this.service = service;
    }

    @GetMapping("/api/v1/connections")
    public List<CloudConnection> list(@AuthenticationPrincipal OidcUser principal) {
        var owner = owner(principal);
        return service.list(owner.tenant(), owner.user());
    }

    @PostMapping("/api/v1/connections")
    public CloudConnection save(@AuthenticationPrincipal OidcUser principal,
                                @RequestBody CloudConnection input) {
        var owner = owner(principal);
        return service.save(owner.tenant(), owner.user(), input);
    }

    @PostMapping("/api/v1/connections/{id}/recent")
    public void markRecent(@AuthenticationPrincipal OidcUser principal, @PathVariable UUID id) {
        var owner = owner(principal);
        service.markRecent(owner.tenant(), owner.user(), id);
    }

    @GetMapping("/api/v1/preferences")
    public Preferences preferences(@AuthenticationPrincipal OidcUser principal) {
        var owner = owner(principal);
        return service.preferences(owner.tenant(), owner.user());
    }

    @PutMapping("/api/v1/preferences")
    public Preferences setPreferences(@AuthenticationPrincipal OidcUser principal,
                                      @RequestBody Preferences input) {
        var owner = owner(principal);
        return service.setPreferences(owner.tenant(), owner.user(), input);
    }

    private static Owner owner(OidcUser user) {
        try {
            return new Owner(UUID.fromString(user.getClaimAsString("tid")),
                    UUID.fromString(user.getClaimAsString("oid")));
        } catch (IllegalArgumentException | NullPointerException failure) {
            throw new AccessDeniedException("Entra tenant and user identity required.");
        }
    }

    private record Owner(UUID tenant, UUID user) {
    }
}
