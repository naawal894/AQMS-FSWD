"""Provision QA accounts for the dedicated local PostgreSQL test database."""

import json
import os
from pathlib import Path
import secrets

from sqlalchemy import select

from app.api_auth import passwords
from app.database import SessionLocal, engine
from app.models import City, Province, Region, User


ACCOUNTS = (
    ("Citizen", "citizen", "aqms-local-citizen@example.com"),
    ("Regional Officer", "regional_officer", "aqms-local-officer@example.com"),
    ("Provincial Admin", "provincial_admin", "aqms-local-province@example.com"),
    ("Super Admin", "super_admin", "aqms-local-admin@example.com"),
)


def seed_local_accounts() -> Path:
    database = engine.url
    if (
        engine.dialect.name != "postgresql"
        or database.host not in {"localhost", "127.0.0.1", "::1"}
        or database.database != "aqms_integration_test"
    ):
        raise SystemExit("Use the dedicated local PostgreSQL database aqms_integration_test.")

    private_dir = Path(os.getenv("LOCALAPPDATA") or Path.home() / ".local" / "share") / "aqms"
    private_dir.mkdir(mode=0o700, parents=True, exist_ok=True)
    destination = private_dir / "local-test-accounts.json"
    if destination.exists():
        raise SystemExit(f"Credential file already exists at {destination}. Existing accounts were preserved.")

    with SessionLocal() as db:
        region_and_province = db.execute(
            select(Region, Province)
            .join(Province, Region.province_id == Province.id)
            .join(City, City.region_id == Region.id)
            .order_by(City.waqi_station_id.is_(None), Region.name, Region.id)
            .limit(1)
        ).first()
        if region_and_province is None:
            raise SystemExit("Seed the geography catalogue before creating local test accounts.")
        region, province = region_and_province
        if db.scalar(select(User.id).where(User.email.in_([email for _, _, email in ACCOUNTS])).limit(1)):
            raise SystemExit("A local test email is already present. Existing accounts were preserved.")

        credentials = []
        for label, role, email in ACCOUNTS:
            password = secrets.token_urlsafe(24)
            region_id = region.id if role == "regional_officer" else None
            province_id = province.id if role in {"regional_officer", "provincial_admin"} else None
            db.add(User(
                name=f"AQMS Local {label}", email=email, password_hash=passwords.hash(password),
                role=role, region_id=region_id, province_id=province_id,
            ))
            credentials.append({
                "role": role, "email": email, "password": password,
                "region": region.name if region_id is not None else None,
                "province": province.name if province_id is not None else None,
            })
        db.flush()
        handle = os.open(destination, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        try:
            with os.fdopen(handle, "w", encoding="utf-8") as output:
                json.dump(credentials, output, indent=2)
                output.write("\n")
                output.flush()
                os.fsync(output.fileno())
            db.commit()
        except Exception:
            destination.unlink()
            raise

    return destination


if __name__ == "__main__":
    print(f"Created four local test accounts. Credentials saved to {seed_local_accounts()}")
