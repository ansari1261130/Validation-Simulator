package io.validationsimulator.modules.filevalidation.service;

import java.io.IOException;

import com.fasterxml.jackson.databind.JsonNode;
import io.validationsimulator.compatibility.LegacyXlsx;
import org.springframework.stereotype.Service;

@Service
public class WorkbookService {
    public byte[] export(JsonNode sheets) throws IOException {
        return LegacyXlsx.write(sheets);
    }
}
