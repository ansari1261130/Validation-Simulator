package io.validationsimulator.modules.filevalidation.parser;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.apache.poi.ss.usermodel.CellType;
import org.apache.poi.ss.usermodel.DateUtil;
import org.apache.poi.ss.usermodel.FormulaError;
import org.apache.poi.xssf.usermodel.XSSFCell;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import io.validationsimulator.common.exception.ModuleValidationException;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.math.BigDecimal;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.CodingErrorAction;
import java.time.Instant;
import java.time.format.DateTimeFormatterBuilder;
import java.util.ArrayList;
import java.util.Base64;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;

import static java.nio.charset.StandardCharsets.UTF_8;
import org.springframework.stereotype.Component;

@Component
public class CsvExcelParser {
    private static final int MAX_BYTES = 25 * 1024 * 1024;
    private static final int MAX_ROWS = 100_000;
    private static final int MAX_CELLS = 2_000_000;
    private static final Pattern BASE64 = Pattern.compile("[A-Za-z0-9+/]*={0,2}");
    private static final Pattern JS_BLANK = Pattern.compile("[\\p{Zs}\\u0009-\\u000D\\u2028\\u2029\\uFEFF]*");
    private static final java.time.format.DateTimeFormatter INSTANT = new DateTimeFormatterBuilder().appendInstant(3).toFormatter();
    public CsvExcelParser() {}

    record Dataset(String name, String sheet, List<String> columns, List<List<Object>> rows, List<Integer> rowNumbers) {}


    public Map<String, Object> load(JsonNode body) {
        String name = body.path("name").textValue();
        String content = body.path("content").textValue();
        if (name == null || content == null) throw invalid("Supply a file name and base64 content.");
        String lower = name.toLowerCase(Locale.ROOT);
        boolean csv = lower.endsWith(".csv");
        if (!csv && !lower.endsWith(".xlsx")) throw invalid("Choose a .csv or .xlsx file. Legacy .xls is not supported.");
        byte[] bytes = decode(content);
        String filename = name.substring(Math.max(name.lastIndexOf('/'), name.lastIndexOf('\\')) + 1);
        if (csv) {
            String delimiter = body.has("delimiter") ? body.path("delimiter").asText("") : ",";
            if (!Set.of(",", ";", "\t").contains(delimiter)) throw invalid("Unsupported CSV delimiter.");
            String text;
            try {
                text = UTF_8.newDecoder().onMalformedInput(CodingErrorAction.REPORT).decode(ByteBuffer.wrap(bytes)).toString();
            } catch (CharacterCodingException failure) {
                throw invalid("The encoded data was not valid for encoding utf-8");
            }
            return Map.of("sheets", List.of(dataset(parseCsv(text, delimiter.charAt(0)), filename, "CSV")));
        }
        return workbook(bytes, filename);
    }

    private static byte[] decode(String content) {
        if (content.length() > ((MAX_BYTES + 2L) / 3) * 4 || !BASE64.matcher(content).matches())
            throw invalid("Invalid or oversized file (maximum 25 MB).");
        int padding = content.indexOf('=');
        String payload = padding < 0 ? content : content.substring(0, padding);
        if (payload.length() % 4 == 1) payload = payload.substring(0, payload.length() - 1);
        byte[] result = Base64.getDecoder().decode(payload);
        if (result.length == 0 || result.length > MAX_BYTES) throw invalid("File is empty or exceeds 25 MB.");
        return result;
    }

