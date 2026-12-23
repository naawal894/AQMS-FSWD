"""Enforce role geography and workflow data integrity."""

from alembic import op
import sqlalchemy as sa

revision = "0009_workflow_integrity"
down_revision = "0008_provider_poll_state"
branch_labels = None
depends_on = None

CHECKS = {
    "users": (
        (
            "ck_user_role_scope",
            "(role IN ('citizen', 'super_admin') AND province_id IS NULL AND region_id IS NULL) "
            "OR (role = 'provincial_admin' AND province_id IS NOT NULL AND region_id IS NULL) "
            "OR (role = 'regional_officer' AND region_id IS NOT NULL)",
        ),
    ),
    "cities": (
        ("ck_city_latitude", "latitude BETWEEN -90 AND 90"),
        ("ck_city_longitude", "longitude BETWEEN -180 AND 180"),
    ),
    "alert_rules": (("ck_alert_threshold_range", "threshold_aqi BETWEEN 0 AND 500"),),
    "incident_reports": (
        ("ck_incident_status", "status IN ('pending', 'investigating', 'resolved')"),
        ("ck_incident_latitude", "latitude BETWEEN -90 AND 90"),
        ("ck_incident_longitude", "longitude BETWEEN -180 AND 180"),
    ),
    "resource_requests": (
        ("ck_requisition_status", "status IN ('pending', 'approved', 'denied')"),
    ),
}

INDEXES = (
    ("ix_incidents_reporter_id_id", "incident_reports", ["reporter_id", "id"]),
    ("ix_incidents_city_id_id", "incident_reports", ["city_id", "id"]),
    ("ix_requisitions_region_id_id", "resource_requests", ["region_id", "id"]),
)


def upgrade():
    connection = op.get_bind()
    errors = []
    for table, checks in CHECKS.items():
        for name, predicate in checks:
            candidate = predicate
            if name == "ck_user_role_scope":
                candidate = candidate.replace(
                    "role = 'provincial_admin'", "role IN ('provincial_admin', 'provincial_officer')"
                )
            count = connection.scalar(sa.text(f"SELECT COUNT(*) FROM {table} WHERE NOT ({candidate})"))
            if count:
                errors.append(f"{table}.{name}: {count} rows")

    mismatches = connection.scalar(sa.text(
        "SELECT COUNT(*) FROM users JOIN regions ON regions.id = users.region_id "
        "WHERE users.province_id <> regions.province_id"
    ))
    if mismatches:
        errors.append(f"users.fk_user_region_province: {mismatches} rows")
    if errors:
        raise RuntimeError("Resolve invalid records before upgrading: " + "; ".join(errors))

    connection.execute(sa.text("UPDATE users SET role = 'provincial_admin' WHERE role = 'provincial_officer'"))
    op.create_index("uq_regions_id_province", "regions", ["id", "province_id"], unique=True)
    for table, checks in CHECKS.items():
        with op.batch_alter_table(table) as batch:
            if table == "alert_rules":
                batch.drop_constraint("ck_alert_threshold_nonnegative", type_="check")
            for name, predicate in checks:
                batch.create_check_constraint(name, predicate)
            if table == "users":
                batch.create_foreign_key(
                    "fk_user_region_province", "regions",
                    ["region_id", "province_id"], ["id", "province_id"],
                )
    for name, table, columns in INDEXES:
        op.create_index(name, table, columns)


def downgrade():
    raise RuntimeError("Restore the pre-upgrade backup to roll back workflow integrity")
