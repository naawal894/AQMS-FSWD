# AQMS infrastructure plan and demonstration guide

## Start the demo

For the lightweight local path see the README. For the full lab use Docker Compose v2, a private environment file and the commands below. Set POSTGRES_PASSWORD and AQMS_JWT_SECRET to independent random secrets. Set DATABASE_URL to point to the Compose service postgres with the same credentials. Configure AQMS_ADMIN_EMAIL and AQMS_ADMIN_PASSWORD to create the first operator. See [deployment](docker-deployment.md). The submission does not include credentials.

1. Start the base stack with `docker compose up -d --build --wait`. It runs Postgres, Redis, one API, one worker and one Nginx frontend. Migration and seed jobs run before the API. Open http://127.0.0.1:8080.
2. Sign in as Super Admin and choose **Operations**. The coverage bar groups mapped cities by forecast input age. Current means newer than two hours, expiring means two to three hours, and unavailable means no eligible run in the last three hours. This describes freshness, not prediction accuracy.
3. Inspect the last published provider timestamps, API latency, history hits, bypasses and recent worker stages. Refresh manually or leave the tab visible for 30 seconds. Activity covers at most 1,000 recent API calls over five minutes. Timing measures app response preparation before proxy transmission. An unavailable telemetry store gives process-local request figures. The worker is unknown until it reports a cycle. A Redis restart clears telemetry until new traffic arrives.
4. Load a city with history. In the Network panel re-request the identical history path before its 45-second expiry. Look for X-AQMS-Cache MISS then HIT. Access is checked against the current database scope before any lookup. The key includes role, provincial and regional scope, city, station, horizon, series and ingestion generation. The oldest returned timestamp also bounds the cache lifetime. Empty or uncached history uses BYPASS. The aggregate dashboard and account endpoints are never stored in this history cache.
5. Use [the measured stress results](stress-report.md) and [the loading report](lazy-loading-report.md) for the demo. Use the disposable test harness for performance work, never a production workload.

## Implementation plan and status

| Work | Implementation | Verification |
| --- | --- | --- |
| Portal and chart loading | Dynamic role, analytics, map and Operations modules with a reload fallback | Chrome requests and simulated interrupted module |
| Static delivery | Gzip, ETags, immutable fingerprinted assets, HTML revalidation and private API responses | Header checks and repeat fetch |
| Reliability | Redis with a 32 MiB data target, expiration, bounded calls, database fallback and automatic recovery | Redis interruption drill |
| Traffic control | Per-address Nginx burst controls and shared per-account login, registration and recovery budgets | HTTP 429, retry countdown and recovery |
| Observability | Super-admin-only aggregated SQL queries, source coverage, worker history and p95 | Role checks, desktop and mobile Chrome |
| Scale | Optional second API with DNS-resolving Nginx upstream, one worker and one migration job | Both API logs received traffic |
| CDN preparation | HTTPS asset origin and local pull-through static cache | MISS, HIT and blocked API at the edge |
| Recovery | Encrypted scheduled backups, retention and disposable restore | Restored schema and counts |
| Stress testing | One and two API replicas, bounded parallelism and response checks | Included script and measured results |

## Scaling and edge delivery

Start the lab with `docker compose -f compose.yaml -f compose.ops.yaml up -d --build --wait`. The overlay requests two API replicas and an edge on loopback port 8081. The web proxy resolves the api service every five seconds. Database, worker and Redis stay singletons. API replicas share the same JWT signing secret. Keep the total database connection budget below the server limit with room for the worker and maintenance. The second replica does not protect against failure of the single host.

The local edge accepts only /assets/ requests. Copy a real hashed script path from the HTML and request it twice from port 8081. Look for X-Edge-Cache. Keep access to /api/ on the application origin. For a real CDN, configure HTTPS and a static-only origin route for /assets/ with the same cache policy. Set VITE_ASSET_ORIGIN to the HTTPS origin without a trailing slash during the frontend build. The GitHub image job reads the repository variable of the same name. Keep the preceding release's hashed files available during rollout. External CDN provisioning and DNS changes require an owned domain and provider access.

Nginx uses its directly observed peer address. The auth zone allows 15 requests per minute with burst 10. History and forecasts share a separate 20 per second budget with burst 50. The shared account budget is eight requests per action per 60 seconds when Redis is available. A Redis outage leaves Nginx and the five-attempt database limit in place. If an outer proxy hides client addresses, configure real-IP handling for the exact trusted ingress addresses before relying on per-client fairness. Never trust forwarded client headers directly from the internet.

## Backups and restore drills

Run backups only after provisioning a private key file outside version control. Use a random high-entropy passphrase on the first line, at least 32 characters. Keep a separate secure copy of this key. Set AQMS_BACKUP_KEY_FILE to its path and AQMS_BACKUP_DIR to a dedicated persistent directory, ideally an encrypted off-host mounted volume. The host directory defaults to ./backups. Keep key files and backups outside the build context when using custom paths.

- Start the scheduled service with `docker compose -f compose.yaml -f compose.ops.yaml --profile backup up -d backup`. It takes a snapshot immediately and then daily. AQMS_BACKUP_INTERVAL is in seconds and AQMS_KEEP_DAYS defaults to 7. Cleanup targets only matching AQMS archive names older than the retention window after a successful dump.
- For a manual snapshot use `docker compose -f compose.yaml -f compose.ops.yaml run --rm backup once`.
- Test a snapshot with `docker compose -f compose.yaml -f compose.ops.yaml run --rm backup restore-test FILENAME`. Substitute the exact timestamped filename from the backup directory. This decrypts inside the temporary container and restores to a newly created database on that Postgres server, checks the migration revision and row counts, then removes only the temporary database. It needs permission to create databases and enough free space. Run only against trusted snapshots. Use a separate staging server for large restores.
- Read the backup logs and compare counts with the snapshot time. Schedule a periodic restore drill. The backup covers application data, not roles, server configuration, keys or environment files. Offsite storage is an operator choice. It has not been attached to production.

See [stress measurements](stress-report.md) for capacity limits. Keep one API by default on the inspected low-memory host. Run a new test on matched staging hardware before raising concurrency.
