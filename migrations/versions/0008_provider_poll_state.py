"""Store station polling state separately from AQI freshness."""

import sqlalchemy as sa
from alembic import op

revision = "0008_provider_poll_state"
down_revision = "0007_audit_events"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("cities", sa.Column("waqi_polled_at", sa.DateTime(timezone=True)))
    op.add_column("cities", sa.Column("waqi_poll_status", sa.String(20)))


def downgrade():
    raise RuntimeError("Restore from backup to remove provider polling state")
