import os
import sqlite3
import subprocess
import sys
from contextlib import closing


def test_existing_rows_survive_workflow_integrity_upgrade(tmp_path):
    database = tmp_path / "migration.sqlite3"
    env = {**os.environ, "DATABASE_URL": "sqlite:///" + database.as_posix()}

    def alembic(*args):
        return subprocess.run(
            [sys.executable, "-m", "alembic", *args],
            env=env, capture_output=True, text=True, timeout=30,
        )

    baseline = alembic("upgrade", "0008_provider_poll_state")
    assert baseline.returncode == 0, baseline.stderr

    with closing(sqlite3.connect(database)) as db:
        db.executescript("""
            INSERT INTO provinces (id, name) VALUES (1, 'Test Province');
            INSERT INTO regions (id, province_id, name) VALUES (1, 1, 'Test Region');
            INSERT INTO cities (id, region_id, name) VALUES (1, 1, 'Test City');
            INSERT INTO users (id, name, email, password_hash, role, province_id, is_active)
                VALUES (1, 'Legacy Officer', 'legacy@example.com', 'test-only-hash',
                        'provincial_officer', 1, 1);
            INSERT INTO incident_reports (id, reporter_id, city_id, description, status)
                VALUES (1, 1, 1, 'Existing incident', 'unrecognized');
            INSERT INTO aqi_readings (id, city_id, recorded_at, aqi, source)
                VALUES (1, 1, '2026-01-01 10:00:00', 125, 'WAQI');
            INSERT INTO alert_rules (id, user_id, city_id, threshold_aqi, is_active)
                VALUES (1, 1, 1, 100, 1);
            INSERT INTO alert_history (rule_id, reading_id, aqi_value, status)
                VALUES (1, 1, 125, 'sent');
        """)
    rejected = alembic("upgrade", "head")
    assert rejected.returncode != 0
    assert "incident_reports.ck_incident_status: 1 rows" in rejected.stderr
    with closing(sqlite3.connect(database)) as db:
        assert db.execute("SELECT version_num FROM alembic_version").fetchone() == ("0008_provider_poll_state",)
        assert db.execute("SELECT role FROM users").fetchone() == ("provincial_officer",)
        with db:
            db.execute("UPDATE incident_reports SET status = 'pending' WHERE id = 1")

    upgraded = alembic("upgrade", "head")
    assert upgraded.returncode == 0, upgraded.stderr
    with closing(sqlite3.connect(database)) as db:
        assert db.execute("SELECT role FROM users WHERE id = 1").fetchone() == ("provincial_admin",)
        assert db.execute("SELECT reporter_id, description, status FROM incident_reports").fetchone() == (
            1, "Existing incident", "pending",
        )
        assert db.execute("SELECT rule_id, reading_id FROM alert_history").fetchone() == (1, 1)
        assert db.execute("PRAGMA foreign_key_check").fetchall() == []
    checked = alembic("check")
    assert checked.returncode == 0, checked.stderr
