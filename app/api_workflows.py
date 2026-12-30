from datetime import datetime, timezone
from os import getenv
from typing import Literal

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, field_validator, ConfigDict, Field
from sqlalchemy import func, select

from app.input_validation import BodyId, RecordId, meaningful_text
from app.api_auth import CurrentUser, Database, Profile, require_role
from app.api_monitoring import scoped_city
from app.aqi_provider_data import CURRENT_MAX_AGE, HAWANAMA_SOURCE
from app.models import AQIReading, Advisory, AuditEvent, Feedback, IncidentReport, Province, Region, User

from app.api_incidents import IncidentCreate, router as incidents_router
from app.api_requisitions import RequisitionCreate, router as requisitions_router
from app.api_role_applications import router as role_applications_router
from app.api_workflow_fields import PageSize, regional_access

router = APIRouter(tags=["Workflows"])
router.include_router(incidents_router)
router.include_router(requisitions_router)


class FeedbackCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    region_id: BodyId
    rating: int = Field(strict=True, ge=1, le=5)
    comment: str = Field(default="", max_length=4000)

    @field_validator("comment")
    @classmethod
    def validate_text(cls, value):
        if not value.strip():
            return ""
        return meaningful_text(value.strip())


class RoleAssignment(BaseModel):
    model_config = ConfigDict(extra="forbid")
    role: Literal["citizen", "regional_officer", "provincial_admin"]
    province_id: BodyId | None = None
    region_id: BodyId | None = None


class AdvisoryRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    city_id: BodyId


def advisory_threshold() -> float:
    raw = getenv("AQMS_ADVISORY_MIN_AQI", "").strip()
    if not raw:
        return 300.0
    try:
        value = float(raw)
    except ValueError:
        raise RuntimeError("AQMS_ADVISORY_MIN_AQI must be a finite number between 0 and 500") from None
    if not (0.0 <= value <= 500.0):
        raise RuntimeError("AQMS_ADVISORY_MIN_AQI must be between 0 and 500")
    return value


@router.get("/advisories/config")
def get_advisory_config(user: CurrentUser):
    require_role(user, "regional_officer")
    return {
        "min_aqi": advisory_threshold(),
        "freshness_hours": int(CURRENT_MAX_AGE.total_seconds() / 3600),
        "generator": "rules-v1",
    }


@router.post("/advisories/generate", status_code=201)
def draft_advisory(data: AdvisoryRequest, db: Database, user: CurrentUser):
    require_role(user, "regional_officer")
    city = scoped_city(db, user, data.city_id)
    now = datetime.now(timezone.utc)
    threshold = advisory_threshold()
    reading = db.scalar(select(AQIReading).where(
        AQIReading.city_id == city.id,
        AQIReading.source == HAWANAMA_SOURCE,
        AQIReading.station_id.is_(None),
        AQIReading.recorded_at.between(now - CURRENT_MAX_AGE, now),
    ).order_by(AQIReading.recorded_at.desc()).limit(1))
    if reading is None:
        raise HTTPException(409, "A recent PAQI Hawanama city-average observation is required")
    if reading.aqi < threshold:
        raise HTTPException(
            409,
            f"The latest observation (AQI {reading.aqi:g}) is below the advisory threshold (AQI {threshold:g})",
        )
    count = db.scalar(select(func.count(IncidentReport.id)).where(
        IncidentReport.city_id == city.id, IncidentReport.status.in_(["pending", "investigating"])
    ))
    items = [
        f"Confirm the PAQI Hawanama city-average AQI of {reading.aqi:g} for {city.name} and check nearby station coverage.",
        f"Review the {count} pending or investigating reports for the city and validate any clusters before escalating."
        if count else "Check other verified local reports; no open citizen reports are recorded for this city.",
        "Record the evidence, identify the responsible local office, and submit any resource request through the review queue.",
    ]
    draft = Advisory(
        region_id=city.region_id, created_by=user.id, aqi=reading.aqi,
        generator_type="rules-v1", content="\n".join(items),
    )
    db.add(draft)
    db.commit()
    db.refresh(draft)
    return {"id": draft.id, "generator": draft.generator_type, "city_id": city.id,
            "observed_at": reading.recorded_at, "aqi": reading.aqi, "checklist": items,
            "review_required": True}


