from datetime import datetime, timezone
from os import getenv
from typing import Annotated, Literal

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, field_validator, ConfigDict, Field, StringConstraints
from sqlalchemy import func, select, update

from app.input_validation import BodyId, RecordId, meaningful_text
from app.api_auth import CurrentUser, Database, Profile, require_role
from app.api_monitoring import city_scope, scoped_city
from app.aqi_provider_data import CURRENT_MAX_AGE, HAWANAMA_SOURCE
from app.geography_scope import region_scope
from app.models import AQIReading, Advisory, AuditEvent, City, Feedback, IncidentReport, Province, Region, ResourceRequest, RoleApplication, User

router = APIRouter(tags=["Workflows"])
PageSize = Annotated[int, Query(ge=1, le=100)]
BeforeID = Annotated[int | None, Query(gt=0, le=2_147_483_647, description="Return items with IDs below this cursor.")]
Text = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=4000)]
IncidentStatus = Literal["pending", "investigating", "resolved"]
RequisitionStatus = Literal["pending", "approved", "denied"]


class IncidentFields(BaseModel):
    model_config = ConfigDict(extra="forbid")
    city_id: BodyId
    description: Text
    latitude: float = Field(strict=True, ge=-90, le=90)
    longitude: float = Field(strict=True, ge=-180, le=180)


class IncidentCreate(IncidentFields):
    @field_validator("description")
    @classmethod
    def validate_text(cls, value):
        return meaningful_text(value.strip())


class IncidentView(IncidentFields):
    model_config = ConfigDict(from_attributes=True)
    latitude: float | None
    longitude: float | None
    id: int
    status: IncidentStatus
    created_at: datetime
    updated_at: datetime | None


class IncidentTransition(BaseModel):
    model_config = ConfigDict(extra="forbid")
    status: Literal["investigating", "resolved"]


def regional_access(user: User):
    try:
        return region_scope(user)
    except PermissionError:
        raise HTTPException(403, "This account has no geographic scope") from None


@router.post("/incidents", status_code=201, response_model=IncidentView)
def submit_incident(data: IncidentCreate, db: Database, user: CurrentUser):
    require_role(user, "citizen")
    scoped_city(db, user, data.city_id)
    incident = IncidentReport(**data.model_dump(), reporter_id=user.id, status="pending")
    db.add(incident)
    db.commit()
    db.refresh(incident)
    return incident


def incident_query(user: User):
    require_role(user, "citizen", "regional_officer", "provincial_admin", "super_admin")
    query = select(IncidentReport)
    if user.role == "citizen":
        return query.where(IncidentReport.reporter_id == user.id)
    return query.where(IncidentReport.city_id.in_(city_scope(user).with_only_columns(City.id)))


@router.get("/incidents", response_model=list[IncidentView])
def list_incidents(
    db: Database, user: CurrentUser, limit: PageSize = 50,
    status: IncidentStatus | None = None, before_id: BeforeID = None, region_id: RecordId | None = None,
):
    query = incident_query(user)
    if region_id is not None:
        query = query.where(IncidentReport.city_id.in_(select(City.id).where(City.region_id == region_id)))
    if status is not None:
        query = query.where(IncidentReport.status == status)
    if before_id is not None:
        query = query.where(IncidentReport.id < before_id)
    return db.scalars(query.order_by(IncidentReport.id.desc()).limit(limit)).all()


@router.get("/incidents/summary")
def incident_summary(db: Database, user: CurrentUser):
    require_role(user, "provincial_admin", "super_admin")
    rows = db.execute(
        select(City.region_id, IncidentReport.status, func.count(IncidentReport.id))
        .join(IncidentReport, IncidentReport.city_id == City.id)
        .where(City.id.in_(city_scope(user).with_only_columns(City.id)))
        .group_by(City.region_id, IncidentReport.status)
        .order_by(City.region_id, IncidentReport.status)
    )
    return [{"region_id": region, "status": status, "count": count} for region, status, count in rows]


@router.get("/incidents/{incident_id}", response_model=IncidentView)
def get_incident(incident_id: RecordId, db: Database, user: CurrentUser):
    incident = db.scalar(incident_query(user).where(IncidentReport.id == incident_id))
    if incident is None:
        raise HTTPException(404, "Incident not found")
    return incident


