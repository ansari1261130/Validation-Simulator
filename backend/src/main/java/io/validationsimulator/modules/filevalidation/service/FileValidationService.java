package io.validationsimulator.modules.filevalidation.service;

import java.util.Map;

import com.fasterxml.jackson.databind.JsonNode;
import io.validationsimulator.modules.filevalidation.parser.CsvExcelParser;
import org.springframework.stereotype.Service;

@Service
public class FileValidationService {
    private final CsvExcelParser parser;

    public FileValidationService(CsvExcelParser parser) {
        this.parser = parser;
    }

    public Map<String, Object> importFile(JsonNode body) {
        return parser.load(body);
    }
}
