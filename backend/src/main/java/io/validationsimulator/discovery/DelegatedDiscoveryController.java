package io.validationsimulator.discovery;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import io.validationsimulator.discovery.cache.MetadataCache;
import io.validationsimulator.discovery.cache.MetadataKind;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.security.oauth2.client.OAuth2AuthorizeRequest;
import org.springframework.security.oauth2.client.OAuth2AuthorizedClientManager;
import org.springframework.security.oauth2.client.ClientAuthorizationRequiredException;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

import java.util.Map;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.Function;

@RestController
@Profile("entra & entra-discovery")
class DelegatedDiscoveryController {
    private final MicrosoftInventory inventory;
    private final OAuth2AuthorizedClientManager clients;
    private final MetadataCache cache;
    private final ObjectMapper mapper;

    DelegatedDiscoveryController(MicrosoftInventory inventory, OAuth2AuthorizedClientManager clients,
                                 MetadataCache cache, ObjectMapper mapper) {
        this.inventory = inventory;
        this.clients = clients;
        this.cache = cache;
        this.mapper = mapper;
    }

    @GetMapping("/api/v1/discovery/{provider}/workspaces")
    ResponseEntity<?> workspaces(@PathVariable String provider, Authentication person,
                                 HttpServletRequest request, HttpServletResponse response) {
        Function<String, JsonNode> operation = switch (provider) {
            case "fabric" -> inventory::fabricWorkspaces;
            case "power-bi" -> inventory::powerBiWorkspaces;
            default -> throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Unknown discovery provider.");
        };
        return delegated(provider, person, request, response, operation);
    }

    @GetMapping("/api/v1/discovery/fabric/workspaces/{workspace}/folders")
    ResponseEntity<?> folders(@PathVariable UUID workspace, Authentication person,
                              HttpServletRequest request, HttpServletResponse response) {
        return delegated("fabric", person, request, response, token -> inventory.fabricFolders(token, workspace));
    }

    @GetMapping("/api/v1/discovery/fabric/workspaces/{workspace}/descriptor")
    ResponseEntity<?> descriptor(@PathVariable UUID workspace, @RequestParam(defaultValue = "false") boolean refresh,
                                 Authentication person, HttpServletRequest request, HttpServletResponse response) {
        return delegated("fabric", person, request, response, token -> {
            var authorized = new AtomicReference<JsonNode>();
            return cache.getOrLoad(MetadataKind.CONNECTION_RESOLUTION, "fabric-workspace:" + workspace, refresh,
                    () -> authorized.set(inventory.fabricWorkspace(token, workspace)),
                    () -> mapper.createObjectNode().put("workspaceId", workspace.toString())
                            .put("displayName", authorized.get().path("displayName").textValue()));
        });
    }

    @GetMapping("/api/v1/discovery/fabric/workspaces/{workspace}/items/{type}")
    ResponseEntity<?> items(@PathVariable UUID workspace, @PathVariable MicrosoftInventory.FabricItem type,
                            Authentication person, HttpServletRequest request, HttpServletResponse response) {
        return delegated("fabric", person, request, response, token -> inventory.fabricItems(token, workspace, type));
    }

    @GetMapping("/api/v1/discovery/power-bi/workspaces/{workspace}/models")
    ResponseEntity<?> models(@PathVariable UUID workspace, Authentication person,
                             HttpServletRequest request, HttpServletResponse response) {
        return delegated("power-bi", person, request, response, token -> inventory.powerBiModels(token, workspace));
    }

    private ResponseEntity<?> delegated(String registration, Authentication person, HttpServletRequest request,
                                        HttpServletResponse response, Function<String, JsonNode> operation) {
        try {
            var client = clients.authorize(OAuth2AuthorizeRequest.withClientRegistrationId(registration)
                    .principal(person)
                    .attribute(HttpServletRequest.class.getName(), request)
                    .attribute(HttpServletResponse.class.getName(), response)
                    .build());
            if (client != null) return ResponseEntity.ok(operation.apply(client.getAccessToken().getTokenValue()));
        } catch (ClientAuthorizationRequiredException required) {
            // The browser completes the consent flow explicitly and then retries the inventory request.
        }
        return ResponseEntity.status(HttpStatus.CONFLICT).body(Map.of("error", "Delegated authorization required.",
                "authorizationUrl", "/oauth2/authorization/" + registration));
    }
}
