package io.validationsimulator.connection;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.annotation.PreDestroy;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Profile;
import org.springframework.scheduling.annotation.EnableScheduling;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

import java.io.BufferedReader;
import java.io.BufferedWriter;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.OutputStreamWriter;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Instant;
import java.util.Base64;
import java.util.HashMap;
import java.util.HexFormat;
import java.util.Map;
import java.util.Locale;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;

@Service
@EnableScheduling
public class AnalysisServicesPool {
    private static final int MAX_WORKERS = 8;
    private static final int MAX_LINE = 4 * 1024 * 1024;
    private final Set<String> destinations;
    private final WorkerFactory factory;
    private final Map<Key, Slot> pool = new HashMap<>();
    private final java.util.concurrent.ExecutorService io = Executors.newVirtualThreadPerTaskExecutor();

    public record Owner(UUID tenant, UUID user) {}
    private record Key(Owner owner, String server, String catalog, String grantDigest) {}
    record Command(String action, String catalog, String query, int maxRows) {
        static Command metadata(String action, String catalog) {
            return new Command(action, catalog, "", 0);
        }
    }
    private static final class Slot {
        final Worker worker;
        final Instant expires;
        Instant lastUsed = Instant.now();
        boolean busy;

        Slot(Worker worker, Instant expires) {
            this.worker = worker;
            this.expires = expires;
        }
    }

    interface Worker {
        boolean alive();
        JsonNode exchange(Command command, String server, String token, Instant expires) throws IOException;
        void stop();
    }

    @FunctionalInterface interface WorkerFactory { Worker start() throws IOException; }

    @Autowired
    AnalysisServicesPool(ObjectMapper mapper, @Value("${VSIM_AS_APPROVED_SERVERS:}") String approved,
                         @Value("${VSIM_AS_SCRIPT_DIR:ps}") Path scripts,
                         @Value("${POWERSHELL_EXECUTABLE:powershell.exe}") String powershell) {
        this(java.util.Arrays.stream(approved.split("\\|")).map(String::strip).filter(s -> !s.isEmpty())
                        .collect(java.util.stream.Collectors.toUnmodifiableSet()),
                () -> new ProcessWorker(mapper, powershell, scripts.resolve("asworker.ps1").toAbsolutePath().normalize()));
    }

    AnalysisServicesPool(Set<String> approved, WorkerFactory factory) {
        this.destinations = Set.copyOf(approved);
        this.factory = factory;
    }

    public JsonNode catalogs(Owner owner, String server, String token, Instant expires) throws IOException, InterruptedException {
        return execute(owner, server, token, expires, Command.metadata("catalogs", ""), 120);
    }

    public JsonNode schema(Owner owner, String server, String catalog, String token, Instant expires)
            throws IOException, InterruptedException {
        if (catalog == null || catalog.isBlank()) throw new IllegalArgumentException("Select a database / semantic model.");
        return execute(owner, server, token, expires, Command.metadata("schema", catalog), 300);
    }

    public JsonNode query(Owner owner, String server, String catalog, String token, Instant expires,
                          String dax, int maxRows, int timeoutSeconds) throws IOException, InterruptedException {
        if (catalog == null || catalog.isBlank()) throw new IllegalArgumentException("Select a database / semantic model.");
        return execute(owner, server, token, expires, new Command("query", catalog, dax, maxRows), timeoutSeconds);
    }

    private JsonNode execute(Owner owner, String server, String token, Instant expires, Command command,
                             int timeoutSeconds) throws IOException, InterruptedException {
        if (!approved(server)) throw new SecurityException("Analysis Services destination is not approved.");
        boolean delegatedServer = server.toLowerCase(Locale.ROOT).startsWith("powerbi://")
                || server.toLowerCase(Locale.ROOT).startsWith("asazure://");
        if (delegatedServer && (token == null || token.isBlank() || expires == null
                || !Instant.now().plusSeconds(30).isBefore(expires)))
            throw new SecurityException("A current delegated Power BI grant is required.");
        var key = new Key(owner, server, command.catalog(), digest(token));
        Slot slot = borrow(key, expires);
        Future<JsonNode> call = io.submit(() -> {
            if (!slot.worker.exchange(Command.metadata("ping", ""), "", "", expires).path("pong").asBoolean())
                throw new IOException("Analysis Services worker health check failed.");
            return slot.worker.exchange(command, server, token, expires);
        });
        boolean success = false;
        try {
            JsonNode result = call.get(timeoutSeconds, TimeUnit.SECONDS);
            success = true;
            return result;
        } catch (TimeoutException timeout) {
            throw new IOException("Analysis Services request timed out.");
        } catch (ExecutionException failure) {
            throw new IOException("Analysis Services request failed.");
        } finally {
            if (!success) call.cancel(true);
            release(key, slot, success);
        }
    }

