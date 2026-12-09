# Phase 1 Runtime Validation Report

**Generated**: 2026-12-09

## Summary

| Step | Status | Exit Code | Details |
|---|---|---:|---|
| Docker/Compose | PASS | 0 | Docker 28.3.2; PostgreSQL 17 and Redis 7.4 healthy |
| Java verification | PASS | 0 | JDK 21.0.8; Maven clean verify; 35 passed, 0 skipped |
| H2/Caffeine | PASS | 0 | Standalone infrastructure test passed |
| ArchUnit | PASS | 0 | 8 of 8 rules passed |
| Node regression | PASS | 0 | 12 run-tests, 61 workflow tests, 2 diagnose tests, 62 test runner subtests |
| Packaged JAR startup | PASS | 0 | Standalone/local JAR started; health endpoint returned `{"ok":true,"node":null}` |
| Node Golden Master | PASS | 0 | 43 exchanges across 26 operations and 5 algorithm fixture groups |
| Spring JAR Golden Master | PASS | 0 | 43 exchanges across 26 operations and 5 algorithm fixture groups |
| Live Microsoft | DEFERRED | n/a | No authorized tenant credentials; mocked connectivity tests passed |

## Environment

- Docker daemon: available.
- Node.js: v22.13.0 available.
- Java: 21.0.8 available.
- Maven: 3.9.10 available.
- PostgreSQL container: healthy on loopback `15432`.
- Redis container: healthy on loopback `16379`.

## Golden Master

The Node reference and packaged Spring JAR both passed all 43 existing exchanges, covering all 26 legacy operations and five algorithm fixture groups.