@router.patch("/incidents/{incident_id}/status", response_model=IncidentView)
def change_incident_status(incident_id: RecordId, data: IncidentTransition, db: Database, user: CurrentUser):
    require_role(user, "regional_officer")
    incident = db.scalar(incident_query(user).where(IncidentReport.id == incident_id))
    if incident is None:
        raise HTTPException(404, "Incident not found")
    previous = {"investigating": "pending", "resolved": "investigating"}[data.status]
    result = db.execute(update(IncidentReport).where(
        IncidentReport.id == incident_id, IncidentReport.status == previous,
    ).values(status=data.status, updated_at=datetime.now(timezone.utc), updated_by=user.id))
    if result.rowcount != 1:
        db.rollback()
        raise HTTPException(409, "Incident is no longer in the required status")
    db.add(AuditEvent(actor_id=user.id, action="incident.status", target_id=incident_id,
                      change={"from": previous, "to": data.status}))
    db.commit()
    db.refresh(incident)
    return incident


class RequisitionFields(BaseModel):
    model_config = ConfigDict(extra="forbid")
    resource_type: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=150)]
    quantity: int = Field(strict=True, gt=0, le=2_147_483_647)
    justification: Text


class RequisitionCreate(RequisitionFields):
    @field_validator("resource_type", "justification")
    @classmethod
    def validate_text(cls, value):
        return meaningful_text(value.strip())


class RequisitionView(RequisitionFields):
    model_config = ConfigDict(from_attributes=True)
    id: int
    region_id: BodyId
    status: RequisitionStatus
    admin_remark: str | None
    reviewed_at: datetime | None
    reviewed_by: int | None
    created_at: datetime


class RequisitionDecision(BaseModel):
    model_config = ConfigDict(extra="forbid")
    status: Literal["approved", "denied"]
    reason: Text

    @field_validator("reason")
    @classmethod
    def validate_text(cls, value):
        return meaningful_text(value.strip())


@router.post("/requisitions", status_code=201, response_model=RequisitionView)
def submit_requisition(data: RequisitionCreate, db: Database, user: CurrentUser):
    require_role(user, "regional_officer")
    region_id = db.scalar(select(Region.id).where(regional_access(user)))
    if region_id is None:
        raise HTTPException(403, "Officer requires a valid assigned region")
    item = ResourceRequest(**data.model_dump(), officer_id=user.id, region_id=region_id)
    db.add(item)
    db.commit()
    db.refresh(item)
    return item


def requisition_query(user: User):
    require_role(user, "regional_officer", "provincial_admin", "super_admin")
    return select(ResourceRequest).join(Region, Region.id == ResourceRequest.region_id).where(
        regional_access(user)
    )


@router.get("/requisitions", response_model=list[RequisitionView])
def list_requisitions(
    db: Database, user: CurrentUser, limit: PageSize = 50,
    status: RequisitionStatus | None = None, before_id: BeforeID = None,
):
    query = requisition_query(user)
    if status is not None:
        query = query.where(ResourceRequest.status == status)
    if before_id is not None:
        query = query.where(ResourceRequest.id < before_id)
    return db.scalars(query.order_by(ResourceRequest.id.desc()).limit(limit)).all()


@router.get("/requisitions/{request_id}", response_model=RequisitionView)
def get_requisition(request_id: RecordId, db: Database, user: CurrentUser):
    item = db.scalar(requisition_query(user).where(ResourceRequest.id == request_id))
    if item is None:
        raise HTTPException(404, "Request not found")
    return item


@router.patch("/requisitions/{request_id}/decision", response_model=RequisitionView)
def review_request(request_id: RecordId, data: RequisitionDecision, db: Database, user: CurrentUser):
    require_role(user, "provincial_admin", "super_admin")
    item = db.scalar(requisition_query(user).where(ResourceRequest.id == request_id))
    if item is None:
        raise HTTPException(404, "Request not found")
    result = db.execute(update(ResourceRequest).where(
        ResourceRequest.id == request_id, ResourceRequest.status == "pending"
    ).values(
        status=data.status, admin_remark=data.reason,
        reviewed_at=datetime.now(timezone.utc), reviewed_by=user.id,
    ))
    if result.rowcount != 1:
        db.rollback()
        raise HTTPException(409, "Request was already decided")
    db.add(AuditEvent(actor_id=user.id, action="requisition.decision", target_id=request_id,
                      change={"from": "pending", "to": data.status}))
    db.commit()
    db.refresh(item)
    return item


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


class RoleApplicationCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    requested_role: Literal["regional_officer", "provincial_admin"]
    province_id: BodyId | None = None
    region_id: BodyId | None = None
    reason: Text

    @field_validator("reason")
    @classmethod
    def validate_text(cls, value):
        return meaningful_text(value.strip())


