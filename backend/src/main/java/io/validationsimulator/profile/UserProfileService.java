package io.validationsimulator.profile;

import java.util.Optional;
import java.util.UUID;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class UserProfileService {
    private final UserProfileRepository repository;
    private final ObjectMapper mapper;

    public UserProfileService(UserProfileRepository repository, ObjectMapper mapper) {
        this.repository = repository;
        this.mapper = mapper;
    }

    @Transactional(readOnly = true)
    public Optional<UserProfile> find(UUID tenant, UUID owner) {
        return repository.findByTenantIdAndOwnerId(tenant, owner);
    }

    @Transactional
    public UserProfile ensure(UUID tenant, UUID owner) {
        return repository.findByTenantIdAndOwnerId(tenant, owner)
                .orElseGet(() -> repository.save(new UserProfile(tenant, owner, mapper.createObjectNode())));
    }

    @Transactional
    public UserProfile savePreferences(UUID tenant, UUID owner, JsonNode preferences) {
        var profile = ensure(tenant, owner);
        profile.setPreferences(preferences);
        return repository.save(profile);
    }
}
