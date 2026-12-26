"""Limit verification and recovery attempts independently."""
from alembic import op
import sqlalchemy as sa

revision = "0012_code_attempts"
down_revision = "0011_password_recovery"
branch_labels = None
depends_on = None


def upgrade():
    for column in ("email_attempts", "reset_attempts"):
        op.add_column("users", sa.Column(column, sa.Integer(), server_default="0", nullable=False))


def downgrade():
    for column in ("email_attempts", "reset_attempts"):
        op.drop_column("users", column)
