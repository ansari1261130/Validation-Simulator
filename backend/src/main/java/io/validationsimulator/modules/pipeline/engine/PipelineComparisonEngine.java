package io.validationsimulator.modules.pipeline.engine;

import java.io.IOException;
import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeSet;
import java.util.regex.Pattern;

import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.core.io.JsonEOFException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import io.validationsimulator.common.exception.ModuleValidationException;

import static java.nio.charset.StandardCharsets.UTF_8;
import io.validationsimulator.modules.notebook.service.NotebookService;
import org.springframework.stereotype.Component;

@Component
public class PipelineComparisonEngine {
    private static final int MAX_DEFINITION_BYTES = 2 * 1024 * 1024;
    private static final List<String> BRANCHES =
            List.of("activities", "ifTrueActivities", "ifFalseActivities", "defaultActivities");
    private static final Pattern NOTEBOOK_TYPE = Pattern.compile("(notebook|sparkjob)$", Pattern.CASE_INSENSITIVE);
    private static final Pattern INDEX = Pattern.compile("0|[1-9][0-9]{0,9}");
    private static final Comparator<String> JSON_KEYS = Comparator.comparingLong(PipelineComparisonEngine::arrayIndex)
            .thenComparing(Comparator.naturalOrder());

    private final ObjectMapper mapper;
    private final NotebookService notebooks;

    public PipelineComparisonEngine(ObjectMapper mapper, NotebookService notebooks) {
        this.mapper = mapper;
        this.notebooks = notebooks;
    }

    private record Document(JsonNode activities, JsonNode notebook) {}
    private record Activities(Map<String, JsonNode> byPath, Map<String, JsonNode> notebooks) {}


    public ObjectNode compareDefinitions(JsonNode a, JsonNode b) {
        var left = parse(a);
        var right = parse(b);
        var result = notebooks.compareDocuments(left.notebook(), right.notebook());
        result.set("definitionStatus", result.path("status"));

        var activitiesA = activityInventory(left.activities());
        var activitiesB = activityInventory(right.activities());
        var notebookSummary = summary(activitiesA.notebooks(), activitiesB.notebooks(), false);
        var notebookRows = result.putArray("notebooks");
        for (String name : union(activitiesA.notebooks(), activitiesB.notebooks())) {
            String status = side(activitiesA.notebooks().get(name), activitiesB.notebooks().get(name), "identical");
            notebookRows.addObject().put("name", name).put("status", status);
            increment(notebookSummary, status);
        }
        String notebookStatus = side(a.isNull() ? null : a, b.isNull() ? null : b,
                notebookSummary.path("identical").intValue() == notebookRows.size() ? "identical" : "changed");
        result.set("notebookSummary", notebookSummary);
        result.put("notebookStatus", notebookStatus).put("status", notebookStatus);

        var activitySummary = summary(activitiesA.byPath(), activitiesB.byPath(), true);
        var activityRows = result.putArray("activities");
        for (String path : union(activitiesA.byPath(), activitiesB.byPath())) {
            JsonNode source = activitiesA.byPath().get(path);
            JsonNode target = activitiesB.byPath().get(path);
            var changes = mapper.createArrayNode();
            differences(source, target, "", changes);
            String status = side(source, target, changes.isEmpty() ? "identical" : "changed");
            var activity = activityRows.addObject().put("path", path)
                    .put("name", (source == null ? target : source).path("name").asText()).put("status", status);
            activity.set("sourceType", type(source));
            activity.set("targetType", type(target));
            activity.set("differences", changes);
            increment(activitySummary, status);
        }
        result.set("activitySummary", activitySummary);
        return result.put("activityStatus", side(a.isNull() ? null : a, b.isNull() ? null : b,
                activitySummary.path("identical").intValue() == activityRows.size() ? "identical" : "changed"));
    }

    private Document parse(JsonNode document) {
        if (document.isNull()) return new Document(null, mapper.nullNode());
        String text = document.path("text").textValue();
        if (text == null || text.getBytes(UTF_8).length > MAX_DEFINITION_BYTES)
            throw invalid("Pipeline definition exceeds 2 MB.");
        try {
            JsonNode definition = normalize(mapper.reader().with(DeserializationFeature.FAIL_ON_TRAILING_TOKENS).readTree(text));
            var activities = definition.path("properties").path("activities");
            if (!activities.isArray()) throw invalid("Pipeline definition must contain properties.activities.");
            var pretty = new StringBuilder();
            write(definition, pretty, 0);
            var notebook = mapper.createObjectNode();
            notebook.putArray("cells").addObject().put("number", 1).put("type", "code").put("text", pretty.toString());
            return new Document(activities, notebook);
        } catch (JsonEOFException failure) {
            throw invalid("Unexpected end of JSON input");
        } catch (IOException failure) {
            throw invalid("Invalid pipeline JSON definition.");
        }
    }

    private Activities activityInventory(JsonNode activities) {
        var byPath = new LinkedHashMap<String, JsonNode>();
        var namedNotebooks = new LinkedHashMap<String, JsonNode>();
        if (activities != null) visit(activities, "/activities", byPath, namedNotebooks);
        return new Activities(byPath, namedNotebooks);
    }

