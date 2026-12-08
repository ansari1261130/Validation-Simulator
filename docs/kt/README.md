# Knowledge transfer

Start with the [legacy boundary map](legacy-boundaries.md), [API inventory](../testing/legacy-api-contract.md), and [Phase 0 evidence](../testing/phase-0.md). The [HLD](../architecture/HLD.md) and [sequence diagrams](../architecture/sequence-diagrams.md) explain the intended component interaction.

The [Spring foundation runbook](../../backend/README.md) explains how to run Node and Spring together. Follow a request through the compatibility controller, then trace the original Node handler. A native `/api/config` read and a forwarded `/api/pivot` request illustrate the migration seam. See [ADR 0004](../adr/0004-redis-metadata.md) for the authorization and cache failure rules.

Trace the new native cases from the [API tracker](../migration/api-tracker.md). For identity, compare the application OIDC login in [Entra setup](../migration/entra-setup.md) with the separate resource grant required for discovery. Explain how a user-owned saved workspace differs from a current Microsoft authorization decision.

For a Pivot walkthrough, trace a Source/Target layout from the browser spec through DAX and provider response, then back to browser row alignment and workbook generation. For a Fabric walkthrough, follow workspace resolution, item and folder listing, definition retrieval, per-pair comparison, and NDJSON terminal status. The Golden Master gives concrete examples for both.
