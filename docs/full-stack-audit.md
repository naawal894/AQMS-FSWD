# AQMS full-stack audit

**Audit date** December 25, 2026

**Revision** `3470ab6`

**Release verdict** The four portals are usable with seeded data in a disposable environment. A live release still needs PostgreSQL and deployment verification, verified station coverage, and a real mail and map provider check.

## Test evidence

| Check | Result |
| --- | --- |
| Frontend production build | Passed TypeScript and Vite. The compiled React application was used in browser testing. |
| Existing backend suite | 37 passed and 33 PostgreSQL-dependent cases skipped. The SQLite migration regression passed, including preservation of existing workflow rows. |
| SQLite setup | A new database migrated to Alembic head, seeded all eight catalogued cities, and returned ready. |
| FastAPI route sweep | 40/40 OpenAPI operations exercised, with 91 HTTP assertions including the documentation endpoints. The test confirmed an active session picks up a changed role and observed alert history deletion. |
| Browser route sweep | 68/68 passed in Chromium 159. This includes 64 successful views across the 3 authentication pages and 29 role-specific navigations at widths of 360 px and 1440 px, plus 4 cross-role denial views. The check verified headings, route retention, document width, and absence of uncaught page errors. |
| Browser workflows | Passed the four-role sequence covering account creation, login, verification, password recovery, favorites, charts, alert creation, incident review and resolution, advisory drafting, requisition review, role assignment, and feedback. Additional Chromium checks passed for mobile menu Escape and focus return, map marker navigation with local tiles, simulated tile failure, coordinate-pin submission, and alert edit, disable, cancel-delete, and confirm-delete. |
| Compose configuration | The checkout's environment failed configuration validation because `POSTGRES_PASSWORD` is missing. An isolated configuration parse with disposable values passed. The native local database URL uses loopback, so use the Compose service hostname in the container environment. The Docker engine was unavailable for startup or proxy testing. |

The command environment blocked local PostgreSQL connections. The functional checks used migrated SQLite, FastAPI TestClient with a network-free test event loop, and Chromium running the built app. Browser requests were forwarded in-process to FastAPI. WAQI-style observations were fixture data for Lahore and Rawalpindi, and mail was captured inside the test process. The real forecast publisher ran on the fixture observations. No production data or provider credentials were used in the tests. Browser coverage refers to Chromium and the tested widths. Screen-reader behavior, Safari and Firefox, and the deployed reverse proxy remain open.

## Findings and release priorities

