# Validation Simulator

Compare semantic-model data, Excel/CSV files, and BIM definitions directly inside Visual Studio Code.

## Features

- **Pivot Validation**: compare pivot results from two Analysis Services or Power BI models.
- **Excel / CSV Comparison**: reconcile datasets with key mappings, filters, tolerances, and Excel export.
- **Semantic Model Comparison**: compare measures, DAX, descriptions, tables, columns, and relationships.
- **Notebook Comparison**: compare notebook inventories from Microsoft Fabric workspaces, local folders or offline uploads, with lakehouse information and full-notebook colored source diffs.
- **Pipeline Comparison**: compare Fabric Data Factory pipeline definitions, activities and settings without running them.

Models are labeled **Model name - Source** and **Model name - Target** in comparisons and exports, even when their names are identical. Semantic connections discover workspace models when the server/workspace field changes; **Find models** refreshes the list.

Pivot and Semantic Model Comparison use the same server-discovery function, sharing simultaneous requests for the same server and token. **Use Pivot Validation A/B settings** reuses an active live Pivot connection and its discovered model list, then loads the full model definitions directly. If Pivot is disconnected, has stale/unloaded fields, uses a BIM file or uses demo mode, the button only copies settings and discovers models as before. Model definitions are still read independently; Pivot field lists do not contain all DAX and cannot replace XMLA definition access.

Both modules use matching Source/Target connection-card headers, model discovery, saved connections, live/BIM selection, memory-only tokens and Disconnect controls. Semantic **Load definitions** reloads definitions rather than Pivot fields. Model comparison reports overall **In sync (definition)** only when every compared measure and structural record is identical; detailed change categories remain available. This is not synchronization of the two pages' execution or proof of equivalent data.

Power BI metadata first uses `INFO.VIEW`. If expressions are unavailable, it retries read-only XMLA DMVs using an ADOMD connection with an explicit bearer token. This requires the SqlServer PowerShell module with current ADOMD client libraries, XMLA read access on the capacity, and model-definition permissions. Pivot REST access and XMLA definition access are separate: a successful pivot connection does not prove that XMLA access is enabled. Permissions cannot be bypassed; use BIM exports when XMLA definitions are inaccessible.

### Notebook comparison

Choose **Notebook Comparison**, connect each side, and click **Compare notebook inventories**. For Fabric, enter a workspace name, ID or workspace link. Use **Browse folders** to select **Workspace > Folder > Subfolder**, or enter a full folder path such as `Team\Reports`. Folder links are parsed as links rather than paths; if a legacy Power BI folder ID is not exposed by Fabric, select the folder from the hierarchy instead. For local sources, enter an absolute folder path. Both include all subfolders.

For offline files, choose **Offline notebook upload** as the connection type and select one or more `.ipynb` / `.py` files. Imports are sent in batches of ten. Either side can be an upload, a local folder or a Fabric workspace. Uploaded source is held in memory only, never written to disk or browser storage; disconnect or refresh to release it. Disconnect before replacing an upload.

Inventories match by exact notebook name (without local/uploaded `.ipynb` / `.py` extensions), regardless of different folder names such as `Dimension` and `Dimensions`. Duplicate names are marked for manual pairing; no duplicate is silently matched. **Show Notebooks** expands a row into a side-by-side cell/line diff; **Hide Notebooks** discards the rendered code. Action buttons have consistent spacing. Manual selection remains available for duplicates or arbitrary pairs.

**Compare next 10** checks up to ten not-yet-compared unique pairs. **Compare all matched content** checks/rechecks all unique pairs in batches of ten (19 notebooks: 10 + 9; 50 notebooks: five batches). Each batch uses one streaming browser API request, with at most two pairs/four definition reads running concurrently on the server. A visible spinner, elapsed-time indicator, progress bar and percentage show confirmed completed pairs in the current run, including returned failures, not downloaded bytes. Each pair streams its start/result so active/queued rows and summary counts update before the whole batch finishes. Results are **In sync (definition)**, **Not in sync**, or an explicit failure; presence alone is not in sync. Detailed code is fetched only when expanded or selected, with a loading indicator. Conflicting compare/view actions are disabled while working. **Cancel content comparisons** waits for the active batch to finish, displays cancellation-in-progress and prevents subsequent batches. An interrupted progress connection stops subsequent batches, retains received results, and marks unconfirmed items as failed without increasing the confirmed completion percentage. Batching bounds concurrency but does not remove required Fabric definition requests or throttling waits.

Source deletions are red; Target additions are green. Whole-notebook status includes all cell source and cell types, not outputs, execution counts or runtime metadata. Cells are aligned across insertions/deletions, and original line numbers restart in each cell. **Previous change**, **Next change**, and the changed-location selector jump to a specific cell and line. Use **View > Whole notebook** to expand every cell, including unchanged cells, while retaining red/green changes. **Changed cells** keeps the focused view; identical cells can also be shown or hidden individually through the checkbox. Both sides share the same scrolling grid, preserving indentation and change alignment. `.py` files compare their complete text as one cell. Limits: 10,000 notebooks per inventory and 2 MB per notebook file. Local symbolic links are skipped; files outside the selected folder are rejected. No notebooks are executed or changed.

