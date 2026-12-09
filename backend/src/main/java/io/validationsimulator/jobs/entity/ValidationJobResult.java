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
@Table(name = "validation_job_result")
@IdClass(ValidationJobResultId.class)
public class ValidationJobResult {
    @Id
    @Column(name = "tenant_id", nullable = false)
    private UUID tenantId;
    @Id
    @Column(name = "owner_id", nullable = false)
    private UUID ownerId;
    @Id
    @Column(name = "job_id", nullable = false)
    private UUID jobId;
    @JdbcTypeCode(SqlTypes.JSON)
    @Column(nullable = false)
    private JsonNode payload;

    protected ValidationJobResult() {
    }

    public JsonNode payload() { return payload.deepCopy(); }
}
