package io.validationsimulator.connection.dto;

import java.util.UUID;

public record CloudConnection(UUID id, String provider, String displayName,
                              UUID workspaceId, UUID semanticModelId) {
}
