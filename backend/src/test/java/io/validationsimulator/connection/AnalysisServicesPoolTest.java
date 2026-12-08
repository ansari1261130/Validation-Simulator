package io.validationsimulator.connection;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;

import java.time.Instant;
import java.util.ArrayList;
import java.util.Set;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class AnalysisServicesPoolTest {
    private static final String DESTINATION = "powerbi://api.powerbi.com/v1.0/myorg/Approved%20Workspace";
    private final ObjectMapper mapper = new ObjectMapper();

    @Test
    void sendsCatalogAndQueryParametersAndReusesOnlyTheMatchingCatalogWorker() throws Exception {
        var workers = new ArrayList<StubWorker>();
        var pool = new AnalysisServicesPool(Set.of(DESTINATION), () -> {
            var worker = new StubWorker();
            workers.add(worker);
            return worker;
        });
        try {
            var owner = new AnalysisServicesPool.Owner(UUID.randomUUID(), UUID.randomUUID());
            var expires = Instant.now().plusSeconds(600);
            assertThat(pool.schema(owner, DESTINATION, "Model", "fixture", expires).path("catalog").asText())
                    .isEqualTo("Model");
            var query = pool.query(owner, DESTINATION, "Model", "fixture", expires, "EVALUATE ROW(\"V1\", 1)", 42, 10);
            assertThat(query.path("query").asText()).isEqualTo("EVALUATE ROW(\"V1\", 1)");
            assertThat(query.path("maxRows").asInt()).isEqualTo(42);
            pool.schema(owner, DESTINATION, "Other", "fixture", expires);
            assertThat(workers).hasSize(2);
            assertThat(workers.getFirst().calls).containsExactly("ping", "schema", "ping", "query");
            assertThat(workers.getLast().calls).containsExactly("ping", "schema");
        } finally {
            pool.close();
        }
    }

    @Test
    void reusesWorkersOnlyForTheSameOwnerAndGrantAndStopsThemOnLogout() throws Exception {
        var workers = new ArrayList<StubWorker>();
        var pool = new AnalysisServicesPool(Set.of(DESTINATION), () -> {
            var worker = new StubWorker();
            workers.add(worker);
            return worker;
        });
        try {
            var a = new AnalysisServicesPool.Owner(UUID.randomUUID(), UUID.randomUUID());
            var b = new AnalysisServicesPool.Owner(a.tenant(), UUID.randomUUID());
            Instant expiry = Instant.now().plusSeconds(600);
            assertThat(pool.catalogs(a, DESTINATION, "fixture", expiry).path("catalogs").get(0).textValue()).isEqualTo("Fixture");
            pool.catalogs(a, DESTINATION, "fixture", expiry);
            pool.catalogs(b, DESTINATION, "fixture", expiry);
            pool.catalogs(a, DESTINATION, "new-fixture", expiry);
            assertThat(workers).hasSize(3);
            assertThat(workers.getFirst().calls).containsExactly("ping", "catalogs", "ping", "catalogs");
            assertThatThrownBy(() -> pool.catalogs(a, "powerbi://elsewhere.invalid/v1.0/myorg/name", "fixture", expiry))
                    .isInstanceOf(SecurityException.class);
            pool.logout(a);
            assertThat(workers.get(0).alive()).isFalse();
            assertThat(workers.get(1).alive()).isTrue();
            assertThat(workers.get(2).alive()).isFalse();
        } finally {
            pool.close();
        }
    }

    private class StubWorker implements AnalysisServicesPool.Worker {
        private boolean alive = true;
        private final ArrayList<String> calls = new ArrayList<>();
        @Override public boolean alive() { return alive; }
        @Override public void stop() { alive = false; }
        @Override public JsonNode exchange(AnalysisServicesPool.Command command, String server, String token, Instant expires) {
            calls.add(command.action());
            var result = mapper.createObjectNode();
            if (command.action().equals("ping")) result.put("pong", true);
            else if (command.action().equals("catalogs")) result.putArray("catalogs").add("Fixture");
            else result.put("catalog", command.catalog()).put("query", command.query()).put("maxRows", command.maxRows());
            return result;
        }
    }
}
