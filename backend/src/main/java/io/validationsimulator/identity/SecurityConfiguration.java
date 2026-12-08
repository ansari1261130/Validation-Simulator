package io.validationsimulator.identity;

import java.nio.charset.StandardCharsets;
import java.util.Set;

import jakarta.servlet.http.HttpServletRequest;
import io.validationsimulator.connection.AnalysisServicesPool;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.env.Environment;
import org.springframework.core.env.Profiles;
import org.springframework.security.authorization.AuthorizationDecision;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configuration.EnableWebSecurity;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.oauth2.client.OAuth2AuthorizedClientService;
import org.springframework.security.oauth2.client.registration.ClientRegistrationRepository;
import org.springframework.security.oauth2.client.web.DefaultOAuth2AuthorizationRequestResolver;
import org.springframework.security.oauth2.client.web.OAuth2AuthorizationRequestCustomizers;
import org.springframework.security.oauth2.core.oidc.user.OidcUser;
import org.springframework.security.web.SecurityFilterChain;

@Configuration(proxyBeanMethods = false)
@EnableWebSecurity
public class SecurityConfiguration {
    private static final Set<String> LOOPBACK = Set.of("127.0.0.1", "::1", "0:0:0:0:0:0:0:1");
    private static final Set<String> LOCAL_HOSTS = Set.of("localhost", "127.0.0.1");
    private static final byte[] FORBIDDEN = "{\"error\":\"Forbidden\"}".getBytes(StandardCharsets.UTF_8);

    @Bean
    SecurityFilterChain foundationSecurity(HttpSecurity http, Environment environment,
                                          ObjectProvider<ClientRegistrationRepository> registrations,
                                          ObjectProvider<OAuth2AuthorizedClientService> authorizedClients,
                                          ObjectProvider<AnalysisServicesPool> analysisServices) throws Exception {
        boolean local = environment.acceptsProfiles(Profiles.of("local"));
        boolean entra = environment.acceptsProfiles(Profiles.of("entra"));
        if (local && entra) {
            throw new IllegalStateException("The local compatibility profile cannot be combined with Entra.");
        }
        if (entra) {
            var clients = registrations.getObject();
            var resolver = new DefaultOAuth2AuthorizationRequestResolver(clients, "/oauth2/authorization");
            resolver.setAuthorizationRequestCustomizer(OAuth2AuthorizationRequestCustomizers.withPkce());
            return http.authorizeHttpRequests(auth -> auth
                            .requestMatchers("/api/health", "/actuator/health", "/oauth2/authorization/entra",
                                    "/login/oauth2/code/entra", "/login").permitAll()
                            .requestMatchers("/api/config", "/api/aliases").denyAll()
                            .anyRequest().authenticated())
                    .oauth2Login(login -> login.redirectionEndpoint(endpoint -> endpoint.baseUri("/login/oauth2/code/entra"))
                            .authorizationEndpoint(endpoint -> endpoint.authorizationRequestResolver(resolver))
                            .defaultSuccessUrl("/", false))
                    .oauth2Client(client -> client.authorizationCodeGrant(grant -> grant.authorizationRequestResolver(resolver)))
                    .logout(logout -> logout.logoutSuccessUrl("/login?logout").deleteCookies("SESSION")
                            .addLogoutHandler((request, response, authentication) -> {
                                var store = authorizedClients.getIfAvailable();
                                if (store != null && authentication != null) {
                                    for (String registration : Set.of("entra", "fabric", "power-bi")) {
                                        store.removeAuthorizedClient(registration, authentication.getName());
                                    }
                                }
                                var pool = analysisServices.getIfAvailable();
                                if (pool != null && authentication != null && authentication.getPrincipal() instanceof OidcUser user) {
                                    try {
                                        pool.logout(new AnalysisServicesPool.Owner(java.util.UUID.fromString(user.getClaimAsString("tid")),
                                                java.util.UUID.fromString(user.getClaimAsString("oid"))));
                                    } catch (IllegalArgumentException | NullPointerException invalidIdentity) {
                                        // A session without both identity claims cannot have borrowed a worker.
                                    }
                                }
                            }))
                    .build();
        }
        http.sessionManagement(session -> session.sessionCreationPolicy(SessionCreationPolicy.NEVER))
                .requestCache(cache -> cache.disable())
                .headers(headers -> headers.cacheControl(cache -> cache.disable()))
                .csrf(csrf -> {
                    if (local) {
                        csrf.ignoringRequestMatchers("/api/**");
                    }
                })
                .exceptionHandling(exceptions -> exceptions
                        .authenticationEntryPoint((request, response, failure) -> forbidden(response))
                        .accessDeniedHandler((request, response, failure) -> forbidden(response)))
                .authorizeHttpRequests(auth -> {
                    if (local) {
                        auth.anyRequest().access((authentication, context) ->
                                new AuthorizationDecision(isLocal(context.getRequest())));
                    } else {
                        auth.requestMatchers("/api/health", "/actuator/health").permitAll()
                                .anyRequest().denyAll();
                    }
                });
        if (local) {
            http.headers(headers -> headers.frameOptions(frame -> frame.disable())
                    .contentSecurityPolicy(policy -> policy.policyDirectives("frame-ancestors 'self' vscode-webview:")));
        }
        return http.build();
    }

    private boolean isLocal(HttpServletRequest request) {
        if (!LOOPBACK.contains(request.getRemoteAddr()) || !LOCAL_HOSTS.contains(request.getServerName())) {
            return false;
        }
        String origin = request.getHeader("Origin");
        if (origin == null) {
            return true;
        }
        String port = request.getServerPort() == 80 ? "" : ":" + request.getServerPort();
        return origin.equals("http://" + request.getServerName() + port);
    }

    private void forbidden(jakarta.servlet.http.HttpServletResponse response) throws java.io.IOException {
        response.setStatus(403);
        response.setHeader("Cache-Control", "no-store");
        response.setContentLength(FORBIDDEN.length);
        response.getOutputStream().write(FORBIDDEN);
    }
}
