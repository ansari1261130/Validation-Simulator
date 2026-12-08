package io.validationsimulator.compatibility;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.MissingNode;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

import static java.nio.charset.StandardCharsets.UTF_8;

/** OOXML serialization of the legacy report's sheet and cell descriptors. */
public final class LegacyXlsx {
    private static final String XML = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>";
    private static final String SHEET_NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
    private static final String OFFICE_REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
    private static final String RELATIONS = "<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">";
    private static final String CONTENT = "application/vnd.openxmlformats-officedocument.spreadsheetml.";
    private static final Map<String, String> FILLS = Map.ofEntries(
            Map.entry("hdr", "1F4E78FFFFFF"), Map.entry("sub", "DDEBF71F3864"), Map.entry("a", "DDEBF71F3864"),
            Map.entry("b", "FFF2CC7F6000"), Map.entry("ok", "C6EFCE006100"), Map.entry("warn", "FFEB9C9C5700"),
            Map.entry("fail", "FFC7CE9C0006"), Map.entry("miss", "D9D9D9404040"),
            Map.entry("modelA", "FFC000000000"), Map.entry("modelB", "E4A1DD000000"),
            Map.entry("filter", "C0E6F5000000"), Map.entry("pivotHead", "C0E6F5000000"), Map.entry("diffHead", "FFFF00000000"));
    private static final Map<String, Integer> FORMATS = Map.of("general", 0, "int", 3, "num", 4, "pct", 10, "text", 49,
            "dollar", 164, "dollarK", 165, "dollarM", 166, "dollarB", 167);

    private LegacyXlsx() {}

    public static byte[] write(JsonNode sheets) throws IOException {
        var styles = new Styles();
        var used = new HashSet<String>();
        var book = new StringBuilder(XML + "<workbook xmlns=\"" + SHEET_NS + "\" xmlns:r=\"" + OFFICE_REL + "\"><sheets>");
        var rels = new StringBuilder(XML + RELATIONS);
        var types = new StringBuilder(XML + "<Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\">"
                + "<Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/>"
                + "<Default Extension=\"xml\" ContentType=\"application/xml\"/>");
        override(types, "xl/workbook.xml", "sheet.main");
        override(types, "xl/styles.xml", "styles");
        var bytes = new ByteArrayOutputStream();
        try (var zip = new ZipOutputStream(bytes, UTF_8)) {
            for (int index = 0; index < sheets.size(); index++) {
                var sheet = sheets.get(index);
                int id = index + 1;
                String part = "worksheets/sheet" + id + ".xml";
                String name = sheetName(text(sheet.path("name"), "Sheet"), used);
                book.append("<sheet name=\"").append(xml(name)).append("\" sheetId=\"").append(id)
                        .append("\" r:id=\"rId").append(id).append("\"/>");
                relation(rels, id, "worksheet", part);
                override(types, "xl/" + part, "worksheet");
                entry(zip, "xl/" + part, worksheet(sheet, styles));
            }
            relation(rels, sheets.size() + 1, "styles", "styles.xml");
            var root = new StringBuilder(XML + RELATIONS);
            relation(root, 1, "officeDocument", "xl/workbook.xml");
            entry(zip, "_rels/.rels", root.append("</Relationships>").toString());
            entry(zip, "[Content_Types].xml", types.append("</Types>").toString());
            entry(zip, "xl/workbook.xml", book.append("</sheets></workbook>").toString());
            entry(zip, "xl/_rels/workbook.xml.rels", rels.append("</Relationships>").toString());
            entry(zip, "xl/styles.xml", styles.toXml());
        }
        return bytes.toByteArray();
    }

