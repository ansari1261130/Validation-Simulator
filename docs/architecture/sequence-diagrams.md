# Sequence diagrams

## Current pivot validation

```mermaid
sequenceDiagram
  participant UI as Browser or VS Code iframe
  participant Node as Legacy server
  participant Source as Demo, Power BI REST or AS worker
  UI->>Node: /api/pivot with connection and query specs
  Node->>Node: Generate DAX for each spec
  Node->>Source: Read data and optional diagnostic probes
  Source-->>Node: Columns, positional rows and truncation
  Node-->>UI: Ordered query results and DAX
  UI->>UI: Compare A/B using layout and tolerances
```

## Proposed Entra and discovery

```mermaid
sequenceDiagram
  participant UI as Browser or VS Code local utility
  participant Java as Spring application
  participant Entra
  participant MS as Microsoft APIs and AS adapter
  UI->>Java: Start sign-in in system browser
  Java->>Entra: OIDC authorization request with PKCE
  Entra-->>Java: Authorization code after policy checks
  Java->>Entra: Exchange code for session and delegated access
  Java-->>UI: Session or bound single-use local handoff
  Java->>MS: Enumerate accessible resources and verify capabilities
  MS-->>Java: Results or authorization challenge
  Java-->>UI: Discovery state and actionable capability results
```

## Proposed durable job recovery

```mermaid
sequenceDiagram
  participant Client
  participant API
  participant DB as PostgreSQL
  participant Worker
  Client->>API: Submit idempotent validation request
  API->>DB: Save job and initial event
  API-->>Client: Job ID
  Worker->>DB: Claim or reclaim with lease and fence
  Worker->>Worker: Resolve caller authorization and execute
  Worker->>DB: Publish events and fenced result or recoverable state
  Client->>API: Read progress, cancel, or download result
  API->>DB: Verify ownership and read or update state
```
