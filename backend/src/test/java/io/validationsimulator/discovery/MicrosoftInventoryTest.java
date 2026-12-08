package io.validationsimulator.discovery;

import com.fasterxml.jackson.databind.ObjectMapper;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.web.client.RestClient;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.header;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.requestTo;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withSuccess;

class MicrosoftInventoryTest {
    private final RestClient.Builder builder = RestClient.builder();
    private final MockRestServiceServer server = MockRestServiceServer.bindTo(builder).build();
    private final MicrosoftInventory inventory = new MicrosoftInventory(builder.build(), new ObjectMapper(), new SimpleMeterRegistry());

    @Test
    void fabricPaginatesUsingAnEncodedTokenAndTheOriginalEndpoint() {
        server.expect(requestTo("https://api.fabric.microsoft.com/v1/workspaces"))
                .andExpect(header("Authorization", "Bearer fixture"))
                .andRespond(withSuccess("{\"value\":[{\"id\":\"one\"}],\"continuationToken\":\"a&b#c\"}", MediaType.APPLICATION_JSON));
        server.expect(requestTo("https://api.fabric.microsoft.com/v1/workspaces?continuationToken=a%26b%23c"))
                .andRespond(withSuccess("{\"value\":[{\"id\":\"two\"}]}", MediaType.APPLICATION_JSON));
        assertThat(inventory.fabricWorkspaces("fixture").size()).isEqualTo(2);
        server.verify();
    }

    @Test
    void powerBiRefusesToSendAGrantToAnotherOrigin() {
        server.expect(requestTo("https://api.powerbi.com/v1.0/myorg/groups"))
                .andRespond(withSuccess("{\"value\":[],\"@odata.nextLink\":\"https://example.invalid/" +
                        "v1.0/myorg/groups\"}", MediaType.APPLICATION_JSON));
        assertThatThrownBy(() -> inventory.powerBiWorkspaces("fixture"))
                .hasMessage("Unexpected inventory continuation destination.");
        server.verify();
    }
}
