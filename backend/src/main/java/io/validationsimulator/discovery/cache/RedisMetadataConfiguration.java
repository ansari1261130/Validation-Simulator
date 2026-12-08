package io.validationsimulator.discovery.cache;

import java.util.Map;

import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Profile;
import org.springframework.data.redis.cache.RedisCacheConfiguration;
import org.springframework.data.redis.cache.RedisCacheManager;
import org.springframework.data.redis.connection.RedisConnectionFactory;
import org.springframework.data.redis.serializer.RedisSerializationContext.SerializationPair;
import org.springframework.data.redis.serializer.StringRedisSerializer;

@Configuration(proxyBeanMethods = false)
@Profile("!standalone")
class RedisMetadataConfiguration {
    @Bean
    RedisCacheManager metadataCacheManager(RedisConnectionFactory redis, MetadataCacheSettings settings) {
        var defaults = RedisCacheConfiguration.defaultCacheConfig()
                .disableCachingNullValues()
                .computePrefixWith(name -> settings.namespace() + ":" + name + ":")
                .serializeValuesWith(SerializationPair.fromSerializer(new StringRedisSerializer()));
        var policies = Map.of(
                MetadataKind.WORKSPACE.cacheName(), defaults.entryTtl(settings.workspace()),
                MetadataKind.SEMANTIC_MODEL.cacheName(), defaults.entryTtl(settings.semanticModel()),
                MetadataKind.SCHEMA.cacheName(), defaults.entryTtl(settings.schema()),
                MetadataKind.CONNECTION_RESOLUTION.cacheName(), defaults.entryTtl(settings.connectionResolution()),
                MetadataKind.NOTEBOOK.cacheName(), defaults.entryTtl(settings.notebook()),
                MetadataKind.PIPELINE.cacheName(), defaults.entryTtl(settings.pipeline()));
        return RedisCacheManager.builder(redis).cacheDefaults(defaults)
                .withInitialCacheConfigurations(policies).disableCreateOnMissingCache().build();
    }
}
