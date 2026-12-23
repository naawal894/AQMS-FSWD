"""Distinguish station observations while preserving legacy deduplication."""

from alembic import op
import sqlalchemy as sa

revision = "0010_station_identity"
down_revision = "0009_workflow_integrity"
branch_labels = None
depends_on = None


def upgrade():
    columns = ["city_id", "recorded_at", "source"]
    naming = {"uq": "uq_%(table_name)s_%(column_0_N_name)s"}
    constraints = sa.inspect(op.get_bind()).get_unique_constraints("aqi_readings")
    previous = [item for item in constraints if item["column_names"] == columns]
    if len(previous) != 1:
        raise RuntimeError("Expected the original AQI observation identity constraint")

    with op.batch_alter_table("aqi_readings", naming_convention=naming) as batch:
        batch.drop_constraint(
            previous[0]["name"] or "uq_aqi_readings_city_id_recorded_at_source", type_="unique"
        )
    for suffix, keys, predicate in (
        ("without_station", columns, "station_id IS NULL"),
        ("with_station", ["city_id", "station_id", "recorded_at", "source"], "station_id IS NOT NULL"),
    ):
        op.create_index(
            f"uq_aqi_readings_{suffix}", "aqi_readings", keys, unique=True,
            postgresql_where=sa.text(predicate), sqlite_where=sa.text(predicate),
        )


def downgrade():
    raise RuntimeError("Restore the pre-upgrade backup to roll back station identity")
