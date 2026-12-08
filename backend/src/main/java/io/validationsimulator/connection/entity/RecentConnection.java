package io.validationsimulator.connection.entity;

import java.time.Instant;
import java.util.UUID;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.IdClass;
import jakarta.persistence.Table;

@Entity
@Table(name = "recent_connection")
@IdClass(RecentConnectionId.class)
public class RecentConnection {
    @Id
    @Column(name = "tenant_id", nullable = false)
    private UUID tenantId;
    @Id
    @Column(name = "owner_id", nullable = false)
    private UUID ownerId;
    @Id
    @Column(name = "connection_id", nullable = false)
    private UUID connectionId;
    @Column(name = "last_used_at", nullable = false)
    private Instant lastUsedAt;

    protected RecentConnection() {
    }

    public RecentConnection(UUID tenantId, UUID ownerId, UUID connectionId, Instant lastUsedAt) {
        this.tenantId = tenantId;
        this.ownerId = ownerId;
        this.connectionId = connectionId;
        this.lastUsedAt = lastUsedAt;
    }

    public UUID connectionId() { return connectionId; }
    public Instant lastUsedAt() { return lastUsedAt; }
    public void touch(Instant instant) { this.lastUsedAt = instant; }
}
