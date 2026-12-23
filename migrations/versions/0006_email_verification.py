"""Require verified email ownership before sending threshold alerts."""

from alembic import op
import sqlalchemy as sa

revision = "0006_email_verification"
down_revision = "0005_forecast_runs"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("users", sa.Column("email_verified_at", sa.DateTime(timezone=True)))
    op.add_column("users", sa.Column("email_challenge_hash", sa.String(64)))
    op.add_column("users", sa.Column("email_challenge_at", sa.DateTime(timezone=True)))


def downgrade():
    raise RuntimeError("Restore from backup to remove email verification records")
