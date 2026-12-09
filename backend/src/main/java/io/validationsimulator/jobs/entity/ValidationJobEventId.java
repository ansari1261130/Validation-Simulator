package io.validationsimulator.jobs.entity;

import java.io.Serializable;
import java.util.UUID;

public record ValidationJobEventId(UUID tenantId, UUID ownerId, UUID jobId, long eventSeq) implements Serializable {
}
