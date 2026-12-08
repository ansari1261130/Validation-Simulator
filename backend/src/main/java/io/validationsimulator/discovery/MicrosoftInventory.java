package io.validationsimulator.discovery;

import java.net.URI;
import java.time.Duration;
import java.util.HashSet;
import java.util.UUID;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import io.micrometer.core.instrument.MeterRegistry;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.web.client.RestClient;
import org.springframework.web.util.UriComponentsBuilder;

/** Delegated inventory operations. Each call takes a grant issued for that API's resource. */
@Service
public class MicrosoftInventory {
    private static final URI FABRIC = URI.create("https://api.fabric.microsoft.com");
    private static final URI POWER_BI = URI.create("https://api.powerbi.com");
    private static final int LIMIT = 10_000;
    private final RestClient client;
    private final ObjectMapper mapper;
    private final MeterRegistry metrics;

    @Autowired
    public MicrosoftInventory(RestClient.Builder builder, ObjectMapper mapper, MeterRegistry metrics) {
        this(builder.requestFactory(transport()).build(), mapper, metrics);
    }

    MicrosoftInventory(RestClient client, ObjectMapper mapper, MeterRegistry metrics) {
        this.client = client;
        this.mapper = mapper;
        this.metrics = metrics;
    }

    private static SimpleClientHttpRequestFactory transport() {
        var transport = new SimpleClientHttpRequestFactory() {
            @Override
            protected void prepareConnection(java.net.HttpURLConnection connection, String method)
                    throws java.io.IOException {
                super.prepareConnection(connection, method);
                connection.setInstanceFollowRedirects(false);
            }
        };
        transport.setConnectTimeout(Duration.ofSeconds(5));
        transport.setReadTimeout(Duration.ofSeconds(30));
        return transport;
    }

    public ArrayNode fabricWorkspaces(String grant) {
        return pages(FABRIC, "/v1/workspaces", grant, true, null);
    }

    public ArrayNode fabricFolders(String grant, UUID workspace) {
        return pages(FABRIC, "/v1/workspaces/" + workspace + "/folders", grant, true, null);
    }

    public JsonNode fabricWorkspace(String grant, UUID workspace) {
        JsonNode resource = get(FABRIC.resolve("/v1/workspaces/" + workspace), grant, true);
        if (resource == null || !workspace.toString().equalsIgnoreCase(resource.path("id").asText())
                || !resource.path("displayName").isTextual()) {
            throw new IllegalStateException("Invalid Microsoft workspace metadata.");
        }
        return resource;
    }

    public ArrayNode fabricItems(String grant, UUID workspace, FabricItem type) {
        return pages(FABRIC, "/v1/workspaces/" + workspace + "/items", grant, true, type.name());
    }

    public ArrayNode powerBiWorkspaces(String grant) {
        return pages(POWER_BI, "/v1.0/myorg/groups", grant, false, null);
    }

    public ArrayNode powerBiModels(String grant, UUID workspace) {
        return pages(POWER_BI, "/v1.0/myorg/groups/" + workspace + "/datasets", grant, false, null);
    }

    public enum FabricItem { SemanticModel, Notebook, DataPipeline }

    private ArrayNode pages(URI origin, String path, String grant, boolean fabric, String item) {
        var result = mapper.createArrayNode();
        var seen = new HashSet<URI>();
        URI next = fabricUri(origin, path, item, null);
        while (next != null) {
            if (!seen.add(next) || seen.size() > LIMIT) throw new IllegalStateException("Invalid inventory pagination.");
            JsonNode page = get(next, grant, fabric);
            if (page == null || !page.path("value").isArray()) throw new IllegalStateException("Invalid inventory page.");
            page.path("value").forEach(result::add);
            if (result.size() > LIMIT) throw new IllegalStateException("Inventory exceeds 10,000 entries.");
            if (fabric) {
                String token = page.path("continuationToken").asText("");
                next = token.isEmpty() ? null : fabricUri(origin, path, item, token);
            } else {
                String link = page.path("@odata.nextLink").asText("");
                next = link.isEmpty() ? null : checkedLink(origin, path, link);
            }
        }
        return result;
    }

    private JsonNode get(URI uri, String grant, boolean fabric) {
        if (grant == null || grant.isBlank()) throw new IllegalArgumentException("Delegated grant required.");
        return metrics.timer("vsim.discovery.provider", "provider", fabric ? "fabric" : "powerbi")
                .record(() -> client.get().uri(uri).headers(headers -> headers.setBearerAuth(grant))
                        .retrieve().onStatus(code -> !code.is2xxSuccessful(), (request, response) -> {
                            var status = response.getStatusCode();
                            int code = status.value();
                            if (code == 401 || code == 403 || code == 404 || code == 429)
                                throw new ResponseStatusException(status, "Microsoft inventory returned HTTP " + code);
                            throw new IllegalStateException("Microsoft inventory returned HTTP " + code);
                        }).body(JsonNode.class));
    }

    private static URI fabricUri(URI origin, String path, String type, String continuation) {
        var builder = UriComponentsBuilder.fromUri(origin).path(path);
        if (type != null) builder.queryParam("type", type).queryParam("recursive", true);
        if (continuation != null) {
            return builder.queryParam("continuationToken", "{token}").encode().buildAndExpand(continuation).toUri();
        }
        return builder.build().toUri();
    }

    private static URI checkedLink(URI origin, String path, String link) {
        URI uri = origin.resolve(URI.create(link));
        if (!"https".equals(uri.getScheme()) || !origin.getHost().equals(uri.getHost()) || uri.getPort() != -1
                || uri.getUserInfo() != null || uri.getFragment() != null || !path.equals(uri.getRawPath())) {
            throw new IllegalStateException("Unexpected inventory continuation destination.");
        }
        return uri;
    }
}
