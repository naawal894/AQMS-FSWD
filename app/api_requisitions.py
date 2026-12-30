from datetime import datetime, timezone
from typing import Annotated, Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, field_validator, ConfigDict, Field, StringConstraints
from sqlalchemy import select, update

from app.input_validation import BodyId, RecordId, meaningful_text
from app.api_auth import CurrentUser, Database, require_role
from app.models import AuditEvent, Region, ResourceRequest, User

from app.api_workflow_fields import BeforeID, PageSize, Text, regional_access

router = APIRouter()

RequisitionStatus = Literal["pending", "approved", "denied"]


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
