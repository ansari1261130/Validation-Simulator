# Legacy API contracts

Reference commit `db49548f8488c464d2fbe9e0466dd03ab635666a`. The server router and special response handlers define 26 intended operations. Each has a representative success from the real router in the [Golden Master](../../test/phase0/golden.json). Some upstream inputs are simulated. Consult the fixture for exact field values and positional data.

| # | Method and path | Request | Success contract and important edge |
| --- | --- | --- | --- |
| 1 | GET `/api/health` | None | `{ok,node}`. VS Code checks HTTP 200 on loopback. |
| 2 | GET `/api/config` | None | `{connections,aliases}` from local JSON files. Each file falls back independently if unreadable or invalid. |
| 3 | POST `/api/connect` | `{conn}` | `{catalogs,auth}`. Missing server yields 400. Demo bypasses sign-in. Live auth and discovery are provider-dependent. |
| 4 | POST `/api/prereqs` | `{}` | `{node,powershell,azAccounts,azCli,sqlServer}`. Prerequisite probe evaluates the local host. |
| 5 | POST `/api/schema` | `{conn,refresh?}` | Provider schema includes cube, tables and measures. Live schema cache is keyed by lowercased server/catalog, with 15-minute TTL and refresh bypass. Live requires a catalog. |
| 6 | POST `/api/values` | `{conn,table,column,search?,limit?}` | `{type,values,truncated}`. Table and column required. Live asks for one extra member to detect truncation. Default 500, clamped to 1–5,000. |
| 7 | POST `/api/pivot` | `{conn,queries:[{name,spec}],maxRows?}` | `{results:[{name,dax,columns,rows,truncated,ms}]}`. Results follow spec order. Live row default 50,000. Duplicate-value and oversized provider errors can receive DAX-specific diagnostics. |
| 8 | POST `/api/aliases` | `{groups}` | `{aliases}`, normalized and atomically saved. Validation and write errors default to 400. |
| 9 | POST `/api/files/import` | `{name,content,delimiter?}` | Base64 CSV or XLSX to sheet/dataset payload. CSV defaults to comma. File import failures use 400. |
| 10 | POST `/api/models/metadata` | `{conn}` | Normalized model name, measures, tables and relationships. Power BI INFO.VIEW can fall back to XMLA for unavailable measures. Truncated metadata fails. |
| 11 | POST `/api/models/diff` | `{a,b}` | `{A,B}` text runs, with colors and change types for removed and added runs. |
| 12 | POST `/api/models/export` | `{A,B}` | XLSX attachment `semantic-model-comparison.xlsx`. Summary, Identical Measures, Updated Measures, Missing Measures. |
| 13 | POST `/api/notebooks/list` | `{source}` | Local or Fabric inventory. Fabric also returns folders, workspaceId and folderPath. |
| 14 | POST `/api/notebooks/import` | `{files:[{name,text}]}` | `{items,documents}` with corresponding generated IDs. Upload accepts 1–10 `.py` or `.ipynb` files. |
| 15 | POST `/api/notebooks/read` | `{source,id,resolveLakehouses?}` | `{cells,lakehouses,text}` from upload, local disk or Fabric. Lakehouse errors can be represented in individual references. |
| 16 | POST `/api/notebooks/inventory` | `{A,B}` | `{records,summary}`. Exact basename matching, candidates exposed for ambiguity, missing sides represented explicitly. |
| 17 | POST `/api/notebooks/diff` | `{a,b}` | `{A,B,rows,identical,removed,added}`, original line numbers and gap cells. |
| 18 | POST `/api/notebooks/compare` | `{a,b}` | `{status,cells,changedCells,removed,added}`, with lakehouses when relevant. A document can be null for a missing side. |
| 19 | POST `/api/notebooks/compare-batch` | `{A,B,pairs:[{A,B}],stream?}` | JSON `{results}` or NDJSON. Top-level A/B are source descriptors. Pair A/B are IDs. |
| 20 | POST `/api/fabric/folders` | `{source}` | `{workspaceId,folders:[{id,name,parentId,path}]}` with hierarchical separators. |
| 21 | POST `/api/pipelines/list` | `{source}` | Fabric inventory with items, folders, workspaceId and folderPath. |
| 22 | POST `/api/pipelines/read` | `{source,id}` | Canonicalized definition text and a code cell. Requires Fabric. |
| 23 | POST `/api/pipelines/inventory` | `{A,B}` | Uses the notebook inventory matcher and returns `{records,summary}`. |
| 24 | POST `/api/pipelines/compare` | `{a,b}` | Diff plus notebook, activity and full definition statuses and details. Top-level status is notebook activity name sync. |
| 25 | POST `/api/pipelines/compare-batch` | `{A,B,pairs:[{A,B}],stream?}` | Same batch envelope as notebooks, with pipeline comparison statuses. |
| 26 | POST `/api/export` | `{sheets,filename?}` | XLSX attachment. Filename defaults to validation, sanitizes other characters and slices the base name to 80 characters. Empty sheets yields 400. |

