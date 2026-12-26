from contextlib import asynccontextmanager
from os import getenv
from time import perf_counter

from starlette.concurrency import run_in_threadpool

from alembic.config import Config
from alembic.script import ScriptDirectory
from fastapi import FastAPI, HTTPException
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError

from app import operations, api_alerts, api_auth, api_monitoring, api_workflows
from app.api_auth import Database
from app.config import PROJECT_ROOT


@asynccontextmanager
async def lifespan(_app: FastAPI):
    api_auth.signing_key()
    yield


app = FastAPI(title="AQMS", lifespan=lifespan)


@app.middleware("http")
async def measure_requests(request, call_next):
    if not request.url.path.startswith("/api/"):
        return await call_next(request)
    start = perf_counter()
    response = None
    try:
        response = await call_next(request)
        response.headers["Cache-Control"] = "private, no-store"
        return response
    finally:
        await run_in_threadpool(operations.record, (perf_counter() - start) * 1000,
                                response.status_code if response else 500,
                                response.headers.get("X-AQMS-Cache") if response else None)


@app.exception_handler(RequestValidationError)
async def invalid_request(_request, exc):
    # Never return submitted passwords, codes, or complete request bodies.
    errors = [{"loc": err["loc"], "type": err["type"], "msg": err["msg"]}
              for err in exc.errors()]
    return JSONResponse(status_code=422, content={"detail": errors})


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
