package io.validationsimulator.modules.pivot.engine;

import com.fasterxml.jackson.databind.JsonNode;

import java.text.Collator;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Comparator;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.function.Function;

/** Seeded local data and aggregation for both existing demo models. */
public final class DemoModels {
    private static final List<List<String>> MONTHS = List.of(
            List.of("FY27 Jul", "July, 2026"), List.of("FY27 Aug", "August, 2026"),
            List.of("FY27 Sep", "September, 2026"), List.of("FY27 Oct", "October, 2026"));
    private static final List<String> GEOS = List.of("UK & Ireland", "France", "Germany");
    private static final List<List<String>> SEGMENTS = List.of(List.of("SMB", "SMB", "SME&C - SMB"),
            List.of("SME&C-C", "Corporate", "SME&C - Corporate"), List.of("Enterprise", "Enterprise", "Enterprise"));
    private static final List<List<String>> PARTNERS = List.of(List.of("Arrow Electronics HQ", "Channel Managed", "Yes"),
            List.of("Ingram Micro Inc", "Channel Managed", "Yes"), List.of("TD SYNNEX", "Channel Managed", "Yes"),
            List.of("Crayon Group", "Channel Managed", "Yes"), List.of("Softcat Ltd", "Direct Managed", "No"),
            List.of("Bechtle AG", "Direct Managed", "No"));
    private static final List<Row> ROWS = seed();
    private static final Map<String, Model> MODELS = modelDefinitions();

    private record Row(List<String> month, String geo, List<String> segment, List<String> partner, double actual, Double target) {}
    private record Model(String catalog, List<Row> rows, Map<String, Map<String, Function<Row, String>>> tables,
                         String measureTable, Map<String, Function<Row, Double>> measures) {}
    private record Group(List<String> keys, Double[] sums) {}
    private record ValueFilter(List<Function<Row, String>> fields, Set<List<String>> allowed) {}
    public record QueryResult(List<Map<String, String>> columns, List<List<Object>> rows, boolean truncated) {}

    private DemoModels() {}

    public static List<String> catalogs(String server) {
        return List.of(model(server).catalog());
    }

    public static Map<String, Object> schema(String server) {
        var model = model(server);
        return Map.of("cube", "Model",
                "tables", model.tables().entrySet().stream().map(t -> Map.of("name", t.getKey(), "columns", t.getValue().keySet())).toList(),
                "measures", model.measures().keySet().stream().map(m -> Map.of("name", m, "table", model.measureTable(), "folder", "")).toList());
    }

    public static Map<String, Object> values(String server, JsonNode request) {
        var model = model(server);
        var getter = field(model, request);
        var search = request.path("search");
        String term = DaxGenerator.truthy(search) ? DaxGenerator.string(search).toLowerCase(Locale.ROOT) : "";
        double requested = DaxGenerator.number(request.path("limit"));
        double limit = Math.clamp(Double.isNaN(requested) || requested == 0 ? 500 : requested, 1, 5000);
        var sorted = model.rows().stream().map(getter).distinct()
                .filter(value -> value.toLowerCase(Locale.ROOT).contains(term))
                .sorted(Collator.getInstance(Locale.US)).toList();
        return Map.of("type", "string", "values", sorted.subList(0, Math.min((int) limit, sorted.size())),
                "truncated", sorted.size() > limit);
    }

