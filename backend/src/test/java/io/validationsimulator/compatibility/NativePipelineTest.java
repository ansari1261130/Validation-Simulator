package io.validationsimulator.compatibility;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import io.validationsimulator.modules.pipeline.engine.PipelineComparisonEngine;
import io.validationsimulator.modules.notebook.engine.NotebookComparisonEngine;
import io.validationsimulator.modules.notebook.service.NotebookService;

import static org.assertj.core.api.Assertions.assertThat;

class NativePipelineTest {
    @Test
    void nestedNotebookIdentityAndDefinitionChangesAreDistinguished() {
        var mapper = new ObjectMapper();
        var controller = new PipelineComparisonEngine(mapper, new NotebookService(new NotebookComparisonEngine(mapper)));
        var a = mapper.createObjectNode().put("text", """
                {"properties":{"activities":[{"name":"Loop","typeProperties":{"activities":[{"name":"A/B","type":"TridentNotebook","policy":null}]}}]}}
                """);
        var b = mapper.createObjectNode().put("text", """
                {"properties":{"activities":[{"typeProperties":{"activities":[{"type":"TridentNotebook","name":"A/B"}]},"name":"Loop"}]}}
                """);
        var result = controller.compareDefinitions(a, b);
        assertThat(result.path("status").asText()).isEqualTo("identical");
        assertThat(result.path("definitionStatus").asText()).isEqualTo("changed");
        assertThat(result.at("/activities/1/path").asText()).endsWith("/A~1B");
        assertThat(result.at("/activities/1/differences/0/sourceExists").asBoolean()).isTrue();
        assertThat(result.at("/activities/1/differences/0/sourceValue").isNull()).isTrue();
        assertThat(result.at("/activities/1/differences/0/targetValue").isMissingNode()).isTrue();
    }
}