Expanded notebooks show **Lakehouse Name**, **Lakehouse ID**, and recorded workspace IDs for default/attached lakehouses. Associations come from notebook metadata, including Fabric Python export headers; they do not change the code sync status. Missing Fabric names are resolved with read-only lakehouse API calls only when opening a notebook, not during bulk comparison. Offline files without a recorded name show it as unavailable; lookup failures are displayed explicitly and do not hide the code comparison. Name lookup requires lakehouse read permissions and `Lakehouse.Read.All` or `Item.Read.All` (or their read/write equivalents).

Fabric authentication uses your Azure CLI/Az.Accounts sign-in or a memory-only token for `https://api.fabric.microsoft.com`. Listing requires workspace access (`Workspace.Read.All`); fetching notebook definitions requires read/write notebook permissions and `Notebook.ReadWrite.All` or `Item.ReadWrite.All`, even though the tool only reads. Fabric folder APIs are currently preview. Paginated inventories and asynchronous definition retrieval are supported.

Fabric 401/403 failures are shown as authorization failures, not successful comparisons. Technical responses are collapsed, with sign-in/token-audience and definition-permission guidance below the inventory. A successful workspace listing does not prove definition access. Sign in with the correct account/tenant, replace any rejected pasted Fabric token, reconnect, and ask the workspace owner to verify permissions. **Compare all matched content** retries failed items after access is corrected; automatic permission bypass or forced sign-in is not performed.

### Pipeline comparison

Choose **Pipeline Comparison**, connect the Source and Target Fabric workspaces/folders, and compare their inventories. Pipeline content status is based on notebook activity synchronization: each notebook activity is matched by exact activity name. Notebook IDs, workspace IDs, timeout and policy settings do not affect notebook sync. Expand **Show definitions** to see a **Notebook activity synchronization** table and the separate full pipeline JSON definition diff.

Notebook activities include nested notebook activities under loops and control branches. Missing notebook names are reported in Source or Target. Duplicate notebook activity names are rejected as invalid. The full definition section may still show configuration differences even when the notebook-name set is synchronized.

JSON object-key order is normalized; array order, activity settings, parameters and environment reference IDs remain significant. No reference IDs are replaced or ignored. This checks definition synchronization, not execution outcomes or deployment pipeline stages. Definition retrieval requires `DataPipeline.ReadWrite.All` or `Item.ReadWrite.All` with read/write permissions on the item.

## VS Code Usage

1. Install the extension.
2. Open the **Validation Simulator** icon in the Activity Bar.
3. Run **Check Prerequisites**.
4. Select a comparison module.

The selected module opens in the right-side editor area. Selecting a module starts the local server automatically. Sidebar highlighting follows the embedded page's active tab; switching from the sidebar reuses the existing utility page without discarding its connection/comparison state.

## Commands

- **Validation Simulator: Open Pivot Validation**
- **Validation Simulator: Open Excel / CSV Comparison**
- **Validation Simulator: Open Semantic Model Comparison**
- **Validation Simulator: Open Notebook Comparison**
- **Validation Simulator: Open Pipeline Comparison**
- **Validation Simulator: Check Prerequisites**

## Settings

- `validationSimulator.port`: local server port; default `5179`.
- `validationSimulator.openInBrowser`: set to `true` to open in the system browser instead of VS Code. Default: `false`.
- `validationSimulator.nodePath`: optional path to a specific Node.js executable.

## Prerequisites

- Node.js 22.2 or later.
- Power BI/Azure Analysis Services sign-in requires Az.Accounts, a signed-in Azure CLI (`az login`), or a pasted access token. Installing Azure CLI alone is not enough; Az.Accounts is optional when Azure CLI sign-in works.
- On-premises/SSAS connections may require Windows PowerShell and the SqlServer module.
- Demo and CSV/XLSX workflows do not require live model access.

## Installation

Install from the Extensions panel with **Install from VSIX...**:

```powershell
code-insiders --install-extension validation-simulator-1.0.8.vsix --force
```

After updating an installed extension, run **Developer: Reload Window** so the sidebar loads the new version, including **Notebook Comparison** and **Pipeline Comparison**.

### Connection UI and development

Pivot, semantic-model, notebook and pipeline connection cards use a locally bundled React renderer with consistent headers, spacing and actionable sign-in help. Existing discovery, authentication and comparison functions remain in place. A semantic-model connection can reuse a pasted token from a matching active Pivot connection; it never replaces an explicitly supplied token or uses a token from another server.

Run `npm install` and `npm run compile` before starting from source. Compilation builds both the extension and `public/connection-cards.js`; after editing `src/connection-cards.jsx`, run `npm run build:ui` and refresh the utility.

If PowerShell Gallery module downloads fail with TLS errors, restore trusted access to the Gallery/CDN or obtain modules through your organization's approved channel. Do not disable certificate validation. Azure CLI sign-in does not install the SqlServer/ADOMD libraries required for XMLA definition reads.

### Loading performance

Concurrent Power BI/Fabric discovery requests with the same access token and endpoint share one in-flight request, including pagination. Completed Fabric inventories and definitions are not cached; failures are propagated and retries issue fresh requests. Whole-workspace Fabric folder and item lists load in parallel; folder-scoped lists still validate the folder first. Connected notebook/pipeline sources reuse the resolved workspace ID for definition reads while retaining the displayed workspace name. Disconnecting or editing connection fields clears that ID. Model columns are grouped in one pass rather than rescanned for every table.

Comparison rules, XMLA fallback, permissions, throttling waits and definition polling remain unchanged. Bulk comparisons use the bounded batches described above. These optimizations reduce redundant work, not the time the remote service needs to produce a definition.
