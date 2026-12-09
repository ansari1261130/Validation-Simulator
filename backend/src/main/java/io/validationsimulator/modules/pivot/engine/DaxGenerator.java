package io.validationsimulator.modules.pivot.engine;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.TextNode;

import java.math.BigDecimal;
import java.math.BigInteger;
import java.math.MathContext;
import java.math.RoundingMode;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;
import java.util.stream.StreamSupport;

/** The DAX construction and pivot rule validation used by the legacy Pivot API. */
public final class DaxGenerator {
    private static final Map<String, String> OPS = Map.of("eq", "=", "ne", "<>", "gt", ">", "ge", ">=", "lt", "<", "le", "<=");
    private static final Set<String> LABELS = Set.of("eq", "ne", "contains", "notContains", "starts", "ends", "gt", "ge", "lt", "le", "between", "notBetween");
    private static final Set<String> VALUES = Set.of("eq", "ne", "gt", "ge", "lt", "le", "between", "notBetween", "top", "bottom");
    private static final Pattern SPACE = Pattern.compile("[\\t\\n\\r\\f\\x0B\\p{Zs}\\u2028\\u2029\\uFEFF]+");
    private static final Pattern DATE = Pattern.compile("^(\\d{4})-(\\d{2})-(\\d{2})(?:[T ](\\d{2}):(\\d{2}):(\\d{2}))?");
    private static final Pattern DECIMAL = Pattern.compile("[+-]?(?:[0-9]+(?:\\.[0-9]*)?|\\.[0-9]+)(?:[eE][+-]?[0-9]+)?");

    private DaxGenerator() {}

    public static String pivot(JsonNode spec) {
        var group = new ArrayList<>(entries(spec.path("rows")));
        group.addAll(entries(spec.path("cols")));
        var seen = new HashSet<String>();
        for (var item : group) {
            String key = (string(item.path("table")) + '\0' + string(item.path("column"))).toLowerCase(Locale.ROOT);
            if (!seen.add(key)) throw error("Field " + string(item.path("table")) + "[" + string(item.path("column"))
                    + "] is used more than once in rows/columns.");
        }
        var measures = entries(spec.path("values"));
        if (measures.isEmpty()) throw error("Add at least one value (measure).");
        var filters = entries(spec.path("filters"));
        var rules = entries(spec.path("pivotFilters"));
        var context = new ArrayList<String>();
        boolean keep = !rules.isEmpty() || filters.stream().anyMatch(filter -> truthy(filter.path("exclude")));
        for (var filter : filters) {
            var values = filter.path("values");
            if (!truthy(values) || values.isEmpty() && !truthy(filter.path("matchNone"))) continue;
            String ref = column(filter);
            String members = "{" + String.join(", ", entries(values).stream()
                    .map(value -> literal(value, string(filter.path("type")))).toList()) + "}";
            String expression = truthy(filter.path("exclude")) ? "FILTER(ALL(" + ref + "), NOT (" + ref + " IN " + members + "))"
                    : "TREATAS(" + members + ", " + ref + ")";
            context.add(keep ? keep(expression) : expression);
        }
        for (var rule : rules) {
            validate(rule);
            if (present(rule.path("members")) || !rule.path("excluded").isEmpty() || truthy(rule.path("label")))
                context.add(keep(dimension(rule)));
        }
        var definitions = new ArrayList<String>();
        var parts = new ArrayList<>(group.stream().map(DaxGenerator::column).toList());
        parts.addAll(context);
        int i = 0;
        for (var rule : rules) {
            var value = rule.path("value");
            if (!truthy(value)) continue;
            String candidates = "__PivotCandidates" + i;
            String selected = "__PivotSelected" + i++;
            var refs = entries(rule.path("fields")).stream().map(DaxGenerator::column).toList();
            var args = new ArrayList<>(refs);
            args.addAll(context);
            args.add("\"__PivotValue\"");
            args.add(measure(value.path("measure")));
            definitions.add("VAR " + candidates + " = SUMMARIZECOLUMNS(" + String.join(", ", args) + ")");
            String values = "FILTER(" + candidates + ", NOT ISBLANK([__PivotValue]))";
            String operation = string(value.path("op"));
            String source = top(operation) ? "TOPN(" + string(value.path("first")) + ", " + values
                    + ", [__PivotValue], " + (operation.equals("top") ? "DESC" : "ASC") + ")"
                    : "FILTER(" + values + ", " + predicate("[__PivotValue]", value, false) + ")";
            definitions.add("VAR " + selected + " = " + source);
            var keys = new ArrayList<String>();
            for (int key = 0; key < refs.size(); key++) keys.add("\"K" + key + "\", " + refs.get(key));
            parts.add(keep("TREATAS(SELECTCOLUMNS(" + selected + ", " + String.join(", ", keys) + "), "
                    + String.join(", ", refs) + ")"));
        }
        for (int j = 0; j < measures.size(); j++) parts.add("\"V" + (j + 1) + "\", " + measure(measures.get(j).path("measure")));
        return "EVALUATE\n" + (definitions.isEmpty() ? "" : String.join("\n", definitions) + "\nRETURN\n")
                + "SUMMARIZECOLUMNS(\n  " + String.join(",\n  ", parts) + "\n)"
                + (group.isEmpty() ? "" : "\nORDER BY " + String.join(", ", group.stream().map(DaxGenerator::column).toList()));
    }

