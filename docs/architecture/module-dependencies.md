# Module dependencies

The backend uses a modular monolith with package-by-feature and internal layers.

| Entry point | Service | Engine or persistence |
| --- | --- | --- |
| `modules.pivot.controller.PivotController` | `modules.pivot.service.DemoPivotService`, `modules.pivot.service.LivePivotService` | DAX/demo engines; `PowerBiRestProvider`; `AnalysisServicesPool` |
| `modules.filevalidation.controller.FileValidationController` | `modules.filevalidation.service.FileValidationService` | `modules.filevalidation.parser.CsvExcelParser` |
| `modules.semanticmodel.controller.SemanticModelController` | `modules.semanticmodel.service.SemanticModelService` | `modules.semanticmodel.engine.SemanticModelDiffEngine` |
| `modules.notebook.controller.NotebookController` | `modules.notebook.service.NotebookService` | `modules.notebook.engine.NotebookComparisonEngine` |
| `modules.pipeline.controller.PipelineController` | `modules.pipeline.service.PipelineService` | `modules.pipeline.engine.PipelineComparisonEngine` |
| Saved connections/preferences | `connection.controller.SavedConnectionsController` -> `connection.service.SavedConnectionService` | `connection.repository.*`; `profile.UserProfileService` -> `profile.UserProfileRepository` |
| Identity | `identity.controller.IdentityController` -> `identity.IdentityService` | OIDC principal only |
| Workspace discovery | `discovery.controller.DelegatedDiscoveryController` -> `discovery.DiscoveryService` | `discovery.MicrosoftInventory`; `discovery.cache.MetadataCache` |
| Analysis Services | `connection.controller.AnalysisServicesController` -> `connection.AnalysisServicesService` | `connection.AnalysisServicesPool`; `discovery.MicrosoftInventory` |
| Durable notebook jobs | `jobs.controller.NotebookJobController` -> `jobs.service.NotebookJobService` | JPA job/result/event repositories; `jobs.repository.NotebookJobStore` for atomic PostgreSQL operations |
| `compatibility.NativePivotController` | `modules.pivot.service.DemoPivotService` | `modules.pivot.engine.DaxGenerator` and `DemoModels`. Demo models are deterministic and in memory. |
| Live pivot routes | `LivePivotService` | Power BI REST provider or Analysis Services pool/PowerShell worker |
| Delegated connect/schema/values/pivot | `connection.DelegatedAnalysisServices` | Server-managed Power BI grant, REST provider or `AnalysisServicesPool` |
| Offline notebook jobs | `jobs.controller.NotebookJobController` -> `jobs.service.NotebookJobService` -> `jobs.service.NotebookJobWorker` | JDBC store for atomic claiming, lease fencing and state transitions |

The HTTP adapter retains request limits, response serialization and live routing. The pivot service orchestrates the demo flow. Engines are plain Java/Jackson classes created by `modules.ModuleEngineConfiguration`; they have no Spring, servlet, persistence or provider dependencies.

JPA repositories cover profiles, connections, recent connections, durable job metadata, job results, job events and audit entities. Native JDBC remains in `jobs.repository.NotebookJobStore` only for PostgreSQL-specific atomic operations.

ArchUnit enforces controller persistence/provider isolation, service/controller direction, repository/controller/service isolation, engine isolation, and cycle-free feature packages. Spring Modulith is not introduced.

## Phase 1 freeze verification

- Docker 28.3.2 was available.
- PostgreSQL 17 and Redis 7.4 Compose containers were healthy.
- JDK 21.0.8 `mvn clean verify -q` passed 35 tests with zero skips.
- All eight ArchUnit rules passed.
- Node regressions and both 43-exchange Golden Master paths passed.
- Live Microsoft verification remains deferred for authorized credentials.
