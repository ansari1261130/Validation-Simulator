# ADR 0003 — Delegated identity and provider connectivity

**Status** — Application OIDC and delegated REST discovery implemented with synthetic tests. Live proof, VS Code handoff and the Java Analysis Services adapter remain pending.

| Aspect | Decision |
| --- | --- |
| Business requirement | Entra SSO and accessible item discovery with automatic supported XMLA and retained manual Analysis Services. |
| Selected approach | Entra-managed methods, OIDC authorization code with PKCE, system-browser sign-in from VS Code, delegated resource-specific access, and a verified read-only XMLA adapter. |
| Alternatives | Embedded sign-in, pasted tokens as primary UX, privileged service identity for all reads, or unproved Java-only XMLA support. |
| Trade-offs | Delegation preserves the caller's access and can require consent and reauthentication. ADOMD may require an adapter and platform-specific deployment. |
| Failure scenarios | Conditional Access challenges, account/tenant mismatch, inaccessible definitions, model collisions, and Windows identity or network constraints. Surface explicit capability and reauthentication outcomes. |
| Security implications | Protect the callback, validate the issuer and audience, bind handoff to the originating client, and prevent cross-principal token or connection reuse. |
| Implementation references | [Phase 1 proposal](../architecture/phase-1-proposal.md), legacy `lib/live.js`, `lib/fabric.js`, and `ps/adomd.ps1`. |
| Verification evidence | Phase 0 uses synthetic provider responses and local ADOMD unit stubs. Live tenant-backed proof is pending. |
