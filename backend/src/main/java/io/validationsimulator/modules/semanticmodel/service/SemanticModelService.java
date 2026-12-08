package io.validationsimulator.modules.semanticmodel.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import io.validationsimulator.modules.semanticmodel.engine.SemanticModelDiffEngine;
import org.springframework.stereotype.Service;

@Service
public class SemanticModelService {
    private final SemanticModelDiffEngine engine;

    public SemanticModelService(SemanticModelDiffEngine engine) {
        this.engine = engine;
    }

    public ObjectNode compareDefinition(JsonNode input) {
        return engine.compare(input.path("a").textValue(), input.path("b").textValue());
    }
}
