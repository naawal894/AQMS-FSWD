"""Separate alert claims from confirmed SMTP sends."""

from alembic import op
import sqlalchemy as sa

revision = "0004_alert_attempts"
down_revision = "0003_workflow_audit"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("alert_history", sa.Column("attempted_at", sa.DateTime(timezone=True)))


def downgrade():
    raise RuntimeError("Restore from backup to remove alert attempt history")
