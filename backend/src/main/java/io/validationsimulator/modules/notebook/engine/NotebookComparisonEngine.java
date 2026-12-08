package io.validationsimulator.modules.notebook.engine;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.core.io.JsonEOFException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import io.validationsimulator.common.exception.ModuleValidationException;

import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.HashSet;
import java.util.Locale;
import java.util.UUID;
import java.util.regex.Pattern;
import io.validationsimulator.compatibility.LegacySequenceDiff;
import org.springframework.stereotype.Component;

import static java.nio.charset.StandardCharsets.UTF_8;

@Component
public class NotebookComparisonEngine {
    private static final int MAX_TEXT = 2 * 1024 * 1024;
    private static final Set<String> TYPES = Set.of("code", "markdown", "raw");
    private static final Pattern LINE = Pattern.compile("[^\\n]*\\n|[^\\n]+$");
    private static final Pattern FILE = Pattern.compile("(?i)\\.(ipynb|py)$");
    private static final Pattern FABRIC_CELL = Pattern.compile("^# CELL \\*+", Pattern.MULTILINE);
    private static final Pattern FABRIC_META = Pattern.compile("^# META ([^\\r\\n]*)", Pattern.MULTILINE);
    private final ObjectMapper mapper;

    record Cell(int number, String type, String text) {}
    record CellKey(String type, String text) {}
    record Line(int number, String text, String change) {}

    public NotebookComparisonEngine(ObjectMapper mapper) {
        this.mapper = mapper;
    }

    public ObjectNode importFiles(JsonNode files) {
        if (!files.isArray() || files.isEmpty() || files.size() > 10)
            throw new ModuleValidationException(400, "Upload between 1 and 10 notebook files per batch.");
        var result = mapper.createObjectNode();
        var items = result.putArray("items");
        var documents = result.putArray("documents");
        for (var file : files) {
            String name = file.path("name").textValue();
            if (name == null || !FILE.matcher(name).find())
                throw new ModuleValidationException(400, "Upload .ipynb or .py notebook files.");
            String filename = name.substring(Math.max(name.lastIndexOf('/'), name.lastIndexOf('\\')) + 1);
            String format = filename.substring(filename.lastIndexOf('.')).toLowerCase(Locale.ROOT);
            ObjectNode document;
            try {
                document = parseDocument(file.path("text").textValue(), format);
                document.set("cells", mapper.valueToTree(cells(document)));
            } catch (ModuleValidationException failure) {
                throw new ModuleValidationException(400, filename + ": " + failure.getMessage());
            }
            String id = UUID.randomUUID().toString();
            items.addObject().put("id", id).put("name", FILE.matcher(filename).replaceFirst(""))
                    .put("folder", "Offline uploads").put("path", filename).put("format", format);
            documents.addObject().put("id", id).set("document", document);
        }
        return result;
    }

    ObjectNode parseDocument(String text, String format) {
        if (text == null || text.getBytes(UTF_8).length > MAX_TEXT)
            throw invalid("Notebook content must be text and no larger than 2 MB.");
        boolean python = ".py".equals(format);
        JsonNode definition = python ? mapper.nullNode() : parseJson(text);
        JsonNode metadata = definition.path("metadata");
        if (python && text.startsWith("# Fabric notebook source")) {
            var markers = FABRIC_CELL.matcher(text);
            String header = markers.find() ? text.substring(0, markers.start()) : text;
            var lines = FABRIC_META.matcher(header).results().map(match -> match.group(1)).toList();
            if (!lines.isEmpty()) metadata = parseJson(String.join("\n", lines));
        }
        JsonNode source;
        if (python) {
            var array = mapper.createArrayNode();
            array.addObject().put("cell_type", "code").put("source", text);
            source = array;
        } else {
            source = definition.path("cells");
        }
        if (!source.isArray()) throw invalid("Notebook must contain a cells array.");
        var result = mapper.createObjectNode();
        var cells = result.putArray("cells");
        var formatted = new ArrayList<String>();
        for (JsonNode cell : source) {
            int number = cells.size() + 1;
            String type = cell.path("cell_type").asText("");
            if (!TYPES.contains(type)) throw invalid("Unsupported cell type in cell " + number + ".");
            JsonNode value = cell.path("source");
            String line = value.textValue();
            if (value.isArray()) {
                var joined = new StringBuilder();
                for (JsonNode part : value) {
                    if (!part.isTextual()) throw invalid("Cell " + number + " has no valid source text.");
                    joined.append(part.textValue());
                }
                line = joined.toString();
            }
            if (line == null) throw invalid("Cell " + number + " has no valid source text.");
            line = line.replace("\r\n", "\n");
            cells.addObject().put("number", number).put("type", type).put("text", line);
            formatted.add("# --- Cell " + number + " (" + type + ") ---\n" + line);
        }
        result.set("lakehouses", metadataReferences(metadata.path("dependencies").path("lakehouse")));
        return result.put("text", python ? cells.get(0).path("text").textValue() : String.join("\n\n", formatted));
    }

