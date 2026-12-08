# ADR 0001 — Legacy oracle and parallel compatibility

**Status** — Accepted for Phase 0.

| Aspect | Decision |
| --- | --- |
| Business requirement | Keep five workflows and all 26 operations observable through browser and extension. |
| Selected approach | Pin the approved Node source, capture synthetic HTTP and algorithm output, and later run both implementations against the same cases. |
| Alternatives | Big-bang replacement, relying on existing unit tests alone, or using production exports as fixtures. |
| Trade-offs | Parallel support takes engineering time. It gives per-operation evidence and rollback options. Synthetic data limits the range covered. |
| Failure scenarios | DTO coercion, changed sort/diff alignment, stream framing, or presentation divergence can occur with similar JSON. Pin semantic expectations and classify differences before cutover. |
| Security implications | Isolate writable configuration and block external upstream requests in the harness. Use synthetic identity and data only. |
| Implementation references | `test/phase0/baseline.cjs`, `test/phase0/cases.cjs`, and [differential plan](../testing/differential.md). |
| Verification evidence | [Phase 0 evidence](../testing/phase-0.md). Spring parity is future work. |
