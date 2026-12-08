package io.validationsimulator.jobs;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import java.util.List;
import java.util.Map;
import java.util.UUID;

@Repository
@Profile("entra & jobs")
public class NotebookJobStore {
    private final JdbcTemplate jdbc;
    private final ObjectMapper json;

    public NotebookJobStore(JdbcTemplate jdbc, ObjectMapper json) {
        this.jdbc = jdbc;
        this.json = json;
    }

    public record Owner(UUID tenant, UUID user) {}
    public record Job(UUID id, String state, JsonNode input) {}
    public record Claim(Owner owner, UUID id, long fence, JsonNode input) {}

    @Transactional
    public Job submit(Owner owner, String key, JsonNode input) {
        jdbc.update("""
                insert into user_profile(id, tenant_id, owner_id) values (?, ?, ?)
                on conflict (tenant_id, owner_id) do nothing
                """, UUID.randomUUID(), owner.tenant(), owner.user());
        UUID id = UUID.randomUUID();
        int inserted = jdbc.update("""
                insert into validation_job(tenant_id, owner_id, id, kind, state, idempotency_key, input_version, input_descriptor)
                values (?, ?, ?, 'NOTEBOOK', 'QUEUED', ?, 1, cast(? as jsonb))
                on conflict (tenant_id, owner_id, kind, idempotency_key) do nothing
                """, owner.tenant(), owner.user(), id, key, input.toString());
        if (inserted == 1) {
            event(owner, id, "QUEUED");
            return new Job(id, "QUEUED", input);
        }
        Job existing = jdbc.queryForObject("""
                select id,state,input_descriptor from validation_job
                where tenant_id=? and owner_id=? and kind='NOTEBOOK' and idempotency_key=?
                """, (r, n) -> new Job(r.getObject(1, UUID.class), r.getString(2), read(r.getString(3))),
                owner.tenant(), owner.user(), key);
        if (!existing.input().equals(input)) throw new ResponseStatusException(HttpStatus.CONFLICT, "Idempotency key already used for a different request.");
        return existing;
    }

    public Map<String, Object> status(Owner owner, UUID id) {
        return jdbc.query("""
                select j.state,j.attempt_count,r.payload from validation_job j
                left join validation_job_result r on (r.tenant_id,r.owner_id,r.job_id)=(j.tenant_id,j.owner_id,j.id)
                where j.tenant_id=? and j.owner_id=? and j.id=? and j.kind='NOTEBOOK'
                """, (r, n) -> Map.<String, Object>of("id", id, "state", r.getString(1), "attempts", r.getInt(2),
                "result", r.getString(3) == null ? json.nullNode() : read(r.getString(3))),
                owner.tenant(), owner.user(), id).stream().findFirst().orElseThrow(NotebookJobStore::notFound);
    }

    public List<Map<String, Object>> progress(Owner owner, UUID id) {
        status(owner, id);
        return jdbc.query("""
                select event_seq,event_type,created_at from validation_job_event
                where tenant_id=? and owner_id=? and job_id=? order by event_seq
                """, (r, n) -> Map.of("sequence", r.getLong(1), "state", r.getString(2),
                "at", r.getTimestamp(3).toInstant()), owner.tenant(), owner.user(), id);
    }

    @Transactional
    public String cancel(Owner owner, UUID id) {
        String state = jdbc.query("""
                select state from validation_job where tenant_id=? and owner_id=? and id=? and kind='NOTEBOOK' for update
                """, (r, n) -> r.getString(1), owner.tenant(), owner.user(), id)
                .stream().findFirst().orElseThrow(NotebookJobStore::notFound);
        String next = switch (state) {
            case "QUEUED" -> "CANCELLED";
            case "RUNNING" -> "CANCELLATION_REQUESTED";
            default -> state;
        };
        if (!next.equals(state)) {
            jdbc.update("""
                    update validation_job set state=?,updated_at=now() where tenant_id=? and owner_id=? and id=?
                    """, next, owner.tenant(), owner.user(), id);
            event(owner, id, next);
        }
        return next;
    }

