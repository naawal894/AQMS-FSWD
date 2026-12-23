"""Operator tools for creating the initial admin and configuring WAQI stations."""

from argparse import ArgumentParser
from getpass import getpass

from pydantic import TypeAdapter, EmailStr, ValidationError
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError

from app.api_auth import passwords
from app.database import SessionLocal
from app.models import City, User


def bootstrap_admin(email: str, name: str) -> None:
    try:
        email = TypeAdapter(EmailStr).validate_python(email).lower()
    except ValidationError:
        raise SystemExit("Provide a valid administrative email address") from None
    name = name.strip()
    if not 1 <= len(name) <= 100 or len(email) > 200:
        raise SystemExit("Invalid name or email length")
    with SessionLocal() as db:
        if db.scalar(select(User.id).where(User.role == "super_admin").limit(1)):
            raise SystemExit("A Super Admin already exists")
        if db.scalar(select(User.id).where(User.email == email)):
            raise SystemExit("This email is in use")
        password = getpass("New administrator password: ")
        if not 12 <= len(password) <= 128 or password != getpass("Confirm password: "):
            raise SystemExit("Passwords must match and contain 12–128 characters")
        db.add(User(name=name, email=email, password_hash=passwords.hash(password), role="super_admin"))
        try:
            db.commit()
        except IntegrityError:
            db.rollback()
            raise SystemExit("The account could not be created") from None


def configure_station(city_id: int, station_id: str) -> None:
    if not station_id.isascii() or not station_id.isdecimal() or len(station_id) > 120:
        raise SystemExit("Provide the numeric ID of a verified WAQI station")
    with SessionLocal() as db:
        city = db.get(City, city_id)
        if city is None:
            raise SystemExit("Unknown city ID")
        if city.waqi_station_id != station_id:
            city.waqi_polled_at = None
            city.waqi_poll_status = None
        city.waqi_station_id = station_id
        db.commit()


def main() -> None:
    parser = ArgumentParser(description=__doc__)
    subcommands = parser.add_subparsers(dest="action", required=True)
    admin = subcommands.add_parser("bootstrap-admin")
    admin.add_argument("--email", required=True)
    admin.add_argument("--name", required=True)
    station = subcommands.add_parser("set-station")
    station.add_argument("--city-id", required=True, type=int)
    station.add_argument("--station-id", required=True)
    options = parser.parse_args()
    if options.action == "bootstrap-admin":
        bootstrap_admin(options.email, options.name)
    else:
        configure_station(options.city_id, options.station_id)


if __name__ == "__main__":
    main()