    private static String worksheet(JsonNode sheet, Styles styles) {
        var output = new StringBuilder(XML + "<worksheet xmlns=\"" + SHEET_NS + "\"><sheetViews><sheetView workbookViewId=\"0\"");
        if (truthy(sheet.path("hideGrid"))) attribute(output, "showGridLines", "0");
        output.append('>');
        int x = sheet.path("freeze").path("col").asInt(), y = sheet.path("freeze").path("row").asInt();
        if (x != 0 || y != 0) {
            String pane = y == 0 ? "topRight" : x == 0 ? "bottomLeft" : "bottomRight";
            output.append("<pane");
            if (x != 0) attribute(output, "xSplit", Integer.toString(x));
            if (y != 0) attribute(output, "ySplit", Integer.toString(y));
            attribute(output, "topLeftCell", column(x) + (y + 1));
            attribute(output, "activePane", pane);
            output.append(" state=\"frozen\"/><selection pane=\"").append(pane).append("\"/>");
        }
        output.append("</sheetView></sheetViews><sheetFormatPr defaultRowHeight=\"15\"/>");
        var widths = sheet.path("widths");
        if (widths.isArray() && !widths.isEmpty()) {
            output.append("<cols>");
            for (int i = 0; i < widths.size(); i++) {
                output.append("<col min=\"").append(i + 1).append("\" max=\"").append(i + 1).append('"');
                attribute(output, "width", string(widths.get(i)));
                output.append(" customWidth=\"1\"/>");
            }
            output.append("</cols>");
        }
        output.append("<sheetData>");
        JsonNode cells = sheet.path("cells");
        for (int r = 0; r < cells.size(); r++) {
            var row = cells.path(r);
            if (row.isEmpty()) continue;
            var data = new StringBuilder();
            for (int c = 0; c < row.size(); c++) writeCell(data, row.path(c), column(c) + (r + 1), styles);
            var height = sheet.path("rowHeights").path(r);
            if (!height.isMissingNode() && (!height.isNumber() || !Double.isFinite(height.doubleValue())
                    || height.doubleValue() <= 0 || height.doubleValue() > 409))
                throw invalid("Excel row heights must be between 0 and 409 points.");
            if (data.isEmpty()) continue;
            output.append("<row r=\"").append(r + 1).append('"');
            if (!height.isMissingNode()) {
                attribute(output, "ht", string(height));
                attribute(output, "customHeight", "1");
            }
            output.append('>').append(data).append("</row>");
        }
        output.append("</sheetData>");
        if (truthy(sheet.path("autofilter"))) {
            output.append("<autoFilter");
            attribute(output, "ref", string(sheet.path("autofilter")));
            output.append("/>");
        }
        var merges = sheet.path("merges");
        if (merges.isArray() && !merges.isEmpty()) {
            output.append("<mergeCells count=\"").append(merges.size()).append("\">");
            for (var m : merges) {
                output.append("<mergeCell ref=\"").append(column(m.path(1).asInt())).append(m.path(0).asInt() + 1)
                        .append(':').append(column(m.path(3).asInt())).append(m.path(2).asInt() + 1).append("\"/>");
            }
            output.append("</mergeCells>");
        }
        return output.append("</worksheet>").toString();
    }

    private static void writeCell(StringBuilder output, JsonNode raw, String address, Styles styles) {
        if (raw.isNull() || raw.isMissingNode() || raw.isTextual() && raw.textValue().isEmpty()) return;
        JsonNode cell = raw.isContainerNode() ? raw : MissingNode.getInstance();
        JsonNode value = cell.isMissingNode() ? raw : cell.path("v");
        int style = styles.index(cell);
        String start = "<c r=\"" + address + "\"" + (style == 0 ? "" : " s=\"" + style + "\"");
        if (truthy(cell.path("formula"))) {
            output.append(start).append(value.isNumber() ? ">" : " t=\"str\">").append("<f>")
                    .append(xml(string(cell.path("formula")))).append("</f><v>")
                    .append(xml(value.isNull() || value.isMissingNode() ? "" : string(value))).append("</v></c>");
        } else if (cell.path("runs").isArray() && !cell.path("runs").isEmpty()) {
            output.append(start).append(" t=\"inlineStr\"><is>");
            for (JsonNode run : cell.path("runs")) {
                String color = text(run.path("color"), "");
                if (!run.path("text").isTextual() || !color.isEmpty() && !color.matches("(?i)[0-9a-f]{6}"))
                    throw invalid("Invalid rich-text run.");
                output.append("<r>");
                if (!color.isEmpty()) output.append("<rPr><color rgb=\"FF").append(color).append("\"/></rPr>");
                output.append("<t xml:space=\"preserve\">").append(xml(run.path("text").textValue())).append("</t></r>");
            }
            output.append("</is></c>");
        } else if (value.isNumber() && Double.isFinite(value.doubleValue())) {
            output.append(start).append("><v>").append(string(value)).append("</v></c>");
        } else if (value.isBoolean()) {
            output.append(start).append(" t=\"b\"><v>").append(value.booleanValue() ? "1" : "0").append("</v></c>");
        } else if (!value.isNull() && !value.isMissingNode() && !value.isNumber()) {
            output.append(start).append(" t=\"inlineStr\"><is><t xml:space=\"preserve\">")
                    .append(xml(string(value))).append("</t></is></c>");
        } else if (style != 0 && (value.isNull() || value.isMissingNode())) {
            output.append(start).append("/>");
        }
    }

