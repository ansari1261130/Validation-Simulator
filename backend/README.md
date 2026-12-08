# Spring Boot foundation

This migration runs Java 21 beside the Node reference. Spring serves the existing browser assets. See the [API migration tracker](../docs/migration/api-tracker.md) for native and forwarded operations. The local profile retains the loopback bridge. The VS Code default launches Node and the optional Spring JAR setting launches Java. The default Spring profile exposes health only. Use the [Entra setup](../docs/migration/entra-setup.md) for the opt-in organization profile and delegated discovery.

Spring directly handles connect, schema, member lookup and pivot requests for `demo:` servers. In the local profile, the same routes send live requests to the Node bridge, including manual Analysis Server connections.

## Run locally

Use Java 21, Maven, Node 22.2 or later, and a running Docker Desktop or compatible Docker daemon. Run commands from the repository root. Install the locked npm dependencies first if needed so Maven can package the existing vendor assets.

```powershell
npm.cmd ci
npm.cmd start
```

Leave Node running on port 5179. In a second PowerShell, with `JAVA_HOME` pointing to a JDK 21 installation, supply local development secrets and run:

```powershell
$env:VSIM_DB_PASSWORD = [System.Net.NetworkCredential]::new('', (Read-Host 'Local PostgreSQL password' -AsSecureString)).Password
$env:VSIM_REDIS_PASSWORD = [System.Net.NetworkCredential]::new('', (Read-Host 'Local Redis password' -AsSecureString)).Password
$env:VSIM_LEGACY_CONFIG_DIR = (Resolve-Path config).Path
docker compose -f backend/compose.yml up -d --wait
mvn.cmd -f backend/pom.xml spring-boot:run '-Dspring-boot.run.profiles=local'
```

Open `http://localhost:8080/` for the Spring-served UI. Node remains available at `http://localhost:5179/`. Use the Node origin for existing browser saves, which are origin-bound. The Spring health route supports legacy clients and `/actuator/health` checks dependency health. Flyway applies V1 at startup. If using an existing Compose PostgreSQL volume, retain its configured database password.

If PostgreSQL already occupies port 5432, set `$env:VSIM_POSTGRES_PORT = '55432'` and `$env:VSIM_DB_URL = 'jdbc:postgresql://127.0.0.1:55432/validation_simulator'` before starting Compose and Spring.

| Setting | Default or purpose |
| --- | --- |
| `VSIM_PORT`, `VSIM_LEGACY_PORT` | 8080 and 5179. These must be distinct. |
| `VSIM_LEGACY_CONFIG_DIR` | Directory with `connections.json` and `aliases.json`. Use the same directory as Node for compatibility reads and writes. |
| `VSIM_DB_URL`, `VSIM_DB_USER`, `VSIM_DB_PASSWORD` | PostgreSQL JDBC endpoint, user and supplied secret. |
| `VSIM_REDIS_HOST`, `VSIM_REDIS_PORT`, `VSIM_REDIS_PASSWORD`, `VSIM_REDIS_TLS` | Redis endpoint and credentials/TLS. Compose exposes Redis and PostgreSQL only on loopback. |
| `VSIM_REDIS_TIMEOUT`, `VSIM_REDIS_CONNECT_TIMEOUT`, `VSIM_REDIS_MAXMEMORY` | Redis client deadlines and Compose memory ceiling. |
| `VSIM_SESSION_TIMEOUT`, `VSIM_SESSION_NAMESPACE` | Session lifetime and namespace. |
| `VSIM_CACHE_NAMESPACE`, `VSIM_CACHE_MAX_ENTRY_BYTES`, `VSIM_CACHE_*_TTL` | Metadata cache namespace, entry limit, and per-family TTL. See `application.yml` for the six TTL settings. |

For VS Code, set the machine-level `validationSimulator.springBootJar` to the absolute path of the packaged JAR. The launcher uses Java from `validationSimulator.javaPath`, `JAVA_HOME`, or PATH and listens on `validationSimulator.springPort` (8080 by default). Keep PostgreSQL, Redis, and the migration Node service available as above. This is the local compatibility launch mode. The installed extension's Entra browser handoff and cookie behavior remain unverified.

The legacy ADOMD worker still handles manual Analysis Services operations through the Node bridge. The opt-in `analysis-services` profile adds delegated Power BI XMLA catalog discovery by approved workspace or manual Power BI endpoint. Use the [runtime increment guide](../docs/migration/runtime-increment.md) for the allowlist, job endpoints, and current verification limits.

## Standalone local profile

For a loopback-only demo/development run without PostgreSQL or Redis, activate both the `standalone` and `local` profiles:

```powershell
mvn.cmd -f backend/pom.xml spring-boot:run '-Dspring-boot.run.profiles=standalone,local'
```

The standalone profile uses H2 and Caffeine. It is intended for local compatibility and demo workflows, not as an enterprise persistence or session replacement. The default H2 file location is `%USERPROFILE%\.validationsimulator\standalone`. Override it with `VSIM_STANDALONE_DB_URL` and Redis-backed enterprise infrastructure remains unavailable when `standalone` is active.

## Verify

```powershell
mvn.cmd -f backend/pom.xml verify
npm.cmd test
node test/phase0/baseline.cjs
powershell.exe -NoProfile -File test/xmla-parse.test.ps1
powershell.exe -NoProfile -File test/adomd-auth.test.ps1
```

The Java suite includes MVC and cache tests plus PostgreSQL and Redis Testcontainers tests. Testcontainers tests are marked skipped when Docker cannot be reached. The [regression strategy](../docs/testing/differential.md) explains the separate legacy Golden Master.

To replay all 26 operations through the packaged Spring bridge, set the database variables to a disposable PostgreSQL database before running:

```powershell
node test/phase0/baseline.cjs --spring-jar backend/target/validation-simulator-backend-0.1.0-SNAPSHOT.jar
```

The runner starts an isolated Node oracle and Spring instance on ephemeral loopback ports. It seeds fixture configuration and does not need real credentials or Microsoft connectivity. Flyway migrates the configured database, so use a disposable database for this check.

### Checkpoint evidence

- Initial foundation checkpoint on Java 21 passed all 10 Maven tests with PostgreSQL and Redis Testcontainers, including Flyway, profile persistence, cross-owner foreign-key rejection, Redis session round-trip, and metadata namespace/TTL.
- Node passed 137 tests. The XMLA parser and ADOMD authentication regression scripts passed. The direct and bridged Golden Master runs each covered 41 exchanges across all 26 operations. The final jar passed with both Compose services healthy in a disposable stack.
- The bridge replay uses synthetic sources, so it gives no live Entra, Fabric, Power BI, or Analysis Services evidence.
