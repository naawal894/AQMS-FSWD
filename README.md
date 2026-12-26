# AQMS - Air Quality Monitoring System

This repository continues the team's work from [warda-git/AQMS-FSWD](https://github.com/warda-git/AQMS-FSWD). The original repository contains the earlier commit history.

Full-stack Air Quality and Smog Monitoring System for Pakistan featuring a FastAPI REST service, 15-table PostgreSQL schema with 12 Alembic migrations, four role-scoped React civic portals (`Citizen`, `Regional Officer`, `Provincial Admin`, `Super Admin`), background WAQI/Hawanama/CAMS ingestion and alert/forecast worker, Docker Compose deployment stack, and automated GitHub Actions CI/CD pipelines. See [PostgreSQL and Docker deployment](docs/docker-deployment.md), [WAQI and SMTP staging checks](docs/integration-checks.md), [city catalogue reconciliation](docs/city-catalogue.md), and [map geography provenance](docs/map-geography.md).

## Infrastructure and demo evidence

- [Operations dashboard, Redis, encrypted backups and optional replica setup](docs/operations.md)
- [Lazy loading and delivery measurements](docs/lazy-loading-report.md)
- [Reproducible stress test and recovery results](docs/stress-report.md)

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

## Capstone Upgrade Highlights

- **102 verified cities** across Punjab, Sindh, Khyber Pakhtunkhwa, Balochistan, Islamabad Capital Territory, Azad Jammu & Kashmir, and Gilgit-Baltistan (reconciled from 109 entries with preserved IDs, aliases, and 6 pending localities documented in `docs/city-catalogue.md`).
- **Terrain map & drawer:** Default Esri World Shaded Relief basemap (`VITE_TILE_URL=off` offline fallback), bundled public-domain `PAK-ADM1` and northern disputed boundary GeoJSON (`docs/map-geography.md`), zoom-dependent numeric AQI badges, reduced-motion `flyTo`, scoped filters, and responsive `CityDetailDrawer`.
- **City analytics & comparison:** Pure TypeScript history/comparison/forecast/anomaly engine (`frontend/src/analytics/statistics.ts`, tested via `node --test scripts/test_analytics_statistics.mjs`), 30-day (`720h`) window, gap-preserving charts, source-honest pollutant trends (WAQI sub-indices vs Hawanama PM2.5 µg/m³ vs CAMS AQI), intersecting-bucket multi-city comparison, and persistence-benchmarked forecast evaluation.
- **Role-scoped staff portals:** Consistent editorial design tokens, CAMS estimate visibility, and role-safe map drawers across Citizen, Regional Officer, Provincial Admin, and Super Admin.

## Project Overview

AQMS is a Full Stack Web Development semester project designed to support air quality monitoring, historical AQI analysis, city comparisons, and AQI forecasting in Pakistan.

**Course Instructor:** Hafiz Obaid Ullah

**Deliverable 03:** Backend, Connected Database and Jira Integration

## Team Members

1. **Warda Aslam (242441)**
   - Database Development
   - PostgreSQL and SQLAlchemy ORM
   - Machine Learning and AQI Forecasting
   - Database Testing and Data Validation

2. **Samra Kalwar (241942)**
   - FastAPI Backend Development
   - REST API Endpoints
   - Authentication and API Integration

3. **Nawal Fateh (242211)**
   - React Frontend Development
   - Dashboard and Charts
   - Frontend API Integration

Backend endpoints and frontend integration are coordinated with the respective team members.

## Technology Stack

- Python
- PostgreSQL
- SQLAlchemy ORM
- Scikit-learn
- Ridge Regression
- NumPy
- Matplotlib
- Pytest
- GitHub Actions
- FastAPI (Backend)
- React.js (Frontend)

## Project Structure

Important files developed for the Database and Machine Learning modules:

