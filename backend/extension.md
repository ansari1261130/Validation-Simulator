
# Validation Simulator — Final Enterprise VSIX Architecture and Distribution Requirements

Continue the existing Validation Simulator Spring Boot migration.

This is an extension of the previously approved migration plan, not a new project or a replacement architecture.

Before implementation, inspect the current repository, AGENTS.md, PROJECT_PLAN.md, architecture documentation, migration trackers, existing implementations and test results.

Reuse completed functionality. Do not rebuild working components unnecessarily.

---

# 1. PRIMARY OBJECTIVE

Transform Validation Simulator into a production-quality, enterprise-oriented Spring Boot application distributed through a single VS Code VSIX extension.

The original Node.js-based extension allowed team members to install a VSIX file directly through VS Code and immediately use the application.

The new Spring Boot-based extension must preserve that simplicity while providing improved authentication, persistence, caching, connection management, security and maintainability.

The final application must support:

- Zero additional cloud hosting cost for local deployment.
- Simple VSIX distribution.
- Automatic backend lifecycle management.
- Optional enterprise infrastructure.
- Microsoft Entra authentication.
- Automatic workspace discovery.
- Persistent saved connections.
- Efficient metadata caching.
- Existing validation functionality without business logic changes.

---

# 2. NON-NEGOTIABLE BUSINESS LOGIC PRESERVATION

Preserve all existing functionality and validation semantics.

Maintain compatibility with all 26 legacy API operations and all five validation modules:

1. Pivot and DAX Validation.
2. Excel and CSV Validation.
3. Semantic Model Comparison.
4. Notebook Comparison.
5. Pipeline Comparison.

Preserve:

- Existing frontend functionality and user experience.
- DAX generation and execution semantics.
- Comparison algorithms.
- Filtering and sorting behaviour.
- Data normalization.
- Numerical precision.
- Null and missing-value handling.
- Date and time handling.
- Workbook generation.
- Export formats.
- Batch processing.
- NDJSON streaming contracts.
- Error handling and response structures.
- Existing manual Analysis Server connectivity.

Do not rewrite or optimize business algorithms in ways that change their results.

Use the original Node.js implementation and Golden Master fixtures as the behavioural reference until migration parity is established.

---

# 3. FINAL TECHNOLOGY STACK

Retain and use the following technologies where applicable:

- Java 25.
- Spring Boot.
- Spring MVC.
- Spring Security.
- Spring Data JPA.
- Spring Data Redis.
- Spring Session Redis.
- PostgreSQL.
- H2 Database.
- Redis.
- Caffeine.
- Flyway.
- Microsoft Entra ID.
- OAuth 2.0 and OpenID Connect.
- PowerShell and ADOMD.NET connectivity adapters.
- Docker Compose.
- Maven.
- Micrometer and Spring Boot Actuator.
- JUnit and Mockito.
- Testcontainers.
- WireMock.
- Existing VS Code TypeScript extension.
- Existing frontend assets.

Maintain a modular monolith architecture.

Do not introduce Kafka, Kubernetes, microservices or additional infrastructure without a demonstrated requirement.

---

# 4. SINGLE VSIX — TWO DEPLOYMENT MODES

Maintain a single distributable VSIX package per supported platform.

Prioritize Windows x64.

The same extension must support two deployment modes.

## 4.1 Standalone Mode — Default

Designed for ordinary team members who want to install and immediately use the extension.

Infrastructure:

- Bundled Java runtime.
- Spring Boot backend.
- H2 file-based persistent database.
- Caffeine in-process caching.
- Local server-managed sessions.
- Microsoft authentication.
- Persistent saved connections.
- Local validation history.
- Automatic workspace discovery.
- Manual Analysis Server connectivity.

The user must not be required to:

- Install Java manually.
- Install Maven.
- Install PostgreSQL.
- Install Redis.
- Install Docker.
- Install a separate Node.js backend runtime.
- Clone the development repository.
- Execute terminal commands.
- Start the backend manually.
- Configure database credentials.
- Pay for cloud hosting.

Standalone mode must be the default configuration after installing the VSIX.

