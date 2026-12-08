package io.validationsimulator.discovery.cache;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;
import java.util.Objects;
import java.util.UUID;
import java.util.function.Supplier;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import io.micrometer.core.instrument.MeterRegistry;
import org.springframework.cache.Cache;
import org.springframework.cache.CacheManager;
import org.springframework.dao.DataAccessException;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.oauth2.core.oidc.user.OidcUser;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

@Service
public class MetadataCache {
    private final CacheManager cacheManager;
    private final ObjectMapper mapper;
    private final int maxEntryBytes;
    private final MeterRegistry metrics;
    private final Object[] loadLocks = new Object[64];

    MetadataCache(CacheManager cacheManager, ObjectMapper mapper, MetadataCacheSettings settings, MeterRegistry metrics) {
        this.cacheManager = cacheManager;
        this.mapper = mapper;
        this.maxEntryBytes = settings.maxEntryBytes();
        this.metrics = metrics;
        java.util.Arrays.setAll(loadLocks, ignored -> new Object());
    }

    /**
     * Callers supply a current resource authorization check and load a credential-free metadata projection.
     * The resource key must include any filters or API options that change the projection.
     */
    public JsonNode getOrLoad(MetadataKind kind, String resourceKey, boolean refresh,
                              Runnable authorizeResource, Supplier<JsonNode> load) {
        String key = scopedKey(resourceKey);
        synchronized (lock(key)) {
            try {
                authorizeResource.run();
            } catch (AccessDeniedException denied) {
                evict(cache(kind), key, kind);
                throw denied;
            } catch (ResponseStatusException denied) {
                int status = denied.getStatusCode().value();
                if (status == 401 || status == 403 || status == 404) evict(cache(kind), key, kind);
                throw denied;
            }
            return loadAuthorized(kind, key, refresh, load);
        }
    }

    private JsonNode loadAuthorized(MetadataKind kind, String key, boolean refresh, Supplier<JsonNode> load) {
        Cache cache = cache(kind);
        if (refresh) {
            evict(cache, key, kind);
        } else {
            try {
                String value = cache.get(key, String.class);
                if (value != null) {
                    JsonNode result = mapper.readTree(value);
                    record(kind, "hit");
                    return result;
                }
                record(kind, "miss");
            } catch (DataAccessException | JsonProcessingException unavailable) {
                record(kind, "read_failure");
            }
        }
        JsonNode result = load.get();
        if (result != null) {
            try {
                byte[] value = mapper.writeValueAsBytes(result);
                if (value.length <= maxEntryBytes) {
                    cache.put(key, new String(value, StandardCharsets.UTF_8));
                } else {
                    record(kind, "oversize");
                }
            } catch (DataAccessException | JsonProcessingException unavailable) {
                record(kind, "write_failure");
            }
        }
        return result;
    }

    public void invalidate(MetadataKind kind, String resourceKey) {
        String key = scopedKey(resourceKey);
        synchronized (lock(key)) {
            evict(cache(kind), key, kind);
        }
    }

    private Object lock(String key) {
        return loadLocks[Math.floorMod(key.hashCode(), loadLocks.length)];
    }

    private Cache cache(MetadataKind kind) {
        return Objects.requireNonNull(cacheManager.getCache(kind.cacheName()));
    }

    private void evict(Cache cache, String key, MetadataKind kind) {
        try {
            cache.evict(key);
        } catch (DataAccessException unavailable) {
            record(kind, "evict_failure");
        }
    }

    private String scopedKey(String resourceKey) {
        if (resourceKey == null || resourceKey.isBlank() || resourceKey.length() > 2048) {
            throw new IllegalArgumentException("Invalid metadata cache key");
        }
        var authentication = SecurityContextHolder.getContext().getAuthentication();
        if (authentication == null || !authentication.isAuthenticated()
                || !(authentication.getPrincipal() instanceof OidcUser user)) {
            throw new AccessDeniedException("Authenticated Entra identity required");
        }
        UUID tenant = claim(user, "tid");
        UUID owner = claim(user, "oid");
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(resourceKey.getBytes(StandardCharsets.UTF_8));
            return tenant + ":" + owner + ":" + HexFormat.of().formatHex(digest);
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    private UUID claim(OidcUser user, String name) {
        Object value = user.getClaims().get(name);
        if (value instanceof String id) {
            try {
                if (id.length() == 36) {
                    return UUID.fromString(id);
                }
            } catch (IllegalArgumentException ignored) {
                // Missing and malformed IDs receive the same public error.
            }
        }
        throw new AccessDeniedException("Authenticated Entra identity required");
    }

    private void record(MetadataKind kind, String result) {
        metrics.counter("vsim.metadata.cache", "kind", kind.cacheName(), "result", result).increment();
    }
}
