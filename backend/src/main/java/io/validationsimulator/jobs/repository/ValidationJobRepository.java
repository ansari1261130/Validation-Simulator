package io.validationsimulator.jobs.repository;

import java.util.Optional;
import java.util.UUID;

import io.validationsimulator.jobs.entity.ValidationJob;
import io.validationsimulator.jobs.entity.ValidationJobId;
import org.springframework.data.jpa.repository.JpaRepository;

public interface ValidationJobRepository extends JpaRepository<ValidationJob, ValidationJobId> {
    Optional<ValidationJob> findByTenantIdAndOwnerIdAndIdAndKind(UUID tenantId, UUID ownerId, UUID id, String kind);
    Optional<ValidationJob> findByTenantIdAndOwnerIdAndKindAndIdempotencyKey(
            UUID tenantId, UUID ownerId, String kind, String idempotencyKey);
}
