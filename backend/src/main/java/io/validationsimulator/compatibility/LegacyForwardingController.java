package io.validationsimulator.compatibility;

import java.io.IOException;
import java.util.List;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

@RestController
@Profile("local")
public class LegacyForwardingController {
    private static final List<String> FORWARDED_HEADERS =
            List.of("Content-Type", "Content-Disposition", "Content-Length", "Cache-Control");

    private final LegacySettings settings;
    private final LegacyUpstream upstream;

    public LegacyForwardingController(LegacySettings settings, LegacyUpstream upstream) {
        this.settings = settings;
        this.upstream = upstream;
    }

    @PostMapping({
            "/api/models/metadata", "/api/models/export",
            "/api/notebooks/list", "/api/notebooks/read",
            "/api/notebooks/compare-batch", "/api/fabric/folders",
            "/api/pipelines/list", "/api/pipelines/read",
            "/api/pipelines/compare-batch"
    })
    void forward(HttpServletRequest request, HttpServletResponse response) throws IOException {
        forward(request, response, NativeMetadataController.readBody(request, settings));
    }

    public void forward(HttpServletRequest request, HttpServletResponse response, byte[] body) throws IOException {
        String endpoint = request.getRequestURI();
        try {
            var upstreamResponse = upstream.forward(endpoint, request, body);
            try (var input = upstreamResponse.body()) {
                response.setStatus(upstreamResponse.statusCode());
                for (String header : FORWARDED_HEADERS) {
                    upstreamResponse.headers().firstValue(header).ifPresent(value -> response.setHeader(header, value));
                }
                if (upstreamResponse.headers().firstValue("Content-Type").orElse("").startsWith("application/x-ndjson")) {
                    byte[] chunk = new byte[8192];
                    int count;
                    while ((count = input.read(chunk)) != -1) {
                        response.getOutputStream().write(chunk, 0, count);
                        response.flushBuffer();
                    }
                } else {
                    input.transferTo(response.getOutputStream());
                }
            }
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            unavailableIfUncommitted(response);
        } catch (IOException | IllegalArgumentException failure) {
            unavailableIfUncommitted(response);
        }
    }

    private void unavailableIfUncommitted(HttpServletResponse response) {
        if (!response.isCommitted()) {
            response.resetBuffer();
            response.setHeader("Content-Length", null);
            response.setHeader("Content-Disposition", null);
            response.setHeader("Content-Type", null);
            throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "Legacy backend unavailable.");
        }
    }
}
