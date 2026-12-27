# Presenting AQMS

## The first minute

“Imagine you open a map of Pakistan and see a high air-quality index, or AQI, for your city. Before you act, you need to know where that number came from and how old it is. AQMS shows the source, time and available history. It also gives a citizen a way to report smoke, a regional officer a queue to investigate it, and administrators a way to see the response and decide resource requests.”

**Remember four verbs. The citizen reports. The regional officer investigates. The provincial admin oversees. The super admin decides.** A separate background worker collects data, makes forecasts and processes alerts. Nobody has to log in as an administrator to refresh each city.

## What each person actually sees

| Account | Where an ordinary sign-in lands | What to do in the UI | What the next person sees |
|---|---|---|---|
| Citizen | Monitor | Choose a city, inspect the reading and history, save a favorite, set an alert or open Report incident and describe a local incident. Use Feedback to rate a region’s response. | The citizen can follow the case on Report status. Pending rows say Awaiting review. The officer responsible for the city sees it in the regional inbox. |
| Regional Officer | Incident inbox filtered to pending | Open a pending case, start the investigation, then confirm resolution when the work is complete. In Requisitions, enter the resource, quantity and justification. In Advisories, request a draft for an eligible city. | Incident totals change for the province and national views. A separate resource request appears in the decision queue. |
| Provincial Admin | Provincial overview | Review incident counts by region and status. Open the province’s requisitions to inspect requests and their decisions. Use the catalogue or map to examine conditions in the same province. | This is an oversight desk. A request can go directly from the officer to the super admin. Provincial review requires no approval click. |
| Super Admin | Requisitions filtered to pending | Open a request, approve or deny it and give a reason. Inspect national incident summaries, regional feedback, account assignments and Operations. | The decision becomes visible to scoped staff. Account assignments determine the geography and workflows a user can access. |

The deployment operator is a separate responsibility. They provision super-admin membership, configure providers and mail, and maintain the host. The portal’s account editor assigns citizen, regional-officer and provincial-admin roles. [Role routing](../frontend/src/portal-routes.tsx) · [Workflow permissions and transitions](../app/api_workflows.py)

## How many features?

One defensible presentation count is **23 user-facing capabilities across four roles**. Count each distinct user goal once. A shared page counts once across roles, and two forecast horizons count as one forecasting feature. Infrastructure is described separately.

| Area | Capabilities |
|---|---|
| Account access (3) | **1.** Register and sign in. **2.** Manage a profile and verify an email address. **3.** Recover an account with an emailed code where eligible. |
| Explore air quality (7) | **4.** Search the locality catalogue, including alias and coverage information. **5.** Explore the geographic map and select a locality. **6.** Inspect a city’s AQI, pollutants, timestamp, source and freshness. **7.** Explore historical trends, coverage, peaks and changes. **8.** Compare two to four cities over overlapping hours. **9.** Inspect 24- or 48-hour forecasts and model evaluation. **10.** Save and remove favorite cities. |
| Citizen participation (4) | **11.** Manage city threshold-alert rules. **12.** Inspect alert attempt history. **13.** Submit and track a personal incident report. **14.** Rate a regional response. |
| Staff response and governance (7) | **15.** Investigate and resolve regional incidents. **16.** Generate a rules-based advisory draft. **17.** Submit a resource requisition and track its status. **18.** Inspect incident summaries by geography and status. **19.** Review requisitions across a province. **20.** Decide a pending requisition nationally. **21.** Review regional feedback counts and average ratings. |
| Administration and diagnostics (2) | **22.** Manage user roles and geographic assignments. **23.** Inspect system operations, including provider activity, forecast coverage, request latency and worker health. |

Staff can also inspect city-level forecast pipeline diagnostics. The count groups that detail under forecast inspection. [Citizen UI](../frontend/src/citizen.tsx) · [Analytics](../frontend/src/citizen-trends.tsx) · [Staff UI](../frontend/src/staff.tsx) · [Operations](../frontend/src/operations.tsx)

## Draw the architecture on one slide

```mermaid
flowchart LR
    B["Browser · React portal"] -->|HTTPS on public deployment| E["Host reverse proxy"]
    E --> N["Nginx web container"]
    N -->|Static HTML, JS, CSS| B
    N -->|API requests| A["FastAPI"]
    A --> P[("PostgreSQL")]
    A --> R[("Redis")]
    W["Scheduled Python worker"] -->|Polls| S["WAQI · Hawanama · Open-Meteo CAMS"]
    W -->|Readings, forecast runs, alert attempts| P
    W -->|Stage status and cache generation| R
    W -->|Threshold notifications| M["SMTP relay"]
    A -->|Verification and recovery| M
```

