package io.validationsimulator;

import java.time.Duration;
import java.util.UUID;
import java.util.concurrent.TimeUnit;

import com.fasterxml.jackson.databind.ObjectMapper;
import io.validationsimulator.modules.notebook.service.NotebookService;
import io.validationsimulator.jobs.repository.NotebookJobStore;
import io.validationsimulator.jobs.service.NotebookJobService;
import io.validationsimulator.profile.UserProfile;
import io.validationsimulator.profile.UserProfileRepository;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.cache.CacheManager;
import org.springframework.context.ApplicationContext;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.session.Session;
import org.springframework.session.SessionRepository;
import org.springframework.security.oauth2.client.registration.ClientRegistrationRepository;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = "vsim.jobs.worker-enabled=false")
@Testcontainers(disabledWithoutDocker = true)
@ActiveProfiles({"entra", "entra-discovery", "jobs"})
class FoundationInfrastructureTest {
    @Container
    static final PostgreSQLContainer<?> postgres = new PostgreSQLContainer<>("postgres:17-alpine");

    @Container
    static final GenericContainer<?> redis = new GenericContainer<>("redis:7.4-alpine").withExposedPorts(6379);

    @DynamicPropertySource
    static void infrastructure(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", postgres::getJdbcUrl);
        registry.add("spring.datasource.username", postgres::getUsername);
        registry.add("spring.datasource.password", postgres::getPassword);
        registry.add("spring.data.redis.host", redis::getHost);
        registry.add("spring.data.redis.port", redis::getFirstMappedPort);
    }

    @Autowired
    UserProfileRepository profiles;
    @Autowired
    JdbcTemplate jdbc;
    @Autowired
    ObjectMapper mapper;
    @Autowired
    SessionRepository<?> sessions;
    @Autowired
    CacheManager cacheManager;
    @Autowired
    StringRedisTemplate redisTemplate;
    @Autowired
    ApplicationContext context;
    @Autowired
    NotebookJobStore jobs;
    @Autowired
    NotebookJobService jobService;
    @Autowired
    NotebookService notebooks;
    @MockitoBean
    ClientRegistrationRepository registrations;

    @Test
    void enterpriseProfileWiresDiscoveryAndSavedConnectionsWithoutLiveCredentials() {
        assertThat(context.containsBean("delegatedDiscoveryController")).isTrue();
        assertThat(context.containsBean("savedConnectionsController")).isTrue();
        assertThat(context.containsBean("legacyForwardingController")).isFalse();
    }

    @Test
    void flywayAndJpaPersistProfilesAndEnforceConnectionOwnership() {
        UUID tenant = UUID.randomUUID();
        UUID owner = UUID.randomUUID();
        UUID differentOwner = UUID.randomUUID();
        UUID connection = UUID.randomUUID();
        var preferences = mapper.createObjectNode().put("example", true);
        profiles.save(new UserProfile(tenant, owner, preferences));
        profiles.save(new UserProfile(tenant, differentOwner, mapper.createObjectNode()));
        assertThat(profiles.findByTenantIdAndOwnerId(tenant, owner).orElseThrow().preferences()).isEqualTo(preferences);
        assertThat(profiles.findByTenantIdAndOwnerId(UUID.randomUUID(), owner)).isEmpty();
        jdbc.update("""
                insert into connection_descriptor (tenant_id, owner_id, id, provider, display_name)
                values (?, ?, ?, 'FABRIC', 'Fixture')
                """, tenant, owner, connection);
        assertThatThrownBy(() -> jdbc.update("""
                insert into recent_connection (tenant_id, owner_id, connection_id, last_used_at)
                values (?, ?, ?, now())
                """, tenant, differentOwner, connection))
                .isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
        assertThat(jdbc.queryForObject(
                "select count(*) from flyway_schema_history where version = '1' and success", Integer.class)).isEqualTo(1);
    }

