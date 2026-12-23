"""Track who performed incident updates and requisition decisions."""

import sqlalchemy as sa
from alembic import op

revision = "0003_workflow_audit"
down_revision = "0002_waqi_provenance"
branch_labels = None
depends_on = None


def upgrade():
    for table, user_field, time_field in (
        ("incident_reports", "updated_by", "updated_at"),
        ("resource_requests", "reviewed_by", "reviewed_at"),
    ):
        with op.batch_alter_table(table) as batch:
            batch.add_column(sa.Column(user_field, sa.Integer()))
            batch.add_column(sa.Column(time_field, sa.DateTime(timezone=True)))
            batch.create_foreign_key(
                f"fk_{table}_{user_field}", "users", [user_field], ["id"]
            )


def downgrade():
    raise RuntimeError("Restore from backup to remove workflow audit fields")