**Read one request aloud.** “When I select a city, React requests data from FastAPI through Nginx. The API identifies my account, checks geographic access and queries the stored readings. React renders the value beside its source and time. The worker has already contacted the providers, so opening the page does not depend on a new external provider call.”

**Follow one write.** A citizen submits a report to the incidents API. The backend validates the fields and city, takes the reporter ID from the signed-in account and stores the incident as pending. The officer’s inbox queries incidents in the assigned region. Only the allowed prior status can advance. The database records the transition and its audit event together. A competing update to the same old status gets a conflict.

**Follow a repeated read.** For city history, the API checks city access before looking in Redis. A matching recent response can be reused for up to 45 seconds. Its key includes scope, city, series, time window and ingestion generation. New ingestion changes the generation. With Redis unavailable, history can still be read from PostgreSQL. [Monitoring API](../app/api_monitoring.py) · [Worker](../app/worker.py)

## Backend, interface and storage

| Layer | Implementation | Example to give the examiner |
|---|---|---|
| Browser | React and TypeScript, built with Vite. Leaflet powers the map and Recharts renders trends. Role, map and analytics modules load on demand. | A city comparison aligns timestamps across cities. Missing hours break the trend line, and insufficient overlap prevents a misleading ranking. |
| API | FastAPI under /api/v1, with separate auth, monitoring, alerts and workflow routers. Pydantic validates input. SQLAlchemy manages queries and transactions. | GET /api/v1/cities returns scoped snapshots. POST /api/v1/incidents creates a case. PATCH /api/v1/requisitions/{id}/decision records a national decision. |
| Identity | Password hashes, 30-minute signed bearer tokens, role checks and database-backed scope. The browser keeps the token in session storage. Verification and recovery use expiring six-digit codes with attempt limits. | Changing a URL cannot grant a regional officer access to another region. An ordinary sign-up creates a citizen account. |
| Durable data | PostgreSQL is the reference database, with 12 Alembic migrations. SQLite supports the lightweight local setup. | A favorite joins a user to a city. A forecast run links one model version and input time to many hourly predictions. |
| Background work | A Python process runs provider stages, model fitting and alert processing on a cycle. The documented polling default is 900 seconds. Provider stages report their own results. | One provider can fail while independent stages continue. Poll frequency and the timestamp of the actual observation are different. |

**The 15 application tables, in plain English**

| Group | Models | What connects them |
|---|---|---|
| Geography (3) | Province, Region, City | A province or territory contains regions. A region contains cities. Geography also determines staff access. |
| People and preferences (2) | User, FavoriteCity | Users hold identity, role and applicable scope. Favorites connect users to selected cities. |
| Air data and ML (3) | AQIReading, ForecastRun, Forecast | A city has timestamped readings by source. A run stores model and evaluation metadata. Each prediction has a target hour. |
| Notifications (2) | AlertRule, AlertHistory | A rule connects a user, city and threshold. An attempt connects a rule to a specific reading. |
| Civic response (5) | IncidentReport, ResourceRequest, Feedback, Advisory, AuditEvent | Reports concern cities. Requests and feedback concern regions. An advisory stores the officer’s draft. Audit events record selected changes with the actor and target. |

An incident and a requisition have separate lifecycles. A request can arise during an investigation, but the forms do not automatically create or link the two records. [Database models](../app/models.py) · [Authentication](../app/api_auth.py) · [Application entry point](../app/main.py)

## Where the numbers come from

| Source | What it represents | How to explain it on screen |
|---|---|---|
| WAQI | A timestamped observation from a configured, identified station. Direct ingestion requires a provider token. | Point to the station, observation time and last poll. Poll success matters to the freshness label. Pollutant sub-indices and concentrations have different units. |
| PAQI Hawanama | A provider-reported city aggregate linked by a reviewed locality identity. The feed can supply average PM2.5 concentration. | Describe it as a city observation. A city map point identifies the locality and does not locate an individual sensor. |
| Open-Meteo CAMS | A gridded atmospheric model estimate obtained for a city’s coordinates. Historical estimates can be backfilled. | Read the estimate label aloud. The app can show a recent estimate when a measurement is missing or too old, while retaining the last observation’s provenance. |

