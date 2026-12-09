# Phase 2 Milestone 2.1

Date: 2026-12-09

## Scope

Milestone 2.1 completes native implementation of the four Pivot routes:

- `POST /api/connect`
- `POST /api/schema`
- `POST /api/values`
- `POST /api/pivot`

## Implementation

- [PivotController.java](../../backend/src/main/java/io/validationsimulator/modules/pivot/controller/PivotController.java) remains the thin HTTP adapter.
- [LivePivotService.java](../../backend/src/main/java/io/validationsimulator/modules/pivot/service/LivePivotService.java) orchestrates demo and live Pivot operations.
- [DaxGenerator.java](../../backend/src/main/java/io/validationsimulator/modules/pivot/engine/DaxGenerator.java) preserves exact DAX generation.
- [PowerBiRestProvider.java](../../backend/src/main/java/io/validationsimulator/connection/PowerBiRestProvider.java) implements Power BI REST workspace, dataset, schema and executeQueries operations.
- [AnalysisServicesPool.java](../../backend/src/main/java/io/validationsimulator/connection/AnalysisServicesPool.java) retains the existing managed PowerShell/ADOMD worker pool for Azure and manual Analysis Services servers.
- [DelegatedAnalysisServices.java](../../backend/src/main/java/io/validationsimulator/connection/DelegatedAnalysisServices.java) uses server-managed Entra grants for delegated connect, schema, values and pivot.

## Native count

- 17 of 26 operations are implemented natively.
- Nine operations remain forwarded to Node.
- Live Microsoft tenant verification remains deferred.

## Regression evidence

- JDK 21.0.8 `mvn clean verify -q`: 37 passed, 0 failures, 0 errors, 0 skipped.
- Docker PostgreSQL and Redis containers remained healthy.
- Eight ArchUnit rules passed.
- Node suite passed: 12 run-tests, 61 workflow tests, 2 diagnose tests and 62 Node test runner subtests.
- Direct Node Golden Master: 43/43 exchanges passed.
- Packaged Spring JAR Golden Master: 43/43 exchanges passed.
- Live Microsoft transport tests are mocked; no live credential-based verification is claimed.
