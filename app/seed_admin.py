"""Idempotent Super Admin and optional station seeding for local, CI, and VM deployments."""

from argparse import ArgumentParser
from datetime import datetime, timezone
from os import getenv

from pydantic import EmailStr, TypeAdapter, ValidationError
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api_auth import passwords
from app.database import SessionLocal
from app.models import AuditEvent, City, User


def _validate_admin_inputs(email: str, password: str, name: str) -> tuple[str, str, str]:
    try:
        normalized_email = TypeAdapter(EmailStr).validate_python(email.strip()).lower()
    except ValidationError:
        raise ValueError("Provide a valid administrative email address") from None
    normalized_name = name.strip()
    if not 1 <= len(normalized_name) <= 100 or len(normalized_email) > 200:
        raise ValueError("Admin name must be 1-100 characters and email at most 200 characters")
    if not 12 <= len(password) <= 128:
        raise ValueError("Admin password must contain 12-128 characters")
    return normalized_email, password, normalized_name


def seed_admin_account(
    db: Session,
    *,
    email: str,
    password: str,
    name: str = "AQMS Super Admin",
    update_existing: bool = False,
    allow_multiple: bool = False,
) -> dict[str, object]:
    normalized_email, raw_password, normalized_name = _validate_admin_inputs(email, password, name)
    now = datetime.now(timezone.utc)

    existing_by_email = db.scalar(select(User).where(User.email == normalized_email))
    existing_super_admin = db.scalar(
        select(User).where(User.role == "super_admin").order_by(User.id).limit(1)
    )

    if existing_by_email is not None:
        if existing_by_email.role == "super_admin":
            changed = False
            if existing_by_email.email_verified_at is None:
                existing_by_email.email_verified_at = now
                changed = True
            if not existing_by_email.is_active:
                existing_by_email.is_active = True
                changed = True
            if update_existing:
                existing_by_email.name = normalized_name
                existing_by_email.password_hash = passwords.hash(raw_password)
                existing_by_email.auth_version += 1
                existing_by_email.password_reset_hash = None
                db.add(
                    AuditEvent(
                        actor_id=existing_by_email.id,
                        action="admin.seed_updated",
                        target_id=existing_by_email.id,
                        change={"role": "super_admin", "updated_credentials": True},
                    )
                )
                changed = True
            if changed:
                db.commit()
                db.refresh(existing_by_email)
            return {
                "status": "updated" if update_existing else "exists",
                "user_id": existing_by_email.id,
                "email": existing_by_email.email,
            }

        if existing_super_admin is not None and not allow_multiple:
            return {
                "status": "skipped_existing_admin",
                "user_id": existing_super_admin.id,
                "email": existing_super_admin.email,
            }

        previous = {
            "role": existing_by_email.role,
            "province_id": existing_by_email.province_id,
            "region_id": existing_by_email.region_id,
        }
        existing_by_email.role = "super_admin"
        existing_by_email.auth_version += 1
        existing_by_email.password_reset_hash = None
        existing_by_email.province_id = None
        existing_by_email.region_id = None
        existing_by_email.is_active = True
        if existing_by_email.email_verified_at is None:
            existing_by_email.email_verified_at = now
        if update_existing:
            existing_by_email.name = normalized_name
            existing_by_email.password_hash = passwords.hash(raw_password)
        db.add(
            AuditEvent(
                actor_id=existing_by_email.id,
                action="admin.seed_promoted",
                target_id=existing_by_email.id,
                change={"from": previous, "to": {"role": "super_admin"}},
            )
        )
        db.commit()
        db.refresh(existing_by_email)
        return {
            "status": "promoted",
            "user_id": existing_by_email.id,
            "email": existing_by_email.email,
        }

    if existing_super_admin is not None and not allow_multiple:
        return {
            "status": "skipped_existing_admin",
            "user_id": existing_super_admin.id,
            "email": existing_super_admin.email,
        }

    admin = User(
        name=normalized_name,
        email=normalized_email,
        password_hash=passwords.hash(raw_password),
        role="super_admin",
        province_id=None,
        region_id=None,
        is_active=True,
        email_verified_at=now,
    )
    db.add(admin)
    db.flush()
    db.add(
        AuditEvent(
            actor_id=admin.id,
            action="admin.seeded",
            target_id=admin.id,
            change={"role": "super_admin", "email": normalized_email},
        )
    )
    db.commit()
    db.refresh(admin)
    return {"status": "created", "user_id": admin.id, "email": admin.email}