**Catalogue arithmetic.** The inventory has **109 entries**. Eight retained cities plus 94 verified additions yield **102 mapped cities**. Vihari is one alias for Vehari. Six unresolved labels remain pending. Coverage changes as providers update. A searchable name, a mapped point, a fresh observation and an eligible forecast each answer a different question.

**Why a screen may look empty.** The API chooses the newest available Hawanama or configured WAQI observation. The recent window is three hours. A “recent” WAQI label also requires a successful poll within 30 minutes. A cached observation keeps its timestamp. A fresh CAMS estimate can be displayed separately. Where no eligible data exists, the interface can show unavailable. [Catalogue reconciliation](city-catalogue.md) · [Map geography](map-geography.md) · [City snapshot implementation](../app/api_monitoring.py)

## Explain the machine learning in 60 seconds

1. **Question.** Given a city’s hourly AQI history, what values might follow over the next 24 or 48 hours?
2. **Eligible input.** The worker looks for at least 240 consecutive hourly values from one series with the latest input at most three hours old. It tries configured WAQI station history, then Hawanama, then CAMS. Gaps break continuity.
3. **Inputs to the model.** It uses the values 1, 2, 3, 6 and 24 hours earlier, plus sine and cosine of hour of day. Those two features keep midnight close to 11 p.m. in the daily cycle.
4. **Prediction.** Ridge regression is a linear model with a penalty that discourages excessively large coefficients. It predicts one hour, feeds the prediction into the history, then repeats up to 48 hours. Errors can accumulate over later steps.
5. **Evaluation.** The worker trains on earlier hours and predicts later held-out windows. It tests three to seven chronological origins against persistence, which repeats the last known AQI. MAE is average absolute error in AQI points. RMSE gives large misses more weight. Read each horizon’s own scores.
6. **Publication.** Predictions and evaluation are saved together. The API serves the future points still remaining in a recent run. An unavailable response explains missing history, stale input, a short continuous series or a pending worker run. A CAMS-trained run primarily measures agreement with held-out CAMS values. A separate station comparison can appear when enough observations overlap.

