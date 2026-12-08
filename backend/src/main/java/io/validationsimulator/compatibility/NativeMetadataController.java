package io.validationsimulator.compatibility;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.TreeSet;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

@RestController
public class NativeMetadataController {
    private static final String JS_WHITESPACE = "[\\p{Zs}\\u0009-\\u000D\\u2028\\u2029\\uFEFF]";
    private final LegacySettings settings;
    private final ObjectMapper mapper;

    NativeMetadataController(LegacySettings settings, ObjectMapper mapper) {
        this.settings = settings;
        this.mapper = mapper;
    }

    @PostMapping("/api/aliases")
    void saveAliases(HttpServletRequest request, HttpServletResponse response) throws IOException {
        var groups = cleanAliases(body(request, settings, mapper).path("groups"));
        try {
            var directory = Files.createDirectories(settings.configDirectory());
            var temporary = Files.createTempFile(directory, "aliases-", ".tmp");
            try {
                mapper.writeValue(temporary.toFile(), groups);
                Files.move(temporary, directory.resolve("aliases.json"),
                        StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
            } finally {
                Files.deleteIfExists(temporary);
            }
        } catch (IOException failure) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Could not save name matches.", failure);
        }
        LegacyResponse.write(mapper, response, 200, Map.of("aliases", groups));
    }

    @PostMapping({"/api/notebooks/inventory", "/api/pipelines/inventory"})
    void compareInventory(HttpServletRequest request, HttpServletResponse response) throws IOException {
        JsonNode body = body(request, settings, mapper);
        var left = inventory(body.path("A"));
        var right = inventory(body.path("B"));
        var names = new TreeSet<>(left.keySet());
        names.addAll(right.keySet());
        var records = mapper.createArrayNode();
        var summary = mapper.createObjectNode().put("totalA", body.path("A").size())
                .put("totalB", body.path("B").size());
        for (String status : List.of("present", "missingA", "missingB", "ambiguous")) {
            summary.put(status, 0);
        }
        for (String name : names) {
            var a = left.getOrDefault(name, List.of());
            var b = right.getOrDefault(name, List.of());
            String status = a.size() > 1 || b.size() > 1 ? "ambiguous"
                    : a.isEmpty() ? "missingA" : b.isEmpty() ? "missingB" : "present";
            var record = records.addObject().put("name", name);
            record.putObject("choices").setAll(Map.of("A", mapper.valueToTree(a), "B", mapper.valueToTree(b)));
            record.set("A", a.size() == 1 ? a.getFirst() : mapper.nullNode());
            record.set("B", b.size() == 1 ? b.getFirst() : mapper.nullNode());
            record.put("status", status);
            summary.put(status, summary.path(status).intValue() + 1);
        }
        LegacyResponse.write(mapper, response, 200, Map.of("records", records, "summary", summary));
    }

    public static JsonNode body(HttpServletRequest request, LegacySettings settings, ObjectMapper mapper) throws IOException {
        return parseBody(readBody(request, settings), mapper);
    }

    public static byte[] readBody(HttpServletRequest request, LegacySettings settings) throws IOException {
        int limit = settings.maxBodyBytes();
        if (request.getContentLengthLong() > limit) {
            throw new ResponseStatusException(HttpStatus.PAYLOAD_TOO_LARGE, "Request too large.");
        }
        byte[] bytes = request.getInputStream().readNBytes(limit + 1);
        if (bytes.length > limit) {
            throw new ResponseStatusException(HttpStatus.PAYLOAD_TOO_LARGE, "Request too large.");
        }
        return bytes;
    }

    public static JsonNode parseBody(byte[] bytes, ObjectMapper mapper) throws IOException {
        if (bytes.length == 0) {
            return mapper.createObjectNode();
        }
        try {
            return mapper.reader().with(DeserializationFeature.FAIL_ON_TRAILING_TOKENS).readTree(bytes);
        } catch (JsonProcessingException failure) {
            throw bad("Invalid JSON body.");
        }
    }

    static List<List<String>> cleanAliases(JsonNode groups) {
        if (!groups.isArray()) throw bad("Name matches must be a list of groups.");
        if (groups.size() > 2000) throw bad("At most 2000 name-match groups are supported.");
        List<LinkedHashMap<String, String>> merged = new ArrayList<>();
        for (int i = 0; i < groups.size(); i++) {
            String label = "Group " + (i + 1);
            JsonNode group = groups.get(i);
            if (!group.isArray()) throw bad(label + " must be a list of names.");
            var names = new LinkedHashMap<String, String>();
            for (JsonNode raw : group) {
                if (!raw.isTextual()) throw bad(label + " contains a name that is not text.");
                String name = raw.textValue().replaceAll(JS_WHITESPACE + "+", " ").replaceAll("^ | $", "");
                if (name.isEmpty()) continue;
                if (name.length() > 200) throw bad("A name in group " + (i + 1) + " is longer than 200 characters.");
                String key = name.toLowerCase(Locale.ROOT).replaceAll("[^a-z0-9]", "");
                if (key.isEmpty()) throw bad("“" + name + "” has no letters or digits to match on.");
                names.putIfAbsent(key, name);
            }
            if (names.size() < 2) throw bad(label + " needs at least two different names.");
            if (names.size() > 30) throw bad(label + " has more than 30 names.");
            var overlaps = merged.stream().filter(prior -> prior.keySet().stream().anyMatch(names::containsKey)).toList();
            if (overlaps.isEmpty()) {
                merged.add(names);
                continue;
            }
            var first = overlaps.getFirst();
            for (var other : overlaps.subList(1, overlaps.size())) {
                other.forEach(first::putIfAbsent);
                merged.remove(other);
            }
            names.forEach(first::putIfAbsent);
            if (first.size() > 30) throw bad("Merged group \"" + first.firstEntry().getValue() + "\" has more than 30 names.");
        }
        return merged.stream().map(group -> List.copyOf(group.values())).toList();
    }

    private static Map<String, List<JsonNode>> inventory(JsonNode items) {
        if (!items.isArray() || items.size() > 10000) {
            throw new ResponseStatusException(HttpStatus.INTERNAL_SERVER_ERROR, "Compare at most 10,000 notebooks per side.");
        }
        var indexed = new LinkedHashMap<String, List<JsonNode>>();
        for (JsonNode item : items) {
            var name = item.path("name");
            if (!name.isTextual() || name.textValue().isEmpty()) {
                throw new ResponseStatusException(HttpStatus.INTERNAL_SERVER_ERROR, "Each notebook needs a name.");
            }
            String path = name.textValue();
            String basename = path.substring(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1);
            indexed.computeIfAbsent(basename, ignored -> new ArrayList<>()).add(item);
        }
        return indexed;
    }

    private static ResponseStatusException bad(String message) {
        return new ResponseStatusException(HttpStatus.BAD_REQUEST, message);
    }
}
