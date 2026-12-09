package io.validationsimulator.jobs.entity;

import java.time.Instant;
import java.util.UUID;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Table;

@Entity
@Table(name = "audit_event")
public class AuditEvent {
    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;
    @Column(name = "tenant_id", nullable = false)
    private UUID tenantId;
    @Column(name = "actor_id", nullable = false)
    private UUID actorId;
    @Column(nullable = false, length = 80)
    private String action;
    @Column(nullable = false, length = 32)
    private String outcome;
    @Column(name = "target_id")
    private UUID targetId;
    @Column(name = "correlation_id")
    private UUID correlationId;
    @Column(name = "created_at", nullable = false)
    private Instant createdAt;

    protected AuditEvent() {
    }
}
