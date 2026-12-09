package io.validationsimulator.modules;

import com.fasterxml.jackson.databind.ObjectMapper;
import io.validationsimulator.modules.filevalidation.parser.CsvExcelParser;
import io.validationsimulator.modules.notebook.engine.NotebookComparisonEngine;
import io.validationsimulator.modules.pipeline.engine.PipelineComparisonEngine;
import io.validationsimulator.modules.semanticmodel.engine.SemanticModelDiffEngine;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

@Configuration
public class ModuleEngineConfiguration {
    @Bean
    public CsvExcelParser csvExcelParser() {
        return new CsvExcelParser();
    }

    @Bean
    public NotebookComparisonEngine notebookComparisonEngine(ObjectMapper mapper) {
        return new NotebookComparisonEngine(mapper);
    }

    @Bean
    public PipelineComparisonEngine pipelineComparisonEngine(ObjectMapper mapper,
                                                              NotebookComparisonEngine notebookEngine) {
        return new PipelineComparisonEngine(mapper, notebookEngine);
    }

    @Bean
    public SemanticModelDiffEngine semanticModelDiffEngine(ObjectMapper mapper) {
        return new SemanticModelDiffEngine(mapper);
    }
}
