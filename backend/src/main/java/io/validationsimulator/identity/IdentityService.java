package io.validationsimulator.identity;

import io.validationsimulator.identity.dto.IdentityProfile;
import org.springframework.security.oauth2.core.oidc.user.OidcUser;
import org.springframework.stereotype.Service;

@Service
public class IdentityService {
    public IdentityProfile profile(OidcUser user) {
        return new IdentityProfile(
                user.getClaimAsString("tid"),
                user.getClaimAsString("oid"),
                user.getFullName());
    }
}
