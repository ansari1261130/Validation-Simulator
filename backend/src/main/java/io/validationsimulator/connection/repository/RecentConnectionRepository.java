package io.validationsimulator.connection.repository;

import java.util.Optional;
import java.util.UUID;

import io.validationsimulator.connection.entity.RecentConnection;
import io.validationsimulator.connection.entity.RecentConnectionId;
import org.springframework.data.jpa.repository.JpaRepository;

public interface RecentConnectionRepository extends JpaRepository<RecentConnection, RecentConnectionId> {
    Optional<RecentConnection> findByTenantIdAndOwnerIdAndConnectionId(
            UUID tenantId, UUID ownerId, UUID connectionId);
}