## 4.2 Enterprise Mode — Optional

Designed for advanced users, developers and enterprise deployments.

Preserve the existing implementation:

- PostgreSQL.
- Redis.
- Spring Session Redis.
- Flyway.
- Docker Compose.
- Persistent asynchronous validation jobs.
- Monitoring and observability.
- Microsoft Entra authentication.

Support:

- Local Docker-managed infrastructure.
- Existing externally managed PostgreSQL and Redis instances.
- Configurable infrastructure endpoints.
- Persistent database storage.
- Distributed caching and session management.
- Connection reuse.
- Infrastructure health monitoring.

Do not remove the existing PostgreSQL, Redis or Docker Compose implementation.

Enterprise mode must remain fully functional and independently tested.

---

# 5. SHARED ARCHITECTURE AND CODE QUALITY

Use Spring Profiles and dependency injection to select infrastructure at application startup.

Suggested profiles:

- standalone
- enterprise
- test

Preserve existing development and authentication profiles where necessary.

Use appropriate infrastructure abstractions for:

- Metadata caching.
- Session management.
- Persistence.
- Job execution.
- Connection management.

Use existing Spring abstractions where sufficient instead of introducing unnecessary custom interfaces.

Share the following components across both deployment modes:

- Controllers.
- DTOs.
- Business services.
- Validation algorithms.
- Microsoft provider adapters.
- Authentication and authorization policies.
- Exception handling.
- Frontend.
- API contracts.

Do not duplicate business logic.

Do not perform repeated deployment-profile checks inside business services.

Initialize only the infrastructure required by the active profile.

Standalone mode must not attempt Redis or PostgreSQL connections.

Enterprise mode must not initialize unnecessary H2 or Caffeine infrastructure.

Verify database-specific SQL, Flyway migrations, locking, transaction semantics and asynchronous job execution independently for H2 and PostgreSQL.

Do not assume PostgreSQL-specific SQL works unchanged in H2.

Follow SOLID principles, separation of concerns and appropriate design patterns without overengineering.

---

# 6. VS CODE EXTENSION SETTINGS

Provide a simple deployment configuration in VS Code.

Suggested settings:

- validationSimulator.deploymentMode
- validationSimulator.infrastructureMode
- validationSimulator.backendUrl
- validationSimulator.postgresql.host
- validationSimulator.postgresql.port
- validationSimulator.postgresql.database
- validationSimulator.redis.host
- validationSimulator.redis.port

Default deployment mode:

standalone

Support enterprise infrastructure modes:

- Local managed infrastructure.
- Existing external infrastructure.

Do not store passwords, access tokens or client secrets in plaintext VS Code settings.

Use VS Code SecretStorage or appropriate operating-system credential storage.

Persist the selected deployment preference.

Display the currently active deployment mode and backend health status.

Changing deployment mode must perform a controlled backend restart.

Warn users that standalone and enterprise databases contain separate persistent data unless an explicit data migration mechanism exists.

Do not silently synchronize or overwrite data.

---

# 7. VS CODE COMMANDS

Provide appropriate extension commands:

- Validation Simulator: Open Dashboard
- Validation Simulator: Select Deployment Mode
- Validation Simulator: Start Enterprise Mode
- Validation Simulator: Check Infrastructure Health
- Validation Simulator: Restart Backend
- Validation Simulator: Stop Backend
- Validation Simulator: Sign In
- Validation Simulator: Sign Out
- Validation Simulator: Refresh Workspaces
- Validation Simulator: Refresh Metadata Cache
- Validation Simulator: View Diagnostics

Reuse existing commands where possible.

Avoid unnecessary duplication of commands or user interface elements.

Keep the ordinary user experience simple.

---

# 8. AUTOMATIC SPRING BOOT LIFECYCLE MANAGEMENT

Replace the legacy Node.js backend startup mechanism with a production-quality Spring Boot lifecycle manager.

The VS Code extension must:

