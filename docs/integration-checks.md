# AQMS WAQI and SMTP staging checks

Use the dedicated staging or local AQMS test database. Keep all provider keys in a private environment file or deployment secrets. The UI is unnecessary for these checks.

## WAQI observations

1. Request a private key from the [WAQI token form](https://aqicn.org/data-platform/token/) and set `WAQI_API_TOKEN` in the worker environment. Read the usage terms before public deployment. They restrict redistribution of cached or archived API data and require attribution to WAQI and the originating agency. Resolve permission and attribution for the intended deployment before exposing WAQI data publicly.
2. Pick one seeded AQMS city for the acceptance test. Match it to a real numeric WAQI station ID with the correct location. Use AQMS's city ID and assign the mapping with `python -m app.provision set-station --city-id <AQMS-city-id> --station-id <WAQI-station-id>`.
3. Run `python -m app.ingest_waqi --city-id <AQMS-city-id>`. Run it again while the provider observation timestamp is unchanged. Verify the first fetch stores the real station ID, observation time, fetch time, AQI and supplied pollutants. Verify the repeated observation does not create a new row. A newly issued observation can legitimately add a row.
4. Check the scoped `GET /api/v1/cities` and history response with a test account. In staging, simulate an outage in the test process and confirm the last verified observation keeps its original timestamp and is labeled cached. A city without a verified reading should return unavailable. Never publish controlled outage fixtures as live data.

## SMTP delivery

1. Select a transactional SMTP relay that supports STARTTLS, configure a sender the relay has authorized, and choose a test inbox you control. You can use a relay you already have. If you use [Brevo SMTP](https://help.brevo.com/hc/en-us/articles/7924908994450-Send-transactional-emails-using-Brevo-SMTP), copy the SMTP login and generate an SMTP key. Consult the provider's sender/domain verification requirements.
2. Set `SMTP_HOST`, `SMTP_PORT` (typically `587`), `SMTP_FROM` (one authorized email address), `SMTP_USERNAME`, and `SMTP_PASSWORD` (the relay-specific credential). Configure the same relay in the API and worker environments.
3. Run `python -m app.mail` from the same machine or container network as the service. A pass confirms connection, STARTTLS certificate/hostname verification, and authentication when credentials are configured. The probe sends no email.
4. Approve the exact test inbox before sending. In staging, request an email challenge via `POST /api/v1/auth/email/challenge` with the test account. Confirm the actual inbox receives it, submit its code to `POST /api/v1/auth/email/verify`, and check that the profile is verified.
5. Create a threshold rule only for that verified test account. Use a controlled staging database and qualifying verified observation to exercise the worker end to end. Confirm the actual inbox receives one alert, then rerun the worker against the same observation and confirm a single send attempt is recorded. Relay acceptance and recipient inbox delivery are separate checks.

Docker equivalents on staging are `docker compose exec worker python -m app.ingest_waqi --city-id <id>` and `docker compose exec api python -m app.mail`. Do not include provider keys, verification codes, or authorization headers in Jira evidence.


### Brevo troubleshooting

A successful probe confirms SMTP authentication only. Check the recipient inbox for delivery.
For SMTP 525 mentioning an unauthorized IP, confirm the outbound IP in Brevo security settings before authorizing a trusted sender host. Keep IP controls enabled.
Brevo may rewrite a free email domain to a relay address. Use an authenticated sending domain for a stable From address. AQMS sets a display name and an explicit Reply-To.
The HTML email embeds the logo and Lahore illustration and has a plain-text alternative. Verification and recovery codes are selectable text. The web app reads the clipboard only when the user clicks Paste code. Manual typing and pasting still work without clipboard permission.