| Priority | Finding and impact | Acceptance check |
| --- | --- | --- |
| Release blocker | **PostgreSQL and deployed stack still need verification.** Docker could not start here, the local Compose environment lacks a required password, and the SQLite result leaves PostgreSQL-specific locking, constraints, and provider storage tests open. | Run all 70 backend tests with a fresh dedicated PostgreSQL database. Boot the images with the deployment environment, run migrations and seed, check readiness through the deployment health path, then rerun all four journeys through Nginx. Rehearse restore into a separate database and verify the restored application. |
| Release blocker | **Live monitoring requires a verified WAQI station mapping and running worker.** A clean seed creates eight city records with coordinates but assigns no station IDs. The Compose API readiness check covers database migrations, while worker or provider health needs a separate check. The current environment has a WAQI token value, but its validity and existing database mappings are unverified. A city without a station has no current AQI, station history, alerts, or forecasts. | Verify mappings for the cities in the demo, run one real ingest, check observation time and station identity, and simulate a provider outage to verify cached versus unavailable labels. Record which cities have coverage. |
| Release blocker | **Real mail delivery is unverified.** The verification and recovery UI and the threshold worker passed with local capture. SMTP settings being present gives no evidence of accepted or delivered mail. | Use an approved staging mailbox to confirm receipt of verification, password reset, and alert mail. Verify TLS, sender, relay result, and user-visible retry behavior. |
| High | **A pre-existing citizen session acquires staff access on promotion.** Role assignment updates the account and audit event. It leaves the authentication version unchanged. The API immediately observes the new role while an open portal can still show the previous layout until profile reload. | Require fresh authentication after role or scope changes. Cover promotion, demotion, and region reassignment from an already-open session. |
| High for advertised forecasts | **A clean station cannot show production forecasts immediately.** The release worker requires 240 consecutive hourly buckets from the current verified station and an observation within three hours. The legacy training helper's 96-hour requirement in the README is different. Historical imports used for evaluation do not populate the current-station monitoring or forecast pipeline by themselves. | Establish ten days of contiguous verified data per forecast station or use a verified station backfill with matching provenance. Confirm both 24-hour and 48-hour screens on real observations. |
| Medium | **Map tiles are unconfigured locally.** The production bundle needs both `VITE_TILE_URL` and `VITE_TILE_ATTRIBUTION` at build time. The city list and numeric incident coordinates remain available when tiles are absent. The browser check found map markers are pointer targets without keyboard focus. The city list supplies keyboard-accessible navigation. | Rebuild with approved tiles and verify attribution, map markers, report coordinate selection, and a failed-tile fallback. |
| Medium | **Alert-rule deletion also removes delivery history.** The database cascades deletion and the API history is joined to the rule. The UI confirmation mentions the rule only. The worker also sends one attempt for each distinct fresh qualifying observation, so a sustained high-AQI period can produce repeated emails. | Decide whether history must survive rule removal and whether alerts should fire on a threshold crossing, after a cooldown, or per reading. Align retention, confirmation copy, and tests with the selected behavior. |
| Medium | **Citizen incident and alert history views cap visible records.** My Reports and Delivery Attempt History load the API default of 50. My Reports has no control to load earlier records even though the API accepts a cursor. Alert history exposes a limit and has no cursor. | Verify a citizen can reach older records after creating more than 50. |
| Medium | **Some roles cannot use Compare within their assigned scope.** The comparison requires two to four cities. Four of six seeded regions have only one city, including the Lahore Division fixture. The route opens for those officers but cannot display a comparison. | Show an explicit single-city explanation or link back to observation history when scope has fewer than two cities. |
| Medium | **Advisory configuration and review stop at the draft.** The documented `AQMS_ADVISORY_MIN_AQI` variable is read by the backend but is absent from the Compose API environment. The UI generates a stored rules-based draft for human review. The current application has no draft history, approval, publication, or citizen advisory feed. | Verify a non-default threshold in Compose. If publication is part of the agreed project scope, implement and test a draft-to-publication lifecycle. |
| Medium | **Availability indicators depend on API reloads.** The citizen dashboard loads the catalogue at mount and on retry after a load failure. A tab left open can keep its last reported freshness label after the underlying observation has aged. | Refresh catalogue data and recompute freshness at intervals or provide an explicit refresh with a last-refreshed timestamp. |
| Lower | **Unknown URLs are presented as access denial.** Both role shells reuse the denial screen for an unknown or misspelled URL. Browser CI builds the UI, and the existing Compose smoke exercises HTTP flows. Browser interaction regressions are currently outside the tracked CI checks. | Distinguish unknown paths from genuine role restrictions. Automate the browser route matrix and the four workflows in CI. |
| Lower | **Documentation has drifted.** The checkout has 15 ORM tables and 11 migrations. The README contains older counts and says API and charts still need connection. The current React screens requested and displayed API data in this audit. | Update setup, verified test results, forecast prerequisites, and current integration status before submission. |

## UI and feature matrix

All listed paths rendered at both widths under the corresponding role. Interaction results below describe the browser checks and known limits.