1. Detect the supported operating system and architecture.
2. Locate the bundled Java runtime.
3. Locate the packaged Spring Boot executable JAR.
4. Resolve the selected deployment profile.
5. Initialize the required application data directories.
6. Select an available loopback port securely.
7. Start the Spring Boot backend automatically.
8. Wait for application readiness.
9. Verify backend compatibility and health.
10. Open the existing dashboard.

Implement:

- Startup timeout handling.
- Port conflict handling.
- Backend version compatibility.
- Meaningful startup diagnostics.
- Process ownership tracking.
- Duplicate-process prevention where appropriate.
- Safe handling of multiple VS Code windows.
- Graceful shutdown.
- Cancellation and recovery of interrupted validation jobs.
- Analysis Services connection cleanup.
- Resource cleanup after extension deactivation.
- Controlled recovery after unexpected backend termination.

Do not terminate unrelated Java processes.

Do not use unsafe shell command construction.

The local backend must bind to loopback only.

---

# 9. AUTOMATIC ENTERPRISE INFRASTRUCTURE MANAGEMENT

When Enterprise Mode is selected with local managed infrastructure:

1. Detect Docker availability.
2. Verify Docker Engine readiness.
3. Check PostgreSQL and Redis availability.
4. Request user authorization before starting managed infrastructure where necessary.
5. Start dedicated Docker Compose services if required.
6. Wait for database and cache readiness.
7. Launch Spring Boot using the enterprise profile.
8. Verify backend readiness.
9. Open the dashboard.

Use:

- Dedicated Compose project and service names.
- Persistent Docker volumes.
- Configurable ports.
- Health checks.
- Secure credentials.
- Appropriate network isolation.

Never:

- Delete persistent volumes automatically.
- Stop unrelated containers.
- Overwrite existing databases.
- Automatically install Docker without user authorization.
- Silently switch to standalone mode when enterprise infrastructure fails.

Support externally managed PostgreSQL and Redis without requiring Docker.

Docker must remain optional for standalone users.

Document Docker licensing and organizational prerequisites.

---

# 10. MICROSOFT ENTRA AUTHENTICATION

Implement secure Microsoft organizational authentication.

Support Microsoft-managed authentication methods, subject to organizational policies:

- Username and password.
- Passkeys.
- Microsoft Authenticator.
- Multi-factor authentication.
- Conditional Access.

Use the system browser for authentication.

For standalone VSIX distribution, use an appropriate public-client authentication architecture with Authorization Code Flow and PKCE.

Implement a secure browser-to-extension or browser-to-backend authentication handoff.

Preserve appropriate confidential-client authentication for hosted enterprise deployments if supported.

Do not bundle client secrets inside the VSIX.

Implement:

- Secure token acquisition.
- Resource-specific delegated access tokens.
- Token refresh.
- Token expiration handling.
- Session expiration.
- Reauthentication.
- Logout.
- Tenant and user isolation.
- CSRF protection.
- Secure session handling.

Use secure operating-system credential storage where persistent token storage is necessary.

Never expose Microsoft access tokens or refresh tokens to frontend JavaScript.

Never store plaintext user passwords.

Respect Microsoft tenant permissions, administrator consent, Conditional Access and licensing requirements.

Authentication must not grant access beyond the user's existing Microsoft permissions.

---

# 11. AUTOMATIC WORKSPACE AND MODEL DISCOVERY

After successful Microsoft authentication, automatically discover the resources that the authenticated user is authorized to access.

Support:

- Microsoft Fabric workspaces.
- Power BI workspaces.
- Workspace folders.
- Semantic models.
- Notebooks.
- Pipelines.
- Supported XMLA endpoints.

Use stable resource identifiers rather than display names as primary identifiers.

Implement automatic XMLA endpoint and catalog resolution where supported.

Distinguish between:

- Workspace discovery permissions.
- Item listing permissions.
- Definition retrieval permissions.
- Semantic model Build permissions.
- XMLA connectivity permissions.

Users should not need to repeatedly copy Analysis Server paths for supported cloud workspaces.

Preserve the existing manual connection mode for:

- SQL Server Analysis Services.
- Azure Analysis Services.
- Local Power BI Desktop.
- Supported manually configured Analysis Server endpoints.

