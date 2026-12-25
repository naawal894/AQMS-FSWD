# AQMS Docker build and deployment

The reference target is one Docker Compose VM with PostgreSQL 16 on a private Compose network and the web container bound to the host loopback interface. For public use, put an HTTPS reverse proxy in front of the web port. Configure backups to a different machine or storage account. A named Docker volume survives container replacement and does not provide an off-host backup.

[Oracle Always Free compute](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm) offers an ARM-based option for this Compose architecture. VM availability depends on region capacity and idle instances can be reclaimed. [Render's free tier](https://render.com/docs/free) is useful for a preview, but its worker, SMTP and database restrictions make it a poor match for the full stack.

## Configuration

Keep environment values in a private host file outside Git.

| Setting | Purpose |
| --- | --- |
| `POSTGRES_DB`, `POSTGRES_USER`, `POSTGRES_PASSWORD` | Initialize the Compose-managed PostgreSQL instance. The password is mandatory. |
| `DATABASE_URL` | PostgreSQL SQLAlchemy URL using the `postgresql+psycopg` driver and the `postgres` service hostname. URL-encode the password portion. The migration and API services use the same database. |
| `AQMS_JWT_SECRET` | Independently generated private signing value of at least 32 bytes. |
| `AQMS_ADMIN_EMAIL`, `AQMS_ADMIN_PASSWORD`, `AQMS_ADMIN_NAME` | Optional idempotent Super Admin seed executed automatically by the `migrate` service (`python -m app.seed_admin --skip-if-unconfigured`). Password must be 12–128 characters. |
| `AQMS_WAQI_STATIONS` | Optional comma-separated `City:StationID` mappings applied during `seed_admin` (for example `Lahore:11765`). |
| `AQMS_HTTP_PORT` | Loopback port for the HTTPS proxy, default 8080. |
| `AQMS_API_IMAGE`, `AQMS_WEB_IMAGE` | Registry references for a single tested commit when deploying published images. |
| `WAQI_API_TOKEN` | Worker-only provider credential, required once a verified station catalogue is configured. |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_FROM`, `SMTP_USERNAME`, `SMTP_PASSWORD` | SMTP with STARTTLS. The API sends verification codes and the worker sends threshold alerts after verification. |
| `AQMS_WORKER_INTERVAL_SECONDS` | Poll period in seconds, default 900. Use a period compatible with the WAQI account's quota. |
| `VITE_TILE_URL`, `VITE_TILE_ATTRIBUTION` | Optional public build settings for Leaflet map tiles. Leave both blank to use the default Esri World Shaded Relief basemap, set both to override the provider, or set `VITE_TILE_URL=off` for local boundary-only fallback. Set them in GitHub repository variables to override CI Docker images. |

For a new local database, run `docker compose up -d --build --wait`. Compose waits for PostgreSQL, applies migrations, seeds the geography catalogue (`python -m app.seed`), and runs the idempotent Super Admin & station seed (`python -m app.seed_admin --skip-if-unconfigured`), then starts the API, worker, and web app.

You can also seed or update an administrator manually with `python -m app.seed_admin --email <operator-email> --password <12-128-char-password> --name "<operator-name>"` (or interactively via `python -m app.provision bootstrap-admin --email <operator-email> --name <operator-name>`), and configure stations with `python -m app.provision set-station --city-id <id> --station-id <WAQI-id>` or `AQMS_WAQI_STATIONS`. The worker polls configured stations and marks unconfirmed SMTP outcomes as unknown.

Use the [WAQI and SMTP staging checks](integration-checks.md) before enabling these integrations for a deployment.

For an existing legacy database, restore it into a separate PostgreSQL instance first. Compare its tables, fields and constraints with migration `0001_main_schema`. For an exact verified baseline, stamp that revision and apply later upgrades on the restored database, then compare row counts and working relationships. The migration deliberately refuses to create an already-existing schema. Do not stamp or migrate the sole copy of a live database without confirmed backup and restore evidence.

Migration `0009_workflow_integrity` checks legacy role assignments, coordinates, statuses, and alert thresholds before changing the schema. Resolve any named validation failures on the restored copy using the intended role or decision history. Valid `provincial_officer` rows become `provincial_admin` without changing their scope. Migration `0010_station_identity` preserves reading IDs and alert history while separating readings from different stations. Run these upgrades during a maintenance window if the affected tables are serving traffic.

## Local PostgreSQL without Docker

Use a separate empty test database on the installed PostgreSQL server. Reserve the database for AQMS tests and use a role that owns only the disposable test database. The PostgreSQL regression suite writes data to its selected database.

1. Check the server with `pg_isready -h 127.0.0.1 -p 5432` and create the dedicated database with a suitably authorized local role using `createdb`.
2. Use a PostgreSQL password file or an equivalent local secret mechanism. Set `DATABASE_URL` to the local test database using the `postgresql+psycopg` driver. Set `AQMS_JWT_SECRET` in the server shell.
3. Install `requirements.txt` into a virtual environment. Run `python -m alembic upgrade head`, `python -m app.seed`, and `python -m pytest -q` using the same test URL.
4. Start the API with `uvicorn app.main:app`. Run `npm ci` and `npm run dev` inside `frontend/`. Vite proxies API requests to the local API.
5. Run `python -m app.seed_local_accounts` against the loopback PostgreSQL database `aqms_integration_test` to provision one account per role. Choose a password at the hidden prompt. All four demo accounts use that password, and the command prints their emails. Run again with `--reset-passwords` to replace existing demo passwords and invalidate their old sessions. This also works with accounts created by the older random-password seeder.

## CI and delivery

Integration runs the backend, frontend, and security checks, then exercises a four-role journey through Docker Compose and Nginx. A successful push to `main` publishes AMD64 and ARM64 images to GHCR. Deployment pulls the API and web images tagged with the same full commit SHA.

Provision the VM with Docker Compose, a private `/srv/aqms/.env`, and HTTPS in front of the loopback web port. Restrict the GitHub `production` environment to the `main` branch. Set `AQMS_DEPLOY_HOST` and `AQMS_DEPLOY_USER` as environment variables and `AQMS_DEPLOY_SSH_KEY` and `AQMS_DEPLOY_KNOWN_HOSTS` as environment secrets. Verify the VM host key independently. The deployment user needs permission to run the Compose project, which grants privileged Docker access. The deployment job passes its short-lived, read-only Actions token to GHCR over SSH and cleans up the registry credentials after the deployment attempt.

Set `AQMS_AUTO_DEPLOY=true` to deploy after successful publishing on `main`, or dispatch **Deploy published AQMS images to Oracle Cloud VM** from `main` with a published commit SHA. The workflow copies the Compose manifest from that commit, applies migrations, and checks API and web readiness. Verify public HTTPS separately. An attempted rollback can restore the prior images only when they are compatible with the database schema. Rehearse backup restoration before releasing an incompatible migration.
