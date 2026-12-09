package io.validationsimulator.jobs.repository;

import java.util.List;
import java.util.UUID;

import io.validationsimulator.jobs.entity.ValidationJobEvent;
import io.validationsimulator.jobs.entity.ValidationJobEventId;
import org.springframework.data.jpa.repository.JpaRepository;

public interface ValidationJobEventRepository
        extends JpaRepository<ValidationJobEvent, ValidationJobEventId> {
    List<ValidationJobEvent> findByTenantIdAndOwnerIdAndJobIdOrderByEventSeqAsc(
            UUID tenantId, UUID ownerId, UUID jobId);
}