Do not remove manual connectivity functionality.

---

# 12. PERSISTENT CONNECTION MANAGEMENT

Persist credential-free connection descriptors and user preferences.

Store:

- Tenant identifier.
- User identifier.
- Workspace identifier.
- Workspace name.
- Semantic model identifier.
- Model name.
- Supported server endpoint.
- Catalog information.
- Recently used connections.
- Preferred validation module.
- Connection metadata.
- Validation history.

Use:

- H2 in standalone mode.
- PostgreSQL in enterprise mode.

Do not persist raw access tokens, refresh tokens or passwords as ordinary connection descriptors.

Restore saved connections after application restart.

Revalidate authorization before allowing access to saved resources.

Do not treat a previously saved connection as permanent authorization.

---

# 13. REDIS AND CAFFEINE CACHING

Preserve the existing Redis implementation.

Use:

- Redis in enterprise mode.
- Caffeine in standalone mode.

Implement appropriate caching for:

- Workspace metadata.
- Semantic model metadata.
- Table definitions.
- Column definitions.
- Measures.
- Relationships.
- Schema information.
- Supported inventory data.
- Connection descriptors where appropriate.

Use:

- Cache-aside pattern.
- Configurable TTL.
- Explicit refresh.
- Cache eviction.
- Bounded cache sizes.
- Tenant and user-scoped cache keys.
- Single-flight loading or appropriate stampede protection.
- Cache hit and miss metrics.
- Graceful metadata-cache failure handling.

Do not cache authorization decisions indefinitely.

Verify current access before serving sensitive cached information.

Document any authorization-cache revocation window.

Do not silently bypass authorization when Redis is unavailable.

Do not fall back to unauthenticated sessions if the enterprise session store fails.

Do not serve stale validation data as fresh data.

Keep validation result freshness consistent with the original application.

---

# 14. ANALYSIS SERVICES CONNECTION MANAGER

Implement a managed connection lifecycle for Analysis Services and XMLA operations.

Support:

- Connection reuse.
- Connection health checks.
- Bounded connection capacity.
- Connection timeouts.
- Idle expiration.
- Query cancellation.
- Broken connection recovery.
- Graceful cleanup.
- Tenant and user isolation.
- Authentication expiration handling.

Retain the PowerShell and ADOMD.NET bridge where necessary.

Do not attempt to serialize live database connections or ADOMD.NET connection objects into Redis or PostgreSQL.

Redis must store appropriate serializable metadata, not live network connections.

Do not share authenticated connections across unrelated users or tenants.

Preserve existing DAX execution behaviour.

---

# 15. DURABLE VALIDATION JOBS

Preserve existing synchronous and NDJSON API contracts.

Introduce or complete durable asynchronous validation jobs where appropriate without changing existing frontend behaviour unexpectedly.

Support:

- Job identifiers.
- Job status.
- Progress tracking.
- Persistent job history.
- Idempotency.
- Controlled concurrency.
- Cancellation.
- Retry policies.
- Failure recovery.
- Worker ownership.
- Duplicate execution prevention.
- Result persistence.
- User and tenant ownership.
- Audit events.

Use database-backed job management where appropriate.

Verify job claiming, locking and recovery semantics separately for H2 and PostgreSQL.

Do not introduce Kafka or a separate distributed queue unless justified by measured requirements.

---

# 16. SELF-CONTAINED VSIX PACKAGING

The final Windows x64 VSIX must contain the required runtime components:

- VS Code extension runtime.
- Existing frontend assets.
- Spring Boot executable JAR.
- Compatible Java 25 runtime.
- Required runtime configuration.
- Required Microsoft connectivity adapters where redistribution is permitted.
- Standalone deployment configuration.
- Enterprise deployment configuration.
- Docker Compose configuration for optional enterprise mode.
- Backend startup and shutdown management.
- Required licenses and notices.

H2 and Caffeine must operate as embedded Java dependencies without requiring separate installation.

Evaluate a legally redistributable Java runtime.

