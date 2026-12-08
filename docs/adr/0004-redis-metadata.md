# ADR 0004 — Redis metadata and session isolation

**Status** — Foundation implemented. Provider and OIDC integration pending.

| Aspect | Decision |
| --- | --- |
| Business requirement | Reuse discovery and resolution metadata while preserving tenant and user access and validation freshness. |
| Selected approach | Spring Cache backed by Redis, cache-aside and explicit eviction, namespace and TTL per family, JSON values with an entry ceiling, and tenant plus Entra object ID scoping. Spring Session has a distinct namespace. |
| Alternatives | Per-instance in-memory metadata lacks cross-instance visibility. Caching provider sessions or validation results would conflate credential and data-freshness boundaries. |
| Trade-offs | A valid hit avoids metadata materialization. Callers still perform an authorization check. The local Compose Redis instance bounds memory with `noeviction`; a full instance can reject writes for caches and sessions. Evaluate separate Redis capacity for sessions if saturation becomes a deployment risk. |
| Failure scenarios | Cache read, write or eviction failures produce metrics and metadata loads fall back to the authorized provider. Session failures fail closed. Explicit refresh bypasses the old entry. Policy changes and multi-worker races need provider integration tests. |
| Security implications | Keep permissions outside cached values. Authorize before every read. Persist no bearer tokens, refresh tokens, passwords, connection handles, or live results in metadata Redis. Configure TLS and access controls for nonlocal deployments. Define secure grant/session serialization before enabling OIDC. |
| Implementation references | `backend/src/main/java/io/validationsimulator/discovery/cache/`, `application.yml`, and `backend/compose.yml`. |
| Verification evidence | Cache unit tests exercise isolation, revocation checks, refresh, invalidation, and Redis read failure. The Testcontainers suite covers actual session and cache storage when Docker is available. |