`conn` has server, catalog where applicable, and an optional legacy token input. Notebook sources use `kind=fabric` with workspace, optional folder and legacy token input, `kind=local` with folder, or `kind=upload` with documents for reads. Fabric resolves supported workspace URLs, names or GUIDs. The fixtures use invented IDs and contain no credentials.

## Transport, errors, and stream

- Legacy binds to IPv4 loopback. Host accepts localhost or 127.0.0.1 with optional port. Origin accepts absent, supported loopback HTTP(S), or the legacy VS Code webview origin form. Denied requests receive 403 `{error:"Forbidden"}`.
- JSON success and error share `Cache-Control: no-store` and content length. The existing JSON sender leaves Content-Type unset. Errors use `{error}`. A status comes from the thrown error when supplied, otherwise 500. Missing endpoints return 404. Invalid JSON returns 400. Blank POST bodies become empty objects.
- The body reader rejects after 100 MiB with error status 413 and destroys the request. A client may observe a closed connection. This oversized-request edge is source-reviewed and has no large-payload Golden Master.
- XLSX uses the spreadsheet MIME type and attachment headers. The semantic model export strips a query string before matching. Generic export uses a raw URL prefix. These routing details are legacy observations and require usage review before any normalization.
- Streaming requires literal `stream: true` and an exact raw URL match. A query string falls back to the JSON batch path. The stream uses `application/x-ndjson; charset=utf-8`, one JSON record per line, and a trailing newline.
- Send `started` and `result` for each pair. Two pairs can be in flight and interleave. The terminal `complete` carries results in input order. A pair failure appears as an error status and message in its result. Pre-header failures use the HTTP JSON error path, while a failure after headers can emit terminal `error`. UI cancellation drains the active batch and prevents the next request. A severed stream retains only progress the UI confirmed. The legacy UI VM tests exercise fragmented UTF-8, canceled runs, and interrupted progress.

## Limits and operational behavior

| Boundary | Legacy behavior |
| --- | --- |
| CSV/XLSX ingestion | 25 MiB decoded, 100,000 rows, 2 million cells, plus XLSX ZIP expansion checks. Formulas require cached results. |
| Definitions and inventories | 2 MiB notebook/pipeline source, 10,000 entries or notebook cells where checked. Notebook line diff allows 4 MiB combined. Model word diff allows 2 million combined characters. Diff complexity is also bounded at 1,500 ms and 20,000 edits. |
| Definition batch | 1–10 pairs, two pair workers, up to four definition reads concurrently per batch. |
| Fabric REST | Up to three attempts for 429, a bounded numeric Retry-After wait, 30-second per-request timeout, and 180-second definition polling window. Pagination rejects a repeated continuation token and over-limit inventories. |
| Query and metadata | Legacy Power BI REST client caps rows at 100,000 and detects certain upstream limit responses. Live metadata rejects truncation. Legacy server passes worker deadlines of 120 seconds for catalog/values, 300 seconds for schema/metadata, and 600 seconds for pivot. REST has its own transport behavior. |
| Workbook | Sheet names are sanitized, de-duplicated and constrained to Excel's sheet-name length. Semantic export rejects definitions above 32,767 characters per cell. Formula cached results, names/order, widths, freeze panes, filters, merges, number formats, rich text, and Source/Target labels are observable. |
