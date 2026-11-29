from typing import List, Dict, Any
from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session
from sqlalchemy import func
from app.db.session import get_db
from app.models.entities import City, User, Incident, Requisition, AQIReading, IncidentStatus, RequisitionStatus
from app.schemas.schemas import SystemStatsResponse
from app.services.waqi_service import WAQIService

router = APIRouter(prefix="/dashboard", tags=["System Dashboard & Statistics"])

@router.get("/stats", response_model=SystemStatsResponse)
def get_system_stats(db: Session = Depends(get_db)):
    """
    Overview statistics for administrative portals and public overview.
    """
    total_cities = db.query(City).count()
    total_users = db.query(User).count()
    
    active_incidents = db.query(Incident).filter(
        Incident.status.in_([IncidentStatus.PENDING.value, IncidentStatus.UNDER_INVESTIGATION.value])
    ).count()
    
    resolved_incidents = db.query(Incident).filter(
        Incident.status == IncidentStatus.RESOLVED.value
    ).count()
    
    pending_requisitions = db.query(Requisition).filter(
        Requisition.status == RequisitionStatus.PENDING.value
    ).count()

    # Calculate average AQI, best and worst from latest readings
    cities = db.query(City).all()
    aqi_values = []
    worst_city, worst_aqi = None, -1
    best_city, best_aqi = None, 9999

    for city in cities:
        summary = WAQIService.fetch_live_or_cached_aqi(db, city)
        aqi = summary["aqi"]
        aqi_values.append(aqi)
        if aqi > worst_aqi:
            worst_aqi = aqi
            worst_city = city.name
        if aqi < best_aqi:
            best_aqi = aqi
            best_city = city.name

    avg_aqi = round(sum(aqi_values) / len(aqi_values), 1) if aqi_values else 0.0

    return SystemStatsResponse(
        total_cities=total_cities,
        total_users=total_users,
        active_incidents=active_incidents,
        resolved_incidents=resolved_incidents,
        pending_requisitions=pending_requisitions,
        average_national_aqi=avg_aqi,
        worst_city=worst_city,
        worst_aqi=worst_aqi if worst_aqi != -1 else None,
        best_city=best_city,
        best_aqi=best_aqi if best_aqi != 9999 else None
    )

@router.get("/rankings")
def get_city_rankings(db: Session = Depends(get_db)):
    """
    City rankings ordered by smog severity (worst to best).
    """
    cities = db.query(City).all()
    rankings = []
    for city in cities:
        summary = WAQIService.fetch_live_or_cached_aqi(db, city)
        rankings.append({
            "city_id": city.id,
            "city_name": city.name,
            "aqi": summary["aqi"],
            "category": summary["category"],
            "dominant_pollutant": summary["dominant_pollutant"],
            "pm25": summary["pm25"],
            "pm10": summary["pm10"]
        })
    rankings.sort(key=lambda x: x["aqi"], reverse=True)
    return rankings
