from typing import List, Optional
from datetime import datetime, timezone
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session
from app.db.session import get_db
from app.models.entities import Incident, City, User, UserRole, IncidentStatus
from app.schemas.schemas import IncidentCreate, IncidentUpdateStatus, IncidentResponse
from app.api.deps import get_current_user, require_roles

router = APIRouter(prefix="/incidents", tags=["Smog Incidents"])

@router.post("", response_model=IncidentResponse, status_code=status.HTTP_201_CREATED)
def report_incident(
    inc_in: IncidentCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    """
    CRUD C-10: Submit smoke/smog incident (Citizen or Officer)
    """
    city = db.query(City).filter(City.id == inc_in.city_id).first()
    if not city:
        raise HTTPException(status_code=404, detail="City not found")

    incident = Incident(
        reporter_id=current_user.id,
        city_id=inc_in.city_id,
        title=inc_in.title,
        description=inc_in.description,
        latitude=inc_in.latitude or city.latitude,
        longitude=inc_in.longitude or city.longitude,
        incident_type=inc_in.incident_type or "smoke",
        status=IncidentStatus.PENDING.value
    )
    db.add(incident)
    db.commit()
    db.refresh(incident)

    return IncidentResponse(
        id=incident.id,
        reporter_id=incident.reporter_id,
        city_id=incident.city_id,
        city_name=city.name,
        title=incident.title,
        description=incident.description,
        latitude=incident.latitude,
        longitude=incident.longitude,
        incident_type=incident.incident_type,
        status=incident.status,
        officer_id=incident.officer_id,
        officer_notes=incident.officer_notes,
        created_at=incident.created_at,
        updated_at=incident.updated_at
    )

@router.get("", response_model=List[IncidentResponse])
def list_incidents(
    status_filter: Optional[str] = None,
    city_id: Optional[int] = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    """
    CRUD C-11: See incident list.
    - Citizen sees their own reported incidents.
    - Regional Officer sees incidents within their region.
    - Provincial / Super Admin sees all incidents.
    """
    query = db.query(Incident)

    if current_user.role == UserRole.CITIZEN.value:
        query = query.filter(Incident.reporter_id == current_user.id)
    elif current_user.role == UserRole.REGIONAL_OFFICER.value and current_user.region_id:
        query = query.join(City).filter(City.region_id == current_user.region_id)

    if status_filter:
        query = query.filter(Incident.status == status_filter)
    if city_id:
        query = query.filter(Incident.city_id == city_id)

    incidents = query.order_by(Incident.created_at.desc()).all()
    results = []
    for inc in incidents:
        results.append(IncidentResponse(
            id=inc.id,
            reporter_id=inc.reporter_id,
            city_id=inc.city_id,
            city_name=inc.city.name if inc.city else "Unknown",
            title=inc.title,
            description=inc.description,
            latitude=inc.latitude,
            longitude=inc.longitude,
            incident_type=inc.incident_type,
            status=inc.status,
            officer_id=inc.officer_id,
            officer_notes=inc.officer_notes,
            created_at=inc.created_at,
            updated_at=inc.updated_at
        ))
    return results

@router.put("/{incident_id}/status", response_model=IncidentResponse)
def update_incident_status(
    incident_id: int,
    status_update: IncidentUpdateStatus,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles([
        UserRole.REGIONAL_OFFICER.value,
        UserRole.PROVINCIAL_ADMIN.value,
        UserRole.SUPER_ADMIN.value
    ]))
):
    """
    CRUD C-12: Update investigation status (Officers/Admins)
    """
    incident = db.query(Incident).filter(Incident.id == incident_id).first()
    if not incident:
        raise HTTPException(status_code=404, detail="Incident not found")

    # Scope check for regional officer
    if current_user.role == UserRole.REGIONAL_OFFICER.value and current_user.region_id:
        if incident.city and incident.city.region_id != current_user.region_id:
            raise HTTPException(status_code=403, detail="Cross-region update forbidden")

    incident.status = status_update.status
    if status_update.officer_notes is not None:
        incident.officer_notes = status_update.officer_notes
    incident.officer_id = current_user.id
    incident.updated_at = datetime.now(timezone.utc)

    db.commit()
    db.refresh(incident)

    return IncidentResponse(
        id=incident.id,
        reporter_id=incident.reporter_id,
        city_id=incident.city_id,
        city_name=incident.city.name if incident.city else "Unknown",
        title=incident.title,
        description=incident.description,
        latitude=incident.latitude,
        longitude=incident.longitude,
        incident_type=incident.incident_type,
        status=incident.status,
        officer_id=incident.officer_id,
        officer_notes=incident.officer_notes,
        created_at=incident.created_at,
        updated_at=incident.updated_at
    )
