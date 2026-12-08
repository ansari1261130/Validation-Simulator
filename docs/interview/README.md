# Interview preparation

| Topic | Explanation and evidence |
| --- | --- |
| How do you migrate without changing results? | Pin an oracle, capture HTTP and algorithm outputs, compare workbook semantics, and switch route groups only after parity. See the [differential plan](../testing/differential.md). |
| Why a modular monolith and PostgreSQL queue? | One deployment and transactional job ownership fit the current scale assumptions. Explain feature boundaries, failure recovery, leasing, fencing, idempotency, and what load evidence would justify a broker. See [ADR 0002](../adr/0002-modular-monolith.md). |
| How do you preserve access boundaries? | Separate app login from downstream delegated grants and from XMLA/definition capability. Explain least privilege, consent, Conditional Access, and identity-sensitive caches. See [ADR 0003](../adr/0003-delegated-connectivity.md). |
| Where can validation parity break? | Use examples of DAX escaping, keys and nulls, JS numeric behavior, order-sensitive arrays, model text diffs, and report formulas. The [legacy boundary map](../kt/legacy-boundaries.md) connects each example to its source. |
| What would you say is already implemented? | The legacy baseline, Spring foundation, current native route split, Entra profile, delegated REST discovery, and user-scoped saved descriptors. Use the [API migration tracker](../migration/api-tracker.md) and [project plan](../../PROJECT_PLAN.md) for the remaining gates. |