    public static QueryResult pivot(String server, JsonNode spec) {
        var model = model(server);
        var rows = model.rows();
        for (JsonNode filter : DaxGenerator.entries(spec.path("filters"))) {
            if (DaxGenerator.truthy(filter.path("matchNone"))) {
                rows = List.of();
                break;
            }
            var values = filter.path("values");
            if (values.isEmpty()) continue;
            var get = field(model, filter);
            var allowed = new HashSet<>(DaxGenerator.entries(values).stream().map(DaxGenerator::string).toList());
            boolean exclude = DaxGenerator.truthy(filter.path("exclude"));
            rows = rows.stream().filter(row -> allowed.contains(get.apply(row)) != exclude).toList();
        }
        var rules = DaxGenerator.entries(spec.path("pivotFilters"));
        rules.forEach(DaxGenerator::validate);
        for (var rule : rules) {
            if (rows.isEmpty()) break;
            var fields = DaxGenerator.entries(rule.path("fields")).stream().map(f -> field(model, f)).toList();
            var mappings = DaxGenerator.valueMap(rule.path("valueMap"));
            rows = rows.stream().filter(row -> {
                String label = String.join(" | ", key(fields, row).stream()
                        .map(value -> value == null || value.isEmpty() ? "(blank)" : DaxGenerator.spaces(value)).toList());
                String normalized = norm(label);
                if (mappings.containsKey(normalized)) normalized = DaxGenerator.normalize(mappings.get(normalized));
                return labelMatches(normalized, rule);
            }).toList();
        }
        var valueFilters = new ArrayList<ValueFilter>();
        // Each rule scores the same pre-aggregation rows before the selected key sets intersect.
        for (var rule : rules) {
            var value = rule.path("value");
            if (!DaxGenerator.truthy(value)) continue;
            var fields = DaxGenerator.entries(rule.path("fields")).stream().map(f -> field(model, f)).toList();
            var measure = measure(model, value);
            var sums = new LinkedHashMap<List<String>, Double>();
            for (Row row : rows) {
                Double amount = measure.apply(row);
                if (amount != null) sums.merge(key(fields, row), amount, Double::sum);
            }
            valueFilters.add(new ValueFilter(fields, allowed(sums, value)));
        }
        rows = rows.stream().filter(row -> valueFilters.stream().allMatch(filter ->
                filter.allowed().contains(key(filter.fields(), row)))).toList();
        var names = new ArrayList<>(DaxGenerator.entries(spec.path("rows")));
        names.addAll(DaxGenerator.entries(spec.path("cols")));
        var fields = names.stream().map(f -> field(model, f)).toList();
        var measures = DaxGenerator.entries(spec.path("values")).stream().map(value -> measure(model, value)).toList();
        var groups = new LinkedHashMap<List<String>, Group>();
        for (Row row : rows) {
            var keys = key(fields, row);
            var group = groups.computeIfAbsent(keys, k -> new Group(k, new Double[measures.size()]));
            for (int i = 0; i < measures.size(); i++) {
                Double amount = measures.get(i).apply(row);
                if (amount != null) group.sums()[i] = (group.sums()[i] == null ? 0 : group.sums()[i]) + amount;
            }
        }
        var columns = new ArrayList<Map<String, String>>();
        for (var field : names) columns.add(Map.of("name", DaxGenerator.string(field.path("table")) + "["
                + DaxGenerator.string(field.path("column")) + "]", "type", "String"));
        for (int i = 0; i < measures.size(); i++) columns.add(Map.of("name", "V" + (i + 1), "type", "Double"));
        var collator = Collator.getInstance(Locale.US);
        var output = groups.values().stream().filter(group -> Arrays.stream(group.sums()).anyMatch(v -> v != null))
                .sorted((a, b) -> {
                    for (int i = 0; i < a.keys().size(); i++) {
                        int compared = collator.compare(a.keys().get(i), b.keys().get(i));
                        if (compared != 0) return compared;
                    }
                    return 0;
                }).<List<Object>>map(group -> {
                    var flattened = new ArrayList<Object>(group.keys());
                    flattened.addAll(Arrays.asList(group.sums()));
                    return flattened;
                }).toList();
        return new QueryResult(columns, output, false);
    }

    private static Set<List<String>> allowed(Map<List<String>, Double> sums, JsonNode rule) {
        String op = DaxGenerator.string(rule.path("op"));
        var eligible = sums.entrySet().stream().filter(entry -> Double.isFinite(entry.getValue())).toList();
        var keys = new HashSet<List<String>>();
        double first = rule.path("first").doubleValue(), second = rule.path("second").doubleValue();
        if (DaxGenerator.top(op) && eligible.size() > first) {
            Comparator<Map.Entry<List<String>, Double>> order = Map.Entry.comparingByValue();
            if (op.equals("top")) order = order.reversed();
            double limit = eligible.stream().sorted(order).toList().get((int) first - 1).getValue();
            for (var group : eligible) {
                if (op.equals("top") ? group.getValue() >= limit : group.getValue() <= limit) keys.add(group.getKey());
            }
        } else {
            for (var group : eligible) {
                double amount = group.getValue();
                if (DaxGenerator.top(op) || ordered(op, Double.compare(amount, first), Double.compare(amount, second)))
                    keys.add(group.getKey());
            }
        }
        return keys;
    }

    private static boolean labelMatches(String label, JsonNode rule) {
        var members = rule.path("members");
        if (DaxGenerator.present(members) && DaxGenerator.entries(members).stream().map(DaxGenerator::normalize).noneMatch(label::equals))
            return false;
        if (DaxGenerator.entries(rule.path("excluded")).stream().map(DaxGenerator::normalize).anyMatch(label::equals)) return false;
        var filter = rule.path("label");
        if (!DaxGenerator.truthy(filter)) return true;
        String first = DaxGenerator.normalize(filter.path("first")), second = DaxGenerator.normalize(filter.path("second"));
        String op = DaxGenerator.string(filter.path("op"));
        return switch (op) {
            case "contains" -> label.contains(first);
            case "notContains" -> !label.contains(first);
            case "starts" -> label.startsWith(first);
            case "ends" -> label.endsWith(first);
            default -> ordered(op, label.compareTo(first), label.compareTo(second));
        };
    }

