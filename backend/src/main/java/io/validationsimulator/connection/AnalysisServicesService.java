package io.validationsimulator.connection;

import java.io.IOException;
import java.util.Map;
import java.util.UUID;

import com.fasterxml.jackson.databind.JsonNode;
import io.validationsimulator.discovery.MicrosoftInventory;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.security.oauth2.client.ClientAuthorizationRequiredException;
import org.springframework.security.oauth2.client.OAuth2AuthorizeRequest;
import org.springframework.security.oauth2.client.OAuth2AuthorizedClientManager;
import org.springframework.security.oauth2.core.oidc.user.OidcUser;
import org.springframework.stereotype.Service;
import org.springframework.context.annotation.Profile;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.web.util.UriUtils;

import static java.nio.charset.StandardCharsets.UTF_8;

@Service
@Profile("entra & entra-discovery & analysis-services")
public class AnalysisServicesService {
    private final OAuth2AuthorizedClientManager clients;
    private final AnalysisServicesPool pool;
    private final MicrosoftInventory inventory;

    public AnalysisServicesService(OAuth2AuthorizedClientManager clients,
                                   AnalysisServicesPool pool,
                                   MicrosoftInventory inventory) {
        this.clients = clients;
        this.pool = pool;
        this.inventory = inventory;
    }

    public ResponseEntity<?> catalogs(Source source, Authentication person,
                                       HttpServletRequest request, HttpServletResponse response) {
        if ((source.workspaceId() == null) == (source.server() == null || source.server().isBlank()))
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                    "Select a workspace or enter an approved XMLA endpoint.");
        if (!(person.getPrincipal() instanceof OidcUser user))
            throw new ResponseStatusException(HttpStatus.FORBIDDEN,
                    "Entra tenant and user identity required.");
        var owner = new AnalysisServicesPool.Owner(
                UUID.fromString(user.getClaimAsString("tid")),
                UUID.fromString(user.getClaimAsString("oid")));
        try {
            var client = clients.authorize(OAuth2AuthorizeRequest.withClientRegistrationId("power-bi")
                    .principal(person).attribute(HttpServletRequest.class.getName(), request)
                    .attribute(HttpServletResponse.class.getName(), response).build());
            if (client != null) {
                var grant = client.getAccessToken();
                String endpoint = source.workspaceId() == null ? source.server()
                        : resolve(source.workspaceId(), grant.getTokenValue());
                var result = pool.catalogs(owner, endpoint, grant.getTokenValue(), grant.getExpiresAt());
                return ResponseEntity.ok(Map.of("server", endpoint, "catalogs", result.path("catalogs")));
            }
        } catch (ClientAuthorizationRequiredException required) {
            // The browser completes the consent flow explicitly and then retries.
        } catch (SecurityException forbidden) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, forbidden.getMessage());
        } catch (InterruptedException cancelled) {
            Thread.currentThread().interrupt();
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE,
                    "Analysis Services discovery interrupted.");
        } catch (IOException unavailable) {
            throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, unavailable.getMessage());
        }
        return ResponseEntity.status(HttpStatus.CONFLICT).body(Map.of(
                "error", "Delegated authorization required.",
                "authorizationUrl", "/oauth2/authorization/power-bi"));
    }

    private String resolve(UUID id, String token) {
        var workspaces = inventory.powerBiWorkspaces(token);
        String name = null;
        for (var workspace : workspaces) {
            if (id.toString().equalsIgnoreCase(workspace.path("id").asText())) {
                name = workspace.path("name").textValue();
                break;
            }
        }
        if (name == null || name.isBlank())
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Workspace not found.");
        int names = 0;
        for (var workspace : workspaces)
            if (name.equalsIgnoreCase(workspace.path("name").asText())) names++;
        String label = names > 1 ? name + " - " + id : name;
        return "powerbi://api.powerbi.com/v1.0/myorg/" + UriUtils.encode(label, UTF_8);
    }

    public record Source(UUID workspaceId, String server) {}
}
