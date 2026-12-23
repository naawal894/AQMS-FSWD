from uuid import uuid4

import pytest
from sqlalchemy import select


POSTGRES_TEST_MODULES = {
    "test_aqi_queries.py",
    "test_aqi_response_handler.py",
    "test_cache_fallback.py",
    "test_geography_scope.py",
    "test_postgresql_constraints.py",
    "test_postgresql_crud.py",
    "test_postgresql_forecast.py",
    "test_waqi_storage.py",
}


@pytest.fixture(autouse=True)
def protect_postgres_test_database(request, monkeypatch):
    if request.node.path.name not in POSTGRES_TEST_MODULES:
        yield
        return
    from app.database import SessionLocal, engine

    if engine.dialect.name != "postgresql":
        pytest.skip("PostgreSQL integration test requires a dedicated test database")
    if engine.url.database not in {"aqms_ci", "aqms_integration_test"}:
        pytest.fail("Refusing to run PostgreSQL tests outside a dedicated AQMS test database")
    with engine.connect() as connection:
        transaction = connection.begin()
        monkeypatch.setitem(SessionLocal.kw, "bind", connection)
        monkeypatch.setitem(SessionLocal.kw, "join_transaction_mode", "create_savepoint")
        try:
            yield
        finally:
            if transaction.is_active:
                transaction.rollback()


@pytest.fixture
def isolated_test_city(protect_postgres_test_database):
    from app.database import SessionLocal
    from app.models import City, Region

    with SessionLocal() as db:
        region_id = db.scalar(select(Region.id).order_by(Region.id).limit(1))
        assert region_id is not None, "Run the AQMS geography seed before PostgreSQL tests"
        name = "AQMS Test " + uuid4().hex
        db.add(City(name=name, region_id=region_id))
        db.commit()
    return name