class RoleApplicationView(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    user_id: int
    user_name: str
    user_email: str
    requested_role: Literal["regional_officer", "provincial_admin"]
    province_id: int | None
    region_id: int | None
    reason: str
    status: RequisitionStatus
    admin_remark: str | None
    reviewed_by: int | None
    reviewed_at: datetime | None
    created_at: datetime


class RoleApplicationDecision(BaseModel):
    model_config = ConfigDict(extra="forbid")
    status: Literal["approved", "denied"]
    reason: Text

    @field_validator("reason")
    @classmethod
    def validate_text(cls, value):
        return meaningful_text(value.strip())


def serialize_role_application(app: RoleApplication, applicant: User) -> RoleApplicationView:
    return RoleApplicationView(
        id=app.id,
        user_id=app.user_id,
        user_name=applicant.name,
        user_email=applicant.email,
        requested_role=app.requested_role,
        province_id=app.province_id,
        region_id=app.region_id,
        reason=app.reason,
        status=app.status,
        admin_remark=app.admin_remark,
        reviewed_by=app.reviewed_by,
        reviewed_at=app.reviewed_at,
        created_at=app.created_at,
    )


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


@router.post("/role-applications", status_code=201, response_model=RoleApplicationView)
def create_role_application(data: RoleApplicationCreate, db: Database, user: CurrentUser):
    require_role(user, "citizen")
    if data.requested_role == "regional_officer":
        city_region = db.get(Region, data.region_id) if data.region_id is not None else None
        if city_region is None or (data.province_id is not None and data.province_id != city_region.province_id):
            raise HTTPException(422, "An officer application requires a valid region in the specified province")
        province_id, region_id = city_region.province_id, city_region.id
    else:
        if data.region_id is not None or data.province_id is None or db.get(Province, data.province_id) is None:
            raise HTTPException(422, "A provincial admin application requires one valid province")
        province_id, region_id = data.province_id, None

    existing = db.scalar(select(RoleApplication).where(
        RoleApplication.user_id == user.id, RoleApplication.status == "pending",
    ))
    if existing is not None:
        raise HTTPException(409, "You already have a pending role application")

    app = RoleApplication(
        user_id=user.id,
        requested_role=data.requested_role,
        province_id=province_id,
        region_id=region_id,
        reason=data.reason,
        status="pending",
    )
    db.add(app)
    db.flush()
    db.add(AuditEvent(actor_id=user.id, action="role_application.create", target_id=app.id, change={
        "requested_role": data.requested_role, "province_id": province_id, "region_id": region_id,
    }))
    db.commit()
    db.refresh(app)
    return serialize_role_application(app, user)


@router.get("/role-applications", response_model=list[RoleApplicationView])
def list_role_applications(
    db: Database, user: CurrentUser, limit: PageSize = 50, status: RequisitionStatus | None = None,
):
    require_role(user, "citizen", "super_admin")
    query = select(RoleApplication, User).join(User, RoleApplication.user_id == User.id)
    if user.role == "citizen":
        query = query.where(RoleApplication.user_id == user.id)
    if status is not None:
        query = query.where(RoleApplication.status == status)
    rows = db.execute(query.order_by(RoleApplication.id.desc()).limit(limit)).all()
    return [serialize_role_application(app, applicant) for app, applicant in rows]


@router.patch("/role-applications/{application_id}/decision", response_model=RoleApplicationView)
def decide_role_application(
    application_id: RecordId, data: RoleApplicationDecision, db: Database, user: CurrentUser,
):
    require_role(user, "super_admin")
    app = db.scalar(select(RoleApplication).where(RoleApplication.id == application_id).with_for_update())
    if app is None:
        raise HTTPException(404, "Role application not found")
    applicant = db.scalar(select(User).where(User.id == app.user_id).with_for_update())
    if applicant is None:
        raise HTTPException(404, "Applicant account not found")
    if applicant.role == "super_admin":
        raise HTTPException(403, "Super Admin membership is managed by the deployment operator")

    now_utc = datetime.now(timezone.utc)
    result = db.execute(update(RoleApplication).where(
        RoleApplication.id == application_id, RoleApplication.status == "pending",
    ).values(
        status=data.status, admin_remark=data.reason, reviewed_by=user.id, reviewed_at=now_utc,
    ))
    if result.rowcount != 1:
        db.rollback()
        raise HTTPException(409, "Role application has already been decided")

    before = {"role": applicant.role, "province_id": applicant.province_id, "region_id": applicant.region_id}
    if data.status == "approved":
        applicant.role = app.requested_role
        applicant.province_id = app.province_id
        applicant.region_id = app.region_id
    db.add(AuditEvent(actor_id=user.id, action="role_application.decision", target_id=app.id, change={
        "status": data.status,
        "from": before,
        "to": {
            "role": applicant.role,
            "province_id": applicant.province_id,
            "region_id": applicant.region_id,
        },
    }))
    db.commit()
    db.refresh(app)
    db.refresh(applicant)
    return serialize_role_application(app, applicant)
