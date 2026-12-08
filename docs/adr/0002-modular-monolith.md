# ADR 0002 — Enterprise monolith and durable jobs

**Status** — Foundation implemented. Durable job execution remains proposed.

| Aspect | Decision |
| --- | --- |
| Business requirement | Deploy an enterprise service with independent strategies and persistent recoverable jobs. |
| Selected approach | Java 21 Spring Boot modular monolith, Maven, PostgreSQL, Spring Data JPA and Flyway. The schema supports later transactional job claims with leases and fences. Docker Compose stands up dependencies for local development. |
| Alternatives | In-memory queues lose work at restart. An external broker or service split adds infrastructure and coordination complexity before scale is known. |
| Trade-offs | Shared JVM deployment reduces operations overhead and requires strict feature boundaries and workload limits. PostgreSQL job polling adds database load. |
| Failure scenarios | Worker loss, lease expiry, duplicate submission, or provider exhaustion. Use idempotency, fencing, bounded attempts and observable recovery. |
| Security implications | Scope claims, event reads and download authorization by tenant and owner. Keep credential material out of job records. |
| Implementation references | [HLD](../architecture/HLD.md), [LLD](../architecture/LLD.md), and [database design](../architecture/database-design.md). |
| Verification evidence | See [foundation run and verification](../../backend/README.md). PostgreSQL concurrency/recovery tests, module-boundary checks, and load measurements follow the relevant implementations. |

## Java distribution target

Compile with `--release 21` and verify the boot JAR using Java 21. The previous POM targeted Java 25, which raised the application bytecode requirement to Java 25. Spring Boot and the existing POI dependency support Java 21, so this increment keeps their configured versions. The Windows VSIX still needs a bundled Java 21 runtime and an installed-extension smoke test.
