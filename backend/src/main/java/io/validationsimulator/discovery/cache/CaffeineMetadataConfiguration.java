package io.validationsimulator.discovery.cache;

import org.springframework.cache.caffeine.CaffeineCacheManager;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Profile;

import com.github.benmanes.caffeine.cache.Caffeine;

@Configuration(proxyBeanMethods = false)
@Profile("standalone")
class CaffeineMetadataConfiguration {
    @Bean
    CaffeineCacheManager metadataCacheManager(MetadataCacheSettings settings) {
        var manager = new CaffeineCacheManager();
        manager.setCaffeine(Caffeine.newBuilder().maximumSize(1_000)
                .expireAfterWrite(settings.workspace()));
        manager.setCacheNames(java.util.List.of(
                MetadataKind.WORKSPACE.cacheName(),
                MetadataKind.SEMANTIC_MODEL.cacheName(),
                MetadataKind.SCHEMA.cacheName(),
                MetadataKind.CONNECTION_RESOLUTION.cacheName(),
                MetadataKind.NOTEBOOK.cacheName(),
                MetadataKind.PIPELINE.cacheName()));
        manager.registerCustomCache(MetadataKind.WORKSPACE.cacheName(),
                Caffeine.newBuilder().maximumSize(1_000).expireAfterWrite(settings.workspace()).build());
        manager.registerCustomCache(MetadataKind.SEMANTIC_MODEL.cacheName(),
                Caffeine.newBuilder().maximumSize(1_000).expireAfterWrite(settings.semanticModel()).build());
        manager.registerCustomCache(MetadataKind.SCHEMA.cacheName(),
                Caffeine.newBuilder().maximumSize(1_000).expireAfterWrite(settings.schema()).build());
        manager.registerCustomCache(MetadataKind.CONNECTION_RESOLUTION.cacheName(),
                Caffeine.newBuilder().maximumSize(1_000).expireAfterWrite(settings.connectionResolution()).build());
        manager.registerCustomCache(MetadataKind.NOTEBOOK.cacheName(),
                Caffeine.newBuilder().maximumSize(1_000).expireAfterWrite(settings.notebook()).build());
        manager.registerCustomCache(MetadataKind.PIPELINE.cacheName(),
                Caffeine.newBuilder().maximumSize(1_000).expireAfterWrite(settings.pipeline()).build());
        return manager;
    }
}