Consider runtime size optimization only after confirming compatibility with Spring Boot, TLS, Microsoft authentication, JDBC and all required integrations.

Verify Microsoft adapter redistribution licensing.

Identify unavoidable operating-system or Microsoft prerequisites.

Do not package:

- Development credentials.
- Client secrets.
- Access tokens.
- Refresh tokens.
- User passwords.
- Company data.
- Local database contents.
- Unnecessary development dependencies.
- Obsolete backend files.
- Temporary files.
- Logs.
- Test-generated artifacts.

Store persistent user data outside the extension installation directory.

Extension upgrades must preserve saved connections, preferences and validation history.

Provide a repeatable build command that:

1. Builds and tests the Spring Boot backend.
2. Builds the frontend and VS Code extension.
3. Prepares the required Java runtime.
4. Packages approved connectivity adapters.
5. Assembles runtime assets.
6. Produces the final versioned VSIX.
7. Verifies the package contents.
8. Generates a checksum and release information.

Use platform-specific packaging where necessary.

---

# 17. SECURITY HARDENING

Implement appropriate security controls for both deployment modes.

Include:

- Loopback-only local backend binding.
- Authenticated local API access.
- Secure extension-to-backend communication.
- Origin validation.
- CSRF protection.
- Appropriate CORS restrictions.
- Input validation.
- Request size limits.
- File upload limits.
- Safe file path handling.
- Analysis Server destination validation.
- Secure subprocess execution.
- Protection against command injection.
- Protection against unauthorized server-side requests.
- Sensitive data masking.
- Secure credential storage.
- Tenant and user isolation.
- Audit logging.
- Least-privilege Microsoft permissions.
- Dependency vulnerability scanning.

Do not assume localhost is automatically trusted.

Do not expose Actuator endpoints containing sensitive information.

Never log authentication tokens, passwords or sensitive customer data.

Preserve organizational security requirements.

---

# 18. PERFORMANCE AND RESOURCE OPTIMIZATION

The dual-profile architecture must not introduce unnecessary runtime overhead.

Requirements:

- Select infrastructure at startup.
- Initialize only active-profile components.
- Avoid repeated profile checks.
- Avoid unnecessary database calls.
- Avoid redundant Microsoft API calls.
- Reuse appropriate Analysis Services connections.
- Use bounded caches.
- Use bounded worker pools.
- Prevent unbounded memory growth.
- Stream large responses where appropriate.
- Preserve existing file and batch-processing limits.
- Release resources after completion.
- Avoid unnecessary background processes.

Benchmark:

- Application startup time.
- Extension activation time.
- JVM heap usage.
- Total process memory.
- Cache hit latency.
- Cache miss latency.
- Cold-cache metadata retrieval.
- Warm-cache metadata retrieval.
- Analysis Services connection establishment.
- Connection reuse performance.
- Database operation latency.
- Validation execution time.
- Concurrent request handling.
- Batch validation throughput.
- VSIX package size.
- Shutdown and resource cleanup.

Compare against the original Node.js implementation using equivalent workloads.

Compare standalone and enterprise profiles independently.

Do not fabricate performance improvements.

Document measured results, bottlenecks, tradeoffs and limitations.

---

# 19. LEGACY NODE.JS BACKEND CLEANUP

The final application must not depend on a running Node.js backend.

Maintain a cleanup tracker:

docs/migration/cleanup-tracker.md

Classify existing files as:

- Active Spring Boot backend.
- Required frontend.
- Required VS Code extension.
- Required build tooling.
- Required PowerShell adapters.
- Legacy Node.js backend.
- Migration compatibility code.
- Regression fixtures.
- Generated artifacts.
- Obsolete files.

Remove obsolete Node.js backend files only after their Java replacements pass regression testing.

Final cleanup must include, where no longer required:

- Legacy server.js.
- Backend-only Node.js modules.
- Legacy backend startup scripts.
- Temporary forwarding and proxy implementations.
- Obsolete backend dependencies.
- Unused configuration.
- Duplicate implementation code.
- Obsolete ports and environment variables.
- Dead code.
- Outdated generated artifacts.

Preserve:

