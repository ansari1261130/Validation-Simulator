package io.validationsimulator.connection.entity;

import java.util.UUID;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.IdClass;
import jakarta.persistence.Table;

@Entity
@Table(name = "connection_descriptor")
@IdClass(ConnectionDescriptorId.class)
public class ConnectionDescriptor {
    @Id
    @Column(name = "tenant_id", nullable = false)
    private UUID tenantId;
    @Id
    @Column(name = "owner_id", nullable = false)
    private UUID ownerId;
    @Id
    @Column(name = "id", nullable = false)
    private UUID id;
    @Column(nullable = false, length = 24)
    private String provider;
    @Column(name = "display_name", nullable = false, length = 256)
    private String displayName;
    @Column(name = "workspace_id")
    private UUID workspaceId;
    @Column(name = "semantic_model_id")
    private UUID semanticModelId;

    protected ConnectionDescriptor() {
    }

    public ConnectionDescriptor(UUID tenantId, UUID ownerId, UUID id, String provider,
                                String displayName, UUID workspaceId, UUID semanticModelId) {
        this.tenantId = tenantId;
        this.ownerId = ownerId;
        this.id = id;
        this.provider = provider;
        this.displayName = displayName;
        this.workspaceId = workspaceId;
        this.semanticModelId = semanticModelId;
    }

    public UUID tenantId() { return tenantId; }
    public UUID ownerId() { return ownerId; }
    public UUID id() { return id; }
    public String provider() { return provider; }
    public String displayName() { return displayName; }
    public UUID workspaceId() { return workspaceId; }
    public UUID semanticModelId() { return semanticModelId; }
}
