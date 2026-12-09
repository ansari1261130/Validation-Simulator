package io.validationsimulator.jobs.entity;

import java.io.Serializable;
import java.util.UUID;

public record ValidationJobId(UUID tenantId, UUID ownerId, UUID id) implements Serializable {
}
