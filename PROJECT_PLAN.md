# Validation Simulator Enterprise Edition project plan

Phase 0 and the Spring foundation are complete. Native parity, identity, discovery, and connection persistence are the active migration tracks. The legacy oracle remains `db49548f8488c464d2fbe9e0466dd03ab635666a`. Use the [API tracker](docs/migration/api-tracker.md) and [cleanup tracker](docs/migration/cleanup-tracker.md) for per-operation status and retirement gates.

| Phase | Scope | Exit evidence |
| --- | --- | --- |
| 0. Baseline | Inventory 26 operations, freeze sanitized representative goldens, map all five workflows, run existing tests, document architecture and PoC prerequisites | [Phase 0 evidence](docs/testing/phase-0.md), [API contracts](docs/testing/legacy-api-contract.md), [differential plan](docs/testing/differential.md) |
| 1. Connectivity proof | Verify Entra browser and VS Code flows, Fabric and Power BI discovery, XMLA and manual Analysis Services paths. Independent of the foundation. | Verified capability and identity matrix, ADR updates, and rollout constraints. See the [Phase 1 proposal](docs/architecture/phase-1-proposal.md). |
| 2. Compatibility host | First checkpoint adds Maven/Spring Boot, PostgreSQL, JPA, Flyway, Redis, Docker Compose, static assets, and native health/configuration. An explicit local profile delegates the other 24 operations to Node. | Package and test the local host, verify Node parity, document infrastructure test gaps, and stop for review. CI promotion and extension rollout follow later. |
| 3. Deterministic parity | Port the approved groups for DAX, diagnostics, demo, imports, exports, model metadata/diff, and notebook/pipeline comparisons | Differential parity, canonical workbook checks, and existing frontend workflows |
| 4. Live providers and jobs | Integrate discovery, live providers, durable jobs, cancellation, isolation, resilience and observability | Tenant-backed live checks and PostgreSQL integration/recovery tests |
| 5. Pilot and cutover | Validate production-like load, packaging, browser/VS Code installations, compatibility, rollback, and operations | Sign-off for default backend switch. Legacy retirement requires separate explicit approval. |

The architecture and ADRs define the proposed boundaries. [HLD](docs/architecture/HLD.md) · [LLD](docs/architecture/LLD.md) · [Database design](docs/architecture/database-design.md) · [Sequence diagrams](docs/architecture/sequence-diagrams.md) · [ADRs](docs/adr/README.md)

The approved structural target uses package-by-feature with internal layers. The first refactor extracts the pivot service and engines while keeping legacy HTTP mappings stable. See [module dependencies](docs/architecture/module-dependencies.md) for the current boundary and remaining persistence work.

## Phase 1 checkpoint

Phase 1 structural work is implemented and verified, including feature-package controller moves, JPA saved-connection CRUD, retained specialized JDBC for job fencing, H2/Caffeine standalone infrastructure, and ArchUnit enforcement. No additional legacy operation migration or Node retirement is included. Proceeding to Phase 2 requires explicit approval.