- Required frontend JavaScript.
- React components.
- Web Workers.
- VS Code TypeScript extension.
- Required npm build tooling.
- Required PowerShell and ADOMD.NET adapters.
- Golden Master fixtures.
- Regression testing assets.

Do not delete files merely because they contain JavaScript or TypeScript.

Do not modify unrelated user changes.

Retain a Git rollback reference before final backend retirement.

---

# 20. TESTING AND REGRESSION REQUIREMENTS

Maintain and extend existing tests.

Required coverage:

- All 26 API operations.
- All five validation modules.
- Golden Master regression.
- Java unit tests.
- Spring Boot integration tests.
- PostgreSQL integration tests.
- Redis integration tests.
- H2 integration tests.
- Caffeine cache tests.
- Authentication tests.
- Authorization tests.
- Tenant isolation tests.
- Session management tests.
- Workspace discovery tests.
- Connection lifecycle tests.
- Job execution and recovery tests.
- Batch streaming tests.
- File comparison tests.
- Workbook export tests.
- Security tests.
- VS Code extension lifecycle tests.
- VSIX packaging tests.

Use mocked Microsoft providers for deterministic automated testing.

Perform live Microsoft integration testing when an authorized tenant is available.

Clearly distinguish mocked tests from live integration tests.

Do not mark blocked or skipped tests as passed.

---

# 21. CLEAN-MACHINE ACCEPTANCE TEST

This is a mandatory release gate.

Test the packaged VSIX on a clean Windows x64 machine with VS Code installed but without separately installed:

- Java.
- Maven.
- PostgreSQL.
- Redis.
- Docker.
- Node.js backend.
- Original development repository.

Verify standalone mode:

1. Install from VSIX.
2. Activate the extension.
3. Automatically start Spring Boot.
4. Initialize H2.
5. Initialize Caffeine.
6. Open the dashboard.
7. Authenticate with Microsoft.
8. Discover authorized workspaces.
9. Restore saved connections.
10. Execute all five validation modules.
11. Verify manual Analysis Server connectivity where supported.
12. Export validation reports.
13. Restart the extension.
14. Verify persistent data.
15. Upgrade the extension.
16. Verify data preservation.
17. Shut down the backend safely.

Separately verify enterprise mode using the same VSIX with available PostgreSQL and Redis infrastructure.

Verify:

- Deployment mode selection.
- Infrastructure health checks.
- Optional Docker Compose startup.
- PostgreSQL persistence.
- Redis caching.
- Redis session management.
- Enterprise authentication.
- All validation modules.
- Controlled backend restart.
- Infrastructure failure handling.
- No silent fallback.
- Resource cleanup.

Do not claim zero-setup distribution is complete until clean-machine acceptance testing succeeds.

Document any unavoidable prerequisites or blocked live tests.

---

# 22. DOCUMENTATION AND KNOWLEDGE TRANSFER

Maintain the existing documentation structure.

Update or create:

- AGENTS.md
- PROJECT_PLAN.md
- README.md
- docs/architecture/HLD.md
- docs/architecture/LLD.md
- docs/architecture/database-design.md
- docs/architecture/sequence-diagrams.md
- docs/adr/
- docs/kt/
- docs/testing/
- docs/performance/
- docs/interview/
- docs/migration/cleanup-tracker.md
- docs/deployment/standalone-vsix.md
- docs/deployment/enterprise-mode.md
- docs/deployment/vsix-build.md
- docs/security/authentication.md
- docs/security/threat-model.md

Document:

- Complete application architecture.
- End-to-end request flow.
- Extension activation flow.
- Backend lifecycle.
- Authentication flow.
- Workspace discovery.
- Redis and Caffeine caching.
- PostgreSQL and H2 persistence.
- Analysis Services connectivity.
- Durable validation jobs.
- Design patterns.
- Architecture decisions.
- Alternatives considered.
- Performance tradeoffs.
- Production failure scenarios.
- Debugging procedures.
- Security decisions.
- Testing strategy.
- Deployment and rollback.
- Interview-oriented explanations.

