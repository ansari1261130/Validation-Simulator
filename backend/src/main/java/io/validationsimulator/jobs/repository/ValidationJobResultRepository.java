package io.validationsimulator.jobs.repository;

import java.util.Optional;
import java.util.UUID;

import io.validationsimulator.jobs.entity.ValidationJobResult;
import io.validationsimulator.jobs.entity.ValidationJobResultId;
import org.springframework.data.jpa.repository.JpaRepository;

public interface ValidationJobResultRepository extends JpaRepository<ValidationJobResult, ValidationJobResultId> {
    Optional<ValidationJobResult> findByTenantIdAndOwnerIdAndJobId(UUID tenantId, UUID ownerId, UUID jobId);
}