    private static List<List<Object>> parseCsv(String text, char delimiter) {
        var rows = new ArrayList<List<Object>>();
        List<Object> row = new ArrayList<>();
        var value = new StringBuilder();
        boolean quoted = false;
        boolean started = false;
        boolean closed = false;
        int cells = 0;
        for (int i = text.startsWith("\uFEFF") ? 1 : 0; i < text.length(); i++) {
            char c = text.charAt(i);
            if (quoted) {
                if (c != '"') value.append(c);
                else if (i + 1 < text.length() && text.charAt(i + 1) == '"') {
                    value.append(c);
                    i++;
                } else {
                    quoted = false;
                    closed = true;
                }
            } else if (c == delimiter || c == '\r' || c == '\n') {
                if (++cells > MAX_CELLS) throw invalid("CSV exceeds 2,000,000 cells.");
                row.add(value.toString());
                value.setLength(0);
                started = closed = false;
                if (c != delimiter) {
                    rows.add(row);
                    if (rows.size() > MAX_ROWS + 1) throw invalid("CSV exceeds 100,000 rows.");
                    row = new ArrayList<>();
                    if (c == '\r' && i + 1 < text.length() && text.charAt(i + 1) == '\n') i++;
                }
            } else if (c == '"' && !started) {
                quoted = started = true;
            } else {
                if (closed || c == '"') throw invalid("Malformed CSV: unexpected content beside a quoted value.");
                value.append(c);
                started = true;
            }
        }
        if (quoted) throw invalid("Malformed CSV: unclosed quoted field.");
        if (started || !row.isEmpty() || closed) {
            if (++cells > MAX_CELLS) throw invalid("CSV exceeds 2,000,000 cells.");
            row.add(value.toString());
            rows.add(row);
            if (rows.size() > MAX_ROWS + 1) throw invalid("CSV exceeds 100,000 rows.");
        }
        return rows;
    }

    private static Dataset dataset(List<List<Object>> matrix, String name, String sheet) {
        if (matrix.isEmpty()) throw invalid(sheet + ": no header row found.");
        var columns = matrix.getFirst().stream().map(CsvExcelParser::header).toList();
        if (columns.isEmpty() || columns.stream().anyMatch(c -> JS_BLANK.matcher(c).matches()))
            throw invalid(sheet + ": column headers cannot be blank.");
        if (new HashSet<>(columns).size() != columns.size()) throw invalid(sheet + ": duplicate column headers are not supported.");
        var rows = new ArrayList<List<Object>>();
        var numbers = new ArrayList<Integer>();
        for (int i = 1; i < matrix.size(); i++) {
            var row = matrix.get(i);
            if (row.stream().allMatch(CsvExcelParser::empty)) continue;
            if (row.size() > columns.size()) throw invalid(sheet + ": row " + (i + 1) + " has more cells than the header.");
            var padded = new ArrayList<Object>(columns.size());
            for (int c = 0; c < columns.size(); c++) {
                Object value = c < row.size() ? row.get(c) : null;
                padded.add(empty(value) ? null : value);
            }
            rows.add(padded);
            numbers.add(i + 1);
        }
        if (rows.size() > MAX_ROWS || (rows.size() + 1L) * columns.size() > MAX_CELLS)
            throw invalid("File exceeds 100,000 rows or 2,000,000 cells.");
        return new Dataset(name, sheet, columns, rows, numbers);
    }

    private static String header(Object value) {
        if (value instanceof Double number) {
            var normalized = BigDecimal.valueOf(number).stripTrailingZeros();
            if (number == 0 || Math.abs(number) >= 1e-6 && Math.abs(number) < 1e21) return normalized.toPlainString();
            return normalized.toString().replace('E', 'e');
        }
        return value == null ? "" : value.toString();
    }

    private static boolean empty(Object value) {
        return value == null || "".equals(value);
    }