```text
AQMS-FSWD/
|
|-- app/
|   |-- database.py
|   |-- models.py
|   |-- seed.py
|   |-- crud.py
|   |-- data_import.py
|   |-- aqi_queries.py
|   |-- waqi_storage.py
|   |-- cache_fallback.py
|   |-- aqi_response_handler.py
|   |-- forecasting.py
|   |-- forecast_storage.py
|   |-- real_aqi_evaluation.py
|   |-- geography_scope.py
|   |-- plotting.py
|
|-- tests/
|   |-- test_aqms.py
|   |-- test_postgresql_constraints.py
|   |-- test_postgresql_crud.py
|   |-- test_aqi_queries.py
|   |-- test_postgresql_forecast.py
|   |-- test_geography_scope.py
|   |-- test_cache_fallback.py
|   |-- test_waqi_storage.py
|   |-- test_aqi_response_handler.py
|
|-- docs/
|   |-- database-design-review.md
|   |-- forecast-response-contract.md
|
|-- .github/workflows/
|   |-- backend-tests.yml
|   |-- postgresql-real-data.yml
|   |-- real-aqi-evaluation.yml
|
|-- .env.example
|-- .gitignore
|-- requirements.txt
|-- README.md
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
continue to enable direct station readings and WAQI-based alerts, advisories and AQMS forecasts.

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

The database-side fallback has been verified through automated tests.

Connection to the live FastAPI WAQI failure path remains a separate backend integration task.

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

The forecasting function requires at least **96 consecutive hourly AQI readings**.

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

Automated testing uses Pytest, PostgreSQL, and GitHub Actions.

Testing covers:

- ORM table creation
- Database constraints
- Foreign keys
- User and favorites CRUD
- City AQI history
- Map data queries
- Multi-city comparisons
- Role-based geographical filtering
- Forecast database storage
- Invalid forecast durations
- Unknown cities
- Insufficient historical observations
- 24-hour forecast generation
- 48-hour forecast generation
- WAQI observation storage and validation
- Duplicate WAQI observation prevention
- Historical observation timestamps
- Cached AQI fallback
- WAQI failure and invalid response handling
- Missing cached-data handling
- Response handler validation

### Latest Verified Results

**43/43 automated tests passed on December 9, 2026.**

Testing summary:

- Previous database and ML tests: 32 passed
- New WAQI observation storage tests: 5 passed
- New AQI response handler tests: 6 passed

**Total: 43 passed**

Verified GitHub Actions run:

https://github.com/warda-git/AQMS-FSWD/actions/runs/48361835567

All configured test steps completed successfully.

### Test Execution

GitHub Actions automatically executes the configured PostgreSQL and ML tests on pushes to the main branch.

The test workflow is located at:

`.github/workflows/backend-tests.yml`

GitHub Actions dashboard:

https://github.com/warda-git/AQMS-FSWD/actions

The automated tests verify the Database and Machine Learning components.

They do not establish that the entire full-stack application has passed end-to-end integration testing.

## Team Integration Responsibilities

### Database and Machine Learning — Warda

- SQLAlchemy database models
- PostgreSQL persistence
- Historical AQI storage
- WAQI payload storage
- Cached observation fallback
- Ridge Regression forecasting
- Forecast persistence
- Database and ML automated tests
- Forecast response documentation

### Backend — Samra

- FastAPI application setup
- REST endpoint implementation
- WAQI API fetching
- Connecting database functions to API routes
- Connecting forecasting functions to API routes
- Handling API errors and responses

### Frontend — Nawal

- React application development
- Dashboard components
- AQI visualizations
- Forecast charts
- Frontend API integration

The database/ML module provides functions and documented output formats for the other team members.

## Known Limitations

1. The historical AQI dataset comes from a third-party source.

2. The historical source timezone is assumed to be Asia/Karachi.

3. Missing observations may limit continuous forecasting periods.

4. Reported MAE and RMSE measure one-hour-ahead predictions.

5. Multi-step forecasts may accumulate prediction errors.

6. The standalone historical graph is separate from the live monitor's 24-hour and 48-hour forecasts.

7. Live WAQI and email delivery depend on credentials and provider availability.

8. GitHub Actions PostgreSQL instances are temporary test databases, not permanent production databases.

9. The available Deliverable 2 document does not contain a separate ERD for an exact field-by-field comparison.

## Collaboration and Jira

Project tasks and progress are tracked in Jira.

The database and ML work includes:

- Database design and schema verification
- SQLAlchemy models
- PostgreSQL data storage
- CRUD operations
- Historical AQI data processing
- WAQI observation persistence
- Cached AQI fallback
- Ridge Regression forecasting
- Forecast response documentation
- Automated PostgreSQL testing

Module-level tests have passed.

Final FastAPI/frontend integration and submission review are coordinated with the other team members.

## Project Repository

https://github.com/warda-git/AQMS-FSWD

## Conclusion

The AQMS Database and Machine Learning modules provide a foundation for storing, validating, querying, and forecasting air quality information.

The current implementation includes 15 relational tables, WAQI-format observation storage, cached-data fallback, Ridge Regression forecasting, and automated PostgreSQL testing.

As of December 9, 2026, all 43 configured automated tests have passed.

Full application integration and deployment require separate verification by the team.
