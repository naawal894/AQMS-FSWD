"""Add one-time password recovery and session revocation."""

from alembic import op
import sqlalchemy as sa

revision = "0011_password_recovery"
down_revision = "0010_station_identity"
branch_labels = None
depends_on = None


def upgrade():
    with op.batch_alter_table("users") as batch:
        batch.add_column(sa.Column("password_reset_hash", sa.String(64), nullable=True))
        batch.add_column(sa.Column("password_reset_at", sa.DateTime(timezone=True), nullable=True))
        batch.add_column(sa.Column("auth_version", sa.Integer(), server_default="0", nullable=False))


def downgrade():
    raise RuntimeError("Restore a compatible backup to preserve password and session revocations.")
