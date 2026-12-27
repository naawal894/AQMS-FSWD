"""Add role applications table for citizen staff-role requests."""
from alembic import op
import sqlalchemy as sa

revision = "0013_role_applications"
down_revision = "0012_code_attempts"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "role_applications",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("requested_role", sa.String(length=30), nullable=False),
        sa.Column("province_id", sa.Integer(), sa.ForeignKey("provinces.id"), nullable=True),
        sa.Column("region_id", sa.Integer(), sa.ForeignKey("regions.id"), nullable=True),
        sa.Column("reason", sa.Text(), nullable=False),
        sa.Column("status", sa.String(length=30), nullable=False, server_default="pending"),
        sa.Column("admin_remark", sa.Text(), nullable=True),
        sa.Column("reviewed_by", sa.Integer(), sa.ForeignKey("users.id"), nullable=True),
        sa.Column("reviewed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=True),
        sa.CheckConstraint("requested_role IN ('regional_officer', 'provincial_admin')", name="ck_role_app_role"),
        sa.CheckConstraint("status IN ('pending', 'approved', 'denied')", name="ck_role_app_status"),
        sa.CheckConstraint(
            "(requested_role = 'provincial_admin' AND province_id IS NOT NULL AND region_id IS NULL) "
            "OR (requested_role = 'regional_officer' AND region_id IS NOT NULL)",
            name="ck_role_app_scope",
        ),
        sa.ForeignKeyConstraint(
            ["region_id", "province_id"],
            ["regions.id", "regions.province_id"],
            name="fk_role_app_region_province",
        ),
    )
    op.create_index("ix_role_applications_user_id", "role_applications", ["user_id"], unique=False)


def downgrade():
    op.drop_index("ix_role_applications_user_id", table_name="role_applications")
    op.drop_table("role_applications")