    public static String values(JsonNode table, JsonNode column, JsonNode search, double limit) {
        if (table.isTextual() && column.isTextual()) {
            return values(table.textValue(), column.textValue(), search, limit);
        }
        String ref = column(table, column);
        String values = "VALUES(" + ref + ")";
        if (truthy(search)) values = "FILTER(" + values + ", CONTAINSSTRING(" + ref + " & \"\", " + literal(search, "string") + "))";
        return "EVALUATE\nTOPN(" + numberText(limit + 1) + ", " + values + ", " + ref + ", ASC)\nORDER BY " + ref;
    }

    public static String values(String table, String column, JsonNode search, double limit) {
        String ref = "'" + table.replace("'", "''") + "'" + "[" + column.replace("]", "]]") + "]";
        String values = "VALUES(" + ref + ")";
        if (truthy(search)) values = "FILTER(" + values + ", CONTAINSSTRING(" + ref + " & \"\", " + literal(search, "string") + "))";
        return "EVALUATE\nTOPN(" + numberText(limit + 1) + ", " + values + ", " + ref + ", ASC)\nORDER BY " + ref;
    }

    private static String dimension(JsonNode rule) {
        var refs = entries(rule.path("fields")).stream().map(DaxGenerator::column).toList();
        String raw = String.join(" & \" | \" & ", refs.stream().map(ref -> "IF(ISBLANK(" + ref + ") || " + ref
                + " & \"\" = \"\", \"(blank)\", LOWER(TRIM(" + ref + " & \"\")))").toList());
        var mappings = new ArrayList<String>();
        valueMap(rule.path("valueMap")).forEach((key, value) -> {
            mappings.add(quoted(key));
            mappings.add(quoted(normalize(value)));
        });
        String expression = "(" + (mappings.isEmpty() ? raw : "SWITCH(" + raw + ", " + String.join(", ", mappings)
                + ", " + raw + ")") + ")";
        var conditions = new ArrayList<String>();
        var members = rule.path("members");
        if (present(members)) conditions.add(members.isEmpty() ? "FALSE()" : expression + " IN {" + normalizedMembers(members) + "}");
        var excluded = rule.path("excluded");
        if (!excluded.isEmpty()) conditions.add("NOT (" + expression + " IN {" + normalizedMembers(excluded) + "})");
        if (truthy(rule.path("label"))) conditions.add(predicate(expression, rule.path("label"), true));
        var tables = refs.stream().map(ref -> "ALL(" + ref + ")").toList();
        String source = tables.size() == 1 ? tables.getFirst() : "CROSSJOIN(" + String.join(", ", tables) + ")";
        return "FILTER(" + source + ", " + String.join(" && ", conditions) + ")";
    }

    private static String normalizedMembers(JsonNode members) {
        return String.join(", ", entries(members).stream().map(DaxGenerator::normalize).map(DaxGenerator::quoted).toList());
    }

