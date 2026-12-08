# Phase 0 baseline evidence

Reference commit `db49548f8488c464d2fbe9e0466dd03ab635666a`. The working tree was clean before Phase 0 additions. No tracked legacy file was changed. Phase 0 contains only documentation, synthetic fixtures, and isolated regression tooling.

## Executed checks

| Command | Actual result |
| --- | --- |
| `npm.cmd test` | Exit 0. 12 core, 61 workflow, 2 diagnostics, and 62 Node test cases passed. Total 137. |
| `powershell.exe -NoProfile -File test/xmla-parse.test.ps1` | Exit 0. 20 assertions passed, including sparse/null positional rowsets, empty response columns, error handling, truncation, and JSON serialization. |
| `powershell.exe -NoProfile -File test/adomd-auth.test.ps1` | Exit 0. Bearer authentication and expected failure scenarios passed using local ADOMD stubs. |
| `node test/export-smoke.js` | Exit 0. Generated the demo export workbook in the OS temporary directory. |
| `node test/phase0/baseline.cjs --record` | Exit 0. Recorded 41 HTTP exchanges across all 26 operations and five algorithm fixture groups against the reference. |
| `node test/phase0/baseline.cjs` | Exit 0. Replayed the committed Golden Master against the isolated Node service. |

Environment observed on December 8, 2026. Windows with Node 22.13.0 and Windows PowerShell available. Java 21.0.8 is installed. The default Java/Maven process used Java 24.0.2, so implementation must select the Java 21 toolchain explicitly. Maven 3.9.10 and PostgreSQL client 17.6 are installed. Docker CLI 28.3.2 reported an inaccessible user config in the sandbox. PostgreSQL server and Docker daemon readiness were outside the checks.

## Verified contract breadth

The [API inventory](legacy-api-contract.md) accounts for 26 operations. The Golden Master has one or more success cases per operation, plus validation, forbidden origin, unknown route, two NDJSON providers, a streamed pair failure, and the query-string JSON fallback. It captures demo and exact DAX, tolerance and month alignment, typed CSV/XLSX imports, precision-sensitive file comparison, model metadata/diff and reports, Fabric and local notebook operations, pipeline sync details, and workbook structure.

The file/config write targets are isolated. Fabric HTTP and Power BI metadata use synthetic responses, and prerequisite output uses a fixed simulation. Legacy code outside those seams handles provider processing and routing. The fixture records invented identifiers and public seeded demo values. It does not use repository connection settings or a live identity.

## Acceptance checklist

- [x] Verify the clean starting point and pin the reference revision.
- [x] Add project instructions, plan, HLD, LLD, database design, sequence diagrams, ADRs, KT, testing, performance, and interview notes.
- [x] Map the five workflow boundaries and browser/VS Code compatibility.
- [x] Capture representative successful HTTP contracts for 26 of 26 operations with synthetic inputs.
- [x] Capture exact DAX, tolerance and comparison outputs, workbook structure, and NDJSON behavior.
- [x] Record observed limits and error behavior with source-reviewed edges distinguished from replayed fixtures.
- [x] Run the standard Node suites, both PowerShell regressions, export smoke, and Golden Master replay.
- [x] Document differential verification and the Microsoft connectivity proof prerequisites.
- [x] Stop before Phase 1 or Spring initialization.

## Gaps and approvals

Live Microsoft and AS smoke were not run. A synthetic result is evidence about the application contract, while a live verification must demonstrate policy, licensing, roles, and the identity seen by each service. Real-browser and installed VSIX smoke, high-volume HTTP limit behavior, hosted identity, and numeric performance objectives remain later gates. Multi-pair interleaving and interrupted stream behavior rely on existing tests and the source contract rather than a single timing-sensitive snapshot.

Phase 1 requires approval to use sandbox tenant registrations and test consents, and access to an XMLA-enabled capacity, Azure AS, on-prem SSAS, and appropriate desktop/host paths. Any change to client-visible legacy auth, origin or route behavior, or to the retention of offline inputs requires separate review. See the [Phase 1 proposal](../architecture/phase-1-proposal.md).
