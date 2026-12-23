
import os
import pytest

from sqlalchemy import create_engine
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.database import Base
from app import models
from app.models import Province, Region, City


@pytest.fixture
def db():
    url = os.environ["DATABASE_URL"]
    engine = create_engine(url)

    assert engine.dialect.name == "postgresql"
    Base.metadata.create_all(engine)

    connection = engine.connect()
    transaction = connection.begin()
    session = Session(bind=connection)

    try:
        yield session
    finally:
        session.close()
        if transaction.is_active:
            transaction.rollback()
        connection.close()
        engine.dispose()


def test_valid_geographic_relationship(db):
    province = Province(name="Test Punjab")
    db.add(province)
    db.flush()

    region = Region(
        name="Test Lahore Region",
        province_id=province.id
    )
    db.add(region)
    db.flush()

    city = City(
        name="Test Lahore City",
        region_id=region.id
    )
    db.add(city)
    db.flush()

    assert city.region_id == region.id
    assert region.province_id == province.id


def test_foreign_key_constraint(db):
    with pytest.raises(IntegrityError):
        db.add(City(
            name="Invalid City",
            region_id=999999999
        ))
        db.flush()


def test_unique_province_constraint(db):
    db.add(Province(name="Unique Test Province"))
    db.flush()

    with pytest.raises(IntegrityError):
        db.add(Province(name="Unique Test Province"))
        db.flush()
