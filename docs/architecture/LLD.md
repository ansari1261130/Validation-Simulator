# Low-level design

## Current contracts

The [legacy inventory](../testing/legacy-api-contract.md) records request, response, and streaming behavior. The in-process HTTP fixture harness exercises the actual legacy router. Browser algorithms and the export model provide separate parity boundaries.

## Implemented foundation

- Native `GET /api/health` preserves `ok` and reports the loopback Node version when reachable. The field is null during standalone Spring startup. `GET /api/config` reads the same named configuration files with per-file fallbacks. Actuator health independently evaluates dependencies.
- The explicit local profile checks the remote address, Host and any Origin. It forwards only the 24 approved POST paths to a configured IPv4 loopback port, preserving query strings, browser-visible response headers, binary downloads, and NDJSON delivery. Existing extension lifecycle remains on Node.
- The cache wrapper derives keys from authenticated Entra tenant and object IDs and hashes the resource key. It requires a current authorization callback before reads, including hits. It uses JSON without polymorphic deserialization, per-family TTL, an entry size cap, explicit refresh and eviction, and direct provider loading if a Redis cache operation fails. Mutable inventories and provider authorization must be integrated before activation. Distributed refresh races and invalidation after policy changes need provider-level tests.
- Configure sessions and metadata in separate namespaces. The local compatibility mode creates no authenticated session and accepts no delegated grants. OIDC and token lifecycle integration remain separate. Live validation results and AS connection handles stay outside metadata Redis.

## Proposed implementation

- Compatibility controllers translate request and response DTOs and preserve field casing, ordering where observable, empty-versus-missing semantics, status envelopes, binary headers, and NDJSON terminal behavior. Domain models are internal. Stateful alias/config requests require a persistent tenancy and ownership decision before rollout.
- A validation strategy is selected by validation kind. Each strategy consumes a versioned, credential-free input descriptor and returns a result or typed failure. DAX and comparison helpers should remain deterministic and testable without a Spring context. Provider errors map to the public contract at the API boundary.
- Distinguish discovered item IDs from endpoint connection strings. Resolve one workspace/model pair, then verify read-only capability under the operator's delegated authorization. A stale grant or authorization failure becomes an explicit capability result or job state.
- For new async APIs, proposed states are `QUEUED`, `RUNNING`, `WAITING_FOR_AUTH`, `CANCELLATION_REQUESTED`, `CANCELLED`, `SUCCEEDED`, and `FAILED`. Commit claim and event sequence before invoking upstream APIs. Limit per-tenant and per-provider concurrency. Lease fencing protects the final write after worker loss. Cancellation is cooperative and should preserve confirmed progress under the chosen retention rules.
- Preserve browser-held offline notebook content. A recovered work item that lost an ephemeral input must request re-upload before proceeding.
- Logs correlate tenant-safe identifiers, job ID, request ID, operation, outcome and timing. Policy and permission failures receive actionable client messages with redacted details. Audit the actor, action and outcome independently of debug logs.

## Native migration increment

- Explicit profiles separate loopback legacy compatibility from Entra. The organization profile requires authentication, preserves default CSRF protection, and blocks legacy shared-file configuration and alias routes.
- Separate resource grants drive Fabric and Power BI discovery. Permit Power BI continuation links only on the original HTTPS origin and route. Fabric continuation tokens are encoded as data. The REST adapter refuses redirects and reports provider timing without labeling it by user or tenant.
- Saved cloud descriptors, usage and preferred module are written with tenant and owner sourced from OIDC claims. They remain preferences until provider access is checked. The Fabric workspace descriptor uses Redis cache-aside after a current provider read. Per-JVM striped synchronization bounds lock usage and avoids repeated loads for a cold cache key. Inventory-level revocation controls and cross-instance stampede handling remain pending.

Use [database design](database-design.md) for constraints and [sequence diagrams](sequence-diagrams.md) for proposed exchanges.

## Native demo query execution

The compatibility controller reads the request once using the shared body limit. A demo server selects the seeded Java model. Pivot requests build DAX before evaluating the demo query, so rule validation and error ordering follow the existing API. Requests targeting live servers in the local profile forward the original bytes to the loopback bridge. Entering the demo path requires the same profile security filters as the other compatibility routes. Demo responses use the existing `Cache-Control: no-store` response writer and skip PostgreSQL and Redis lookups for query results.

## Phase 1 persistence and package boundaries

- `SavedConnectionService` validates workspace descriptors and coordinates `UserProfileRepository`, `ConnectionDescriptorRepository` and `RecentConnectionRepository`.
- Saved connection and recent entities use composite tenant/owner keys and do not expose persistence entities through controllers.
- Job state, lease, event and result SQL remains isolated in `NotebookJobStore`. It intentionally retains `FOR UPDATE SKIP LOCKED`, lease fencing and retry state transitions.
- Controllers do not declare `JdbcTemplate`, `EntityManager`, `RedisTemplate` or repository dependencies.
- Computational comparison classes remain independently testable. Broader extraction of notebook and pipeline computational methods into dedicated engine classes is recorded as a remaining Phase 1 refinement.