    private static String predicate(String ref, JsonNode rule, boolean label) {
        String op = string(rule.path("op"));
        String a = label ? quoted(normalize(rule.path("first"))) : literal(rule.path("first"), "number");
        String b = label ? quoted(normalize(rule.path("second"))) : literal(rule.path("second"), "number");
        if (OPS.containsKey(op)) return ref + " " + OPS.get(op) + " " + a;
        String search = quoted(normalize(rule.path("first")).replace("~", "~~").replace("*", "~*").replace("?", "~?"));
        return switch (op) {
            case "between" -> "(" + ref + " >= " + a + " && " + ref + " <= " + b + ")";
            case "notBetween" -> "(" + ref + " < " + a + " || " + ref + " > " + b + ")";
            case "starts" -> "LEFT(" + ref + ", LEN(" + a + ")) = " + a;
            case "ends" -> "RIGHT(" + ref + ", LEN(" + a + ")) = " + a;
            case "contains", "notContains" -> (op.equals("notContains") ? "NOT " : "") + "CONTAINSSTRING(" + ref + ", " + search + ")";
            default -> throw error("Unsupported filter operator \"" + op + "\".");
        };
    }

    static void validate(JsonNode rule) {
        var fields = rule.path("fields");
        if (!fields.isArray() || fields.isEmpty() || entries(fields).stream().anyMatch(field ->
                !text(field.path("table")) || !text(field.path("column")))) throw error("Choose a valid pivot field.");
        valueMap(rule.path("valueMap"));
        validateMembers(rule.path("members"), "Invalid pivot member selection.");
        validateMembers(rule.path("excluded"), "Invalid excluded pivot members.");
        var label = rule.path("label");
        if (truthy(label)) {
            var first = label.path("first");
            var second = label.path("second");
            var op = string(label.path("op"));
            if (!LABELS.contains(op) || !first.isTextual() || normalize(first).isEmpty()
                    || range(op) && (!second.isTextual() || normalize(second).isEmpty() || normalize(first).compareTo(normalize(second)) > 0))
                throw error("Enter a label, and a valid lower-to-upper range when using Between/Not between.");
        }
        var value = rule.path("value");
        if (truthy(value)) {
            var op = string(value.path("op"));
            if (!VALUES.contains(op) || !text(value.path("measure"))) throw error("Choose a measure and valid value-filter operator.");
            var first = value.path("first");
            var second = value.path("second");
            double a = first.doubleValue(), b = second.doubleValue();
            if (!first.isNumber() || !Double.isFinite(a)) throw error("Enter a finite numeric value.");
            if (top(op) && (a < 1 || a != Math.rint(a) || a > 9_007_199_254_740_991d))
                throw error("Top/Bottom N must be a positive whole number.");
            if (range(op) && (!second.isNumber() || !Double.isFinite(b) || a > b))
                throw error("Enter a valid range with the lower bound first.");
        }
    }

    private static void validateMembers(JsonNode value, String message) {
        if (present(value) && (!value.isArray() || entries(value).stream().anyMatch(member -> !member.isTextual())))
            throw error(message);
    }

    static Map<String, JsonNode> valueMap(JsonNode input) {
        var values = new LinkedHashMap<String, JsonNode>();
        var keys = new ArrayList<String>();
        input.fieldNames().forEachRemaining(keys::add);
        keys.sort(java.util.Comparator.comparingLong(DaxGenerator::objectIndex));
        for (String key : keys) {
            var value = input.get(key);
            String normalized = normalize(TextNode.valueOf(key));
            String replacement = normalize(value);
            if (normalized.isEmpty() || replacement.isEmpty())
                throw error("Value map entries need both a B value and an A value. Use (blank) for blank members.");
            if (values.containsKey(normalized) && !normalize(values.get(normalized)).equals(replacement))
                throw error("Conflicting value mappings for \"" + key + "\".");
            values.put(normalized, value);
        }
        return values;
    }

    private static long objectIndex(String key) {
        if (!key.matches("0|[1-9][0-9]{0,9}")) return Long.MAX_VALUE;
        long n = Long.parseLong(key);
        return n < 4_294_967_295L ? n : Long.MAX_VALUE;
    }

