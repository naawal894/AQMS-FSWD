from contextlib import asynccontextmanager
from os import getenv

from alembic.config import Config
from alembic.script import ScriptDirectory
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError

from app import api_alerts, api_auth, api_monitoring, api_workflows
from app.api_auth import Database
from app.config import PROJECT_ROOT


@asynccontextmanager
async def lifespan(_app: FastAPI):
    api_auth.signing_key()
    yield


app = FastAPI(title="AQMS", lifespan=lifespan)
origins = [part.strip() for part in getenv("AQMS_CORS_ORIGINS", "").split(",") if part.strip()]
if "*" in origins:
    raise RuntimeError("Configure explicit frontend origins")
if origins:
    app.add_middleware(
        CORSMiddleware,
        allow_origins=origins,
        allow_methods=["GET", "POST", "PATCH", "DELETE"],
        allow_headers=["Authorization", "Content-Type"],
    )

app.include_router(api_auth.router, prefix="/api/v1")
app.include_router(api_monitoring.router, prefix="/api/v1")
app.include_router(api_workflows.router, prefix="/api/v1")
app.include_router(api_alerts.router, prefix="/api/v1")


@app.get("/health")
def health():
    return {"status": "ok"}


@app.get("/ready")
def readiness(db: Database):
    try:
        config = Config(str(PROJECT_ROOT / "alembic.ini"))
        expected = set(ScriptDirectory.from_config(config).get_heads())
        current = set(db.scalars(text("SELECT version_num FROM alembic_version")))
        if current != expected:
            raise HTTPException(503, "Database migrations pending")
    except SQLAlchemyError:
        raise HTTPException(503, "Database unavailable or migrations pending") from None
    return {"status": "ready"}