Explain not only what was implemented, but why it was implemented and which alternatives were rejected.

Distinguish implemented functionality from proposed functionality.

Do not fabricate resume metrics or implementation claims.

---

# 23. IMPLEMENTATION ORDER

Continue from the current migration state.

Do not restart completed phases.

Prioritize:

Phase A:

- Complete remaining native Spring Boot API implementations.
- Preserve legacy behaviour.
- Expand Golden Master coverage.

Phase B:

- Complete authentication.
- Workspace discovery.
- XMLA resolution.
- Saved connections.
- Metadata caching.
- Analysis Services connection management.

Phase C:

- Complete durable jobs and enterprise infrastructure.
- Add standalone H2 and Caffeine support.
- Verify both profiles.

Phase D:

- Implement VS Code deployment mode selection.
- Implement Spring Boot lifecycle management.
- Implement optional enterprise infrastructure management.

Phase E:

- Complete self-contained VSIX packaging.
- Perform security and performance testing.
- Perform clean-machine acceptance testing.

Phase F:

- Complete legacy Node.js backend retirement after all required gates pass.
- Finalize documentation.
- Prepare the release VSIX.
- Provide complete KT and architecture documentation.

Independent implementation work may proceed in parallel where safe.

Do not allow unavailable live Microsoft credentials to block unrelated development.

However, do not claim live integration or production readiness without verification.

---

# 24. FINAL RELEASE GATE

Before declaring the migration complete, verify:

- 26/26 API operations implemented natively in Java.
- All five validation modules working.
- No runtime dependency on the legacy Node.js backend.
- Existing business logic preserved.
- Standalone profile operational.
- Enterprise profile operational.
- PostgreSQL retained.
- Redis retained.
- H2 and Caffeine operational.
- Microsoft authentication verified.
- Workspace discovery verified.
- Manual Analysis Server connectivity verified.
- Saved connections working.
- Connection reuse working.
- Security tests passed.
- Regression tests passed.
- Performance benchmarks documented.
- Clean-machine VSIX installation verified.
- No bundled secrets.
- Legacy cleanup completed.
- Documentation completed.
- Rollback reference available.

Obtain explicit approval before irreversible legacy backend retirement or final release if required verification remains blocked.

---

# 25. IMPLEMENTATION REPORT

After each implementation increment, provide:

1. Native Java API count out of 26.
2. Remaining legacy API operations.
3. Completed validation modules.
4. Authentication status.
5. Workspace discovery status.
6. Analysis Services connectivity status.
7. PostgreSQL implementation status.
8. Redis implementation status.
9. H2 implementation status.
10. Caffeine implementation status.
11. Standalone profile status.
12. Enterprise profile status.
13. VS Code lifecycle status.
14. VSIX packaging status.
15. Files created.
16. Files modified.
17. Files removed.
18. Tests executed and actual results.
19. Performance measurements.
20. Security findings.
21. Known behavioural differences.
22. Remaining blockers.
23. Cleanup tracker status.
24. Build and run commands.
25. Next implementation priorities.

Do not fabricate results.

Continue implementation rather than repeatedly producing planning-only responses.

Stop for approval only when an irreversible action, significant architectural deviation, security-sensitive decision or final release gate requires it.

---

# FINAL EXPECTED PRODUCT

Validation Simulator — Enterprise Edition

A single Windows x64 VSIX package supporting:

Standalone Mode:

Install VSIX → Open Extension → Microsoft Sign-In → Discover Workspaces → Start Validation.

Enterprise Mode:

Install VSIX → Select Enterprise Mode → Connect or Start PostgreSQL and Redis → Microsoft Sign-In → Start Validation.

Both modes must use the same Spring Boot business logic, frontend and validation algorithms.

The final product must preserve the simplicity of the original extension while providing production-quality backend architecture, optional enterprise infrastructure, security, persistence, caching, connection management and measurable performance.

Continue the existing migration immediately.

Do not rebuild the project from scratch.

Do not remove previously implemented enterprise capabilities.

Do not change existing validation business logic.

Do not introduce paid cloud hosting as a mandatory dependency.
