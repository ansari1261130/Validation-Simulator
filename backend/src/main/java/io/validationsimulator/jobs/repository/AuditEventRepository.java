package io.validationsimulator.jobs.repository;

import org.springframework.data.jpa.repository.JpaRepository;

import io.validationsimulator.jobs.entity.AuditEvent;

public interface AuditEventRepository extends JpaRepository<AuditEvent, Long> {
}
