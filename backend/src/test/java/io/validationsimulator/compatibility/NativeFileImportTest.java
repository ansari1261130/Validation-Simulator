package io.validationsimulator.compatibility;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import java.util.Base64;
import java.util.List;
import io.validationsimulator.common.exception.ModuleValidationException;
import io.validationsimulator.modules.filevalidation.parser.CsvExcelParser;

import static java.nio.charset.StandardCharsets.UTF_8;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class NativeFileImportTest {
    private final ObjectMapper mapper = new ObjectMapper();
    private final CsvExcelParser importer = new CsvExcelParser();

    @Test
    void preservesCsvPrecisionTextBlankRowsAndEmbeddedNewlines() {
        var input = csv("\uFEFFID,Notes,Value\r\n\r\n0001,\"first\r\nsecond\",9007199254740993\r\n0002,,\r\n");
        var output = mapper.valueToTree(importer.load(input)).path("sheets").get(0);
        assertThat(output.path("columns")).isEqualTo(mapper.valueToTree(List.of("ID", "Notes", "Value")));
        assertThat(output.at("/rows/0/0").textValue()).isEqualTo("0001");
        assertThat(output.at("/rows/0/1").textValue()).isEqualTo("first\r\nsecond");
        assertThat(output.at("/rows/0/2").textValue()).isEqualTo("9007199254740993");
        assertThat(output.at("/rows/1/1").isNull()).isTrue();
        assertThat(output.path("rowNumbers")).isEqualTo(mapper.valueToTree(List.of(3, 4)));
    }

    @Test
    void diagnosesDuplicateHeadersAndMalformedQuotedValues() {
        assertThatThrownBy(() -> importer.load(csv("a,a\n1,2")))
                .isInstanceOf(ModuleValidationException.class).hasMessageContaining("duplicate column headers");
        assertThatThrownBy(() -> importer.load(csv("a\n\"x\"y")))
                .isInstanceOf(ModuleValidationException.class).hasMessageContaining("unexpected content beside a quoted value");
    }

    private com.fasterxml.jackson.databind.node.ObjectNode csv(String content) {
        return mapper.createObjectNode().put("name", "fixture.csv")
                .put("content", Base64.getEncoder().encodeToString(content.getBytes(UTF_8)));
    }
}
