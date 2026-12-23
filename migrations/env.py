from alembic import context

from app import models
from app.config import DATABASE_URL
from app.database import engine


options = {"target_metadata": models.Base.metadata, "compare_type": True}


def migrate_sqlite(connection):
    # Batch migrations rebuild tables. Disable foreign-key actions on this
    # connection so replacing a parent cannot cascade into existing data.
    connection.exec_driver_sql("PRAGMA foreign_keys=OFF")
    connection.commit()
    try:
        with connection.begin():
            connection.exec_driver_sql("BEGIN IMMEDIATE")
            context.configure(connection=connection, transactional_ddl=True, **options)
            with context.begin_transaction():
                context.run_migrations()
            violation = connection.exec_driver_sql("PRAGMA foreign_key_check").first()
            if violation is not None:
                raise RuntimeError(f"SQLite migration would leave invalid references in {violation[0]}")
    finally:
        connection.exec_driver_sql("PRAGMA foreign_keys=ON")
        connection.commit()


if context.is_offline_mode():
    context.configure(url=DATABASE_URL, literal_binds=True, **options)
    with context.begin_transaction():
        context.run_migrations()
else:
    with engine.connect() as connection:
        if connection.dialect.name == "sqlite":
            migrate_sqlite(connection)
        else:
            context.configure(connection=connection, **options)
            with context.begin_transaction():
                context.run_migrations()
