# AQMS viva study guide

## Start with this 40-second answer

> AQMS is a web application for monitoring air quality and coordinating smog response in Pakistan. It helps residents answer three questions. How polluted is my city, where did that number come from, and what might happen over the next day or two? Residents can see air-quality readings, compare cities, get threshold emails, and submit smoke reports. Regional officers investigate those reports, provincial admins oversee their province, and super admins decide resource requests and manage access. A background worker collects provider data and computes forecasts so those tasks run independently of someone opening the website.

**AQI** means Air Quality Index. A higher value indicates worse air quality. AQI is an index, while a PM2.5 concentration is a physical measurement expressed in µg/m³. Explain the unit you see before comparing pollutant values.

## 1. Draw the system before explaining the code

```mermaid
flowchart LR
    Browser["React + TypeScript browser"] --> Nginx["Nginx"]
    Nginx --> API["FastAPI REST API"]
    API --> DB[("PostgreSQL")]
    API --> Redis[("Redis")]
    Worker["Python worker"] -->|Polls| Providers["WAQI / Hawanama / Open-Meteo"]
    Worker -->|Readings, forecasts, alert attempts| DB
    Worker -->|Cache version and worker status| Redis
    Worker -->|Alerts| Mail["SMTP relay"]
    API -->|Verification and recovery codes| Mail
```

- **Frontend.** React and TypeScript render the four portals. Vite builds the static assets that Nginx serves. Leaflet renders the map and Recharts renders the charts. The browser calls our API for AQI, history, forecasts and workflows.
- **Backend.** FastAPI organizes endpoints under `/api/v1`. Pydantic validates incoming data. SQLAlchemy reads or changes records in a database session. PostgreSQL is the reference database and Alembic manages schema changes. Docker Compose defines the services.
- **Worker.** A separate Python process calls providers, backfills CAMS history, trains and publishes city forecasts, and checks email alert rules. The default pause between cycles is 900 seconds. An individual provider failure is logged and the other stages can continue.
- **Cache and diagnostics.** Redis holds short-lived city history responses and operational data. PostgreSQL stores the durable readings, forecasts and civic records. If Redis is unavailable, history can still be queried from PostgreSQL.

**Walk through one read.** Select a city, then React requests its history through Nginx. FastAPI identifies the account, checks that the city is within its scope, and looks for a matching history response in Redis. On a cache miss, it reads PostgreSQL. React displays the returned points with their source and timestamps. Missing hours appear as gaps. The worker collects the provider data independently of this request.

[Application entry point](../../app/main.py) · [Monitoring API](../../app/api_monitoring.py) · [Deployment services](../../compose.yaml)

## 2. What each module does

| Module | What to say in the viva |
|---|---|
| Identity and access | Registration creates a citizen account. Login checks the password hash and issues a signed bearer token. FastAPI loads the account and enforces role and geography on protected operations. Email verification and password recovery use expiring codes. Citizens can apply for regional or provincial roles. Super admins review applications and approval applies the requested scope. |
| Catalogue, map and monitor | The catalogue associates cities with verified coordinates and geography. The monitor shows AQI, its source, timestamp and freshness. The catalogue has 109 entries, including 102 mapped cities, one alias and six pending labels. Data availability varies by city and time. |
| History, comparison and favorites | The API returns a source-specific time series. React draws trends and compares cities on overlapping hours. The citizen can save cities. Each favorite links a user to a city. |
| Forecast | The worker trains Ridge regression for each city with eligible history. It stores the run metadata and hourly predictions. The forecast endpoint returns future points within the selected 24- or 48-hour horizon, with the source and evaluation. |
| Alerts | A citizen saves a city threshold and verifies their email. The worker checks a fresh, successfully polled WAQI reading. If its AQI is strictly above the configured threshold, an alert attempt is reserved for that rule and reading to avoid duplicate sends. The relay handles delivery and the app records the attempt. |
| Incidents and feedback | A citizen submits and tracks their own report and can rate a regional response. The officer assigned to the city's region moves a report from pending to investigating to resolved. Provincial admins see scoped summaries. |
| Requisitions and advisories | Regional officers can request resources and track the decision. Provincial admins oversee requests in their province. The super admin approves or denies requests. Officers can also generate an advisory draft using rules based on an eligible WAQI reading and open case count. The default advisory threshold is 300 AQI. |
| Operations and audit | Super admins can inspect operational health such as worker stages, provider activity and forecast coverage. Audit events record selected actions with the actor and target. |

**Walk through one write.** When a citizen submits a smoke report, FastAPI validates the city and input, takes the reporter ID from the authenticated account, and inserts a pending incident. An officer in the responsible region advances it. The update checks the previous status so a competing request cannot advance the same state twice. The status change and its audit event are saved together.

**Database relationships to draw.** Province → Region → City. User ↔ City through FavoriteCity. City → AQIReading. City → ForecastRun → Forecast points. User and City → AlertRule → AlertHistory. IncidentReport links the reporter and city, while RoleApplication captures requested staff access. The current models define 16 application tables.

[Auth](../../app/api_auth.py) · [Alerts](../../app/api_alerts.py) · [Workflows](../../app/api_workflows.py) · [Database models](../../app/models.py)

## 3. External APIs and data ingestion