@router.get("/admin/users", response_model=list[Profile])
def user_list(db: Database, user: CurrentUser, limit: PageSize = 50, offset: int = Query(0, ge=0, le=2_147_483_647)):
    require_role(user, "super_admin")
    return db.scalars(select(User).order_by(User.id).offset(offset).limit(limit)).all()


@router.get("/regions")
def regions(db: Database, user: CurrentUser):
    query = select(Region.id, Region.name, Region.province_id).where(regional_access(user))
    return [dict(row._mapping) for row in db.execute(query.order_by(Region.name))]


@router.get("/provinces")
def scoped_provinces(db: Database, user: CurrentUser):
    access = regional_access(user)
    if user.role in {"citizen", "super_admin"}:
        query = select(Province.id, Province.name)
    else:
        query = select(Province.id, Province.name).where(
            Province.id.in_(select(Region.province_id).where(access))
        )
    return [dict(row._mapping) for row in db.execute(query.order_by(Province.name))]


@router.get("/admin/provinces")
def provinces(db: Database, user: CurrentUser):
    require_role(user, "super_admin")
    return [dict(row._mapping) for row in db.execute(select(Province.id, Province.name).order_by(Province.name))]


@router.patch("/admin/users/{user_id}/role", response_model=Profile)
def assign_role(user_id: RecordId, data: RoleAssignment, db: Database, user: CurrentUser):
    require_role(user, "super_admin")
    target = db.scalar(select(User).where(User.id == user_id).with_for_update())
    if target is None:
        raise HTTPException(404, "User not found")
    if target.role == "super_admin":
        raise HTTPException(403, "Super Admin membership is managed by the deployment operator")
    city_region = db.get(Region, data.region_id) if data.region_id is not None else None
    if data.role == "regional_officer":
        if city_region is None or (data.province_id is not None and data.province_id != city_region.province_id):
            raise HTTPException(422, "An officer requires a valid region in the specified province")
        province_id, region_id = city_region.province_id, city_region.id
    elif data.role == "provincial_admin":
        if data.region_id is not None or data.province_id is None or db.get(Province, data.province_id) is None:
            raise HTTPException(422, "A provincial admin requires one valid province")
        province_id, region_id = data.province_id, None
    else:
        if data.region_id is not None or data.province_id is not None:
            raise HTTPException(422, "Citizen accounts have no administrative scope")
        province_id, region_id = None, None
    before = {"role": target.role, "province_id": target.province_id, "region_id": target.region_id}
    target.role = data.role
    target.province_id = province_id
    target.region_id = region_id
    db.add(AuditEvent(actor_id=user.id, action="user.role", target_id=target.id, change={
        "from": before, "to": {"role": data.role, "province_id": province_id, "region_id": region_id}
    }))
    db.commit()
    db.refresh(target)
    return target


@router.post("/feedback", status_code=201)
def submit_feedback(data: FeedbackCreate, db: Database, user: CurrentUser) -> dict[str, int]:
    require_role(user, "citizen")
    if db.get(Region, data.region_id) is None:
        raise HTTPException(404, "Region not found")
    item = Feedback(**data.model_dump(), user_id=user.id)
    db.add(item)
    db.commit()
    return {"id": item.id}


@router.get("/feedback/summary")
def feedback_summary(db: Database, user: CurrentUser):
    require_role(user, "super_admin")
    rows = db.execute(select(
        Feedback.region_id, func.count(Feedback.id), func.avg(Feedback.rating)
    ).group_by(Feedback.region_id).order_by(Feedback.region_id))
    return [{"region_id": region, "count": count, "average_rating": float(avg)}
            for region, count, avg in rows]


router.include_router(role_applications_router)
