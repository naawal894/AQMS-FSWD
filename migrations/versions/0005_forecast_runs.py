"""Preserve forecast issuance and measured multi-step evaluation."""

import sqlalchemy as sa
from alembic import op

revision = "0005_forecast_runs"
down_revision = "0004_alert_attempts"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "forecast_runs",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("city_id", sa.Integer(), sa.ForeignKey("cities.id"), nullable=False),
        sa.Column("station_id", sa.String(120), nullable=False),
        sa.Column("last_observed_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("issued_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("version", sa.String(120), nullable=False),
        sa.Column("evaluation", sa.JSON(), nullable=False),
        sa.UniqueConstraint("city_id", "station_id", "last_observed_at", "version"),
    )
    op.create_index("ix_forecast_runs_city_id", "forecast_runs", ["city_id"])
    with op.batch_alter_table("forecasts") as batch:
        batch.add_column(sa.Column("run_id", sa.Integer()))
        batch.create_foreign_key("fk_forecasts_run_id", "forecast_runs", ["run_id"], ["id"])
        batch.create_index("ix_forecasts_run_id", ["run_id"])


def downgrade():
    raise RuntimeError("Restore from backup to remove forecast run data")
