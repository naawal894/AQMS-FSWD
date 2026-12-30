from datetime import datetime, timezone
from typing import Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, field_validator, ConfigDict, Field
from sqlalchemy import func, select, update

from app.input_validation import BodyId, RecordId, meaningful_text
from app.api_auth import CurrentUser, Database, require_role
from app.api_monitoring import city_scope, scoped_city
from app.models import AuditEvent, City, IncidentReport, User

from app.api_workflow_fields import BeforeID, PageSize, Text

router = APIRouter()

IncidentStatus = Literal["pending", "investigating", "resolved"]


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