| External service | What the app requests | How to describe its data |
|---|---|---|
| World Air Quality Index (WAQI) | `GET /feed/@{station}/` using a configured station ID and token | Station AQI and observation time. WAQI's pollutant fields are AQI sub-indices. |
| Pakistan Air Quality Initiative (PAQI) Hawanama | `GET /api/v1/cities` on the provider host | Provider-reported city aggregate. The worker matches reviewed locality identifiers and can store average PM2.5 in µg/m³. |
| Open-Meteo Air Quality API | `GET /v1/air-quality` using city coordinates, requesting current or hourly `us_aqi` from CAMS global | An atmospheric model estimate for a grid near the coordinates. The worker also requests past hours for backfill. |
| SMTP relay | Backend sends mail using SMTP with STARTTLS | Verification and recovery codes from FastAPI, threshold notifications from the worker. |
| OpenStreetMap | The browser can request basemap tiles when the map uses the default tile provider | Geographic background imagery for the map. |

**Ingestion means collecting and storing data.** The worker polls the providers, matches each result to the approved city or station, validates values and timestamps, normalizes reading times to UTC, and stores AQI with source, observation time and fetch time. It deduplicates provider readings. The observation time tells you *when the air-quality value applies*. The fetch time tells you *when our app received it*. CAMS history backfill helps fill gaps in the CAMS series.

**If a provider fails**, the API can serve the last saved observation with its original timestamp and freshness label. A current CAMS estimate can be displayed separately. The current monitor compares eligible WAQI and Hawanama observations by time. The forecast worker uses a source priority for training.

[WAQI ingestion](../../app/ingest_waqi.py) · [Hawanama ingestion](../../app/ingest_hawanama.py) · [CAMS ingestion](../../app/ingest_estimates.py) · [Provider storage](../../app/aqi_provider_data.py) · [Mail](../../app/mail.py) · [Map](../../frontend/src/citizen-map.tsx)

## 4. What the forecast predicts and how it learns

**Target.** One numeric AQI value per city per future hour. A 48-hour run generates up to 48 hourly points from the last input hour, and the 24-hour view uses the first 24. The API shows points still in the future. The model uses past AQI and the hour of day as inputs.

1. **Choose one source.** Try the configured WAQI station first, then Hawanama, then CAMS. The worker selects one series per run and preserves its source. It buckets readings by UTC hour and requires at least 240 consecutive hours, with the latest hourly bucket at most three hours old. A gap ends the continuous tail.
2. **Make training pairs.** For each target hour after the first 24, the inputs are AQI from 1, 2, 3, 6 and 24 hours earlier, plus sine and cosine of UTC hour of day. The target is the recorded AQI for that hour. Sine and cosine represent the daily cycle and place 23:00 close to midnight.
3. **Fit Ridge regression.** Scikit-learn learns an intercept and one weight for each feature. Ridge adds a penalty to squared error to discourage excessively large weights. The implementation uses `alpha=1.0`.
4. **Predict recursively.** At 10:00, suppose the newest AQI is 160. The model uses 160 as the newest lag to predict 11:00. If the 11:00 estimate is 165, it uses 165 as the newest lag for 12:00. Repeat through hour 48. Negative predictions are clipped to zero. Later predictions can accumulate errors because they reuse earlier estimates.
5. **Backtest in time order.** The worker fits earlier data and simulates future predictions on three to seven later 48-hour windows. It evaluates both horizons against persistence, a baseline that repeats the most recent known AQI. MAE is average absolute error in AQI points. RMSE gives larger errors more weight. Scores belong to the city, source and horizon.
6. **Publish the results.** The worker fits on the eligible series and saves the run, metrics and predictions together. The API explains unavailability when history is missing, stale, too short or waiting for a worker run.

**If the source is CAMS**, the model is forecasting the future of the CAMS-estimated AQI series. Its usual backtest measures agreement with past CAMS estimates. An additional comparison against independent WAQI or Hawanama observations can appear when at least 12 hourly evaluation points overlap.

[Published forecast job](../../app/forecast_job.py) · [Feature construction](../../app/forecasting.py) · [Forecast endpoint](../../app/api_monitoring.py)

## 5. Practice aloud, then demo the same flow

| Examiner asks | A short answer |
|---|---|
| Why use a worker? | Provider calls, fitting and email delivery run on their own schedule. Browser requests can read prepared results without waiting for them. |
| Why use three providers? | WAQI gives identified station readings, Hawanama gives city-level aggregates, and CAMS extends coverage with labelled model estimates. |
| Why would a city have a current AQI and no forecast? | One current reading is enough to show a snapshot. Forecasting needs 240 recent, consecutive hourly values from one source. |
| What does Ridge improve on? | We compare against repeating the last value. Check whether Ridge has lower MAE for that source and horizon. Performance varies across runs. |
| Can one incident trigger a forecast or alert? | Incident reports enter the civic workflow. Forecasts use hourly AQI history. Alerts use a verified user's threshold and an eligible WAQI reading. |
| How do you stop a regional officer opening another region's report? | The API checks role and geography against database-backed assignments before returning or modifying the case. |
| What does a 15-minute worker interval mean? | The worker normally waits 15 minutes between cycles. External providers control when a new reading is available. Read the observation timestamp to judge its age. |

**Four-minute demo.** Open the monitor as a citizen and point out the city, AQI, unit, source and timestamp. Show history, then open a forecast and explain its source, horizon and persistence score. Show an existing report or demo report and trace it to the officer inbox. Finish by drawing the architecture from memory and pointing to the two places work happens, the API for user requests and the worker for scheduled processing.

[Existing presentation walkthrough](../presentation-guide.md) · [Forecast response contract](../forecast-response-contract.md)
