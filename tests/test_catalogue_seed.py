from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker

from app import seed
from app.city_catalogue import CATALOGUE
from app.database import Base
from app.models import City, FavoriteCity, User


def test_catalogue_seed_keeps_original_ids_and_related_records(monkeypatch):
    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine)
    sessions = sessionmaker(engine)
    monkeypatch.setattr(seed, "engine", engine)
    monkeypatch.setattr(seed, "SessionLocal", sessions)
    monkeypatch.setattr(seed, "CATALOGUE", ())
    seed.seed_database()

    def city_ids(db):
        return dict(db.execute(select(City.name, City.id)).all())

    with sessions.begin() as db:
        original = city_ids(db)
        lahore = db.get(City, original["Lahore"])
        lahore.waqi_station_id = "11765"
        person = User(name="Seed Test", email="seed@example.com", password_hash="test-only", role="citizen")
        db.add(person)
        db.flush()
        db.add(FavoriteCity(user_id=person.id, city_id=lahore.id))

    monkeypatch.setattr(seed, "CATALOGUE", CATALOGUE)
    seed.seed_database()
    with sessions() as db:
        first_import = city_ids(db)
    seed.seed_database()
    with sessions() as db:
        assert len(first_import) == 101
        assert city_ids(db) == first_import
        assert {name: first_import[name] for name in original} == original
        assert db.get(City, original["Lahore"]).waqi_station_id == "11765"
        assert db.scalar(select(FavoriteCity.city_id)) == original["Lahore"]
        assert {"Baffa", "Mansehra", "Vehari"} <= first_import.keys()
        assert {"Vihari", "Mohmand Agency", "Kamra"}.isdisjoint(first_import)