    @Transactional
    public Claim claim() {
        var exhausted = jdbc.query("""
                with expired as (
                  select tenant_id,owner_id,id from validation_job where kind='NOTEBOOK' and lease_until<=now()
                  and (state='CANCELLATION_REQUESTED' or (state='RUNNING' and attempt_count>=3))
                  order by lease_until for update skip locked limit 20
                )
                update validation_job j set state=case when j.state='CANCELLATION_REQUESTED' then 'CANCELLED' else 'FAILED' end,
                  lease_until=null,updated_at=now() from expired
                  where (j.tenant_id,j.owner_id,j.id)=(expired.tenant_id,expired.owner_id,expired.id)
                  returning j.tenant_id,j.owner_id,j.id,j.state
                """, (r, n) -> new End(new Owner(r.getObject(1, UUID.class), r.getObject(2, UUID.class)),
                r.getObject(3, UUID.class), r.getString(4)));
        for (End row : exhausted) event(row.owner(), row.id(), row.state());
        Claim claim = jdbc.query("""
                with candidate as (
                  select tenant_id,owner_id,id from validation_job where kind='NOTEBOOK' and input_version=1 and attempt_count<3
                    and ((state='QUEUED' and available_at<=now()) or (state='RUNNING' and lease_until<=now()))
                  order by available_at,created_at,id for update skip locked limit 1
                )
                update validation_job j set state='RUNNING',lease_until=now()+interval '2 minutes',
                  lease_fence=lease_fence+1,attempt_count=attempt_count+1,updated_at=now()
                  from candidate where (j.tenant_id,j.owner_id,j.id)=(candidate.tenant_id,candidate.owner_id,candidate.id)
                  returning j.tenant_id,j.owner_id,j.id,j.lease_fence,j.input_descriptor
                """, (r, n) -> new Claim(new Owner(r.getObject(1, UUID.class), r.getObject(2, UUID.class)),
                r.getObject(3, UUID.class), r.getLong(4), read(r.getString(5)))).stream().findFirst().orElse(null);
        if (claim != null) event(claim.owner(), claim.id(), "RUNNING");
        return claim;
    }

    private record End(Owner owner, UUID id, String state) {}

    public boolean stillRunning(Claim claim) {
        return Boolean.TRUE.equals(jdbc.queryForObject("""
                select exists(select 1 from validation_job where tenant_id=? and owner_id=? and id=?
                  and lease_fence=? and state='RUNNING' and lease_until>now())
                """, Boolean.class, claim.owner().tenant(), claim.owner().user(), claim.id(), claim.fence()));
    }

    @Transactional
    public void complete(Claim claim, JsonNode result, boolean retry) {
        Owner owner = claim.owner();
        String state = jdbc.query("""
                select state from validation_job where tenant_id=? and owner_id=? and id=? and lease_fence=?
                  and lease_until>now() and state in ('RUNNING','CANCELLATION_REQUESTED') for update
                """, (r, n) -> r.getString(1), owner.tenant(), owner.user(), claim.id(), claim.fence())
                .stream().findFirst().orElse(null);
        if (state == null) return;
        if (retry && state.equals("RUNNING")) {
            String next = jdbc.queryForObject("""
                    update validation_job set state=case when attempt_count<3 then 'QUEUED' else 'FAILED' end,
                      available_at=now()+attempt_count*interval '5 seconds',lease_until=null,updated_at=now()
                      where tenant_id=? and owner_id=? and id=? returning state
                    """, String.class, owner.tenant(), owner.user(), claim.id());
            event(owner, claim.id(), next);
            return;
        }
        String next = state.equals("CANCELLATION_REQUESTED") ? "CANCELLED" : result == null ? "FAILED" : "SUCCEEDED";
        jdbc.update("""
                update validation_job set state=?,lease_until=null,updated_at=now()
                  where tenant_id=? and owner_id=? and id=?
                """, next, owner.tenant(), owner.user(), claim.id());
        if (next.equals("SUCCEEDED")) jdbc.update("""
                insert into validation_job_result(tenant_id,owner_id,job_id,result_version,payload)
                values (?,?,?,1,cast(? as jsonb))
                """, owner.tenant(), owner.user(), claim.id(), result.toString());
        event(owner, claim.id(), next);
    }

    private void event(Owner owner, UUID id, String state) {
        jdbc.update("""
                insert into validation_job_event(tenant_id,owner_id,job_id,event_seq,event_type)
                select ?,?,?,coalesce(max(event_seq),0)+1,? from validation_job_event
                where tenant_id=? and owner_id=? and job_id=?
                """, owner.tenant(), owner.user(), id, state, owner.tenant(), owner.user(), id);
        jdbc.update("""
                insert into audit_event(tenant_id,actor_id,action,outcome,target_id) values (?,?,'NOTEBOOK_JOB',?,?)
                """, owner.tenant(), owner.user(), state, id);
    }

    private JsonNode read(String value) {
        try {
            return json.readTree(value);
        } catch (com.fasterxml.jackson.core.JsonProcessingException failure) {
            throw new IllegalStateException("Invalid durable job record.");
        }
    }

    private static ResponseStatusException notFound() {
        return new ResponseStatusException(HttpStatus.NOT_FOUND, "Job not found.");
    }
}
