"""Record verified WAQI provenance for new observations."""

import sqlalchemy as sa
from alembic import op

revision = "0002_waqi_provenance"
down_revision = "0001_main_schema"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("aqi_readings", sa.Column("fetched_at", sa.DateTime(timezone=True)))
    op.add_column("aqi_readings", sa.Column("station_id", sa.String(120)))
    op.add_column("aqi_readings", sa.Column("dominant_pollutant", sa.String(32)))


def downgrade():
    raise RuntimeError("Restore from backup to remove recorded provider provenance")