    private boolean approved(String server) {
        if (server == null || server.indexOf(';') >= 0) return false;
        if (destinations.contains(server)) {
            if (!server.matches("(?i)^((powerbi|asazure)://).+")) return true;
        }
        if (!destinations.contains(server)) return false;
        try {
            var uri = URI.create(server);
            if ("asazure".equalsIgnoreCase(uri.getScheme())) {
                return uri.getHost() != null && uri.getPort() == -1 && uri.getRawUserInfo() == null
                        && uri.getRawQuery() == null && uri.getRawFragment() == null;
            }
            return "powerbi".equalsIgnoreCase(uri.getScheme()) && "api.powerbi.com".equalsIgnoreCase(uri.getHost())
                    && uri.getPort() == -1 && uri.getRawUserInfo() == null && uri.getRawQuery() == null
                    && uri.getRawFragment() == null && uri.getRawPath().matches("/v1\\.0/myorg/[^/]+");
        } catch (IllegalArgumentException invalid) {
            return false;
        }
    }

    private synchronized Slot borrow(Key key, Instant expires) throws IOException {
        prune();
        Slot slot = pool.get(key);
        if (slot == null) {
            if (pool.size() >= MAX_WORKERS) throw new IOException("Analysis Services connection limit reached.");
            slot = new Slot(factory.start(), expires);
            pool.put(key, slot);
        }
        if (slot.busy) throw new IOException("Analysis Services connection is busy.");
        slot.busy = true;
        return slot;
    }

    private synchronized void release(Key key, Slot slot, boolean keep) {
        if (pool.get(key) != slot) return;
        if (!keep) {
            pool.remove(key);
            slot.worker.stop();
        } else {
            slot.lastUsed = Instant.now();
            slot.busy = false;
        }
    }

    @Scheduled(fixedDelay = 30000)
    synchronized void prune() {
        Instant now = Instant.now();
        pool.values().removeIf(slot -> {
            boolean expired = !now.isBefore(slot.expires) || !slot.worker.alive()
                    || (!slot.busy && !now.isBefore(slot.lastUsed.plusSeconds(120)));
            if (expired) slot.worker.stop();
            return expired;
        });
    }

    public synchronized void logout(Owner owner) {
        pool.entrySet().removeIf(entry -> {
            boolean matches = entry.getKey().owner().equals(owner);
            if (matches) entry.getValue().worker.stop();
            return matches;
        });
    }

    @PreDestroy
    synchronized void close() {
        pool.values().forEach(slot -> slot.worker.stop());
        pool.clear();
        io.shutdownNow();
    }

    private static String digest(String token) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(token.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    private static final class ProcessWorker implements Worker {
        private final ObjectMapper mapper;
        private final Process process;
        private final BufferedReader output;
        private final BufferedWriter input;
        private long sequence;

        ProcessWorker(ObjectMapper mapper, String executable, Path script) throws IOException {
            this.mapper = mapper;
            process = new ProcessBuilder(executable, "-NoProfile", "-NonInteractive", "-File", script.toString())
                    .redirectError(ProcessBuilder.Redirect.DISCARD).start();
            output = new BufferedReader(new InputStreamReader(process.getInputStream(), StandardCharsets.UTF_8));
            input = new BufferedWriter(new OutputStreamWriter(process.getOutputStream(), StandardCharsets.UTF_8));
        }

        @Override
        public boolean alive() { return process.isAlive(); }

        @Override
        public JsonNode exchange(Command command, String server, String token, Instant expires) throws IOException {
            long id = ++sequence;
            byte[] payload = mapper.writeValueAsBytes(Map.of("id", id, "action", command.action(), "server", server,
                    "catalog", command.catalog(), "token", token, "expires", expires.toString(),
                    "query", command.query(), "maxRows", command.maxRows()));
            input.write(Base64.getEncoder().encodeToString(payload));
            input.newLine();
            input.flush();
            for (int lines = 0; lines < 32; lines++) {
                var line = new StringBuilder();
                int c;
                while ((c = output.read()) != -1 && c != '\n') {
                    if (line.length() >= MAX_LINE) throw new IOException("Analysis Services response exceeds its limit.");
                    line.append((char) c);
                }
                if (c == -1 && line.isEmpty()) throw new IOException("Analysis Services worker disconnected.");
                String reply = line.toString().strip();
                if (!reply.startsWith("{")) continue;
                JsonNode envelope = mapper.readTree(reply);
                if (envelope.path("id").asLong(-1) != id || !envelope.path("ok").asBoolean())
                    throw new IOException("Analysis Services worker rejected the request.");
                return envelope.path("data");
            }
            throw new IOException("Analysis Services worker did not return a response.");
        }

        @Override
        public void stop() { process.destroyForcibly(); }
    }
}
