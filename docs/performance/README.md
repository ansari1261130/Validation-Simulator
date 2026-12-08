# Performance evidence

Phase 0 established correctness and documented current limits in the [contract inventory](../testing/legacy-api-contract.md). The existing file comparison suite exercises indexed filtering over 100,000 rows. Test execution and fixture replay on one workstation give smoke evidence and no production service-level estimate.

During Java parity testing, collect p50/p95 and peak working memory against the same synthetic inputs on both backends. Measure member discovery, Pivot source query latency, CSV/XLSX import throughput, workbook export, definition progress, and job queue and recovery latency. Report input sizes, concurrency, runtime configuration, warmup and provider latency separately. Include a throttled-provider and a concurrent-tenant run.

Set numerical service objectives after a representative workload and deployment profile are approved. Retain size, concurrency, and provider budget limits from the contract until a change is reviewed.
