
import uuid
import pytest

from app.database import SessionLocal, engine
from app.models import City, FavoriteCity
from app.crud import (
    create_user,
    get_user,
    get_user_by_email,
    add_favorite,
    get_favorites,
    remove_favorite
)


def test_postgresql_user_and_favorites_crud():

    # Confirm we are using PostgreSQL
    assert engine.dialect.name == "postgresql"

    # Unique email for each test run
    email = f"test-{uuid.uuid4().hex}@example.com"

    # STEP 1: Create user
    with SessionLocal() as db:

        city = db.query(City).filter_by(
            name="Lahore"
        ).one()

        city_id = city.id

        user = create_user(
            db,
            name="Test Student",
            email=email.upper(),
            password_hash="test-only-hash"
        )

        user_id = user.id

        assert user.email == email
        assert user.role == "citizen"

    # STEP 2: Verify user persisted
    with SessionLocal() as db:

        saved_user = get_user(db, user_id)

        assert saved_user is not None
        assert saved_user.email == email

        found = get_user_by_email(
            db, email.upper()
        )

        assert found.id == user_id

        # Duplicate email must be rejected
        with pytest.raises(ValueError):
            create_user(
                db,
                "Duplicate Student",
                email,
                "another-test-hash"
            )

        # STEP 3: Add favorite
        add_favorite(db, user_id, city_id)

        # Adding same city again must not duplicate
        add_favorite(db, user_id, city_id)

        count = db.query(FavoriteCity).filter_by(
            user_id=user_id,
            city_id=city_id
        ).count()

        assert count == 1

    # STEP 4: Verify favorite persisted
    with SessionLocal() as db:

        favorites = get_favorites(db, user_id)

        assert len(favorites) == 1
        assert favorites[0].name == "Lahore"

        # STEP 5: Remove favorite
        removed = remove_favorite(
            db, user_id, city_id
        )

        assert removed is True

    # STEP 6: Verify deletion persisted
    with SessionLocal() as db:

        favorites = get_favorites(db, user_id)

        assert len(favorites) == 0

    print("POSTGRESQL CRUD TEST PASSED")
    print("User creation: PASS")
    print("User retrieval: PASS")
    print("Duplicate email prevention: PASS")
    print("Favorite city creation: PASS")
    print("Duplicate favorite prevention: PASS")
    print("Favorite retrieval: PASS")
    print("Favorite deletion: PASS")
