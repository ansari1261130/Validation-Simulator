package io.validationsimulator.jobs.entity;

import java.util.UUID;

import com.fasterxml.jackson.databind.JsonNode;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.IdClass;
import jakarta.persistence.Table;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;

@Entity
@Table(name = "validation_job")
@IdClass(ValidationJobId.class)
public class ValidationJob {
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
    private String kind;
    @Column(nullable = false, length = 32)
    private String state;
    @Column(name = "idempotency_key", length = 128)
    private String idempotencyKey;
    @JdbcTypeCode(SqlTypes.JSON)
    @Column(name = "input_descriptor", nullable = false)
    private JsonNode inputDescriptor;
    @Column(name = "attempt_count", nullable = false)
    private int attemptCount;

    protected ValidationJob() {
    }

    public UUID tenantId() { return tenantId; }
    public UUID ownerId() { return ownerId; }
    public UUID id() { return id; }
    public String kind() { return kind; }
    public String state() { return state; }
    public String idempotencyKey() { return idempotencyKey; }
    public JsonNode inputDescriptor() { return inputDescriptor.deepCopy(); }
    public int attemptCount() { return attemptCount; }
}