    private void visit(JsonNode activities, String scope, Map<String, JsonNode> byPath, Map<String, JsonNode> namedNotebooks) {
        if (!activities.isArray()) throw invalid("Pipeline activity collection " + scope + " must be an array.");
        var names = new HashSet<String>();
        for (JsonNode activity : activities) {
            String name = activity.path("name").textValue();
            if (activity.path("type").isTextual() && NOTEBOOK_TYPE.matcher(activity.path("type").textValue()).find()) {
                if (name == null || name.isBlank()) throw invalid("Notebook activities must have a non-empty name.");
                if (namedNotebooks.putIfAbsent(name, activity) != null)
                    throw invalid("Pipeline notebook activity name must be unique: " + name);
            }
            if (name == null || name.isBlank() || !names.add(name))
                throw invalid("Pipeline activities must have unique non-empty names within " + scope + ".");
            String path = scope + "/" + pointer(name);
            byPath.put(path, activity);
            JsonNode properties = activity.path("typeProperties");
            for (String branch : BRANCHES) {
                if (properties.has(branch)) visit(properties.path(branch), path + "/typeProperties/" + branch, byPath, namedNotebooks);
            }
            if (properties.has("cases")) {
                JsonNode cases = properties.path("cases");
                if (!cases.isArray()) throw invalid("Pipeline activity " + path + " cases must be an array.");
                for (int i = 0; i < cases.size(); i++) {
                    if (cases.get(i).has("activities"))
                        visit(cases.get(i).path("activities"), path + "/typeProperties/cases/" + i + "/activities", byPath, namedNotebooks);
                }
            }
        }
    }

    private void differences(JsonNode a, JsonNode b, String path, ArrayNode output) {
        if (java.util.Objects.equals(a, b)) return;
        if (a != null && b != null && a.isObject() && b.isObject()) {
            var keys = new TreeSet<String>();
            a.fieldNames().forEachRemaining(keys::add);
            b.fieldNames().forEachRemaining(keys::add);
            for (String key : keys) differences(a.get(key), b.get(key), path + "/" + pointer(key), output);
        } else {
            var entry = output.addObject().put("path", path.isEmpty() ? "/" : path)
                    .put("sourceExists", a != null).put("targetExists", b != null);
            if (a != null) entry.set("sourceValue", a);
            if (b != null) entry.set("targetValue", b);
        }
    }

    private JsonNode normalize(JsonNode value) {
        if (value.isNumber()) {
            double number = value.doubleValue();
            return Double.isFinite(number) ? mapper.getNodeFactory().numberNode(number == 0 ? 0 : number) : mapper.nullNode();
        }
        if (value.isArray()) {
            var result = mapper.createArrayNode();
            value.forEach(child -> result.add(normalize(child)));
            return result;
        }
        if (value.isObject()) {
            var result = mapper.createObjectNode();
            value.fields().forEachRemaining(field -> result.set(field.getKey(), normalize(field.getValue())));
            return result;
        }
        return value;
    }

    private void write(JsonNode node, StringBuilder output, int depth) throws IOException {
        if (node.isObject() || node.isArray()) {
            boolean object = node.isObject();
            output.append(object ? '{' : '[');
            var keys = new ArrayList<String>();
            if (object) {
                node.fieldNames().forEachRemaining(keys::add);
                keys.sort(JSON_KEYS);
            }
            for (int i = 0; i < node.size(); i++) {
                if (i > 0) output.append(',');
                output.append('\n').append("  ".repeat(depth + 1));
                if (object) output.append(mapper.writeValueAsString(keys.get(i))).append(": ");
                write(object ? node.get(keys.get(i)) : node.get(i), output, depth + 1);
            }
            if (!node.isEmpty()) output.append('\n').append("  ".repeat(depth));
            output.append(object ? '}' : ']');
        } else if (node.isNumber()) {
            double value = node.doubleValue();
            if (!Double.isFinite(value)) {
                output.append("null");
            } else {
                var decimal = BigDecimal.valueOf(value).stripTrailingZeros();
                double magnitude = Math.abs(value);
                if (value == 0 || magnitude >= 1e-6 && magnitude < 1e21) output.append(decimal.toPlainString());
                else output.append(decimal.toString().replace('E', 'e'));
            }
        } else {
            output.append(mapper.writeValueAsString(node));
        }
    }

    private static long arrayIndex(String key) {
        if (!INDEX.matcher(key).matches()) return Long.MAX_VALUE;
        long index = Long.parseLong(key);
        return index < 4_294_967_295L ? index : Long.MAX_VALUE;
    }

    private ObjectNode summary(Map<String, JsonNode> a, Map<String, JsonNode> b, boolean changed) {
        var result = mapper.createObjectNode().put("totalA", a.size()).put("totalB", b.size())
                .put("identical", 0).put("missingA", 0).put("missingB", 0);
        if (changed) result.put("changed", 0);
        return result;
    }

    private static TreeSet<String> union(Map<String, ?> a, Map<String, ?> b) {
        var names = new TreeSet<>(a.keySet());
        names.addAll(b.keySet());
        return names;
    }

    private static String side(JsonNode a, JsonNode b, String both) {
        return a == null ? "missingA" : b == null ? "missingB" : both;
    }

    private JsonNode type(JsonNode node) {
        JsonNode value = node == null ? mapper.nullNode() : node.path("type");
        if (value.isMissingNode() || value.isNull() || (value.isBoolean() && !value.booleanValue())
                || (value.isNumber() && value.doubleValue() == 0)) return mapper.getNodeFactory().textNode("");
        return value;
    }

    private static void increment(ObjectNode summary, String status) {
        summary.put(status, summary.path(status).asInt() + 1);
    }

    private static String pointer(String key) {
        return key.replace("~", "~0").replace("/", "~1");
    }

    private static ModuleValidationException invalid(String message) {
        return new ModuleValidationException(500, message);
    }
}
