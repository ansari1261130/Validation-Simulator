package io.validationsimulator.jobs.entity;

import java.io.Serializable;
import java.util.UUID;

public record ValidationJobResultId(UUID tenantId, UUID ownerId, UUID jobId) implements Serializable {
}
