package io.validationsimulator.compatibility;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.web.server.ResponseStatusException;

import java.nio.file.Path;
import java.util.List;

import static java.nio.charset.StandardCharsets.UTF_8;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class NativeMetadataTest {
    @TempDir Path directory;
    private final ObjectMapper json = new ObjectMapper();

    @Test
    void aliasesMergeTransitivelyInFirstSeenOrder() throws Exception {
        var groups = json.readTree("[[\" First \", \"X\"],[\"Other\",\"Z\"],[\"x!\",\" other \", \"New\"]]");
        assertThat(NativeMetadataController.cleanAliases(groups)).containsExactly(List.of("First", "X", "Other", "Z", "New"));
        assertThatThrownBy(() -> NativeMetadataController.cleanAliases(json.readTree("[[\"same\",\"Same!\"]]")))
                .isInstanceOf(ResponseStatusException.class).hasMessageContaining("at least two different names");
    }

    @Test
    void inventoryPreservesCandidatesAndMissingSides() throws Exception {
        var controller = new NativeMetadataController(new LegacySettings(directory, 5179, 4096), json);
        var request = new MockHttpServletRequest();
        request.setContent("""
                {"A":[{"name":"dir/x","id":1},{"name":"x","id":2}],"B":[{"name":"x","id":3},{"name":"z"}]}
                """.getBytes(UTF_8));
        var response = new MockHttpServletResponse();
        controller.compareInventory(request, response);
        var results = json.readTree(response.getContentAsByteArray());
        assertThat(results.at("/records/0/status").asText()).isEqualTo("ambiguous");
        assertThat(results.at("/records/0/A").isNull()).isTrue();
        assertThat(results.at("/records/0/choices/A/1/id").asInt()).isEqualTo(2);
        assertThat(results.at("/records/1/status").asText()).isEqualTo("missingA");
    }
}
