package io.validationsimulator.modules.pivot.engine;

import java.nio.file.Path;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;

class DaxGeneratorTest {
    @Test
    void matchesDaxFromTheFrozenNodeReference() throws Exception {
        var snapshot = new ObjectMapper().readTree(Path.of("..", "test", "phase0", "golden.json").toFile());
        var dax = snapshot.path("algorithms").path("dax");
        var pivot = dax.path("pivot");
        assertEquals(pivot.required("output").asText(), DaxGenerator.pivot(pivot.required("input")));

        var values = dax.path("values");
        var input = values.required("input");
        assertEquals(values.required("output").asText(),
                DaxGenerator.values(input.get(0), input.get(1), input.get(2), input.get(3).asDouble()));
    }
}
