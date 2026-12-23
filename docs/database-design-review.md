
# AQMS Database Design Review

## Project
Air Quality and Smog Monitoring System

## Purpose
Review the SQLAlchemy database schema against
the requirements in Deliverable 2.

## Database Implementation

The current database contains 13 tables:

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

## Key Relationships

- Each region belongs to a province.
- Each city belongs to a region.
- Users may be assigned a province or region.
- AQI readings belong to cities.
- Forecasts belong to cities.
- Favorite cities connect users and cities.
- Alert history belongs to alert rules.
- Incident reports connect users and cities.
- Resource requests connect officers and regions.
- Feedback connects users and regions.

## Data Integrity

The database includes:

- Primary keys
- Foreign keys
- Unique constraints
- Check constraints
- Cascade deletion for selected relationships

## Requirement Coverage

The database supports the data requirements
for the following Deliverable 2 features:

- Live and historical AQI storage
- Short-term AQI forecasting
- Favorite cities
- Citizen incident reporting
- AQI alert rules
- Resource requests
- Citizen feedback and ratings
- Role-linked geographical access

## Verification

PostgreSQL automated tests verify database tables,
foreign key constraints, CRUD operations,
role-based geographical filtering and forecasts.

Evidence:
https://github.com/warda-git/AQMS-FSWD/actions

## Review Limitation

The available Deliverable 2 document includes
architecture and activity diagrams, but no
separate entity-relationship diagram.

Therefore, this review compares the implemented
database against the documented requirements.

A field-by-field ERD comparison still requires
the original ERD if one was created separately.

## Conclusion

The implemented schema covers the main
database requirements described in Deliverable 2.

Final confirmation of exact ERD conformity
remains pending.
