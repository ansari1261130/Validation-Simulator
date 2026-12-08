package io.validationsimulator.modules.notebook.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import io.validationsimulator.modules.notebook.engine.NotebookComparisonEngine;
import org.springframework.stereotype.Service;

@Service
public class NotebookService {
    private final NotebookComparisonEngine engine;

    public NotebookService(NotebookComparisonEngine engine) {
        this.engine = engine;
    }

    public ObjectNode lineDiff(JsonNode input) {
        return engine.lineDiff(input.path("a").textValue(), input.path("b").textValue());
    }

    public ObjectNode compare(JsonNode input) {
        return engine.compareDocuments(input.path("a"), input.path("b"));
    }

    public ObjectNode importFiles(JsonNode input) {
        return engine.importFiles(input.path("files"));
    }

    public ObjectNode compareDocuments(JsonNode a, JsonNode b) {
        return engine.compareDocuments(a, b);
    }

    public JsonNode durableInput(JsonNode input) {
        return engine.durableInput(input);
    }
}
