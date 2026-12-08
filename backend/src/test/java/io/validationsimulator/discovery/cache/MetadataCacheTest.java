package io.validationsimulator.discovery.cache;

import java.time.Duration;
import java.util.Map;

import com.fasterxml.jackson.databind.ObjectMapper;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.cache.Cache;
import org.springframework.cache.CacheManager;
import org.springframework.cache.concurrent.ConcurrentMapCacheManager;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.authentication.TestingAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.oauth2.core.oidc.user.OidcUser;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class MetadataCacheTest {
    private static final String TENANT = "00000000-0000-4000-8000-000000000001";
    private static final String OTHER_TENANT = "00000000-0000-4000-8000-000000000002";
    private static final String OWNER = "00000000-0000-4000-8000-000000000011";
    private static final String OTHER_OWNER = "00000000-0000-4000-8000-000000000012";
    private static final Runnable PERMISSION_GRANTED = () -> {};
    private final ObjectMapper mapper = new ObjectMapper();

    @AfterEach
    void clearIdentity() {
        SecurityContextHolder.clearContext();
    }

    @Test
    void cacheHitsRequireAuthorizationAndBothScopeDimensions() {
        var cache = metadata(new ConcurrentMapCacheManager("workspace"));
        var first = mapper.createObjectNode().put("value", "first");
        var other = mapper.createObjectNode().put("value", "other");
        authenticate(TENANT, OWNER);
        assertThat(cache.getOrLoad(MetadataKind.WORKSPACE, "list", false, PERMISSION_GRANTED, () -> first)).isEqualTo(first);
        assertThat(cache.getOrLoad(MetadataKind.WORKSPACE, "list", false, PERMISSION_GRANTED, () -> other)).isEqualTo(first);
        assertThatThrownBy(() -> cache.getOrLoad(MetadataKind.WORKSPACE, "list", false, () -> {
            throw new AccessDeniedException("Access revoked");
        }, () -> other)).isInstanceOf(AccessDeniedException.class);
        assertThat(cache.getOrLoad(MetadataKind.WORKSPACE, "list", false, PERMISSION_GRANTED, () -> other)).isEqualTo(other);
        authenticate(TENANT, OTHER_OWNER);
        assertThat(cache.getOrLoad(MetadataKind.WORKSPACE, "list", false, PERMISSION_GRANTED, () -> other)).isEqualTo(other);
        authenticate(OTHER_TENANT, OWNER);
        assertThat(cache.getOrLoad(MetadataKind.WORKSPACE, "list", false, PERMISSION_GRANTED, () -> other)).isEqualTo(other);
    }

    @Test
    void refreshAndInvalidationReadProviderAgain() {
        authenticate(TENANT, OWNER);
        var cache = metadata(new ConcurrentMapCacheManager("schema"));
        var initial = mapper.createObjectNode().put("value", 1);
        var refreshed = mapper.createObjectNode().put("value", 2);
        cache.getOrLoad(MetadataKind.SCHEMA, "model", false, PERMISSION_GRANTED, () -> initial);
        assertThat(cache.getOrLoad(MetadataKind.SCHEMA, "model", true, PERMISSION_GRANTED, () -> refreshed)).isEqualTo(refreshed);
        assertThat(cache.getOrLoad(MetadataKind.SCHEMA, "model", false, PERMISSION_GRANTED, () -> initial)).isEqualTo(refreshed);
        cache.invalidate(MetadataKind.SCHEMA, "model");
        assertThat(cache.getOrLoad(MetadataKind.SCHEMA, "model", false, PERMISSION_GRANTED, () -> initial)).isEqualTo(initial);
    }

    @Test
    void redisFailureFallsBackToProviderAndAnonymousCannotLoad() {
        var manager = mock(CacheManager.class);
        var redis = mock(Cache.class);
        when(manager.getCache("workspace")).thenReturn(redis);
        when(redis.get(anyString(), eq(String.class))).thenThrow(new DataAccessResourceFailureException("unavailable"));
        var cache = metadata(manager);
        var fresh = mapper.createObjectNode().put("value", true);
        assertThatThrownBy(() -> cache.getOrLoad(MetadataKind.WORKSPACE, "list", false, PERMISSION_GRANTED, () -> fresh))
                .isInstanceOf(AccessDeniedException.class);
        authenticate(TENANT, OWNER);
        assertThat(cache.getOrLoad(MetadataKind.WORKSPACE, "list", false, PERMISSION_GRANTED, () -> fresh)).isEqualTo(fresh);
    }

    private MetadataCache metadata(CacheManager manager) {
        Duration ttl = Duration.ofMinutes(3);
        var settings = new MetadataCacheSettings("test", 1024, ttl, ttl, ttl, ttl, ttl, ttl);
        return new MetadataCache(manager, mapper, settings, new SimpleMeterRegistry());
    }

    private void authenticate(String tenant, String owner) {
        var principal = mock(OidcUser.class);
        when(principal.getClaims()).thenReturn(Map.of("tid", tenant, "oid", owner));
        SecurityContextHolder.getContext().setAuthentication(new TestingAuthenticationToken(principal, null, "ROLE_USER"));
    }
}
