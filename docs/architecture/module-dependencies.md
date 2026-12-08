# Module dependencies

The backend uses a modular monolith with package-by-feature and internal layers. The first structural increment extracts the pivot engines and demo orchestration from the compatibility package.

| Entry point | Service | Engine or persistence |
| --- | --- | --- |
| `modules.pivot.controller.PivotController` | `modules.pivot.service.DemoPivotService` | DAX/demo engines; local live forwarding adapter |
| `modules.filevalidation.controller.FileValidationController` | `modules.filevalidation.service.FileValidationService` | `modules.filevalidation.parser.CsvExcelParser` |
| `modules.semanticmodel.controller.SemanticModelController` | `modules.semanticmodel.service.SemanticModelService` | `modules.semanticmodel.engine.SemanticModelDiffEngine` |
| `modules.notebook.controller.NotebookController` | `modules.notebook.service.NotebookService` | `modules.notebook.engine.NotebookComparisonEngine` |
| `modules.pipeline.controller.PipelineController` | `modules.pipeline.service.PipelineService` | `modules.pipeline.engine.PipelineComparisonEngine` |
| Saved connections | `connection.service.SavedConnectionService` | JPA connection/recent/profile repositories |
| Durable notebook jobs | `jobs.NotebookJobWorker` | `jobs.NotebookJobStore` with PostgreSQL JDBC |
| `compatibility.NativePivotController` | `modules.pivot.service.DemoPivotService` | `modules.pivot.engine.DaxGenerator` and `DemoModels`. Demo models are deterministic and in memory. |
| Live pivot routes in the local profile | Legacy forwarding adapter | Node with the existing provider and manual connection paths |
| Delegated connect and schema | `connection.DelegatedAnalysisServices` | Server-managed Power BI grant and `AnalysisServicesPool` with the existing PowerShell worker. No repository. |
| Saved connections and preferences | Controller currently owns orchestration | JDBC queries and PostgreSQL JSONB upserts. Extract persistence and retain atomic writes during the JPA review. |
| Offline notebook jobs | Existing job controller and worker | JDBC job store with PostgreSQL atomic claiming, lease fencing and state updates |

The HTTP adapter retains request limits, response serialization and live routing. The pivot service orchestrates the demo flow. The engines depend on Jackson's JSON tree model and the Java standard library. They have no Spring or servlet dependencies. The DAX fixture test lives alongside the engine namespace.

Use the existing package and test conventions for incremental moves. ArchUnit is a candidate for enforcing controller, service and engine dependencies across modules. Spring Modulith would also need explicit detection of nested feature packages and is deferred. Automated architecture-wide enforcement is pending.
