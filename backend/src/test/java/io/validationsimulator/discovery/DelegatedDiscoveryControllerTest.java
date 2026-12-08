package io.validationsimulator.discovery;

import com.fasterxml.jackson.databind.ObjectMapper;
import io.validationsimulator.discovery.cache.MetadataCache;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.security.authentication.TestingAuthenticationToken;
import org.springframework.security.oauth2.client.ClientAuthorizationRequiredException;
import org.springframework.security.oauth2.client.OAuth2AuthorizedClientManager;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

class DelegatedDiscoveryControllerTest {
    @Test
    void missingGrantRequiresResourceConsentBeforeCallingProvider() {
        var inventory = mock(MicrosoftInventory.class);
        var clients = mock(OAuth2AuthorizedClientManager.class);
        when(clients.authorize(any())).thenThrow(new ClientAuthorizationRequiredException("fabric"));
        var controller = new DelegatedDiscoveryController(inventory, clients, mock(MetadataCache.class), new ObjectMapper());
        var response = controller.workspaces("fabric", new TestingAuthenticationToken("synthetic", null),
                new MockHttpServletRequest(), new MockHttpServletResponse());
        assertThat(response.getStatusCode().value()).isEqualTo(409);
        assertThat(response.getBody()).isEqualTo(java.util.Map.of("error", "Delegated authorization required.",
                "authorizationUrl", "/oauth2/authorization/fabric"));
        verifyNoInteractions(inventory);
    }
}
