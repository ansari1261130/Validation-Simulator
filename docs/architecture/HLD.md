# High-level design

## Verified legacy topology

Browser and VS Code use the same loopback Node service. Node serves static assets and REST/NDJSON/XLSX responses. The browser contains pivot, file, and semantic-model comparison logic. Node owns DAX generation, source materialization, notebook/pipeline comparison, and export. Live Power BI runs over REST for ordinary pivot work, while manual AS and XMLA metadata use the PowerShell worker. Fabric definitions use Fabric REST. See the [boundary map](../kt/legacy-boundaries.md).

## Initial Spring foundation

The Java 21 application in `backend/` has compatibility, identity, profile, discovery cache, and observability packages. Spring Data JPA maps user profiles. Flyway provisions owned connection, job, event, result, and audit relations. Spring Session uses Redis with a separate namespace from Spring Cache metadata. Spring serves the packaged frontend and handles health and configuration locally. In the loopback-only `local` profile, the remaining legacy operations forward to Node. The default profile permits health endpoints and denies other requests pending OIDC integration.

## Target enterprise topology

The migration adds an opt-in Entra organization profile, an independent delegated discovery profile, and PostgreSQL persistence endpoints for saved cloud descriptors, recents and a preferred module. The legacy route split is tracked in [API migration](../migration/api-tracker.md). Live tenant capabilities and the VS Code browser handoff remain deployment gates.

One Java 21 Spring Boot application built with Maven will expose the same legacy surfaces plus versioned discovery and jobs APIs. A compatibility module delegates to validation features. Feature modules call typed ports for source access, persistence and export. PostgreSQL, JPA and Flyway manage state and migrations. Redis supports server-managed sessions and metadata. Spring Security will handle Entra OIDC and application authorization. An AS adapter will use the supported transport proved in Phase 1.

| Module | Responsibility |
| --- | --- |
| Compatibility | Legacy DTOs, errors, JSON and NDJSON, XLSX headers, health, and static assets |
| Identity and authorization | Entra login, delegated provider grants, tenant/caller ownership, CSRF, recovery after authentication challenges |
| Discovery and connections | Canonical IDs, pagination, folders, capability checks, automatic XMLA resolution, and manual connection descriptors |
| Validation features | Source-independent rules and strategy dispatch for Pivot, Files, Semantic Models, Notebooks, and Pipelines |
| Providers and exports | Power BI REST, Fabric REST, AS provider, CSV/XLSX ingestion and workbook output |
| Jobs and configuration | Durable work with leases, ordered progress and idempotency, configuration migration, and audit records |

Deployment will use Docker for Spring and PostgreSQL where suitable. A Windows/domain-connected AS adapter or local launcher may be required by integrated authentication and by local notebook folders. Resolve this after the connectivity proof. CI should reproduce executable artifacts, publish automated test evidence, and gate image promotion. Keep production-like provider data and secrets in the authorized environment. Plan rollback through backend selection before endpoint ownership moves.

Measure tenant-scoped job outcomes, recovery, auth challenges, throttling and latency through structured logs and operational metrics without logging bearer tokens, model source, DAX, or workbook content. Runtime requirements and measured observations belong in [performance evidence](../performance/README.md).

## Feature boundaries

Modules are organized by business feature with internal layers. The pivot module now owns demo orchestration and the pure DAX and demo engines. The compatibility adapter retains the legacy routes while live execution still uses the local Node bridge. See [module dependencies](module-dependencies.md) for current dependency and persistence boundaries.

## Phase 1 refactored structure

- Business HTTP adapters live under `modules/{pivot,filevalidation,semanticmodel,notebook,pipeline}/controller`.
- Pivot orchestration lives in `modules/pivot/service`, while DAX and demo models remain in `modules/pivot/engine`.
- Saved connection orchestration is in `connection/service`; JPA entities and repositories own ordinary connection and preference CRUD.
- `NotebookJobStore` is a dedicated jobs persistence component for specialized PostgreSQL atomic state transitions. Ordinary profile and connection CRUD uses JPA.
- Redis and Caffeine remain profile-selected metadata infrastructure.
- `LegacyForwardingController` remains the compatibility bridge and retains all existing Node routes and streaming behavior.
- ArchUnit tests run in the normal Maven lifecycle for controller persistence boundaries, engine isolation and repository/controller isolation.
