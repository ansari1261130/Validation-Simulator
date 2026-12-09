package io.validationsimulator.identity;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.security.oauth2.client.registration.ClientRegistration;
import org.springframework.security.oauth2.client.registration.ClientRegistrationRepository;
import org.springframework.security.oauth2.core.AuthorizationGrantType;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import io.validationsimulator.identity.controller.IdentityController;

import static org.hamcrest.Matchers.containsString;
import static org.mockito.Mockito.when;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.oidcLogin;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@WebMvcTest(IdentityController.class)
@Import({SecurityConfiguration.class, IdentityService.class})
@ActiveProfiles("entra")
class EntraFlowTest {
    @Autowired MockMvc mvc;
    @MockitoBean ClientRegistrationRepository registrations;

    @BeforeEach
    void registerFixture() {
        when(registrations.findByRegistrationId("entra")).thenReturn(ClientRegistration.withRegistrationId("entra")
                .clientId("fixture-client").clientSecret("fixture-only")
                .authorizationGrantType(AuthorizationGrantType.AUTHORIZATION_CODE)
                .redirectUri("{baseUrl}/login/oauth2/code/entra")
                .scope("openid", "profile")
                .authorizationUri("https://identity.example.invalid/authorize")
                .tokenUri("https://identity.example.invalid/token")
                .build());
    }

    @Test
    void authorizationRedirectUsesCodeFlowAndPkce() throws Exception {
        mvc.perform(get("/oauth2/authorization/entra")).andExpect(status().is3xxRedirection())
                .andExpect(header().string("Location", containsString("response_type=code")))
                .andExpect(header().string("Location", containsString("code_challenge_method=S256")))
                .andExpect(header().string("Location", containsString("state=")));
    }

    @Test
    void profileRequiresAuthenticationAndLogoutRequiresCsrf() throws Exception {
        mvc.perform(get("/api/identity/profile")).andExpect(status().is3xxRedirection());
        mvc.perform(get("/api/identity/profile").with(oidcLogin().idToken(token -> token
                        .claim("tid", "tenant-fixture").claim("oid", "person-fixture").claim("name", "Test User"))))
                .andExpect(status().isOk()).andExpect(jsonPath("$.tenantId").value("tenant-fixture"))
                .andExpect(jsonPath("$.userId").value("person-fixture"))
                .andExpect(jsonPath("$.idToken").doesNotExist());
        mvc.perform(post("/logout").with(oidcLogin())).andExpect(status().isForbidden());
    }
}
