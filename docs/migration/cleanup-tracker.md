# Repository cleanup tracker

Retirement requires all 26 operations to have native parity, live identity and connectivity verification, clean deployment without a Node backend, verified VS Code workflows and rollback, and final approval. Keep the legacy Git reference recoverable.

| Files or dependencies | Original purpose | Replacement and remaining consumers | Evidence and cleanup status |
| --- | --- | --- | --- |
| `backend/src`, `backend/pom.xml`, `backend/compose.yml` | Java backend, migrations, and infrastructure | Spring production path and its tests | Active |
| `server.js`, temporary Java forwarding controller, legacy upstream port | Node HTTP and migration transport | Thirteen operations are fully native. Four additional operations run natively for demo requests. Live requests on those four routes and all requests on nine other routes still use Node in the local profile. | Keep the remaining bridge and legacy HTTP server. |
| `lib/aliasstore.js` | Normalization plus atomic alias file writes | Java implements the route. Node still needs the store for the oracle and standalone fallback. `public/aliases.js` is active browser logic. | Backend-only candidate after retirement |
| `lib/notebooks.js`, `lib/pipelines.js` | Parsing, inventory and definition comparison | Java implements both inventories, notebook line diff and both direct comparisons. Reads, imports and batch still consume these modules. | Partial replacement. Retain. |
| `lib/dax.js` and `lib/demo.js` | Query generation and seeded demo data | Java handles DAX generation and seeded demo data for the four core demo routes. The Node DAX implementation still serves live requests and provides regression fixtures. | Keep for live fallback and parity verification. |
| Remaining `lib/`, including Excel, Power BI and Fabric modules | Legacy backend business rules and provider adapters | Native discovery clients exist. Legacy live routes, algorithms and workbook paths still consume Node. | Pending mapping and differential parity |
| `exceljs`, `diff` in npm dependencies | Legacy XLSX and definition comparisons | Native file ingestion, generic export and model word diff are available. Semantic model export, batch definitions and Node regression tooling still have consumers. | Partial replacement. Retain. |
| `public/`, React and Cytoscape dependencies, `src/connection-cards.jsx` | UI, client-side algorithms and graph assets | Existing browser and extension workflows | Active. Preserve. |
| `src/*.ts`, TypeScript, esbuild and VS Code package tooling | Extension, UI builds and packaging | Optional machine-configured Spring JAR launcher retains the Node default. Installed VS Code session, cookie and Entra handoff testing remain pending. | Active. Preserve. |
| `ps/` | PowerShell and ADOMD.NET integration | Legacy live validation and Spring's opt-in delegated XMLA connect and schema execution use the existing worker. | Active integration adapter. Retain. |
| `config/` | Connections, aliases and sample validation settings | Spring local configuration reads and alias writes share the same files. Node and browser also use defaults. | Shared. Review individually after org-scoped persistence. |
| `Start-ValidationSimulator.cmd` | Starts Node and opens the browser | Spring runbook available. Existing standalone workflow and rollback still use CMD. | Candidate after supported Spring launcher |
| `test/`, `test/phase0/`, Spring tests | Oracle, fixtures and regression evidence | Relevant fixtures and tests retain value after retirement. Archive the Node runner only after a recoverable reference and replacement replay. | Active regression assets |
| `dist/`, checked-in VSIX, PDF, package and ignore files | Build outputs, distributions and packaging configuration | Verify maintained release and build consumers when changing launch architecture. | Generated/distribution review pending |
| `docs/`, Markdown, resources and license | Architecture, KT, guides, imagery and licensing | Update obsolete instructions as runtime ownership changes. | Active |
