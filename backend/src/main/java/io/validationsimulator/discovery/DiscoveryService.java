package io.validationsimulator.discovery;

import java.util.UUID;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.Function;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import io.validationsimulator.discovery.cache.MetadataCache;
import io.validationsimulator.discovery.cache.MetadataKind;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.Authentication;
import org.springframework.security.oauth2.client.ClientAuthorizationRequiredException;
import org.springframework.security.oauth2.client.OAuth2AuthorizeRequest;
import org.springframework.security.oauth2.client.OAuth2AuthorizedClientManager;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

@Service
@Profile("entra & entra-discovery")
public class DiscoveryService {
    private final MicrosoftInventory inventory;
    private final OAuth2AuthorizedClientManager clients;
    private final MetadataCache cache;
    private final ObjectMapper mapper;

    public DiscoveryService(MicrosoftInventory inventory, OAuth2AuthorizedClientManager clients,
                            MetadataCache cache, ObjectMapper mapper) {
        this.inventory = inventory;
        this.clients = clients;
        this.cache = cache;
        this.mapper = mapper;
    }

    public JsonNode workspaces(String provider, Authentication person,
                               HttpServletRequest request, HttpServletResponse response) {
        Function<String, JsonNode> operation = switch (provider) {
            case "fabric" -> inventory::fabricWorkspaces;
            case "power-bi" -> inventory::powerBiWorkspaces;
            default -> throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Unknown discovery provider.");
        };
        return delegated(provider, person, request, response, operation);
    }

    public JsonNode folders(UUID workspace, Authentication person,
                            HttpServletRequest request, HttpServletResponse response) {
        return delegated("fabric", person, request, response,
                token -> inventory.fabricFolders(token, workspace));
    }

    public JsonNode descriptor(UUID workspace, boolean refresh, Authentication person,
                               HttpServletRequest request, HttpServletResponse response) {
        return delegated("fabric", person, request, response, token -> {
            var authorized = new AtomicReference<JsonNode>();
            return cache.getOrLoad(MetadataKind.CONNECTION_RESOLUTION, "fabric-workspace:" + workspace, refresh,
                    () -> authorized.set(inventory.fabricWorkspace(token, workspace)),
                    () -> mapper.createObjectNode().put("workspaceId", workspace.toString())
                            .put("displayName", authorized.get().path("displayName").textValue()));
        });
    }

    public JsonNode items(UUID workspace, MicrosoftInventory.FabricItem type, Authentication person,
                          HttpServletRequest request, HttpServletResponse response) {
        return delegated("fabric", person, request, response,
                token -> inventory.fabricItems(token, workspace, type));
    }

    public JsonNode models(UUID workspace, Authentication person,
                           HttpServletRequest request, HttpServletResponse response) {
        return delegated("power-bi", person, request, response,
                token -> inventory.powerBiModels(token, workspace));
    }

    private JsonNode delegated(String registration, Authentication person, HttpServletRequest request,
                               HttpServletResponse response, Function<String, JsonNode> operation) {
        try {
            var client = clients.authorize(OAuth2AuthorizeRequest.withClientRegistrationId(registration)
                    .principal(person)
                    .attribute(HttpServletRequest.class.getName(), request)
                    .attribute(HttpServletResponse.class.getName(), response)
                    .build());
            if (client != null) return operation.apply(client.getAccessToken().getTokenValue());
        } catch (ClientAuthorizationRequiredException required) {
            throw authorizationRequired(registration);
        }
        throw authorizationRequired(registration);
    }

    private ResponseStatusException authorizationRequired(String registration) {
        return new DiscoveryAuthorizationException(registration);
    }

    public static final class DiscoveryAuthorizationException extends ResponseStatusException {
        private final String registration;
        DiscoveryAuthorizationException(String registration) {
            super(HttpStatus.CONFLICT, "Delegated authorization required.");
            this.registration = registration;
        }
        public String registration() {
            return registration;
        }
    }
}
