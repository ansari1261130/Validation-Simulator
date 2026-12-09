package io.validationsimulator.compatibility;

import java.io.IOException;
import java.util.Map;
import java.util.Objects;

import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.HttpRequestMethodNotSupportedException;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.web.servlet.resource.NoResourceFoundException;
import io.validationsimulator.common.exception.ModuleValidationException;
import io.validationsimulator.discovery.DiscoveryService;

public final class LegacyResponse {
    private LegacyResponse() {
    }

    public static void write(ObjectMapper mapper, HttpServletResponse response, int status, Object content) throws IOException {
        byte[] body = mapper.writeValueAsBytes(content);
        response.setStatus(status);
        response.setHeader("Cache-Control", "no-store");
        response.setContentLength(body.length);
        response.getOutputStream().write(body);
    }
}

@RestControllerAdvice
class LegacyErrors {
    private static final Logger log = LoggerFactory.getLogger(LegacyErrors.class);
    private final ObjectMapper mapper;

    LegacyErrors(ObjectMapper mapper) {
        this.mapper = mapper;
    }

    @ExceptionHandler(ResponseStatusException.class)
    void status(ResponseStatusException failure, HttpServletResponse response) throws IOException {
        if (failure.getStatusCode().is5xxServerError()) {
            log.atWarn().addKeyValue("status", failure.getStatusCode().value()).log("Compatibility request failed");
        }
        LegacyResponse.write(mapper, response, failure.getStatusCode().value(),
                Map.of("error", Objects.requireNonNullElse(failure.getReason(), "Request failed")));
    }

    @ExceptionHandler(DiscoveryService.DiscoveryAuthorizationException.class)
    void discoveryAuthorization(DiscoveryService.DiscoveryAuthorizationException failure,
                                HttpServletResponse response) throws IOException {
        LegacyResponse.write(mapper, response, 409, Map.of(
                "error", "Delegated authorization required.",
                "authorizationUrl", "/oauth2/authorization/" + failure.registration()));
    }

    @ExceptionHandler(ModuleValidationException.class)
    void moduleFailure(ModuleValidationException failure, HttpServletResponse response) throws IOException {
        int status = failure.kind() == ModuleValidationException.Kind.BAD_REQUEST ? 400 : 500;
        LegacyResponse.write(mapper, response, status, Map.of("error", failure.getMessage()));
    }

    @ExceptionHandler({NoResourceFoundException.class, HttpRequestMethodNotSupportedException.class})
    void missing(Exception failure, HttpServletRequest request, HttpServletResponse response) throws IOException {
        if (request.getRequestURI().startsWith("/api/")) {
            LegacyResponse.write(mapper, response, 404, Map.of("error", "Unknown endpoint"));
        } else {
            response.setStatus(failure instanceof NoResourceFoundException ? 404 : 405);
            response.setContentType("text/plain");
            response.setHeader("Cache-Control", "no-store");
            response.getWriter().write("Not found");
        }
    }

    @ExceptionHandler(Exception.class)
    void unexpected(Exception failure, HttpServletResponse response) throws IOException {
        log.atError().addKeyValue("exceptionType", failure.getClass().getName()).log("Unhandled request failure");
        if (!response.isCommitted()) {
            LegacyResponse.write(mapper, response, 500, Map.of("error", "Internal server error"));
        }
    }
}
