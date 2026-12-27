# AQMS - Air Quality Monitoring System

This repository continues the team's work from [warda-git/AQMS-FSWD](https://github.com/warda-git/AQMS-FSWD). The original repository contains the earlier commit history.

Full-stack Air Quality and Smog Monitoring System for Pakistan featuring a FastAPI REST service, 15-table PostgreSQL schema with 12 Alembic migrations, four role-scoped React civic portals (`Citizen`, `Regional Officer`, `Provincial Admin`, `Super Admin`), background WAQI/Hawanama/CAMS ingestion and alert/forecast worker, Docker Compose deployment stack, and automated GitHub Actions CI/CD pipelines. See [PostgreSQL and Docker deployment](docs/docker-deployment.md), [WAQI and SMTP staging checks](docs/integration-checks.md), [city catalogue reconciliation](docs/city-catalogue.md), and [map geography provenance](docs/map-geography.md).

## Infrastructure and demo evidence

- [Operations dashboard, Redis, encrypted backups and optional replica setup](docs/operations.md)
- [Lazy loading and delivery measurements](docs/lazy-loading-report.md)
- [Reproducible stress test and recovery results](docs/stress-report.md)
- [AQMS Final Academic Report (DOCX)](docs/report/AQMS%20Final%20Academic%20Report.docx)

The root development command works without Redis. Docker Compose starts a private Redis service for shared history caching, account budgets and worker telemetry. To see those features, use the Compose instructions and open **Operations** as a Super Admin.

## Run the submission locally

