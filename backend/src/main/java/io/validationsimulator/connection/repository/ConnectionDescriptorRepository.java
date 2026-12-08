package io.validationsimulator.connection.repository;

import java.util.List;
import java.util.UUID;

import io.validationsimulator.connection.entity.ConnectionDescriptor;
import io.validationsimulator.connection.entity.ConnectionDescriptorId;
import org.springframework.data.jpa.repository.JpaRepository;

public interface ConnectionDescriptorRepository
        extends JpaRepository<ConnectionDescriptor, ConnectionDescriptorId> {
    List<ConnectionDescriptor> findByTenantIdAndOwnerIdOrderByIdDesc(UUID tenantId, UUID ownerId);
}