def seed_station_mappings(db: Session, mapping_spec: str) -> list[tuple[str, str]]:
    """Apply comma-separated CityName:StationID or CityID:StationID mappings."""
    applied: list[tuple[str, str]] = []
    entries = [part.strip() for part in mapping_spec.split(",") if part.strip()]
    if not entries:
        return applied

    for entry in entries:
        if ":" not in entry:
            raise ValueError(f"Invalid station mapping '{entry}'; expected City:StationID")
        target, station_id = (piece.strip() for piece in entry.split(":", 1))
        if not station_id.isascii() or not station_id.isdecimal() or len(station_id) > 120:
            raise ValueError(f"Invalid numeric WAQI station ID '{station_id}'")
        if target.isascii() and target.isdecimal():
            city = db.get(City, int(target))
        else:
            city = db.scalar(select(City).where(City.name.ilike(target)))
        if city is None:
            raise ValueError(f"City '{target}' not found in seeded catalogue")
        if city.waqi_station_id != station_id:
            city.waqi_station_id = station_id
            city.waqi_polled_at = None
            city.waqi_poll_status = None
        applied.append((city.name, station_id))

    db.commit()
    return applied


def main(argv: list[str] | None = None) -> int:
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("--email", default=getenv("AQMS_ADMIN_EMAIL", "").strip())
    parser.add_argument("--password", default=getenv("AQMS_ADMIN_PASSWORD", ""))
    parser.add_argument("--name", default=getenv("AQMS_ADMIN_NAME", "AQMS Super Admin").strip() or "AQMS Super Admin")
    parser.add_argument(
        "--stations",
        default=getenv("AQMS_WAQI_STATIONS", "").strip(),
        help="Optional comma-separated City:StationID mappings (e.g. Lahore:11765)",
    )
    parser.add_argument(
        "--update-existing",
        action="store_true",
        default=getenv("AQMS_ADMIN_UPDATE_EXISTING", "").strip().lower() in {"1", "true", "yes"},
    )
    parser.add_argument("--allow-multiple", action="store_true")
    parser.add_argument(
        "--skip-if-unconfigured",
        action="store_true",
        help="Exit 0 when AQMS_ADMIN_EMAIL / AQMS_ADMIN_PASSWORD are not set",
    )
    args = parser.parse_args(argv)

    with SessionLocal() as db:
        if args.stations:
            try:
                mapped = seed_station_mappings(db, args.stations)
            except ValueError as error:
                parser.exit(1, f"Station seed error: {error}\n")
            for city_name, station_id in mapped:
                print(f"Configured WAQI station {station_id} for {city_name}.")

        if not args.email and not args.password:
            if args.skip_if_unconfigured:
                print("AQMS_ADMIN_EMAIL not configured; skipping Super Admin seed.")
                return 0
            parser.exit(
                1,
                "Provide --email and --password or set AQMS_ADMIN_EMAIL and AQMS_ADMIN_PASSWORD.\n",
            )
        if not args.email or not args.password:
            parser.exit(1, "Both admin email and admin password must be provided together.\n")

        try:
            result = seed_admin_account(
                db,
                email=args.email,
                password=args.password,
                name=args.name,
                update_existing=args.update_existing,
                allow_multiple=args.allow_multiple,
            )
        except ValueError as error:
            parser.exit(1, f"Admin seed error: {error}\n")

    print(f"Admin seed status: {result['status']} ({result['email']}, id={result['user_id']}).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
