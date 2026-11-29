from typing import List, Optional
from datetime import datetime, timezone
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session
from app.db.session import get_db
from app.models.entities import Requisition, Region, User, UserRole, RequisitionStatus
from app.schemas.schemas import RequisitionCreate, RequisitionReview, RequisitionResponse
from app.api.deps import get_current_user, require_roles

router = APIRouter(prefix="/requisitions", tags=["Officer Requisitions"])

@router.post("", response_model=RequisitionResponse, status_code=status.HTTP_201_CREATED)
def submit_requisition(
    req_in: RequisitionCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles([UserRole.REGIONAL_OFFICER.value, UserRole.SUPER_ADMIN.value]))
):
    """
    CRUD C-13: Officer submits resource request
    """
    region = db.query(Region).filter(Region.id == req_in.region_id).first()
    if not region:
        raise HTTPException(status_code=404, detail="Region not found")

    new_req = Requisition(
        officer_id=current_user.id,
        region_id=req_in.region_id,
        resource_type=req_in.resource_type,
        quantity=req_in.quantity,
        justification=req_in.justification,
        status=RequisitionStatus.PENDING.value
    )
    db.add(new_req)
    db.commit()
    db.refresh(new_req)

    return RequisitionResponse(
        id=new_req.id,
        officer_id=new_req.officer_id,
        officer_name=current_user.full_name,
        region_id=new_req.region_id,
        region_name=region.name,
        resource_type=new_req.resource_type,
        quantity=new_req.quantity,
        justification=new_req.justification,
        status=new_req.status,
        admin_remarks=new_req.admin_remarks,
        reviewed_by=new_req.reviewed_by,
        created_at=new_req.created_at,
        updated_at=new_req.updated_at
    )

@router.get("", response_model=List[RequisitionResponse])
def list_requisitions(
    region_id: Optional[int] = None,
    status_filter: Optional[str] = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    """
    List requisitions:
    - Regional Officer sees requisitions for their region or submitted by themselves
    - Provincial / Super Admin sees all requisitions
    """
    query = db.query(Requisition)

    if current_user.role == UserRole.REGIONAL_OFFICER.value:
        if current_user.region_id:
            query = query.filter(Requisition.region_id == current_user.region_id)
        else:
            query = query.filter(Requisition.officer_id == current_user.id)
    elif current_user.role == UserRole.CITIZEN.value:
        raise HTTPException(status_code=403, detail="Citizens do not have access to administrative requisitions")

    if region_id:
        query = query.filter(Requisition.region_id == region_id)
    if status_filter:
        query = query.filter(Requisition.status == status_filter)

    requisitions = query.order_by(Requisition.created_at.desc()).all()
    results = []
    for r in requisitions:
        results.append(RequisitionResponse(
            id=r.id,
            officer_id=r.officer_id,
            officer_name=r.officer.full_name if r.officer else "Officer",
            region_id=r.region_id,
            region_name=r.region.name if r.region else "Region",
            resource_type=r.resource_type,
            quantity=r.quantity,
            justification=r.justification,
            status=r.status,
            admin_remarks=r.admin_remarks,
            reviewed_by=r.reviewed_by,
            created_at=r.created_at,
            updated_at=r.updated_at
        ))
    return results

@router.put("/{requisition_id}/review", response_model=RequisitionResponse)
def review_requisition(
    requisition_id: int,
    review_in: RequisitionReview,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles([UserRole.SUPER_ADMIN.value, UserRole.PROVINCIAL_ADMIN.value]))
):
    """
    CRUD C-14: Super Admin / Provincial Admin approves or denies resource requisition
    """
    req = db.query(Requisition).filter(Requisition.id == requisition_id).first()
    if not req:
        raise HTTPException(status_code=404, detail="Requisition not found")

    status_val = review_in.status.capitalize()
    if status_val not in [RequisitionStatus.APPROVED.value, RequisitionStatus.DENIED.value]:
        raise HTTPException(status_code=400, detail="Status must be 'Approved' or 'Denied'")

    req.status = status_val
    req.admin_remarks = review_in.admin_remarks
    req.reviewed_by = current_user.id
    req.updated_at = datetime.now(timezone.utc)

    db.commit()
    db.refresh(req)

    return RequisitionResponse(
        id=req.id,
        officer_id=req.officer_id,
        officer_name=req.officer.full_name if req.officer else "Officer",
        region_id=req.region_id,
        region_name=req.region.name if req.region else "Region",
        resource_type=req.resource_type,
        quantity=req.quantity,
        justification=req.justification,
        status=req.status,
        admin_remarks=req.admin_remarks,
        reviewed_by=req.reviewed_by,
        created_at=req.created_at,
        updated_at=req.updated_at
    )