    @Test
    void redisStoresSessionsAndMetadataWithSeparateNamespacesAndTtls() {
        String sessionId = sessionRoundTrip(sessions);
        var cache = cacheManager.getCache("workspace");
        cache.put("fixture", "{\"value\":true}");
        assertThat(redisTemplate.opsForValue().get("vsim:metadata:v1:workspace:fixture")).isEqualTo("{\"value\":true}");
        assertThat(redisTemplate.getExpire("vsim:metadata:v1:workspace:fixture", TimeUnit.SECONDS)).isBetween(1L, 300L);
        assertThat(redisTemplate.hasKey("vsim:session:v1:sessions:" + sessionId)).isTrue();
        cache.evict("fixture");
        assertThat(cache.get("fixture")).isNull();
    }

    @Test
    void durableNotebookJobRecoversAndRejectsStaleWorkersAndOtherOwners() {
        var owner = new NotebookJobStore.Owner(UUID.randomUUID(), UUID.randomUUID());
        var differentOwner = new NotebookJobStore.Owner(owner.tenant(), UUID.randomUUID());
        var input = mapper.createObjectNode();
        input.putObject("a").putArray("cells").addObject().put("type", "code").put("text", "print(1)");
        input.putObject("b").putArray("cells").addObject().put("type", "code").put("text", "print(2)");
        var job = jobService.submit(owner.tenant(), owner.user(), "fixture", input);
        assertThat(jobService.submit(owner.tenant(), owner.user(), "fixture", input).id()).isEqualTo(job.id());
        assertThatThrownBy(() -> jobService.submit(owner.tenant(), owner.user(), "fixture", mapper.createObjectNode()))
                .isInstanceOf(org.springframework.web.server.ResponseStatusException.class)
                .hasMessageContaining("409");
        assertThatThrownBy(() -> jobService.status(differentOwner.tenant(), differentOwner.user(), job.id()))
                .isInstanceOf(org.springframework.web.server.ResponseStatusException.class)
                .hasMessageContaining("404");
        var stale = jobs.claim();
        assertThat(stale.id()).isEqualTo(job.id());
        assertThat(jobs.claim()).isNull();
        jdbc.update("update validation_job set lease_until=now()-interval '1 second' where id=?", job.id());
        var recovered = jobs.claim();
        assertThat(recovered.fence()).isGreaterThan(stale.fence());
        jobs.complete(stale, mapper.createObjectNode().put("stale", true), false);
        assertThat(jobService.status(owner.tenant(), owner.user(), job.id()).get("state")).isEqualTo("RUNNING");
        jobs.complete(recovered, notebooks.compareDocuments(recovered.input().path("a"), recovered.input().path("b")), false);
        assertThat(jobService.status(owner.tenant(), owner.user(), job.id()).get("state")).isEqualTo("SUCCEEDED");
        assertThat(jobService.progress(owner.tenant(), owner.user(), job.id())).extracting(event -> event.get("state"))
                .containsExactly("QUEUED", "RUNNING", "RUNNING", "SUCCEEDED");
        assertThat(jdbc.queryForObject("select count(*) from validation_job_result where job_id=?", Integer.class, job.id())).isEqualTo(1);
        assertThat(jdbc.queryForObject("select count(*) from audit_event where target_id=?", Integer.class, job.id())).isEqualTo(4);

        var toCancel = jobService.submit(owner.tenant(), owner.user(), "cancel-fixture", input);
        var claimed = jobs.claim();
        assertThat(claimed.id()).isEqualTo(toCancel.id());
        assertThat(jobs.cancel(owner, toCancel.id())).isEqualTo("CANCELLATION_REQUESTED");
        assertThat(jobs.stillRunning(claimed)).isFalse();
        jobs.complete(claimed, mapper.createObjectNode(), false);
        assertThat(jobService.status(owner.tenant(), owner.user(), toCancel.id()).get("state")).isEqualTo("CANCELLED");
        assertThat(jdbc.queryForObject("select count(*) from validation_job_result where job_id=?", Integer.class, toCancel.id())).isZero();
    }

    private <S extends Session> String sessionRoundTrip(SessionRepository<S> repository) {
        S session = repository.createSession();
        session.setMaxInactiveInterval(Duration.ofMinutes(2));
        session.setAttribute("fixture", "metadata-free session");
        repository.save(session);
        assertThat((String) repository.findById(session.getId()).getAttribute("fixture")).isEqualTo("metadata-free session");
        return session.getId();
    }
}