    private JsonNode parseJson(String text) {
        try {
            return mapper.reader().with(DeserializationFeature.FAIL_ON_TRAILING_TOKENS).readTree(text);
        } catch (JsonEOFException failure) {
            throw invalid("Unexpected end of JSON input");
        } catch (IOException failure) {
            throw invalid("Invalid notebook JSON definition.");
        }
    }

    private ArrayNode metadataReferences(JsonNode dependency) {
        var refs = mapper.createArrayNode();
        var seen = new HashSet<String>();
        JsonNode defaultId = dependency.path("default_lakehouse");
        if (truthy(defaultId)) {
            var ref = refs.addObject().put("isDefault", true);
            ref.set("id", defaultId);
            ref.set("name", optionalText(dependency.path("default_lakehouse_name")));
            ref.set("workspaceId", optionalText(dependency.path("default_lakehouse_workspace_id")));
            seen.add(defaultId.textValue());
        }
        JsonNode known = dependency.path("known_lakehouses");
        if (!known.isMissingNode() && !known.isArray()) throw invalid("Notebook known_lakehouses metadata must be an array.");
        for (JsonNode entry : known) {
            String id = entry.path("id").textValue();
            if (id == null || id.isEmpty()) throw invalid("Notebook lakehouse metadata needs an ID.");
            if (!seen.add(id)) continue;
            var ref = refs.addObject().put("id", id).put("isDefault", false);
            ref.set("name", optionalText(entry.path("name")));
            ref.set("workspaceId", optionalText(entry.path("workspaceId")));
        }
        return lakehouses(refs);
    }

    private JsonNode optionalText(JsonNode value) {
        return truthy(value) ? value : mapper.getNodeFactory().textNode("");
    }

    public ObjectNode compareDocuments(JsonNode a, JsonNode b) {
        var left = cells(a);
        var right = cells(b);
        var leftKeys = left.stream().map(cell -> new CellKey(cell.type(), cell.text())).toList();
        var rightKeys = right.stream().map(cell -> new CellKey(cell.type(), cell.text())).toList();
        var changes = align(leftKeys, rightKeys, "Notebook cell changes are too complex to align.");
        var result = mapper.createObjectNode();
        var aligned = result.putArray("cells");
        int ai = 0;
        int bi = 0;
        int pendingA = 0;
        int pendingB = 0;
        for (var change : changes) {
            switch (change.kind()) {
                case REMOVED -> pendingA += change.count();
                case ADDED -> pendingB += change.count();
                case SAME -> {
                    appendCells(aligned, left, ai, pendingA, right, bi, pendingB);
                    ai += pendingA;
                    bi += pendingB;
                    pendingA = pendingB = 0;
                    for (int i = 0; i < change.count(); i++) aligned.add(cellDiff(left.get(ai++), right.get(bi++)));
                }
            }
        }
        appendCells(aligned, left, ai, pendingA, right, bi, pendingB);
        int changed = 0;
        int added = 0;
        int removed = 0;
        for (var cell : aligned) {
            if (!"identical".equals(cell.path("status").asText())) changed++;
            added += cell.path("added").asInt();
            removed += cell.path("removed").asInt();
        }
        result.put("status", a.isNull() ? "missingA" : b.isNull() ? "missingB" : changed == 0 ? "identical" : "changed");
        result.put("changedCells", changed).put("removed", removed).put("added", added);
        if (truthy(a.path("lakehouses")) || truthy(b.path("lakehouses"))) {
            var references = result.putObject("lakehouses");
            references.set("A", lakehouses(a.path("lakehouses")));
            references.set("B", lakehouses(b.path("lakehouses")));
        }
        return result;
    }

    private static boolean truthy(JsonNode node) {
        if (node.isNull() || node.isMissingNode()) return false;
        if (node.isBoolean()) return node.booleanValue();
        if (node.isNumber()) return node.doubleValue() != 0;
        return !node.isTextual() || !node.textValue().isEmpty();
    }

    private void appendCells(ArrayNode result, List<Cell> left, int ai, int ac, List<Cell> right, int bi, int bc) {
        for (int i = 0; i < Math.max(ac, bc); i++) {
            result.add(cellDiff(i < ac ? left.get(ai + i) : null, i < bc ? right.get(bi + i) : null));
        }
    }

    private ObjectNode cellDiff(Cell a, Cell b) {
        if (Thread.currentThread().isInterrupted()) throw new java.util.concurrent.CancellationException();
        var diff = lineDiff(a == null ? "" : a.text(), b == null ? "" : b.text());
        diff.set("sourceCell", mapper.valueToTree(a));
        diff.set("targetCell", mapper.valueToTree(b));
        return diff.put("status", a == null ? "missingA" : b == null ? "missingB"
                : a.type().equals(b.type()) && diff.path("identical").asBoolean() ? "identical" : "changed");
    }

