# Node versus Spring differential strategy

## Current executable baseline

Run `node test/phase0/baseline.cjs` with the locked npm dependencies installed. The harness binds the legacy router to an OS-selected loopback port and stages copies under ignored `node_modules`. It seeds synthetic configuration and intercepts live provider and prerequisite dependencies. It compares the actual HTTP/algorithm outputs to the committed JSON snapshot. To deliberately rebuild the oracle, run with `--record` against the approved reference source and review the full fixture diff.

The foundation adds `--spring-jar <path>` to run the same HTTP cases through the local Spring bridge on a second ephemeral port. Use a disposable PostgreSQL database. The two native endpoints exercise the Java handlers and the other 24 exercise Java transport in front of legacy implementations. Algorithm snapshots still come from the pinned legacy source. Bridge comparison ignores optional whitespace before the NDJSON charset parameter because Tomcat canonicalizes it. Direct Node comparison retains the exact header.

The [fixture](../../test/phase0/golden.json) has explicit requests, response status/cache/content/attachment headers, parsed results, parsed workbook structure, and five algorithm groups. It keeps DAX strings, JSON arrays and null/missing distinctions, status labels, formula expressions and cached values, cell styles, workbook views, rich text, merged ranges and filters observable. It substitutes only the Node version, elapsed timings, and correlated uploaded notebook identifiers in responses. The local-folder placeholder and XLSX input descriptor are materialized by the harness. The documented platform exceptions for legacy-only prerequisite data should be approved before comparing a different backend.

## Later Spring parity runner

1. Use matching synthetic data and ordered setup in independently provisioned processes. Replay read and mutation requests with the same configuration and provider stubs. Keep owners and test-session handling isolated so one backend cannot satisfy the other's state.
2. Compare method/path/result status, headers and request validation. Preserve positional rows, ordered arrays, truncation, null and missing fields. Compare DAX byte-for-byte. For concurrency, assert per-pair event sequence, one terminal event, error framing, and final input order independently of allowed interleavings.
3. Parse each XLSX with an independent reader. Compare ordered sheet names, typed values, formulas and caches, merged ranges, widths, views, filters, rich text and user-visible styling. Compare package semantics without depending on compression bytes, ZIP timestamps, style IDs, or producer metadata.
4. Run existing workflows and PowerShell regressions while adding adapter, REST provider, PostgreSQL job, tenancy, and deployed UI/install tests. Test fault cases using deterministic provider stubs. Reserve live tenant probes for access semantics and real service behavior.
5. Classify each mismatch as a Java regression, a confirmed legacy quirk, or an explicitly approved change. Require no unexplained mismatches for module promotion. Record known equivalent distinctions in the ADRs and retain a rollback switch during pilot.

Grow the corpus with real-browser workbook/UI comparisons, provider edge sequences, resource-limit and error paths, multi-pair timing permutations, and tenant-dependent capabilities. Production datasets and credentials are outside the fixture corpus.