| Role | Paths | Exercised behavior and limits |
| --- | --- | --- |
| Signed out | `/sign-in`, `/create-account`, `/forgot-password` | Registered a citizen, signed in, signed out, requested a reset, entered the captured code, and signed in with the new password. |
| Citizen | `/monitor`, `/map`, `/compare` | Picked Lahore, displayed an observation and chart, switched forecast horizon, compared Lahore and Rawalpindi, and navigated with the city URL. Recent, cached, empty, and unconfigured data were represented by the fixtures. |
| Citizen | `/favorites`, `/alerts` | Saved a city, opened it from Favorites, removed it, and created an alert rule prefilled from the selected city. Worker delivery and deduplication were checked in-process. |
| Citizen | `/reports`, `/feedback`, `/profile` | Submitted an incident using coordinates and a description, sent a regional rating, changed display name, and verified the captured email code. |
| Regional Officer | `/region/incidents`, `/region`, `/map`, `/compare`, `/region/advisories`, `/region/requisitions`, `/profile` | Opened the region-scoped incident, started investigation, confirmed resolution, generated a draft using a recent reading above threshold, and filed a requisition. |
| Provincial Admin | `/province`, `/map`, `/compare`, `/province/incidents`, `/province/requisitions`, `/profile` | Opened a province-level incident summary and viewed a requisition. The approval control was absent and the API rejected a provincial decision. |
| Super Admin | `/admin/requisitions`, `/admin`, `/map`, `/compare`, `/admin/incidents`, `/admin/accounts`, `/admin/feedback`, `/profile` | Opened a pending requisition, approved it with confirmation and a reason, found it in the approved queue, opened feedback summary, and assigned a scoped officer role. The API also covered denial and rejected repeated decisions. |

## API coverage

Paths below use `/api/v1` unless the full path is shown. Each row lists the operations exercised and representative outcomes. Costly soak tests, high concurrency, deployed authentication throttling, and provider delivery are outside this run.

| Area | Routes | Covered assertions |
| --- | --- | --- |
| Health and API docs | GET `/health`, `/ready`, `/openapi.json`, `/docs`, `/docs/oauth2-redirect`, `/redoc` | Health, migrated-database readiness, OpenAPI and documentation load. |
| Account and session | POST `/auth/register`, `/auth/login`, `/auth/token`. GET and PATCH `/auth/me`. | Citizen-only registration, duplicate email, invalid credentials, JSON and form login, authenticated profile and name change. |
| Verify and recover email | POST `/auth/email/challenge`, `/auth/email/verify`, `/auth/password/reset/request`, `/auth/password/reset/confirm`. | Challenge cooldown, invalid code, verification, single-use reset, old-token rejection following reset. |
| Monitoring | GET `/cities`, `/cities/{city_id}/history`, `/cities/{city_id}/forecast`. | Recent/cached/unavailable states, officer scope, empty history, valid 24/48-hour forecasts, validation errors, forecast unavailable without station history. |
| Favorites | GET `/favorites`. POST and DELETE `/favorites/{city_id}`. | Add, duplicate-safe save, list, removal, and staff restriction. |
| Alerts | GET and POST `/alerts/rules`. PATCH and DELETE `/alerts/rules/{rule_id}`. GET `/alerts/history`. | CRUD, range validation, disabled state suppresses attempts, verified account receives one captured relay attempt across repeated worker runs, rule removal clears history. |
| Incident workflow | GET and POST `/incidents`. GET `/incidents/summary`, `/incidents/{incident_id}`. PATCH `/incidents/{incident_id}/status`. | Coordinate validation, citizen ownership and officer scope, status filter and cursor, both allowed transitions, skipped-state rejection, privileged summary. |
| Requisitions | GET and POST `/requisitions`. GET `/requisitions/{request_id}`. PATCH `/requisitions/{request_id}/decision`. | Submit, list, detail, approval and denial, provincial restriction, invalid quantity, repeated-decision conflict. |
| Advisories | GET `/advisories/config`. POST `/advisories/generate`. | Rules configuration, scoped draft from a recent matching observation, out-of-scope rejection. |
| Geography and roles | GET `/regions`, `/provinces`, `/admin/provinces`, `/admin/users`. PATCH `/admin/users/{user_id}/role`. | Scoped geography, admin-only list, pagination query, invalid scope, saved role update and current-session behavior. |
| Feedback | POST `/feedback`. GET `/feedback/summary`. | Rating range, citizen submission, aggregate result, privileged summary. |

## Release order

1. Bring up a staging deployment with a dedicated PostgreSQL database and complete the 33 currently skipped tests.
2. Verify live stations and worker execution, then verify a real mailbox and configured map tiles.
3. Require a new session after role changes and make the alert history and repeated-notification behavior explicit.
4. Collect or backfill sufficient verified hourly records for forecast acceptance.
5. Address the UI limits relevant to the demo and incorporate these browser checks in CI.
