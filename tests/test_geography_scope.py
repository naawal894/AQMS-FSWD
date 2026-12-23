
import uuid
import pytest
from sqlalchemy.exc import IntegrityError

from app.database import SessionLocal, engine
from app.models import Province, Region, City, User
from app.geography_scope import get_accessible_cities


@pytest.fixture
def db():
    assert engine.dialect.name == "postgresql"

    session = SessionLocal()

    try:
        yield session
    finally:
        session.rollback()
        session.close()


def make_user(db, role, province_id=None,
              region_id=None, active=True):

    user = User(
        name="Geography Test User",
        email=f"geo-{uuid.uuid4().hex}@example.com",
        password_hash="test-only-hash",
        role=role,
        province_id=province_id,
        region_id=region_id,
        is_active=active
    )

    db.add(user)
    db.flush()

    return user.id


# Test 1: Regional officer
def test_regional_officer(db):

    region = db.query(Region).filter_by(
        name="Rawalpindi Division"
    ).one()

    user_id = make_user(
        db,
        "regional_officer",
        region_id=region.id
    )

    cities = get_accessible_cities(db, user_id)
    names = {city["name"] for city in cities}

    assert names == {"Rawalpindi", "Attock"}
    assert all(
        city["region_id"] == region.id
        for city in cities
    )


# Test 2: Provincial admin
def test_provincial_admin(db):

    province = db.query(Province).filter_by(
        name="Punjab"
    ).one()

    user_id = make_user(
        db,
        "provincial_admin",
        province_id=province.id
    )

    cities = get_accessible_cities(db, user_id)
    names = {city["name"] for city in cities}

    assert names == {
        "Lahore",
        "Rawalpindi",
        "Attock",
        "Faisalabad"
    }


# Test 3: Citizen and Super Admin
def test_public_and_admin_access(db):

    all_names = {
        city.name for city in db.query(City).all()
    }

    for role in ["citizen", "super_admin"]:

        user_id = make_user(db, role)

        cities = get_accessible_cities(
            db, user_id
        )

        names = {
            city["name"] for city in cities
        }

        assert names == all_names
        assert len(cities) == 8


# Test 4: Missing region assignment
def test_missing_region(db):
    with pytest.raises(IntegrityError, match="ck_user_role_scope"), db.begin_nested():
        make_user(db, "regional_officer")


# Test 5: Inactive account
def test_inactive_user(db):

    user_id = make_user(
        db, "citizen", active=False
    )

    with pytest.raises(
        PermissionError,
        match="Inactive account"
    ):
        get_accessible_cities(db, user_id)


# Test 6: Invalid role and unknown user
def test_invalid_access(db):
    with pytest.raises(IntegrityError, match="ck_user_role_scope"), db.begin_nested():
        make_user(db, "unknown_role")

    with pytest.raises(
        ValueError,
        match="User not found"
    ):
        get_accessible_cities(db, -1)


# Test 7: Conflicting geographic assignments
def test_conflicting_region_province(db):

    punjab = db.query(Province).filter_by(
        name="Punjab"
    ).one()

    sindh = db.query(Province).filter_by(
        name="Sindh"
    ).one()

    rawalpindi = db.query(Region).filter_by(
        name="Rawalpindi Division",
        province_id=punjab.id
    ).one()

    with pytest.raises(IntegrityError, match="fk_user_region_province"), db.begin_nested():
        make_user(
            db,
            "regional_officer",
            province_id=sindh.id,
            region_id=rawalpindi.id,
        )
