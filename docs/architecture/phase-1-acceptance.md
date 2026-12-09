# Phase 1 Architecture Acceptance

Date: 2026-12-09

## 1. Final package structure

```text
io.validationsimulator
  common/exception
  compatibility
  identity/{controller,service,dto}
  profile/{entity,repository,service}
  discovery/{controller,service,cache}
  connection/{controller,service,entity,repository,dto}
  jobs/{controller,service,entity,repository}
  modules/{pivot,filevalidation,semanticmodel,notebook,pipeline}/{controller,service,engine|parser}
  observability
```

## 2. Five business modules

| Module | Controller | Service | Computational/persistence component |
|---|---|---|---|
| Pivot | `modules.pivot.controller.PivotController` | `DemoPivotService` | `DaxGenerator`, `DemoModels`; live forwarding/provider service |
| Files | `filevalidation.controller.FileValidationController`, `WorkbookController` | `FileValidationService`, `WorkbookService` | `CsvExcelParser` |
| Semantic | `semanticmodel.controller.SemanticModelController` | `SemanticModelService` | `SemanticModelDiffEngine` |
| Notebook | `notebook.controller.NotebookController` | `NotebookService` | `NotebookComparisonEngine` |
| Pipeline | `pipeline.controller.PipelineController` | `PipelineService` | `PipelineComparisonEngine` |

## 3. Supporting module structures

- Identity: controller -> `IdentityService`.
- Saved connections/preferences: controller -> `SavedConnectionService` -> JPA repositories plus `UserProfileService`.
- Discovery: controller -> `DiscoveryService` -> `MicrosoftInventory` and tenant-scoped `MetadataCache`.
- Analysis Services: controller -> `AnalysisServicesService` -> `AnalysisServicesPool` and inventory.
- Durable jobs: controller -> `NotebookJobService` -> JPA repositories and specialized JDBC store.
- Audit: journal writes remain associated with durable job state transitions; JPA audit entity/repository inventory exists.

## 4. Controller-to-service mappings

`SavedConnectionsController`, `IdentityController`, `DelegatedDiscoveryController`, `AnalysisServicesController`, `NotebookJobController`, and all five business controllers use constructor-injected services. Controllers do not access JPA repositories, `JdbcTemplate`, Redis, provider clients, connection pools or live AS handles.

## 5. Service-to-repository mappings

| Service | Repository/Persistence |
|---|---|
| `SavedConnectionService` | `ConnectionDescriptorRepository`, `RecentConnectionRepository`, `UserProfileService` |
| `NotebookJobService` | `ValidationJobRepository`, `ValidationJobResultRepository`, `ValidationJobEventRepository`, `AuditEventRepository`, specialized `NotebookJobStore` |
| Discovery/cache services | Redis/Caffeine infrastructure, credential-free metadata cache |

## 6. JPA adoption evidence

JPA entities/repositories exist for `UserProfile`, `ConnectionDescriptor`, `RecentConnection`, `ValidationJob`, `ValidationJobResult`, `ValidationJobEvent`, and `AuditEvent`. Derived lookups preserve tenant/owner ownership. Standalone H2 startup discovers seven JPA repository interfaces.

## 7. SQL operations replaced

- User-profile and saved-preferences CRUD is behind `UserProfileService`/`UserProfileRepository`.
- Saved connection and recent connection CRUD is repository-backed.
- Notebook job status reads moved from `JdbcTemplate` joins to JPA job/result repositories.
- Notebook job event progress reads moved to `ValidationJobEventRepository`.
- Notebook submit profile bootstrap moved from native SQL to `UserProfileService.ensure`.

## 8. SQL retained and justification

`jobs.repository.NotebookJobStore` retains native PostgreSQL JDBC for:

- atomic idempotent notebook job upserts;
- `FOR UPDATE`/`FOR UPDATE SKIP LOCKED` claiming;
- worker lease acquisition and extension;
- monotonic fencing-token increments;
- expired/retry state transitions;
- cancellation and completion with tenant/owner/fence checks;
- atomic result/event/audit journal writes coupled to state transitions.

These operations require row locking, SKIP LOCKED, PostgreSQL upsert semantics, leases, and returning-clause state updates. Ordinary reads and CRUD remain JPA.

## 9. Architecture rules

The suite at [ArchitectureTest.java](../../backend/src/test/java/io/validationsimulator/architecture/ArchitectureTest.java) contains eight rules covering controller persistence/provider isolation, service/controller direction, repository/controller/service isolation, engine HTTP/persistence/provider isolation, engine Spring infrastructure isolation, and cycle-free business modules. Nested `..controller..`, `..service..`, `..repository..`, `..entity..`, `..engine..` and `modules(*)` packages are inspected.

## 10. Test commands and results

- Docker daemon: available (`28.3.2`).
- Compose: PostgreSQL 17 and Redis 7.4 were healthy on loopback ports `15432` and `16379`.
- JDK 21.0.8 `mvn clean verify -q`: passed, exit code 0.
- Surefire: 35 tests, 35 passed, 0 failed, 0 errors, 0 skipped.
- Foundation infrastructure: 4/4 PostgreSQL and Redis Testcontainers tests passed.
- H2/Caffeine standalone test: 1/1 passed.
- Entra flow test: 2/2 passed.
- ArchUnit: 8/8 rules passed.
- `npm test`: exit code 0; 12 run-tests, 61 workflow tests, 2 diagnose tests, and 62 Node test-runner subtests passed.
- Packaged JAR: standalone/local startup passed on JDK 21.0.8; `/api/health` returned `{"ok":true,"node":null}`.
- Live Microsoft connectivity: deferred for tenant credentials; mocked connectivity tests passed.

## 11. Golden Master

- Node replay: passed 43 HTTP exchanges across all 26 legacy operations and five algorithm fixture groups.
- Spring-JAR replay: passed 43 HTTP exchanges across all 26 legacy operations and five algorithm fixture groups.
- Node and Spring JAR replay outputs matched for API contracts, algorithms, response formats and existing forwarded behavior.

## 12. Files moved or created

Key additions include supporting services/DTOs, JPA job entities/repositories, moved supporting controllers, moved durable job persistence, and `ModuleEngineConfiguration`. Key modified files include centralized exception mapping and strengthened ArchUnit tests.

## 13. Remaining violations

- Live Fabric, Power BI, and Analysis Services verification is deferred because authorized Microsoft tenant credentials were unavailable.
- PostgreSQL/Redis integration is verified through Docker/Testcontainers.
- Live provider performance/load evidence and VSIX/release verification remain outside this Phase 1 scope.

## 14. Acceptance checklist

- [x] Five module structures preserved.
- [x] Supporting modules organized by internal layers.
- [x] Ordinary CRUD moved to JPA where appropriate.
- [x] Native JDBC retained only for justified concurrency operations.
- [x] Entities not exposed through REST APIs.
- [x] HTTP exceptions and computational exceptions separated.
- [x] Transaction boundaries and constructor injection reviewed.
- [x] Redis/Caffeine/PostgreSQL/H2/provider infrastructure remains separated.
- [x] ArchUnit coverage expanded and passing.
- [x] Maven, Java, Node, JAR, H2/Caffeine and JAR health verification performed.
- [x] PostgreSQL/Redis integration and Spring-JAR Golden Master replay.
- [ ] Live Microsoft verification due to tenant credentials.
- [x] No native API migration or Node retirement performed.
