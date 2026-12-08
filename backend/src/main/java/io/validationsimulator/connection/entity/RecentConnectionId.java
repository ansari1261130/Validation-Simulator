package io.validationsimulator.connection.entity;

import java.io.Serializable;
import java.util.UUID;

import jakarta.persistence.Column;
import jakarta.persistence.Embeddable;

@Embeddable
public record RecentConnectionId(
        @Column(name = "tenant_id", nullable = false) UUID tenantId,
        @Column(name = "owner_id", nullable = false) UUID ownerId,
        @Column(name = "connection_id", nullable = false) UUID connectionId) implements Serializable {
}
