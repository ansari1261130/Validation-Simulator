package io.validationsimulator.identity;

import java.util.LinkedHashMap;
import java.util.Map;

import org.springframework.context.annotation.Profile;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.core.oidc.user.OidcUser;
import org.springframework.security.web.csrf.CsrfToken;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@Profile("entra")
class IdentityController {
    @GetMapping("/api/identity/profile")
    Map<String, Object> profile(@AuthenticationPrincipal OidcUser user) {
        var profile = new LinkedHashMap<String, Object>();
        profile.put("tenantId", user.getClaimAsString("tid"));
        profile.put("userId", user.getClaimAsString("oid"));
        profile.put("displayName", user.getFullName());
        return profile;
    }

    @GetMapping("/api/identity/csrf")
    Map<String, String> csrf(CsrfToken token) {
        return Map.of("headerName", token.getHeaderName(), "token", token.getToken());
    }
}
