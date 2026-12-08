package io.validationsimulator.profile;

import java.util.Optional;
import java.util.UUID;

import org.springframework.data.repository.Repository;
import org.springframework.transaction.annotation.Transactional;

public interface UserProfileRepository extends Repository<UserProfile, UUID> {
    @Transactional
    UserProfile save(UserProfile profile);

    @Transactional(readOnly = true)
    Optional<UserProfile> findByTenantIdAndOwnerId(UUID tenantId, UUID ownerId);
}
