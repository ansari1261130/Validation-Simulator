package io.validationsimulator.jobs.service;

import java.util.List;
import java.util.Map;
import java.util.UUID;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import io.validationsimulator.jobs.repository.NotebookJobStore;
import io.validationsimulator.modules.notebook.service.NotebookService;
import io.validationsimulator.profile.UserProfileService;
import io.validationsimulator.jobs.repository.ValidationJobRepository;
import io.validationsimulator.jobs.repository.ValidationJobResultRepository;
import io.validationsimulator.jobs.repository.ValidationJobEventRepository;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.context.annotation.Profile;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

@Service
@Profile("entra & jobs")
public class NotebookJobService {
    private final NotebookJobStore store;
    private final NotebookService comparator;
    private final ObjectMapper mapper;
    private final UserProfileService profiles;
    private final ValidationJobRepository jobs;
    private final ValidationJobResultRepository results;
    private final ValidationJobEventRepository events;

    public NotebookJobService(NotebookJobStore store, NotebookService comparator, ObjectMapper mapper,
                              UserProfileService profiles, ValidationJobRepository jobs,
                              ValidationJobResultRepository results, ValidationJobEventRepository events) {
        this.store = store;
        this.comparator = comparator;
        this.mapper = mapper;
        this.profiles = profiles;
        this.jobs = jobs;
        this.results = results;
        this.events = events;
    }

    public JsonNode descriptor(JsonNode input) {
        var descriptor = mapper.createObjectNode();
        descriptor.set("a", comparator.durableInput(input.path("a")));
        descriptor.set("b", comparator.durableInput(input.path("b")));
        return descriptor;
    }

    public SubmittedJob submit(UUID tenant, UUID owner, String key, JsonNode descriptor) {
        profiles.ensure(tenant, owner);
        var job = store.submit(new NotebookJobStore.Owner(tenant, owner), key, descriptor);
        return new SubmittedJob(job.id(), job.state());
    }

    @Transactional(readOnly = true)
    public Map<String, Object> status(UUID tenant, UUID owner, UUID id) {
        var job = jobs.findByTenantIdAndOwnerIdAndIdAndKind(tenant, owner, id, "NOTEBOOK")
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Job not found."));
        var result = results.findByTenantIdAndOwnerIdAndJobId(tenant, owner, id)
                .map(row -> row.payload())
                .orElseGet(mapper::nullNode);
        return Map.of("id", id, "state", job.state(), "attempts", job.attemptCount(), "result", result);
    }

    @Transactional(readOnly = true)
    public List<Map<String, Object>> progress(UUID tenant, UUID owner, UUID id) {
        status(tenant, owner, id);
        return events.findByTenantIdAndOwnerIdAndJobIdOrderByEventSeqAsc(tenant, owner, id).stream()
                .map(event -> Map.<String, Object>of(
                        "sequence", event.eventSeq(),
                        "state", event.eventType(),
                        "at", event.createdAt()))
                .toList();
    }

    public String cancel(UUID tenant, UUID owner, UUID id) {
        return store.cancel(new NotebookJobStore.Owner(tenant, owner), id);
    }

    public record SubmittedJob(UUID id, String state) {}
}
