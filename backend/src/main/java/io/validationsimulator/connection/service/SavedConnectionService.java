package io.validationsimulator.connection.service;

import java.time.Instant;
import java.util.List;
import java.util.Set;
import java.util.UUID;

import com.fasterxml.jackson.databind.ObjectMapper;
import io.validationsimulator.connection.dto.CloudConnection;
import io.validationsimulator.connection.dto.Preferences;
import io.validationsimulator.connection.entity.ConnectionDescriptor;
import io.validationsimulator.connection.entity.RecentConnection;
import io.validationsimulator.connection.entity.RecentConnectionId;
import io.validationsimulator.connection.repository.ConnectionDescriptorRepository;
import io.validationsimulator.connection.repository.RecentConnectionRepository;
import io.validationsimulator.profile.UserProfile;
import io.validationsimulator.profile.UserProfileRepository;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

@Service
public class SavedConnectionService {
    private static final Set<String> MODULES =
            Set.of("pivot", "files", "semantic", "notebooks", "pipelines");

    private final ConnectionDescriptorRepository connections;
    private final RecentConnectionRepository recent;
    private final UserProfileRepository profiles;
    private final ObjectMapper mapper;

    public SavedConnectionService(ConnectionDescriptorRepository connections,
                                  RecentConnectionRepository recent,
                                  UserProfileRepository profiles,
                                  ObjectMapper mapper) {
        this.connections = connections;
        this.recent = recent;
        this.profiles = profiles;
        this.mapper = mapper;
    }

    @Transactional(readOnly = true)
    public List<CloudConnection> list(UUID tenant, UUID owner) {
        return connections.findByTenantIdAndOwnerIdOrderByIdDesc(tenant, owner).stream()
                .map(this::toDto)
                .toList();
    }

    @Transactional
    public CloudConnection save(UUID tenant, UUID owner, CloudConnection input) {
        if (!Set.of("POWER_BI", "FABRIC").contains(input.provider())
                || input.workspaceId() == null
                || input.displayName() == null
                || input.displayName().isBlank()
                || input.displayName().length() > 256) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Supply a supported workspace descriptor.");
        }
        ensureProfile(tenant, owner);
        UUID id = UUID.randomUUID();
        var entity = new ConnectionDescriptor(tenant, owner, id, input.provider(),
                input.displayName(), input.workspaceId(), input.semanticModelId());
        connections.save(entity);
        return toDto(entity);
    }

    @Transactional
    public void markRecent(UUID tenant, UUID owner, UUID id) {
        var key = new io.validationsimulator.connection.entity.ConnectionDescriptorId(tenant, owner, id);
        if (!connections.existsById(key)) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Connection not found.");
        }
        var existing = recent.findById(new RecentConnectionId(tenant, owner, id));
        if (existing.isPresent()) existing.get().touch(Instant.now());
        else recent.save(new RecentConnection(tenant, owner, id, Instant.now()));
    }

    @Transactional(readOnly = true)
    public Preferences preferences(UUID tenant, UUID owner) {
        return profiles.findByTenantIdAndOwnerId(tenant, owner)
                .map(profile -> profile.preferences().path("preferredModule").asText(null))
                .map(Preferences::new)
                .orElseGet(() -> new Preferences(null));
    }

    @Transactional
    public Preferences setPreferences(UUID tenant, UUID owner, Preferences input) {
        if (input.preferredModule() == null || !MODULES.contains(input.preferredModule())) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Select a supported validation module.");
        }
        var profile = profiles.findByTenantIdAndOwnerId(tenant, owner)
                .orElseGet(() -> new UserProfile(tenant, owner, mapper.createObjectNode()));
        var preferences = profile.preferences().deepCopy();
        ((com.fasterxml.jackson.databind.node.ObjectNode) preferences)
                .put("preferredModule", input.preferredModule());
        profile.setPreferences(preferences);
        profiles.save(profile);
        return input;
    }

    private void ensureProfile(UUID tenant, UUID owner) {
        if (profiles.findByTenantIdAndOwnerId(tenant, owner).isEmpty()) {
            profiles.save(new UserProfile(tenant, owner, mapper.createObjectNode()));
        }
    }

    private CloudConnection toDto(ConnectionDescriptor entity) {
        return new CloudConnection(entity.id(), entity.provider(), entity.displayName(),
                entity.workspaceId(), entity.semanticModelId());
    }
}
