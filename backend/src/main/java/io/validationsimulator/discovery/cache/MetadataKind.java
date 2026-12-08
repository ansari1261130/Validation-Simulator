package io.validationsimulator.discovery.cache;

public enum MetadataKind {
    WORKSPACE("workspace"),
    SEMANTIC_MODEL("semantic-model"),
    SCHEMA("schema"),
    CONNECTION_RESOLUTION("connection-resolution"),
    NOTEBOOK("notebook"),
    PIPELINE("pipeline");

    private final String cacheName;

    MetadataKind(String cacheName) {
        this.cacheName = cacheName;
    }

    String cacheName() {
        return cacheName;
    }
}
