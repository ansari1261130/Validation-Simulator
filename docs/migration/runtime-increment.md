# Native runtime increment

## Workflows and native routes

CSV/XLSX imports, descriptor-based XLSX exports, semantic DAX word diff, and offline notebook import are native. Detailed semantic-model loading/export, DAX generation and the demo engine, legacy live catalogs/schema/values/pivot, Fabric document reads and lists, and legacy batch/NDJSON progress still use the compatibility bridge. The browser's comparison algorithms and the existing synchronous and NDJSON contracts are unchanged. See the [API tracker](api-tracker.md).

The authenticated browser panel shows the signed-in account, requests discovery after login, links to resource consent, and exposes saved connections and current workspace/model choices. Restoring a saved choice rechecks it against the discovered inventory. Account-scoped browser storage prevents reusing another signed-in account's local settings. The panel can apply an approved Power BI XMLA catalog to Source or Target. A resolved catalog does not activate schema or pivot execution in the Entra profile. Existing local manual connection controls remain available.

## Analysis Services

Activate `entra,entra-discovery,analysis-services` and configure `VSIM_AS_SCRIPT_DIR` with the existing PowerShell worker and sibling scripts. Set `VSIM_AS_APPROVED_SERVERS` to the exact approved pipe-separated XMLA endpoints. The Java pool only accepts approved `powerbi://api.powerbi.com/v1.0/myorg/...` destinations. It resolves workspace names from live Power BI inventory and applies the documented workspace ID suffix for duplicates. Catalog discovery sends the delegated grant to the existing PowerShell/ADOMD worker over stdin. [Microsoft XMLA endpoint guidance](https://learn.microsoft.com/en-us/fabric/enterprise/powerbi/service-premium-connect-tools)

The pool caps workers at eight and keys reuse by tenant, owner, endpoint, and grant digest. It checks process/protocol health, drops failed workers, waits at most 30 seconds per catalog call, and cleans up on logout, idle expiry, token expiry, or shutdown. Cached metadata and saved connections do not authorize a catalog operation. Direct Azure AS and SSAS remain on the legacy manual path. Production rollout requires a validated SQLServer module, an approved XMLA capacity and workspace, delegated access, and live read-only catalog verification.

## Redis policy

The Fabric descriptor cache performs a current workspace read before returning metadata. Access denials or missing upstream workspaces evict the caller's entry. Without an approved cached-authorization policy, the maximum application-added authorization staleness is zero on this path. Microsoft policy propagation remains external. The trade-off is a network call on each descriptor hit. The stored descriptor can remain intentionally stale until its metadata TTL or explicit refresh, even though each request checks permission. Workspace, folder, model and definition inventories still reach the provider while their revocation policy and cache shapes are being validated. Single-flight behavior remains JVM-local. Redis session failures never switch an Entra session into local compatibility mode.

## Durable notebook jobs

Activate `entra,jobs` for the independent PostgreSQL job API. Submit `POST /api/v1/jobs/notebooks` with `Idempotency-Key`, `persistInput: true`, and notebook document fields `a` and `b`. This explicit opt-in persists normalized cell content and the resulting comparison. The legacy synchronous route stays non-persistent. Use `GET /api/v1/jobs/notebooks/{id}`, `GET /api/v1/jobs/notebooks/{id}/progress`, and `POST /api/v1/jobs/notebooks/{id}/cancel`.

One worker per JVM uses `FOR UPDATE SKIP LOCKED`, expiring leases, fenced completion and up to three attempts for timeout or abandonment. A cancellation suppresses result publication. Results, state transitions and audit events commit together. Results require the submitting tenant and owner. Production use needs an approved storage retention policy for submitted notebook content. Durable live-provider jobs and automatic cleanup of old notebook job records remain pending.
