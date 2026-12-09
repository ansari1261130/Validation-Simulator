# Migration execution checklist

Last audited: 2026-12-09

## Phase 1 architecture checkpoint

- Phase 1 structural implementation is active.
- Native and compatibility controllers were moved into feature packages under `io.validationsimulator.modules.*`.
- All five validation features now expose thin controllers:
  - Pivot: controller → `DemoPivotService` → DAX/demo engines.
  - File: controller → `FileValidationService` → `CsvExcelParser`.
  - Semantic: controller → `SemanticModelService` → `SemanticModelDiffEngine`.
  - Notebook: controller → `NotebookService` → `NotebookComparisonEngine`.
  - Pipeline: controller → `PipelineService` → `PipelineComparisonEngine`.
- Saved-connection CRUD now uses Spring Data JPA entities and repositories behind `SavedConnectionService`.
- Notebook job SQL remains in `NotebookJobStore` because PostgreSQL atomic claiming and lease fencing require specialized JDBC.
- Central legacy HTTP exception mapping remains in `LegacyErrors`.
- ArchUnit tests enforce controller persistence boundaries, engine HTTP/persistence isolation, and repository/controller isolation.
- No legacy API operation was migrated or retired in this phase.

## Phase 2 Milestone 2.1

- Pivot native live migration is implemented for `/api/connect`, `/api/schema`, `/api/values`, and `/api/pivot`.
- Demo, Power BI REST, Azure Analysis Services, manual Analysis Services and SSAS connection modes use the existing Pivot architecture.
- Power BI REST uses `PowerBiRestProvider`; Azure/manual XMLA uses `AnalysisServicesPool`.
- The implemented native count is 17 of 26; nine operations remain forwarded.
- Live Microsoft credentials remain deferred and live tenant verification is not claimed.
- Maven clean verify passed 37 tests; Node and Spring Golden Master replay passed 43 exchanges across 26 operations.

## Completed supporting architecture audit

- Identity, discovery, connection, profile and notebook job supporting classes now use controller -> service boundaries.
- `SavedConnectionService` uses JPA connection/recent repositories and `UserProfileService` owns profile/preferences JPA access.
- New JPA repositories cover validation job metadata, results, events and audit entities.
- Ordinary job status/progress reads are repository-backed; the specialized job store retains native PostgreSQL SQL.
- Pure engines are framework-free and wired through `ModuleEngineConfiguration`.
- Central `ModuleValidationException` no longer contains HTTP status codes; HTTP mapping remains centralized.
- ArchUnit coverage expanded from four to eight rules, including engine provider isolation and business-module cycles.

## Audit summary

- Phase 0 baseline and the Spring foundation are present.
- Java 21 is the production/Maven target.
- Spring Boot, Maven, PostgreSQL, Flyway, JPA, Redis, Actuator, security and Testcontainers are configured.
- The Java suite passes 35 tests with no failures or skips, including 8 ArchUnit rules.
- Git has unrelated pre-existing modifications in extension, frontend and VSIX files. The audit did not revert or overwrite them.
- `db49548f8488c464d2fbe9e0466dd03ab635666a` remains the documented legacy oracle.

## API status

| Group | Current status | Evidence |
| --- | --- | --- |
| Health/config/prereqs/aliases/import/export | Native or native with local compatibility behavior | `NativePrerequisites`, `NativeFileImport`, `NativeWorkbookController`, `LegacyController`, `LegacyApiTest` |
| Demo connect/schema/values/pivot | Native for demo connections | `NativePivotController`, `DemoPivotService`, `DaxGeneratorTest`, `LegacyApiTest` |
| Live values/pivot | Forwarded to Node in the local profile | `LegacyForwardingController`, API tracker |
| Notebook inventory/import/diff/compare | Inventory/import/direct compare native; list/read/batch forwarded or unchanged | `NativeNotebookController`, `NativePipelineTest`, API tracker |
| Pipeline inventory/direct compare | Inventory/direct compare native; list/read/batch forwarded | `NativePipelineController`, `NativePipelineTest` |
| Semantic metadata/diff/export | Word diff native; metadata and export forwarded | `NativeMetadataController`, `NativeModelDiffController`, API tracker |
| Identity/discovery/saved connections | Implemented behind Entra/discovery profiles | `IdentityController`, `DelegatedDiscoveryController`, `SavedConnectionsController`, foundation tests |
| Delegated XMLA discovery | Implemented with approved endpoint and process pool controls | `DelegatedAnalysisServices`, `AnalysisServicesPool`, delegated/discovery tests |

No native-to-forwarded route retirement has occurred. Retirement remains blocked on explicit approval.

## Completed infrastructure

- Flyway V1 creates tenant-scoped profiles, connection descriptors, recent connections, durable jobs, events, results and audit records.
- JPA repository support exists for user profiles.
- Redis supports enterprise sessions and metadata caches.
- An opt-in `standalone` profile supports H2 with JPA table creation and Caffeine metadata caches.
- Redis, Redis sessions and Redis repositories are excluded in the standalone profile.
- `StandaloneInfrastructureTest` verifies H2, JPA profile persistence and Caffeine cache wiring.
- PostgreSQL and Redis Testcontainers coverage passes.
- Durable notebook jobs use tenant/owner authorization, idempotency, leases, fencing, retries, cancellation and audit events.
- `NotebookJobStore` and `NotebookJobWorker` are active only for `entra & jobs`.
- VS Code has an optional Spring JAR launcher and retains Node as the default.
- 43-exchange and separate Node regression evidence are documented in `api-tracker.md` and `backend/README.md`.

## Known gaps and blockers

1. Live Analysis Services, Fabric and Power BI behavior still requires Microsoft tenant credentials and live verification.
2. Native values and pivot execution for live providers remain pending.
3. Detailed semantic metadata loading and workbook export remain forwarded.
4. Notebook list/read and pipeline list/read/batch routes remain forwarded or legacy-dependent.
5. The compatibility package still contains orchestration and persistence adapters rather than the final complete feature-layer extraction.
6. ArchUnit controller, engine and repository rules are active; broader module/cycle coverage remains a future refinement.
7. Standalone H2/Caffeine wiring is configured, but standalone durable jobs and broader saved-connection coverage need expansion.
8. H2 is a target profile capability, not a PostgreSQL replacement.
9. VS Code installed-session, Entra cookie, Spring lifecycle and self-contained VSIX verification need release environments.
10. Live performance benchmarking and production load evidence are pending.
11. Legacy Node cleanup and route retirement are blocked by the final retirement gate.

## Verification evidence

- Java: JDK 21.0.8 `mvn clean verify` — 35 tests passed, 0 failures, 0 errors, 0 skips.
- Maven infrastructure test includes PostgreSQL and Redis Testcontainers.
- JDK 21.0.8 clean Maven verification passed 35 Java tests, including 8 ArchUnit rules.
- The packaged JAR passed a standalone/local startup health smoke check on JDK 21.
- Existing Node suite passed: 12 run-tests, 61 workflow tests, 2 diagnose tests, and 62 Node test runner subtests.
- API tracker documents 17 fully native operations and nine forwarded operations after Milestone 2.1.
- Existing Node and PowerShell verification commands remain listed in [backend/README.md](../../backend/README.md).

## Next reversible implementation action

- Preserve existing Node forwarding and business behavior.
- Stop at the Phase 1 completion gate. Do not migrate additional legacy APIs or retire Node until explicit Phase 2 approval.
- Optional remaining Phase 1 refinement: extract notebook/pipeline computational methods into dedicated engine classes and broaden module/cycle enforcement.
