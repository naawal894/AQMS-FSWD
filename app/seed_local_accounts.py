"""Provision demo accounts for the dedicated local PostgreSQL test database."""

from argparse import ArgumentParser
from getpass import getpass
import sys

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


def require_local_test_database() -> None:
    database = engine.url
    if (
        engine.dialect.name != "postgresql"
        or database.host not in {"localhost", "127.0.0.1", "::1"}
        or database.database != "aqms_integration_test"
    ):
        raise SystemExit("Use the dedicated local PostgreSQL database aqms_integration_test.")


def seed_local_accounts(password: str, *, reset_passwords: bool = False) -> None:
    require_local_test_database()
    if not 12 <= len(password) <= 128 or not password.strip():
        raise SystemExit("Choose a demo password of 12 to 128 characters.")

    emails = [email for _, _, email in ACCOUNTS]
    with SessionLocal() as db:
        existing = {user.email: user for user in db.scalars(
            select(User).where(User.email.in_(emails)).order_by(User.email).with_for_update()
        )}
        if existing and not reset_passwords:
            raise SystemExit("Demo accounts already exist. Rerun with --reset-passwords to set a new password.")
        for _, role, email in ACCOUNTS:
            if email in existing and existing[email].role != role:
                raise SystemExit(f"{email} has a different role. Check its role assignment before resetting passwords.")

        region_id = province_id = None
        if len(existing) < len(ACCOUNTS):
            scope = db.execute(
                select(Region.id, Province.id)
                .join(Province, Region.province_id == Province.id)
                .join(City, City.region_id == Region.id)
                .order_by(City.waqi_station_id.is_(None), Region.name, Region.id)
                .limit(1)
            ).first()
            if scope is None:
                raise SystemExit("Seed the geography catalogue before creating local demo accounts.")
            region_id, province_id = scope

        for label, role, email in ACCOUNTS:
            password_hash = passwords.hash(password)
            account = existing.get(email)
            if account is not None:
                account.password_hash = password_hash
                account.auth_version += 1
                account.password_reset_hash = None
                account.password_reset_at = None
                continue

            db.add(User(
                name=f"AQMS Local {label}", email=email, password_hash=password_hash, role=role,
                region_id=region_id if role == "regional_officer" else None,
                province_id=province_id if role in {"regional_officer", "provincial_admin"} else None,
            ))
        db.commit()


def main() -> None:
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("--reset-passwords", action="store_true",
                        help="Update existing demo passwords and create any missing demo accounts")
    args = parser.parse_args()
    require_local_test_database()
    if not sys.stdin.isatty():
        raise SystemExit("Run this command in an interactive terminal to enter the demo password.")
    password = getpass("Choose a password for the four local demo accounts: ")
    if password != getpass("Confirm demo password: "):
        raise SystemExit("The passwords do not match.")
    seed_local_accounts(password, reset_passwords=args.reset_passwords)
    print("Local demo accounts ready. Sign in with the password you just chose.")
    for label, _, email in ACCOUNTS:
        print(f"  {label:<17} {email}")


if __name__ == "__main__":
    main()