    private static Map<String, Object> workbook(byte[] bytes, String filename) {
        checkZip(bytes);
        try (var workbook = new XSSFWorkbook(new ByteArrayInputStream(bytes))) {
            var sheets = new ArrayList<Dataset>();
            int formulas = 0;
            long totalCells = 0;
            long totalRows = 0;
            for (var sheet : workbook) {
                if (sheet.getPhysicalNumberOfRows() == 0) continue;
                int rowCount = sheet.getLastRowNum() + 1;
                int columnCount = 0;
                for (var row : sheet) columnCount = Math.max(columnCount, row.getLastCellNum());
                String name = sheet.getSheetName();
                if (rowCount > MAX_ROWS + 1 || (long) rowCount * columnCount > MAX_CELLS)
                    throw invalid("Worksheet \"" + name + "\" exceeds the row/cell limit.");
                if (sheet.getNumMergedRegions() > 0)
                    throw invalid("Worksheet \"" + name + "\" contains merged cells. Unmerge them before comparison.");
                var matrix = new ArrayList<List<Object>>(rowCount);
                for (int i = 0; i < rowCount; i++) {
                    var values = new ArrayList<Object>();
                    var row = sheet.getRow(i);
                    if (row != null) {
                        for (int c = 0; c < row.getLastCellNum(); c++) {
                            var item = row.getCell(c);
                            if (item != null && item.getCellType() == CellType.FORMULA) formulas++;
                            values.add(cell((XSSFCell) item, workbook.isDate1904()));
                        }
                        while (!values.isEmpty() && values.getLast() == null) values.removeLast();
                    }
                    matrix.add(values);
                }
                var data = dataset(matrix, filename, name);
                totalCells += (data.rows().size() + 1L) * data.columns().size();
                totalRows += data.rows().size();
                if (totalCells > MAX_CELLS || totalRows > MAX_ROWS) throw invalid("Workbook exceeds the total row/cell limit.");
                sheets.add(data);
            }
            if (sheets.isEmpty()) throw invalid("Workbook contains no non-empty worksheets.");
            return Map.of("sheets", sheets, "formulaCount", formulas);
        } catch (IOException | IllegalArgumentException failure) {
            throw invalid("Invalid XLSX workbook.");
        }
    }

    private static Object cell(XSSFCell cell, boolean date1904) {
        if (cell == null) return null;
        var type = cell.getCellType();
        if (type == CellType.FORMULA) {
            if (cell.getRawValue() == null)
                throw invalid("Cell " + cell.getAddress() + ": formula has no cached result. Recalculate and save in Excel first.");
            type = cell.getCachedFormulaResultType();
        }
        if (type == CellType.BLANK) return null;
        if (type == CellType.STRING) return cell.getStringCellValue();
        if (type == CellType.BOOLEAN) return cell.getBooleanCellValue();
        if (type == CellType.ERROR) throw invalid("Cell " + cell.getAddress() + ": Excel error "
                + FormulaError.forInt(cell.getErrorCellValue()).getString() + ".");
        if (type == CellType.NUMERIC) {
            double number = cell.getNumericCellValue();
            if (DateUtil.isCellDateFormatted(cell))
                return INSTANT.format(Instant.ofEpochMilli(Math.round((number - 25569 + (date1904 ? 1462 : 0)) * 86_400_000)));
            if (!Double.isFinite(number) || number == Math.rint(number) && Math.abs(number) > 9_007_199_254_740_991d)
                throw invalid("Cell " + cell.getAddress() + ": numeric value exceeds supported precision. Store long IDs as text.");
            return number;
        }
        throw invalid("Cell " + cell.getAddress() + ": unsupported Excel cell type.");
    }

    private static void checkZip(byte[] bytes) {
        var buffer = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN);
        int end = -1;
        for (int i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
            if (buffer.getInt(i) == 0x06054b50 && i + 22 + ushort(buffer, i + 20) == bytes.length) {
                end = i;
                break;
            }
        }
        if (end < 0) throw invalid("Invalid XLSX ZIP directory.");
        int entries = ushort(buffer, end + 10);
        if (entries > 10000 || ushort(buffer, end + 4) != 0 || ushort(buffer, end + 6) != 0)
            throw invalid("Unsupported or oversized XLSX archive.");
        long offset = Integer.toUnsignedLong(buffer.getInt(end + 16));
        long size = 0;
        for (int i = 0; i < entries; i++) {
            if (offset + 46 > end || buffer.getInt((int) offset) != 0x02014b50) throw invalid("Invalid XLSX ZIP entry.");
            int current = (int) offset;
            size += Integer.toUnsignedLong(buffer.getInt(current + 24));
            if (size > 150L * 1024 * 1024) throw invalid("Expanded XLSX exceeds 150 MB.");
            offset += 46 + ushort(buffer, current + 28) + ushort(buffer, current + 30) + ushort(buffer, current + 32);
        }
    }

    private static int ushort(ByteBuffer buffer, int offset) {
        return Short.toUnsignedInt(buffer.getShort(offset));
    }

    private static ModuleValidationException invalid(String message) {
        return new ModuleValidationException(400, message);
    }
}
