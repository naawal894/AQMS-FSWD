
from sqlalchemy import inspect, select

from app.city_catalogue import CATALOGUE
from app.database import SessionLocal, create_tables, engine
from app.models import Province, Region, City


# Initial locations for AQMS
locations = {
    "Punjab": {
        "Lahore Division": [
            ("Lahore", 31.5204, 74.3587)
        ],
        "Rawalpindi Division": [
            ("Rawalpindi", 33.5651, 73.0169),
            ("Attock", 33.7660, 72.3609)
        ],
        "Faisalabad Division": [
            ("Faisalabad", 31.4504, 73.1350)
        ]
    },
    "Sindh": {
        "Karachi Division": [
            ("Karachi", 24.8607, 67.0011)
        ]
    },
    "Khyber Pakhtunkhwa": {
        "Hazara Division": [
            ("Abbottabad", 34.1463, 73.2117),
            ("Mansehra", 34.3302, 73.1968)
        ]
    },
    "Islamabad Capital Territory": {
        "Islamabad": [
            ("Islamabad", 33.6844, 73.0479)
        ]
    }
}


def seed_database():
    existing_tables = set(inspect(engine).get_table_names())
    if engine.dialect.name == "postgresql":
        if "alembic_version" not in existing_tables:
            raise RuntimeError("Run 'python -m alembic upgrade head' before seeding PostgreSQL.")
    elif "provinces" not in existing_tables:
        create_tables()
    with SessionLocal.begin() as db:
        for province, regions in locations.items():
            for region, cities in regions.items():
                for name, latitude, longitude in cities:
                    ensure_city(db, province, region, name, latitude, longitude)

        existing = db.execute(select(Province.name, Region.name, City.name).select_from(City)
                              .join(Region, City.region_id == Region.id)
                              .join(Province, Region.province_id == Province.id)).all()
        existing_names = {(province, name.casefold()): (region, name) for province, region, name in existing}

        aliases = {}
        for entry in CATALOGUE:
            if entry.provider_name and entry.provider_name.casefold() != entry.city.casefold():
                aliases.setdefault(entry.locality, set()).add(entry.provider_name.casefold())

        for entry in CATALOGUE:
            if entry.coordinates is None:
                continue
            names = {entry.city.casefold(), *aliases.get(entry.locality, ())}
            for name in names:
                found = existing_names.get((entry.province, name))
                if found and found != (entry.region, entry.city):
                    raise ValueError(f"Review existing {found[1]} in {found[0]} before importing {entry.city}")
            ensure_city(db, *entry.locality, *entry.coordinates)

    print("Database seeded successfully!")


def ensure_city(db, province_name, region_name, city_name, latitude, longitude):
    province = db.scalar(select(Province).where(Province.name == province_name))
    if province is None:
        province = Province(name=province_name)
        db.add(province)
        db.flush()

    region = db.scalar(select(Region).where(Region.name == region_name, Region.province_id == province.id))
    if region is None:
        region = Region(name=region_name, province_id=province.id)
        db.add(region)
        db.flush()

    city = db.scalar(select(City).where(City.name == city_name, City.region_id == region.id))
    if city is None:
        db.add(City(name=city_name, region_id=region.id, latitude=latitude, longitude=longitude))


if __name__ == "__main__":
    seed_database()