    public JsonNode durableInput(JsonNode value) {
        if (value.isNull()) return mapper.nullNode();
        return mapper.createObjectNode().set("cells", mapper.valueToTree(cells(value)));
    }

    public ObjectNode lineDiff(String a, String b) {
        if (a == null || b == null || a.getBytes(UTF_8).length + b.getBytes(UTF_8).length > 2 * MAX_TEXT)
            throw invalid("Compare at most 4 MB of combined notebook source.");
        var left = LINE.matcher(a).results().map(java.util.regex.MatchResult::group).toList();
        var right = LINE.matcher(b).results().map(java.util.regex.MatchResult::group).toList();
        var changes = align(left, right, "Changes are too large for an inline diff. Compare smaller definitions.");
        var result = mapper.createObjectNode();
        var sidesA = result.putArray("A");
        var sidesB = result.putArray("B");
        var rows = result.putArray("rows");
        int ai = 0;
        int bi = 0;
        int added = 0;
        int removed = 0;
        List<Line> pendingA = new ArrayList<>();
        List<Line> pendingB = new ArrayList<>();
        for (var change : changes) {
            if (change.kind() == LegacySequenceDiff.Kind.SAME) flush(rows, pendingA, pendingB);
            for (int i = 0; i < change.count(); i++) {
                switch (change.kind()) {
                    case SAME -> {
                        var l = new Line(ai + 1, left.get(ai++), "");
                        var r = new Line(bi + 1, right.get(bi++), "");
                        sidesA.add(mapper.valueToTree(l));
                        sidesB.add(mapper.valueToTree(r));
                        addRow(rows, l, r);
                    }
                    case ADDED -> {
                        var line = new Line(bi + 1, right.get(bi++), "added");
                        sidesB.add(mapper.valueToTree(line));
                        pendingB.add(line);
                        added++;
                    }
                    case REMOVED -> {
                        var line = new Line(ai + 1, left.get(ai++), "removed");
                        sidesA.add(mapper.valueToTree(line));
                        pendingA.add(line);
                        removed++;
                    }
                }
            }
        }
        flush(rows, pendingA, pendingB);
        return result.put("identical", a.equals(b)).put("removed", removed).put("added", added);
    }

    private void flush(ArrayNode rows, List<Line> left, List<Line> right) {
        for (int i = 0; i < Math.max(left.size(), right.size()); i++)
            addRow(rows, i < left.size() ? left.get(i) : null, i < right.size() ? right.get(i) : null);
        left.clear();
        right.clear();
    }

    private void addRow(ArrayNode rows, Line left, Line right) {
        var row = rows.addObject();
        row.set("A", mapper.valueToTree(left));
        row.set("B", mapper.valueToTree(right));
    }

    private List<Cell> cells(JsonNode doc) {
        if (doc.isNull()) return List.of();
        JsonNode input = doc.path("cells");
        if (!input.isArray() || input.size() > 10000) throw invalid("Definition must contain at most 10,000 cells.");
        var cells = new ArrayList<Cell>();
        int size = 0;
        for (JsonNode cell : input) {
            String type = cell.path("type").asText("");
            String text = cell.path("text").textValue();
            if (!TYPES.contains(type) || text == null) throw invalid("Each cell needs a valid type and source text.");
            size += text.getBytes(UTF_8).length;
            if (size > MAX_TEXT) throw invalid("Notebook source exceeds 2 MB.");
            cells.add(new Cell(cells.size() + 1, type, text.replace("\r\n", "\n")));
        }
        return cells;
    }

    private ArrayNode lakehouses(JsonNode refs) {
        var result = mapper.createArrayNode();
        if (refs.isMissingNode()) return result;
        if (!refs.isArray()) throw invalid("Notebook lakehouse references must be an array.");
        for (JsonNode ref : refs) {
            String id = ref.path("id").textValue();
            if (id == null || id.isEmpty() || List.of("name", "workspaceId", "nameError").stream()
                    .anyMatch(key -> ref.has(key) && !ref.path(key).isTextual())) {
                throw invalid("Each notebook lakehouse needs a valid ID and text metadata.");
            }
            var entry = result.addObject().put("id", id).put("name", ref.path("name").asText(""))
                    .put("workspaceId", ref.path("workspaceId").asText(""))
                    .put("isDefault", ref.path("isDefault").isBoolean() && ref.path("isDefault").asBoolean());
            if (!ref.path("nameError").asText("").isEmpty()) entry.put("nameError", ref.path("nameError").asText());
        }
        return result;
    }

    private static <T> List<LegacySequenceDiff.Change> align(List<T> left, List<T> right, String error) {
        try {
            return LegacySequenceDiff.align(left, right, error);
        } catch (IllegalArgumentException failure) {
            throw invalid(failure.getMessage());
        }
    }

    private static ModuleValidationException invalid(String error) {
        return new ModuleValidationException(500, error);
    }
}
