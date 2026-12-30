from datetime import datetime, timezone
from typing import Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, field_validator, ConfigDict
from sqlalchemy import select, update

from app.input_validation import BodyId, RecordId, meaningful_text
from app.api_auth import CurrentUser, Database, require_role
from app.models import AuditEvent, Province, Region, RoleApplication, User

from app.api_requisitions import RequisitionStatus
from app.api_workflow_fields import PageSize, Text

router = APIRouter()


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
