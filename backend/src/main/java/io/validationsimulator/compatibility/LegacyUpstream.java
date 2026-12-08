package io.validationsimulator.compatibility;

import java.io.IOException;
import java.io.InputStream;
import java.net.ProxySelector;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;

import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.stereotype.Component;

@Component
class LegacyUpstream {
    private final HttpClient client = HttpClient.newBuilder()
            .connectTimeout(Duration.ofMillis(250))
            .proxy(ProxySelector.of(null))
            .followRedirects(HttpClient.Redirect.NEVER)
            .version(HttpClient.Version.HTTP_1_1)
            .build();
    private final LegacySettings settings;
    private final ObjectMapper mapper;

    LegacyUpstream(LegacySettings settings, ObjectMapper mapper) {
        this.settings = settings;
        this.mapper = mapper;
    }

    String nodeVersion(int serverPort) {
        if (serverPort == settings.upstreamPort()) {
            return null;
        }
        try {
            var request = HttpRequest.newBuilder(uri("/api/health", null))
                    .timeout(Duration.ofMillis(250)).GET().build();
            var response = client.send(request, HttpResponse.BodyHandlers.ofString());
            if (response.statusCode() == 200) {
                var version = mapper.readTree(response.body()).path("node");
                return version.isTextual() && version.asText().matches("v[0-9]+\\.[0-9]+\\.[0-9]+") ? version.asText() : null;
            }
        } catch (IOException ignored) {
            return null;
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
        }
        return null;
    }

    HttpResponse<InputStream> forward(String endpoint, HttpServletRequest incoming, byte[] body)
            throws IOException, InterruptedException {
        if (incoming.getLocalPort() == settings.upstreamPort()) {
            throw new IOException("Invalid legacy port");
        }
        var request = HttpRequest.newBuilder(uri(endpoint, incoming.getQueryString()))
                .timeout(Duration.ofMinutes(12))
                .header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofByteArray(body))
                .build();
        return client.send(request, HttpResponse.BodyHandlers.ofInputStream());
    }

    private URI uri(String endpoint, String query) {
        String url = "http://127.0.0.1:" + settings.upstreamPort() + endpoint;
        return URI.create(query == null ? url : url + "?" + query);
    }
}