    private record Style(int numberFormat, String fill, boolean bold, String color, String size,
                         boolean border, String align, boolean wrap) {}
    private record Font(boolean bold, String color, String size) {}

    private static final class Styles {
        private final ArrayList<String> fonts = new ArrayList<>(java.util.List.of("<font><sz val=\"11\"/><name val=\"Calibri\"/></font>"));
        private final ArrayList<String> fills = new ArrayList<>(java.util.List.of("<fill><patternFill patternType=\"none\"/></fill>",
                "<fill><patternFill patternType=\"gray125\"/></fill>"));
        private final ArrayList<String> formats = new ArrayList<>(java.util.List.of("<xf numFmtId=\"0\" fontId=\"0\" fillId=\"0\" borderId=\"0\" xfId=\"0\"/>"));
        private final Map<Style, Integer> formatIds = new HashMap<>();
        private final Map<Font, Integer> fontIds = new HashMap<>();
        private final Map<String, Integer> fillIds = new HashMap<>();

        int index(JsonNode cell) {
            String format = text(cell.path("f"), "general");
            String role = text(cell.path("fill"), "");
            String palette = FILLS.getOrDefault(role, "");
            String fill = palette.isEmpty() ? "" : palette.substring(0, 6);
            String color = text(cell.path("color"), palette.isEmpty() ? "" : palette.substring(6));
            boolean bold = truthy(cell.path("b")) || role.equals("hdr");
            boolean border = !cell.path("border").isBoolean() || cell.path("border").booleanValue();
            border &= !fill.isEmpty() || truthy(cell.path("border"));
            String size = text(cell.path("size"), "11");
            String align = text(cell.path("align"), "");
            boolean wrap = truthy(cell.path("wrap"));
            if (format.equals("general") && role.isEmpty() && !bold && color.isEmpty() && size.equals("11")
                    && !border && align.isEmpty() && !wrap) return 0;
            return formatIds.computeIfAbsent(new Style(FORMATS.getOrDefault(format, 0), fill, bold, color,
                    size, border, align, wrap), this::create);
        }

        private int create(Style style) {
            int fontId = fontIds.computeIfAbsent(new Font(style.bold(), style.color(), style.size()), font -> {
                fonts.add("<font>" + (font.bold() ? "<b/>" : "") + "<sz val=\"" + xml(font.size()) + "\"/>"
                        + (font.color().isEmpty() ? "" : "<color rgb=\"FF" + xml(font.color()) + "\"/>")
                        + "<name val=\"Calibri\"/></font>");
                return fonts.size() - 1;
            });
            int fillId = style.fill().isEmpty() ? 0 : fillIds.computeIfAbsent(style.fill(), fill -> {
                fills.add("<fill><patternFill patternType=\"solid\"><fgColor rgb=\"FF" + fill
                        + "\"/><bgColor indexed=\"64\"/></patternFill></fill>");
                return fills.size() - 1;
            });
            var xf = new StringBuilder("<xf");
            attribute(xf, "numFmtId", Integer.toString(style.numberFormat()));
            attribute(xf, "fontId", Integer.toString(fontId));
            attribute(xf, "fillId", Integer.toString(fillId));
            attribute(xf, "borderId", style.border() ? "1" : "0");
            xf.append(" xfId=\"0\" applyFont=\"1\"");
            if (style.numberFormat() != 0) xf.append(" applyNumberFormat=\"1\"");
            if (fillId != 0) xf.append(" applyFill=\"1\"");
            if (style.border()) xf.append(" applyBorder=\"1\"");
            if (!style.align().isEmpty() || style.wrap()) {
                xf.append(" applyAlignment=\"1\"><alignment");
                if (!style.align().isEmpty()) attribute(xf, "horizontal", style.align());
                if (style.wrap()) attribute(xf, "wrapText", "1");
                xf.append(" vertical=\"top\"/></xf>");
            } else xf.append("/>");
            formats.add(xf.toString());
            return formats.size() - 1;
        }

