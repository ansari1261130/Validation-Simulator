package io.validationsimulator.connection;

import java.io.IOException;
import java.util.Map;
import java.util.UUID;

import com.fasterxml.jackson.databind.JsonNode;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.security.oauth2.client.ClientAuthorizationRequiredException;
import org.springframework.security.oauth2.client.OAuth2AuthorizeRequest;
import org.springframework.security.oauth2.client.OAuth2AuthorizedClientManager;
import org.springframework.security.oauth2.core.oidc.user.OidcUser;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

@Service
@Profile("entra & entra-discovery & analysis-services")
public class DelegatedAnalysisServices {
    private final OAuth2AuthorizedClientManager clients;
    private final AnalysisServicesPool pool;

    DelegatedAnalysisServices(OAuth2AuthorizedClientManager clients, AnalysisServicesPool pool) {
        this.clients = clients;
        this.pool = pool;
    }

    public ResponseEntity<?> metadata(boolean schema, JsonNode connection, HttpServletRequest request,
                           HttpServletResponse response) {
        String server = connection.path("server").asText("");
        String catalog = connection.path("catalog").asText("");
        if (server.isBlank()) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Enter a server name.");
        if (schema && catalog.isBlank())
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Select a database / semantic model.");

        if (!(request.getUserPrincipal() instanceof Authentication authentication)
                || !(authentication.getPrincipal() instanceof OidcUser user)) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Entra tenant and user identity required.");
        }
        AnalysisServicesPool.Owner owner;
        try {
            owner = new AnalysisServicesPool.Owner(UUID.fromString(user.getClaimAsString("tid")),
                    UUID.fromString(user.getClaimAsString("oid")));
        } catch (IllegalArgumentException | NullPointerException invalid) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Entra tenant and user identity required.");
        }

        try {
            var client = clients.authorize(OAuth2AuthorizeRequest.withClientRegistrationId("power-bi")
                    .principal(authentication).attribute(HttpServletRequest.class.getName(), request)
                    .attribute(HttpServletResponse.class.getName(), response).build());
            if (client != null) {
                var grant = client.getAccessToken();
                if (schema) return ResponseEntity.ok(pool.schema(owner, server, catalog, grant.getTokenValue(), grant.getExpiresAt()));
                var result = pool.catalogs(owner, server, grant.getTokenValue(), grant.getExpiresAt());
                return ResponseEntity.ok(Map.of("catalogs", result.path("catalogs"), "auth", "Microsoft Entra ID"));
            }
        } catch (ClientAuthorizationRequiredException required) {
            // The user obtains a Power BI resource grant through the browser flow.
        } catch (SecurityException denied) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, denied.getMessage());
        } catch (InterruptedException cancelled) {
            Thread.currentThread().interrupt();
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Analysis Services request interrupted.");
        } catch (IOException unavailable) {
            throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, unavailable.getMessage());
        }
        return ResponseEntity.status(HttpStatus.CONFLICT).body(Map.of(
                "error", "Delegated authorization required.", "authorizationUrl", "/oauth2/authorization/power-bi"));
    }
}
