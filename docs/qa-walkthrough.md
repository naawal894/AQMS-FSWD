# AQMS demo and recovery checks

## Demo navigation

Use provisioned test accounts in a test environment. Run `python -m app.seed_local_accounts` for the local PostgreSQL setup. Choose a demo password at the hidden prompt. Run the same command with `--reset-passwords` to set a new password for existing demo accounts.

| Role | Flow to demonstrate | Expected result |
| --- | --- | --- |
| Citizen | Sign in, select a city, save it and remove it from Favorites. | The city selector lists the full catalogue. Current, cached, and unavailable observations have distinct labels. |
| Citizen | Verify a working mailbox under Profile. Sign out, choose Forgot password, enter the emailed code, and sign in with the new password. | A reset code expires after 30 minutes, works once, and invalidates previously issued sessions. Super Admin password changes are handled by the deployment operator. |
| Citizen | Save an alert rule, file an incident, and rate a regional response. | Each submission persists and shows confirmation. Alert history distinguishes relay acceptance from verified delivery. |
| Regional officer | Open Incident inbox, start an investigation, resolve the incident, then submit a requisition. | Records are limited to the assigned region. Final resolution has a confirmation step. |
| Provincial admin | View the province’s incident summary and open the requisition. | Province scope is enforced and the requisition is read-only. |
| Super admin | Approve or deny the pending requisition, inspect feedback summary, and open a user’s role editor. | One decision is recorded with a reason. Feedback is aggregated. Role assignment shows the applicable scope. |

The browser rehearsal passed for all four roles against a disposable PostgreSQL database. Password reset and account verification used a local test mailbox capture. Production email remains an independent acceptance check. Capture the citizen dashboard at 360px and the four role views at desktop width after each relevant release.

## PostgreSQL restore rehearsal

The local rehearsal dumped a disposable QA database with `pg_dump --format=custom --no-owner --no-privileges` and restored it into a separate empty database with `pg_restore --exit-on-error --single-transaction --no-owner --no-privileges`. The restored Alembic revision and row counts matched for all seven checked application tables.

Use the same commands for a deployment rehearsal using an approved private backup destination off the VM. Keep the PostgreSQL password in the approved credential mechanism. Restore into an isolated database, compare schema revision, table counts and representative relationships, and run the API readiness check with its database URL pointed at the restore. Record the recovery time and remove or retain the rehearsal copy under the project’s data retention policy. Change the production connection only as part of an approved recovery.