Use Python 3.12 and Node.js 24. Open PowerShell in the extracted project directory.
This demo uses a local SQLite file. PostgreSQL setup is covered below.

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
npm --prefix frontend ci
$env:AQMS_JWT_SECRET = python -c "import secrets; print(secrets.token_hex(32))"
$env:DATABASE_URL = "sqlite:///./aqms.db"
npm run migrate
npm run seed
npm run dev
```

Open the URL printed by Vite (usually http://localhost:5173) and register a citizen.
The API listens on port 8000. The worker needs internet access for readings and history.
For later starts activate the same environment, set the two variables and run `npm run dev`.
Changing the signing key invalidates earlier sessions. Keep a stable private key for persistent use.
Sign-in returns an HS256 JWT bearer token valid for 30 minutes.
Run migrations before starting the updated API. Email verification and recovery issue six-digit codes valid for 30 minutes with five attempts per code. Requests have a 15-minute cooldown. Keep the JWT secret stable while codes are outstanding.

## Semester Project Highlights

- **102 verified cities** across Punjab, Sindh, Khyber Pakhtunkhwa, Balochistan, Islamabad Capital Territory, Azad Jammu & Kashmir, and Gilgit-Baltistan (reconciled from 109 entries with preserved IDs, aliases, and 6 pending localities documented in `docs/city-catalogue.md`).
- **City map & drawer:** Default OpenStreetMap street basemap (`VITE_TILE_URL=off` offline fallback), bundled public-domain `PAK-ADM1` and northern disputed boundary GeoJSON (`docs/map-geography.md`), zoom-dependent numeric AQI badges, reduced-motion `flyTo`, scoped filters, and responsive `CityDetailDrawer`.
- **City analytics & comparison:** Pure TypeScript history/comparison/forecast/anomaly engine (`frontend/src/analytics/statistics.ts`, tested via `node --test scripts/test_analytics_statistics.mjs`), 30-day (`720h`) window, gap-preserving charts, source-honest pollutant trends (WAQI sub-indices vs Hawanama PM2.5 µg/m³ vs CAMS AQI), intersecting-bucket multi-city comparison, and persistence-benchmarked forecast evaluation.
- **Role-scoped staff portals:** Consistent editorial design tokens, CAMS estimate visibility, and role-safe map drawers across Citizen, Regional Officer, Provincial Admin, and Super Admin.

## Project Overview

AQMS is a Full Stack Web Development semester project designed to support air quality monitoring, historical AQI analysis, city comparisons, and AQI forecasting in Pakistan.

**Institution:** Air University

**Course:** Full Stack Web Development Lab (`CS-301L`)

**Academic Session:** 2026–2027

**Course Instructor:** Hafiz Obaid Ullah

**Submitted by:** Warda Aslam (242441), Samra Kalwar (241942), Nawal Fateh (242211)

**Scope:** Full-Stack Semester Project (Backend, Database, ML Forecasting, 4-Role React Frontend, DevOps/CI/CD, Operations & Jira Tracking)

## Team & Contributions

### Warda Aslam (242441)
- Designed the PostgreSQL/SQLAlchemy database foundation (`app/database.py`, `app/models.py`), initial geography seeding (`app/seed.py`), and user/favorites/AQI CRUD operations (`app/crud.py`).
- Built the historical AQI CSV importer (`app/data_import.py`), history/map/comparison queries (`app/aqi_queries.py`), and role-based geographic scope filtering (`app/geography_scope.py`).
- Implemented WAQI observation storage (`app/waqi_storage.py`), stale-flagged cached fallback (`app/cache_fallback.py`), and the WAQI response handler (`app/aqi_response_handler.py`).
- Developed Ridge Regression AQI forecasting (`app/forecasting.py`), forecast persistence (`app/forecast_storage.py`), plotting utilities (`app/plotting.py`), and historical Lahore evaluation (`app/real_aqi_evaluation.py`).
- Added the initial PostgreSQL/ML test suite, GitHub Actions workflows, database design review (`docs/database-design-review.md`), and forecast response contract (`docs/forecast-response-contract.md`).

### Samra Kalwar (241942)
- Built the initial FastAPI `app/api/v1/` backend prototype covering auth, AQI, alerts, cities, dashboard, favorites, feedback, forecast, incidents, requisitions, and users.
- Provided initial Pydantic schemas, security/config helpers, service prototypes (`forecast_service.py`, `waqi_service.py`), seed data, and API sync test script.
- Documented the initial API contracts in `README.md`.

### Nawal Fateh (242211)
- **Backend refactoring, unification & migrations:** Consolidated the backend onto the shared PostgreSQL/SQLAlchemy schema (replacing the parallel `app/api/v1/` prototype and removing committed `__pycache__` binaries), refactored and extended existing database, seeding, geography-scope, and ingestion modules, and authored 12 versioned Alembic migrations (`0001_main_schema` through `0012_code_attempts`).
- **Authenticated FastAPI services, RBAC & security:** Built the production FastAPI routers (`app/main.py`, `app/api_auth.py`, `app/api_monitoring.py`, `app/api_alerts.py`, `app/api_workflows.py`), HS256 JWT authentication, role-scoped workflows (`Citizen`, `Regional Officer`, `Provincial Admin`, `Super Admin`), administrator/station bootstrap (`app/provision.py`, `app/seed_admin.py`), 4-role local QA seeding (`app/seed_local_accounts.py`), strict input validation omitting submitted values from errors (`app/input_validation.py`), verified email password recovery with session revocation, atomic 6-digit OTP verification codes with attempt limits and cooldowns, and branded transactional HTML/text email delivery (`app/mail.py`, `app/email_message.py`, `app/email_assets/`).
- **Environment, database & external-service provisioning:** Provisioned and configured the runtime environment (`.env` / `.env.example`), including the live database connection (`DATABASE_URL`), live WAQI API token (`WAQI_API_TOKEN`), STARTTLS SMTP mail relay (`SMTP_HOST`, `SMTP_PORT`, `SMTP_FROM`, `SMTP_USERNAME`, `SMTP_PASSWORD`), JWT signing and CORS configuration (`AQMS_JWT_SECRET`, `AQMS_CORS_ORIGINS`), and admin/station/provider environment wiring.
- **React / TypeScript frontend & UI redesign:** Built the entire Vite/React/TypeScript frontend (`frontend/src/main.tsx`, `api.ts`, `citizen.tsx`, `staff.tsx`), established shared AQMS design tokens, typography, horizon brand mark, and responsive navigation (`style.css`, `citizen.css`, `brand.tsx`, `portal-header.tsx`), redesigned illustrated sign-in, registration, and recovery flows (`auth-layout.tsx`, `auth.css`), added client-side form validation, OTP paste/manual fallback, keyboard navigation & ARIA accessibility fixes, and isolated requisition decision drafts with fresh confirmation.
- **102-city Pakistan catalogue & citizen monitor:** Reconciled 109 Pakistan provider entries into 102 verified cities preserving existing IDs and aliases (`app/city_catalogue.csv`, `app/city_catalogue.py`, `docs/city-catalogue.md`), built the searchable all-cities directory (`city-directory.tsx`), and upgraded the citizen monitor with selected-city reports, responsive WebP city prints with deterministic fallback artwork (`city-artwork.tsx`), source freshness indicators, and telemetry cards.
- **Interactive terrain map & geography:** Integrated the Esri World Shaded Relief basemap with `VITE_TILE_URL=off` offline fallback, bundled public-domain `PAK-ADM1` and northern disputed boundary GeoJSON (`pakistan-admin1.json`, `pakistan-boundary.ts`, `docs/map-geography.md`), stabilized Leaflet lifecycle with numeric AQI markers, reduced-motion `flyTo`, zoom-based marker clustering and collision indexing (`analytics/map-groups.ts`), scoped filters, responsive `CityDetailDrawer` with 24-hour sparkline, and role-safe staff map views.
- **Analytics & multi-source forecasting pipeline:** Built the pure TypeScript statistics engine (`frontend/src/analytics/statistics.ts`) powering 30-day (`720h`) gap-preserving history charts, source-honest pollutant cards, compact AQI gauges, intersecting-bucket multi-city comparison, and persistence-benchmarked forecast overlays with statistical anomaly notes; integrated live WAQI, PAQI Hawanama, and Open-Meteo CAMS history backfill and gap repair (`app/ingest_waqi.py`, `app/ingest_hawanama.py`, `app/ingest_estimates.py`, `app/forecast_job.py`, `app/worker.py`) with automatic forecast refresh and scoped pipeline health reporting.
- **Performance, Redis caching, operations & scaling:** Implemented on-demand lazy loading for role portals, maps, charts, and operations with retry handling and `VITE_ASSET_ORIGIN` CDN support (`portal-routes.tsx`), Redis authorized history caching with bounded outage fallback (`app/operations.py`), worker and API latency telemetry, the Super Admin Operations dashboard (`operations.tsx`), Nginx gzip compression/load balancing/rate-limit retry headers (`frontend/nginx.conf`), opt-in API replica scaling (`compose.ops.yaml`), static edge caching (`infra/edge.conf`), and encrypted PostgreSQL backup and restore drills (`infra/backup.sh`).
- **Oracle Cloud VM setup & production deployment:** Handled the full deployment independently, including provisioning and configuring the Oracle Cloud VM (ARM64 Docker Compose host, private `/srv/aqms/.env`, loopback web binding behind an HTTPS reverse proxy, and GitHub `production` environment SSH credentials/host-key verification), multi-architecture (`AMD64`/`ARM64`) GHCR OCI image publishing, and the automated Oracle Cloud VM deployment pipeline (`.github/workflows/deploy.yml`) with preflight commit validation, migrations, readiness health checks, and automatic rollback on failure.
- **Docker, CI/CD, testing & documentation:** Containerized the full stack (`Dockerfile`, `frontend/Dockerfile`, `compose.yaml`, `scripts/dev.py`), configured the 7 GitHub Actions workflows (SQLite/PostgreSQL backend tests, frontend CI, Trivy security scanning, Docker Compose integration with Playwright browser smoke in `scripts/browser-smoke.cjs`, OCI image publishing, and Oracle VM deployment), expanded the backend pytest suite, Node.js test suites (`test_analytics_statistics.mjs`, `test_map_groups.mjs`, `test_input_validation.mjs`), and isolated replica stress harness (`scripts/stress_test.py`), and authored the deployment, QA, operations, lazy-loading, stress, and audit docs.

## Technology Stack

- **Backend:** Python 3.12, FastAPI, SQLAlchemy ORM, Alembic, PostgreSQL 16, Redis 8
- **Data & ML:** Scikit-learn (Ridge Regression), NumPy, Matplotlib (`requirements-analysis.txt`), WAQI, PAQI Hawanama, Open-Meteo CAMS
- **Frontend:** React, TypeScript, Vite, Leaflet, Recharts
- **Infrastructure & CI/CD:** Docker & Docker Compose, Nginx, GitHub Actions (7 workflows), Trivy
- **Testing:** Pytest, Node.js test runner (`node --test`), Playwright (browser smoke checks), custom isolated stress test harness

## Project Structure

```text
AQMS-FSWD/
|
|-- app/                        # FastAPI API routers, auth/OTP/mail/validation, DB, ML, ingestion, worker, Redis/ops
|   |-- api_auth.py, api_monitoring.py, api_alerts.py, api_workflows.py
|   |-- main.py, operations.py, worker.py, mail.py, email_message.py, email_assets/, input_validation.py
|   |-- database.py, models.py, config.py, crud.py, seed.py, seed_admin.py, seed_local_accounts.py, provision.py
|   |-- city_catalogue.csv, city_catalogue.py, geography_scope.py, aqi_queries.py, aqi_provider_data.py
|   |-- data_import.py, ingest_waqi.py, ingest_hawanama.py, ingest_estimates.py, waqi_storage.py
|   |-- cache_fallback.py, aqi_response_handler.py, forecasting.py, forecast_storage.py, forecast_job.py
|   |-- real_aqi_evaluation.py, plotting.py
|
|-- migrations/                 # Alembic env + 12 versioned PostgreSQL migrations (0001–0012)
|-- frontend/                   # React/Vite/TS 4-role portals, Leaflet terrain map, analytics, lazy routes, Nginx config
|-- tests/                      # 19 pytest modules (unit, RBAC, mail/OTP, catalogue, map, workers, PostgreSQL integration)
|-- scripts/                    # dev.py, browser-smoke.cjs, stress_test.py, 3 node --test suites
|-- infra/                      # backup.sh (encrypted pg backups & restore drills), edge.conf (static edge cache)
|-- docs/                       # 11 technical/audit/ops reports + report/AQMS Final Academic Report.docx
|-- .github/workflows/          # 7 CI/CD workflows (backend, frontend, security, integration, deploy, real-data, ML eval)
|-- Dockerfile, compose.yaml, compose.ops.yaml, package.json
|-- .env.example, .gitignore, requirements.txt, requirements-analysis.txt, README.md
```

## Database Schema

The database contains **15 SQLAlchemy ORM tables**:

1. provinces
2. regions
3. cities
4. users
5. aqi_readings
6. forecasts
7. favorite_cities
8. alert_rules
9. alert_history
10. incident_reports
11. resource_requests
12. feedback
13. advisories
14. forecast_runs
15. audit_events

The schema includes:

- Primary keys
- Foreign keys
- Unique constraints
- Check constraints
- Cascade deletion for selected relationships
- Role-based geographical relationships

### Database Relationships

- Each region belongs to a province.
- Each city belongs to a region.
- Users can be associated with provinces or regions.
- AQI readings belong to cities.
- Forecast records belong to cities.
- Favorite cities connect users and cities.
- Alert rules connect users and cities.
- Incident reports connect users and cities.
- Resource requests connect officers and regions.
- Feedback connects users and regions.

The database design review is available in:

`docs/database-design-review.md`

## Database Setup

### Step 1: Install Dependencies

Run the following command from the project root:

```bash
python -m pip install -r requirements.txt
```

### Step 2: Configure Database

Set environment variables directly or create a private `.env` with DATABASE_URL and AQMS_JWT_SECRET. The submission omits environment files.

For PostgreSQL, configure:

```env
DATABASE_URL=postgresql+psycopg://USER:PASSWORD@localhost:5432/aqms_db
```

Create the PostgreSQL database before running the seed command.

SQLite can also be used for simple local development.

**Important:** Do not commit passwords, database credentials, or API tokens to GitHub.

### Step 3: Apply Migrations, Seed Cities, and Seed Super Admin

```bash
python -m alembic upgrade head
python -m app.seed
python -m app.seed_admin --email admin@example.com --password "$AQMS_ADMIN_PASSWORD"
```

The geography seed script adds:

- 7 provinces / administrative territories
- 102 verified cities

The idempotent admin seed (`app/seed_admin.py`) also runs automatically inside Docker Compose's `migrate` service whenever `AQMS_ADMIN_EMAIL` and `AQMS_ADMIN_PASSWORD` are set in `.env`.

## User and Favorite City Management

The CRUD module supports:

- Creating users
- Finding users by ID or email
- Email normalization
- Preventing duplicate users
- Adding favorite cities
- Listing favorite cities
- Preventing duplicate favorites
- Removing favorite cities

These operations have been tested with PostgreSQL.

## Historical AQI Data

A third-party public Lahore AQI dataset is used for historical evaluation.

**Dataset Source:**

https://github.com/ManoFayyaz/Lahore_Aqi_Repo

The dataset contains historical AQI observations.

Data cleaning includes:

- Parsing timestamps
- Removing invalid AQI values
- Deduplicating hourly observations
- Handling short missing-hour gaps
- Selecting suitable continuous periods

The source timestamps do not specify a timezone. Asia/Karachi is assumed during processing.

### Generate Historical Evaluation Data

```bash
python -m pip install -r requirements-analysis.txt
python -m app.real_aqi_evaluation
```

### Import Cleaned Historical Data

```bash
python -m app.data_import --file results/real_lahore_data.csv
```

A GitHub Actions test successfully imported **1,916 historical observations** into temporary PostgreSQL.

A repeated import skipped all 1,916 duplicate records.

**Note:** This is third-party historical data, not a verified live WAQI data feed.

## WAQI Observation Storage

### Pakistan city coverage

The AQMS worker downloads the public [PAQI Hawanama city feed](https://hawanama-dashboard.web.app/about/)
and [Open-Meteo CAMS estimates](https://open-meteo.com/en/docs/air-quality-api). Neither source
requires a key for this non-commercial setup. The optional WAQI token and verified station mappings
continue to enable direct station readings and WAQI-based AQMS forecasts. Alerts and advisories
use PAQI Hawanama city-average AQI observations from the last three hours.

Apply the existing migrations and seed the reviewed city catalogue before starting the worker.

```powershell
npm run migrate
npm run seed
npm run dev
```

Keep the root command running. It starts the API, frontend and forecast worker
with alert delivery disabled. Use `npm run dev:all` for enabled alerts with a
configured mail service. Running Vite alone skips the worker.
The worker automatically retrieves missing CAMS history and trains per-city
Ridge models. Allow time for the first cycle. The visible dashboard refreshes
every five minutes and when you return to the tab.

The **24-hour and 48-hour** selectors control prediction length. Training needs
**10 consecutive days** of hourly history from one source, ending within the last
three hours. The worker tries the mapped WAQI station, then PAQI Hawanama, then
Open-Meteo CAMS. A CAMS-based prediction forecasts a model estimate. Its scores
measure agreement with held-out CAMS estimates, not ground-station accuracy.
See [forecast publication](docs/forecast-response-contract.md) for the API contract.

Use the project virtual environment for these commands. To check each new provider from the same
machine or container as the worker, run `python -m app.ingest_hawanama` and
`python -m app.ingest_estimates`. The Hawanama command reports a partial result when a city does
not have a recent measured value. Mansehra uses its own coordinates for CAMS when the feed has
no Mansehra city record. Hawanama lists nearby Baffa separately.

- `GET /api/v1/cities` returns `observation`, `estimate` and `display_kind`. Recent measured
  readings take precedence. After three hours an available current CAMS estimate takes precedence
  over the older measurement. If both feeds fail, the most recent measurement remains labeled
  **Last measured**. Cities without a usable value show **No reading available**.
- `GET /api/v1/cities/{city_id}/history` keeps source series separate. Use `series=observed` for
  the original WAQI station contract, `series=hawanama` for PAQI city averages, and `series=estimated`
  for CAMS. PAQI PM2.5 is a concentration in µg/m³. WAQI pollutant fields are AQI sub-indices.
- Both background polls are enabled by default. Set `AQMS_HAWANAMA=false` or
  `AQMS_MODEL_ESTIMATES=false` to stop future polling for that source. No schema migration is
  needed for these source types.
- Hawanama readings are credited to the Pakistan Air Quality Initiative under CC BY 4.0.
  Model data is credited to Open-Meteo and Copernicus CAMS. The Pakistan outline is bundled
  from Natural Earth and is visible without a tile provider.

The WAQI storage module is implemented in:

`app/waqi_storage.py`

Main function:

```python
save_waqi_payload(db, city_name, payload)
```

This function accepts a successful WAQI-format API response and stores the observation in PostgreSQL.

### Supported Features

- Validate successful WAQI responses
- Validate AQI values
- Save observations for registered cities
- Preserve observation timestamps in UTC
- Store available pollutant AQI values
- Store the source as WAQI
- Prevent duplicate observations
- Reject invalid responses
- Handle missing pollutant information

The database stores:

- City ID
- AQI value
- PM2.5 AQI
- PM10 AQI
- NO2 AQI
- CO AQI
- Recorded timestamp
- Data source

WAQI pollutant index values are not automatically treated as raw pollutant concentrations.

### WAQI Storage Testing

The following five tests have passed:

1. Save valid WAQI observation
2. Prevent duplicate observations
3. Handle missing pollutant values
4. Reject invalid WAQI responses
5. Reject unknown cities

**Result: 5/5 tests passed.**

These tests use representative WAQI-format sample responses.

Live WAQI API ingestion requires separate verification.

## Cached AQI Fallback

The cached-data fallback is implemented in:

`app/cache_fallback.py`

Main function:

```python
get_cached_aqi(db, city_name)
```

When live WAQI data is unavailable, the function retrieves the most recent saved WAQI observation for the requested city.

### Cached Response Features

- Retrieve the latest saved WAQI observation
- Return the original observation timestamp
- Identify the response as cached
- Calculate the age of the reading
- Mark observations as stale when appropriate
- Ignore unrelated data sources
- Avoid generating artificial readings
- Return an unavailable status when no saved data exists

Important response fields:

```text
city
status
aqi
recorded_at
source
pm25
pm10
is_cached
is_stale
age_hours
message
```

### WAQI Response Handler

The response handler is implemented in:

`app/aqi_response_handler.py`

Main function:

```python
handle_waqi_response(
    db,
    city_name,
    payload=None,
    request_failed=False
)
```

The handler connects WAQI payload storage with the database cached-data fallback.

It supports:

- Saving successful responses
- Returning cached data after a simulated API failure
- Handling invalid API responses
- Preventing duplicate observations
- Handling unavailable cached data
- Rejecting unknown cities

### Response Handler Testing

Six PostgreSQL tests have passed:

1. Valid response storage
2. API failure with cached observation
3. Invalid response fallback
4. Duplicate observation prevention
5. Missing cached data handling
6. Unknown city handling

**Result: 6/6 tests passed.**

The database-side fallback has been verified through automated tests, and live WAQI, PAQI Hawanama, and Open-Meteo CAMS ingestion with cached fallback are integrated into `app/worker.py` and `app/api_monitoring.py`.

## Machine Learning Forecasting

**Algorithm:** Ridge Regression

**Library:** Scikit-learn

The forecasting model uses historical AQI observations to predict future air quality trends.

### Model Features

- Previous AQI values
- Lagged AQI readings
- Hour-of-day sine values
- Hour-of-day cosine values

### Supported Forecast Durations

- 24-hour prediction
- 48-hour prediction

The standalone legacy forecasting helper (`app/forecasting.py`) requires at least **96 consecutive hourly AQI readings**; the live release worker (`app/forecast_job.py`) requires **240 consecutive hourly readings (10 days)** from one source.

### Forecasting Function

Module:

`app/forecasting.py`

Main function:

```python
forecast_aqi(db, city_name, hours=48)
```

The function trains a Ridge Regression model and generates hourly predictions.

The model uses chronological training and testing rather than a random split.

### Forecast Output

The forecast response includes:

- City name
- Last observation timestamp
- Model name
- MAE
- RMSE
- Evaluation description
- Hourly prediction timestamps
- Predicted AQI values

Each prediction contains:

```json
{
  "forecast_for": "ISO datetime",
  "predicted_aqi": 0.0
}
```

The example is a format illustration, not a measured forecast.

The complete response structure is documented in:

`docs/forecast-response-contract.md`

### Forecast Database Storage

Module:

`app/forecast_storage.py`

Main function:

```python
save_forecast(db, city_name, hours=48)
```

The function generates predictions and saves them into PostgreSQL.

The implementation supports:

- Saving 24-hour forecasts
- Saving 48-hour forecasts
- Recording model version
- Updating existing predictions
- Preventing duplicate forecast records
- Returning prediction results and processed record counts

## Historical Lahore Evaluation Results

Valid source records: **6,666**

Training samples: **1,515**

Testing samples: **379**

### Ridge Regression

- MAE: 11.855
- RMSE: 17.641

### Persistence Baseline

- MAE: 14.454
- RMSE: 20.063

These metrics measure one-hour-ahead predictions.

They are not independently verified 24-hour or 48-hour forecasting accuracy measurements.

### Generated Outputs

- real_lahore_metrics.json
- real_lahore_data.csv
- real_lahore_forecast.csv
- real_lahore_forecast.png

Generated files are available as GitHub Actions artifacts.

## Automated Testing

Automated testing covers backend unit/RBAC/worker/migration/PostgreSQL tests (Pytest), frontend pure-logic suites (`node --test`), end-to-end Docker Compose + Playwright browser smoke checks, isolated stress/recovery drills, and Trivy security scans across 7 GitHub Actions workflows.

### Latest Verified Results

- **Backend pytest suite (`python -m pytest -q tests`):** **115 passed, 0 failed** across **19 test modules** (expanding the initial December 9, 2026 43/43 DB/ML milestone from `warda-git/AQMS-FSWD` to cover auth, RBAC, 6-digit OTP/email recovery, input validation, 102-city catalogue seeding, map geography, background workers, Redis history cache/telemetry, and Alembic migrations). Note: PostgreSQL-specific modules (`test_aqi_queries.py`, `test_aqi_response_handler.py`, `test_cache_fallback.py`, `test_geography_scope.py`, `test_postgresql_constraints.py`, `test_postgresql_crud.py`, `test_postgresql_forecast.py`, `test_waqi_storage.py`) run against a dedicated PostgreSQL 16 database (`aqms_ci` / `aqms_integration_test`) in CI and skip automatically on SQLite.
- **Frontend & Analytics (`node --test scripts/test_analytics_statistics.mjs scripts/test_map_groups.mjs scripts/test_input_validation.mjs`):** **18 passed, 0 failed**.
- **Isolated Stress & Recovery Drills (`scripts/stress_test.py`):** **1,200/1,200 HTTP 200 reads** across 1-replica and 2-replica runs with 102 cities / 73,440 readings, Redis outage fallback (<300 ms bounded wait), Nginx HTTP 429 rate-limit verification, and encrypted PostgreSQL backup restore (`0012_code_attempts`). See [stress report](docs/stress-report.md).
- **CI/CD Workflows (`.github/workflows/`):** `backend-tests.yml`, `frontend-ci.yml`, `security-and-quality.yml`, `integration.yml`, `deploy.yml`, `postgresql-real-data.yml`, and `real-aqi-evaluation.yml`.

## Known Limitations

1. **Offline historical dataset assumptions:** The Lahore evaluation dataset (`ManoFayyaz/Lahore_Aqi_Repo`) is third-party and assumes `Asia/Karachi` timestamps. Its reported MAE (`11.855`) and RMSE (`17.641`) measure 1-hour-ahead offline predictions and are separate from the live monitor's 24-hour and 48-hour recursive forecasts, which may accumulate multi-step error.
2. **Model-estimate forecast caveat:** CAMS-based forecasts predict model estimates; their scores measure agreement against held-out CAMS estimates rather than ground-station accuracy. Missing observations can limit continuous 10-day (240-hour) training windows.
3. **Pending locality labels:** Six Hawanama labels (`Kamra`, `Hadali`, `Alipur`, `Aliabad`, `Mangla`, `Mohmand Agency`) remain pending upstream provider clarification and have no assigned coordinates or readings (`docs/city-catalogue.md`).
4. **Provider credentials:** PAQI Hawanama and Open-Meteo CAMS work without API keys, while direct WAQI station ingestion and SMTP email delivery depend on configured credentials and external provider availability.
5. **Advisory workflow scope:** Advisories stop at rules-based Regional Officer drafts (`POST /api/v1/advisories/generate`); public citizen advisory publication is not part of the current implementation (`docs/full-stack-audit.md`).
6. **Single-host scaling & operator steps:** The optional second API replica (`compose.ops.yaml`) improves mid-concurrency throughput on a single host without providing multi-host failover. Encrypted backups (`infra/backup.sh`) write locally until an off-host encrypted volume is attached. External CDN DNS/TLS provisioning and physical mobile LCP measurements remain operator deployment steps (`docs/operations.md`, `docs/lazy-loading-report.md`, `docs/stress-report.md`).
7. **Historical ERD note:** The original Deliverable 2 document lacked a separate ERD for exact field-by-field comparison (`docs/database-design-review.md`).

## Collaboration and Jira

Project tasks and deliverables are tracked on the **`AQMS KANBAN BOARD` (`KAN`)** at `students-team-h1mt644t.atlassian.net`, with **40/40 workitems Done** (6 Epics and 34 Tasks) organized across database/ML, initial API prototype, backend unification, frontend, maps/analytics, and DevOps/delivery workstreams.

## Project Repositories

- **Active full-stack repository:** https://github.com/naawal894/AQMS-FSWD
- **Earlier team DB/ML history:** https://github.com/warda-git/AQMS-FSWD

## Conclusion

AQMS is a complete, full-stack Pakistan Air Quality and Smog Monitoring System with **15 PostgreSQL tables**, **12 Alembic migrations**, **102 verified cities**, **4 role-scoped React/TypeScript portals**, live **WAQI / Hawanama / CAMS** ingestion with cached fallback, per-city **Ridge Regression** forecasting, **Redis** caching and operational telemetry, **Docker Compose** deployment with optional replica scaling and encrypted backup restore drills, and **7 GitHub Actions CI/CD workflows**.

Verified test results cover **115/115 backend pytest tests** (with PostgreSQL-specific modules executed in dedicated CI), **18/18 Node.js analytics/map/validation tests**, **1,200/1,200 stress-test HTTP reads**, and **40/40 completed Jira tickets** tracking all completed project deliverables.
