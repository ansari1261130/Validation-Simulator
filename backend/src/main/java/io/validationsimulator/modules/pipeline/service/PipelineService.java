package io.validationsimulator.modules.pipeline.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import io.validationsimulator.modules.pipeline.engine.PipelineComparisonEngine;
import org.springframework.stereotype.Service;

@Service
public class PipelineService {
    private final PipelineComparisonEngine engine;

    public PipelineService(PipelineComparisonEngine engine) {
        this.engine = engine;
    }

    public ObjectNode compare(JsonNode input) {
        return engine.compareDefinitions(input.path("a"), input.path("b"));
    }
}
