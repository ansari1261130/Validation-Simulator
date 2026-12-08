# Validation Simulator: Documentation

Labels used below:
- **[Verified]**: confirmed in the source code or in the automated tests.
- **[Assumption]**: reasonable but not checked against a live system.
- **[Risk]**: a security or data-handling concern to review.

---

## 1. Overview

Validation Simulator is a local, browser-based tool for comparing data and definitions between two Power BI / Analysis Services semantic models, and between two uploaded CSV/XLSX files.

**Problem it solves**
- Checking that a Private, UAT, or Prod model returns the same numbers for the same slice of data, without writing DAX by hand.
- Finding which measures, tables, columns, or relationships changed between two model versions.
- Reconciling two spreadsheet extracts row by row, with clear missing and mismatch reports.

**Modules (top navigation)**
1. **Pivot Validation**: compares pivot results from Model A and Model B.
2. **Excel / CSV Comparison**: compares two uploaded files.
3. **Semantic Model Comparison**: compares measures, DAX, descriptions, tables, columns, and relationships.
4. **Notebook Comparison**: lists Fabric/local notebooks recursively or imports offline `.ipynb`/`.py` files in ten-file batches. Matches notebook names independently of folders, handles duplicate names manually, displays lakehouse IDs/names, and offers changed-cell or full-notebook colored views with cell/line navigation. Uploads remain in memory; lakehouse metadata does not affect code sync status. See [Notebook comparison](README.md#notebook-comparison).
5. **Pipeline Comparison**: compares Fabric Data Factory pipeline definitions and activities without execution. See [Pipeline comparison](README.md#pipeline-comparison) for matching, synchronization rules and permissions.

Model display labels and exports append **- Source** / **- Target** to distinguish identical model names. Power BI definitions fall back from `INFO.VIEW` to read-only XMLA DMVs through an explicit ADOMD bearer-token connection when DAX expressions are unavailable; XMLA access and metadata permissions are still required. The sidebar and embedded module tabs share navigation state.

Pivot and Semantic Model Comparison share connection-card headers and discovery, with separate field/definition loaders and results. Model comparison shows an overall definition sync status. Notebook/pipeline rows expand code differences on demand; bulk definition checks use ten-pair batches with at most two pairs in flight. Cancellation prevents subsequent batches after the active batch finishes. Failed definition reads remain explicit errors, never in-sync results.

**[Verified]** Runs as a Node.js HTTP server on `127.0.0.1` (default port 5179) that serves a static web UI and a JSON API under `/api/`. Start with `Start-ValidationSimulator.cmd` or `npm.cmd start`.

---

## 2. Architecture

```mermaid
flowchart LR
  subgraph Browser["Browser (public/)"]
    UI1[Pivot Validation UI<br/>builder.js, pivot-ui.js, results.js]
    UI2[Excel / CSV UI<br/>file-ui.js, file-compare.js]
    UI3[Semantic UI<br/>semantic-ui.js, model-compare.js]
    LS[(localStorage<br/>saved layout, server names, BIM)]
    W[Web Worker<br/>file-worker.js]
  end
  subgraph Server["Node server (server.js, 127.0.0.1)"]
    API[/api/* routes/]
    DAX[lib/dax.js<br/>builds DAX from specs]
    FILES[lib/file-import.js<br/>CSV / XLSX parser]
    META[lib/model-metadata.js<br/>live metadata + diff]
    XLSX[lib/xlsx.js<br/>Excel writer]
    LIVE[lib/live.js<br/>token + worker bridge]
    PBI[lib/pbirest.js<br/>Power BI REST]
    CFG[(config/aliases.json)]
  end
  subgraph External["External services / local tools"]
    PBIAPI[(Power BI REST API<br/>executeQueries)]
    PS[PowerShell workers<br/>ps/asworker.ps1, ps/gettoken.ps1]
    AAS[(SSAS / AAS<br/>XMLA / DMV)]
    AZ[Az.Accounts or Azure CLI<br/>cached sign-in]
  end
  UI1 --> API
  UI2 --> API
  UI3 --> API
  UI2 --> W
  UI1 & UI2 & UI3 --> LS
  API --> DAX & FILES & META & XLSX & CFG
  META --> LIVE
  API --> LIVE
  LIVE -->|powerbi:// servers| PBI --> PBIAPI
  LIVE -->|asazure:// or on-prem| PS --> AAS
  LIVE --> PS
  PS --> AZ
```

**Component summary [Verified]**
| Area | Files | Responsibility |
|---|---|---|
| HTTP server | `server.js` | Host/Origin check, static files, 100 MB body cap, JSON routes, XLSX download |
| Live bridge | `lib/live.js`, `ps/*.ps1` | Token acquisition, PowerShell worker for Analysis Services |
| Connection UI | `src/connection-cards.jsx`, `public/connection-cards.js` | Locally bundled React connection cards; existing workflow functions own connection state, with React updates for dynamic control availability |
| Power BI | `lib/pbirest.js` | Read-only `executeQueries` over REST |
| Pivot DAX | `lib/dax.js` | Builds DAX on the server from the client's pivot spec |
| Files | `lib/file-import.js`, `public/file-worker.js`, `public/file-compare.js` | Parse CSV/XLSX on the server; compare in a worker in the browser |
| Semantic | `public/model-compare.js`, `lib/model-metadata.js` | BIM parsing, live metadata, classification, diffs |
| Excel output | `lib/xlsx.js` | Writes `.xlsx` with multiple sheets and rich-text colours |
| Demo | `lib/demo.js` | Synthetic data used by "Try demo" |

**Integrations [Verified]**: Power BI REST API (`api.powerbi.com`), Analysis Services through the PowerShell worker, Az.Accounts or Azure CLI for sign-in, ExcelJS (XLSX reading), `diff` (word-level DAX/description diffs).

`npm run compile` builds the extension and the React connection-card bundle using esbuild. React is served locally, not loaded from a CDN. Model Comparison shares server discovery and can reuse an in-memory pasted token from an active Pivot connection on the same server, without overriding its own explicit token. Full model-definition loading and XMLA permissions remain independent of Pivot schema loading.

Notebook/pipeline batch routes accept `stream: true` for newline-delimited JSON start/result/completion events. The UI reports actual finished-pair counts and elapsed time within each ten-pair batch; ordinary JSON responses remain available to existing callers. Two-pair concurrency, result order and cancellation-after-active-batch behavior are preserved. Fabric authorization failures retain failed status and display actionable guidance with collapsed technical details.

**Data stores [Verified]**: no database. State lives in browser memory and `localStorage`. The server keeps tokens in memory (`tokenCache`) and writes only `config/aliases.json`.

---

## 3. Features

| Feature | What it does |
|---|---|
| Live or demo connections | Connects Model A and B to Power BI (`powerbi://`) or Analysis Services (`asazure://`, on-prem). Demo mode uses synthetic data. |
| Pivot builder | Drag-and-drop Filters, Rows, Columns, Values; each item is an A/B pair. |
| Bulk Include/Exclude filters | Paste IDs separated by commas, spaces, or new lines; exclusions compile into DAX. Up to 100,000 values. |
| Tolerance-based comparison | OK / warn / fail thresholds for numeric differences. |
| Excel / CSV comparison | Three modes: all matching columns, selected/mapped columns, specific values. Keys align rows. |
| Missing and duplicate handling | Missing in File 1/2, Missing Column, ambiguous duplicate keys, and null keys are reported separately. |
| Measure comparison | Exact full-name matching; Identical, Definition Updated, DAX Updated, Both Updated, Missing; formatting-only and metadata-only classes. |
| Side-by-side diffs | Word-level red/green changes for DAX and descriptions, computed on demand. |
| Structure comparison | Tables, columns, and relationships with Identical / Changed / Missing status. |
| Excel export | Pivot results, file comparison (Summary, File 1, File 2), and model comparison (Summary, Identical, Updated, Missing). |
| Saved configuration | Layout, filters, and server/database names saved in the browser; JSON import/export. |

**[Verified]** Test suite: 98 automated tests (`npm.cmd test`) covering DAX generation, workflow regressions, file comparison, and model comparison.

---

## 4. Benefits

- **Faster reconciliation:** one pivot spec runs against both models, so differences show without manual DAX.
- **Clear change reports:** each measure, column, or relationship has one status and, for text, the exact changed words.
- **Read-only design:** neither source model is modified. Power BI calls use `executeQueries`, and the Analysis Services path issues query and DMV reads only (see Section 6 for the enforcement caveat).
- **Repeatable exports:** saved layouts and Excel outputs with stable sheet names support sign-off and audit trails.
- **Low setup:** a single Node process on the user's machine; no database or cloud deployment.

**Practical example**
> Compare `Private` and `Prod` models: connect both, run the Semantic Model Comparison, filter to "DAX Updated", expand `Net New Revenue`, and see that only `1.1` changed to `1.2` in the expression. Export the four sheets to attach to the release ticket.

---

## 5. Limitations

**Platform and dependencies [Verified]**
- Windows-only: the server starts `powershell.exe` for sign-in and Analysis Services.
- Live Power BI or Azure AS sign-in needs `Az.Accounts` or Azure CLI, or a pasted access token.
- On-prem Analysis Services needs the `SqlServer` PowerShell module (`Ensure-SqlServerModule` in `ps/asworker.ps1`).
- Node.js 22.2 or later (`engines` in `package.json`).

**Functional limits [Verified]**
- Pivot results default to 50,000 rows per query; Power BI executeQueries is capped at 100,000 rows.
- File comparison: 25 MB per file, 100,000 records and 2,000,000 cells per workbook; legacy `.xls` is not supported.
- Semantic comparison: 50,000 measures per model; BIM up to 25 MB; Excel cells limited to 32,767 characters.
- DAX comparison is token-based. It is not proof that two expressions are logically equivalent.
- Inline diffs have a 1.5 s timeout and 2,000,000 combined characters; very large changes show the originals without a diff.

**Unverified or assumed [Assumption]**
- Live Power BI and SSAS metadata queries (`INFO.VIEW.*`, `$SYSTEM.TMSCHEMA_*`) are tested only with stubbed providers. Column and DMV field names, and numeric cardinality codes for SSAS, must be checked against a real model before relying on them.
- Performance with very large live models has not been measured against real sources.

**Operational [Assumption]**
- Single user, single machine. No shared state, scheduling, or history.
- `npm audit` could not be completed because the registry returned HTTP 429.

---

## 6. Security and Data Privacy

### 6.1 Verified controls

- **Loopback binding [Verified]:** `server.listen(PORT, '127.0.0.1')`.
- **Host header check [Verified]:** requests must have `Host` of `localhost` or `127.0.0.1`. This blocks DNS-rebinding attacks.
- **Origin check [Verified]:** if an `Origin` header is present, it must be localhost. This blocks cross-site browser requests from other websites.
- **Body cap [Verified]:** 100 MB per request.
- **Tokens not persisted in browser storage [Verified]:** `snapshot()` in `public/core.js` omits `token`, and the semantic UI keeps tokens in memory only.
- **Read-only Power BI [Verified]:** `lib/pbirest.js` makes only GET calls for workspace and dataset lookup and POST calls to `executeQueries` (DAX `EVALUATE`). It has no write endpoints.
- **Server-built DAX [Verified]:** `/api/pivot` takes a pivot *spec* and builds DAX on the server; the browser does not send raw DAX for pivots.
- **Synthetic demo [Verified]:** "Try demo" uses `lib/demo.js` and does not contact any server.

### 6.2 Risks

| # | Risk | Where | Why it matters |
|---|---|---|---|
| R1 | **No API authentication.** Any local process can call `http://127.0.0.1:5179/api/*`. Non-browser clients send no `Origin`, so the origin check does not stop them. | `server.js` | Malware or another user session on the same machine could read model metadata through the API. **[Risk]** |
| R2 | **Tokens transit and sit in server memory.** Pasted or acquired access tokens are sent in POST bodies to localhost and cached in `tokenCache` until expiry. | `lib/live.js` | A memory dump or local process could reuse a bearer token. **[Risk]** |
| R3 | **Analysis Services worker does not enforce read-only.** `asworker.ps1` executes any command passed to it. Read-only behaviour depends on the server only sending `EVALUATE` and DMV `SELECT` queries. | `ps/asworker.ps1` | A future code change or a direct local call could send a write command under the user's own rights. **[Risk]** |
| R4 | **Unescaped server value in the AS connection string.** `Data Source=$server` is not escaped (the catalog is escaped). | `ps/asworker.ps1` | A crafted server value could add connection-string parameters. Input is typed by the local user, so impact is limited. **[Risk]** |
| R5 | **BIM content is stored in browser `localStorage`.** When a project is saved, the `bim` field (table names, columns, and full measure DAX and descriptions) is included. | `public/core.js` snapshot | Business logic and metadata persist in the browser profile until cleared. **[Risk]** |
| R6 | **Exports contain sensitive data.** Excel and JSON exports include revenue values, partner IDs, DAX, and descriptions. Files are unencrypted and saved to the Downloads folder. | `lib/xlsx.js`, export routes | Files can be shared or left behind. **[Risk]** |
| R7 | **Error messages can echo query content.** DAX error text (up to 500 characters) and server names are returned to the UI. | `lib/pbirest.js`, `server.js` | Screenshots or support requests may reveal model structure. **[Risk]** |
| R8 | **Untrusted uploads are parsed.** XLSX files are parsed with ExcelJS on the server. Size limits exist, but parsing has not been fuzz-tested. | `lib/file-import.js` | A malformed workbook could consume memory or CPU. **[Risk]** |
| R9 | **Plain-text config.** `config/aliases.json` is written without encryption. | `lib/aliasstore.js` | Contains only alias names, but the same pattern would be unsafe for credentials. **[Assumption]** |
| R10 | **No Content-Security-Policy or `X-Content-Type-Options` header** is set in `server.js`. | `server.js` | Defence-in-depth is missing. The UI builds DOM with `h()` and does not use `innerHTML` (0 matches in `public/`), which reduces XSS risk. **[Verified]** |
| R11 | **Startup uses `--use-system-ca`.** The server trusts the Windows certificate store, including corporate proxy roots. | `package.json`, `Start-ValidationSimulator.cmd` | Expected in corporate networks, but it widens the trusted CA set. **[Verified]** |

### 6.3 Where sensitive information can appear

- Browser `localStorage` (R5), downloaded exports (R6), on-screen error text (R7), and the server process memory (R2).
- Access tokens are never written to disk by this app. Azure CLI and Az.Accounts keep their own token caches, which are outside this application's control. **[Assumption]**

### 6.4 Recommendations

1. Add a per-run random token that the UI sends in a header, so only the served page can call the API (addresses R1).
2. Add an allow-list in `asworker.ps1` that permits only `EVALUATE` and `SELECT ... FROM $SYSTEM.` (addresses R3).
3. Escape or validate the server string before it is placed in the connection string (R4).
4. Add a "do not store BIM in browser" option, and clear `localStorage` on exit (R5).
5. Add `Content-Security-Policy` and `X-Content-Type-Options: nosniff` headers (R10).
6. Complete `npm audit` when the registry allows it.

---

## 7. Navigation-wise Documentation

### 7.1 Header actions (top bar)

| Button | Purpose | Underlying behaviour [Verified] |
|---|---|---|
| Try demo | Loads synthetic models | Sets `demo:` servers; `lib/demo.js` returns synthetic results, no network |
| Export JSON / Import JSON | Save or restore the pivot layout and sources | `snapshot()` (no tokens; includes BIM if loaded) |
| Clear | Clears the pivot layout and results; connections stay | `clearLayout()` in `public/main.js`, then `persist()` |
| Reset | Asks for confirmation, then clears connections, layout, and results and reloads the page | `resetAll()`: removes the `localStorage` entry, then `location.reload()` |

```mermaid
flowchart LR
  B[Header buttons] --> D[Try demo] --> DEMO[lib/demo.js<br/>synthetic data]
  B --> J[Export / Import JSON] --> SNAP["snapshot() without tokens"]
  B --> C[Clear] --> LAY[clear layout and results]
  B --> R[Reset + confirm] --> LS[(localStorage removed)] --> RL[page reload]
```

### 7.2 Pivot Validation

**Purpose:** Compare pivot results from two models for the same filters, rows, columns, and measures. Shows matched, warned, and failed cells.

**Related components:** `builder.js` (connections and field lists), `pivot-ui.js` (drag-drop), `results.js` (tables and tolerance statuses), `lib/dax.js` (DAX generation), `lib/diagnose.js` (friendly errors), `public/bulk-filter.js` (pasted lists).

**Flow [Verified]**
1. Connect each side: `POST /api/connect` (catalog list).
2. Load fields: `POST /api/schema` (cached 15 minutes per connection).
3. Search members: `POST /api/values`.
4. Generate and run: `POST /api/pivot` builds DAX from each query spec and calls `live.call`.
5. Export: `POST /api/export` returns an `.xlsx`.
6. Aliases: `POST /api/aliases` writes `config/aliases.json`.

```mermaid
flowchart TD
  U[User] --> UI[Pivot Validation UI<br/>builder.js / pivot-ui.js]
  UI -->|connect, schema, values| API[server.js routes]
  UI -->|pivot specs| API
  API --> DAX[lib/dax.js<br/>spec to DAX]
  DAX --> LIVE[lib/live.js]
  LIVE -->|powerbi://| PBI[lib/pbirest.js] --> PBIAPI[(Power BI REST<br/>executeQueries)]
  LIVE -->|on-prem / asazure://| PS[ps/asworker.ps1] --> AAS[(Analysis Services)]
  API --> RES[results.js<br/>tolerance OK / warn / fail]
  RES --> EXP[POST /api/export<br/>lib/xlsx.js] --> XL[(.xlsx download)]
  UI --> LS[(localStorage<br/>no tokens)]
```

**Risks specific to this module:** R1, R2, R3 (AS path), R6 (export), R7 (DAX error text).

### 7.3 Excel / CSV Comparison

**Purpose:** Compare two datasets with exact-name or mapped columns, keys, filters, and tolerances. Produces File 1 and File 2 result tables with statuses Matched, Value Mismatch, Missing in each file, and Missing Column.

**Related components:** `file-ui.js` (upload, mapping, results), `public/file-worker.js` (comparison in a Web Worker), `public/file-compare.js` (matching and statuses), `lib/file-import.js` (server-side CSV/XLSX parsing), `lib/xlsx.js` (export).

**Flow [Verified]**
1. The browser reads the file as base64 and posts it to `POST /api/files/import`.
2. The server parses the file and returns rows as JSON. The file is not stored.
3. The browser posts both datasets to the Web Worker. The comparison runs there.
4. Results are displayed; export goes through `POST /api/export` (Summary, File 1 Results, File 2 Results).

```mermaid
flowchart LR
  F1[File 1 CSV / XLSX] --> UP[file-ui.js<br/>base64 read]
  F2[File 2 CSV / XLSX] --> UP
  UP -->|POST /api/files/import| IMP[lib/file-import.js<br/>ExcelJS / CSV parser]
  IMP -->|rows JSON| UI[file-ui.js state<br/>in memory]
  UI -->|datasets + mappings| WK[file-worker.js<br/>file-compare.js]
  WK --> RES[Two result tables<br/>Matched / Mismatch / Missing / Missing Column]
  RES -->|POST /api/export| XL[lib/xlsx.js] --> OUT[(.xlsx)]
```

**Risks specific to this module:** R6 (exports), R8 (untrusted XLSX). Uploaded data is not persisted by the server [Verified], but it does pass through server memory.

### 7.4 Semantic Model Comparison

**Purpose:** Compare two models' measures (DAX, description, folder, format, type), and their tables, columns, and relationships.

**Related components:** `semantic-ui.js` (connections and comparison tables), `public/model-compare.js` (parsing, classification, structure comparison), `lib/model-metadata.js` (live metadata, diffs, Excel sheets), `lib/live.js` and `lib/pbirest.js` (live access).

**Flow [Verified]**
- **BIM file:** read in the browser with `JSON.parse`, then parsed by `model-compare.js`. No server call.
- **Live model:** `POST /api/models/metadata` loads measures, tables, columns, and relationships with read-only queries (`INFO.VIEW.*` via REST, or `$SYSTEM.TMSCHEMA_*` via the AS worker).
- **Diffs:** `POST /api/models/diff` computes word-level changes on the server.
- **Export:** `POST /api/models/export` receives both models (including DAX) and returns a four-sheet `.xlsx`.

```mermaid
flowchart TD
  subgraph Sources
    BIM1[BIM file A] --> P1[model-compare.js parseBim]
    BIM2[BIM file B] --> P2[model-compare.js parseBim]
    LIVEA[Live model A] -->|POST /api/models/metadata| META[lib/model-metadata.js]
    LIVEB[Live model B] -->|POST /api/models/metadata| META
    META --> LV[lib/live.js]
    LV -->|powerbi://| PBI[(INFO.VIEW.*<br/>executeQueries)]
    LV -->|AS| AS[(TMSCHEMA_* DMVs<br/>via asworker.ps1)]
  end
  P1 & P2 --> CMP[compare + compareStructure<br/>model-compare.js]
  META --> CMP
  CMP --> UI[semantic-ui.js<br/>summary, comparison tables]
  UI -->|POST /api/models/diff| DIFF[server word diff]
  UI -->|POST /api/models/export| XL[lib/xlsx.js<br/>4 sheets] --> OUT[(.xlsx)]
```

**Risks specific to this module:** R1, R2, R3, R5 (BIM kept in localStorage), R6 (exports containing DAX), R7.

**Limitation to note:** Calculated column DAX is not compared. Only measure DAX is compared; relationship cardinality is compared only where the source provides readable values.

---

## 8. Summary of Verified vs. Unverified

| Topic | Status |
|---|---|
| Local-only server, Host/Origin checks, body cap | Verified in code |
| Power BI calls are read-only (`executeQueries`) | Verified in code |
| Analysis Services worker enforces read-only | **Not enforced in code** (R3) |
| Tokens excluded from `localStorage` | Verified in code |
| BIM stored in `localStorage` with a saved project | Verified in code (R5) |
| Live metadata queries against real models | **Not verified** (stubbed tests only) |
| Test suite (98 tests) | Verified by running `npm.cmd test` |
| Browser behaviour | Verified with synthetic data in the integrated browser |
| Dependency vulnerability audit | **Not completed** (HTTP 429) |
