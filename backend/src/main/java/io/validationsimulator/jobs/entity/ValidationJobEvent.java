package io.validationsimulator.jobs.entity;

import java.time.Instant;
import java.util.UUID;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.IdClass;
import jakarta.persistence.Table;

@Entity
@Table(name = "validation_job_event")
@IdClass(ValidationJobEventId.class)
public class ValidationJobEvent {
    @Id
    @Column(name = "tenant_id", nullable = false)
    private UUID tenantId;
    @Id
    @Column(name = "owner_id", nullable = false)
    private UUID ownerId;
    @Id
    @Column(name = "job_id", nullable = false)
    private UUID jobId;
    @Id
    @Column(name = "event_seq", nullable = false)
    private long eventSeq;
    @Column(name = "event_type", nullable = false, length = 48)
    private String eventType;
    @Column(name = "created_at", nullable = false)
    private Instant createdAt;

    protected ValidationJobEvent() {
    }

    public long eventSeq() { return eventSeq; }
    public String eventType() { return eventType; }
    public Instant createdAt() { return createdAt; }
}