        String toXml() {
            var output = new StringBuilder(XML + "<styleSheet xmlns=\"" + SHEET_NS + "\"><numFmts count=\"4\">");
            String[] scales = { "\"$\"#,##0;-\"$\"#,##0", "\"$\"0.0,\"K\";-\"$\"0.0,\"K\"",
                    "\"$\"0.0,,\"M\";-\"$\"0.0,,\"M\"", "\"$\"0.0,,,\"B\";-\"$\"0.0,,,\"B\"" };
            for (int i = 0; i < scales.length; i++) {
                output.append("<numFmt numFmtId=\"").append(164 + i).append('"');
                attribute(output, "formatCode", scales[i]);
                output.append("/>");
            }
            output.append("</numFmts>");
            collection(output, "fonts", fonts);
            collection(output, "fills", fills);
            output.append("<borders count=\"2\"><border><left/><right/><top/><bottom/><diagonal/></border><border>");
            for (String side : java.util.List.of("left", "right", "top", "bottom"))
                output.append('<').append(side).append(" style=\"thin\"><color rgb=\"FFBFBFBF\"/></").append(side).append('>');
            output.append("<diagonal/></border></borders><cellStyleXfs count=\"1\"><xf numFmtId=\"0\" fontId=\"0\" fillId=\"0\" borderId=\"0\"/></cellStyleXfs>");
            collection(output, "cellXfs", formats);
            return output.append("<cellStyles count=\"1\"><cellStyle name=\"Normal\" xfId=\"0\" builtinId=\"0\"/></cellStyles></styleSheet>").toString();
        }
    }

    private static void collection(StringBuilder xml, String name, java.util.List<String> entries) {
        xml.append('<').append(name).append(" count=\"").append(entries.size()).append("\">")
                .append(String.join("", entries)).append("</").append(name).append('>');
    }

    private static String sheetName(String text, Set<String> used) {
        String name = text.replaceAll("[\\[\\]:*?/\\\\]", " ").strip();
        String base = name.isEmpty() ? "Sheet" : name.substring(0, Math.min(31, name.length()));
        name = base;
        for (int suffix = 2; !used.add(name.toLowerCase(Locale.ROOT)); suffix++)
            name = base.substring(0, Math.min(28, base.length())) + " " + suffix;
        return name;
    }

    private static String column(int index) {
        var label = new StringBuilder();
        for (long n = index + 1L; n > 0; n = (n - 1) / 26) label.append((char) ('A' + (n - 1) % 26));
        return label.reverse().toString();
    }

    private static void relation(StringBuilder output, int id, String type, String target) {
        output.append("<Relationship Id=\"rId").append(id).append("\" Type=\"")
                .append(OFFICE_REL).append('/').append(type).append("\" Target=\"").append(target).append("\"/>");
    }

    private static void override(StringBuilder output, String part, String type) {
        output.append("<Override PartName=\"/").append(part).append("\" ContentType=\"")
                .append(CONTENT).append(type).append("+xml\"/>");
    }

    private static void entry(ZipOutputStream zip, String name, String xml) throws IOException {
        var entry = new ZipEntry(name);
        entry.setTimeLocal(LocalDateTime.of(2024, 1, 1, 0, 0));
        zip.putNextEntry(entry);
        zip.write(xml.getBytes(UTF_8));
        zip.closeEntry();
    }

    private static void attribute(StringBuilder output, String name, String value) {
        output.append(' ').append(name).append("=\"").append(xml(value)).append('"');
    }

    private static String xml(String value) {
        return value.replaceAll("[\\x00-\\x08\\x0B\\x0C\\x0E-\\x1F]", "").replace("&", "&amp;")
                .replace("<", "&lt;").replace(">", "&gt;").replace("\"", "&quot;");
    }

    private static boolean truthy(JsonNode value) {
        if (value.isNull() || value.isMissingNode()) return false;
        if (value.isBoolean()) return value.booleanValue();
        if (value.isNumber()) return value.doubleValue() != 0;
        return !value.isTextual() || !value.textValue().isEmpty();
    }

    public static String text(JsonNode value, String fallback) {
        return truthy(value) ? string(value) : fallback;
    }

    private static String string(JsonNode value) {
        if (value.isTextual()) return value.textValue();
        if (value.isNumber() && Double.isFinite(value.doubleValue())) {
            double number = value.doubleValue();
            var decimal = BigDecimal.valueOf(number).stripTrailingZeros();
            return number == 0 || Math.abs(number) >= 1e-6 && Math.abs(number) < 1e21
                    ? decimal.toPlainString() : decimal.toString().replace('E', 'e');
        }
        return value.isObject() ? "[object Object]" : value.asText();
    }

    private static ResponseStatusException invalid(String error) {
        return new ResponseStatusException(HttpStatus.INTERNAL_SERVER_ERROR, error);
    }
}
