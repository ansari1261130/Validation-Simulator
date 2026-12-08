package io.validationsimulator.connection;

import java.time.Instant;
import java.util.UUID;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.security.core.Authentication;
import org.springframework.security.oauth2.client.OAuth2AuthorizedClient;
import org.springframework.security.oauth2.client.OAuth2AuthorizedClientManager;
import org.springframework.security.oauth2.core.OAuth2AccessToken;
import org.springframework.security.oauth2.core.oidc.user.OidcUser;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

class DelegatedAnalysisServicesTest {
    @Test
    void schemaRequiresDelegationAndUsesOnlyTheServerManagedGrant() throws Exception {
        var mapper = new ObjectMapper();
        var clients = mock(OAuth2AuthorizedClientManager.class);
        var pool = mock(AnalysisServicesPool.class);
        var service = new DelegatedAnalysisServices(clients, pool);
        var request = new MockHttpServletRequest();
        var response = new MockHttpServletResponse();
        var person = mock(Authentication.class);
        var user = mock(OidcUser.class);
        var tenant = UUID.randomUUID();
        var owner = UUID.randomUUID();
        when(person.getPrincipal()).thenReturn(user);
        when(person.getName()).thenReturn(owner.toString());
        when(user.getClaimAsString("tid")).thenReturn(tenant.toString());
        when(user.getClaimAsString("oid")).thenReturn(owner.toString());
        request.setUserPrincipal(person);
        String server = "powerbi://api.powerbi.com/v1.0/myorg/Fixture";
        var descriptor = mapper.createObjectNode().put("server", server).put("catalog", "Model")
                .put("token", "ignored-browser-token");

        assertThat(service.metadata(true, descriptor, request, response).getStatusCode().value()).isEqualTo(409);
        verifyNoInteractions(pool);

        var client = mock(OAuth2AuthorizedClient.class);
        Instant now = Instant.now();
        Instant expires = now.plusSeconds(600);
        when(client.getAccessToken()).thenReturn(new OAuth2AccessToken(
                OAuth2AccessToken.TokenType.BEARER, "server-grant", now, expires));
        when(clients.authorize(any())).thenReturn(client);
        var schema = mapper.createObjectNode().put("cube", "Model");
        var scopedOwner = new AnalysisServicesPool.Owner(tenant, owner);
        when(pool.schema(scopedOwner, server, "Model", "server-grant", expires)).thenReturn(schema);

        assertThat(service.metadata(true, descriptor, request, response).getBody()).isEqualTo(schema);
        verify(pool).schema(scopedOwner, server, "Model", "server-grant", expires);
    }
}
