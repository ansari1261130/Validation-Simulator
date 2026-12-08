# Phase 1 implementation proposal

**Status** — Proposed, pending approval. The proof should run as isolated tooling with synthetic tenant resources. Production integration and the Spring compatibility host remain later work.

## Prerequisites and blockers

| Prerequisite | Required evidence or current gap |
| --- | --- |
| Entra sandbox and app registration | Identify the sandbox tenant owner, register the approved redirect types and URLs, and obtain consent for the delegated operations in the test matrix. Validate allowlisted callback host, issuer, audience, state, nonce, and PKCE. No usable registration or tenant consent was verified in Phase 0. |
| Authentication policies and identities | Test accounts for allowed password, passkey and Authenticator/MFA paths, a Conditional Access denial/challenge case, and two users with deliberately different workspace access. Entra administrators control which methods can be exercised. |
| Fabric and Power BI fixtures | A sandbox workspace containing a semantic model, folders, notebook and pipeline, plus authorized and denied reader accounts. Use duplicates or reserved characters in workspace display names to prove ID-based selection and correct endpoint encoding. |
| XMLA and Analysis Services | A supported Power BI capacity/workspace with XMLA read enabled, an inaccessible/disabled comparison case, a test Azure AS model, and a Windows/domain/VPN path to test SSAS and local connections. Record actual identity and permissions per path. |
| Workstation and host | Java 21, Maven, VS Code desktop and a system browser, trusted TLS and outbound Microsoft endpoints, and an approved ADOMD runtime for the targeted host. Confirm Docker/DB readiness later if needed for the selected PoC topology. |

## Work packages and evidence

1. **Browser and extension identity.** Add an isolated authorization code/PKCE probe. Validate login, logout, authorization-callback integrity, expired or revoked authorization grants, and tenant policy challenges. From a disposable VS Code extension test host, open the system browser, prove a single-use handoff bound to the initiating client, and test iframe session/storage behavior. Keep tokens out of webview messages, logs, and fixtures. Capture outcome codes and redacted traces. Compare desktop-local and hosted redirect patterns before selecting the implementation.
2. **Automatic delegated discovery.** Page accessible workspaces from both Microsoft services and list supported semantic models, notebooks, pipelines and folders. Verify canonical IDs, same-name collisions, account switching, paging, throttling, partial API failures and item-level access. Record issuer, audience category and permission outcome without writing bearer tokens or raw tenant/user/item IDs. Check required permissions per operation, especially definition retrieval.
3. **Automatic XMLA and manual paths.** Resolve a supported endpoint from a discovered workspace and catalog under the user identity, then verify a read-only query and definition/metadata visibility. Exercise disabled XMLA, missing Build or definition rights, unavailable expressions, ambiguous names and stale grants. Compare the existing ADOMD worker and a supported ADOMD adapter for token support, deployment, query fidelity and effective identity. Test explicit Power BI XMLA, Azure AS, on-prem SSAS and local connection inputs. Do not declare a hosted service identity equivalent to integrated workstation authentication.
4. **Decision and exit review.** Publish a redacted capability and identity matrix with success, expected rejection, or blocked evidence for every combination. Update ADR 0003 and draw the approved topology, including local-only files and Windows identity constraints. Identify legacy auth inputs that require an explicit compatibility decision. Finish with reproducible commands and scoped test scripts, leaving production configuration and routes untouched.

## Decisions for the Phase 1 approval

- Permit a disposable authentication and connectivity probe and identify the sandbox owners who can register applications and grant test consent.
- Confirm the expected Windows identity model for hosted versus desktop Analysis Services connections and who can provision Azure AS and SSAS test access.
- Confirm that Azure/Fabric licenses, workspace roles, definition permissions and XMLA capacity are available in the test tenant. Capture a blocked outcome where an administrator has disallowed a method or access path.

References for the proof are Microsoft's [redirect URI requirements](https://learn.microsoft.com/en-us/entra/identity-platform/reply-url), [authentication flows](https://learn.microsoft.com/en-us/entra/msal/msal-authentication-flows), [Fabric workspaces](https://learn.microsoft.com/en-us/rest/api/fabric/core/workspaces/list-workspaces), [Fabric items](https://learn.microsoft.com/en-us/rest/api/fabric/core/items/list-items), [Power BI XMLA](https://learn.microsoft.com/en-us/power-bi/enterprise/service-premium-connect-tools), and [Analysis Services client libraries](https://learn.microsoft.com/en-us/analysis-services/client-libraries).
