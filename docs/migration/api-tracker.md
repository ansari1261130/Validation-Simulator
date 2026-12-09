# API migration tracker

Baseline reference `db49548f8488c464d2fbe9e0466dd03ab635666a`. Native indicates a Spring route. Forwarded indicates that the local rollback bridge still invokes Node.

| # | Method and path | Status |
| --- | --- | --- |
| 1 | GET /api/health | Native |
| 2 | GET /api/config | Native in local profile |
| 3 | POST /api/connect | Native for demo, local/manual and delegated Power BI XMLA connections. |
| 4 | POST /api/prereqs | Native in local profile |
| 5 | POST /api/schema | Native for demo, local/manual and delegated Power BI XMLA connections. |
| 6 | POST /api/values | Native for demo, Power BI REST, Azure/on-premises Analysis Services. |
| 7 | POST /api/pivot | Native for demo, Power BI REST, Azure/on-premises Analysis Services. |
| 8 | POST /api/aliases | Native in local profile |
| 9 | POST /api/files/import | Native |
| 10 | POST /api/models/metadata | Forwarded |
| 11 | POST /api/models/diff | Native |
| 12 | POST /api/models/export | Forwarded |
| 13 | POST /api/notebooks/list | Forwarded |
| 14 | POST /api/notebooks/import | Native |
| 15 | POST /api/notebooks/read | Forwarded |
| 16 | POST /api/notebooks/inventory | Native |
| 17 | POST /api/notebooks/diff | Native |
| 18 | POST /api/notebooks/compare | Native |
| 19 | POST /api/notebooks/compare-batch | Forwarded |
| 20 | POST /api/fabric/folders | Forwarded |
| 21 | POST /api/pipelines/list | Forwarded |
| 22 | POST /api/pipelines/read | Forwarded |
| 23 | POST /api/pipelines/inventory | Native |
| 24 | POST /api/pipelines/compare | Native |
| 25 | POST /api/pipelines/compare-batch | Forwarded |
| 26 | POST /api/export | Native |

The native alias and inventory paths share the original ordering and matching rules. The org profile keeps legacy local alias and configuration files inaccessible pending scoped storage. New identity and saved connection endpoints are outside the legacy count.

## Increment verification

## Milestone 2.1

- `POST /api/connect`, `/api/schema`, `/api/values`, and `/api/pivot` are native for demo and live implementations.
- Power BI `powerbi://` endpoints use `PowerBiRestProvider` with executeQueries.
- Azure `asazure://` and manual Analysis Services endpoints use `AnalysisServicesPool` and the existing PowerShell/ADOMD worker.
- Delegated Enta execution uses the server-managed Power BI grant.
- Local/manual execution preserves pasted-token and Windows-integrated behavior.
- Live Microsoft tenant verification remains deferred; mocked provider and worker tests cover transport dispatch.
- Milestone 2.1 implementation count: 17 fully native operations and nine forwarded operations.
- JDK 21.0.8 Maven verification passed 37 tests with zero failures, errors or skips.
- The packaged JAR and direct Node each passed 43 Golden Master exchanges covering all 26 operations.

### Previous checkpoint

- At the previous checkpoint, thirteen legacy operations had native routes in the local compatibility profile. The other thirteen used the loopback Node bridge.
- Java 25 verification passed 23 tests with no skips, including mocked identities and providers, PostgreSQL job recovery and cancellation, connection isolation and CSV precision.
- The packaged Spring app and direct Node each passed the 43-exchange fixture suite covering all 26 routes. The prerequisite scan was also compared directly with Node on the same host. The existing 137 Node tests and both PowerShell regression scripts passed.
- The expanded oracle includes a truncated embedded pipeline document and a missing-activities case. The native handler preserves the tested EOF wording and error payload. Other malformed JSON diagnostics still need dedicated parity fixtures.
- The new asynchronous notebook job and delegated XMLA catalog endpoints are versioned additions outside the 26-route count. Existing synchronous and NDJSON comparison contracts retain their original routes.