**One result you can quote accurately.** In the documented offline Lahore experiment, one-hour Ridge MAE was **11.855 AQI points**, versus **14.454** for persistence. This answers “How did the model perform on that Lahore test?” For a live 24- or 48-hour performance question, use the evaluation attached to that city, source and forecast horizon. [Live forecast job](../app/forecast_job.py) · [Feature construction](../app/forecasting.py) · [Historical evaluation results](../README.md#historical-lahore-evaluation-results)

## Three workflows examiners often ask about

| Workflow | Trigger and outcome |
|---|---|
| Alert email | A citizen enables a city rule and verifies their mailbox. The worker checks the latest PAQI Hawanama city-average AQI from the last three hours for a value strictly above the threshold. It reserves a unique rule/reading attempt and submits mail to the relay. The history describes the attempt. Relay acceptance alone cannot establish inbox delivery. |
| Regional advisory | An officer selects an in-scope city. A PAQI Hawanama city-average AQI observation within three hours must reach the configured threshold, default 300 AQI. A rules-based generator uses the reading and open case count to draft checks and response steps for staff. The workflow ends at a stored draft. |
| Resource decision | The officer submits a resource type, quantity and justification. Provincial staff can inspect it. A super admin gives a reason and makes one final approval or denial. A conditional update prevents two reviewers from deciding the same pending request twice. |

The Ridge model predicts AQI. Separate deterministic rules handle alert thresholds, advisory drafting and workflow permissions. [Alert processing](../app/worker.py) · [Civic workflow implementation](../app/api_workflows.py)

## Infrastructure, release and reliability

The reference deployment uses Docker Compose on an Oracle Cloud VM. The web container serves the frontend and proxies API traffic. PostgreSQL 16 uses a persistent volume. Redis 8 holds disposable history responses, request budgets and telemetry. A one-time migration service upgrades the database and seeds geography before the application starts. The API and worker use the same backend image with different commands.

| Design question | Presentation answer |
|---|---|
| How does a release reach the VM? | GitHub Actions defines backend and frontend checks, integration runs, image quality/security checks and a deployment workflow for a tested revision. The deployment job targets the Oracle VM, checks health and supports rollback on failure. The repository also includes data import and model evaluation workflows. |
| How do we know it is running? | The API exposes health and readiness endpoints. Super Admin → Operations shows worker stages, provider timestamps, forecast freshness, history cache behavior and request latency. p95 means 95% of the measured requests completed within that time. |
| What can scale? | An optional overlay adds a second API replica behind Nginx. Both share PostgreSQL, Redis and the signing configuration. The worker remains a singleton. The host and database remain shared failure points. |
| How is recovery handled? | The optional backup service produces encrypted PostgreSQL dumps with retention. A restore drill checks a separate database against schema revision and row counts. Off-host protection requires separately configured storage. |
| What performance evidence exists? | A recorded local drill returned 1,200 successful reads out of 1,200 using 102 cities and 73,440 synthetic readings. One run improved from 77.8 to 135.2 reads/s with two APIs at 12 concurrent requests. At 24 concurrent requests that run favored one API. These are workload-specific lab measurements. |

The repository describes a static-asset edge, external CDN configuration and staging checks for SMTP and WAQI. Label these as deployment options or checks unless you have evidence for the particular environment being shown. [Base stack](../compose.yaml) · [Deployment workflow](../.github/workflows/deploy.yml) · [Operations](operations.md) · [Measured stress results](stress-report.md)

## An eight-minute presentation you can rehearse

| Time | Show | What to say or do |
|---|---|---|
| 0:00–0:45 | Problem and opening example | Ask “Where did this AQI number come from, and who acts if someone reports smoke?” Introduce the four roles. |
| 0:45–2:00 | Citizen monitor, map and history | Pick a mapped city. Read the displayed source and timestamp aloud. Show the same city’s trend and forecast status. Explain a missing forecast using the reason on screen. |
| 2:00–3:10 | Report incident → Regional Officer inbox | In a demo database, file a clearly labeled sample report in the officer’s region. Open pending incidents as the officer and start investigating. Show the citizen’s updated status. |
| 3:10–4:20 | Officer → Provincial Admin → Super Admin | Submit a sample resource request. Open it in provincial oversight, then make a decision as super admin in the test environment. Return to the officer’s view to show the recorded outcome. |
| 4:20–5:30 | Architecture diagram and data model | Trace the browser request and worker ingestion arrows. Point out which database records survive a restart and why geography appears in both the data model and permissions. |
| 5:30–6:40 | Forecast panel | Explain lagged hours, recursive prediction, baseline and the displayed horizon’s MAE. If there is no eligible run, use the offline Lahore example and name its one-hour horizon. |
| 6:40–7:30 | Super Admin → Operations | Explain worker health, provider freshness, cache and latency. Use the recorded load test if asked about capacity. |
| 7:30–8:00 | Close the story | “We followed one number back to its source and one report through to a human decision. The system records both the air-quality evidence and who acted on it.” |

**Rehearsal setup.** Use the four provisioned accounts in the dedicated local test environment. Choose a city inside the officer’s region and the provincial admin’s province. Keep roles in separate browser profiles or independent sessions. Have one existing demo requisition ready. Email and published forecasts depend on external configuration and data, so check their availability before choosing what to show. [Local demo and recovery walkthrough](qa-walkthrough.md) · [Local launch instructions](../README.md#run-the-submission-locally)

## Quick viva answers

| If asked… | Answer aloud |
|---|---|
| Why have two kinds of admin? | “A provincial admin answers ‘What is happening across my province?’ A super admin answers ‘Should this request be approved, who should have access, and is the system operating?’ The regional officer owns the investigation.” |
| Why keep a worker separate from the API? | “Provider delays and model fitting can take time. The worker does those tasks independently, and users can query the last stored result immediately.” |
| Are all 109 places monitored live? | “There are 109 catalogue entries and 102 mapped cities. Live coverage depends on the provider, location and timestamp. I can show the source and freshness for the city on screen.” |
| What if a model predicts poorly? | “We display the error alongside a baseline. If persistence has a lower MAE, repeating the last value performed better on that evaluation. That is especially important at longer horizons.” |
| Does a smoke report trigger an automatic email or forecast? | “A report creates a civic case. Emails follow a verified user’s alert rule against recent PAQI Hawanama city-average AQI. Forecasts follow sufficient continuous hourly history.” |
| What would you identify as the main limitations? | “Verified observations can be sparse, multi-step predictions accumulate error, email depends on an external relay, and the reference deployment shares one host. The UI exposes timestamps, coverage and evaluation so users can judge the evidence.” |
