# Database design

The foundation applies [Flyway V1](../../backend/src/main/resources/db/migration/V1__enterprise_foundation.sql). Profile preferences, credential-free descriptors and recents, jobs, job events and results, and audit history have initial tables. Composite foreign keys keep recents and job children under the same tenant and owner as their parent. The profile repository has a tenant-and-owner-scoped lookup. Job orchestration and retention remain proposed.

| Relation | Key and storage | Integrity and access |
| --- | --- | --- |
| `validation_job` | Job ID, tenant ID, owner object ID, kind, schema version, input descriptor, timestamps, status, attempt, lease and fence | Unique idempotency key within tenant/owner and operation. Reject different inputs for the same key. Index eligible work by state and schedule. Scope reads and writes to tenant and owner. |
| `job_event` | Tenant/job ID and per-job event sequence, event type, redacted detail and timestamp | Composite reference to job, unique sequence, ordered replay. Commit terminal event and job outcome together. |
| `job_result` | Tenant/job ID, result version, typed metadata, result payload or approved storage reference | Publish results only under the active fence. Apply retention and ownership to downloads. Prove size thresholds before choosing external artifact storage. |
| `user_profile`, `connection_descriptor`, `recent_connection` | Tenant and owner, profile preferences, typed connection fields and last use | Use canonical workspace/model IDs and explicit provider fields. Legacy alias/config import remains a later migration. |
| `audit_event` | Tenant and actor identifiers, action, target, outcome, correlation ID and timestamp | Restrict audit readers and omit credentials, uploaded source and query contents. |

Workers should claim a bounded set of eligible rows using PostgreSQL row locks and skip rows already held by another worker. Avoid holding a database transaction during upstream calls. Renew leases while making progress and reconcile expired leases with an attempt limit and fencing. Test ordering, uniqueness, concurrent claims, and recovery against real PostgreSQL. Keep OAuth token lifecycle outside these application tables.