    private static boolean ordered(String op, int first, int second) {
        return switch (op) {
            case "eq" -> first == 0;
            case "ne" -> first != 0;
            case "gt" -> first > 0;
            case "ge" -> first >= 0;
            case "lt" -> first < 0;
            case "le" -> first <= 0;
            case "between" -> first >= 0 && second <= 0;
            case "notBetween" -> first < 0 || second > 0;
            default -> throw new IllegalArgumentException("Unsupported filter operator \"" + op + "\".");
        };
    }

    private static String norm(String value) {
        return DaxGenerator.normalize(com.fasterxml.jackson.databind.node.TextNode.valueOf(value));
    }

    private static List<String> key(List<Function<Row, String>> fields, Row row) {
        return fields.stream().map(get -> get.apply(row)).toList();
    }

    private static Model model(String server) {
        Model model = MODELS.get(server);
        if (model == null) throw new IllegalArgumentException("Unknown demo server \"" + server + "\".");
        return model;
    }

    private static Function<Row, String> field(Model model, JsonNode selector) {
        String table = DaxGenerator.string(selector.path("table")), column = DaxGenerator.string(selector.path("column"));
        var getter = model.tables().getOrDefault(table, Map.of()).get(column);
        if (getter == null) throw new IllegalArgumentException("Column " + table + "[" + column + "] not found in demo model.");
        return getter;
    }

    private static Function<Row, Double> measure(Model model, JsonNode selector) {
        String name = DaxGenerator.string(selector.path("measure"));
        var measure = model.measures().get(name);
        if (measure == null) throw new IllegalArgumentException("Measure [" + name + "] not found in demo model.");
        return measure;
    }

    private static Map<String, Model> modelDefinitions() {
        var a = new LinkedHashMap<String, Map<String, Function<Row, String>>>();
        a.put("Date", Map.of("Fiscal Month Short", row -> row.month().get(0)));
        a.put("Field", Map.of("Field Accountability Unit", row -> row.geo() + " - " + row.segment().get(0)));
        a.put("Segment", Map.of("Custom Summary Sub Segment", row -> row.segment().get(1)));
        var partnerA = new LinkedHashMap<String, Function<Row, String>>();
        partnerA.put("PartnerOne Name", row -> row.partner().get(0));
        partnerA.put("Custom Partner Segment", row -> row.partner().get(1));
        partnerA.put("Is CSP", row -> row.partner().get(2));
        a.put("Partner", partnerA);
        var aMeasures = new LinkedHashMap<String, Function<Row, Double>>();
        aMeasures.put("ACR", Row::actual);
        aMeasures.put("ACR Plan", row -> row.actual() * 1.1);
        var b = new LinkedHashMap<String, Map<String, Function<Row, String>>>();
        b.put("Date", Map.of("Fiscal Month", row -> row.month().get(1)));
        b.put("Geography - Field Geography", Map.of("Field Geography Area", Row::geo));
        b.put("Segment", Map.of("Field Super Summary Segment", row -> row.segment().get(2)));
        b.put("Reporting PartnerOne", Map.of("PartnerOne Name", row -> row.partner().get(0)));
        var partnerB = new LinkedHashMap<String, Function<Row, String>>();
        partnerB.put("Custom Partner Segment", row -> row.partner().get(1));
        partnerB.put("Partner Attribution Type", row -> row.partner().get(2).equals("Yes") ? "CSP Tier 1" : "Direct");
        partnerB.put("PAL Admin Type", row -> row.partner().get(2).equals("Yes") ? "Contributor" : "Owner");
        b.put("Partner", partnerB);
        var bMeasures = new LinkedHashMap<String, Function<Row, Double>>();
        bMeasures.put("Azure Consumed Revenue Actual", Row::target);
        bMeasures.put("Azure Consumed Revenue Budget", row -> row.target() == null ? null : row.target() * 1.1);
        return Map.of("demo:ours", new Model("PAF Reporting (demo)", ROWS, a, "Reporting Measures", aMeasures),
                "demo:gpshub", new Model("GPSHUB (demo)", ROWS.stream().filter(row -> row.target() != null).toList(), b, "Measures", bMeasures));
    }

    private static List<Row> seed() {
        var random = new DemoRandom();
        var rows = new ArrayList<Row>();
        for (var month : MONTHS) for (String geo : GEOS) for (var segment : SEGMENTS) {
            for (int i = 0; i < PARTNERS.size(); i++) {
                if (random.next() < 0.12) continue;
                double actual = Math.round((20000 + random.next() * 480000) * (1 + i * 0.15) * 1000) / 1000d;
                double u = random.next();
                Double target;
                if (u < 0.03) target = null;
                else if (u < 0.73) target = actual;
                else target = actual * (1 + (random.next() - 0.5) * (u < 0.95 ? 0.012 : 0.08));
                rows.add(new Row(month, geo, segment, PARTNERS.get(i), actual, target));
            }
        }
        return List.copyOf(rows);
    }

    private static final class DemoRandom {
        private long state = 42;
        private double next() {
            state = (state * 1664525 + 1013904223) & 0xffffffffL;
            return state / 4294967296d;
        }
    }
}
