package io.validationsimulator.compatibility;

import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

import java.io.IOException;
import java.util.Locale;
import java.util.concurrent.TimeUnit;

import static java.nio.charset.StandardCharsets.UTF_8;

@RestController
@Profile("local")
class NativePrerequisites {
    private static final String SCRIPT = "$ErrorActionPreference = 'SilentlyContinue'; "
            + "$r = [ordered]@{ powershell = $PSVersionTable.PSVersion.ToString(); azAccounts = [bool](Get-Module -ListAvailable Az.Accounts); "
            + "azCli = [bool](Get-Command az); sqlServer = [bool](Get-Module -ListAvailable SqlServer) }; $r | ConvertTo-Json -Compress";
    private final ObjectMapper mapper;
    private final LegacySettings settings;
    private final LegacyUpstream upstream;
    private final String executable;

    NativePrerequisites(ObjectMapper mapper, LegacySettings settings, LegacyUpstream upstream,
                        @Value("${POWERSHELL_EXECUTABLE:}") String executable) {
        this.mapper = mapper;
        this.settings = settings;
        this.upstream = upstream;
        this.executable = executable.isBlank()
                ? (System.getProperty("os.name").toLowerCase(Locale.ROOT).startsWith("windows") ? "powershell.exe" : "pwsh")
                : executable;
    }

    @PostMapping("/api/prereqs")
    void scan(HttpServletRequest request, HttpServletResponse response) throws IOException {
        NativeMetadataController.body(request, settings, mapper);
        var result = mapper.createObjectNode().put("node", upstream.nodeVersion(request.getLocalPort()))
                .put("powershell", "").put("azAccounts", false).put("azCli", false).put("sqlServer", false);
        Process process;
        try {
            process = new ProcessBuilder(executable, "-NoProfile", "-NonInteractive", "-Command", SCRIPT)
                    .redirectError(ProcessBuilder.Redirect.DISCARD).start();
        } catch (IOException missing) {
            LegacyResponse.write(mapper, response, 200, result);
            return;
        }
        try {
            if (!process.waitFor(60, TimeUnit.SECONDS)) {
                throw new ResponseStatusException(HttpStatus.INTERNAL_SERVER_ERROR, "The setup check took longer than 60 seconds.");
            }
            try (var output = process.getInputStream()) {
                var lines = new String(output.readNBytes(65536), UTF_8).lines().map(String::strip)
                        .filter(line -> line.startsWith("{")).toList();
                if (lines.isEmpty()) throw new ResponseStatusException(HttpStatus.INTERNAL_SERVER_ERROR, "The scan returned no result.");
                var scan = mapper.readTree(lines.getLast());
                result.put("powershell", scan.path("powershell").isTextual() ? scan.path("powershell").textValue() : "");
                for (String key : java.util.List.of("azAccounts", "azCli", "sqlServer"))
                    result.put(key, scan.path(key).isBoolean() && scan.path(key).booleanValue());
            }
        } catch (InterruptedException cancelled) {
            Thread.currentThread().interrupt();
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "The setup check was interrupted.");
        } finally {
            if (process.isAlive()) process.destroyForcibly();
        }
        LegacyResponse.write(mapper, response, 200, result);
    }
}