    static String literal(JsonNode value, String type) {
        if (!present(value)) return "BLANK()";
        return switch (type) {
            case "number" -> {
                var number = number(value);
                if (!Double.isFinite(number)) throw error("Invalid numeric filter value: " + string(value));
                yield numberText(number);
            }
            case "boolean" -> "true".equalsIgnoreCase(string(value)) ? "TRUE()" : "FALSE()";
            case "date" -> {
                var matcher = DATE.matcher(string(value));
                if (!matcher.find()) throw error("Invalid date filter value: " + string(value));
                String date = "DATE(" + Integer.parseInt(matcher.group(1)) + ", " + Integer.parseInt(matcher.group(2))
                        + ", " + Integer.parseInt(matcher.group(3)) + ")";
                if (matcher.group(4) == null) yield date;
                int hour = Integer.parseInt(matcher.group(4)), min = Integer.parseInt(matcher.group(5)), sec = Integer.parseInt(matcher.group(6));
                yield hour + min + sec == 0 ? date : date + " + TIME(" + hour + ", " + min + ", " + sec + ")";
            }
            default -> quoted(string(value));
        };
    }

    static double number(JsonNode value) {
        if (value.isNumber()) return value.doubleValue();
        if (value.isNull()) return 0;
        if (value.isBoolean()) return value.booleanValue() ? 1 : 0;
        String text = spaces(string(value));
        if (text.isEmpty()) return 0;
        try {
            if (text.matches("(?i)0[xob].+")) {
                int radix = switch (Character.toLowerCase(text.charAt(1))) { case 'x' -> 16; case 'o' -> 8; default -> 2; };
                return new BigInteger(text.substring(2), radix).doubleValue();
            }
            if (text.equals("Infinity") || text.equals("+Infinity")) return Double.POSITIVE_INFINITY;
            if (text.equals("-Infinity")) return Double.NEGATIVE_INFINITY;
            return DECIMAL.matcher(text).matches() ? Double.parseDouble(text) : Double.NaN;
        } catch (NumberFormatException invalid) {
            return Double.NaN;
        }
    }

    static String numberText(double value) {
        if (value == 0) return "0";
        if (!Double.isFinite(value)) return Double.toString(value);
        var exact = new BigDecimal(value);
        BigDecimal decimal = BigDecimal.valueOf(value);
        for (int n = 1; n <= 17; n++) {
            var candidate = exact.round(new MathContext(n, RoundingMode.HALF_EVEN));
            if (candidate.doubleValue() == value) {
                decimal = candidate.stripTrailingZeros();
                break;
            }
        }
        if (Math.abs(value) >= 1e-6 && Math.abs(value) < 1e21) return decimal.toPlainString();
        return decimal.toString().replace('E', 'e');
    }

    static boolean range(String op) { return op.equals("between") || op.equals("notBetween"); }
    static boolean top(String op) { return op.equals("top") || op.equals("bottom"); }
    static boolean present(JsonNode node) { return !node.isMissingNode() && !node.isNull(); }
    private static boolean text(JsonNode node) { return node.isTextual() && !node.textValue().isEmpty(); }
    static List<JsonNode> entries(JsonNode node) { return StreamSupport.stream(node.spliterator(), false).toList(); }

    public static boolean truthy(JsonNode value) {
        if (!present(value)) return false;
        if (value.isBoolean()) return value.booleanValue();
        if (value.isNumber()) return value.doubleValue() != 0 && !Double.isNaN(value.doubleValue());
        return !value.isTextual() || !value.textValue().isEmpty();
    }

    static String string(JsonNode node) {
        if (node.isMissingNode()) return "undefined";
        if (node.isNumber()) return numberText(node.doubleValue());
        if (node.isObject()) return "[object Object]";
        if (node.isArray()) return String.join(",", entries(node).stream().map(value -> present(value) ? string(value) : "").toList());
        return node.asText();
    }

    static String spaces(String text) { return SPACE.matcher(text).replaceAll(" ").trim(); }
    static String normalize(JsonNode node) {
        return spaces(present(node) ? string(node) : "").replaceAll(" *\\| *", " | ").toLowerCase(Locale.ROOT);
    }
    private static String column(JsonNode field) { return column(field.path("table"), field.path("column")); }
    private static String column(JsonNode table, JsonNode column) {
        return "'" + string(table).replace("'", "''") + "'" + measure(column);
    }
    private static String measure(JsonNode node) { return "[" + string(node).replace("]", "]]") + "]"; }
    private static String quoted(String value) { return "\"" + value.replace("\"", "\"\"") + "\""; }
    private static String keep(String filter) { return "KEEPFILTERS(" + filter + ")"; }
    private static IllegalArgumentException error(String message) { return new IllegalArgumentException(message); }
}
